// backend/server.js
(async () => {
  const express = require('express');
  const cors = require('cors');
  const path = require('path');
  const bcrypt = require('bcryptjs');
  const http = require('http');
  const { Server } = require('socket.io');
  const { nanoid } = await import('nanoid');
  const encounterStore = require('./db/encounters');


  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: '*', credentials: true }
  });

  const PORT = process.env.PORT || 3000;

  app.use(cors());
  app.use(express.json());

  // Mount the catalog API
  app.use("/api/catalog", require("./routes/catalogRoutes"));
  app.use("/api/monsters", require("./routes/monsterRoutes"));

  // REMOVE this (it starts a second server and prints wrong port)
  // app.listen(3000, () => console.log("Server running on :3000"));

  const makeCode = () => nanoid(6).toUpperCase();
  const makeId = () => nanoid(8);
  const makeToken = () => nanoid(24);

  // ---- REST API ----
  app.post('/api/encounter', async (req, res) => {
    const { dmPass } = req.body || {};
    if (!dmPass) return res.status(400).json({ error: 'dmPass required' });

    const id = makeId();
    const code = makeCode();
    const dmPassHash = await bcrypt.hash(dmPass, 10);
    const dmToken = makeToken();

    encounterStore.createEncounter({
      id,
      code,
      dmPassHash,
      dmToken,
    });

    res.json({ id, code, dmToken });
  });

  app.post('/api/encounter/:id/unlock', async (req, res) => {
    const { id } = req.params;
    const { dmPass } = req.body || {};
    const enc = encounterStore.getEncounter(id);
    if (!enc) return res.status(404).json({ error: 'not found' });
    const ok = await bcrypt.compare(dmPass || '', enc.dmPassHash);
    if (!ok) return res.status(401).json({ error: 'bad pass' });
    const dmToken = makeToken();

    encounterStore.updateDmToken(id, dmToken);

    res.json({ dmToken, code: enc.code });
  });

  app.get('/api/encounter/:id', (req, res) => {
    const { id } = req.params;
    const enc = encounterStore.getEncounter(id);
    if (!enc) return res.status(404).json({ error: 'not found' });
    res.json(snapshot(enc));
  });

  app.get('/api/encounter/code/:code', (req, res) => {
    const { code } = req.params;
    const enc = encounterStore.getEncounterByCode(code);
    if (!enc) return res.status(404).json({ error: 'not found' });
    res.json(snapshot(enc));
  });

  app.post('/api/encounter/:id/creatures', (req, res) => {
    const { id } = req.params;
    const { dmToken, creatures } = req.body || {};

    const enc = encounterStore.getEncounter(id);
    if (!enc) return res.status(404).json({ error: 'not found' });
    if (dmToken !== enc.dmToken) return res.status(401).json({ error: 'unauthorized' });

    const normalizedCreatures = (creatures || []).map((c) => ({
      id: c.id || makeId(),
      name: c.name,
      type: c.type || 'PC',
      alignment: c.alignment || 'Good',
      initiative: c.initiative ?? 0,
      total_hp: c.totalHealth ?? c.total_hp ?? Math.max(1, Number(c.health ?? 1)),
      current_hp: c.health ?? c.current_hp ?? 0,
      temp_hp: c.tempHP ?? c.temp_hp ?? 0,
      conditions: Array.isArray(c.conditions) ? c.conditions : []
    })).sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));

    encounterStore.replaceCreatures(id, normalizedCreatures);

    const updatedEnc = encounterStore.getEncounter(id);

    io.to('enc:' + id).emit('encounter:state', snapshot(updatedEnc));
    res.json({ ok: true, count: updatedEnc.creatures.length });
  });

  app.post('/api/encounter/:id/join', (req, res) => {
    const { id } = req.params;
    const { code, creatureId, playerName } = req.body || {};
    const enc = encounterStore.getEncounter(id);
    if (!enc) return res.status(404).json({ error: 'not found' });
    if (!code || code.toUpperCase() !== enc.code) {
      return res.status(401).json({ error: 'bad code' });
    }

    const creature = enc.creatures.find(c => c.id === creatureId);
    if (!creature) return res.status(400).json({ error: 'creature not found' });

    const playerToken = makeToken();
    encounterStore.claimCreature(
      id,
      creatureId,
      playerName || "Player",
      playerToken
    );

    const updatedEnc = encounterStore.getEncounter(id);

    io.to('enc:' + id).emit('creature:claim', {
      creatureId,
      playerName: playerName || 'Player'
    });

    io.to('enc:' + id).emit('encounter:state', snapshot(updatedEnc));

    res.json({ encounterId: id, playerToken });
  });

    // serve uploaded images under /media
    const publicDir = path.join(__dirname, '../public');
    app.use('/public', express.static(publicDir));
    app.use('/creatureimages', express.static(path.join(publicDir, 'creatureimages')));


  // Serve built frontend (production)
  app.use(express.static(path.join(__dirname, '../frontend/build')));
  app.get('*', (req, res) =>
    res.sendFile(path.join(__dirname, '../frontend/build', 'index.html'))
  );

  function snapshot(enc) {
    return {
      id: enc.id,
      code: enc.code,
      round: enc.round,
      turnIndex: enc.turnIndex,
      creatures: enc.creatures,
      claims: Object.fromEntries(Object.entries(enc.claims).map(([cid, v]) => [cid, { playerName: v.playerName }]))
    };
  }

  io.on('connection', (socket) => {
    const role = socket.handshake.auth?.role;
    const encounterId = socket.handshake.auth?.encounterId;
    const token = socket.handshake.auth?.token;

    const enc = encounterId ? encounterStore.getEncounter(encounterId) : null;
    if (!enc) return socket.disconnect(true);

    let allowedCreatureIds = new Set();
    if (role === 'dm') {
      if (token !== enc.dmToken) return socket.disconnect(true);
    } else if (role === 'player') {
      const match = Object.entries(enc.claims).find(([cid, v]) => v.playerToken === token);
      if (!match) return socket.disconnect(true);
      allowedCreatureIds.add(match[0]);
    } else {
      return socket.disconnect(true);
    }

    const room = 'enc:' + encounterId;
    socket.join(room);

    socket.emit('encounter:state', snapshot(enc));

    socket.on('creature:update', ({ creatureId, patch } = {}) => {
      if (!creatureId || !patch || typeof patch !== 'object') return;
      const latestEnc = encounterStore.getEncounter(encounterId);
      if (!latestEnc) return;

      const c = latestEnc.creatures.find(x => x.id === creatureId);
      if (!c) return;

      if (role === 'player' && !allowedCreatureIds.has(creatureId)) return;

      const cleanPatch = {};

      if (typeof patch.current_hp === 'number') {
        cleanPatch.current_hp = Math.max(0, Math.min(patch.current_hp, c.total_hp));
      }

      if (typeof patch.temp_hp === 'number') {
        cleanPatch.temp_hp = Math.max(0, patch.temp_hp);
      }

      if (Array.isArray(patch.conditions)) {
        cleanPatch.conditions = patch.conditions;
      }

      if (typeof patch.initiative === 'number') {
        cleanPatch.initiative = patch.initiative;
      }

      encounterStore.updateCreaturePatch(encounterId, creatureId, cleanPatch);

      const updatedEnc = encounterStore.getEncounter(encounterId);
      const updatedCreature = updatedEnc.creatures.find(x => x.id === creatureId);
      if (!updatedCreature) return;

      io.to(room).emit('creature:update', {
        creatureId,
        patch: {
          current_hp: updatedCreature.current_hp,
          temp_hp: updatedCreature.temp_hp,
          conditions: updatedCreature.conditions,
          initiative: updatedCreature.initiative,
        },
      });

      io.to(room).emit('encounter:state', snapshot(updatedEnc));
    });

    socket.on('turn:next', () => {
      if (role !== 'dm') return;

      const latestEnc = encounterStore.getEncounter(encounterId);
      if (!latestEnc) return;

      const len = latestEnc.creatures.length || 1;

      let nextTurnIndex = (latestEnc.turnIndex + 1) % len;
      let nextRound = latestEnc.round;

      if (nextTurnIndex === 0) {
        nextRound += 1;
      }

      encounterStore.updateTurn(encounterId, {
        round: nextRound,
        turnIndex: nextTurnIndex,
      });

      io.to(room).emit('turn:state', {
        round: nextRound,
        turnIndex: nextTurnIndex,
      });

      const updatedEnc = encounterStore.getEncounter(encounterId);
      io.to(room).emit('encounter:state', snapshot(updatedEnc));
    });
    socket.on('turn:prev', () => {
      if (role !== 'dm') return;

      const latestEnc = encounterStore.getEncounter(encounterId);
      if (!latestEnc) return;

      const len = latestEnc.creatures.length || 1;

      let prevTurnIndex = (latestEnc.turnIndex - 1 + len) % len;
      let prevRound = latestEnc.round;

      if (prevTurnIndex === len - 1) {
        prevRound = Math.max(1, prevRound - 1);
      }

      encounterStore.updateTurn(encounterId, {
        round: prevRound,
        turnIndex: prevTurnIndex,
      });

      io.to(room).emit('turn:state', {
        round: prevRound,
        turnIndex: prevTurnIndex,
      });

      const updatedEnc = encounterStore.getEncounter(encounterId);
      io.to(room).emit('encounter:state', snapshot(updatedEnc));
    });
  });

  // ✅ Only this listen:
  server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
})();

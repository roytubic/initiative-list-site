const Database = require("better-sqlite3");
const path = require("path");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "catalog.db");

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  dm_pass_hash TEXT NOT NULL,
  dm_token TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 1,
  turn_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS encounter_creatures (
  id TEXT PRIMARY KEY,
  encounter_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  alignment TEXT,
  initiative INTEGER NOT NULL DEFAULT 0,
  total_hp INTEGER NOT NULL,
  current_hp INTEGER NOT NULL,
  temp_hp INTEGER NOT NULL DEFAULT 0,
  conditions_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS encounter_claims (
  encounter_id TEXT NOT NULL,
  creature_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  player_token TEXT NOT NULL,
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (encounter_id, creature_id),
  FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE,
  FOREIGN KEY (creature_id) REFERENCES encounter_creatures(id) ON DELETE CASCADE
);
`);

const createEncounterStmt = db.prepare(`
  INSERT INTO encounters (id, code, dm_pass_hash, dm_token)
  VALUES (@id, @code, @dmPassHash, @dmToken)
`);

const getEncounterStmt = db.prepare(`
  SELECT
    id,
    code,
    dm_pass_hash AS dmPassHash,
    dm_token AS dmToken,
    round,
    turn_index AS turnIndex
  FROM encounters
  WHERE id = ?
`);

const getEncounterByCodeStmt = db.prepare(`
  SELECT
    id,
    code,
    dm_pass_hash AS dmPassHash,
    dm_token AS dmToken,
    round,
    turn_index AS turnIndex
  FROM encounters
  WHERE UPPER(code) = UPPER(?)
`);

const getCreaturesStmt = db.prepare(`
  SELECT
    id,
    name,
    type,
    alignment,
    initiative,
    total_hp,
    current_hp,
    temp_hp,
    conditions_json,
    sort_order
  FROM encounter_creatures
  WHERE encounter_id = ?
  ORDER BY sort_order ASC
`);

const getClaimsStmt = db.prepare(`
  SELECT creature_id, player_name, player_token
  FROM encounter_claims
  WHERE encounter_id = ?
`);

function hydrateEncounter(row) {
  if (!row) return null;

  const creatures = getCreaturesStmt.all(row.id).map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    alignment: c.alignment,
    initiative: c.initiative,
    total_hp: c.total_hp,
    current_hp: c.current_hp,
    temp_hp: c.temp_hp,
    conditions: JSON.parse(c.conditions_json || "[]"),
  }));

  const claims = {};
  for (const claim of getClaimsStmt.all(row.id)) {
    claims[claim.creature_id] = {
      playerName: claim.player_name,
      playerToken: claim.player_token,
    };
  }

  return {
    id: row.id,
    code: row.code,
    dmPassHash: row.dmPassHash,
    dmToken: row.dmToken,
    round: row.round,
    turnIndex: row.turnIndex,
    creatures,
    claims,
  };
}

function createEncounter({ id, code, dmPassHash, dmToken }) {
  createEncounterStmt.run({ id, code, dmPassHash, dmToken });
}

function getEncounter(id) {
  return hydrateEncounter(getEncounterStmt.get(id));
}

function getEncounterByCode(code) {
  return hydrateEncounter(getEncounterByCodeStmt.get(code));
}

function updateDmToken(id, dmToken) {
  db.prepare(`
    UPDATE encounters
    SET dm_token = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(dmToken, id);
}

function replaceCreatures(encounterId, creatures) {
  const tx = db.transaction((rows) => {
    db.prepare(`DELETE FROM encounter_creatures WHERE encounter_id = ?`).run(encounterId);

    const insert = db.prepare(`
      INSERT INTO encounter_creatures (
        id,
        encounter_id,
        name,
        type,
        alignment,
        initiative,
        total_hp,
        current_hp,
        temp_hp,
        conditions_json,
        sort_order
      )
      VALUES (
        @id,
        @encounterId,
        @name,
        @type,
        @alignment,
        @initiative,
        @total_hp,
        @current_hp,
        @temp_hp,
        @conditions_json,
        @sort_order
      )
    `);

    rows.forEach((c, index) => {
      insert.run({
        id: c.id,
        encounterId,
        name: c.name,
        type: c.type,
        alignment: c.alignment,
        initiative: c.initiative,
        total_hp: c.total_hp,
        current_hp: c.current_hp,
        temp_hp: c.temp_hp,
        conditions_json: JSON.stringify(c.conditions || []),
        sort_order: index,
      });
    });

    db.prepare(`
      UPDATE encounters
      SET updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(encounterId);
  });

  tx(creatures);
}

function claimCreature(encounterId, creatureId, playerName, playerToken) {
  db.prepare(`
    INSERT INTO encounter_claims (
      encounter_id,
      creature_id,
      player_name,
      player_token
    )
    VALUES (
      @encounterId,
      @creatureId,
      @playerName,
      @playerToken
    )
    ON CONFLICT(encounter_id, creature_id)
    DO UPDATE SET
      player_name = excluded.player_name,
      player_token = excluded.player_token,
      claimed_at = CURRENT_TIMESTAMP
  `).run({
    encounterId,
    creatureId,
    playerName,
    playerToken,
  });

  return getEncounter(encounterId);
}

function updateCreaturePatch(encounterId, creatureId, patch) {
  const existing = db.prepare(`
    SELECT total_hp, current_hp, temp_hp, conditions_json, initiative
    FROM encounter_creatures
    WHERE encounter_id = ? AND id = ?
  `).get(encounterId, creatureId);

  if (!existing) return;

  const next = {
    current_hp: existing.current_hp,
    temp_hp: existing.temp_hp,
    conditions_json: existing.conditions_json,
    initiative: existing.initiative,
  };

  if (typeof patch.current_hp === "number") {
    next.current_hp = Math.max(0, Math.min(patch.current_hp, existing.total_hp));
  }

  if (typeof patch.temp_hp === "number") {
    next.temp_hp = Math.max(0, patch.temp_hp);
  }

  if (Array.isArray(patch.conditions)) {
    next.conditions_json = JSON.stringify(patch.conditions);
  }

  if (typeof patch.initiative === "number") {
    next.initiative = patch.initiative;
  }

  db.prepare(`
    UPDATE encounter_creatures
    SET
      current_hp = @current_hp,
      temp_hp = @temp_hp,
      conditions_json = @conditions_json,
      initiative = @initiative
    WHERE encounter_id = @encounterId AND id = @creatureId
  `).run({
      current_hp: next.current_hp,
      temp_hp: next.temp_hp,
      conditions_json: next.conditions_json,
      initiative: next.initiative,
      encounterId,
      creatureId,
  });

  db.prepare(`
    UPDATE encounters
    SET updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(encounterId);
}

function updateTurn(encounterId, { round, turnIndex }) {
  db.prepare(`
    UPDATE encounters
    SET round = ?, turn_index = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(round, turnIndex, encounterId);
}

function hasClaims(encounterId) {
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM encounter_claims
    WHERE encounter_id = ?
  `).get(encounterId);

  return row.count > 0;
}

module.exports = {
  createEncounter,
  getEncounter,
  getEncounterByCode,
  updateDmToken,
  replaceCreatures,
  claimCreature,
  updateCreaturePatch,
  updateTurn,
  hasClaims,
};
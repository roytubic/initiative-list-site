import React, { useEffect, useState } from 'react';

const NEG = Array.from({ length: 100 }, (_, i) => -100 + i); // -100..-1
const POS = Array.from({ length: 100 }, (_, i) => i + 1);     // 1..100
const AMOUNTS = [...NEG, ...POS];
const TEMP_RANGE = Array.from({ length: 100 }, (_, i) => i + 1);

const API_BASE =
  process.env.REACT_APP_API_BASE ||
  (window.location.port === "3001" ? "http://localhost:3000" : "");

const slugifyMonsterName = (name) =>
(name || "")
  .toLowerCase()
  .replace(/\s*-\s*\d+$/, "")
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "");

const CreatureItem = ({ creature, onUpdate, onRemove, dmControls, onPatch }) => {
  const total = creature.totalHealth || creature.total_hp || Math.max(1, Number(creature.health ?? 1));
  const [currentHP, setCurrentHP] = useState(creature.health ?? creature.current_hp ?? 0);
  const [tempHP, setTempHP] = useState(creature.tempHP ?? creature.temp_hp ?? 0);
  const [conditions, setConditions] = useState(creature.conditions || []);
  const [otherInfo, setOtherInfo] = useState(creature.otherInfo || '');

  const [hpAmount, setHpAmount] = useState(1);   // default +1
  const [tempAmount, setTempAmount] = useState(1);

  // Whenever server pushes new values (via parent props), mirror them
  useEffect(() => {
    setCurrentHP(creature.health ?? creature.current_hp ?? 0);
    setTempHP(creature.tempHP ?? creature.temp_hp ?? 0);
    setConditions(creature.conditions || []);
  }, [creature.health, creature.current_hp, creature.tempHP, creature.temp_hp, creature.conditions]);

  // Local-only update path (kept for compatibility; not used when dmControls=true)
  useEffect(() => {
    if (dmControls) return; // DM now emits patches to server instead
    onUpdate({
      ...creature,
      health: currentHP,
      totalHealth: total,
      tempHP,
      otherInfo,
      conditions
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentHP, tempHP, otherInfo, conditions]);

  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));

  // DM actions emit patches to the backend (authoritative)
  const applyHp = () => {
    if (!dmControls || !onPatch) return;

    let dmg = hpAmount ?? 0;
    let nextTemp = tempHP ?? 0;
    let nextHP = currentHP ?? 0;

    if (dmg < 0) { // damage
      dmg = Math.abs(dmg);

      if (nextTemp > 0) {
        const tempUsed = Math.min(nextTemp, dmg);
        nextTemp -= tempUsed;
        dmg -= tempUsed;
      }

      nextHP = clamp(nextHP - dmg, 0, total);
    } else { // healing
      nextHP = clamp(nextHP + dmg, 0, total);
    }

    onPatch(creature.id, { current_hp: nextHP, temp_hp: nextTemp });
  };


  const addTemp = () => {
    if (!dmControls || !onPatch) return;
    const next = clamp((tempHP ?? 0) + Math.abs(tempAmount), 0, total);
    onPatch(creature.id, { temp_hp: next });
  };

  const clearTemp = () => {
    if (!dmControls || !onPatch) return;
    onPatch(creature.id, { temp_hp: 0 });
  };

  const toggleCondition = (condition) => {
    const next = new Set(conditions || []);
    next.has(condition) ? next.delete(condition) : next.add(condition);

    if (dmControls && onPatch) {
      onPatch(creature.id, { conditions: Array.from(next) });
    } else {
      setConditions(Array.from(next));
    }
  };

  const healthPercentage = ((Number(creature.health ?? creature.current_hp ?? 0) / total) * 100).toFixed(2);
  const tempHPPercentage = (Number(creature.tempHP ?? creature.temp_hp ?? 0) > 0
    ? ((Number(creature.tempHP ?? creature.temp_hp ?? 0) / total) * 100).toFixed(2)
    : 0);

  const [showStats, setShowStats] = useState(false);
  const [statBlock, setStatBlock] = useState(null);
  const [statError, setStatError] = useState(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const monsterIndex =
    creature.monsterIndex ||
    creature.monster_index ||
    slugifyMonsterName(creature.name);

  const loadStatBlock = async () => {
    if (creature.type !== "Monster" || !monsterIndex || statBlock || loadingStats) {
      return;
    }

    setLoadingStats(true);
    setStatError(null);

    try {
      const res = await fetch(`${API_BASE}/api/monsters/${monsterIndex}`);
      if (!res.ok) throw new Error(`Monster lookup failed: ${res.status}`);
      const data = await res.json();
      setStatBlock(data);
    } catch (err) {
      setStatError(err.message || "Could not load stat block");
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    if (!showStats) return;

    const closeOnOutsideClick = () => {
      setShowStats(false);
    };

    document.addEventListener("click", closeOnOutsideClick);

    return () => {
      document.removeEventListener("click", closeOnOutsideClick);
    };
  }, [showStats]);


  return (
    <div className="creature-item" style={{ display: 'flex', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: 10 }}>
    <h3 style={{ minWidth: 160, position: "relative" }}>
      {creature.type === "Monster" ? (
      <span
        onClick={(e) => {
          e.stopPropagation();
          setShowStats((v) => !v);
          loadStatBlock();
        }}
        style={{
          textDecoration: "underline",
          textDecorationStyle: "dotted",
          cursor: "pointer",
          color: "#93c5fd",
        }}
        title="Click for stat block"
      >
        {creature.name}
      </span>
      ) : (
        creature.name
      )}

      {showStats && creature.type === "Monster" && (
        <MonsterStatPopover
          statBlock={statBlock}
          loading={loadingStats}
          error={statError}
        />
      )}
    </h3>

      <div>
        <label>Initiative: </label>
        <input
          type="number"
          value={creature.initiative ?? 0}
          onChange={(e) => {
            const val = parseInt(e.target.value, 10) || 0;
            // Local update
            onUpdate({ ...creature, initiative: val });
            // DM socket patch
            if (dmControls && onPatch) onPatch(creature.id, { initiative: val });
          }}
          style={{
            width: 60,
            padding: "4px 6px",
            borderRadius: 6,
            border: "1px solid rgba(255,255,255,0.18)",
            background: "rgba(255,255,255,0.06)",
            color: "#eaeaea",
            textAlign: "center",
          }}
        />
      </div>


      {/* Read-only HP display (source of truth is server/popup) */}
      <div><strong>HP:</strong> {Number(creature.health ?? creature.current_hp ?? 0)} / {total}</div>

      {dmControls && (
        <>
          {/* Heal/Damage */}
          <div>
            <label>Amount:&nbsp;
              <select value={hpAmount} onChange={(e) => setHpAmount(parseInt(e.target.value, 10))}>
                {AMOUNTS.map(v => (
                  <option key={v} value={v}>{v > 0 ? `+${v}` : v}</option>
                ))}
              </select>
            </label>
            <button onClick={applyHp}>{hpAmount >= 0 ? 'Heal' : 'Damage'}</button>
          </div>

          {/* Temp HP */}
          <div>
            <label>Temp:&nbsp;
              <select value={tempAmount} onChange={(e) => setTempAmount(parseInt(e.target.value, 10))}>
                {TEMP_RANGE.map(v => <option key={v} value={v}>+{v}</option>)}
              </select>
            </label>
            <button onClick={addTemp}>Add Temp</button>
            <button onClick={clearTemp}>Clear Temp</button>
          </div>
        </>
      )}

      {/* Visual bar */}
      <div style={{ width: 200 }}>
        <div className="hp-bar" style={{ width: '100%', height: '10px', background: 'red', position: 'relative', borderRadius: '5px' }}>
          <div className="current-hp" style={{ width: `${healthPercentage}%`, height: '100%', background: 'green', borderRadius: '5px' }} />
          <div className="temp-hp" style={{ width: `${tempHPPercentage}%`, height: '100%', background: 'yellow', position: 'absolute', bottom: 0, left: 0 }} />
        </div>
      </div>

      {/* Conditions (DM toggles emit to server) */}
      <div>
        <strong>Conditions:</strong>
        <select onChange={(e) => toggleCondition(e.target.value)} value="">
          <option value="">Select condition</option>
          <option value="Blinded">Blinded</option>
          <option value="Charmed">Charmed</option>
          <option value="Deafened">Deafened</option>
          <option value="Frightened">Frightened</option>
          <option value="Grappled">Grappled</option>
          <option value="Incapacitated">Incapacitated</option>
          <option value="Invisible">Invisible</option>
          <option value="Paralyzed">Paralyzed</option>
          <option value="Petrified">Petrified</option>
          <option value="Poisoned">Poisoned</option>
          <option value="Prone">Prone</option>
          <option value="Restrained">Restrained</option>
          <option value="Stunned">Stunned</option>
          <option value="Unconscious">Unconscious</option>
        </select>
        <span> {(creature.conditions || []).join(', ')}</span>
      </div>

      <button style={{ color: 'red' }} onClick={() => onRemove(creature.id)}>Remove</button>

      <button
        onClick={() => onUpdate({ ...creature, alignment: creature.alignment === "Good" ? "Evil" : "Good" })}
        style={{
          padding: "4px 10px",
          borderRadius: 999,
          border: "1px solid rgba(255,255,255,0.18)",
          background: creature.alignment === "Good"
            ? "linear-gradient(180deg, rgba(50,180,120,.9), rgba(30,130,90,.9))"
            : "linear-gradient(180deg, rgba(210,70,70,.9), rgba(160,40,40,.9))",
          color: "#fff",
          cursor: "pointer",
          fontSize: 12,
        }}
        title="Toggle Good/Evil"
      >
        {creature.alignment === "Good" ? "Good" : "Evil"}
      </button>

    </div>
  );
};

function Section({ title, children }) {
  if (
    children == null ||
    children === "" ||
    (Array.isArray(children) && children.length === 0)
  ) {
    return null;
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 800, color: "#facc15", marginBottom: 4 }}>
        {title}
      </div>
      {children}
    </div>
  );
}

function TextList({ items }) {
  if (!items?.length) return <span style={{ color: "#9ca3af" }}>None</span>;
  return <span>{items.join(", ")}</span>;
}

function AbilityList({ items }) {
  if (!items?.length) return <span style={{ color: "#9ca3af" }}>None</span>;

  return (
    <div style={{ display: "grid", gap: 6 }}>
      {items.map((item, i) => (
        <div key={`${item.name}-${i}`}>
          <strong>{item.name}.</strong>{" "}
          <span>{item.desc}</span>
        </div>
      ))}
    </div>
  );
}

function MonsterStatPopover({ statBlock, loading, error }) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        zIndex: 9999,
        top: "100%",
        left: 0,
        width: 460,
        maxHeight: 520,
        overflowY: "auto",
        padding: 14,
        marginTop: 8,
        borderRadius: 12,
        background: "#111827",
        color: "#f9fafb",
        border: "1px solid rgba(255,255,255,0.16)",
        boxShadow: "0 20px 50px rgba(0,0,0,0.55)",
        fontSize: 13,
        lineHeight: 1.45,
      }}
    >
      {loading && <div>Loading stat block...</div>}
      {error && <div style={{ color: "#f87171" }}>{error}</div>}

      {statBlock && (
        <>
          <div style={{ fontSize: 18, fontWeight: 900 }}>
            {statBlock.name}
          </div>

          <div style={{ color: "#d1d5db", marginBottom: 8 }}>
            {statBlock.size} {statBlock.type}, {statBlock.alignment} · CR{" "}
            {statBlock.challenge_rating ?? "?"}
          </div>

          <div>
            <strong>HP:</strong> {statBlock.hit_points}{" "}
            {statBlock.hit_dice ? `(${statBlock.hit_dice})` : ""}
          </div>

          <div>
            <strong>AC:</strong>{" "}
            {(statBlock.armor_class || [])
              .map((a) => `${a.value}${a.type ? ` ${a.type}` : ""}`)
              .join(", ")}
          </div>

          <div>
            <strong>Speed:</strong>{" "}
            {statBlock.speed
              ? Object.entries(statBlock.speed)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(", ")
              : "—"}
          </div>

          <Section title="Saving Throws">
            {statBlock.saving_throws?.length ? (
              statBlock.saving_throws.map((s) => (
                <span key={s.name} style={{ marginRight: 8 }}>
                  {s.name.replace("Saving Throw: ", "")} +{s.value}
                </span>
              ))
            ) : (
              <span style={{ color: "#9ca3af" }}>None</span>
            )}
          </Section>

          <Section title="Damage">
            <div>
              <strong>Vulnerable:</strong>{" "}
              <TextList items={statBlock.damage_vulnerabilities} />
            </div>
            <div>
              <strong>Resistant:</strong>{" "}
              <TextList items={statBlock.damage_resistances} />
            </div>
            <div>
              <strong>Immune:</strong>{" "}
              <TextList items={statBlock.damage_immunities} />
            </div>
          </Section>

          <Section title="Condition Immunities">
            <TextList items={statBlock.condition_immunities} />
          </Section>

          <Section title="Traits">
            <AbilityList items={statBlock.special_abilities} />
          </Section>

          <Section title="Actions">
            <AbilityList items={statBlock.actions} />
          </Section>

          <Section title="Bonus Actions">
            <AbilityList items={statBlock.bonus_actions} />
          </Section>

          <Section title="Reactions">
            <AbilityList items={statBlock.reactions} />
          </Section>

          <Section title="Legendary Actions">
            <AbilityList items={statBlock.legendary_actions} />
          </Section>
        </>
      )}
    </div>
  );
}

export default CreatureItem;

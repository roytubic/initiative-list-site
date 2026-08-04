const express = require("express");

const router = express.Router();

const API_ROOT = "https://www.dnd5eapi.co";
const MONSTER_LIST_URL = `${API_ROOT}/api/2014/monsters`;

let monsterCache = null;
let monsterCacheAt = 0;

const CACHE_MS = 1000 * 60 * 60 * 24; // 24 hours

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "initiative-list-site/1.0",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`GET ${url} failed with ${res.status}`);
    }

    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function mapInBatches(items, batchSize, mapper) {
  const results = [];

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);

    const batchResults = await Promise.allSettled(
      batch.map(mapper)
    );

    for (const result of batchResults) {
      if (result.status === "fulfilled") {
        results.push(result.value);
      } else {
        console.error("Monster detail request failed:", result.reason);
      }
    }
  }

  return results;
}

router.get("/", async (req, res) => {
  try {
    if (monsterCache && Date.now() - monsterCacheAt < CACHE_MS) {
      return res.json(monsterCache);
    }

    const list = await fetchJson(MONSTER_LIST_URL);

    const sourceMonsters = list.results || [];

    const monsters = await mapInBatches(
      sourceMonsters,
      10,
      async (monster) => {
        const detail = await fetchJson(`${API_ROOT}${monster.url}`);

        return {
          id: detail.index,
          index: detail.index,
          name: detail.name,
          type: "Monster",
          alignment: "Evil",
          default_health: detail.hit_points ?? 1,
          challenge_rating: detail.challenge_rating ?? null,
          source: "dnd5eapi-2014-srd",
        };
      }
    );

    console.log(
      `Loaded ${monsters.length} of ${sourceMonsters.length} monsters`
    );

    if (monsters.length === 0) {
      throw new Error("No monster details could be loaded");
    }

    monsters.sort((a, b) => a.name.localeCompare(b.name));

    monsterCache = monsters;
    monsterCacheAt = Date.now();

    return res.json(monsters);
  } catch (err) {
    console.error("Monster API fetch failed:", err);

    if (monsterCache) {
      return res.json(monsterCache);
    }

    return res.status(502).json({
      error: "Monster API fetch failed",
      message: err.message,
    });
  }
});

const detailCache = new Map();

function mapProficiencies(proficiencies = []) {
  return proficiencies.map((p) => ({
    name: p.proficiency?.name || "",
    value: p.value,
  }));
}

function mapNamedDescriptions(items = []) {
  return items.map((item) => ({
    name: item.name,
    desc: item.desc,
  }));
}

router.get("/:index", async (req, res) => {
  try {
    const { index } = req.params;

    if (detailCache.has(index)) {
      return res.json(detailCache.get(index));
    }

    const detail = await fetchJson(`${API_ROOT}/api/2014/monsters/${index}`);

    const statBlock = {
      index: detail.index,
      name: detail.name,
      size: detail.size,
      type: detail.type,
      alignment: detail.alignment,

      armor_class: detail.armor_class,
      hit_points: detail.hit_points,
      hit_dice: detail.hit_dice,
      challenge_rating: detail.challenge_rating,
      xp: detail.xp,

      speed: detail.speed,

      stats: {
        str: detail.strength,
        dex: detail.dexterity,
        con: detail.constitution,
        int: detail.intelligence,
        wis: detail.wisdom,
        cha: detail.charisma,
      },

      proficiencies: mapProficiencies(detail.proficiencies),
      saving_throws: mapProficiencies(detail.proficiencies).filter((p) =>
        p.name.toLowerCase().includes("saving throw")
      ),
      skills: mapProficiencies(detail.proficiencies).filter((p) =>
        p.name.toLowerCase().includes("skill")
      ),

      damage_vulnerabilities: detail.damage_vulnerabilities || [],
      damage_resistances: detail.damage_resistances || [],
      damage_immunities: detail.damage_immunities || [],
      condition_immunities: (detail.condition_immunities || []).map((c) => c.name),

      senses: detail.senses,
      languages: detail.languages,

      special_abilities: mapNamedDescriptions(detail.special_abilities),
      actions: mapNamedDescriptions(detail.actions),
      bonus_actions: mapNamedDescriptions(detail.bonus_actions),
      legendary_actions: mapNamedDescriptions(detail.legendary_actions),
      reactions: mapNamedDescriptions(detail.reactions),
    };

    detailCache.set(index, statBlock);

    res.json(statBlock);
  } catch (err) {
    console.error("Monster detail fetch failed:", err);
    res.status(500).json({
      error: "monster detail fetch failed",
      message: err.message,
    });
  }
});

module.exports = router;
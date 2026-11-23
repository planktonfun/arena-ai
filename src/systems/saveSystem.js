// ============================================================
// saveSystem.js — typewriter saves + scenario carryover persistence
// ============================================================
import { ScenarioState } from './scenarioState.js';

export const SAVE_KEY = 'rpd_darkfall_saves_v1';
export const META_KEY = 'rpd_darkfall_meta_v1';
export const ZAP_KEY = 'rpd_darkfall_zap_v1';

export function fmtPlay(ms) {
  const t = Math.floor(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

export const DIFFICULTIES = {
  assisted: { id: 'assisted', label: 'ASSISTED', enemyHp: 0.75, enemyDmg: 0.6, ammoMul: 1.7, ribbons: false, desc: 'Weaker dead, generous ammo, unlimited ink ribbons.' },
  standard: { id: 'standard', label: 'STANDARD', enemyHp: 1.0, enemyDmg: 1.0, ammoMul: 1.0, ribbons: true, desc: 'The intended 1998 experience.' },
  hardcore: { id: 'hardcore', label: 'HARDCORE', enemyHp: 1.4, enemyDmg: 1.6, ammoMul: 0.7, ribbons: true, desc: 'One bite matters. Ink ribbons are precious.' },
};

// The app preview runs inside <iframe sandbox="allow-scripts">, where touching
// localStorage throws a SecurityError. Everything funnels through these guards so
// a blocked store degrades to "no saves" instead of killing the boot/start path.
const browserStore = {
  get(key) { try { return localStorage.getItem(key); } catch (_) { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch (_) { return false; } },
  del(key) { try { localStorage.removeItem(key); return true; } catch (_) { return false; } },
};
/* The Astrocade build has no localStorage at all; it swaps in a store kept in
   memory and mirrored to the player's cloud save (src/astrocade/storage.js). */
let store = browserStore;
export function setSaveStore(s) { store = s || browserStore; }
function lsGet(key) { return store.get(key); }
function lsSet(key, value) { return store.set(key, value); }
function lsDel(key) { return store.del(key); }

export class SaveSystem {
  constructor(game) { this.game = game; }

  static all() {
    try { return JSON.parse(lsGet(SAVE_KEY) || '{}'); } catch (_) { return {}; }
  }
  static write(slot, data) {
    const all = SaveSystem.all();
    all[slot] = data;
    return lsSet(SAVE_KEY, JSON.stringify(all));
  }
  static read(slot) { return SaveSystem.all()[slot] || null; }
  static remove(slot) {
    const all = SaveSystem.all();
    delete all[slot];
    return lsSet(SAVE_KEY, JSON.stringify(all));
  }

  /** meta: unlocked scenarios, cleared routes, best times */
  static meta() {
    try {
      return JSON.parse(lsGet(META_KEY) || '{}');
    } catch (_) { return {}; }
  }
  static writeMeta(m) { lsSet(META_KEY, JSON.stringify(m)); }

  static recordClear(character, scenario, timeMs, endingId) {
    const m = SaveSystem.meta();
    m.clears = m.clears || {};
    const key = `${character}_${scenario}`;
    const prev = m.clears[key];
    m.clears[key] = {
      count: (prev?.count || 0) + 1,
      best: prev?.best ? Math.min(prev.best, timeMs) : timeMs,
      at: Date.now(),
    };
    m.endings = m.endings || {};
    m.endings[endingId] = (m.endings[endingId] || 0) + 1;
    SaveSystem.writeMeta(m);
    return m;
  }

  /** is scenario B available for a character? (must have cleared A or used the zap handoff) */
  static isScenarioUnlocked(character, scenario) {
    if (scenario === 'a') return true;
    const m = SaveSystem.meta();
    if (m.clears?.[`${character}_a`]) return true;
    // or a zap handoff exists
    const zap = SaveSystem.readZap();
    return !!zap;
  }

  /* ---------------- the zapping handoff ----------------
     When a run ends, we persist a compact carryover blob so the
     *next* run (any character, scenario B) inherits world state. */
  static writeZap(scenarioState, { stash = [], medallions = [], endingId = null } = {}) {
    const payload = {
      from: { character: scenarioState.character, scenario: scenarioState.scenario },
      state: scenarioState.serialize(),
      stash,
      medallions,
      endingId,
      at: Date.now(),
      version: 1,
    };
    return lsSet(ZAP_KEY, JSON.stringify(payload)) ? payload : null;
  }

  static readZap() {
    try {
      const raw = JSON.parse(lsGet(ZAP_KEY) || 'null');
      if (!raw || raw.version !== 1) return null;
      return raw;
    } catch (_) { return null; }
  }

  static clearZap() { return lsDel(ZAP_KEY); }

  /** nuke every key the game owns: saves, meta (cleared routes), zap carryover */
  static wipeAll() {
    const ok = [lsDel(SAVE_KEY), lsDel(META_KEY), lsDel(ZAP_KEY)];
    return ok.some(Boolean);
  }

  /** build a ScenarioState for a new run, applying any pending zap carryover */
  static newRunState({ character = 'leon', scenario = 'a', diff = 'standard', carryover = true }) {
    const state = new ScenarioState();
    state.character = character;
    state.scenario = scenario;

    if (scenario === 'b' && carryover) {
      const zap = SaveSystem.readZap();
      if (zap) {
        const prev = ScenarioState.deserialize(zap.state);
        // inherit world switches, looted containers, dead bosses
        state.flags = { ...state.freshFlags(), ...prev.flags };
        state.looted = new Set(prev.looted);
        state.bossesKilled = new Set(prev.bossesKilled);
        state.medallionsPlaced = new Set(zap.medallions || []);
        state.stash = (zap.stash || []).map((i) => ({ ...i }));
        state.runNumber = (prev.runNumber || 1) + 1;
        state.carriedFrom = { character: prev.character, scenario: prev.scenario };
      }
    }
    return state;
  }

  /* ---------------- run snapshot ---------------- */
  snapshot(game) {
    const p = game.player;
    const sc = game.scenario;
    return {
      version: 2,
      savedAt: Date.now(),
      difficulty: game.difficulty.id,
      roomId: game.state.roomId,
      objective: game.objective,
      playTime: game.playTime,
      scenario: sc.serialize(),
      player: {
        x: p.x, z: p.z, yaw: p.yaw, hp: p.hp, poisoned: p.poisoned,
        weaponId: p.weaponId, clip: p.clip, ammoType: p.ammoType, stamina: p.stamina,
      },
      inventory: game.inventory.serialize(),
      itemBox: game.itemBox.serialize(),
      taken: [...game.takenItems],
      enemiesDead: [...game.enemiesDead],
      morganRoster: game.roster?.get('checkpoint:officer_morgan') || null,
      stats: { ...game.stats },
      label: `${game.rooms[game.state.roomId]?.name || game.state.roomId} · ${sc.char.name.split(' ')[0]} ${sc.scenario.toUpperCase()} · ${fmtPlay(game.playTime)}`,
    };
  }
}

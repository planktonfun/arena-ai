// ============================================================
// astrocade/storage.js — typewriter saves on Astrocade.
//
// The sandboxed iframe has no localStorage. The save system's keys (three
// typewriter slots and the clear record) live in memory instead, loaded from
// the player's one cloud slot at boot and written back shortly after each
// change. Bounded: three slots and one small record, nothing that grows.
// ============================================================
import { setSaveStore, SAVE_KEY, META_KEY } from '../systems/saveSystem.js';

const KEPT = new Set([SAVE_KEY, META_KEY]);

const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

export async function installCloudSaves() {
  const mem = new Map();
  try {
    const res = await withTimeout(lib.getUserGameState(), 4000);
    const saved = res?.state?.store;
    if (saved && typeof saved === 'object') {
      for (const [k, v] of Object.entries(saved)) if (KEPT.has(k) && typeof v === 'string') mem.set(k, v);
    }
  } catch (_) { /* signed out or offline: start with no saves */ }

  let timer = 0;
  const persist = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const store = {};
      for (const [k, v] of mem) if (KEPT.has(k)) store[k] = v;
      try { lib.saveUserGameState({ v: 1, store }).catch(() => {}); } catch (_) {}
    }, 300);
  };

  setSaveStore({
    get: (k) => (mem.has(k) ? mem.get(k) : null),
    set: (k, v) => { mem.set(k, String(v)); persist(); return true; },
    del: (k) => { mem.delete(k); persist(); return true; },
  });
}

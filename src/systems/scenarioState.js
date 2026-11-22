// ============================================================
// scenarioState.js — the "zapping" system (Scenario A / B)
//
// RE2's zapping system: what you do in run A changes run B.
// This module owns that contract in one place so the rest of the
// game only asks questions like `flags.vault_open` or
// `whichItem('spade_key')`.
//
// Cross-route rules implemented:
//   • Contradictory keys — each protagonist finds a different key in
//     the same spot. A leaves a SPADE key, B finds a DIAMOND key there
//     (and vice versa), so the routes branch differently.
//   • Emptied containers — any cabinet/desk/vault the A-runner looted
//     is already empty when B arrives (and vice versa).
//   • Switch & door state — switches flipped, doors unlocked, stairwell
//     opened, and the parking elevator shortcut stay open for B.
//   • Enemy escalation — B runs a tougher difficulty budget, plus extra
//     enemies gated behind `scenario_b` in the room data.
//   • Boss carryover — a boss killed in A does not reappear in B, but
//     the B-runner inherits the A-runner's damaged boss state.
//   • Item stash — items the A-runner deliberately left in an Item Box
//     are available to B (the classic "leave it for yourself" play).
// ============================================================

export const CHARACTERS = {
  leon: {
    id: 'leon',
    name: 'LEON S. KENNEDY',
    role: 'R.P.D. ROOKIE',
    scenarioA: 'Scenario A — First Responder',
    scenarioB: 'Scenario B — Aftermath',
    color: 0x2f4a72,
    desc: 'Fast, fragile, better with handguns. Starts with the VP70 and a knife.',
    startWeapon: 'handgun',
    startItems: [['handgun_ammo', 22], ['ink_ribbon', 1], ['green_herb', 1]],
    hp: 100,
    speedMul: 1.06,
    handgunDmgMul: 1.15,
    shotgunDmgMul: 0.9,
    exclusiveKey: 'spade_key',
    /** per-scenario item the other character cannot find */
    exclusiveItem: { a: 'bow_gun', b: 'cord' },
  },
  claire: {
    id: 'claire',
    name: 'CLAIRE REDFIELD',
    role: 'CIVILIAN — SEEKING HER BROTHER',
    scenarioA: 'Scenario A — Into the Fire',
    scenarioB: 'Scenario B — No Way Back',
    color: 0x7a2a2a,
    desc: 'Tougher, better with heavy weapons. Starts with the Browning HP and a knife.',
    startWeapon: 'handgun',
    startItems: [['handgun_ammo', 22], ['ink_ribbon', 1], ['blue_herb', 1]],
    hp: 120,
    speedMul: 1.0,
    handgunDmgMul: 0.95,
    shotgunDmgMul: 1.2,
    exclusiveKey: 'diamond_key',
    exclusiveItem: { a: 'bow_gun', b: 'hook' },
  },
  /* Hollow Creek prologue lead. Not offered on the survivor picker: she is
     only played through PROLOGUE on the title screen. */
  hale: {
    id: 'hale',
    name: 'NORA HALE',
    role: 'COUNTY DEPUTY — FIRST NIGHT SHIFT',
    scenarioA: 'Prologue — Hollow Creek',
    scenarioB: 'Prologue — Hollow Creek',
    color: 0x6a5a3a,
    desc: 'Steady under pressure. Service revolver and a utility knife.',
    startWeapon: 'handgun',
    startItems: [['handgun_ammo', 24], ['green_herb', 1]],
    hp: 110,
    speedMul: 1.03,
    handgunDmgMul: 1.05,
    shotgunDmgMul: 1.0,
    exclusiveKey: 'spade_key',
    exclusiveItem: { a: 'bow_gun', b: 'cord' },
    prologue: true,
  },
};

/** per-scenario tuning */
export const SCENARIOS = {
  a: {
    id: 'a',
    label: 'SCENARIO A',
    enemyHpMul: 1.0,
    enemyDmgMul: 1.0,
    extraEnemies: 0,
    ammoMul: 1.0,
    desc: 'First pass. Lighter encounters, more breathing room.',
  },
  b: {
    id: 'b',
    label: 'SCENARIO B',
    enemyHpMul: 1.18,
    enemyDmgMul: 1.22,
    extraEnemies: 2,
    ammoMul: 0.85,
    desc: 'Second pass. The building remembers you. More enemies, less ammo.',
  },
};

export class ScenarioState {
  constructor() {
    this.character = 'leon';
    this.scenario = 'a';
    this.runNumber = 1;
    /** @type {Object<string, boolean>} persistent world switches */
    this.flags = this.freshFlags();
    /** things the previous run consumed — keyed by "roomId:itemIndex" */
    this.looted = new Set();
    /** bosses already defeated (do not respawn) */
    this.bossesKilled = new Set();
    /** items deliberately placed in the Item Box at the end of a run */
    this.stash = [];
    /** medallions placed in the hall by the previous runner */
    this.medallionsPlaced = new Set();
    /** records of what the other run did, for the epilogue */
    this.log = [];
    this.completed = false;
    this.endingId = null;
  }

  freshFlags() {
    return {
      stairs_open: false,     // main hall <-> parking stairs
      jail_open: false,       // east corridor <-> jail
      vault_open: false,      // operations vault
      locker_open: false,     // S.T.A.R.S. locker
      fuse_installed: false,  // lab power
      elevator_fixed: false,  // parking elevator shortcut
      boss_trigger: false,
      boss_tyrant_dead: false,
      boss_gstrain_dead: false,
      vaccine_taken: false,
      archive_open: false,
      spade_used: false,
      diamond_used: false,
    };
  }

  get char() { return CHARACTERS[this.character]; }
  get scen() { return SCENARIOS[this.scenario]; }
  get isB() { return this.scenario === 'b'; }

  /* ---------------- item gating ---------------- */

  /**
   * Resolve an item spec from room data against the current scenario.
   * Returns null when the item should not exist right now.
   */
  resolveItem(spec, roomId, index) {
    const key = `${roomId}:${index}`;
    // already taken by a previous run (cross-route depletion)
    if (this.looted.has(key)) return null;

    if (spec.if) {
      const cond = spec.if;
      if (cond === 'no') return null;
      if (cond === 'scenario_a') return this.scenario === 'a' ? spec : null;
      if (cond === 'scenario_b') return this.scenario === 'b' ? spec : null;
      // otherwise treat as a flag name
      if (!this.flags[cond]) return null;
    }
    return spec;
  }

  /** called when the player picks something up, for cross-route persistence */
  recordLoot(roomId, index) {
    this.looted.add(`${roomId}:${index}`);
  }

  /** gate for spawning an enemy spec */
  resolveEnemy(spec) {
    if (!spec.if) return spec;
    if (spec.if === 'scenario_a') return this.scenario === 'a' ? spec : null;
    if (spec.if === 'scenario_b') return this.scenario === 'b' ? spec : null;
    if (spec.if === 'boss_trigger') return this.flags.boss_trigger ? spec : null;
    return this.flags[spec.if] ? spec : null;
  }

  setFlag(name, value = true) {
    this.flags[name] = value;
    this.log.push({ t: 'flag', name, value, at: performance.now() });
  }

  /**
   * Which key does the player find in the shared key location?
   * Scenario A: the character's own exclusive key.
   * Scenario B: the *other* character's key already used up the spot,
   *             so B finds their partner's key instead.
   * This is the "contradictory items" rule.
   */
  whichKey() {
    if (this.scenario === 'a') return this.char.exclusiveKey;
    const other = this.character === 'leon' ? 'claire' : 'leon';
    return CHARACTERS[other].exclusiveKey;
  }

  exclusiveItemFor() {
    return this.char.exclusiveItem[this.scenario];
  }

  /** boss already down from a previous run? */
  bossAlive(bossId) {
    if (this.bossesKilled.has(bossId)) return false;
    return true;
  }

  recordBossKill(bossId) {
    this.bossesKilled.add(bossId);
    if (bossId === 'tyrant') this.setFlag('boss_tyrant_dead');
    if (bossId === 'g_strain') this.setFlag('boss_gstrain_dead');
  }

  /* ---------------- zapping: carry into the next run ---------------- */

  /**
   * Build the state for the second run from this one.
   * @param {object} opts {character:'claire', scenario:'b', stashItems:[{kind,qty}], medallions:[...]}
   */
  toNextRun({ character, scenario = 'b', stashItems = [], medallions = [] }) {
    const next = new ScenarioState();
    next.character = character || (this.character === 'leon' ? 'claire' : 'leon');
    next.scenario = scenario;
    next.runNumber = this.runNumber + 1;

    // world switches persist — that is the whole point of zapping
    next.flags = { ...this.freshFlags(), ...this.flags };
    // the medallions the A-runner already slotted stay slotted
    next.medallionsPlaced = new Set(medallions);

    // containers stay looted
    next.looted = new Set(this.looted);

    // dead bosses stay dead; living ones carry their damage narrative over
    next.bossesKilled = new Set(this.bossesKilled);

    // item box stash transfers to the next protagonist
    next.stash = stashItems.map((i) => ({ ...i }));

    next.log = [...this.log, { t: 'zap', from: `${this.character}/${this.scenario}`, to: `${next.character}/${next.scenario}`, at: performance.now() }];
    return next;
  }

  /* ---------------- serialization ---------------- */
  serialize() {
    return {
      character: this.character,
      scenario: this.scenario,
      runNumber: this.runNumber,
      flags: { ...this.flags },
      looted: [...this.looted],
      bossesKilled: [...this.bossesKilled],
      stash: this.stash.map((s) => ({ ...s })),
      medallionsPlaced: [...this.medallionsPlaced],
      completed: this.completed,
      endingId: this.endingId,
      log: this.log.slice(-40),
    };
  }

  static deserialize(d) {
    const s = new ScenarioState();
    if (!d) return s;
    s.character = d.character || 'leon';
    s.scenario = d.scenario || 'a';
    s.runNumber = d.runNumber || 1;
    s.flags = { ...s.freshFlags(), ...(d.flags || {}) };
    s.looted = new Set(d.looted || []);
    s.bossesKilled = new Set(d.bossesKilled || []);
    s.stash = (d.stash || []).map((x) => ({ ...x }));
    s.medallionsPlaced = new Set(d.medallionsPlaced || []);
    s.completed = !!d.completed;
    s.endingId = d.endingId || null;
    s.log = d.log || [];
    return s;
  }

  /** human-readable summary used on the scenario select screen */
  summary() {
    return `${this.char.name} · ${SCENARIOS[this.scenario].label} · RUN ${this.runNumber}`;
  }
}

/* ============================================================
   Endings — the pairing of A and B runs determines the epilogue
   ============================================================ */
export const ENDINGS = {
  true_escape: {
    id: 'true_escape',
    title: 'ENDING — TRUE ESCAPE',
    requires: 'both',
    text: (ctx) => `Two survivors, one night, and a building that ate everyone else.

${ctx.aName} went in first and opened the way. ${ctx.bName} walked through the door that was left ajar.
The vaccine left the sub-level at 04:12. Raccoon City did not survive the week, but you did.

Both routes completed. The R.P.D. files were sealed and never reopened.`,
  },
  solo_escape: {
    id: 'solo_escape',
    title: 'ENDING — SOLO ESCAPE',
    requires: 'one',
    text: (ctx) => `${ctx.charName} cleared the sub-level alone.

The other half of this night is still unwritten. Start a Scenario B run
to see what the other survivor found in the rooms you emptied.`,
  },
  consumed: {
    id: 'consumed',
    title: 'ENDING — CONSUMED',
    requires: 'none',
    text: (ctx) => `The building kept what it was owed.

${ctx.charName} reached the sub-level but never left it.
Somewhere above, a typewriter still holds a half-finished page.`,
  },
  dead: {
    id: 'dead',
    title: 'YOU DIED',
    requires: 'none',
    text: (ctx) => `The corridor stayed silent for a long time after.

Kills: ${ctx.kills} · Damage taken: ${Math.round(ctx.damageTaken)}
${ctx.hint || 'Press on. The typewriter is not far.'}`,
  },
};

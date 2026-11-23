// ============================================================
// fullgame.mjs — proves Hollow Creek can be finished, start to end.
//   node server.js 5174 &  node test/fullgame.mjs [shotDir] [--astro]
//   --astro: play the Astrocade build instead, inside the sandboxed 720×1280
//   iframe of dist/astro-harness (see tools/astrocade/harness.mjs)
//
// 1. A static check over the room data: starting from the Front Desk
//    with nothing, every locked door, key, puzzle and story beat can be
//    reached in some order (no softlocks, no missing items).
// 2. A real playthrough from the title screen: NEW GAME, the prologue,
//    then every step of the walkthrough using in-game actions — walking
//    onto items, pressing E at objects, typing codes on the keypad,
//    shooting the boss with the shotgun — through the ending.
// Cutscenes are skipped and ordinary zombies are cleared with a debug
// kill; the point here is that the route exists and every beat fires.
// ============================================================
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ASTRO = process.argv.includes('--astro');
const shotDir = process.argv.slice(2).find((a) => !a.startsWith('--')) || null;
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
const errors = [];
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: ASTRO ? { width: 720, height: 1280 } : { width: 960, height: 600 } });
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
let target = page;   // where the game runs: the page, or the Astrocade build's sandboxed iframe
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

let shotN = 0;
const shot = async (name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${String(++shotN).padStart(2, '0')}-${name}.png` }); };
const ev = (fn, arg) => target.evaluate(fn, arg);
const waitFor = async (fn, label, ms = 30000, arg) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await ev(fn, arg)) return;
    await page.waitForTimeout(80);
  }
  throw new Error('timed out: ' + label);
};
const step = (msg) => console.log('·', msg);

/** skip cutscenes until `done` holds with no cutscene playing */
const skipUntil = async (done, label, ms = 40000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await ev((src) => ({ cine: window.game.cine.active, ok: !!(0, eval)(src)() }), `(${done})`);
    if (st.ok && !st.cine) return;
    if (st.cine) await ev(() => window.game.cine.skip());
    await page.waitForTimeout(90);
  }
  throw new Error('timed out skipping to: ' + label);
};
/** read through any open dialogue box (E / Enter, as a player would) */
const readDialogue = async () => {
  for (let i = 0; i < 60; i++) {
    if (!(await ev(() => window.game.ui.dialogueOpen))) return;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(70);
  }
  throw new Error('dialogue never closed');
};
const go = (x, z, yaw = null) => ev(([x, z, yaw]) => {
  const p = window.game.player;
  p.x = x; p.z = z; if (yaw != null) p.yaw = yaw;
  p.state = 'idle'; p.applyTransform();
}, [x, z, yaw]);
const room = () => ev(() => window.game.state.roomId);
const flag = (f) => ev((f) => !!window.game.scenario.flags[f], f);
const has = (k) => ev((k) => window.game.inventory.has(k), k);
const objective = () => ev(() => window.game.objective);
/** ordinary zombies and dogs are cleared so the route stays deterministic */
const clearRoom = () => ev(() => {
  const g = window.game;
  for (const e of g.enemies.slice()) {
    if (e.isBoss) continue;
    if (e.alive) e.damage(9999, { source: 'debug', type: 'bullet', dir: 0 });
    else if (e.downed) {                     // a body that will get up: remove it for good
      g.enemiesDead.add(e.deathKey);
      g.roster.delete(e.deathKey);
      g.removeEnemy(e); e.dispose?.();
    }
  }
  if (g.player.grabbedBy) g.player.releaseGrab(false);
});
/** walk through the door leading to `to` */
const door = async (to) => {
  await readDialogue();                 // a file read on arrival may be open
  const from = await room();
  await ev((to) => {
    const g = window.game;
    const d = g.walkZone.doors.find((d) => d.to.room === to);
    if (!d) throw new Error('no door to ' + to);
    g.player.x = d.x; g.player.z = d.z; g.player.applyTransform();
    g.useDoor(d);
  }, to);
  await waitFor((to) => window.game.state.roomId === to && !window.game.transitioning, `door ${from} -> ${to}`, 15000, to);
  await page.waitForTimeout(250);
  await readDialogue();
};
/** walk onto a pickup of this kind and wait for it to land in the inventory (files are read on the spot) */
const pick = async (kind) => {
  await readDialogue();
  const spot = await ev((k) => {
    const p = window.game.pickups.find((p) => p.kind === k);
    return p && { x: p.x, z: p.z };
  }, kind);
  if (!spot && kind.startsWith('file_') && await ev((k) => window.game.filesRead?.has(k), kind)) { step(`read ${kind} (on the way in)`); return; }
  assert.ok(spot, `${kind} is lying in ${await room()}`);
  await go(spot.x, spot.z);
  if (kind.startsWith('file_')) {
    // it may already have been read when Nora walked in over it
    await waitFor((k) => window.game.filesRead?.has(k), `read ${kind}`, 5000, kind);
    await readDialogue();
    step(`read ${kind}`);
    return;
  }
  try {
    await waitFor((k) => window.game.inventory.has(k), `pick up ${kind}`, 5000, kind);
  } catch (err) {
    console.log('STATE', JSON.stringify(await ev(() => {
      const g = window.game;
      return { room: g.state.roomId, modal: g.ui.modalOpen, dlg: g.ui.dialogueOpen, cine: g.cine.active, trans: g.transitioning,
        hp: g.player.hp, pstate: g.player.state, grabbed: !!g.player.grabbedBy, items: g.inventory.items.map((i) => i.kind) };
    })));
    throw err;
  }
  step(`picked up ${kind}`);
};
/** stand at an interactable (by label or type) and press E */
const useAt = async (match) => {
  await readDialogue();
  const it = await ev((m) => {
    const all = window.game.walkZone.interactables || [];
    const it = all.find((i) => i.label === m || i.type === m || i.id === m);
    return it && { x: it.x, z: it.z };
  }, match);
  assert.ok(it, `${match} exists in ${await room()}`);
  await go(it.x, it.z);
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(250);
};
/** press E at something that answers with a dialogue (drawers animate open first) */
const useAndRead = async (match) => {
  await useAt(match);
  await waitFor(() => window.game.ui.dialogueOpen || window.game.ui.keypadOpen || window.game.cine.active, `${match} responds`, 4000);
  if (await ev(() => window.game.ui.dialogueOpen)) await readDialogue();
};
const typeCode = async (code) => {
  await waitFor(() => window.game.ui.keypadOpen, 'keypad opens', 5000);
  for (const d of code) { await page.keyboard.press('Digit' + d); await page.waitForTimeout(60); }
  await waitFor(() => !window.game.ui.keypadOpen, 'keypad closes', 5000);
};

if (ASTRO) {
  await page.goto('http://localhost:5174/dist/astro-harness/host.html', { waitUntil: 'load' });
  for (let i = 0; i < 200 && target === page; i++) {
    target = page.frames().find((f) => f.url().includes('/play/index.html')) || page;
    await page.waitForTimeout(50);
  }
  await target.waitForFunction(() => window.game && !document.getElementById('boot'), null, { timeout: 30000 });
  assert.equal(await ev(() => { try { localStorage.length; return 'open'; } catch (_) { return 'blocked'; } }), 'blocked', 'sandboxed like Astrocade');
  step('Astrocade build in a sandboxed 720×1280 iframe');
} else {
  await page.goto('http://localhost:5174/', { waitUntil: 'load' });
}
await page.waitForTimeout(1800);

/* ============================================================
   1. STATIC: every lock can be opened, every beat reached
   ============================================================ */
const reach = await ev(() => {
  const R = window.game.rooms;
  const chapterRooms = ['checkpoint', 'main_hall', 'west_corridor', 'east_corridor', 'dark_room', 'operations', 'library', 'stars_office', 'jail', 'parking', 'lab'];
  // what each interaction needs and gives (mirrors game.js / chapter.js)
  const beats = [
    { id: 'fire panel', room: 'operations', needs: [], flags: ['vault_open', 'stairs_open'] },
    { id: 'marsh locker 417', room: 'stars_office', needs: [], knows: 'file_roster', items: ['fuse', 'weapon_shotgun'], flags: ['locker_open'] },
    { id: 'wes reunion', room: 'parking', needs: [], flags: ['wes_reunited'] },
    { id: 'generator', room: 'parking', needs: ['fuse', 'jerry_can'], needFlags: ['wes_reunited'], flags: ['power_on'] },
    { id: 'radio', room: 'operations', needs: [], needFlags: ['power_on'], flags: ['radio_called'], items: ['radio_notes'] },
    { id: 'sheriff', room: 'lab', needs: ['weapon_shotgun'], flags: ['boss_sheriff_dead', 'case_taken'] },
    { id: 'hatch 1937', room: 'lab', needs: [], knows: 'radio_notes', needFlags: ['boss_sheriff_dead'], flags: ['hatch_open'] },
  ];
  const inv = new Set(), flags = new Set(), seen = new Set(['checkpoint']), done = new Set(), log = [];
  const doorOk = (d) => {
    if (!d.lock) return true;
    return (!d.lock.key || inv.has(d.lock.key)) && (!d.lock.flag || flags.has(d.lock.flag));
  };
  let changed = true, ending = false;
  while (changed) {
    changed = false;
    for (const id of [...seen]) {
      const r = R[id];
      for (const it of r.items || []) {
        if (it.if && it.if !== 'scenario_a' && !flags.has(it.if)) continue;
        if (!inv.has(it.kind)) { inv.add(it.kind); changed = true; log.push(`${it.kind} @ ${id}`); }
      }
      for (const p of r.props || []) {
        if (p.type === 'drawer') for (const c of p.contents || []) if (!inv.has(c.kind)) { inv.add(c.kind); changed = true; log.push(`${c.kind} @ ${id} (${p.label})`); }
        if (p.type !== 'door') continue;
        if (p.to.cinematic === 'ending' && doorOk(p)) ending = true;
        if (p.to.cinematic || !R[p.to.room]) continue;
        if (!seen.has(p.to.room) && doorOk(p)) { seen.add(p.to.room); changed = true; log.push(`enter ${p.to.room}`); }
      }
    }
    for (const b of beats) {
      if (done.has(b.id) || !seen.has(b.room)) continue;
      if (!b.needs.every((k) => inv.has(k)) || !(b.needFlags || []).every((f) => flags.has(f))) continue;
      if (b.knows && !inv.has(b.knows)) continue;
      done.add(b.id); changed = true; log.push(`beat: ${b.id}`);
      for (const f of b.flags || []) flags.add(f);
      for (const k of b.items || []) inv.add(k);
    }
  }
  return { ending, unreached: chapterRooms.filter((r) => !seen.has(r)), beats: [...done], log };
});
console.log('REACHABILITY', reach.ending ? 'ending reachable' : 'ENDING NOT REACHABLE', '| unreached rooms:', reach.unreached);
assert.equal(reach.ending, true, 'the culvert ending is reachable from the Front Desk');
assert.deepEqual(reach.unreached, [], 'every room of the Sheriff\'s Office can be entered');
assert.equal(reach.beats.length, 7, 'every story beat fires');

/* ============================================================
   2. PLAYTHROUGH: NEW GAME → the end
   ============================================================ */
await target.click('#title button[data-act="new"]');   // also gives the game frame keyboard focus
await skipUntil(() => window.game.prologue.stage === 'street', 'prologue street');
await ev(() => { window.game.godmode = true; });
step('prologue: Route 9');
await door('pr_laundromat');
await skipUntil(() => window.game.prologue.stage === 'wave', 'laundromat fight');
step('prologue: laundromat fight');
await waitFor(() => {
  const g = window.game;
  for (const e of g.enemies) if (e.alive && e.deathKey?.startsWith('pr_wave:')) e.damage(9999, { source: 'debug', type: 'bullet', dir: 0 });
  return g.prologue.stage !== 'wave';
}, 'wave cleared', 40000);
await skipUntil(() => window.game.prologue.stage === 'town', 'bridge crash');
step('prologue: bridge');
await door('pr_front_street');
await clearRoom();
await ev(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.cinematic === 'prologue_end')); });
// the hand-off ends with Pruitt's objective; wait for that, not just the room
await skipUntil(() => window.game.state.roomId === 'checkpoint' && window.game.chapter.introDone, 'into the Sheriff\'s Office');
assert.equal(await ev(() => window.game.prologue.active), false, 'prologue hands over');
await shot('front-desk');

// --- Front Desk: Pruitt ---
await ev(() => { const g = window.game; const n = g.walkZone.guideNpcs[0]; g.player.x = n.x - 0.9; g.player.z = n.z + 0.6; g.player.applyTransform(); });
await page.waitForTimeout(200);
await page.keyboard.press('KeyE');
await waitFor(() => window.game.ui.dialogueOpen, 'Pruitt talks');
await shot('pruitt');
await readDialogue();
assert.ok(await flag('guide_briefed'), 'Pruitt briefed');
step('Pruitt briefed: ' + await objective());
await page.waitForTimeout(1800);
await clearRoom();

// --- Main Lobby → East Hall: the Records key ---
await door('main_hall');
await clearRoom();
assert.equal((await ev(() => window.game.walkZone.doors.find((d) => d.to.room === 'parking').lock.flag)), 'stairs_open');
await door('east_corridor');
await clearRoom();
await useAndRead("LIEUTENANT'S DESK");
assert.ok(await has('records_key'), 'RECORDS KEY from the lieutenant\'s desk');
step('records key');
await useAndRead('FILING CABINET');

// --- West Hall → Records Room: the Dispatch key and the roster ---
await door('main_hall');
await door('west_corridor');
await clearRoom();
await door('library');
await clearRoom();
assert.equal(await has('records_key'), false, 'the Records Key is discarded once used');
assert.ok(await flag('used_records_key'), '...and the door stays open');
await pick('dispatch_key');
await pick('file_roster');
await shot('records-room');

// --- Detective Bureau: Marsh's locker, 417 ---
await door('west_corridor');
await door('main_hall');
await door('east_corridor');
await door('stars_office');
await clearRoom();
await useAt("MARSH'S LOCKER");
await typeCode('999');                          // a wrong guess first
assert.equal(await flag('locker_open'), false, 'a wrong combination does nothing');
await useAt("MARSH'S LOCKER");
await typeCode('417');
await readDialogue();
assert.ok(await has('fuse'), 'MAIN FUSE from Marsh\'s locker');
assert.ok(await has('weapon_shotgun'), 'shotgun from Marsh\'s locker');
step('locker 417: fuse + shotgun');
await shot('bureau-locker');

// --- Dispatch: the fire panel ---
await door('east_corridor');
await door('main_hall');
await door('west_corridor');
await door('operations');
await clearRoom();
await useAndRead('radio');                      // no power yet: it says so
assert.equal(await flag('radio_called'), false);
await useAndRead('FIRE PANEL');
assert.ok(await flag('stairs_open'), 'fire panel releases the basement stairs');
assert.ok(await flag('vault_open'), 'and the armory cage');
step('fire panel thrown');
await page.waitForTimeout(700);
await pick('magnum_part_a');

// --- Basement: the motor pool, Wes ---
await door('west_corridor');
await door('main_hall');
await door('parking');
await skipUntil(() => window.game.scenario.flags.wes_reunited, 'Wes reunion');
await clearRoom();
assert.ok(await ev(() => !!window.game.chapter.wes), 'Wes is in the motor pool');
step('Wes reunited: ' + await objective());
await pick('jerry_can');
await useAt('generator');
await skipUntil(() => window.game.scenario.flags.power_on, 'generator starts');
step('power on');
await shot('power-on');

// save at the motor pool typewriter, reload, and check the night resumes
await ev(() => window.game.doSave('slot1'));
await ev(() => window.game.loadSave('slot1'));
await waitFor(() => window.game.state.roomId === 'parking' && !window.game.transitioning, 'save loads', 10000);
await page.waitForTimeout(600);
assert.ok(await flag('power_on'), 'power survives a save');
assert.ok(await ev(() => window.game.chapter.active && !!window.game.chapter.wes), 'Wes is back at his post after loading');
step('save + load at the motor pool');
await ev(() => { window.game.godmode = true; });

// --- Holding cells: Okafor's keycard (the east hall door works now too) ---
await door('jail');
await clearRoom();
await pick('me_keycard');
await pick('file_cellnote');
await door('east_corridor');                    // the electric door opens with power on
step('holding cells → east hall with power');

// --- Dispatch radio ---
await door('main_hall');
await door('west_corridor');
await door('operations');
await clearRoom();
await useAt('radio');
await skipUntil(() => window.game.scenario.flags.radio_called, 'radio call');
assert.ok(await ev(() => window.game.filesRead.has('radio_notes')), 'radio notes with the hatch code');
step('radio call: ' + await objective());

// --- Back down: the medical examiner ---
await door('west_corridor');
await door('main_hall');
await door('parking');
await clearRoom();
await door('lab');
await skipUntil(() => window.game.scenario.flags.wes_in_lab, 'Wes follows');
await clearRoom();
// the hatch keypad refuses input while the Sheriff lives
await go(0.5, 0.5);
await page.waitForTimeout(300);
await go(0, -2.4);
await skipUntil(() => window.game.chapter.bossSpawned, 'the Sheriff wakes');
await shot('boss');
step('boss fight');

// equip the shotgun and fight it with real shots
await ev(() => {
  const g = window.game;
  const sg = g.inventory.find('weapon_shotgun');
  g.useItem(sg.uid);
});
assert.equal(await ev(() => window.game.player.weapon.id), 'shotgun');
const t0 = Date.now();
while (!(await flag('boss_sheriff_dead'))) {
  assert.ok(Date.now() - t0 < 90000, 'the Sheriff dies within 90 s of shooting');
  await ev(() => {
    const g = window.game, p = g.player, b = g.chapter.boss;
    if (!b || !b.alive) return;
    // keep ~2.6 m off him and face him
    const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz) || 1;
    if (d > 3.2 || d < 2.0) { p.x = b.x - dx / d * 2.6; p.z = b.z - dz / d * 2.6; }
    p.yaw = Math.atan2(b.x - p.x, b.z - p.z);
    if (p.grabbedBy) p.releaseGrab(false);
    p.state = 'idle'; p.aiming = true; p.applyTransform();
    if (p.clip <= 0 && p.reloadState <= 0) p.startReload?.();
    p.tryFire();
  });
  await page.waitForTimeout(120);
}
step(`Sheriff down — Wes fired ${await ev(() => window.game.chapter.wes?.shots ?? 0)} rounds`);
await skipUntil(() => window.game.scenario.flags.case_taken, 'aftermath');
assert.ok(await has('sample_case'), 'Dr. Okafor\'s sample case');

// --- The flood hatch: 1937 ---
await clearRoom();
await useAt('FLOOD HATCH KEYPAD');
await typeCode('1937');
await readDialogue();
assert.ok(await flag('hatch_open'), 'hatch accepts 1937');
step('hatch open');
await ev(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.cinematic === 'ending')); });
await waitFor(() => window.game.cine.active, 'ending starts', 8000);
await page.waitForTimeout(1500);
await shot('ending');
await skipUntil(() => window.game.ui.modalOpen, 'THE END card');
await shot('the-end');
const endText = await ev(() => document.getElementById('modalTitle').textContent);
assert.equal(endText, 'THE END');
await ev(() => window.game.ui.closeModal('title'));
await waitFor(() => window.game.ui.titleOpen, 'back at the title');
step('THE END → title');
if (ASTRO) {
  const lib = await ev(() => ({
    score: window.__libCalls.filter((c) => c[0] === 'score').map((c) => c[1]),
    saves: window.__libCalls.filter((c) => c[0] === 'save').length,
    haptics: window.__libCalls.filter((c) => c[0] === 'haptic').length,
  }));
  assert.equal(lib.score.length, 1, 'clear time posted to the leaderboard once');
  assert.ok(lib.haptics > 0, 'haptics played');
  step(`Astrocade: clear time ${lib.score[0]} s posted, ${lib.haptics} haptic moments`);
}

console.log('ERRORS', errors.length ? errors : 'none');
assert.equal(errors.length, 0);
await browser.close();
console.log('FULL GAME OK');

// ============================================================
// prologue.mjs — plays the Hollow Creek prologue end to end.
//   node server.js 5174 &  node test/prologue.mjs [shotDir]
// Watches each cutscene for a moment (screenshots), skips it, and
// checks the world state each scene is supposed to leave behind.
// ============================================================
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const shotDir = process.argv[2] || null;
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
const errors = [];
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const shot = async (name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.png` }); };
const state = () => page.evaluate(() => {
  const g = window.game;
  return {
    room: g.state.roomId, stage: g.prologue.stage, active: g.prologue.active,
    cine: g.cine.active, x: +g.player.x.toFixed(2), z: +g.player.z.toFixed(2),
    visible: g.player.mesh.visible, hud: !document.getElementById('hud').classList.contains('hidden'),
    enemies: g.enemies.filter((e) => e.alive).length, flags: { ...g.scenario.flags },
    objective: g.objective, vehicles: (g.walkZone?.vehicles || []).length,
  };
});
const waitFor = async (fn, ms = 20000, label = '') => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await page.evaluate(fn)) return;
    await page.waitForTimeout(100);
  }
  throw new Error('timed out waiting for ' + label);
};
const skip = () => page.evaluate(() => window.game.cine.skip());
/** keep skipping scenes until `done` holds with no scene playing — one scene can
    start straight after another, so "no scene right now" is not "arrived" */
const skipUntil = async (done, label, ms = 30000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const st = await page.evaluate((src) => ({ cine: window.game.cine.active, ok: !!(0, eval)(src)() }), `(${done})`);
    if (st.ok && !st.cine) return;
    if (st.cine) await skip();
    await page.waitForTimeout(100);
  }
  throw new Error('timed out skipping to ' + label);
};
/** every collision rect in the current room has real coordinates */
const blockersValid = () => page.evaluate(() => window.game.walk.blockers.every((b) =>
  b.type !== 'rect' || [b.x1, b.z1, b.x2, b.z2].every(Number.isFinite)));
/** scene-level objects that are not the player, a light or an effect sprite */
const strays = () => page.evaluate(() => {
  const g = window.game;
  return g.scene.children.filter((o) => o !== g.player?.mesh && !o.isLight && !o.isSprite).length;
});
const visibleMeshes = () => page.evaluate(() => {
  let n = 0;
  window.game.scene.traverse((o) => { if (o.isMesh) n++; });
  return n;
});

await page.goto('http://localhost:5174/', { waitUntil: 'load' });
await page.waitForTimeout(1800);
assert.ok(await page.$('#title button[data-act="new"]'), 'title has NEW GAME');
assert.equal(await page.$('#title button[data-act="prologue"]'), null, 'the story is NEW GAME; no separate prologue entry');

/* ---- 0. an earlier run first: its player model must not linger in the next one ---- */
await page.evaluate(() => window.game.chapter.debugStart('main_hall'));
await page.waitForTimeout(800);
await page.evaluate(() => window.game.toTitle());

/* ---- 1. arrivals ---- */
await page.evaluate(() => { window.game.prologue.begin(); });
await waitFor(() => window.game.cine.active, 8000, 'arrivals start');
const leftovers = await page.evaluate(() => {
  // humanoid rigs hanging off the scene that are neither the player nor an enemy
  const g = window.game;
  const enemyRoots = new Set(g.enemies.map((e) => e.model.root));
  return g.scene.children.filter((o) => o !== g.player.mesh && !enemyRoots.has(o)
    && o.type === 'Group' && o.children[0]?.type === 'Group' && o.children[0].children.length > 14).length;
});
assert.equal(leftovers, 0, 'no previous player model left in the scene');

// cutscene lines use the typewriter dialogue box and wait for E / Enter
await waitFor(() => window.game.ui.dialogueOpen, 20000, 'first cutscene line');
const line1 = await page.evaluate(() => document.getElementById('dialogueText').textContent);
await page.waitForTimeout(150);
const typing = await page.evaluate(() => document.getElementById('dialogueText').textContent.length);
assert.ok(typing < 60, 'line types itself out');
await page.keyboard.press('Enter');                      // reveal
await page.keyboard.press('Enter');                      // next
await page.waitForTimeout(300);
const line2 = await page.evaluate(() => document.getElementById('dialogueText').textContent);
assert.equal(await page.evaluate(() => window.game.cine.active), true, 'Enter does not skip the scene');
assert.notEqual(line1, line2, 'dialogue advanced');
// ...and moves on by itself, so a scene can never sit waiting on a key
const before = await page.evaluate(() => document.getElementById('dialogueText').textContent);
let advanced = false;
for (const t = Date.now(); Date.now() - t < 9000;) {
  if (await page.evaluate((b) => document.getElementById('dialogueText').textContent !== b, before)) { advanced = true; break; }
  await page.waitForTimeout(100);
}
assert.ok(advanced, 'cutscene line moves on without a key press');
await page.waitForTimeout(1200); await shot('01-card');
await page.waitForTimeout(4200); await shot('02-cruiser');
await page.waitForTimeout(3200); await shot('03-nora');
await page.waitForTimeout(600);
await skip();
await waitFor(() => !window.game.cine.active, 5000, 'arrivals end');
let s = await state();
console.log('AFTER ARRIVALS', s);
assert.equal(s.room, 'pr_route9');
assert.equal(s.stage, 'street');
assert.ok(s.visible && s.hud, 'player + HUD back');
assert.equal(s.vehicles, 2, 'cruiser and semi parked');
assert.ok(await blockersValid(), 'route 9 collision is valid');
await page.waitForTimeout(400); await shot('04-route9-play');

/* ---- 2. meeting ---- */
await page.evaluate(() => {
  const g = window.game;
  g.useDoor(g.walkZone.doors.find((d) => d.to.room === 'pr_laundromat'));
});
await waitFor(() => window.game.cine.active && window.game.state.roomId === 'pr_laundromat', 10000, 'meeting start');
await page.waitForTimeout(4500); await shot('05-meeting');
await page.waitForTimeout(3000); await shot('06-meeting-wes');
await skip();
await waitFor(() => !window.game.cine.active, 5000, 'meeting end');
await page.waitForTimeout(2000);
s = await state();
console.log('WAVE', s);
assert.equal(s.stage, 'wave');
assert.ok(s.enemies >= 2, 'first zombies are in');
await shot('07-wave');

// the street door is held shut during the fight
const locked = await page.evaluate(() => window.game._doorPassable(window.game.walkZone.doors[0]));
assert.equal(locked, false);
assert.ok(await blockersValid(), 'laundromat collision is valid (the table had NaN bounds)');

// let the fight run: nothing may jump across the room in one frame, and Wes shoots
await page.evaluate(() => {
  const g = window.game;
  g.godmode = true; g.player.hp = 9999;
  window.__maxJump = 0;
  const last = new Map();
  const orig = g.update.bind(g);
  g.update = (dt) => {
    orig(dt);
    for (const e of g.enemies) {
      const prev = last.get(e);
      if (prev) window.__maxJump = Math.max(window.__maxJump, Math.hypot(e.x - prev.x, e.z - prev.z));
      last.set(e, { x: e.x, z: e.z });
    }
  };
});
await page.waitForTimeout(14000);
await shot('07b-wes-shooting');
const fight = await page.evaluate(() => ({ jump: window.__maxJump, wes: window.game.prologue.wesShots }));
console.log('FIGHT', fight);
// A teleport was 6+ m in one frame (the NaN table) and the old instant shove
// was 1.25-1.9 m. The shove now slides over 0.24 s with an ease-out, so its
// first frame can cover ~0.6-0.8 m when the frame rate is low (dt capped 0.05).
assert.ok(fight.jump < 1.0, `no zombie teleports (largest single-frame move ${fight.jump.toFixed(2)} m)`);
assert.ok(fight.wes > 0, 'Wes fires at the zombies');

/* ---- 3. clear the wave (kill on spawn) ---- */
await page.evaluate(() => { window.game.godmode = true; window.game.player.hp = 9999; });
const t0 = Date.now();
while (Date.now() - t0 < 40000) {
  const st = await page.evaluate(() => {
    const g = window.game;
    for (const e of g.enemies) if (e.alive && e.deathKey?.startsWith('pr_wave:')) e.damage(999, { type: 'handgun', dir: 0 });
    return { stage: g.prologue.stage, cine: g.cine.active };
  });
  if (st.stage !== 'wave') break;
  await page.waitForTimeout(250);
}
await waitFor(() => window.game.cine.active, 10000, 'escape scene');
await page.waitForTimeout(2500); await shot('08-escape');
await skip();

/* ---- 4. the bridge ---- */
await waitFor(() => window.game.cine.active && window.game.state.roomId === 'pr_bridge', 15000, 'crash scene');
await page.waitForTimeout(5500); await shot('09-drive');
await page.waitForTimeout(6500); await shot('10-bridge-opening');
await page.waitForTimeout(11000); await shot('11-tanker');
await page.waitForTimeout(4200); await shot('12-explosion');
await page.waitForTimeout(3600); await shot('12b-separated');
// no skip and no key presses: the whole crash scene must play out by itself
await waitFor(() => !window.game.cine.active, 150000, 'crash scene to finish on its own (was stuck on a line)');
await page.waitForTimeout(800);
s = await state();
console.log('AFTER CRASH', s);
assert.equal(s.stage, 'town');
assert.ok(s.flags.pr_bridge_crashed);
assert.ok(s.z < -7, 'player on the town side');
assert.equal(s.vehicles, 2, 'wreck left on the bridge');
assert.ok(s.enemies >= 2, 'bridge zombies spawn after the crash');
assert.ok(await blockersValid(), 'bridge collision is valid');
await shot('13-bridge-play');

// a retry rebuilds the same aftermath
await page.evaluate(() => window.game.loadRoom('pr_bridge', null, {}));
await page.waitForTimeout(600);
s = await state();
assert.equal(s.vehicles, 2, 'aftermath rebuilt on reload');

/* ---- 5. Front Street → sheriff ---- */
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.room === 'pr_front_street')); });
await waitFor(() => window.game.state.roomId === 'pr_front_street' && !window.game.transitioning, 10000, 'front street');
await page.waitForTimeout(800); await shot('14-front-street');
assert.ok(await blockersValid(), 'front street collision is valid');
for (const [x, z, n] of [[0, 0, '15-front-mid'], [0, -10, '16-front-north']]) {
  await page.evaluate(([x, z]) => { const p = window.game.player; p.x = x; p.z = z; p.applyTransform(); }, [x, z]);
  await page.waitForTimeout(500); await shot(n);
}
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.cinematic)); });
await waitFor(() => window.game.cine.active, 5000, 'sheriff door scene');
await page.waitForTimeout(3500); await shot('17-sheriff');
// the doors lead inside now: the prologue hands over to the Sheriff's Office
await skipUntil(() => window.game.state.roomId === 'checkpoint' && window.game.chapter.introDone, 'hand-off');
await shot('18-front-desk');
assert.equal(await page.evaluate(() => window.game.prologue.active), false, 'prologue hands over to the chapter');
assert.equal(await page.evaluate(() => window.game.chapter.active), true, 'the chapter takes over');
await page.evaluate(() => window.game.toTitle());
await waitFor(() => window.game.ui.titleOpen, 5000, 'back to title');
s = await state();
assert.equal(s.active, false, 'prologue resets at the title');
assert.equal(await strays(), 0, 'nothing from the run is left in the scene');
const meshesAfterRun1 = await visibleMeshes();

/* ---- 6. play it again: the second run starts clean and ends clean ---- */

// force feeding zombies so the bodies they eat are exercised too
await page.evaluate(() => { window.game.prologue.begin(); });
await skipUntil(() => window.game.prologue.stage === 'street', 'run 2 street');
await page.evaluate(() => { for (const e of window.game.enemies) { e.makeFeast = true; e.hasFeasted = false; } });
await page.waitForTimeout(500);
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.room === 'pr_laundromat')); });
await skipUntil(() => window.game.prologue.stage === 'wave', 'run 2 wave');
await page.evaluate(() => { window.game.godmode = true; });
await waitFor(() => {
  const g = window.game;
  for (const e of g.enemies) if (e.alive) e.damage(999, { type: 'handgun', dir: 0 });
  return g.cine.active;
}, 40000, 'run 2 escape');
await skipUntil(() => window.game.prologue.stage === 'town', 'run 2 town');
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.room === 'pr_front_street')); });
await waitFor(() => window.game.state.roomId === 'pr_front_street' && !window.game.transitioning, 10000, 'run 2 front street');
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.cinematic)); });
await skipUntil(() => window.game.state.roomId === 'checkpoint' && window.game.chapter.introDone, 'run 2 hand-off');
await page.evaluate(() => window.game.toTitle());
await waitFor(() => window.game.ui.titleOpen, 5000, 'run 2 title');
assert.equal(await strays(), 0, 'nothing from run 2 is left in the scene');
assert.equal(await visibleMeshes(), meshesAfterRun1, 'run 2 leaves exactly what run 1 left');

console.log('ERRORS', errors.length ? errors : 'none');
assert.equal(errors.length, 0);
await browser.close();
console.log('PROLOGUE OK');

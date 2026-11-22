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

await page.goto('http://localhost:5174/', { waitUntil: 'load' });
await page.waitForTimeout(1800);
assert.ok(await page.$('#title button[data-act="prologue"]'), 'title has a PROLOGUE button');

/* ---- 0. a station run first: its survivor must not linger in the prologue ---- */
await page.evaluate(async () => { const g = window.game; await g.ui.beginRun(g, 'claire', 'a', 'standard'); });
await page.waitForTimeout(800);
await page.evaluate(() => window.game.toTitle());

/* ---- 1. arrivals ---- */
await page.evaluate(() => { window.game.prologue.begin(); });
await waitFor(() => window.game.cine.active, 8000, 'arrivals start');
const leftovers = await page.evaluate(() => {
  let n = 0;
  window.game.scene.traverse((o) => { if (o.isMesh && o.material?.color?.getHex() === 0x9e3630) n++; });
  return n;
});
assert.equal(leftovers, 0, 'no previous survivor left in the scene');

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
await skip();
await waitFor(() => !window.game.cine.active, 8000, 'crash end');
await page.waitForTimeout(800);
s = await state();
console.log('AFTER CRASH', s);
assert.equal(s.stage, 'town');
assert.ok(s.flags.pr_bridge_crashed);
assert.ok(s.z < -7, 'player on the town side');
assert.equal(s.vehicles, 2, 'wreck left on the bridge');
assert.ok(s.enemies >= 2, 'bridge zombies spawn after the crash');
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
for (const [x, z, n] of [[0, 0, '15-front-mid'], [0, -10, '16-front-north']]) {
  await page.evaluate(([x, z]) => { const p = window.game.player; p.x = x; p.z = z; p.applyTransform(); }, [x, z]);
  await page.waitForTimeout(500); await shot(n);
}
await page.evaluate(() => { const g = window.game; g.useDoor(g.walkZone.doors.find((d) => d.to.cinematic)); });
await waitFor(() => window.game.cine.active, 5000, 'ending');
await page.waitForTimeout(3500); await shot('17-sheriff');
await skip();
await waitFor(() => window.game.ui.modalOpen, 8000, 'complete card');
await shot('18-complete');
await page.evaluate(() => window.game.ui.closeModal('title'));
await waitFor(() => window.game.ui.titleOpen, 5000, 'back to title');
s = await state();
assert.equal(s.active, false, 'prologue resets at the title');

console.log('ERRORS', errors.length ? errors : 'none');
assert.equal(errors.length, 0);
await browser.close();
console.log('PROLOGUE OK');

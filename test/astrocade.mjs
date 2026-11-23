// ============================================================
// test/astrocade.mjs — the Astrocade build, by touch, in a sandboxed iframe.
//
//   node tools/astrocade/build.mjs
//   ESBUILD=…/node_modules/esbuild node tools/astrocade/harness.mjs
//   node server.js 5174 &
//   node test/astrocade.mjs [shotDir]
//
// Drives the on-screen controller with real touch events (CDP) at the
// 720×1280 iframe size Astrocade uses: title, walkthrough, NEW GAME, the
// D-pad, aim/fire, the bag, pause, help, tap-to-continue, the keypad, the
// cloud save across a reload, and the editor view.
// ============================================================
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const OUT = process.argv[2] || 'shots-astrocade';
fs.mkdirSync(OUT, { recursive: true });
const HOST = 'http://localhost:5174/dist/astro-harness/host.html';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 720, height: 1280 }, hasTouch: true });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

const step = (s) => console.log('· ' + s);
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });

async function gameFrame() {
  for (let i = 0; i < 200; i++) {
    const f = page.frames().find((fr) => fr.url().includes('/play/index.html'));
    if (f) return f;
    await page.waitForTimeout(50);
  }
  throw new Error('no game frame');
}
async function open(query = '') {
  await page.goto(HOST + query, { waitUntil: 'load' });
  const f = await gameFrame();
  await f.waitForFunction(() => window.game && !document.getElementById('boot'), null, { timeout: 30000 });
  await page.waitForTimeout(400);
  return f;
}
/** centre of an element in page pixels (the iframe sits at 0,0 at scale 1) */
async function centre(f, sel) {
  const r = await f.evaluate((s) => {
    const b = document.querySelector(s)?.getBoundingClientRect();
    return b && b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height } : null;
  }, sel);
  assert.ok(r, `visible: ${sel}`);
  return r;
}
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
  type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 6, radiusY: 6, force: 1 })),
});
async function tap(f, sel) {
  const c = await centre(f, sel);
  await touch('touchStart', [c]);
  await page.waitForTimeout(60);
  await touch('touchEnd', []);
  await page.waitForTimeout(120);
}
const waitFor = (f, fn, ms = 8000, what = 'condition', arg) =>
  f.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error('timed out: ' + what); });

/* ---------- 1. title + walkthrough ---------- */
let f = await open();
let s = await f.evaluate(() => ({
  cont: document.querySelector('#title button[data-act="load"]').disabled,
  ls: (() => { try { localStorage.length; return 'open'; } catch (_) { return 'blocked'; } })(),
}));
assert.equal(s.ls, 'blocked', 'sandboxed like Astrocade');
assert.equal(s.cont, true, 'CONTINUE is off with no cloud save');
await shot('01-title');
await tap(f, '#title button[data-act="walkthrough"]');
await waitFor(f, () => document.getElementById('modal').classList.contains('walkthrough'), 3000, 'walkthrough');
await shot('02-walkthrough');
await tap(f, '#modalActions button');
step('title walkthrough opens and closes by touch');

/* ---------- 2. NEW GAME → skip the intro ---------- */
await tap(f, '#title button[data-act="new"]');
await waitFor(f, () => window.game.cine.active, 15000, 'intro cutscene');
await page.waitForTimeout(1500);
await shot('03-intro');
await tap(f, '#cineSkip');
await waitFor(f, () => !window.game.cine.active && window.game.prologue.stage === 'street', 10000, 'route 9 in control');
await page.waitForTimeout(600);
await shot('04-route9');
step('NEW GAME, intro skipped with the SKIP tap');

/* ---------- 3. D-pad: walk, then walk + turn with one thumb ---------- */
const pos = () => f.evaluate(() => ({ x: window.game.player.x, z: window.game.player.z, yaw: window.game.player.yaw }));
const pad = await centre(f, '.tp-dpad');
let p0 = await pos();
await touch('touchStart', [{ x: pad.x, y: pad.y - pad.h * 0.38 }]);
await page.waitForTimeout(1300);
let mid = await f.evaluate(() => [...window.game.input.down]);
await touch('touchEnd', []);
let p1 = await pos();
const walked = Math.hypot(p1.x - p0.x, p1.z - p0.z);
assert.ok(mid.includes('up') && !mid.includes('left') && !mid.includes('right'), 'straight up is pure walk: ' + mid);
assert.ok(walked > 0.8, 'walked forward ' + walked.toFixed(2));
await touch('touchStart', [{ x: pad.x, y: pad.y }]);                         // centre: dead zone
await touch('touchMove', [{ x: pad.x + pad.w * 0.3, y: pad.y - pad.h * 0.3 }]); // slide to up-right
await page.waitForTimeout(700);
mid = await f.evaluate(() => [...window.game.input.down]);
await touch('touchEnd', []);
const p2 = await pos();
assert.ok(mid.includes('up') && mid.includes('right'), 'diagonal = walk + turn: ' + mid);
assert.ok(Math.abs(p2.yaw - p1.yaw) > 0.2, 'turned');
assert.equal(await f.evaluate(() => window.game.input.down.size), 0, 'released on lift');
step(`D-pad: walked ${walked.toFixed(1)} m, slid to walk + turn, released clean`);

/* ---------- 4. AIM latches, FIRE shoots, haptics fire ---------- */
const shots0 = await f.evaluate(() => window.game.stats.shotsFired);
await tap(f, '.tp-btn[data-id="aim"]');
await waitFor(f, () => window.game.player.aiming, 3000, 'aiming');
await page.waitForTimeout(400);
await tap(f, '.tp-btn[data-id="fire"]');
await page.waitForTimeout(500);
s = await f.evaluate(() => ({
  shots: window.game.stats.shotsFired,
  haptics: window.__libCalls.filter((c) => c[0] === 'haptic').length,
  lit: document.querySelector('.tp-btn[data-id="aim"]').classList.contains('on'),
}));
assert.equal(s.shots, shots0 + 1, 'one shot');
assert.ok(s.haptics >= 1, 'the shot buzzed');
assert.ok(s.lit, 'AIM stays lit while latched');
await shot('05-aiming');
await tap(f, '.tp-btn[data-id="aim"]');
await waitFor(f, () => !window.game.player.aiming, 3000, 'gun lowered');
step('AIM latch, FIRE, haptic, AIM release');

/* ---------- 5. RUN latch ---------- */
await tap(f, '.tp-btn[data-id="run"]');
assert.ok(await f.evaluate(() => window.game.input.isDown('run')), 'run held');
await tap(f, '.tp-btn[data-id="run"]');
assert.ok(!(await f.evaluate(() => window.game.input.isDown('run'))), 'run released');
step('RUN latches on and off');

/* ---------- 6. BAG, MENU (pause → walkthrough → back), "?" ---------- */
await tap(f, '.tp-small[data-id="bag"]');
await waitFor(f, () => window.game.inventoryUI.open, 3000, 'inventory');
await page.waitForTimeout(300);
await shot('06-bag');
await tap(f, '#invClose');
await waitFor(f, () => !window.game.inventoryUI.open, 3000, 'inventory closed');

await tap(f, '.tp-small[data-id="menu"]');
await waitFor(f, () => window.game.paused && !document.getElementById('modal').classList.contains('hidden'), 3000, 'pause');
await shot('07-pause');
await tap(f, '#modalActions button[data-value="walkthrough"]');
await waitFor(f, () => document.getElementById('modal').classList.contains('walkthrough'), 3000, 'walkthrough from pause');
await tap(f, '#modalActions button');
await waitFor(f, () => document.getElementById('modalTitle').textContent === 'PAUSED', 3000, 'back to pause');
await tap(f, '#modalActions button[data-value="resume"]');
await waitFor(f, () => !window.game.paused, 3000, 'resumed');

await tap(f, '.tp-small[data-id="help"]');
await waitFor(f, () => window.game.paused && document.getElementById('modal').classList.contains('walkthrough'), 3000, 'help');
await shot('08-help');
await tap(f, '#modalActions button');
await waitFor(f, () => !window.game.paused, 3000, 'help closed, play resumed');
step('BAG, MENU → WALKTHROUGH → RESUME, and "?" all by touch');

/* ---------- 7. tap to continue dialogue; keypad by taps ---------- */
await f.evaluate(() => { window.__dlg = window.game.ui.dialogue('WES', 'Front door! Get back from the glass.', [{ label: 'OK', value: 'ok' }]).then((v) => { window.__dlgDone = true; }); });
await page.waitForTimeout(1200);
await shot('09-dialogue');
await tap(f, '#dialogueText');
await page.waitForTimeout(300);
await tap(f, '#dialogueText');
await waitFor(f, () => window.__dlgDone, 4000, 'dialogue closed by tap');

await f.evaluate(() => { window.game.ui.keypad({ title: 'MARSH\'S LOCKER', length: 3 }).then((v) => { window.__code = v; }); });
await page.waitForTimeout(300);
await shot('10-keypad');
for (const d of ['4', '1', '7']) {
  const idx = await f.evaluate((dd) => [...document.querySelectorAll('#kpKeys button')].findIndex((b) => b.textContent === dd), d);
  await tap(f, `#kpKeys button:nth-child(${idx + 1})`);
}
await waitFor(f, () => window.__code === '417', 3000, 'code 417 entered');
await f.evaluate(() => { window.__code = 'pending'; window.game.ui.keypad({ title: 'HATCH', length: 4 }).then((v) => { window.__code = v; }); });
await page.waitForTimeout(200);
await tap(f, '#kpClose');
await waitFor(f, () => window.__code === null, 3000, 'STEP AWAY');
step('dialogue continues on tap; keypad takes 417 by taps; STEP AWAY closes it');

/* ---------- 8. cloud save survives a reload ---------- */
await f.evaluate(() => window.game.doSave('slot1'));
await page.waitForTimeout(700);
s = await f.evaluate(() => window.__libCalls.filter((c) => c[0] === 'save').map((c) => c[1]));
assert.ok(s.length >= 1, 'saved through lib');
const saveBytes = s[s.length - 1];
await f.evaluate(() => location.reload());
await page.waitForTimeout(500);
f = await gameFrame();
await f.waitForFunction(() => window.game && !document.getElementById('boot'), null, { timeout: 30000 });
s = await f.evaluate(() => ({ cont: document.querySelector('#title button[data-act="load"]').disabled }));
assert.equal(s.cont, false, 'CONTINUE is on after the reload');
step(`cloud save: ${saveBytes} bytes through lib.saveUserGameState, CONTINUE after reload`);

/* ---------- 9. the editor view ---------- */
f = await open('?mode=edit');
await shot('11-edit-mode');
s = await f.evaluate(() => ({ pad: getComputedStyle(document.getElementById('pad')).display }));
assert.equal(s.pad, 'none', 'no controller in the editor');
await tap(f, '#title button[data-act="new"]');
await page.waitForTimeout(1200);
s = await f.evaluate(() => ({ running: window.game.running, title: !document.getElementById('title').classList.contains('hidden') }));
assert.ok(!s.running && s.title, 'NEW GAME does nothing in the editor');
step('editor view: title only, nothing starts');

console.log('ERRORS', errors.length ? errors : 'none');
assert.equal(errors.length, 0, 'no page errors or failed requests');
console.log('ASTROCADE BUILD OK');
await browser.close();

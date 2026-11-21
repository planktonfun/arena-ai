// Round 10: limping must be a LOCOMOTION property, not just a pose.
// The body must lurch and stall, not glide at constant velocity.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);
// drive the REAL input object so every method the controller expects exists
await page.evaluate(() => {
  window.__fakeInput = (held) => {
    const real = window.game.input;
    const proxy = Object.create(real);
    proxy.isDown = (k) => k === held;
    proxy.wasPressed = () => false;
    proxy.take = () => false;
    proxy.axis = () => 0;
    proxy.consume = () => false;
    proxy.tankAxis = () => ({ f: held === 'forward' ? 1 : 0, t: 0 });
    proxy.endFrame = () => {};
    return proxy;
  };
});

// ---- 1. a walking healthy player moves at CONSTANT speed; a limper does not ----
const vel = await page.evaluate(async () => {
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  await g.loadRoom('main_hall', null, {});
  const p = g.player;

  const runWalk = (limping) => {
    p.hp = limping ? p.maxHp * 0.12 : p.maxHp;
    p.forcedLimp = false;
    p.limpGait = null; p.badLeg = null; p._lastGaitPhase = undefined;
    p.x = 0; p.z = 0; p.yaw = 0; p.applyTransform();
    const input = window.__fakeInput('forward');
    const speeds = [];
    let px = p.x, pz = p.z;
    for (let i = 0; i < 60 * 6; i++) {
      p.update(1/60, input, g.walk);
      const d = Math.hypot(p.x - px, p.z - pz) / (1/60);
      speeds.push(d); px = p.x; pz = p.z;
    }
    const valid = speeds.slice(20);       // skip spin-up
    const mean = valid.reduce((a,b)=>a+b,0)/valid.length;
    const sd = Math.sqrt(valid.reduce((a,b)=>a+(b-mean)**2,0)/valid.length);
    return { mean: +mean.toFixed(3), sd: +sd.toFixed(3),
             cv: +(sd/mean).toFixed(3),
             min: +Math.min(...valid).toFixed(3),
             max: +Math.max(...valid).toFixed(3),
             ratio: +(Math.max(...valid)/Math.max(0.001,Math.min(...valid))).toFixed(2) };
  };
  return { healthy: runWalk(false), limping: runWalk(true) };
});
ok('a healthy walk is evenly paced', vel.healthy.cv < 0.10, vel.healthy);
ok('a limping walk is NOT evenly paced', vel.limping.cv > 0.45, vel.limping);
ok('the limping body nearly stops at the stall', vel.limping.min < vel.limping.mean * 0.35, vel.limping);
ok('and lurches much faster than its average', vel.limping.max > vel.limping.mean * 1.4, vel.limping);
ok('the gait covers the same ground overall', Math.abs(vel.limping.mean - vel.healthy.mean * 0.55) < 0.35,
   { limp: vel.limping.mean, expected: +(vel.healthy.mean*0.55).toFixed(3) });

// ---- 2. the feet stop sliding: planted foot must sit under the body ----
const slide = await page.evaluate(async () => {
  const g = window.game;
  const p = g.player;
  p.hp = p.maxHp * 0.12; p.forcedLimp = false;
  p.limpGait = null; p.badLeg = null; p._lastGaitPhase = undefined;
  p.x = 0; p.z = 0; p.yaw = 0; p.applyTransform();
  const input = window.__fakeInput('forward');
  // during the stall the good foot is planted: the body must barely advance
  const samples = [];
  for (let i = 0; i < 60 * 8; i++) {
    const s = p.limpGait ? p.limpGait.phase : 0;
    const before = p.z;
    p.update(1/60, input, g.walk);
    samples.push({ s, dz: p.z - before });
  }
  // bucket by cycle phase
  const during = (lo, hi) => {
    const xs = samples.filter(x => x.s >= lo && x.s < hi).map(x => Math.abs(x.dz));
    return xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : 0;
  };
  const drive = during(0.15, 0.45);     // good leg pushing
  const stall = during(0.55, 0.68);     // transferring to the dead leg
  return { drivePerFrame: +drive.toFixed(5), stallPerFrame: +stall.toFixed(5),
           ratio: +(drive / Math.max(1e-9, stall)).toFixed(2) };
});
ok('the body crawls during the stall phase', slide.ratio > 3.0, slide);

// ---- 3. a turned zombie player lurches too ----
const turned = await page.evaluate(async () => {
  const g = window.game;
  const p = g.player;
  p.hasTurned = false; p.forcedLimp = false; p.state = 'idle';
  p.limpGait = null; p.wanderTarget = null;
  p.x = 0; p.z = 0; p.yaw = 0; p.hp = p.maxHp; p.applyTransform();
  p.state = 'dead'; p.turning = true; p.turnTimer = 99;
  p.updateTurning(0.016);
  // let it go somewhere far enough to measure
  p.wanderTarget = { x: 0, z: 8 };
  const speeds = [];
  let px = p.x, pz = p.z;
  for (let i = 0; i < 60 * 10; i++) {
    if (!p.wanderTarget || Math.hypot(p.wanderTarget.x-p.x, p.wanderTarget.z-p.z) < 0.7) {
      p.wanderTarget = { x: p.x, z: p.z + 5 };
    }
    p.updateWander(1/60);
    const d = Math.hypot(p.x-px, p.z-pz) / (1/60);
    speeds.push(d); px = p.x; pz = p.z;
  }
  const v = speeds.slice(30);
  const mean = v.reduce((a,b)=>a+b,0)/v.length;
  const sd = Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/v.length);
  return { cv: +(sd/mean).toFixed(3), mean: +mean.toFixed(3),
           min: +Math.min(...v).toFixed(3), max: +Math.max(...v).toFixed(3) };
});
ok('the turned body lurches, not glides', turned.cv > 0.4, turned);

// ---- 4. enemy zombies lurch too ----
const zvel = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = -6; g.player.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0, 4, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  const speeds = []; let px = z.x, pz = z.z;
  for (let i = 0; i < 60 * 8; i++) {
    z.state = 'chase';
    z.targetYaw = Math.atan2(0 - z.x, -6 - z.z);
    z.moveForward(0.95, 1/60, g.walk);
    const d = Math.hypot(z.x-px, z.z-pz)/(1/60);
    speeds.push(d); px = z.x; pz = z.z;
  }
  const v = speeds.slice(20);
  const mean = v.reduce((a,b)=>a+b,0)/v.length;
  const sd = Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/v.length);
  return { cv: +(sd/mean).toFixed(3), min: +Math.min(...v).toFixed(3), max: +Math.max(...v).toFixed(3) };
});
ok('zombies lurch rather than glide', zvel.cv > 0.4, zvel);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

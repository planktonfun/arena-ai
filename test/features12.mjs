// Round 12: bleeding trails from walking, and a proper corpse pool.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. zombies leave a trail ----------
const ztrail = await page.evaluate(async () => {
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.blood.clear();
  g.player.x = 0; g.player.z = -8; g.player.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0, 10, 0, {});
  z.leaveCorpse = true;
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  // walk it a long way
  for (let i = 0; i < 60 * 12; i++) {
    z.state = 'chase'; z.targetYaw = Math.PI;
    z.moveForward(0.95, 1/60, g.walk);
  }
  const t = g.blood.trail;
  const dist = Math.hypot(z.x - 0, z.z - 10);
  // spacing between consecutive beads should be roughly even
  const gaps = [];
  for (let i = 1; i < t.length; i++) {
    gaps.push(Math.hypot(t[i].position.x - t[i-1].position.x, t[i].position.z - t[i-1].position.z));
  }
  const mean = gaps.reduce((a,b)=>a+b,0)/Math.max(1,gaps.length);
  const sd = Math.sqrt(gaps.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,gaps.length));
  return { beads: t.length, travelled: +dist.toFixed(1),
           perMetre: +(t.length / Math.max(0.01, dist)).toFixed(2),
           gapMean: +mean.toFixed(2), gapCv: +(sd/Math.max(0.001,mean)).toFixed(2),
           opacity: +t[0].material.opacity.toFixed(2),
           y: +t[0].position.y.toFixed(2) };
});
ok('a walking zombie leaves a blood trail', ztrail.beads > 8, ztrail);
ok('the trail is spaced by distance, not frames', ztrail.gapCv < 0.62, ztrail);
ok('the trail lies flat on the floor', ztrail.y > 0.15 && ztrail.y < 0.20, ztrail);
// opacity varies per bead (0.62–0.90) — it has to be visible on this floor
ok('the trail is present but not solid paint', ztrail.opacity > 0.4 && ztrail.opacity < 0.95, ztrail);

// ---------- 2. a limping player leaves a trail ----------
const ptrail = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.blood.clear();
  const p = g.player;
  p.hasTurned = false; p.forcedLimp = false; p.state = 'idle';
  p.limpGait = null; p.badLeg = -1; p.trailAccum = 0; p.trailGap = null;
  p.hp = p.maxHp * 0.10;                 // badly hurt = limping
  p.x = 0; p.z = 0; p.yaw = 0; p.applyTransform();
  const input = (() => {
    const real = g.input; const px = Object.create(real);
    px.isDown = (k) => k === 'forward'; px.wasPressed = () => false;
    px.take = () => false; px.axis = () => 0; px.consume = () => false;
    px.tankAxis = () => ({ f: 1, t: 0 }); px.endFrame = () => {};
    return px;
  })();
  const limping = p.limping;
  for (let i = 0; i < 60 * 10; i++) p.update(1/60, input, g.walk);
  const moved = Math.hypot(p.x - 0, p.z - 0);
  const beads = g.blood.trail.length;

  // and a HEALTHY player must leave nothing
  g.blood.clear();
  p.hp = p.maxHp; p.limpGait = null; p.trailAccum = 0;
  p.x = 0; p.z = 0; p.applyTransform();
  const healthy = p.limping;
  for (let i = 0; i < 60 * 6; i++) p.update(1/60, input, g.walk);
  const healthyBeads = g.blood.trail.length;
  return { limping, moved: +moved.toFixed(1), beads, healthy, healthyBeads };
});
ok('the player is limping', ptrail.limping, ptrail);
ok('a limping player leaves a blood trail', ptrail.beads > 5, ptrail);
ok('a healthy player leaves no trail', !ptrail.healthy && ptrail.healthyBeads === 0, ptrail);

// ---------- 3. the corpse pool ----------
const corpse = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.blood.clear();
  const cam = g.camera.camera; cam.updateMatrixWorld(true);
  const dir = new (cam.position.constructor)(0,0,-1).applyQuaternion(cam.quaternion);
  const z = new (g.EnemyClass)(g, 'zombie', cam.position.x + dir.x*5, cam.position.z + dir.z*5, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.alive = false; z.leaveCorpse = true;
  const before = g.blood.pools.length;
  z.kill({ gibbed: false, silent: true });
  const afterKill = g.blood.pools.length;
  for (let i = 0; i < 60 * 8; i++) { z.updateDead(1/60); g.blood.update(1/60); }
  // the biggest, most opaque pool near the body
  let best = null;
  for (const pl of g.blood.pools) {
    const d = Math.hypot(pl.mesh.position.x - z.x, pl.mesh.position.z - z.z);
    if (d > 2.5) continue;
    const area = pl.radius * pl.mat.opacity;
    if (!best || area > best.area) best = { area, radius: +pl.radius.toFixed(2),
      opacity: +pl.mat.opacity.toFixed(2), scale: +pl.mesh.scale.x.toFixed(2),
      y: +pl.mesh.position.y.toFixed(2) };
  }
  const near = g.blood.pools.filter(pl => Math.hypot(pl.mesh.position.x - z.x, pl.mesh.position.z - z.z) < 2.5);
  return { before, afterKill, poolsNearBody: near.length, best,
           bodyX: +z.x.toFixed(1), bodyZ: +z.z.toFixed(1) };
});
ok('a dying zombie lays down multiple pools', corpse.afterKill - corpse.before >= 4, corpse);
ok('the corpse pool is big and visible', corpse.best && corpse.best.scale > 1.0 && corpse.best.opacity > 0.4, corpse.best);
ok('the pools actually fade in', corpse.best && corpse.best.opacity > 0, corpse.best);

// ---------- 4. the trail does not leak between rooms ----------
const leak = await page.evaluate(async () => {
  const g = window.game;
  // actually lay some beads down first, or this proves nothing
  for (let i = 0; i < 30; i++) g.blood.dropTrail(i * 0.3, 4, 0.1);
  const before = g.blood.trail.length;
  await g.loadRoom('west_corridor', null, {});
  const after = g.blood.trail.length;
  // and the recycled meshes must be reusable, not leaked
  const pooled = g.blood.trailPool.length;
  g.blood.dropTrail(0, 0, 0.1);
  return { before, after, pooled, reuseOk: g.blood.trail.length === 1 };
});
ok('a room change clears the trail layer', leak.before > 0 && leak.after === 0, leak);
ok('cleared trail meshes are recycled, not leaked', leak.pooled > 0 && leak.reuseOk, leak);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

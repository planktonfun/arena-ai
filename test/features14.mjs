// Round 14: camera corners must switch AND re-aim, legs must animate when
// walking normally, and living zombies must bleed a trail.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. every camera preset is reachable AND aims correctly ----------
const corners = await page.evaluate(async () => {
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  const out = [];
  for (const rid of Object.keys(g.rooms)) {
    await g.loadRoom(rid, null, {});
    const cam = g.camera, p = g.player;
    const seen = new Set();
    const aimBad = [];
    /* Sweep the room's real standable floor. A fixed spiral used to wander
       outside the newer, narrower regions and "miss" shots nobody could
       actually miss. */
    const S = 0.5;
    const spots = [];
    for (const [x1, z1, x2, z2] of (g.rooms[rid].walk || [])) {
      for (let z = z1 + 0.4; z <= z2 - 0.4; z += S) {
        for (let x = x1 + 0.4; x <= x2 - 0.4; x += S) {
          if (!g.walk.isWalkable(x, z, 0.3)) continue;
          if (g.walk.blockers.some((b) => (b.type === 'rect'
            ? (x > b.x1 - 0.35 && x < b.x2 + 0.35 && z > b.z1 - 0.35 && z < b.z2 + 0.35)
            : ((x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 0.35) ** 2)))) continue;
          spots.push({ x, z });
        }
      }
    }
    for (const sp of spots) {
      p.x = sp.x; p.z = sp.z; p.applyTransform();
      cam.update(p.position, 1/60);
      seen.add(cam.current);
    }
    // and each preset must point where its author said
    for (const c of (cam.zone?.cameras || [])) {
      cam.applyPreset(c, true);
      cam._needsAim = true;
      cam.locked = true;
      cam.update({ x: 0, z: 0 }, 1/60);
      cam.locked = false;
      const d = new (cam.camera.position.constructor)(0,0,-1).applyQuaternion(cam.camera.quaternion);
      const want = new (cam.camera.position.constructor)(
        c.look[0]-c.pos[0], c.look[1]-c.pos[1], c.look[2]-c.pos[2]).normalize();
      if (d.dot(want) < 0.999) aimBad.push({ id: c.id, dot: +d.dot.toFixed(3) });
    }
    out.push({ room: rid, defined: cam.zone.cameras.length, seen: seen.size, aimBad });
  }
  return out;
});
ok('every camera preset is reachable by walking',
   corners.every(r => r.seen === r.defined), corners);
ok('every camera aims at its authored target',
   corners.every(r => r.aimBad.length === 0), corners);

// switching shots must also switch the ANGLE (not just the position)
const reaim = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  const cam = g.camera, p = g.player;
  const shots = [];
  /* Walk the middle of the hall from the south doors to the north wall and
     collect every distinct shot the player actually passes through. */
  for (let z = 15; z >= -13.5; z -= 0.5) {
    p.x = -4; p.z = z; p.applyTransform();
    cam.update(p.position, 1/60);
    const q = cam.camera.quaternion;
    shots.push({ preset: cam.current, q: [q.x, q.y, q.z, q.w] });
  }
  // group by preset: the angle must be identical within a shot and DIFFERENT
  // between shots
  const byP = {};
  for (const s of shots) (byP[s.preset] ||= []).push(s.q);
  let withinMax = 0;
  for (const arr of Object.values(byP)) {
    for (const q of arr) for (let k = 0; k < 4; k++) {
      withinMax = Math.max(withinMax, Math.abs(q[k] - arr[0][k]));
    }
  }
  const reps = Object.values(byP).map(arr => arr[0]);
  let betweenMin = Infinity;
  for (let i = 0; i < reps.length; i++) for (let j = i+1; j < reps.length; j++) {
    let d = 0;
    for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(reps[i][k] - reps[j][k]));
    betweenMin = Math.min(betweenMin, d);
  }
  return { presets: Object.keys(byP), withinShotDrift: +withinMax.toFixed(6),
           betweenShotDelta: +betweenMin.toFixed(3) };
});
ok('a shot never rotates while you are in it', reaim.withinShotDrift < 1e-5, reaim);
ok('a different corner is a different angle', reaim.betweenShotDelta > 0.1, reaim);

// ---------- 2. normal walking moves the legs ----------
const walkLegs = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hasTurned = false; p.forcedLimp = false; p.limpGait = null; p.badLeg = null;
  p.hp = p.maxHp; p.state = 'idle'; p.x = 0; p.z = 0; p.yaw = 0; p.applyTransform();
  const inp = (() => { const real=g.input; const o=Object.create(real);
    o.isDown=(k)=>k==='forward'; o.wasPressed=()=>false; o.take=()=>false;
    o.axis=()=>0; o.consume=()=>false; o.tankAxis=()=>({f:1,t:0}); o.endFrame=()=>{}; return o; })();
  const L = [], R = [], shins = [];
  for (let i = 0; i < 60 * 3; i++) {
    p.update(1/60, inp, g.walk);
    L.push(p.rig.legL.rotation.x);
    R.push(p.rig.legR.rotation.x);
    shins.push(p.rig.legL.userData.shin.rotation.x);
  }
  const amp = a => Math.max(...a) - Math.min(...a);
  // the two legs must be roughly opposite, not swinging together
  let dot = 0, nl = 0, nr = 0;
  const mL = L.reduce((a,b)=>a+b,0)/L.length, mR = R.reduce((a,b)=>a+b,0)/R.length;
  for (let i = 0; i < L.length; i++) {
    dot += (L[i]-mL) * (R[i]-mR);
    nl += (L[i]-mL) ** 2; nr += (R[i]-mR) ** 2;
  }
  const corr = dot / Math.sqrt(Math.max(1e-9, nl * nr));
  return { limping: p.limping, state: p.state, moved: +Math.hypot(p.x, p.z).toFixed(2),
           legL: +amp(L).toFixed(3), legR: +amp(R).toFixed(3), shin: +amp(shins).toFixed(3),
           corr: +corr.toFixed(3) };
});
ok('walking is not limping', !walkLegs.limping, walkLegs);
ok('the left leg swings when walking', walkLegs.legL > 0.4, walkLegs);
ok('the right leg swings when walking', walkLegs.legR > 0.4, walkLegs);
ok('the knee bends on the swing', walkLegs.shin > 0.2, walkLegs);
ok('the legs swing in antiphase', walkLegs.corr < -0.85, walkLegs);

// ---------- 3. living zombies leave a trail ----------
const ztrail = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.blood.clear();
  g.player.x = 0; g.player.z = -8; g.player.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0, 10, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  // sanity: it is alive, and has NOT been killed
  const aliveBefore = z.alive;
  z.model.root.position.set(z.x, 0, z.z);
  for (let i = 0; i < 60 * 12; i++) {
    z.state = 'chase'; z.targetYaw = Math.PI;
    z.moveForward(0.95, 1/60, g.walk);
  }
  return { alive: z.alive, aliveBefore, beads: g.blood.trail.length,
           travelled: +Math.hypot(z.x - 0, z.z - 10).toFixed(1) };
});
ok('the zombie is alive the whole time', ztrail.alive && ztrail.aliveBefore, ztrail);
ok('a living zombie leaves a blood trail', ztrail.beads > 8, ztrail);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

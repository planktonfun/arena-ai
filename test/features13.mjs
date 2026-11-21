// Round 13: fixed cameras must not rotate, and zombies must lose interest.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. the camera NEVER rotates between cuts ----------
const cam = await page.evaluate(async () => {
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  const out = [];
  for (const rid of ['main_hall','west_corridor','east_corridor','library',
                     'operations','parking','lab','jail','dark_room']) {
    if (!g.rooms[rid]) continue;
    await g.loadRoom(rid, null, {});
    const p = g.player;
    const inp = (() => { const real=g.input; const o=Object.create(real);
      o.isDown=(k)=>k==='forward'; o.wasPressed=()=>false; o.take=()=>false;
      o.axis=()=>0; o.consume=()=>false; o.tankAxis=()=>({f:1,t:0}); o.endFrame=()=>{}; return o; })();
    // walk the whole room, recording the orientation under each preset
    const rec = [];
    for (let i = 0; i < 60 * 10; i++) {
      p.update(1/60, inp, g.walk);
      g.camera.update(p.position, 1/60);
      const q = g.camera.camera.quaternion;
      rec.push({ pr: g.camera.current, q: [q.x, q.y, q.z, q.w] });
    }
    const byP = {};
    for (const s of rec) (byP[s.pr] ||= []).push(s.q);
    let worst = 0, worstPreset = null;
    for (const [id, arr] of Object.entries(byP)) {
      for (const q of arr) {
        let d = 0;
        for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(q[k] - arr[0][k]));
        if (d > worst) { worst = d; worstPreset = id; }
      }
    }
    out.push({ room: rid, presets: Object.keys(byP).length,
               maxDrift: +worst.toFixed(6), worstPreset, frames: rec.length });
  }
  return out;
});
ok('cameras hold a single orientation per preset',
   cam.length > 5 && cam.every(r => r.maxDrift === 0), cam);

// a shake must still work, and must land back EXACTLY on the preset
const shake = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.camera.update(g.player.position, 1/60);
  const cam = g.camera.camera;
  const before = [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w];
  g.camera.addShake(1.2);
  const during = [];
  for (let i = 0; i < 120; i++) {
    g.camera.update(g.player.position, 1/60);
    during.push([cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w]);
  }
  const moved = during.some(q => Math.abs(q[0]-before[0]) > 0.002 || Math.abs(q[1]-before[1]) > 0.002);
  const after = [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w];
  let back = 0;
  for (let k = 0; k < 4; k++) back = Math.max(back, Math.abs(after[k] - before[k]));
  return { moved, backDrift: +back.toFixed(6), shakeLeft: +(g.camera.shake ?? 0).toFixed(4) };
});
ok('a shake still rocks the camera', shake.moved, shake);
ok('and returns exactly to the authored angle', shake.backDrift < 0.0005, shake);

// ---------- 2. zombies lose interest after eating ----------
const feed = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hasTurned=false; p.turning=false; p.state='idle'; p.turnDelay=null; p.deadTimer=0;
  p.rig.rig.rotation.set(0,0,0); p.rig.rig.position.set(0,0,0); p._deadClamped=false;
  p.x=0; p.z=6.2; p.applyTransform(); p.hp=1; p.invuln=0;
  const zs=[];
  for (let i=0;i<3;i++){ const z=new (g.EnemyClass)(g,'zombie',-1.3+i*1.3,8.4,0,{});
    z.aware=true; z.state='chase'; g.enemies.push(z); g.scene.add(z.model.root);
    z.model.root.position.set(z.x,0,z.z); zs.push(z); }
  p.damage(80,{silent:true,noStagger:true});

  const feedingAt = [];
  let allStoppedAt = null;
  const dists = [];
  for (let i = 0; i < 60 * 45; i++) {
    g.update(1/60);
    if (i % 60 === 0) feed: {
      const n = zs.filter(z => z.feedingPlayer).length;
      feedingAt.push({ t: i/60, feeding: n, p: p.state, turned: p.hasTurned });
      if (allStoppedAt === null && i > 60*5 && n === 0) allStoppedAt = i/60;
    }
  }
  const final = zs.map(z => ({
    state: z.state, feeding: z.feedingPlayer,
    dist: +Math.hypot(z.x - p.x, z.z - p.z).toFixed(2),
  }));
  return { feedingAt, allStoppedAt, final,
           anyFeedingAtAll: feedingAt.some(f => f.feeding > 0) };
});
ok('zombies do eat the body at first', feed.anyFeedingAtAll, { first: feed.feedingAt.slice(0,3) });
ok('they lose interest and stop feeding', feed.allStoppedAt !== null, { stoppedAt: feed.allStoppedAt });
ok('they move away from the body afterwards',
   feed.final.every(z => z.dist > 1.2 || z.state !== 'feed'), feed.final);
ok('none are still kneeling over it', feed.final.every(z => !z.feeding), feed.final);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

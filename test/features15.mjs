// Round 15: every walkable spot in every room must keep the player on screen.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. full floor coverage, every room ----------
/* Only spots the player can ACTUALLY stand on are sampled. `isWalkable` tests
   the walk rectangles alone — it happily returns true for the floor under the
   grand staircase, which a blocker makes unreachable. An earlier version of
   this test sampled those phantom points and reported cameras as broken when
   the camera was fine. Flood-fill from the player's real position through the
   blockers instead: that is the set of places you can be seen or not seen in. */
const cover = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  const S = 0.4;
  const key = (i, j) => i + ',' + j;
  const standable = (x, z) => {
    if (!g.walk.isWalkable(x, z, 0.3)) return false;
    for (const b of g.walk.blockers) {
      if (b.type === 'rect') {
        if (x > b.x1 - 0.35 && x < b.x2 + 0.35 && z > b.z1 - 0.35 && z < b.z2 + 0.35) return false;
      } else {
        const dx = x - b.x, dz = z - b.z;
        if (dx * dx + dz * dz < (b.r + 0.35) ** 2) return false;
      }
    }
    return true;
  };
  const out = [];
  for (const rid of Object.keys(g.rooms)) {
    if (!g.rooms[rid].walk) continue;
    await g.loadRoom(rid, null, {});
    const cam = g.camera;
    // flood fill from where the player actually stands in this room
    const st = { i: Math.round(g.player.x / S), j: Math.round(g.player.z / S) };
    const seen = new Set([key(st.i, st.j)]);
    const q = [st];
    while (q.length) {
      const { i, j } = q.pop();
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj, k = key(ni, nj);
        if (seen.has(k)) continue;
        if (!standable(ni * S, nj * S)) continue;
        seen.add(k); q.push({ i: ni, j: nj });
      }
    }
    const spots = [...seen].map((k) => k.split(',').map(Number)).map(([i, j]) => ({ x: i * S, z: j * S }));
    const off = [];
    for (const p of spots) {
      const preset = cam.pickPreset(cam.zone, p);
      if (!preset) { off.push({ ...p, why: 'no preset' }); continue; }
      cam.applyPreset(preset, true);
      cam._needsAim = true;
      cam.locked = true;
      cam.update({ x: 0, z: 0 }, 1 / 60);
      cam.locked = false;
      cam.camera.updateMatrixWorld(true);
      /* Sample several heights. A spot where the chest is just below the frame
         line but the head and shoulders are in shot is NOT a failure — you can
         still see your character. */
      const visible = [0.35, 1.1, 1.55, 1.75].some((h) => {
        const v = new THREE.Vector3(p.x, h, p.z).project(cam.camera);
        return Math.abs(v.x) <= 1.0 && Math.abs(v.y) <= 1.0 && v.z < 1;
      });
      if (!visible) {
        const v = new THREE.Vector3(p.x, 1.1, p.z).project(cam.camera);
        off.push({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), preset: preset.id,
                   nx: +v.x.toFixed(2), ny: +v.y.toFixed(2) });
      }
    }
    out.push({ room: rid, total: spots.length, offCount: off.length,
               pct: +(100 * (1 - off.length / Math.max(1, spots.length))).toFixed(1),
               sample: off.slice(0, 5) });
  }
  return out;
});
for (const r of cover) {
  ok(`every reachable spot is on screen — ${r.room}`, r.offCount === 0,
     { room: r.room, total: r.total, off: r.offCount, pct: r.pct, sample: r.sample });
}

// ---------- 2. the specific spots that were broken ----------
const spots = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  const cam = g.camera;
  const checks = [
    { name: 'B1 stairs door (south-west)', x: -9.4, z: 15.4 },
    { name: 'south back wall',            x: 0,    z: 16.2 },
    { name: 'south-east corner',          x: 10.8, z: 16.2 },
    { name: 'south-west corner',          x: -10.8, z: 16.2 },
    { name: 'west corridor door',         x: -10.8, z: 6.0 },
    { name: 'east corridor door',         x: 10.8, z: 6.0 },
    { name: 'north wall / crest',         x: 0,    z: -13.8 },
    { name: 'west wall, mid',             x: -10.8, z: 0 },
    { name: 'east wall, mid',             x: 10.8, z: 0 },
  ];
  const out = [];
  for (const c of checks) {
    const preset = cam.pickPreset(cam.zone, c);
    cam.applyPreset(preset, true); cam._needsAim = true;
    cam.locked = true; cam.update({ x: 0, z: 0 }, 1/60); cam.locked = false;
    cam.camera.updateMatrixWorld(true);
    const v = new THREE.Vector3(c.x, 1.1, c.z).project(cam.camera);
    out.push({ ...c, preset: preset.id,
      onScreen: Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z < 1,
      nx: +v.x.toFixed(2), ny: +v.y.toFixed(2) });
  }
  return out;
});
for (const s of spots) {
  ok(`you are visible at the ${s.name}`, s.onScreen, s);
}

// ---------- 3. no shot is a wall: nothing may block the view ----------
/* A centre-ray test is useless here — it reports a pillar 0.9 m off to the side
   and calls a perfectly good wide shot "a wall". What matters is whether
   anything stands between the lens and the player. */
const walls = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  const cam = g.camera;
  const meshes = [];
  g.zoneGroup.traverse(o => { if (o.isMesh && o.visible) meshes.push(o); });
  /* Load-bearing: raycasting reads matrixWorld, which is only refreshed during
     render. Without this every mesh is still at its local origin and each ray
     hits a phantom box at (0,0,0). */
  g.zoneGroup.updateMatrixWorld(true);
  const out = [];
  for (const c of cam.zone.cameras) {
    cam.applyPreset(c, true); cam._needsAim = true;
    cam.locked = true; cam.update({ x: 0, z: 0 }, 1/60); cam.locked = false;
    cam.camera.updateMatrixWorld(true);
    // every spot this shot is responsible for
    const r = c.region;
    let blocked = 0, tested = 0;
    for (let z = r.z1 + 1; z <= r.z2 - 1; z += 1.5) {
      for (let x = r.x1 + 1; x <= r.x2 - 1; x += 1.5) {
        // same reachability rule as above: skip floor the player cannot stand on
        if (!g.walk.isWalkable(x, z, 0.3)) continue;
        if (g.walk.blockers.some((b) => (b.type === 'rect'
          ? (x > b.x1 - 0.35 && x < b.x2 + 0.35 && z > b.z1 - 0.35 && z < b.z2 + 0.35)
          : ((x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 0.35) ** 2)))) continue;
        tested++;
        /* Head, chest and shins. A railing cutting across the chest while the
           head and legs are clear does not make the character disappear — only
           an unobstructed sample at EVERY height means you genuinely can't see
           yourself.

           Occluder matters. Standing directly behind a statue and being hidden
           is correct, physical behaviour — the lens cannot see through a statue
           and RE does this constantly. Being hidden by a WALL is the bug. So a
           spot only counts as blocked when a wall-sized mesh is in the way. */
        let wallBlocked = false;
        let seen = false;
        for (const h of [1.7, 1.15, 0.55]) {
          const dir = new THREE.Vector3(x - c.pos[0], h - c.pos[1], z - c.pos[2]);
          const dist = dir.length(); dir.normalize();
          const rc = new THREE.Raycaster(new THREE.Vector3(...c.pos), dir, 1.2, dist - 0.8);
          const hit = rc.intersectObjects(meshes, false)[0];
          if (!hit) { seen = true; break; }
          const bb = new THREE.Box3().setFromObject(hit.object).getSize(new THREE.Vector3());
          const largest = Math.max(bb.x, bb.y, bb.z);
          if (largest > 4) wallBlocked = true;
        }
        if (!seen && wallBlocked) blocked++;
      }
    }
    out.push({ id: c.id, blocked, tested,
               pct: +(100 * (1 - blocked / Math.max(1, tested))).toFixed(1) });
  }
  return out;
});
ok('no shot has its view blocked', walls.every((w) => w.blocked === 0), walls);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

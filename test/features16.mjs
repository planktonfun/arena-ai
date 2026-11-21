// Round 16: doorways exist and are visible, and loot is findable, not beamed at you.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. every doorway is a hole in the wall, not a painted panel ----------
const holes = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  const out = [];
  for (const rid of Object.keys(g.rooms)) {
    if (!g.rooms[rid].walk) continue;
    await g.loadRoom(rid, null, {});
    g.zoneGroup.updateMatrixWorld(true);
    const meshes = [];
    g.zoneGroup.traverse(o => { if (o.isMesh && o.visible) meshes.push(o); });
    const walls = (g.rooms[rid].props || []).filter(p => p.type === 'wall');
    for (const d of (g.walkZone?.doors || [])) {
      /* The old bug: the door was a mesh buried at the centre of a solid wall
         box, so no doorway existed. Walk the door's own line of travel through
         the wall thickness — if masonry is still there, it is sealed. */
      const nx = Math.sin(d.yaw || 0), nz = Math.cos(d.yaw || 0);
      let sealed = false;
      for (const t of [-0.7, -0.35, 0, 0.35, 0.7]) {
        const from = new THREE.Vector3(d.x - nx * 2, 1.5, d.z - nz * 2);
        const to = new THREE.Vector3(d.x + nx * (t), 1.5, d.z + nz * (t));
        const dir = to.clone().sub(from).normalize();
        const len = from.distanceTo(to);
        const rc = new THREE.Raycaster(from, dir, 0.2, len - 0.05);
        const hit = rc.intersectObjects(meshes, false)
          .find(h => { const bb = new THREE.Box3().setFromObject(h.object)
            .getSize(new THREE.Vector3()); return Math.max(bb.x, bb.y, bb.z) > 3; });
        if (hit && Math.abs(t) <= 0.05) sealed = true;
      }
      out.push({ room: rid, id: d.id, sealed });
    }
  }
  return out;
});
ok('every doorway is an actual opening in the wall',
   holes.every(h => !h.sealed), holes.filter(h => h.sealed));

// ---------- 2. the doorways are on screen from the hall's own cameras ----------
const onScreen = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  const cam = g.camera;
  cam.zone.cameras.forEach(c => { c._seen = false; });
  const doors = g.walkZone.doors.map(d => ({ id: d.id, x: d.x, z: d.z }));
  for (const c of cam.zone.cameras) {
    cam.applyPreset(c, true); cam._needsAim = true;
    cam.locked = true; cam.update({ x: 0, z: 0 }, 1 / 60); cam.locked = false;
    cam.camera.updateMatrixWorld(true);
    for (const d of doors) {
      const v = new THREE.Vector3(d.x, 1.3, d.z).project(cam.camera);
      if (Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z < 1) c._seen = true;
    }
  }
  return cam.zone.cameras.map(c => ({ id: c.id, seesADoor: c._seen }));
});
/* Each corridor door needs its OWN shot aimed at it. A room-wide shot wide
   enough to hold 11 m of hall cannot also be aimed flat at a side wall, so the
   doorway ends up at the frame edge — which is what "the door is not visible"
   looked like. */
const perDoor = await page.evaluate(async () => {
  const THREE = await import('three');
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  const cam = g.camera;
  const gz = g.zoneGroup;
  gz.updateMatrixWorld(true);
  const meshes = [];
  gz.traverse(o => { if (o.isMesh && o.visible) meshes.push(o); });
  const out = [];
  for (const d of g.walkZone.doors) {
    // the shot the player is actually given when standing 1.4 m from the door
    const nx = Math.sin(d.yaw || 0), nz = Math.cos(d.yaw || 0);
    const candidates = [[d.x - nx * 1.4, d.z - nz * 1.4], [d.x + nx * 1.4, d.z + nz * 1.4]];
    let best = null;
    for (const [px, pz] of candidates) {
      if (!g.walk.isWalkable(px, pz, 0.3)) continue;
      const preset = cam.pickPreset(cam.zone, { x: px, z: pz });
      cam.applyPreset(preset, true); cam._needsAim = true;
      cam.locked = true; cam.update({ x: 0, z: 0 }, 1 / 60); cam.locked = false;
      cam.camera.updateMatrixWorld(true);
      const v = new THREE.Vector3(d.x, 1.3, d.z).project(cam.camera);
      const framed = Math.abs(v.x) <= 0.85 && Math.abs(v.y) <= 0.95 && v.z < 1;
      if (!best || framed) best = { shot: preset.id, framed, ndc: [+v.x.toFixed(2), +v.y.toFixed(2)] };
      if (framed) break;
    }
    out.push({ door: d.id, ...best });
  }
  return out;
});
ok('every hall doorway is framed when you stand at it',
   perDoor.every(d => d.framed), perDoor);
ok('the hall camera set shows at least one doorway',
   onScreen.filter(c => c.seesADoor).length >= 3, onScreen);

// ---------- 3. no pickup is stranded out of reach, in any room ----------
const stranded = await page.evaluate(async () => {
  const g = window.game;
  const S = 0.4, key = (i, j) => i + ',' + j;
  const out = [];
  for (const rid of Object.keys(g.rooms)) {
    if (!g.rooms[rid].walk) continue;
    await g.loadRoom(rid, null, {});
    const standable = (x, z) => {
      if (!g.walk.isWalkable(x, z, 0.3)) return false;
      for (const b of g.walk.blockers) {
        if (b.type === 'rect') {
          if (x > b.x1 - 0.35 && x < b.x2 + 0.35 && z > b.z1 - 0.35 && z < b.z2 + 0.35) return false;
        } else if ((x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 0.35) ** 2) return false;
      }
      return true;
    };
    const st = { i: Math.round(g.player.x / S), j: Math.round(g.player.z / S) };
    const seen = new Set([key(st.i, st.j)]); const q = [st];
    while (q.length) {
      const { i, j } = q.pop();
      for (const [di, dj] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const ni = i + di, nj = j + dj, k = key(ni, nj);
        if (seen.has(k)) continue;
        if (!standable(ni * S, nj * S)) continue;
        seen.add(k); q.push({ i: ni, j: nj });
      }
    }
    const floor = [...seen].map(k => k.split(',').map(v => Number(v) * S));
    const bad = [];
    for (const p of g.pickups) {
      const nearest = Math.min(...floor.map(([x, z]) => Math.hypot(x - p.x, z - p.z)));
      if (nearest > 0.9) bad.push({ kind: p.kind, nearest: +nearest.toFixed(2) });
    }
    for (const d of (g.walkZone.interactables || []).filter(i => i.type === 'drawer')) {
      const nearest = Math.min(...floor.map(([x, z]) => Math.hypot(x - d.x, z - d.z)));
      if (nearest > d.radius) bad.push({ container: d.id, nearest: +nearest.toFixed(2) });
    }
    out.push({ room: rid, pickups: g.pickups.length, bad });
  }
  return out;
});
ok('no item and no container is stranded out of reach',
   stranded.every(r => r.bad.length === 0), stranded.filter(r => r.bad.length));

// ---------- 4. the east corridor has nothing glowing on the floor ----------
const ec = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('east_corridor', null, {});
  const drawers = (g.walkZone.interactables || []).filter(i => i.type === 'drawer');
  return { floorPickups: g.pickups.length,
           drawers: drawers.map(d => ({ id: d.id, contents: d.contents.map(c => c.kind) })) };
});
ok('east corridor has no floor loot, only containers',
   ec.floorPickups === 0 && ec.drawers.length >= 2, ec);

// ---------- 5. searching a drawer really yields its contents ----------
const search = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('east_corridor', null, {});
  if (g.ui.modalOpen) g.ui.closeModal(null);
  const d = g.walkZone.interactables.find(i => i.type === 'drawer');
  const want = d.contents.map(c => ({ kind: c.kind, qty: c.qty || 1 }));
  const before = Object.fromEntries(want.map(w => [w.kind, g.inventory.count(w.kind)]));
  const z0 = d.faces[0].position.z;
  /* searchDrawer awaits the "you found" modal, which is dismissed by the player.
     Let it run, then take the dialog's TAKE so the promise resolves. */
  const p = g.searchDrawer(d);
  await new Promise((r) => setTimeout(r, 700));
  for (let i = 0; i < 90; i++) g.update(1 / 60);
  if (g.ui.modalOpen) g.ui.closeModal(null);
  await Promise.race([p, new Promise((r) => setTimeout(r, 1500))]);
  const after = Object.fromEntries(want.map(w => [w.kind, g.inventory.count(w.kind)]));
  return {
    drawer: d.id, want, before, after,
    searched: d.searched,
    slidOut: +(d.faces[0].position.z - z0).toFixed(3),
    emptiedOut: d.contents.length === 0,
    stillOffers: d.searched,
  };
});
const got = search.want.every(w => search.after[w.kind] - search.before[w.kind] === w.qty);
ok('searching a drawer slides it open and yields its contents',
   got && search.slidOut > 0.25 && search.emptiedOut, search);
ok('a searched drawer reports empty', search.stillOffers === true, { searched: search.searched });

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

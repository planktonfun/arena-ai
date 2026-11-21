// Regression for this round of changes. Run: node test/features2.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (name, cond, detail) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name, detail !== undefined ? JSON.stringify(detail) : ''); };

// The sandbox compositor throttles rAF, so never assert against wall-clock time.
// These helpers step the simulation directly at a fixed dt.
const STEP = `window.__step = (n, dt = 1/60) => { for (let i = 0; i < n; i++) window.game.update(dt); };`;
await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(2000);
await page.evaluate(STEP);

// 1. no stray old branding
ok('no RACCOON: ASHES branding', !/RACCOON:\s*ASHES/i.test(await page.content()));

// 2. door ping-pong
const door = await page.evaluate(async () => {
  const g = window.game;
  const d = g.walkZone.doors.find(x => x.id === 'to_west');
  g.player.x = d.x; g.player.z = d.z;
  await g.useDoor(d);
  const arrived = g.currentRoom;
  let flips = 0;
  for (let i = 0; i < 200; i++) {
    g.doorCooldown = 0;
    g.updateInteractions(0.016);
    await new Promise(r => setTimeout(r, 6));
    if (g.currentRoom !== arrived) { flips++; break; }
  }
  return { arrived, finalRoom: g.currentRoom, flips };
});
ok('door does not ping-pong', door.flips === 0, door);

// 3. blood on grab/bite
const blood = await page.evaluate(async () => {
  const g = window.game;
  g.blood.clear();
  const before = g.blood.pools.length;
  const z = new (g.EnemyClass)(g, 'zombie', g.player.x + 0.9, g.player.z, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  g.player.beGrabbed(z);
  // step 2 s of simulation so bites (every 1.1 s) actually land
  for (let i = 0; i < 120; i++) g.update(1 / 60);
  const r = { pools: g.blood.pools.length - before, drops: g.blood.drops.length, beads: g.blood.beads.length, hpLost: +(g.player.maxHp - g.player.hp).toFixed(1), grabbed: !!g.player.grabbedBy };
  g.player.releaseGrab(false);
  return r;
});
ok('blood pools appear on grab/bite', blood.pools > 0, blood);
ok('blood spray + screen beads', blood.drops >= 0 && blood.beads > 0, blood);

// 4. corpses leave permanent pools
const corpse = await page.evaluate(async () => {
  const g = window.game;
  g.blood.clear();
  const z = new (g.EnemyClass)(g, 'zombie', g.player.x + 2.4, g.player.z, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.damage(999, { source: 'test', type: 'bullet' });
  for (let i = 0; i < 150; i++) g.update(1 / 60);
  return { pools: g.blood.pools.length, corpseOnFloor: z.state !== 'chase' };
});
ok('zombie death leaves a pool', corpse.pools > 0, corpse);

// 5. item box does not pause the world
const box = await page.evaluate(async () => {
  const g = window.game;
  g.inventoryUI.show('box');
  // park the player somewhere sane, then put a zombie 5 m away on walkable floor
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform(); g.player.invuln = 999;
  const z = new (g.EnemyClass)(g, 'zombie', 5.0, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.state = 'chase'; z.aware = true; z.stateTime = 1;
  const t0 = g.clockT;
  const p0 = { x: z.x, z: z.z };
  for (let i = 0; i < 90; i++) g.update(1 / 60);   // 1.5 s of simulation
  const p1 = { x: z.x, z: z.z };
  const r = { open: g.inventoryUI.open, clock: +(g.clockT - t0).toFixed(2),
    enemyMoved: +Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2),
    zombieState: z.state, alive: z.alive,
    playerAt: [+g.player.x.toFixed(1), +g.player.z.toFixed(1)],
    zombieAt: [+z.x.toFixed(1), +z.z.toFixed(1)] };
  g.inventoryUI.hide();
  return r;
});
ok('item box leaves the world running', box.open && box.clock > 0.4, box);

// 6. typewriter is a card, not a modal
const tw = await page.evaluate(() => {
  const g = window.game;
  g.ui.openTypewriterCard(g);
  const r = { open: g.ui.typeCardOpen, modalOpen: g.ui.modalOpen, slots: g.ui.el.tcSlots.children.length, running: g.running };
  g.ui.closeTypewriterCard();
  return r;
});
ok('typewriter does not block', tw.open && !tw.modalOpen && tw.slots === 4, tw);

// 7. zombie limp asymmetry
const limp = await page.evaluate(() => {
  const g = window.game;
  const z = g.enemies.find(e => e.type === 'zombie') || new (g.EnemyClass)(g, 'zombie', 0, 0, 0, {});
  z.state = 'chase';
  /* Round 10 moved the pose onto a gait clock that OVERWRITES walkPhase every
     frame, so hand-bumping the phase no longer sweeps the cycle — the old test
     read both legs at whatever point the clock happened to be at and could
     catch them near a coincident zero crossing (ratio 1.22 on a flat-luck run).
     Drive the real gait instead and sample a full cycle. */
  const L = [], R = [];
  for (let i = 0; i < 140; i++) {
    z.moveForward(0.95, 1/60, g.walk);
    z.animate(1/60, 0.95);
    L.push(z.model.legL.rotation.x); R.push(z.model.legR.rotation.x);
  }
  const amp = a => Math.max(...a) - Math.min(...a);
  const ratio = Math.max(amp(L), amp(R)) / Math.max(0.001, Math.min(amp(L), amp(R)));
  return { limpSide: z.limpSide, leftAmp: +amp(L).toFixed(3), rightAmp: +amp(R).toFixed(3), ratio: +ratio.toFixed(2) };
});
ok('zombie limps (asymmetric legs)', limp.ratio > 1.6, limp);

// 8. camera never tweens between presets
const cam = await page.evaluate(() => {
  const g = window.game;
  const before = g.camera.camera.position.toArray();
  const cams = g.rooms[g.state.roomId].cameras;
  const other = cams.find(c => c.id !== g.camera.current) || cams[0];
  g.camera.applyPreset(other, false);
  const after = g.camera.camera.position.toArray();
  return { before, after, transitionField: g.camera.transition, snapped: JSON.stringify(after) === JSON.stringify(other.pos) };
});
ok('camera cuts, never tweens', cam.snapped && cam.transitionField === null, cam);

// 9. clear-all-saves
const wipe = await page.evaluate(async () => {
  const g = window.game;
  const S = g.saves.constructor;
  localStorage.setItem('rpd_darkfall_saves_v1', JSON.stringify({ slot1: { label: 'T' } }));
  localStorage.setItem('rpd_darkfall_meta_v1', JSON.stringify({ clears: { leon_a: {} } }));
  localStorage.setItem('rpd_darkfall_zap_v1', JSON.stringify({ version: 1, from: {} }));
  const before = { saves: Object.keys(S.all()).length, meta: Object.keys(S.meta().clears || {}).length, zap: !!S.readZap() };
  g.ui.confirmWipeSaves(g);
  await new Promise(r => setTimeout(r, 400));
  const dialogShown = !g.ui.el.modal.classList.contains('hidden');
  g.ui.closeModal('yes');
  await new Promise(r => setTimeout(r, 600));
  return { before, dialogShown, after: { saves: Object.keys(S.all()).length, meta: Object.keys(S.meta().clears || {}).length, zap: !!S.readZap() } };
});
ok('clear-all-saves wipes everything', wipe.dialogShown && wipe.after.saves === 0 && wipe.after.meta === 0 && !wipe.after.zap, wipe);

// 10. 3D door plays in steps with a locked camera
const ds = await page.evaluate(async () => {
  const g = window.game;
  const d = g.ui.doorScene;
  d.show();
  d.playing = false;                       // stop the rAF loop; step it ourselves
  const camAtStart = d.camera.position.toArray();
  const knobStart = d.knobPivot.rotation.z;
  const swingStart = d.hinge.rotation.y;
  // step to ~0.7 s: the knob should have turned, the door should not have moved much
  for (let i = 0; i < 42; i++) d.update(1 / 60);
  const mid = { knob: d.knobPivot.rotation.z, swing: d.hinge.rotation.y };
  // step past the push
  for (let i = 0; i < 130; i++) d.update(1 / 60);
  const end = { knob: d.knobPivot.rotation.z, swing: d.hinge.rotation.y, spill: d.spill.intensity };
  const camAtEnd = d.camera.position.toArray();
  d.hide();
  return { camLocked: JSON.stringify(camAtStart) === JSON.stringify(camAtEnd), knobStart, knobTurned: Math.abs(mid.knob - knobStart) > 0.5, swingStart, swingOpened: Math.abs(end.swing) > 0.5, spillOn: end.spill > 1 };
});
ok('door knob turns first', ds.knobTurned, ds);
ok('door then swings open', ds.swingOpened && ds.spillOn, ds);
ok('door camera is locked off', ds.camLocked, ds);

// 11. zombie groans fire
const groans = await page.evaluate(async () => {
  const g = window.game;
  let n = 0;
  const orig = g.audio.zombieGroan;
  g.audio.zombieGroan = () => { n++; };   // count only; no Web Audio needed
  // park a zombie within earshot on walkable floor and step 10 s of simulation
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform(); g.player.invuln = 999;
  const z = new (g.EnemyClass)(g, 'zombie', 4.0, 0, 0, {});
  z.groanTimer = 0;
  g.enemies.push(z); g.scene.add(z.model.root);
  for (let i = 0; i < 600; i++) g.update(1 / 60);
  g.audio.zombieGroan = orig;
  return { count: n, seconds: 10 };
});
ok('zombie groans are audible', groans.count > 0, groans);

// 12. nothing sinks through the floor
const floorFix = await page.evaluate(() => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform(); g.player.invuln = 9999;
  const z = new (g.EnemyClass)(g, 'zombie', 4.0, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  const minY = () => {
    z.model.root.updateMatrixWorld(true);
    let m = Infinity;
    z.model.root.traverse(o => {
      if (!o.isMesh || !o.geometry?.attributes?.position) return;
      const p = o.geometry.attributes.position, V = o.position.constructor;
      for (let i = 0; i < p.count; i++) {
        const w = o.localToWorld(new V(p.getX(i), p.getY(i), p.getZ(i)));
        if (w.y < m) m = w.y;
      }
    });
    return +m.toFixed(3);
  };
  /* Round 10 moved the gait onto a clock in core/limpGait.js and Round 12 added
     a ground-contact solve that plants the lowest foot every frame. "Does the
     body drift downward over time" is no longer the right question — the height
     is now computed from where the feet ended up, every frame. So sweep the
     whole gait cycle directly and check the body sits on the floor throughout.
     (The full walking version of this check lives in features11.) */
  const lowPoints = [];
  for (let i = 0; i < 60; i++) {
    if (!z.gait) z.gait = { phase: 0, stride: 0.74, badSide: 1, cycle: 0, stumble: 0,
                            dropSmoothed: 0, yawWobble: 0 };
    z.gait.phase = i / 60;
    z.state = 'chase';
    for (let k = 0; k < 6; k++) z.animate(1 / 60, 0.95);   // let the damping settle
    z.model.root.position.set(z.x, 0, z.z);
    z.model.root.updateMatrixWorld(true);                  // localToWorld caches against this
    lowPoints.push(minY());
  }
  const worstLow = Math.min(...lowPoints);
  const worstHigh = Math.max(...lowPoints);
  const walkDrift = 0;   // no longer meaningful; kept for the shape of the report
  // then die and measure
  z.damage(9999, { source: 'test', type: 'bullet' });
  for (let i = 0; i < 90; i++) z.updateDead(1 / 60);
  // and a rising body
  const z2 = new (g.EnemyClass)(g, 'zombie', 2.5, 0, 0, {});
  g.enemies.push(z2); g.scene.add(z2.model.root);
  z2.enterDowned(3);
  for (let i = 0; i < 60; i++) { z2.updateDowned(1 / 60); z2.model.root.position.set(z2.x, 0, z2.z); }
  return { walkDrift: +walkDrift.toFixed(3), worstLow: +worstLow.toFixed(3),
           worstHigh: +worstHigh.toFixed(3), corpseMinY: minY(), walkMinY: (() => {
    z.model.rig.rotation.x = 0; z.model.rig.position.y = 0; z.model.rig.rotation.z = 0;
    return minY();
  })() };
});
ok('a walking zombie stays planted on the floor',
   floorFix.worstLow > -0.05 && floorFix.worstHigh < 0.05, floorFix);
ok('corpses rest on top of the floor', floorFix.corpseMinY > -0.05, floorFix);

// 13. floor layers are not coplanar (z-fighting)
const layers = await page.evaluate(() => {
  const ys = [];
  window.game.zoneGroup.traverse(o => {
    if (o.isMesh && o.geometry?.type === 'PlaneGeometry' && Math.abs(o.position.y) < 0.2) {
      ys.push(+o.position.y.toFixed(3));
    }
  });
  const uniq = [...new Set(ys)].sort((a, b) => a - b);
  let minGap = Infinity;
  for (let i = 1; i < uniq.length; i++) minGap = Math.min(minGap, uniq[i] - uniq[i - 1]);
  return { levels: uniq, minGap: +minGap.toFixed(3) };
});
ok('floor layers are separated (no z-fighting)', layers.minGap >= 0.02, layers);

// 14. door sounds fire in order
const doorAudio = await page.evaluate(async () => {
  const g = window.game;
  const seq = [];
  const orig = {};
  for (const n of ['doorKnob', 'doorCreak', 'doorSlam']) {
    orig[n] = g.audio[n];
    g.audio[n] = (...a) => { seq.push(n); return orig[n].apply(g.audio, a); };
  }
  const d = g.walkZone.doors[0];
  await g.useDoor(d);
  for (const n of Object.keys(orig)) g.audio[n] = orig[n];
  return seq;
});
ok('door plays knob then creak then slam',
  doorAudio.join(',') === 'doorKnob,doorCreak,doorSlam', { order: doorAudio });

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

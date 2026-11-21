// Round 7: multi-room zombie travel, audible idle groans, a green wandering
// turned player, and the retry card pinned to the bottom centre.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. zombies travel 2-3 rooms deep, off screen ----------
const travel = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('dark_room', null, {});      // hide far from west_corridor
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.roster.clear();
  const keys = [];
  for (let i = 0; i < 6; i++) {
    const k = 'w' + i;
    g.roster.set(k, {
      type: 'zombie', variant: 0, x: 0, z: 0, yaw: 0, hp: 62, maxHp: 62,
      alive: true, downed: false, aware: false,
      homeRoom: 'west_corridor', lastRoom: 'west_corridor',
      offscreenClock: 0, wanderAt: 1 + i * 0.4,
    });
    keys.push(k);
  }
  const paths = {}; keys.forEach(k => paths[k] = []);
  const last = keys.map(k => g.roster.get(k).lastRoom);
  for (let i = 0; i < 60 * 300; i++) {
    g.tickOffscreenRoster(1/60);
    keys.forEach((k, n) => {
      const cur = g.roster.get(k)?.lastRoom;
      if (cur && cur !== last[n]) { paths[k].push(cur); last[n] = cur; }
    });
  }
  const hops = keys.map(k => paths[k].length);
  const rooms = [...new Set(keys.map(k => g.roster.get(k).lastRoom))];
  // did anyone get at least 3 rooms away from home?
  const deep = keys.some(k => paths[k].length >= 3);
  return { hops, maxHop: Math.max(...hops), rooms, roomCount: rooms.length, deep, paths: paths.w0 };
});
ok('zombies travel between rooms off screen', travel.maxHop >= 3, travel);
ok('they spread across several rooms', travel.roomCount >= 3, travel);

// and they show up in those rooms when you load them
const materialise = await page.evaluate(async () => {
  const g = window.game;
  const before = [...g.roster.entries()].filter(([, e]) => e.alive && e.lastRoom === 'main_hall');
  await g.loadRoom('main_hall', null, {});
  const live = g.enemies.filter(e => e.alive).length;
  return { rosterInHall: before.length, liveInHall: live };
});
ok('they materialise when you enter the room', materialise.rosterInHall === 0 || materialise.liveInHall > 0, materialise);

// ---------- 2. idle groans are audible ----------
const groans = await page.evaluate(async () => {
  const g = window.game, a = g.audio;
  await a.init();
  let calls = 0, nodes = 0;
  const og = a.zombieGroan.bind(a);
  a.zombieGroan = (...args) => { calls++; return og(...args); };
  const ot = a._tone.bind(a), ob = a._burst.bind(a), of = a._fm.bind(a);
  a._tone = (...x) => { nodes++; return ot(...x); };
  a._burst = (...x) => { nodes++; return ob(...x); };
  a._fm = (...x) => { nodes++; return of(...x); };

  await g.loadRoom('west_corridor', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player; p.x = 0; p.z = 0; p.applyTransform();
  // an idle, unaware zombie a few metres away
  const z = new (g.EnemyClass)(g, 'zombie', 4, 0, 0, {});
  z.aware = false; z.state = 'idle'; z.groanTimer = 0;
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  for (let i = 0; i < 60 * 20; i++) g.update(1/60);
  const idleGroans = calls;

  // a distant one should also be heard
  calls = 0;
  const z2 = new (g.EnemyClass)(g, 'zombie', 16, 0, 0, {});
  z2.aware = false; z2.state = 'idle'; z2.groanTimer = 0;
  g.enemies.push(z2);
  for (let i = 0; i < 60 * 20; i++) g.update(1/60);
  return { idleGroans, farGroans: calls, nodes, ctx: a.ctx.state };
});
ok('idle zombies groan', groans.idleGroans >= 3, groans);
ok('distant zombies are still audible', groans.farGroans >= 2, groans);

// ---------- 3. the turned player is green and wanders ----------
const turned = await page.evaluate(async () => {
  const g = window.game;
  // an earlier check may have left the death card up — it would block update()
  if (g.ui.modalOpen) g.ui.closeModal(null);
  g.deathMenuOffered = false; g.endingShown = true;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  // stand in open floor, or it has nowhere to shamble to
  p.x = 0; p.z = 6.5; p.applyTransform();
  p.state = 'dead'; p.hasTurned = false; p.turning = true; p.turnTimer = 99;
  p.hp = 1; p.wanderTarget = null;
  // force the turn to complete
  p.updateTurning(0.016);
  const hasTurned = p.hasTurned;
  // collect the palette after the turn
  const colours = [];
  p.mesh.traverse(o => {
    if (o.isMesh && o.material?.color) colours.push(o.material.color.getHex());
  });
  const greenish = colours.filter(c => {
    const r = (c >> 16) & 255, gg = (c >> 8) & 255, b = c & 255;
    return gg > r && gg > b;         // green dominant
  }).length;
  // and it should wander by itself, ignoring input
  const x0 = p.x, z0 = p.z;
  const dbg = { before: { state: p.state, turned: p.hasTurned, x: p.x, z: p.z,
                          running: g.running, modal: g.ui.modalOpen, trans: g.transitioning,
                          invuln: p.invuln }, calls: 0 };
  const origWander = p.updateWander.bind(p);
  p.updateWander = (dt) => { dbg.calls++; return origWander(dt); };
  for (let i = 0; i < 60 * 8; i++) g.update(1/60);
  dbg.after = { state: p.state, x: +p.x.toFixed(2), z: +p.z.toFixed(2),
                target: p.wanderTarget };
  const moved = Math.hypot(p.x - x0, p.z - z0);
  return { hasTurned, colours: colours.length, greenish, moved: +moved.toFixed(2),
           state: p.state, gunVisible: p.rig.gun.visible, dbg, x0:+x0.toFixed(2), z0:+z0.toFixed(2) };
});
ok('the turned player turns on its own', turned.hasTurned, turned);
ok('the turned player is green', turned.greenish >= 3, turned);
ok('the turned player wanders by itself', turned.moved > 0.8, turned);
ok('the turned player puts the gun away', turned.gunVisible === false, turned);

// ---------- 4. retry card: bottom centre, transparent ----------
const card = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  g.endingShown = false; g.deathMenuOffered = false; g.deathMenuTimer = 0;
  p.hasTurned = false; p.state = 'idle'; p.turning = false; p.turnDelay = null;
  p.rig.rig.rotation.set(0,0,0); p.rig.rig.position.set(0,0,0); p._deadClamped = false;
  p.x = 0; p.z = 6.5; p.applyTransform(); p.hp = 1; p.invuln = 0;
  p.damage(80, { silent: true, noStagger: true });
  for (let i = 0; i < 60 * 6; i++) g.update(1/60);
  const modalEl = g.ui.el.modal;
  const cs = getComputedStyle(modalEl);
  const box = modalEl.querySelector('.modal-box');
  const boxRect = box.getBoundingClientRect();
  const vh = window.innerHeight, vw = window.innerWidth;
  return {
    open: g.ui.modalOpen,
    hasClass: modalEl.classList.contains('death-card'),
    bg: cs.backgroundColor,
    alignItems: cs.alignItems,
    boxBottomGap: Math.round(vh - boxRect.bottom),
    boxCentreOffset: Math.round(Math.abs((boxRect.left + boxRect.width/2) - vw/2)),
    buttons: [...g.ui.el.modalActions.querySelectorAll('button')].map(b => b.textContent),
    vh, vw,
  };
});
ok('the retry card shows', card.open && card.buttons.length > 0, card);
ok('it sits at the bottom of the screen', card.boxBottomGap < card.vh * 0.25 && card.boxBottomGap > 0, card);
ok('it is horizontally centred', card.boxCentreOffset < 12, card);
ok('its backdrop is transparent', card.bg === 'rgba(0, 0, 0, 0)' || card.bg === 'transparent', card);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

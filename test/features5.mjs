// Round 5: zombie speed vs limp, enemy-enemy collision, corpse persistence
// across rooms, bodies travelling, player death pose + rise with negative pulse.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. a shambling zombie is slower than a limping player ----------
const spd = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new (g.EnemyClass)(g, 'zombie', 6, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.x = 6; z.z = 0; z.model.root.position.set(6, 0, 0);
  const z0 = z.z;
  for (let i = 0; i < 120; i++) {
    z.state = 'chase'; z.aware = true; z.targetYaw = Math.PI;
    z.moveForward(z.chaseSpeed, 1/60, g.walk);
  }
  const zombie = Math.hypot(z.x - 6, z.z - z0) / 2;
  const p = g.player;
  p.hp = p.maxHp * 0.15;           // limping
  const limp = p.limping;
  const limpSpeed = 1.72 * p.speedMul * 0.55;
  p.hp = p.maxHp;
  return { zombie: +zombie.toFixed(2), limpSpeed: +limpSpeed.toFixed(2), limp,
           cfg: +z.chaseSpeed.toFixed(2) };
});
ok('zombie shambles slower than even a limping player', spd.zombie < spd.limpSpeed, spd);
ok('zombie pace is 0.8-1.1 m/s', spd.cfg >= 0.8 && spd.cfg <= 1.12, spd);

// ---------- 2. zombies do not pass through each other ----------
const collide = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  // two zombies aimed at exactly the same point
  const a = new (g.EnemyClass)(g, 'zombie', 0, 5, 0, {});
  const b = new (g.EnemyClass)(g, 'zombie', 0, 5.2, 0, {});
  // deliberately overlapping start, worse than the game would ever produce
  a.x = 0; a.z = 5; b.x = 0.05; b.z = 5.05;
  [a, b].forEach(z => { g.enemies.push(z); g.scene.add(z.model.root); });
  for (let i = 0; i < 180; i++) {
    [a, b].forEach(z => { z.state = 'chase'; z.aware = true; z.targetYaw = Math.PI; z.moveForward(1.0, 1/60, g.walk); });
  }
  const dist = Math.hypot(a.x - b.x, a.z - b.z);
  const minSep = (a.hitRadius + b.hitRadius);
  // and a third walking into the pair
  const c = new (g.EnemyClass)(g, 'zombie', 0, 5.1, 0, {});
  g.enemies.push(c); g.scene.add(c.model.root);
  for (let i = 0; i < 180; i++) {
    [a, b, c].forEach(z => { z.state = 'chase'; z.aware = true; z.targetYaw = Math.PI; z.moveForward(1.0, 1/60, g.walk); });
  }
  const d3 = [Math.hypot(a.x-b.x, a.z-b.z), Math.hypot(a.x-c.x, a.z-c.z), Math.hypot(b.x-c.x, b.z-c.z)];
  return { dist: +dist.toFixed(2), minSep: +minSep.toFixed(2), d3: d3.map(v => +v.toFixed(2) ) };
});
ok('two zombies do not overlap', collide.dist > collide.minSep * 0.8, collide);
ok('three zombies stay separated', Math.min(...collide.d3) > collide.minSep * 0.7, collide);

// ---------- 3. corpses persist across rooms ----------
const persist = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('west_corridor', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.roster.clear();
  const z = new (g.EnemyClass)(g, 'zombie', -2.4, 1.2, 0, {});
  z.deathKey = 'corpse-persist';
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  // register it the way spawnRoomEnemies does, so the roster knows it
  g.roster.set('corpse-persist', {
    type: 'zombie', variant: 0, x: z.x, z: z.z, yaw: 0, hp: z.hp, maxHp: z.maxHp,
    alive: true, downed: false, aware: false, homeRoom: 'west_corridor', lastRoom: 'west_corridor',
  });
  z.damage(9999, { source: 'test', type: 'bullet' });
  z.riseAt = null;                     // a permanent body
  for (let i = 0; i < 90; i++) z.updateDead(1/60);
  const before = { x: +z.x.toFixed(1), z: +z.z.toFixed(1), state: z.state, alive: z.alive };
  const y0 = +z.model.rig.position.y.toFixed(3);
  // leave and come back twice
  await g.loadRoom('main_hall', null, {});
  await g.loadRoom('east_corridor', null, {});
  await g.loadRoom('west_corridor', null, {});
  const back = g.enemies.find(e => e.deathKey === 'corpse-persist');
  return {
    before, y0,
    returned: !!back,
    stillDead: back ? !back.alive && back.state === 'dead' : null,
    pos: back ? { x: +back.x.toFixed(1), z: +back.z.toFixed(1) } : null,
    poseY: back ? +back.model.rig.position.y.toFixed(3) : null,
    rotX: back ? +back.model.rig.rotation.x.toFixed(2) : null,
  };
});
ok('a corpse persists after leaving the room', persist.returned, persist);
ok('it is still a corpse', persist.stillDead === true, persist);
ok('it is still where it fell', persist.pos && Math.abs(persist.pos.x + 2.4) < 0.5, persist);
ok('it is still lying flat, not standing', persist.rotX !== null && persist.rotX < -1.4, persist);
ok('it is not buried in the floor', persist.poseY !== null && persist.poseY > 0.1, persist);

// ---------- 4. bodies travel between rooms on their own ----------
const travel = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('west_corridor', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.roster.clear();
  // a body in the west corridor, armed to rise, that we then walk away from
  const z = new (g.EnemyClass)(g, 'zombie', 0, 2, 0, {});
  z.deathKey = 'traveller';
  g.enemies.push(z); g.scene.add(z.model.root);
  z.damage(9999, { source: 'test', type: 'bullet' });
  z.riseAt = 1.0;
  g.stashRoomEnemies();
  const home = g.roster.get('traveller')?.lastRoom;
  await g.loadRoom('main_hall', null, {});
  // let the offscreen clock run it up and through a door
  for (let i = 0; i < 60 * 12; i++) g.tickOffscreenRoster(1/60);
  const e = g.roster.get('traveller');
  return { home, lastRoom: e?.lastRoom, alive: e?.alive, moved: e?.lastRoom !== home };
});
ok('a body can get up and travel to another room', travel.moved, travel);

// ---------- 5. the player's death: flat on the floor, flat line, then rise ----------
const death = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  // reset any death state left over from earlier checks
  g.running = true; g.endingShown = false; g.deathMenuOffered = false;
  p.alive = true; p.state = 'idle'; p.turning = false; p.hasTurned = false;
  p.turnTimer = 0; p.turnDelay = null; p.deadTimer = 0;
  p.rig.rig.rotation.set(0, 0, 0); p.rig.rig.position.set(0, 0, 0);
  p.x = 0; p.z = 6.5; p.applyTransform();
  p.hp = 1; p.invuln = 0;
  p.damage(50, { silent: true, noStagger: true });
  // let the body fall
  for (let i = 0; i < 90; i++) { g.update(1/60); }
  const prone = {
    state: p.state,
    rotX: +p.rig.rig.rotation.x.toFixed(2),
    rigY: +p.rig.rig.position.y.toFixed(3),
    // lowest point of the whole body in world space
    minY: (() => {
      p.mesh.updateMatrixWorld(true);
      let m = Infinity;
      p.mesh.traverse(o => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        const pos = o.geometry.attributes.position, V = o.position.constructor;
        for (let i = 0; i < pos.count; i++) {
          const w = o.localToWorld(new V(pos.getX(i), pos.getY(i), pos.getZ(i)));
          if (w.y < m) m = w.y;
        }
      });
      return +m.toFixed(3);
    })(),
  };
  g.ui.refresh();
  const flat = { bpm: g.ui.el.pulseBpm.textContent, cond: g.ui.el.condition.textContent,
                 d: g.ui.el.pulseTrace.getAttribute('d') };
  const ys = (flat.d.match(/,([\d.]+)/g) || []).map(v => parseFloat(v.slice(1)));
  flat.flat = (Math.max(...ys) - Math.min(...ys)) < 0.01;

  // and no modal should have stolen the screen
  const modalUp = g.ui.modalOpen;

  // wait for the turn using GAME time
  let turnedAt = null;
  for (let i = 0; i < 60 * 20; i++) {
    g.update(1/60);
    if (p.hasTurned) { turnedAt = +(i/60).toFixed(1); break; }
  }
  g.ui.refresh();
  const after = {
    turnedAt, state: p.state, hasTurned: !!p.hasTurned, hp: Math.round(p.hp),
    bpm: g.ui.el.pulseBpm.textContent, cond: g.ui.el.condition.textContent,
    stroke: g.ui.el.pulseTrace.getAttribute('stroke'),
  };
  return { prone, flat, modalUp, after };
});
ok('player corpse lies flat on the floor', death.prone.rotX < -1.3 && death.prone.rigY > 0.1, death.prone);
ok('player corpse does not pass through the floor', death.prone.minY > -0.06, death.prone);
ok('pulse is a flat line when dead', death.flat.flat && death.flat.bpm === '0', death.flat);
ok('no retry modal blocks the turn', death.modalUp === false, { modalUp: death.modalUp });
ok('the body rises if you wait', death.after.hasTurned, death.after);
ok('the risen body has a NEGATIVE pulse', Number(death.after.bpm) < 0, death.after);
ok('the risen HUD reads UNDEAD', death.after.cond === 'UNDEAD', death.after);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

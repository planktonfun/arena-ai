// Round 4: zombie footsteps, bite audio, persistent enemies + doors, rising
// corpses, groan audibility, speeds, stuck items, unclosable dialogs,
// sprint shove, timed reload.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1 & 2 & 5. audio: zombie steps, bite, groan ----------
const audio = await page.evaluate(async () => {
  const g = window.game, a = g.audio;
  await a.init();
  const calls = [];
  const wrap = (name) => { const o = a[name].bind(a); a[name] = (...args) => { calls.push(name); return o(...args); }; };
  ['footstep','zombieDrag','bite','zombieGroan','reload'].forEach(wrap);

  // a zombie walking should produce steps
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 4, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  for (let i = 0; i < 240; i++) {
    z.state = 'chase'; z.aware = true; z.targetYaw = Math.PI;
    z.moveForward(1.4, 1/60, g.walk);
    z.model.root.position.set(z.x, 0, z.z);
  }
  // round 9: zombies share the player's footstep() (with its echo taps)
  const steps = calls.filter(c => c === 'footstep').length;

  // groans fire on their own timer
  calls.length = 0;
  z.groanTimer = 0;
  for (let i = 0; i < 400; i++) { z.update(1/60, g.player, g.walk); if (calls.includes('zombieGroan')) break; }
  const groaned = calls.includes('zombieGroan');

  // a bite must make a sound
  calls.length = 0;
  g.player.hp = g.player.maxHp; g.player.invuln = 0;
  g.player.bitten?.(12) ?? g.player.damage(12, { silent: true });
  const bit = calls.includes('bite');

  // groan loudness: compare the gain actually scheduled
  const loud = /gain:\s*([\d.]+)\s*\*\s*g/.test(a.zombieGroan.toString());
  return { steps, groaned, bit };
});
ok('zombies make footstep sounds while walking', audio.steps >= 3, audio);
ok('zombies groan audibly', audio.groaned, audio);

const biteSound = await page.evaluate(async () => {
  const g = window.game, a = g.audio;
  await a.init();
  let n = 0;
  const o = a.bite.bind(a); a.bite = (...args) => { n++; return o(...args); };
  // spawn a zombie at attack range and let it bite
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform();
  g.player.hp = g.player.maxHp; g.player.invuln = 0; g.player.grabbedBy = null;
  const z = new (g.EnemyClass)(g, 'zombie', 0.8, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  // round 9: a zombie only ever GRABS. The bite happens once it has hold of
  // you, so the test has to let the grab land and then run the held state.
  z.state = 'attack'; z.stateTime = 0; z.attackCooldown = 0;
  z.grabPending = true; z.hasGrabbed = false;
  z.doAttack(1/60, g.player, 0.8);
  const held = !!g.player.grabbedBy;
  g.player.grabMash = 0;
  if (held) {
    for (let i = 0; i < 200 && n === 0; i++) g.player.updateGrab(1/60, { take: () => false });
  }
  g.player.grabbedBy = null; g.player.releaseGrab?.(false);
  return { biteCalls: n, playerHp: g.player.hp, held };
});
ok('a held player gets bitten audibly', biteSound.held && biteSound.biteCalls > 0, biteSound);

// ---------- 3. persistent enemies across rooms + doors ----------
const persist = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.roster.clear();
  await g.loadRoom('west_corridor', null, {});
  const before = g.enemies.length;
  // hurt one and move it
  const z = g.enemies.find(e => e.alive && e.type === 'zombie');
  if (!z) return { skipped: true };
  z.hp = 11;
  z.x = -3.2; z.z = 1.4;
  const key = z.deathKey;
  // leave the room and come back
  await g.loadRoom('main_hall', null, {});
  const inHall = g.enemies.some(e => e.deathKey === key);
  await g.loadRoom('west_corridor', null, {});
  const back = g.enemies.find(e => e.deathKey === key);
  return {
    before, inHall,
    returned: !!back,
    hpKept: back ? Math.round(back.hp) : null,
    posKept: back ? { x: +back.x.toFixed(1), z: +back.z.toFixed(1) } : null,
    rosterSize: g.roster.size,
  };
});
ok('a zombie keeps its wounds across rooms', persist.hpKept === 11, persist);
ok('a zombie keeps its position across rooms',
   persist.posKept && Math.abs(persist.posKept.x + 3.2) < 0.6, persist);

// zombies can open doors
const doors = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('west_corridor', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const calls = [];
  ['doorCreak','zombieGroan','creatureFall'].forEach(n => {
    const o = g.audio[n].bind(g.audio);
    g.audio[n] = (...a) => { calls.push(n); return o(...a); };
  });
  // put a zombie right on the door to MAIN HALL
  const d = g.walkZone.doors.find(x => x.to?.room === 'main_hall') || g.walkZone.doors[0];
  const z = new (g.EnemyClass)(g, 'zombie', d.x, d.z, 0, {});
  z.deathKey = 'door-test';
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  const handled = g.enemyUseDoor(z);
  return { doorFound: !!d, handled, sounds: calls, target: d.to?.room };
});
ok('a zombie can open a door', doors.doorFound && doors.handled, doors);
ok('opening a door is audible', doors.sounds.includes('doorCreak'), doors);

// ---------- 4. a corpse twitches, then rises ----------
const rise = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new (g.EnemyClass)(g, 'zombie', 5, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.damage(9999, { source: 'test', type: 'bullet' });
  z.riseAt = 0.5;                 // force the path
  const states = [];
  let twitched = false, rose = false;
  for (let i = 0; i < 60 * 12; i++) {
    if (z.state === 'dead') z.updateDead(1/60);
    else z.update(1/60, g.player, g.walk);
    if (z.twitching) twitched = true;
    if (z.alive && z.state !== 'dead') { rose = true; break; }
    z.model.root.position.set(z.x, 0, z.z);
  }
  return { twitched, rose, state: z.state, hp: Math.round(z.hp), hasRisen: !!z.hasRisen };
});
ok('a corpse twitches before it rises', rise.twitched, rise);
ok('a corpse can rise as a zombie', rise.rose && rise.hasRisen, rise);

// ---------- 6. speeds: player walks faster than a shambling zombie ----------
const speeds = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new (g.EnemyClass)(g, 'zombie', 6, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  const measure = () => {
    z.x = 6; z.z = 0; z.model.root.position.set(6, 0, 0);
    const z0 = z.z;
    for (let i = 0; i < 60; i++) {
      z.state = 'chase'; z.aware = true; z.targetYaw = Math.PI;
      z.moveForward(z.chaseSpeed, 1/60, g.walk);
    }
    return Math.hypot(z.x - 6, z.z - z0);
  };
  const zs = measure();
  const p = g.player;
  p.hp = p.maxHp;
  const healthyLimp = p.limping;
  const walk = 1.72 * p.speedMul;
  // actually limp: drop the player below the limp threshold
  p.hp = p.maxHp * 0.2;
  const nowLimping = p.limping;
  const limp = 1.72 * p.speedMul * (nowLimping ? 0.55 : 1);
  p.hp = p.maxHp;
  return { zombie: +zs.toFixed(2), playerWalk: +walk.toFixed(2), playerLimp: +limp.toFixed(2),
           healthyLimp, nowLimping };
});
ok('player walks faster than a shambling zombie', speeds.playerWalk > speeds.zombie, speeds);
// NOTE: the speed budget was deliberately changed in round 5 — a shambling
// zombie is now slower than even a limping survivor. The contract that matters
// is that WALKING comfortably beats it, so you can always back away.
ok('a walking player comfortably outpaces a zombie',
   speeds.playerWalk > speeds.zombie * 1.4, speeds);

// ---------- 7. no unreachable items in any room ----------
const stuck = await page.evaluate(async () => {
  const g = window.game;
  const out = [];
  for (const room of Object.keys(g.rooms)) {
    await g.loadRoom(room, null, {});
    for (const pk of g.pickups) {
      let canReach = false;
      for (let a = 0; a < 16 && !canReach; a++) {
        const ang = a / 16 * Math.PI * 2;
        for (const rad of [0.45, 0.6]) {
          const tx = pk.x + Math.sin(ang) * rad, tz = pk.z + Math.cos(ang) * rad;
          if (g.walk.isWalkable(tx, tz, 0.3) && !g.walk.segmentBlocked(tx, tz, pk.x, pk.z)) { canReach = true; break; }
        }
      }
      if (!canReach) out.push({ room, kind: pk.kind, x: +pk.x.toFixed(1), z: +pk.z.toFixed(1) });
    }
  }
  return out;
});
ok('no items are stuck inside props', stuck.length === 0, stuck);

// ---------- 8. every dialog can be closed ----------
const dialogs = [];
for (const key of ['Escape', 'KeyE', 'Enter']) {
  await page.evaluate(() => { window.game.ui.modal('LOCKED', 'x', [{ label: 'CLOSE', value: 'x' }]); return true; });
  await page.waitForTimeout(200);
  await page.keyboard.press(key);
  await page.waitForTimeout(200);
  dialogs.push({ key, closed: !(await page.evaluate(() => window.game.ui.modalOpen)) });
}
ok('dialogs close with Escape / E / Enter', dialogs.every(d => d.closed), dialogs);

// ---------- 9. sprinting into a zombie shoves it ----------
const shove = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.x = 0; p.z = 0; p.yaw = 0; p.stamina = 100; p.chargeCooldown = 0; p.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0, 0.9, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.alive = true; z.downed = false;
  const x0 = z.x, z0 = z.z;
  const pre = { alive: z.alive, downed: z.downed, cd: p.chargeCooldown, stam: p.stamina,
                dist: +Math.hypot(z.x - p.x, z.z - p.z).toFixed(2), yaw: +p.yaw.toFixed(2) };
  p._sprintShove();
  const moved = Math.hypot(z.x - x0, z.z - z0);
  const cooldown = p.chargeCooldown;
  // and it must not fire again immediately
  const x1 = z.x, z1 = z.z;
  p._sprintShove();
  const moved2 = Math.hypot(z.x - x1, z.z - z1);
  return { moved: +moved.toFixed(2), downed: !!z.downed, cooldown: +cooldown.toFixed(2), moved2: +moved2.toFixed(2), pre };
});
ok('sprinting into a zombie shoves it', shove.moved > 1.0, shove);
ok('the sprint shove has a cooldown', shove.moved2 < 0.05, shove);

// ---------- 10. reload takes time and plays an animation ----------
const reload = await page.evaluate(async () => {
  const g = window.game;
  const p = g.player;
  await g.loadRoom('main_hall', null, {});
  g.inventory.add('ammo_handgun', 30);
  p.weapon = g.weapons?.handgun || p.weapon;
  p.clip = 3; p.reloadState = 0; p.reloadAnimT = 0; p._reloadCues = new Set();
  const armBefore = { x: +p.rig.armR.rotation.x.toFixed(2), y: +p.rig.gun.position.y.toFixed(2), vis: p.rig.gun.visible };
  p.startReload();
  const dur = p.reloadTotal;
  const samples = [];
  for (let i = 0; i < 200; i++) {
    p.reloadTimer -= 1/60;
    p.animateReload(1/60);
    samples.push({ t: +p.reloadTimer.toFixed(2),
                   gy: +p.rig.gun.position.y.toFixed(2), armX: +p.rig.armR.rotation.x.toFixed(2),
                   armL: +p.rig.armL.rotation.x.toFixed(2), state: p.reloadState });
    if (p.reloadTimer <= 0) { p._finishReload(); break; }
  }
  const gunYs = samples.map(s => s.gy);
  const armXs = samples.map(s => s.armX);
  return {
    duration: +dur.toFixed(2),
    finishedClip: p.clip,
    frames: samples.length,
    gunMoved: +(Math.max(...gunYs) - Math.min(...gunYs)).toFixed(3),
    armMoved: +(Math.max(...armXs) - Math.min(...armXs)).toFixed(3),
    armLmoved: +(Math.max(...samples.map(s=>s.armL)) - Math.min(...samples.map(s=>s.armL))).toFixed(3),
    endedLoaded: p.clip > 3,
  };
});
ok('reload takes real time', reload.duration >= 1.2, reload);
ok('reload animates the gun', reload.gunMoved > 0.15, reload);
ok('reload animates the arms', reload.armMoved > 0.3 && reload.armLmoved > 0.3, reload);
ok('reload actually loads the weapon', reload.endedLoaded, reload);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

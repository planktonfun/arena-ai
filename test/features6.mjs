// Round 6: door transitions must not damage you, zombies follow you through
// doors, a turned player is ignored, enemies cannot attack while moving, and
// RETRY is always reachable after death.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. walking through a door does not cost HP ----------
const doors = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = p.maxHp; p.invuln = 0;
  const results = [];
  for (const id of ['to_west', 'to_east', 'to_stairs_b1']) {
    const d = g.walkZone.doors.find(x => x.id === id);
    if (!d) continue;
    d.unlocked = true;
    g.scenario.flags.stairs_open = true;
    const hp0 = p.hp;
    p.invuln = 0;
    await g.useDoor(d);
    results.push({ id, from: hp0, to: Math.round(p.hp), room: g.state.roomId,
                   invuln: +p.invuln.toFixed(2) });
    await g.loadRoom('main_hall', null, {});
    p.hp = p.maxHp;
  }
  return results;
});
ok('a door transition costs no HP', doors.every(d => d.from === d.to), doors);
ok('you arrive with a grace period', doors.every(d => d.invuln > 0.5), doors);

// ---------- 2. zombies follow you through a door ----------
const follow = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('west_corridor', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.roster.clear();
  const p = g.player;
  p.hp = p.maxHp; p.invuln = 0;
  const door = g.walkZone.doors.find(x => x.to?.room === 'main_hall');
  // a zombie right behind us, fully aware
  const z = new (g.EnemyClass)(g, 'zombie', door.x - 1.2, door.z, 0, {});
  z.deathKey = 'follower';
  z.aware = true; z.state = 'chase';
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  g.roster.set('follower', {
    type: 'zombie', x: z.x, z: z.z, yaw: 0, hp: z.hp, maxHp: z.maxHp,
    alive: true, downed: false, aware: true, homeRoom: 'west_corridor', lastRoom: 'west_corridor',
  });
  const followerCount = g.followPlayerThroughDoor('west_corridor', 'main_hall');
  const entry = g.roster.get('follower');
  // now actually move rooms and see if it materialises
  door.unlocked = true;
  await g.useDoor(door);
  const inNewRoom = g.enemies.some(e => e.deathKey === 'follower');
  return { followerCount, lastRoom: entry?.lastRoom, alive: entry?.alive,
           inNewRoom, room: g.state.roomId, hp: Math.round(p.hp) };
});
ok('a chasing zombie follows you through the door', follow.followerCount > 0, follow);
ok('the follower spawns in the new room', follow.inNewRoom, follow);
ok('and it does not damage you on arrival', follow.hp === 120, follow);

// ---------- 3. a turned player is not attacked ----------
const turned = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = p.maxHp; p.invuln = 0;
  p.x = 0; p.z = 6.5; p.applyTransform();
  // three zombies right on top of us
  const zs = [];
  for (let i = 0; i < 3; i++) {
    const z = new (g.EnemyClass)(g, 'zombie', 0.7 + i * 0.5, 6.5, 0, {});
    z.aware = true; z.state = 'chase';
    g.enemies.push(z); g.scene.add(z.model.root);
    z.model.root.position.set(z.x, 0, z.z);
    zs.push(z);
  }
  // we are one of them now
  p.state = 'idle'; p.hasTurned = true; p.turning = false; p.deadTimer = 0;
  const hp0 = p.hp;
  for (let i = 0; i < 60 * 8; i++) g.update(1/60);
  const states = zs.map(z => z.state);
  return { hp0, hp: Math.round(p.hp), states,
           anyChasing: states.some(s => s === 'chase' || s === 'attack' || s === 'windup' || s === 'grabbing'),
           grabbed: !!p.grabbedBy };
});
ok('zombies do not attack a turned player', turned.hp === turned.hp0, turned);
ok('they go back to wandering', !turned.anyChasing, turned);
ok('nothing holds the turned body', turned.grabbed === false, turned);

// ---------- 4. enemies cannot attack while moving ----------
const mover = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hasTurned = false; p.state = 'idle'; p.hp = p.maxHp; p.invuln = 9999;
  p.x = 0; p.z = 6.5; p.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0, 4.0, 0, {});
  z.aware = true; z.state = 'chase';
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.attackRange = 1.05;
  const log = [];
  let movedInWindup = 0, windupFrames = 0, movedInAttack = 0, attackFrames = 0;
  for (let i = 0; i < 60 * 6; i++) {
    const sx = z.x, sz = z.z;
    g.update(1/60);
    const moved = Math.hypot(z.x - sx, z.z - sz);
    if (z.state === 'windup') { windupFrames++; if (moved > 0.001) movedInWindup++; }
    if (z.state === 'attack') { attackFrames++; if (moved > 0.001) movedInAttack++; }
  }
  return { windupFrames, movedInWindup, attackFrames, movedInAttack,
           finalState: z.state, dist: +Math.hypot(z.x - p.x, z.z - p.z).toFixed(2) };
});
ok('a zombie plants its feet while winding up', mover.windupFrames > 0 && mover.movedInWindup === 0, mover);
ok('a zombie cannot move during the swing', mover.attackFrames > 0 && mover.movedInAttack === 0, mover);

// ---------- 5. RETRY is reachable after death ----------
const retry = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  g.endingShown = false; g.deathMenuOffered = false; g.deathMenuTimer = 0;
  p.hasTurned = false; p.state = 'idle'; p.turning = false; p.turnDelay = null;
  p.rig.rig.rotation.set(0,0,0); p.rig.rig.position.set(0,0,0);
  p.x = 0; p.z = 6.5; p.applyTransform(); p.hp = 1; p.invuln = 0;
  p.damage(80, { silent: true, noStagger: true });
  // step game time forward
  for (let i = 0; i < 60 * 6; i++) g.update(1/60);
  const modalUp = g.ui.modalOpen;
  const title = g.ui.el.modalTitle?.textContent || '';
  const buttons = [...(g.ui.el.modalActions?.querySelectorAll('button') || [])].map(b => b.textContent);
  const visible = !g.ui.el.modal.classList.contains('hidden');
  return { modalUp, title, buttons, visible, dead: p.state === 'dead' };
});
ok('the death card appears on its own', retry.modalUp && retry.visible, retry);
ok('it offers RETRY', retry.buttons.some(b => /RETRY/i.test(b)), retry);

// ROUND 8 reversed this: the card must now STAY UP after the body turns, so
// the player always has a way out of a dead run. The turn must still happen
// underneath it.
const cardClears = await page.evaluate(async () => {
  const g = window.game;
  const p = g.player;
  for (let i = 0; i < 60 * 20; i++) g.update(1/60);
  return { hasTurned: p.hasTurned, modalOpen: g.ui.modalOpen, state: p.state };
});
ok('the body still turns with the card up',
   cardClears.hasTurned && cardClears.modalOpen, cardClears);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

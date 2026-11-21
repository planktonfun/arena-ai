// Round 11: re-grab after escape, ground contact, biting feedback,
// shirt variety + wounds, and door-facing.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

// ---------- 1. a zombie can grab again after you escape ----------
const regrab = await page.evaluate(async () => {
  const g = window.game;
  if (g.ui.modalOpen) g.ui.closeModal(null);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hasTurned = false; p.state = 'idle'; p.hp = p.maxHp; p.invuln = 0; p.grabbedBy = null;
  p.x = 0; p.z = 6.2; p.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0.5, 6.2, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);

  const grab = () => {
    z.state = 'attack'; z.stateTime = 0; z.attackCooldown = 0;
    z.grabPending = true; z.hasGrabbed = false; z.grabCooldown = 0;
    z.doAttack(1/60, p, 0.6);
    return !!p.grabbedBy;
  };
  const first = grab();
  // escape
  p.grabMash = 999;
  for (let i = 0; i < 5 && p.grabbedBy; i++) p.updateGrab(1/60, { take: () => true });
  const escaped = !p.grabbedBy;
  const tookOver = { hasGrabbed: z.hasGrabbed, grabCooldown: +z.grabCooldown.toFixed(2),
                     state: z.state };
  // wait out the lockout, then try again
  z.grabCooldown = 0;
  p.invuln = 0; p.shoveTimer = 0;
  z.x = p.x + 0.5; z.z = p.z;
  const second = grab();
  return { first, escaped, second, tookOver };
});
ok('a zombie grabs the first time', regrab.first, regrab);
ok('you can escape the grab', regrab.escaped, regrab);
ok('the zombie knows the hold ended', !regrab.tookOver.hasGrabbed, regrab.tookOver);
ok('the SAME zombie can grab again', regrab.second, regrab);

// ---------- 2. zombies do not hover or sink ----------
const hover = await page.evaluate(async () => {
  const g = window.game;
  const THREE = await import('three');
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const lows = [];
  for (let v = 0; v < 10; v++) {
    const z = new (g.EnemyClass)(g, 'zombie', -4 + v * 0.9, 6.5, 0, { variant: v });
    z.limpSide = v % 2 === 0 ? 1 : -1;
    g.enemies.push(z); g.scene.add(z.model.root);
    z.model.root.position.set(z.x, 0, z.z);
    for (let i = 0; i < 60 * 3; i++) {
      z.state = 'chase'; z.targetYaw = Math.PI;
      z.moveForward(0.95, 1/60, g.walk);
      z.animate(1/60, 0.95);
      if (i > 90) {
        z.model.root.updateMatrixWorld(true);
        let lowest = Infinity;
        z.model.root.traverse(o => {
          if (!o.isMesh) return;
          const b = new THREE.Box3().setFromObject(o);
          if (b.min.y < lowest) lowest = b.min.y;
        });
        lows.push(lowest);
      }
    }
  }
  const sorted = lows.slice().sort((a,b)=>a-b);
  return { count: lows.length, min: +sorted[0].toFixed(3),
           max: +sorted[sorted.length-1].toFixed(3) };
});
ok('no zombie sinks through the floor', hover.min > -0.06, hover);
ok('no zombie floats above the floor', hover.max < 0.06, hover);

// ---------- 3. the grab shows biting, with blood and sound ----------
const biting = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = p.maxHp; p.invuln = 999; p.state = 'idle';
  p.x = 0; p.z = 6.2; p.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 0.55, 6.2, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.state = 'grabbing'; z.hasGrabbed = true;
  p.grabbedBy = z;

  const bites = [], sprays = [], puddles = [];
  const oBite = g.audio.bite.bind(g.audio);
  g.audio.bite = (p2) => { bites.push(1); return oBite(p2); };
  const oSpray = g.blood.spray.bind(g.blood);
  g.blood.spray = (...a) => { sprays.push(1); return oSpray(...a); };
  const oPud = g.blood.addPuddle.bind(g.blood);
  g.blood.addPuddle = (...a) => { puddles.push(1); return oPud(...a); };

  // the head must travel a long way during the snap
  let headMin = 99, headMax = -99, rigMin = 99, rigMax = -99;
  for (let i = 0; i < 60 * 8; i++) {
    p.grabMash = 0;                 // never escape
    z.updateGrabbing(1/60, p);
    headMin = Math.min(headMin, z.model.head.rotation.x);
    headMax = Math.max(headMax, z.model.head.rotation.x);
    rigMin = Math.min(rigMin, z.model.rig.rotation.x);
    rigMax = Math.max(rigMax, z.model.rig.rotation.x);
  }
  p.grabbedBy = null;
  return { bites: bites.length, sprays: sprays.length, puddles: puddles.length,
           headSwing: +(headMax - headMin).toFixed(2),
           rigSwing: +(rigMax - rigMin).toFixed(2) };
});
ok('the head snaps down on every bite', biting.headSwing > 0.6, biting);
ok('the body lunges with the bite', biting.rigSwing > 0.15, biting);
ok('every bite makes a sound', biting.bites >= 4, biting);
ok('blood sprays on the bite', biting.sprays >= 4, biting);
ok('blood pools under the victim', biting.puddles >= 3, biting);

// ---------- 4. shirt variety and a visible wound ----------
const looks = await page.evaluate(async () => {
  const { makeZombie } = await import('/src/entities/models.js');
  const shirts = [], woundCounts = [];
  for (let v = 0; v < 7; v++) {
    const h = makeZombie(v);
    // the torso is the first big mesh with the shirt colour
    let shirt = null, boxy = [];
    h.root.traverse(o => { if (o.isMesh && o.material?.color) boxy.push(o); });
    shirts.push(boxy[0]?.material.color.getHex() ?? null);
    // count reddish wounds attached to the rig
    /* Dried blood is very dark — r~0.24, g~0.03 — so a ratio test alone misses
       it. What marks it out is that red dominates the other channels AND the
       other channels are nearly absent. */
    let wounds = 0;
    h.rig.traverse(o => {
      if (!o.isMesh || !o.material?.color) return;
      const c = o.material.color, r = c.r, g2 = c.g, b = c.b;
      if (r > 0.02 && r > g2 * 1.8 && r > b * 1.8 && g2 < 0.25 && b < 0.25) wounds++;
    });
    woundCounts.push(wounds);
  }
  // how light are the shirts? (a white shirt reads blood)
  const lums = shirts.map(c => {
    const r = (c>>16)&255, g2 = (c>>8)&255, b = c&255;
    return Math.round((r*0.299 + g2*0.587 + b*0.114));
  });
  return { shirts: shirts.map(c => '#' + c.toString(16).padStart(6,'0')),
           lums, unique: new Set(shirts).size, woundCounts };
});
ok('zombies wear a variety of shirts', looks.unique >= 5, { unique: looks.unique, shirts: looks.shirts });
ok('at least one shirt is near-white', looks.lums.some(l => l > 190), looks.lums);
ok('every zombie has a blood wound', looks.woundCounts.every(n => n >= 2), looks.woundCounts);

// ---------- 5. door facing ----------
const doors = await page.evaluate(async () => {
  const g = window.game;
  g.ui.doorTransition = async () => {};
  g.ui.fadeIn = async () => {};
  await g.loadRoom('main_hall', null, {});
  const results = [];
  for (let hop = 0; hop < 8; hop++) {
    const d = (g.walkZone?.doors || [])[0];
    if (!d) break;
    const from = g.state.roomId;
    await g.useDoor(d);
    await new Promise(r => setTimeout(r, 40));
    const p = g.player;
    const back = (g.walkZone?.doors || []).find(x => x.to?.room === from);
    if (!back) continue;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const dx = back.x - p.x, dz = back.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    results.push(+((fx*dx + fz*dz)/len).toFixed(2));   // -1 = facing away = good
  }
  return results;
});
ok('you always face away from the door you came through',
   doors.length > 0 && doors.every(d => d < -0.85), doors);

// ---------- 6. a LOCKED dialog can actually be dismissed ----------
const locked = await page.evaluate(async () => {
  const g = window.game;
  g.ui.doorTransition = async () => {};
  g.ui.fadeIn = async () => {};
  await g.loadRoom('main_hall', null, {});
  g.scenario.flags.stairs_open = false;
  const door = g.walkZone.doors.find(d => d.id === 'to_stairs_b1');
  const p = g.player;
  p.x = door.x; p.z = door.z; p.applyTransform();
  door.armed = true; g.doorCooldown = 0;

  let frames = 0;
  for (; frames < 120 && !g.ui.modalOpen; frames++) g.updateInteractions(1/60);
  const opened = g.ui.modalOpen;
  const title = document.getElementById('modalTitle')?.textContent;
  document.querySelector('#modalActions button').click();
  const closedAfterClick = !g.ui.modalOpen;

  // the real test: keep standing on the trigger and count reopens
  let reopens = 0, wasOpen = g.ui.modalOpen;
  for (let i = 0; i < 60 * 4; i++) {
    g.updateInteractions(1/60);
    if (g.ui.modalOpen && !wasOpen) reopens++;
    wasOpen = g.ui.modalOpen;
    if (g.ui.modalOpen) g.ui.closeModal(null);
  }
  // and it must still be offered again after walking away and returning
  p.x = door.x + 6; p.z = door.z; p.applyTransform();
  for (let i = 0; i < 60; i++) g.updateInteractions(1/60);
  const rearmed = door.armed;
  p.x = door.x; p.z = door.z; p.applyTransform();
  g.doorCooldown = 0;
  for (let i = 0; i < 120 && !g.ui.modalOpen; i++) g.updateInteractions(1/60);
  const offeredAgain = g.ui.modalOpen;
  g.ui.closeModal(null);
  return { opened, title, closedAfterClick, reopens, rearmed, offeredAgain };
});
ok('a locked door raises the LOCKED dialog', locked.opened && locked.title === 'LOCKED', locked);
ok('CLOSE dismisses it', locked.closedAfterClick, locked);
ok('it does not immediately reopen while you stand there', locked.reopens === 0, locked);
ok('it is offered again after you walk away and back', locked.rearmed && locked.offeredAgain, locked);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

// Round 9: zombie footsteps use the player's footstep+echo, grab-only attacks,
// no freeze after turning, and a real asymmetric limp.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);
await page.evaluate(async () => {
  const m = await import('/src/core/limpGait.js');
  window.__createLimpGait = m.createLimpGait;
  window.__gaitAdvance = m.gaitAdvance;
});
await page.evaluate(() => {
  window.__reset = (g) => {
    if (g.ui.modalOpen) g.ui.closeModal(null);
    g.endingShown = false; g.deathMenuOffered = false; g.deathMenuTimer = 0;
    const p = g.player;
    p.hasTurned = false; p.state = 'idle'; p.turning = false; p.turnDelay = null;
    p.forcedLimp = false; p.badLeg = null; p.wanderTarget = null;
    p.rig.rig.rotation.set(0,0,0); p.rig.rig.position.set(0,0,0); p._deadClamped = false;
    p.alive = true; p.hp = p.maxHp; p.invuln = 0; p.grabbedBy = null;
    p.x = 0; p.z = 6.2; p.applyTransform();
  };
});

// ---------- 1. zombie footsteps use the same footstep+echo as the player ----------
const steps = await page.evaluate(async () => {
  const g = window.game, a = g.audio;
  await a.init();
  const calls = [];
  const names = ['footstep','zombieDrag','zombieFootstep'];
  names.forEach(n => { const o = a[n].bind(a); a[n] = (...args) => { calls.push(n); return o(...args); }; });
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform();
  const z = new (g.EnemyClass)(g, 'zombie', 3, 0, 0, {});
  z.aware = true; z.state = 'chase';
  g.enemies.push(z); g.scene.add(z.model.root);
  for (let i = 0; i < 60 * 12; i++) { z.state='chase'; z.targetYaw = Math.PI; z.moveForward(1.0, 1/60, g.walk); }
  return {
    footsteps: calls.filter(c => c === 'footstep').length,
    drags: calls.filter(c => c === 'zombieDrag').length,
    old: calls.filter(c => c === 'zombieFootstep').length,
  };
});
ok('zombies use the shared footstep sound', steps.footsteps >= 6, steps);
ok('the dragging foot scrapes', steps.drags >= 2, steps);
ok('the old thin footstep is gone', steps.old === 0, steps);

// ---------- 2. zombies attack ONLY by grabbing ----------
const attacks = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = p.maxHp; p.invuln = 0;
  const z = new (g.EnemyClass)(g, 'zombie', 0.8, 6.2, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  // drive many attack resolutions; count direct damage vs grab attempts
  let grabAttempts = 0, directDamage = 0;
  const origGrab = p.beGrabbed.bind(p);
  p.beGrabbed = (e) => { grabAttempts++; return false; };   // always fail the grab
  const hpAfter = [];
  for (let i = 0; i < 400; i++) {
    z.state = 'attack'; z.stateTime = 0; z.attackCooldown = 0;
    z.grabPending = true; z.hasGrabbed = false;
    const hp0 = p.hp;
    z.doAttack(1/60, p, 0.8);
    if (p.hp < hp0) directDamage++;
    hpAfter.push(p.hp);
  }
  p.beGrabbed = origGrab;
  return { grabAttempts, directDamage, hpLost: p.maxHp - p.hp };
});
ok('a zombie only ever grabs', attacks.grabAttempts > 50, attacks);
ok('a failed zombie grab deals no damage', attacks.directDamage === 0 && attacks.hpLost === 0, attacks);

// ---------- 3. the game does not freeze after turning, and retry respawns human ----------
const freeze = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = 1; p.invuln = 0;
  p.damage(80, { silent: true, noStagger: true });
  let err = null;
  for (let i = 0; i < 60 * 22; i++) { try { g.update(1/60); } catch (e) { err = e.message; break; } }
  const turnedState = { turned: p.hasTurned, modal: g.ui.modalOpen, running: g.running };
  // the body must still be moving behind the card
  const before = { x: p.x, z: p.z };
  for (let i = 0; i < 90; i++) { try { g.update(1/60); } catch (e) {} }
  const moved = Math.hypot(p.x - before.x, p.z - before.z);

  // now press RETRY
  g.retryRoom();
  await new Promise(r => setTimeout(r, 120));
  return {
    err, turnedState, movedWhileCardUp: +moved.toFixed(2),
    afterRetry: {
      turned: p.hasTurned, forcedLimp: p.forcedLimp, state: p.state,
      hp: Math.round(p.hp), modal: g.ui.modalOpen, running: g.running,
      // colour check: is it green?
      greens: (() => {
        let n = 0;
        p.mesh.traverse(o => {
          if (o.isMesh && o.material?.color) {
            const c = o.material.color.getHex();
            const r = (c>>16)&255, gg = (c>>8)&255, b = c&255;
            if (gg > r && gg > b) n++;
          }
        });
        return n;
      })(),
    },
  };
});
ok('the game keeps running after turning', !freeze.err && freeze.turnedState.running, freeze);
ok('the body shambles behind the retry card', freeze.movedWhileCardUp > 0.2, freeze);
ok('RETRY respawns a living player', !freeze.afterRetry.turned, freeze.afterRetry);
ok('RETRY does not respawn green', freeze.afterRetry.greens < 3, freeze.afterRetry);
ok('RETRY restores health', freeze.afterRetry.hp === 120, freeze.afterRetry);

// ---------- 4. real limping: asymmetric and non-smooth ----------
const limp = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = p.maxHp * 0.15;                 // badly hurt
  p.badLeg = -1;
  const samples = [];
  /* Round 10 moved the pose onto the shared gait clock in core/limpGait.js —
     the same clock that gates translation. Driving walkPhase by hand no longer
     moves anything, so the test must advance the real gait. */
  p.limpGait = null; p._lastGaitPhase = undefined;
  if (!p.limpGait) p.limpGait = window.__createLimpGait(0.92);
  p.limpGait.badSide = -1;
  for (let i = 0; i < 400; i++) {
    p.state = 'walk';
    window.__gaitAdvance(p.limpGait, 1.72 * 0.55 * (1/60), 1/60);
    p.walkPhase = p.limpGait.phase * Math.PI * 2;
    p.animate(1/60, 0);
    samples.push({
      legL: +p.rig.legL.rotation.x.toFixed(3),
      legR: +p.rig.legR.rotation.x.toFixed(3),
      shinL: +p.rig.legL.userData.shin.rotation.x.toFixed(3),
      shinR: +p.rig.legR.userData.shin.rotation.x.toFixed(3),
      rigY: +p.rig.rig.position.y.toFixed(4),
      rigZ: +p.rig.rig.rotation.z.toFixed(3),
    });
  }
  const range = (k) => Math.max(...samples.map(s => s[k])) - Math.min(...samples.map(s => s[k]));
  // asymmetry: the good leg must travel much further than the bad one
  const ampL = range('legL'), ampR = range('legR');
  const kneeL = range('shinL'), kneeR = range('shinR');
  // the bad leg must never straighten (its knee stays bent)
  const minShinL = Math.min(...samples.map(s => s.shinL));
  // the body must drop and rise — a real hitch, not a smooth glide
  const bodyDrop = range('rigY');
  // and the hip must list
  const list = range('rigZ');
  // smoothness: a limp lurches, so the second difference should be large
  let accel = 0;
  for (let i = 2; i < samples.length; i++) {
    accel += Math.abs(samples[i].rigY - 2*samples[i-1].rigY + samples[i-2].rigY);
  }
  return {
    ampL: +ampL.toFixed(3), ampR: +ampR.toFixed(3),
    kneeL: +kneeL.toFixed(3), kneeR: +kneeR.toFixed(3),
    minShinL: +minShinL.toFixed(3),
    bodyDrop: +bodyDrop.toFixed(4), list: +list.toFixed(3),
    accel: +accel.toFixed(4),
    ratio: +(Math.max(ampL, ampR) / Math.min(ampL, ampR)).toFixed(2),
  };
});
ok('the two legs move very differently', limp.ratio > 2.0, limp);
ok('the bad leg never straightens', limp.minShinL > 0.3, limp);
ok('the body drops and lurches', limp.bodyDrop > 0.04, limp);
ok('the body lists toward the good leg', limp.list > 0.1, limp);
ok('the gait is jerky, not smooth', limp.accel > 0.02, limp);

// a turned player limps too
const zombieLimp = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.x = 0; p.z = 6.2; p.applyTransform();
  p.state = 'dead'; p.hasTurned = false; p.turning = true; p.turnTimer = 99; p.hp = 1;
  p.updateTurning(0.016);
  const limping = p.limping;
  const samples = [];
  for (let i = 0; i < 300; i++) {
    p.updateWander(1/60);
    samples.push({ legL: p.rig.legL.rotation.x, legR: p.rig.legR.rotation.x,
                   rigY: p.rig.rig.position.y });
  }
  const range = (k) => Math.max(...samples.map(s => s[k])) - Math.min(...samples.map(s => s[k]));
  return { limping, forced: p.forcedLimp, ampL: +range('legL').toFixed(3),
           ampR: +range('legR').toFixed(3), rigY: +range('rigY').toFixed(3),
           ratio: +(Math.max(range('legL'), range('legR')) / Math.max(0.001, Math.min(range('legL'), range('legR')))).toFixed(2) };
});
ok('a turned player is limping', zombieLimp.limping && zombieLimp.forced, zombieLimp);
ok('the turned player has an asymmetric gait', zombieLimp.ratio > 2.0, zombieLimp);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

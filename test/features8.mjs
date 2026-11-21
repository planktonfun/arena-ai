// Round 8: the retry card survives the turn, and the horde eats the body on
// the ground instead of standing up over it.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=main_hall', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(1800);

await page.evaluate(() => {
  window.__reset = (g) => {
    if (g.ui.modalOpen) g.ui.closeModal(null);
    g.endingShown = false; g.deathMenuOffered = false; g.deathMenuTimer = 0;
    const p = g.player;
    p.hasTurned = false; p.state = 'idle'; p.turning = false; p.turnDelay = null;
    p.rig.rig.rotation.set(0,0,0); p.rig.rig.position.set(0,0,0); p._deadClamped = false;
    p.alive = true; p.hp = p.maxHp; p.invuln = 0; p.grabbedBy = null; p.wanderTarget = null;
    p.x = 0; p.z = 6.2; p.applyTransform();
  };
});

// ---------- 1. the retry card is still there after the turn ----------
const card = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.hp = 1; p.invuln = 0;
  p.damage(80, { silent: true, noStagger: true });
  // let it die, the card appear, and the body turn
  const log = [];
  for (let i = 0; i < 60 * 20; i++) {
    g.update(1/60);
    if (i % 60 === 0) log.push({ t: i/60, modal: g.ui.modalOpen, turned: p.hasTurned, state: p.state });
  }
  const buttons = [...g.ui.el.modalActions.querySelectorAll('button')].map(b => b.textContent);
  const visible = !g.ui.el.modal.classList.contains('hidden');
  return { hasTurned: p.hasTurned, state: p.state, modal: g.ui.modalOpen,
           visible, buttons, log: log.slice(-6) };
});
ok('the body turns into a zombie', card.hasTurned, card);
ok('the retry card is still displayed after turning', card.modal && card.visible, card);
ok('RETRY is still offered', card.buttons.some(b => /RETRY/i.test(b)), card);

// ---------- 2. zombies eat the body on the floor ----------
const eat = await page.evaluate(async () => {
  const g = window.game;
  window.__reset(g);
  await g.loadRoom('main_hall', null, {});
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const p = g.player;
  p.x = 0; p.z = 6.2; p.applyTransform();
  // three zombies a few metres away
  const zs = [];
  for (let i = 0; i < 3; i++) {
    const z = new (g.EnemyClass)(g, 'zombie', -2.5 + i * 2.5, 10.5, 0, {});
    z.aware = true; z.state = 'chase';
    g.enemies.push(z); g.scene.add(z.model.root);
    z.model.root.position.set(z.x, 0, z.z);
    zs.push(z);
  }
  p.hp = 1; p.invuln = 0;
  p.damage(80, { silent: true, noStagger: true });
  const playerRotXBefore = p.rig.rig.rotation.x;

  // run for a while: they should converge and start feeding
  let feeding = 0, minDist = 99, standingFeeders = 0;
  const feedSamples = [];
  let playerRotXWhileEaten = null;
  // keep the body from turning during the measurement window: we are testing
  // the FEEDING pose, not the turn timing
  p.turnDelay = 999;
  for (let i = 0; i < 60 * 10; i++) {
    p.turnDelay = 999;               // hold off the turn while we measure
    g.update(1/60);
    const eaters = zs.filter(z => z.feedingPlayer);
    if (eaters.length) {
      feeding = Math.max(feeding, eaters.length);
      playerRotXWhileEaten = p.rig.rig.rotation.x;
      for (const z of eaters) {
        const d = Math.hypot(z.x - p.x, z.z - p.z);
        minDist = Math.min(minDist, d);
        // "kneeling": the body is pitched forward and lowered, not upright
        feedSamples.push({ rigX: +z.model.rig.rotation.x.toFixed(2),
                           rigY: +z.model.rig.position.y.toFixed(2),
                           dist: +d.toFixed(2) });
        if (z.model.rig.rotation.x < 0.3 || z.model.rig.position.y > -0.1) standingFeeders++;
      }
    }
  }
  // the player's body must stay prone the whole time
  const playerRotXAfter = p.rig.rig.rotation.x;
  const anyModelUpright = zs.some(z => z.alive && Math.abs(z.model.rig.rotation.x) < 0.3
    && Math.hypot(z.x - p.x, z.z - p.z) < 1.2 && z.state !== 'feed');
  return {
    feeding, minDist: +minDist.toFixed(2), standingFeeders,
    samples: feedSamples.slice(0, 4),
    playerRotXBefore: +playerRotXBefore.toFixed(2),
    playerRotXAfter: +playerRotXAfter.toFixed(2),
    playerRotXWhileEaten: playerRotXWhileEaten === null ? null : +playerRotXWhileEaten.toFixed(2),
    anyModelUpright,
    states: zs.map(z => z.state),
  };
});
ok('zombies converge on the body', eat.feeding >= 1, eat);
ok('they get right up to the corpse', eat.minDist < 1.3, eat);
ok('they are kneeling, not standing', eat.standingFeeders === 0, eat);
ok('the player body stays prone while being eaten',
   eat.playerRotXWhileEaten !== null && eat.playerRotXWhileEaten < -1.3, eat);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

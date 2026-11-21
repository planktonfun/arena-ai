// Regression for: dead flatline pulse, carpet z-fighting, shove/knockdown.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
let fails = 0;
const ok = (n, c, d) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, d !== undefined ? JSON.stringify(d) : ''); };

await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=west_corridor', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(2000);

// ---------- 1. death => flat line, then beating again after turning ----------
const death = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform();
  g.player.hp = 1; g.player.invuln = 0;
  g.player.damage(50, { silent: true, noStagger: true });
  for (let i = 0; i < 90; i++) g.update(1/60);      // let the death beat finish
  g.ui.refresh();
  const flat = {
    bpm: g.ui.el.pulseBpm.textContent,
    condition: g.ui.el.condition.textContent,
    state: g.player.state,
    path: g.ui.el.pulseTrace.getAttribute('d'),
  };
  // is the trace a horizontal line?
  const ys = (flat.path.match(/,([\d.]+)/g) || []).map(v => parseFloat(v.slice(1)));
  const isFlat = Math.max(...ys) - Math.min(...ys) < 0.01;
  // now force the turn
  g.player.beginTurning();
  for (let i = 0; i < 200; i++) { g.player.animate(1/60); g.ui.refresh(); }
  const after = { state: g.player.state, hp: g.player.hp, turning: g.player.turning };
  // and the pulse should be alive again after a refresh in the live branch
  g.ui.refresh();
  const revivedBpm = g.ui.el.pulseBpm.textContent;
  return { flat: { ...flat, isFlat, samples: ys.length }, after, revivedBpm };
});
ok('death draws a flat line', death.flat.isFlat && death.flat.bpm === '0', death.flat);
ok('death shows DEAD not a heartbeat', death.flat.condition === 'DEAD', death.flat);
ok('player turns into a zombie', death.after.turning === false && death.after.state !== 'dead', death.after);
// round 5: the risen body's pulse runs BACKWARDS — a negative rate is the
// signal that this thing is not alive any more.
ok('pulse runs negative after turning', Number(death.revivedBpm) < 0, { bpm: death.revivedBpm });

// ---------- 2. carpet vs floor separation ----------
const layers = await page.evaluate(async () => {
  const g = window.game;
  await g.loadRoom('main_hall', null, {});
  return { ys: [] };
});
const rug = await page.evaluate(() => {
  const g = window.game;
  const flat = [];
  g.zoneGroup.traverse(o => {
    if (o.isMesh && o.geometry?.type === 'PlaneGeometry' && Math.abs(o.position.y) < 0.3) {
      flat.push({ y: +o.position.y.toFixed(3), po: o.material.polygonOffsetUnits ?? null });
    }
  });
  const ys = [...new Set(flat.map(f => f.y))].sort((a, b) => a - b);
  // the prop floor is 0.02; everything else must clear BOTH it and each other
  const above = ys.filter(y => y > 0.021);
  const floorGap = +(Math.min(...above) - 0.02).toFixed(3);
  let minGap = Infinity;
  for (let i = 1; i < above.length; i++) minGap = Math.min(minGap, above[i] - above[i - 1]);
  return { levels: ys, above, floorGap, minGap: +minGap.toFixed(3) };
});
ok('carpet is clear of the floor plane', rug.floorGap >= 0.03, rug);
ok('rugs and decals do not share a level', rug.minGap >= 0.03, rug);

// ---------- 3. shove: displaced sideways, sometimes floored ----------
const shove = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  g.player.x = 0; g.player.z = 0; g.player.applyTransform(); g.player.invuln = 0;
  const results = [];
  for (let trial = 0; trial < 14; trial++) {
    g.enemies.slice().forEach(e => g.removeEnemy(e));
    const z = new (g.EnemyClass)(g, 'zombie', 0.85, 0, 0, {});
    g.enemies.push(z); g.scene.add(z.model.root);
    z.model.root.position.set(z.x, 0, z.z);
    g.player.hp = g.player.maxHp; g.player.grabbedBy = null; g.player.state = 'idle';
    g.player.beGrabbed(z);
    const x0 = z.x, z0 = z.z;
    g.player.grabMash = 99;                    // force an escape this frame
    g.player.updateGrab(1/60, { take: () => false });
    const moved = Math.hypot(z.x - x0, z.z - z0);
    const downed = !!z.downed;
    results.push({ moved: +moved.toFixed(2), downed });
  }
  const anyMoved = results.filter(r => r.moved > 0.2).length;
  const anyDown = results.filter(r => r.downed).length;
  return { trials: results.length, anyMoved, anyDown, avgMoved: +(results.reduce((s,r)=>s+r.moved,0)/results.length).toFixed(2) };
});
ok('shove displaces the zombie', shove.anyMoved >= shove.trials * 0.9, shove);
ok('shove sometimes floors it', shove.anyDown > 0 && shove.anyDown < shove.trials, shove);

// a floored zombie must get back up, not stay prone
const recover = await page.evaluate(async () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new (g.EnemyClass)(g, 'zombie', 3, 0, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.model.root.position.set(z.x, 0, z.z);
  z.enterDowned(1.2, { alive: true });
  const hp0 = z.hp;
  const downState = z.state;
  // step through the whole rise
  for (let i = 0; i < 60; i++) { z.updateDowned(1/60); z.model.root.position.set(z.x, 0, z.z); }
  for (let i = 0; i < 120; i++) { z.stateTime = (z.stateTime || 0) + 1/60; z.updateRising(1/60, g.walk); }
  return { downState, after: z.state, alive: z.alive, hpKept: z.hp === hp0, hp: z.hp };
});
ok('knocked-down zombie stands back up', recover.alive && recover.after === 'chase', recover);
ok('knocked-down zombie keeps its wounds', recover.hpKept, recover);

ok('no page errors', errs.length === 0, errs);
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

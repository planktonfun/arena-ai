import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a', { waitUntil: 'load' });
await page.waitForTimeout(2600);

const t = async (name, fn) => {
  try { const v = await Promise.race([page.evaluate(fn), new Promise((_, j) => setTimeout(() => j(new Error('TIMEOUT')), 9000))]);
    console.log(name.padEnd(34), JSON.stringify(v)); }
  catch (e) { console.log(name.padEnd(34), 'THREW: ' + e.message); }
};

await t('claire model is feminine', () => {
  const g = window.game, r = g.player.rig;
  return { character: r.character, hasPonytail: !!r.ponytail, torsoW: +r.chest.geometry.parameters.width.toFixed(2),
    scale: r.scale };
});

await t('zombie speeds (slow / lunge)', () => {
  const g = window.game;
  const z = new g.EnemyClass(g, 'zombie', g.player.x + 5, g.player.z, 0, {});
  return { chase: +z.chaseSpeed.toFixed(2), lunge: z.lungeSpeed, ratio: +(z.lungeSpeed / z.chaseSpeed).toFixed(2) };
});

await t('zombie feeds on civilian', () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new g.EnemyClass(g, 'zombie', g.player.x + 6, g.player.z + 1, 0, { feast: true });
  g.enemies.push(z); g.scene.add(z.model.root);
  z.startFeeding(1);
  const st = z.state, hasBody = !!z.feedingOn?.model.root.parent;
  z.stopFeeding();
  return { state: st, corpseInScene: hasBody };
});

await t('zombie goes down and stays', () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const z = new g.EnemyClass(g, 'zombie', g.player.x + 3, g.player.z, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  z.damage(999, { source: 'player', type: 'bullet' });
  const rec = g.bodies[g.bodies.length - 1];
  return { dead: !z.alive, leaveCorpse: z.leaveCorpse, tracked: !!rec, kind: rec?.kind,
    willRise: z.willRise, state: z.state };
});

await t('downed zombie rises again', () => {
  const g = window.game;
  const z = g.enemies.find(e => e.type === 'zombie' && e.leaveCorpse);
  z.enterDowned(0.05);
  for (let i = 0; i < 20; i++) z.update(0.05, g.player, g.walk);
  const rising = z.state;
  for (let i = 0; i < 40; i++) z.update(0.05, g.player, g.walk);
  return { afterRise: rising, state: z.state, alive: z.alive, hp: +z.hp.toFixed(0), hasRisen: z.hasRisen };
});

await t('grab: player can be seized', () => {
  const g = window.game;
  const z = new g.EnemyClass(g, 'zombie', g.player.x + 1.2, g.player.z + 0.4, 0, {});
  g.enemies.push(z); g.scene.add(z.model.root);
  const got = g.player.beGrabbed(z);
  return { got, grabbedBy: !!g.player.grabbedBy, state: g.player.state, promptShown: !document.getElementById('grabPrompt').classList.contains('hidden') };
});

await t('grab: bites damage over time', () => {
  const g = window.game;
  const hp0 = g.player.hp;
  for (let i = 0; i < 80; i++) g.player.updateGrab(1 / 60, g.input);
  return { hp0, hp1: +g.player.hp.toFixed(1), bitten: g.player.hp < hp0 };
});

await t('grab: mash to escape', () => {
  const g = window.game;
  g.player.grabMash = 99;
  g.player.updateGrab(1 / 60, g.input);
  return { grabbed: !!g.player.grabbedBy, state: g.player.state, invuln: +g.player.invuln.toFixed(2) };
});

await t('limp at low health', () => {
  const g = window.game;
  const full = g.player.limping;
  g.player.hp = g.player.maxHp * 0.2;
  const low = g.player.limping;
  return { full, low, cond: g.player.condition };
});

await t('pulse meter tracks condition', () => {
  const g = window.game;
  g.ui.refresh();
  const danger = { bpm: document.getElementById('pulseBpm').textContent,
    stroke: document.getElementById('pulseTrace').getAttribute('stroke'),
    len: document.getElementById('pulseTrace').getAttribute('d').length };
  g.player.hp = g.player.maxHp;
  g.ui.refresh();
  const fine = { bpm: document.getElementById('pulseBpm').textContent,
    stroke: document.getElementById('pulseTrace').getAttribute('stroke') };
  return { danger, fine };
});

await t('audio has the new voices', () => {
  const a = window.game.audio;
  return ['ouch','struggle','bite','zombieDeath','zombieLunge','riseMoan','feeding','dogYelp','setStillness']
    .map(k => k + ':' + typeof a[k]).join(' ');
});

await t('door transition shows black stage', async () => {
  const g = window.game;
  g.warpTo('west_corridor');
  await new Promise(r => setTimeout(r, 400));
  const d = g.walkZone.doors.find(dd => !dd.lock);
  const p = g.ui.doorTransition({ label: 'DARK ROOM', ms: 600 });
  await new Promise(r => setTimeout(r, 250));
  const mid = { visible: !document.getElementById('doorScene').classList.contains('hidden'),
    label: document.querySelector('.door-label').textContent };
  await p;
  g.ui.hideDoor();
  return { mid, hiddenAfter: document.getElementById('doorScene').classList.contains('hidden') };
});

console.log('ERRORS:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();

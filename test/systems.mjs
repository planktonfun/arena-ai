import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errors = [];
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
await page.goto('http://localhost:5174/?auto=1&char=leon&scen=a', { waitUntil: 'load' });
await page.waitForTimeout(2600);

const results = [];
const t = async (name, fn) => {
  try {
    const v = await Promise.race([
      page.evaluate(fn),
      new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT 12s')), 12000)),
    ]);
    results.push([name, v]);
    console.log(name.padEnd(38), JSON.stringify(v));
  } catch (e) {
    results.push([name, 'THREW: ' + e.message]);
    console.log(name.padEnd(38), 'THREW: ' + e.message);
  }
};

await t('start kit', () => {
  const g = window.game, c = g.inventory.items.map(i => i.kind + 'x' + i.qty);
  return { char: g.scenario.character, scen: g.scenario.scenario, items: c, equipped: g.player.weapon.id };
});

await t('aim + lock', () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const yaw = g.player.yaw;
  const e = new g.EnemyClass(g, 'zombie', g.player.x + Math.sin(yaw) * 2.2, g.player.z + Math.cos(yaw) * 2.2, 0, {});
  g.enemies.push(e); g.scene.add(e.model.root);
  g.player.aiming = true;
  g.player.updateAimTarget();
  return { aiming: g.player.aiming, hasTarget: !!g.player.aimTarget, targetHp: g.player.aimTarget?.hp, range: g.player.weapon.range };
});

await t('fire damages target', () => {
  const g = window.game, e = g.player.aimTarget;
  const before = e.hp, clip = g.player.clip;
  g.player.tryFire();
  return { before, after: +e.hp.toFixed(1), clipBefore: clip, clipAfter: g.player.clip, shots: g.stats.shotsFired };
});

await t('reload', () => {
  const g = window.game;
  g.player.clip = 0;
  g.player.startReload();
  const rs = g.player.reloadState;
  g.player.reloadTimer = 0; g.player._finishReload();
  return { reloadStateAtStart: rs, clipAfter: g.player.clip, reserve: g.inventory.count('handgun_ammo') };
});

await t('licker is blind + hears loud noise', () => {
  const g = window.game;
  g.enemies.slice().forEach(e => g.removeEnemy(e));
  const l = new g.EnemyClass(g, 'licker', g.player.x + 4, g.player.z, 0, {});
  g.enemies.push(l); g.scene.add(l.model.root);
  const before = { blind: l.blind, aware: l.aware, alert: l.alertness };
  for (let i = 0; i < 30; i++) { g.emitNoise(g.player.x, g.player.z, 1, 20); l.update(0.05, g.player, g.walk); }
  const loud = { aware: l.aware, alert: +l.alertness.toFixed(2), state: l.state };
  return { before, loud };
});

await t('silence makes licker lose you', () => {
  const g = window.game, l = g.enemies.find(e => e.type === 'licker');
  g.noiseEvents = [];
  for (let i = 0; i < 60; i++) l.update(0.05, g.player, g.walk);
  return { aware: l.aware, alert: +l.alertness.toFixed(2), state: l.state };
});

await t('noise levels: run > walk > stand', () => {
  const g = window.game;
  g.noiseEvents = [];
  const stand = g.noiseLevelAt(g.player.x, g.player.z);
  g.emitNoise(g.player.x, g.player.z, 0.34, 7);
  const walk = g.noiseLevelAt(g.player.x, g.player.z);
  g.emitNoise(g.player.x, g.player.z, 1.0, 15);
  const run = g.noiseLevelAt(g.player.x, g.player.z);
  return { stand, walk: +walk.toFixed(2), run: +run.toFixed(2), monotonic: walk > stand && run > walk };
});

await t('combine herbs', () => {
  const g = window.game;
  g.inventory.add('green_herb', 1); g.inventory.add('red_herb', 1);
  const a = g.inventory.find('green_herb'), b = g.inventory.find('red_herb');
  const r = g.inventory.combine(a.uid, b.uid);
  return { ok: !!(r && r.ok !== false), hasMix: g.inventory.has('herb_gr'), items: g.inventory.items.map(i => i.kind) };
});

await t('heal via mixed herb', () => {
  const g = window.game;
  g.player.hp = 40;
  const mix = g.inventory.find('herb_gr');
  const res = g.useItem(mix.uid);
  return { res, hp: g.player.hp };
});

await t('locked door refuses without key', async () => {
  const g = window.game;
  g.warpTo('west_corridor'); await new Promise(r => setTimeout(r, 300));
  const d = g.walkZone.doors.find(dd => dd.lock?.key === 'club_key');
  return { found: !!d, locked: !!d?.lock, hasKey: g.inventory.has('club_key') };
});

await t('door walks through with key', async () => {
  const g = window.game;
  g.giveItem('club_key', 1);
  const d = g.walkZone.doors.find(dd => dd.lock?.key === 'club_key');
  await g.useDoor(d);
  await new Promise(r => setTimeout(r, 400));
  return { room: g.state.roomId, spawningDone: g.running };
});

await t('medallion pedestal flow', async () => {
  const g = window.game;
  g.warpTo('main_hall'); await new Promise(r => setTimeout(r, 400));
  g.giveItem('lion_medallion', 1);
  const ped = g.walkZone.pedestals.find(p => p.medallion === 'lion');
  g.usePedestal(ped);            // may open a modal (3rd medallion)
  await new Promise(r => setTimeout(r, 150));
  return { placed: [...g.medallionsPlaced], hasItem: g.inventory.has('lion_medallion'), stairs: g.scenario.flags.stairs_open };
});

await t('three medallions opens stairs', async () => {
  const g = window.game;
  for (const m of ['unicorn', 'maiden']) { g.giveItem(m + '_medallion', 1); }
  for (const m of ['unicorn', 'maiden']) {
    const ped = g.walkZone.pedestals.find(p => p.medallion === m);
    g.usePedestal(ped);
    await new Promise(r => setTimeout(r, 120));
  }
  if (g.ui.modalOpen) g.ui.closeModal('ok');
  return { placed: g.medallionsPlaced.size, stairs_open: g.scenario.flags.stairs_open };
});

await t('typewriter save + slot data', () => {
  const g = window.game;
  const ok = g.doSave('slot1');
  const raw = localStorage.getItem('rpd_darkfall_saves_v1');
  const parsed = JSON.parse(raw || '{}');
  return { ok, slots: Object.keys(parsed), label: parsed.slot1?.label, ribbons: g.infiniteRibbons };
});

await t('ink ribbon consumption when limited', () => {
  const g = window.game;
  g.infiniteRibbons = false;
  g.inventory.items.filter(i => i.kind === 'ink_ribbon').forEach(i => { i.qty = 0; });
  g.inventory.items = g.inventory.items.filter(i => i.qty > 0);
  g.inventory.add('ink_ribbon', 3);
  const before = g.inventory.count('ink_ribbon');
  g.doSave('slot2');
  const after = g.inventory.count('ink_ribbon');
  g.infiniteRibbons = true;
  return { before, after, spent: before - after };
});

await t('load save restores state', async () => {
  const g = window.game;
  await g.loadSave('slot1');
  await new Promise(r => setTimeout(r, 400));
  return { room: g.state.roomId, hp: g.player.hp, weapon: g.player.weapon.id, slots: g.inventory.items.length };
});

await t('vault switch + reward', async () => {
  const g = window.game;
  g.warpTo('operations'); await new Promise(r => setTimeout(r, 400));
  const sw = g.walkZone.interactables.find(i => i.type === 'switch');
  await g.useSwitch(sw);
  await new Promise(r => setTimeout(r, 900));
  return { flag: g.scenario.flags.vault_open, pickups: g.pickups.map(p => p.kind) };
});

await t('ending requires vaccine flag', () => {
  const g = window.game;
  const before = g.endingShown;
  g.checkEndings();
  return { before, afterEnding: g.endingShown, vaccine: g.scenario.flags.vaccine_taken };
});

await t('finish run writes zap carryover', async () => {
  const g = window.game;
  g.warpTo('lab'); await new Promise(r => setTimeout(r, 350));
  g.scenario.setFlag('vaccine_taken', true);
  g.itemBox.add('shotgun_shells', 12);
  g.itemBox.add('green_herb', 2);
  g.finishRun('true_escape');
  await new Promise(r => setTimeout(r, 900));
  const zap = JSON.parse(localStorage.getItem('rpd_darkfall_zap_v1') || 'null');
  const meta = JSON.parse(localStorage.getItem('rpd_darkfall_meta_v1') || '{}');
  return {
    zapFrom: zap?.from, stash: zap?.stash?.length, medallions: zap?.medallions?.length,
    flagsInZap: Object.keys(zap?.state?.flags || {}).filter(k => zap.state.flags[k]),
    clears: Object.keys(meta.clears || {}), endings: meta.endings,
  };
});

await t('scenario B inherits world state', async () => {
  const g = window.game;
  g.ui.closeModal('zap');
  g.offerZapRun();
  await new Promise(r => setTimeout(r, 1600));
  return {
    char: g.scenario.character, scen: g.scenario.scenario, run: g.scenario.runNumber,
    carriedFrom: g.scenario.carriedFrom,
    stairs: g.scenario.flags.stairs_open, vault: g.scenario.flags.vault_open,
    medallions: g.medallionsPlaced.size,
    stashInInv: g.inventory.items.map(i => i.kind).filter(k => ['shotgun_shells','green_herb'].includes(k)),
    startWeapon: g.player.weapon.id,
    extraEnemies: g.enemies.length,
    loadedFlight: g.state.roomId,
  };
});

await t('scenario B key substitution', () => {
  const g = window.game;
  return { whichKey: g.scenario.whichKey(), char: g.scenario.character, exclusive: g.scenario.exclusiveItemFor() };
});

await t('earlier boss stays dead across routes', () => {
  const g = window.game;
  g.scenario.recordBossKill('tyrant');
  return { alive: g.scenario.bossAlive('tyrant'), killed: [...g.scenario.bossesKilled] };
});

await t('barrel explosion damages enemies', () => {
  const g = window.game;
  g.warpTo('parking'); // has barrels
  const b = g.walkZone.barrels?.[0];
  if (!b) return 'no barrels';
  const e = new g.EnemyClass(g, 'zombie', b.x + 2, b.z, 0, {});
  g.enemies.push(e); g.scene.add(e.model.root);
  const before = e.hp;
  g.explodeBarrel(b);
  return { before, after: +e.hp.toFixed(1), burned: +e.burn.toFixed(1), hazards: g.hazardPatches.length };
});

await t('projectile spawns and detonates', () => {
  const g = window.game;
  const p = g.spawnProjectile({ x: g.player.x, z: g.player.z, yaw: 0, speed: 20, range: 8, damage: 30, type: 'spark', splash: 2 });
  for (let i = 0; i < 40; i++) p.update(0.05);
  return { alive: p.alive, projectiles: g.projectiles.length };
});

await t('debug panel builds', () => {
  const g = window.game;
  g.debug.show();
  const n = document.getElementById('dbgBody').children.length;
  g.debug.hide();
  return { sections: n, visibleAfterHide: g.debug.visible };
});

await t('death + retry room', async () => {
  const g = window.game;
  g.player.hp = 1;
  g.player.invuln = 0;
  g.player.damage(999);
  g.update(0.016);          // one real frame so onPlayerDeath fires
  await new Promise(r => setTimeout(r, 1400));
  const modalOpen = g.ui.modalOpen;
  g.ui.closeModal('retry');
  await new Promise(r => setTimeout(r, 900));
  g.endingShown = false;
  return { deathModal: modalOpen, hpAfterRetry: g.player.hp, running: g.running };
});

for (const [n, v] of results) console.log(n.padEnd(38), JSON.stringify(v));
console.log('\nERRORS:', errors.length ? errors.slice(0, 12) : 'none');
await browser.close();

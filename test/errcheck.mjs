import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const errors = errs;
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
await page.goto('http://localhost:5174/?auto=1&char=claire&scen=b', { waitUntil: 'load' });
await page.waitForTimeout(2500);
// spawn one of everything, including bosses
await page.evaluate(() => {
  const g = window.game;
  for (const t of ['zombie','dog','licker']) {
    const e = new g.EnemyClass(g, t, g.player.x + 1 + Math.random()*3, g.player.z + 1, 0, {});
    g.enemies.push(e); g.scene.add(e.model.root);
  }
  for (const k of ['tyrant','g_strain']) {
    const e = new g.EnemyClass(g, 'boss', g.player.x - 3, g.player.z - 3, 0, { kind: k });
    g.enemies.push(e); g.scene.add(e.model.root);
  }
  g.spawnProjectile({ x: g.player.x, z: g.player.z, yaw: 0, speed: 12, range: 6, damage: 20, type: 'flame', splash: 2 });
});
await page.waitForTimeout(2500);
for (const r of ['library','jail','lab','parking','stars_office','dark_room']) {
  await page.evaluate(id => window.game.warpTo(id), r);
  await page.waitForTimeout(700);
}
await page.screenshot({ path: 'docs/shot-claire-b.png' });
console.log('ERRORS:', errors.length ? errors : 'none');
await browser.close();

import { chromium } from 'playwright';

const errors = [], logs = [];
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
page.on('console', m => { logs.push(m.type()+': '+m.text()); if (m.type()==='error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('PAGEERROR: '+e.message));

await page.goto('http://localhost:5174/', { waitUntil: 'load' });
await page.waitForTimeout(2500);

const boot = await page.evaluate(() => ({
  hasGame: !!window.game,
  bootGone: !document.getElementById('boot'),
  titleVisible: !document.getElementById('title')?.classList.contains('hidden'),
}));
console.log('BOOT', boot);

// start a run directly (audio init is gesture-gated in headless)
await page.evaluate(async () => {
  const g = window.game;
  await g.ui.beginRun(g, 'leon', 'a', 'standard');
});
await page.waitForTimeout(2200);

const s1 = await page.evaluate(() => {
  const g = window.game;
  return {
    running: g.running, room: g.state.roomId, cam: g.camera.current,
    player: { x: +g.player.x.toFixed(2), z: +g.player.z.toFixed(2), hp: g.player.hp },
    enemies: g.enemies.length, pickups: g.pickups.length,
    slots: g.inventory.items.length, weapon: g.player.weapon?.id,
    calls: g.renderer.info?.render?.calls ?? g.renderer.renderer?.info?.render?.calls,
    doors: g.walkZone?.doors.map(d => `${d.to.room}:${d.lock?.key||d.lock?.flag||'open'}`),
    pedestals: g.walkZone?.pedestals?.map(p => p.medallion),
  };
});
console.log('HALL', s1);

// walk every room via warp and report build errors
const rooms = await page.evaluate(() => Object.keys(window.game.rooms));
for (const r of rooms) {
  await page.evaluate((id) => window.game.warpTo(id), r);
  await page.waitForTimeout(420);
  const info = await page.evaluate(() => ({
    room: window.game.state.roomId,
    cam: window.game.camera.current,
    enemies: window.game.enemies.length,
    pickups: window.game.pickups.length,
    calls: window.game.renderer.info?.render?.calls ?? window.game.renderer.renderer?.info?.render?.calls,
  }));
  console.log('ROOM', JSON.stringify(info));
}
console.log('ERRORS', errors.length ? errors : 'none');
await browser.close();

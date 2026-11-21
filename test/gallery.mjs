import { chromium } from 'playwright';
const rooms = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://localhost:5174/?auto=1', { waitUntil: 'load' });
await page.waitForTimeout(2400);
for (const r of rooms) {
  await page.evaluate(async (id) => { await window.game.loadRoom(id, null, {}); }, r);
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `docs/shot-${r}.png` });
  const info = await page.evaluate(() => ({ cam: window.game.camera.current, fps: +window.game.fps.toFixed(0) }));
  console.log(r, JSON.stringify(info));
}
console.log('ERRORS', errs.length ? errs.slice(0,4) : 'none');
await browser.close();

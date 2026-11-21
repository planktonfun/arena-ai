// In-game check: after the look-correction settles, is the player on screen
// in every room, from every camera region?
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://localhost:5174/?auto=1', { waitUntil: 'load' });
await page.waitForTimeout(2300);

const rooms = await page.evaluate(() => Object.keys(window.game.rooms));
let bad = 0, total = 0;
for (const r of rooms) {
  const cams = await page.evaluate(async (id) => {
    const g = window.game;
    await g.loadRoom(id, null, {});
    return g.rooms[id].cameras.map(c => ({ id: c.id, region: c.region }));
  }, r);
  for (const c of cams) {
    const res = await page.evaluate(async ({ room, cam }) => {
      const g = window.game;
      const r = g.rooms[room].cameras.find(x => x.id === cam);
      // park the player at a few points inside the region, including corners
      const pts = [
        [(r.region.x1 + 0.9), (r.region.z1 + 0.9)],
        [(r.region.x2 - 0.9), (r.region.z2 - 0.9)],
        [(r.region.x1 + r.region.x2) / 2, (r.region.z1 + r.region.z2) / 2],
      ];
      const out = [];
      for (const [x, z] of pts) {
        g.player.x = x; g.player.z = z; g.player.applyTransform();
        g.camera.cut(cam);
        // let the look-correction settle
        for (let i = 0; i < 60; i++) g.camera.update(g.player.position, 1 / 60);
        const cam3 = g.camera.camera;
        const v = g.player.mesh.position.clone(); v.y = 0.95;
        v.project(cam3);
        out.push({ x: +x.toFixed(1), z: +z.toFixed(1), ndc: [+v.x.toFixed(2), +v.y.toFixed(2)],
          on: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 });
      }
      return out;
    }, { room: r, cam: c.id });
    total += res.length;
    const offs = res.filter(p => !p.on);
    if (offs.length) { bad += offs.length; console.log(`${r}/${c.id}`, JSON.stringify(offs)); }
  }
}
console.log(bad ? `${bad}/${total} samples off-screen` : `all ${total} samples on screen`);
console.log('ERRORS', errs.length ? errs.slice(0, 4) : 'none');
await browser.close();

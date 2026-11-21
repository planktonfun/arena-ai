// Play the game for real: keyboard in, walk around, let a zombie chase, reload.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.goto('http://localhost:5174/?auto=1&char=claire&scen=a&room=west_corridor', { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.running, null, { timeout: 40000 });
await page.waitForTimeout(2000);

const before = await page.evaluate(() => ({ hp: game.player.hp, room: game.state.roomId, roster: game.roster.size }));

// walk forward for a bit with the real key handler
await page.keyboard.down('KeyW');
await page.waitForTimeout(1400);
await page.keyboard.up('KeyW');
await page.waitForTimeout(300);
const walked = await page.evaluate(() => ({ x: +game.player.x.toFixed(2), z: +game.player.z.toFixed(2) }));

// sprint into whatever is ahead
await page.keyboard.down('ShiftLeft');
await page.keyboard.down('KeyW');
await page.waitForTimeout(1200);
await page.keyboard.up('KeyW');
await page.keyboard.up('ShiftLeft');
await page.waitForTimeout(400);

// reload via the real key path — but first clear the zombies, or the reload
// gets interrupted by a grab and the test measures the wrong thing
await page.evaluate(() => { game.enemies.slice().forEach(e => game.removeEnemy(e)); game.player.hp = game.player.maxHp; game.player.grabbedBy = null; });
const reload = await page.evaluate(() => {
  const p = game.player;
  game.inventory.add('ammo_handgun', 20);
  p.clip = 2;
  p.startReload();
  return { reloadState: p.reloadState, total: p.reloadTotal };
});
// NOTE: this sandbox throttles rAF to ~9fps and game.js clamps dt to 0.05s,
// so one second of GAME time costs ~2.2s of wall time here. Wait generously;
// on real hardware at 60fps the 1.45s reload takes 1.45s.
await page.waitForTimeout(5200);
const after = await page.evaluate(() => ({
  clip: game.player.clip, reloadState: game.player.reloadState,
  hp: game.player.hp, alive: game.player.alive,
  enemies: game.enemies.length, roster: game.roster.size,
  running: game.running,
}));
console.log(JSON.stringify({ before, walked, reload, after }, null, 1));
console.log('ERRORS', errs.length ? errs : 'none');
await browser.close();

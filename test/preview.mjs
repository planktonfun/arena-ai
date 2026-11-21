// Boots the game the way a player actually does — title -> survivor card -> route
// card — both top-level and inside <iframe sandbox="allow-scripts"> like the preview.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
let bad = 0;

async function drive(fr, f, label) {
  await f.locator('#title button[data-act="new"]').click();
  await fr.waitForTimeout(500);
  await f.locator('#modalBody .pick-card[data-char="claire"]').click();
  await fr.waitForTimeout(500);
  const head = await f.locator('#modal .modal-title, #modal h2').first().textContent().catch(() => '');
  await f.locator('#modalBody .pick-card[data-scen="a"]').click();
  await fr.waitForTimeout(3500);
  const s = await fr.evaluate(() => {
    const g = window.game, c = document.getElementById('view'), r = c.getBoundingClientRect();
    return { running: g.running, room: g.currentRoom, calls: g.renderer.renderer.info.render.calls,
      titleHidden: g.ui.el.title.classList.contains('hidden'),
      modalHidden: g.ui.el.modal.classList.contains('hidden'),
      cw: Math.round(r.width), ch: Math.round(r.height), hp: g.player.hp, pulse: document.getElementById('pulseBpm')?.textContent };
  });
  const ok = s.running && s.titleHidden && s.modalHidden && s.cw > 0 && s.ch > 0 && s.pulse;
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL'), label, '| route modal:', JSON.stringify(head), '|', JSON.stringify(s));
  return s;
}

// ---- top level
{
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:5174/', { waitUntil: 'load' });
  await page.waitForFunction(() => window.game, null, { timeout: 40000 });
  await page.waitForTimeout(1200);
  await drive({ evaluate: (fn) => page.evaluate(fn), waitForTimeout: (ms) => page.waitForTimeout(ms) },
              page.locator('body'), 'top-level');
  if (errs.length) { bad++; console.log('FAIL page errors:', errs); }
  await page.screenshot({ path: 'docs/preview-top.png' });
  await page.close();
}

// ---- inside the sandboxed preview iframe
{
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.setContent(`<!doctype html><body style="margin:0"><iframe id="f" sandbox="allow-scripts" src="http://localhost:5174/" style="width:1000px;height:690px;border:0"></iframe></body>`);
  await page.waitForTimeout(6500);
  const fr = page.frames().find(f => f.url().includes('5174'));
  await drive({ evaluate: (fn) => fr.evaluate(fn), waitForTimeout: (ms) => page.waitForTimeout(ms) },
              page.frameLocator('#f'), 'sandboxed-iframe');
  const ls = await page.evaluate(() => { try { document.getElementById('f').contentWindow.localStorage.getItem('x'); return 'readable'; } catch (e) { return e.name; } });
  console.log('localStorage in sandbox:', ls, '(guarded, no crash)');
  if (errs.length) { bad++; console.log('FAIL page errors:', errs); }
  await page.screenshot({ path: 'docs/preview-sandbox.png' });
  await page.close();
}

console.log(bad ? `\n${bad} FAILURE(S)` : '\nALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);

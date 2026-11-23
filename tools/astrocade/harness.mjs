// ============================================================
// tools/astrocade/harness.mjs — run the Astrocade build the way Astrocade
// does, locally: bundled into one IIFE, inside a sandboxed 720×1280 iframe
// ("allow-scripts allow-pointer-lock": no storage, opaque origin), with a
// stand-in `lib`.
//
//   node tools/astrocade/build.mjs
//   ESBUILD=/path/to/node_modules/esbuild node tools/astrocade/harness.mjs
//   node server.js 5174   →   http://localhost:5174/dist/astro-harness/host.html
//
// host.html?mode=edit shows the editor view; &touch=0 the keyboard layout.
// The stand-in lib keeps the cloud save in window.name, so a reload of the
// game frame (CONTINUE) finds it, and records haptics, scores and saves in
// window.__libCalls for tests.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'dist/astrocade');
const OUT = path.join(ROOT, 'dist/astro-harness');
const esbuildPath = process.env.ESBUILD;
const esbuild = await import(esbuildPath ? pathToFileURL(path.join(esbuildPath, 'lib/main.js')).href : 'esbuild');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'play'), { recursive: true });

await (esbuild.default || esbuild).build({
  entryPoints: [path.join(SRC, 'game.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: false,
  outfile: path.join(OUT, 'play/bundle.js'),
  logLevel: 'warning',
});

// local stand-ins for the CDN assets: any asset_map entry whose url is a
// local test file (tools/astrocade/test-assets) is served from here
const assetMap = JSON.parse(fs.readFileSync(path.join(SRC, 'asset_map.json'), 'utf8'));

const stub = `(function () {
  var params = new URLSearchParams(location.search);
  var assets = ${JSON.stringify(assetMap)};
  window.__libCalls = [];
  var rec = function (n, a) { window.__libCalls.push([n, a]); };
  var saved = null;
  try { saved = window.name ? JSON.parse(window.name) : null; } catch (e) { saved = null; }
  window.lib = {
    getAsset: function (id) { return assets[id]; },
    log: function (m) { rec('log', m); console.log('[lib] ' + m); },
    showGameParameters: function (o) { rec('showGameParameters', o); },
    addPlayerScoreToLeaderboard: async function (score, n) { rec('score', score); return { entries: [], userRank: 3, success: true }; },
    getTopNEntriesFromLeaderboard: async function () { return { entries: [], userRank: null }; },
    saveUserGameState: async function (s) { saved = s; window.name = JSON.stringify(s); rec('save', window.name.length); return { success: true, state: s }; },
    getUserGameState: async function () { return { state: saved }; },
    deleteUserGameState: async function () { saved = null; window.name = ''; return { success: true }; },
    shouldUseTouchControls: function () { return params.get('touch') !== '0'; },
    haptics: { supported: false, play: function (e) { rec('haptic', e); }, start: function () {}, stop: function () {} },
    motion: { supported: false, tilt: { x: 0, y: 0, source: 'keys' }, rotationRate: { x: 0, y: 0, z: 0 },
      start: async function () { return 'unavailable'; }, stop: function () {}, recenter: function () {},
      onShake: function () { return function () {}; }, onSample: function () { return function () {}; } },
    getAnimationPlayer: function () { return null; },
    preloadAnimation: async function () {},
    llm: async function () { return { text: '' }; },
  };
  window.gameConfig = {};
  window.mode = params.get('mode') || 'play';
})();
`;
fs.writeFileSync(path.join(OUT, 'play/lib-stub.js'), stub);

let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
html = html.replace('<script type="module" src="./game.js"></script>',
  '<script src="./lib-stub.js"></script>\n<script src="./bundle.js"></script>\n<script>window.run(window.mode);</script>');
fs.writeFileSync(path.join(OUT, 'play/index.html'), html);

fs.writeFileSync(path.join(OUT, 'host.html'), `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Astrocade harness</title>
<style>html,body{margin:0;height:100%;background:#222;overflow:hidden}
#wrap{position:absolute;left:50%;top:50%;width:720px;height:1280px;transform-origin:0 0}
iframe{border:0;width:720px;height:1280px;display:block;background:#000}</style></head>
<body><div id="wrap"><iframe id="game" sandbox="allow-scripts allow-pointer-lock"></iframe></div>
<script>
  var q = location.search || '';
  document.getElementById('game').src = 'play/index.html' + q;
  function fit() {
    var s = Math.min(innerWidth / 720, innerHeight / 1280);
    document.getElementById('wrap').style.transform = 'scale(' + s + ') translate(-50%, -50%)';
  }
  addEventListener('resize', fit); fit();
</script></body></html>
`);
console.log('harness → dist/astro-harness/host.html');

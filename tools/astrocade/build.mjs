// ============================================================
// tools/astrocade/build.mjs — package Hollow Creek as an Astrocade
// multi-file game.
//
//   node tools/astrocade/build.mjs [outDir]      (default: dist/astrocade)
//   ESBUILD=…/node_modules/esbuild node tools/astrocade/build.mjs --bundle
//     --bundle: the game's modules as ONE readable ES module,
//     src/hollow-creek.js (module boundaries kept as `// src/…` comments),
//     beside vendor/three.module.js: seven files to upload instead of forty.
//
// Astrocade loads index.html in a sandboxed 720×1280 iframe and calls
// window.run(mode) from game.js, bundling game.js and its imports when the
// game is published. The output tree:
//
//   index.html        the game's DOM inside a portrait #frame, all CSS inline
//   game.js           run(mode) → src/astrocade/entry.js
//   src/…             only the modules reachable from that entry
//   vendor/three.module.js
//   game_config.json  the "fastest escape" leaderboard (lower time first)
//   asset_map.json    original title art and sounds on the Astrocade CDN
//   README.md         overview and code structure
//
// Nothing from assets/ is copied: the local build's sound folders and title
// image are not part of the Astrocade game.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUNDLE = process.argv.includes('--bundle');
const OUT = path.resolve(ROOT, process.argv.slice(2).find((a) => !a.startsWith('--')) || 'dist/astrocade');
const ENTRY = 'src/astrocade/entry.js';
const THREE = 'vendor/three.module.js';

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => {
  const f = path.join(OUT, p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};

/* ---------- 1. the module graph from the Astrocade entry ---------- */
const IMPORT_RE = /(?:^|[\s;])(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const seen = new Set();
const queue = [ENTRY];
while (queue.length) {
  const rel = queue.shift();
  if (seen.has(rel)) continue;
  seen.add(rel);
  const src = read(rel);
  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[1];
    if (spec === 'three') continue;
    if (!spec.startsWith('.')) throw new Error(`${rel}: unexpected bare import "${spec}"`);
    const dep = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
    if (!fs.existsSync(path.join(ROOT, dep))) throw new Error(`${rel}: missing import ${dep}`);
    queue.push(dep);
  }
}
const modules = [...seen].sort();

fs.rmSync(OUT, { recursive: true, force: true });
let entryImport = './src/astrocade/entry.js';
if (BUNDLE) {
  const esbuildPath = process.env.ESBUILD;
  if (!esbuildPath) throw new Error('--bundle needs ESBUILD=<path to node_modules/esbuild>');
  const esbuild = await import(pathToFileURL(path.join(esbuildPath, 'lib/main.js')).href);
  const res = await (esbuild.default || esbuild).build({
    entryPoints: [path.join(ROOT, ENTRY)],
    bundle: true, format: 'esm', target: 'es2020', minify: false, write: false,
    external: ['three'], legalComments: 'none', logLevel: 'warning',
  });
  let code = res.outputFiles[0].text.replace(/from\s+["']three["']/g, `from '../${THREE}'`);
  code = `// ============================================================
// hollow-creek.js — the whole game as one module, generated from the source
// tree by tools/astrocade/build.mjs --bundle. Each \`// src/…\` comment marks
// where a source file begins. The entry is startHollowCreek(mode).
// ============================================================
` + code;
  write('src/hollow-creek.js', code);
  entryImport = './src/hollow-creek.js';
}
for (const rel of BUNDLE ? [] : modules) {
  // the bare 'three' specifier becomes a relative path to the vendored copy
  const toThree = path.posix.relative(path.posix.dirname(rel), THREE);
  const src = read(rel).replace(/from\s+['"]three['"]/g, `from '${toThree.startsWith('.') ? toThree : './' + toThree}'`);
  write(rel, src);
}
write(THREE, read(THREE));

/* ---------- 2. index.html: the page's DOM in a portrait frame ---------- */
const page = read('index.html');
const body = page.slice(page.indexOf('<body>') + 6, page.indexOf('<script type="importmap">')).trim();
let css = read('styles.css');
const titleArt = /url\('\.\/assets\/title-background\.jpg'\)[^,]*,\s*/;
if (!titleArt.test(css)) throw new Error('styles.css: title art rule not found');
css = css.replace(titleArt, '');           // the title art comes from asset_map.json instead
if (/url\((?!["']?data:)/.test(css.replace(/url\("data:[^"]*"\)/g, ''))) throw new Error('styles.css still references an external file');
css += '\n' + read('src/astrocade/astrocade.css');
write('index.html', `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<title>Hollow Creek</title>
<style>
${css}
</style>
</head>
<body>
<div id="frame">
${body}
</div>
<script type="module" src="./game.js"></script>
</body>
</html>
`);

/* ---------- 3. game.js, config, assets, readme ---------- */
write('game.js', `// ============================================================
// game.js — Astrocade entry for Hollow Creek (see README.md).
// The host calls window.run(mode); 'play' boots the game, 'edit' shows the
// title screen with nothing startable.
// ============================================================
import { startHollowCreek } from '${entryImport}';

function run(mode) {
  startHollowCreek(mode);
}

window.run = run;
`);
write('game_config.json', JSON.stringify({
  persistent_storage_config: { leaderboard: { sort_ascending: true } },
}, null, 2) + '\n');
const assetMapFile = path.join(ROOT, 'tools/astrocade/asset_map.json');
write('asset_map.json', fs.existsSync(assetMapFile) ? fs.readFileSync(assetMapFile, 'utf8') : '{}\n');
write('README.md', read('tools/astrocade/README.md'));

const size = (p) => fs.statSync(path.join(OUT, p)).size;
const files = [...(BUNDLE ? ['src/hollow-creek.js'] : modules), THREE, 'index.html', 'game.js'];
const total = files.reduce((n, p) => n + size(p), 0);
console.log(`Astrocade build → ${path.relative(ROOT, OUT)}: ${BUNDLE ? 'one game module (from ' + modules.length + ')' : modules.length + ' modules'} + three.js, ${(total / 1024).toFixed(0)} KB`);

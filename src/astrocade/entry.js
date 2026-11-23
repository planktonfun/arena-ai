// ============================================================
// astrocade/entry.js — how Astrocade starts Hollow Creek.
//
// The host calls window.run(mode) (see game.js at the build root). Before the
// game boots: platform flags on, saves routed to the player's cloud slot, and
// sounds resolved from the platform CDN (asset_map.json). The build ships no
// third-party audio; anything not listed here plays the synthesized version.
// ============================================================
import { platform } from '../platform.js';
import { setSampleResolver, setSampleGains } from '../core/audio.js';
import { installCloudSaves } from './storage.js';
import { bootGame } from '../boot.js';
import { Shell } from './shell.js';

/** sample name in audio.js → asset id in asset_map.json (original, generated sounds) */
const SOUNDS = { explosion: 'sfx_explosion', newGame: 'sfx_new_game', titleMusic: 'music_title' };
/** level-matched to the synthesized mix (the generated files are mastered hot) */
const GAINS = { explosion: 0.5, newGame: 0.7, titleMusic: 0.55 };

let booting = null;
let shell = null;

export function startHollowCreek(mode) {
  platform.mode = mode === 'edit' ? 'edit' : 'play';
  // a second run() (the host reloading the mode) only switches the mode
  if (booting) { booting.then(() => shell?.setMode(platform.mode)); return booting; }

  platform.astrocade = true;
  document.body.classList.toggle('astro-edit', platform.mode === 'edit');
  setSampleGains(GAINS);
  setSampleResolver((name) => {
    const id = SOUNDS[name];
    if (!id) return null;
    try { return lib.getAsset(id)?.url || null; } catch (_) { return null; }
  });

  booting = (async () => {
    await installCloudSaves();
    const game = await bootGame({ deepLinks: false, sandbox: false });
    shell = new Shell(game);
    shell.setMode(platform.mode);
    return game;
  })().catch((err) => {
    console.error('BOOT FAILURE', err);
    try { lib.log('Hollow Creek boot failure: ' + (err?.message || err)); } catch (_) {}
    const hint = document.getElementById('bootHint');
    if (hint) { hint.style.color = '#d2312c'; hint.textContent = 'BOOT ERROR: ' + (err?.message || err); }
  });
  return booting;
}

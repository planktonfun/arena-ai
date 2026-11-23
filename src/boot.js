// ============================================================
// boot.js — the boot sequence, shared by the local page (main.js) and the
// Astrocade build (astrocade/entry.js).
//   deepLinks: honour ?auto=1, ?chapter=1, ?room=… and &debug=1
//   sandbox:   the backtick (`) sandbox panel
// ============================================================
import { Game } from './game.js';
import { audio } from './core/audio.js';

export async function bootGame({ deepLinks = true, sandbox = true } = {}) {
  const canvas = document.getElementById('view');
  const game = new Game(canvas);
  window.__game = game;   // sandbox handle
  window.game = game;

  const audioPreload = audio.preload();
  await game.ui.bootProgress([
    'INITIALISING RENDERER', 'LOADING COUNTY BLUEPRINTS',
    'TUNING CAMERA ZONES', 'ARMING THE DEAD',
  ], audioPreload);

  game.renderer.render(game.scene, game.camera.camera, 0.016);
  game.start();
  game.ui.showTitle(true);   // sets CONTINUE from the saves that actually exist

  // first user gesture unlocks the AudioContext (must not block boot)
  const unlock = () => {
    audio.init().then(() => { audio.setVolume(0.8); if (game.ui.titleOpen && !game.ui._startingSurvivor) audio.startTitleMusic(); }).catch(() => {});
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  // ---- deep links ----
  //   ?auto=1                       start the story (the Route 9 prologue)
  //   ?auto=1&chapter=1             jump straight into the Sheriff's Office
  //   ?auto=1&room=parking          ...into a given room of it
  //   &debug=1                      open the sandbox panel
  const params = new URLSearchParams(deepLinks ? location.search : '');
  if (params.has('auto')) {
    audio.init().then(() => audio.setVolume(0.8)).catch(() => {});
    if (params.has('chapter') || params.has('room')) {
      await game.chapter.debugStart(params.get('room') || 'checkpoint');
    } else {
      game.prologue.begin();
    }
    if (params.has('debug')) game.debug.show();
  }

  window.addEventListener('resize', () => {
    game.renderer.resize?.();
    game.camera.resize(game.renderer.aspect);
  });

  // ---- title screen keyboard nav ----
  let idx = 0;
  const btns = () => Array.from(document.querySelectorAll('#title .title-menu button:not(:disabled)'));
  const hi = () => {
    document.querySelectorAll('#title .title-menu button').forEach((b) => b.classList.remove('sel'));
    const list = btns();
    if (list[idx % list.length]) list[idx % list.length].classList.add('sel');
  };
  window.addEventListener('keydown', (e) => {
    if (!game.ui.titleOpen || game.ui._startingSurvivor) return;
    if (game.ui._survivorPicking && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) {
      e.preventDefault();
      const buttons = Array.from(game.ui.el.modalActions.querySelectorAll('button'));
      const current = buttons.indexOf(document.activeElement);
      const step = e.code === 'ArrowLeft' || e.code === 'ArrowUp' ? -1 : 1;
      buttons[(current + step + buttons.length) % buttons.length]?.focus();
      audio.uiMove();
      return;
    }
    // A modal (survivor / route picker) owns the keyboard while it is open.
    // Without this, Enter re-clicked NEW GAME and dumped you back to the
    // survivor list the instant you confirmed a scenario.
    if (game.ui.modalOpen) return;
    if (document.activeElement && document.activeElement.tagName === 'BUTTON'
        && game.ui.el.modal && !game.ui.el.modal.classList.contains('hidden')) return;
    const list = btns();
    if (!list.length) return;
    if (e.code === 'ArrowDown' || e.code === 'KeyS') { idx = (idx + 1) % list.length; hi(); audio.uiMove?.(); }
    if (e.code === 'ArrowUp' || e.code === 'KeyW') { idx = (idx - 1 + list.length) % list.length; hi(); audio.uiMove?.(); }
    if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); list[idx % list.length]?.click(); }
  });
  setTimeout(hi, 150);

  // ---- sandbox toggle ----
  if (sandbox) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') { e.preventDefault(); game.debug.toggle(); }
    });
  }

  // click canvas to fire while aiming
  document.getElementById('screen').addEventListener('pointerdown', (e) => {
    if (e.target.id !== 'view' && e.target.id !== 'fx') return;
    const g = window.__game;
    if (g && g.running && g.player?.aiming) g.player.tryFire();
  });
  return game;
}

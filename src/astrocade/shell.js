// ============================================================
// astrocade/shell.js — the portrait frame around the game on Astrocade.
//
// Astrocade shows the game in a 720×1280 portrait iframe that it scales to
// the phone. The page lays itself out in a 360×640 frame scaled ×2, so the
// desktop skin's pixel sizes come out readable on a phone:
//
//   0–225    the game screen (16:10, the shape the camera angles were set
//            for), with the HUD, cutscenes and door scenes inside it
//   225–262  the objective line
//   262–640  the touch controller (astrocade/touchpad.js)
//
// Menus (title, pause, walkthrough, item box) use the whole frame. In the
// editor (mode 'edit') the title screen shows and nothing can be started.
// ============================================================
import { TouchPad } from './touchpad.js';

export const FRAME_W = 360;
export const FRAME_H = 640;

export class Shell {
  constructor(game) {
    this.game = game;
    this.frame = document.getElementById('frame');
    this.root = document.getElementById('game-root');
    this.touch = (() => { try { return !!lib.shouldUseTouchControls(); } catch (_) { return true; } })();
    document.body.classList.add('astro', this.touch ? 'astro-touch' : 'astro-keys');

    // the objective line sits under the screen, in a strip of its own
    const strip = document.createElement('div');
    strip.id = 'strip';
    this.root.appendChild(strip);
    const objective = document.getElementById('objective');
    if (objective) strip.appendChild(objective);

    this.pad = new TouchPad(game, this.root);

    // tap the dialogue to continue it; tap the screen to hurry a cutscene line
    const dlg = document.getElementById('dialogue');
    dlg?.addEventListener('click', (e) => {
      if (e.target.closest('#dialogueNext')) return;   // that button advances by itself
      game.ui.advanceDialogue();
    });
    document.getElementById('screen')?.addEventListener('pointerdown', () => {
      if (game.cine?.active) game.cine.advance();
    });
    const skip = document.getElementById('cineSkip');
    if (skip) {
      skip.textContent = 'SKIP ▸';
      skip.addEventListener('click', (e) => { e.stopPropagation(); if (game.cine?.active) game.cine.skip(); });
    }
    if (this.touch) {
      game.ui.advanceHint = 'TAP';           // the dialogue's "E / ENTER · CONTINUE" line
      const kpHint = document.getElementById('kpHint');
      if (kpHint) kpHint.textContent = 'TAP THE CODE';
      const grabHint = document.querySelector('#grabPrompt .grab-hint');
      if (grabHint) grabHint.textContent = 'MASH THE D-PAD TO BREAK FREE';
      game.ui.promptFilter = (t) => t.replace(/\[E\]/g, '[USE]');
    }

    // the title art lives on the platform CDN
    const art = (() => { try { return lib.getAsset('title_bg')?.url; } catch (_) { return null; } })();
    if (art) {
      document.getElementById('title').style.background =
        `linear-gradient(180deg, rgba(0,0,0,.1), rgba(0,0,0,0) 30%, rgba(0,0,0,.08) 55%, rgba(0,0,0,.72) 80%, #050505 100%), url("${art}") center top / cover no-repeat, #050505`;
    }

    this.fit = this.fit.bind(this);
    window.addEventListener('resize', this.fit);
    this.fit();
  }

  /** scale the 360×640 frame to the iframe, letterboxed, centred */
  fit() {
    const W = window.innerWidth || FRAME_W * 2, H = window.innerHeight || FRAME_H * 2;
    const s = Math.min(W / FRAME_W, H / FRAME_H);
    this.scale = s;
    this.frame.style.transform = `translate(${(W - FRAME_W * s) / 2}px, ${(H - FRAME_H * s) / 2}px) scale(${s})`;
    const r = this.game.renderer;
    if (r?.renderer) {
      r.renderer.setPixelRatio(Math.min(2, s));
      r.resize();
      this.game.camera.resize(r.aspect);
    }
  }

  /** 'edit': the title only, every button inert; 'play': the game */
  setMode(mode) {
    document.body.classList.toggle('astro-edit', mode === 'edit');
    if (mode === 'edit') this.pad.releaseAll();
  }
}

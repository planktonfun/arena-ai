// ============================================================
// astrocade/touchpad.js — the controller under the game screen.
//
// Every button sends the key event the keyboard would, so the game keeps one
// input path. The D-pad drives the tank controls: slide a thumb across it to
// walk and turn at the same time. AIM and RUN latch on and off with a tap
// (holding a glass button down a whole corridor is tiring); they unlatch by
// themselves when the game drops the key, e.g. at a door. With the gun up,
// tapping the game screen also fires.
// ============================================================

const KEYS = {
  up: ['ArrowUp', 'ArrowUp'], down: ['ArrowDown', 'ArrowDown'],
  left: ['ArrowLeft', 'ArrowLeft'], right: ['ArrowRight', 'ArrowRight'],
  aim: ['KeyR', 'r'], fire: ['KeyF', 'f'], use: ['KeyE', 'e'], run: ['ShiftLeft', 'Shift'],
  turn: ['KeyQ', 'q'], dodge: ['Space', ' '], bag: ['KeyI', 'i'], menu: ['Escape', 'Escape'],
};
/** the game's action name for a latching button, to read back its state */
const LATCH_ACTION = { aim: 'aim', run: 'run' };

function send(type, name) {
  const [code, key] = KEYS[name];
  window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }));
}

const ACTIONS = [
  { id: 'aim', label: 'AIM', key: 'R', latch: true },
  { id: 'fire', label: 'FIRE', key: 'F' },
  { id: 'use', label: 'USE', key: 'E' },
  { id: 'run', label: 'RUN', key: 'SHIFT', latch: true },
  { id: 'turn', label: 'TURN', key: 'Q' },
  { id: 'dodge', label: 'DODGE', key: 'SPACE' },
];

export class TouchPad {
  constructor(game, root) {
    this.game = game;
    this.latched = { aim: false, run: false };
    this.dirs = new Set();
    this.el = document.createElement('div');
    this.el.id = 'pad';
    this.el.innerHTML = `
      <div class="tp-top">
        <button class="tp-small" data-id="bag" aria-label="Inventory">BAG<i>I</i></button>
        <button class="tp-small tp-help" data-id="help" aria-label="Walkthrough">?</button>
        <button class="tp-small" data-id="menu" aria-label="Pause menu">MENU<i>ESC</i></button>
      </div>
      <div class="tp-dpad" aria-label="Move">
        <span class="tp-arrow up" data-dir="up"></span>
        <span class="tp-arrow down" data-dir="down"></span>
        <span class="tp-arrow left" data-dir="left"></span>
        <span class="tp-arrow right" data-dir="right"></span>
        <span class="tp-hub"></span>
      </div>
      <div class="tp-actions">
        ${ACTIONS.map((a) => `<button class="tp-btn${a.latch ? ' tp-latch' : ''}" data-id="${a.id}">${a.label}<i>${a.key}</i></button>`).join('')}
      </div>`;
    root.appendChild(this.el);
    this.dpad = this.el.querySelector('.tp-dpad');
    this.arrows = Object.fromEntries([...this.el.querySelectorAll('.tp-arrow')].map((n) => [n.dataset.dir, n]));
    this._bindDpad();
    for (const b of this.el.querySelectorAll('button[data-id]')) this._bindButton(b);
    // a long press must never open the browser's text or image menus
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this._tick = this._tick.bind(this);
    requestAnimationFrame(this._tick);
  }

  /* ---------------- D-pad: 8-way, one thumb ---------------- */
  _bindDpad() {
    const d = this.dpad;
    let pid = null;
    const at = (e) => {
      const r = d.getBoundingClientRect();
      const nx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const ny = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const next = new Set();
      if (Math.hypot(nx, ny) < 0.22) return next;
      // overlapping 120° sectors: straight up is pure "walk", a 30° band
      // either side of each diagonal is "walk + turn"
      const k = 1.73;
      if (ny < 0 && Math.abs(nx) < k * -ny) next.add('up');
      if (ny > 0 && Math.abs(nx) < k * ny) next.add('down');
      if (nx < 0 && Math.abs(ny) < k * -nx) next.add('left');
      if (nx > 0 && Math.abs(ny) < k * nx) next.add('right');
      return next;
    };
    d.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pid = e.pointerId;
      try { d.setPointerCapture(pid); } catch (_) {}
      this._setDirs(at(e));
    });
    d.addEventListener('pointermove', (e) => { if (e.pointerId === pid) this._setDirs(at(e)); });
    const end = (e) => { if (e.pointerId !== pid) return; pid = null; this._setDirs(new Set()); };
    d.addEventListener('pointerup', end);
    d.addEventListener('pointercancel', end);
    d.addEventListener('lostpointercapture', end);
  }

  _setDirs(next) {
    for (const dir of [...this.dirs]) if (!next.has(dir)) { send('keyup', dir); this.dirs.delete(dir); }
    for (const dir of next) if (!this.dirs.has(dir)) { send('keydown', dir); this.dirs.add(dir); }
    for (const [dir, n] of Object.entries(this.arrows)) n.classList.toggle('on', this.dirs.has(dir));
  }

  /* ---------------- buttons ---------------- */
  _bindButton(b) {
    const id = b.dataset.id;
    if (id === 'help') {
      b.addEventListener('click', () => this.game.openWalkthrough());
      return;
    }
    if (LATCH_ACTION[id]) {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (this.latched[id]) this._unlatch(id);
        else {
          if (id === 'aim' && this.latched.run) this._unlatch('run');   // no running with the gun up
          this.latched[id] = true;
          send('keydown', id);
          b.classList.add('on');
        }
      });
      return;
    }
    let pid = null;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pid = e.pointerId;
      try { b.setPointerCapture(pid); } catch (_) {}
      b.classList.add('on');
      send('keydown', id);
    });
    const up = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      b.classList.remove('on');
      send('keyup', id);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  }

  _unlatch(id) {
    this.latched[id] = false;
    send('keyup', id);
    this.el.querySelector(`button[data-id="${id}"]`)?.classList.remove('on');
  }

  /** let go of everything (title screen, edit mode) */
  releaseAll() {
    this._setDirs(new Set());
    for (const id of Object.keys(this.latched)) if (this.latched[id]) this._unlatch(id);
  }

  /* A latched button follows the game: when the game drops the key (a door
     latches held keys until release, a blur clears them, the title resets
     the run) the button goes dark instead of staying lit and doing nothing. */
  _tick() {
    requestAnimationFrame(this._tick);
    const g = this.game, inp = g.input;
    if (!g.running) { if (this.latched.aim || this.latched.run || this.dirs.size) this.releaseAll(); return; }
    for (const id of Object.keys(this.latched)) {
      if (!this.latched[id]) continue;
      const a = LATCH_ACTION[id];
      if (!inp.down.has(a) || inp.latched.has(a)) this._unlatch(id);
    }
  }
}

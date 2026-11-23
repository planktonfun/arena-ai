// ============================================================
// input.js — keyboard state, action mapping, edge detection
// ============================================================

const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'run', ShiftRight: 'run',
  KeyQ: 'quickTurn',
  Space: 'dodge',
  KeyR: 'aim',
  KeyF: 'fire', KeyJ: 'fire',
  Enter: 'confirm', NumpadEnter: 'confirm',
  KeyE: 'interact',
  KeyI: 'inventory', Tab: 'inventory',
  Escape: 'cancel',
  KeyB: 'itembox',
  KeyM: 'map',
  Backquote: 'debug',
  KeyP: 'pause',
};

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.pressed = new Set();   // edge: this frame
    this.released = new Set();
    this._blocked = false;      // UI takes over (typing etc)
    this.latched = new Set();   // held through a room change: ignored until released
    this.lastDir = { x: 0, y: 0 };
    target.addEventListener('keydown', (e) => {
      const a = KEYMAP[e.code];
      if (a) {
        if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Tab'].includes(e.code)) e.preventDefault();
        if (!this.down.has(a)) this.pressed.add(a);
        this.down.add(a);
        this._uiKeyHook?.(a, e);
      }
    });
    target.addEventListener('keyup', (e) => {
      const a = KEYMAP[e.code];
      if (a) { this.down.delete(a); this.released.add(a); this.latched.delete(a); }
    });
    window.addEventListener('blur', () => this.down.clear());
  }

  /** Optionally intercept keys before gameplay reads them (menus). */
  setKeyHook(fn) { this._uiKeyHook = fn; }

  isDown(a) { return this.down.has(a) && !this.latched.has(a); }
  /** after a door: whatever is held now is ignored until it is let go */
  latchHeld() { for (const a of this.down) this.latched.add(a); }
  wasPressed(a) { return this.pressed.has(a); }
  /** consume an edge so it only fires once */
  take(a) {
    if (this.pressed.has(a)) { this.pressed.delete(a); return true; }
    return false;
  }
  endFrame() { this.pressed.clear(); this.released.clear(); }

  /** axis vector in "tank space": y = forward intent, x = turn intent */
  tankAxis() {
    let f = 0, t = 0;
    if (this.isDown('up')) f += 1;
    if (this.isDown('down')) f -= 1;
    if (this.isDown('left')) t -= 1;
    if (this.isDown('right')) t += 1;
    this.lastDir = { x: t, y: f };
    return { f, t };
  }
  clear() { this.down.clear(); this.pressed.clear(); this.released.clear(); this.latched.clear(); }
}

/** DOM convenience */
export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => Array.from(document.querySelectorAll(sel));

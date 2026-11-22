// ============================================================
// cinematic.js — in-engine cutscenes
//
// A cutscene is an async script written against a small director API:
//
//   await cine.play(async (c) => {
//     c.shot({ pos: [x,y,z], look: [x,y,z], fov: 60 });
//     const nora = c.actor('nora', 'hale', { x: 0, z: 0, yaw: 0 });
//     await c.say('NORA', 'Dispatch, this is Unit Twelve.');
//     await c.walk(nora, [[0, -4]], 1.4);
//     await c.pan({ pos: [...], look: [...] }, 3);
//   });
//
// Everything runs on the game loop's dt, so it pauses with the game and
// stays in sync with rendering. Letterbox bars, subtitles and title
// cards are DOM overlays.
//
// DIALOGUE: lines use the game's own typewriter dialogue box. Each line
// types out, holds long enough to read, then moves on by itself, so a scene
// can never sit waiting on a key. E / Enter hurries the current line.
//
// SKIPPING: Esc. A skip does not abort the script — it makes
// every timed call finish instantly, so the script still runs to the end
// and leaves the world in exactly the state it would have reached. That
// is what lets a skipped crash still leave the wreck burning on the bridge.
// ============================================================
import * as THREE from 'three';
import { makePlayer, makeTrucker, makeZombie, makeBoss } from '../entities/models.js';
import { VEHICLE_BUILDERS } from '../world/vehicles.js';
import { Flame } from '../world/effects.js';

const ease = {
  linear: (k) => k,
  inOut: (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
  out: (k) => 1 - (1 - k) * (1 - k),
  in: (k) => k * k,
};

const $ = (id) => document.getElementById(id);

export class Cinematic {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.skipped = false;
    this.time = 0;
    this.waits = [];
    this.tweens = [];
    this.actors = new Map();
    this.shakeAmt = 0;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this.el = {
      root: $('cine'), card: $('cineCard'), cardTitle: $('cineCardTitle'), cardSub: $('cineCardSub'),
      line: $('cineLine'), who: $('cineWho'), text: $('cineText'), skip: $('cineSkip'), black: $('cineBlack'),
    };
  }

  /* ---------------- lifecycle ---------------- */

  /**
   * Run a script. Resolves when it has finished (or been skipped through).
   * The player is hidden and has no control for the duration.
   */
  async play(script) {
    if (this.active) return;
    const g = this.game;
    this.active = true;
    this.skipped = false;
    this.time = 0;
    this.shakeAmt = 0;
    g.player?.cancelKnifeSwing?.();
    if (g.player) { g.player.aiming = false; g.player.mesh.visible = false; }
    g.ui.showHUD(false);
    g.ui.setPrompt('');
    this.el.root?.classList.remove('hidden');
    requestAnimationFrame(() => this.el.root?.classList.add('on'));
    this._skipArmed = false;
    // ignore the key that triggered the scene (e.g. the E that opened a door)
    setTimeout(() => { this._skipArmed = true; }, 450);
    try {
      await script(this);
    } catch (err) {
      console.error('cinematic script failed', err);
    } finally {
      this._finish();
    }
  }

  _finish() {
    const g = this.game;
    // anything still in flight (an explosion's light fading, say) lands on
    // its end state rather than being frozen half-way and left in the scene
    for (const t of this.tweens) { try { t.apply(1); } catch (_) {} t.resolve(); }
    for (const w of this.waits) w.resolve();
    this.tweens = [];
    this.waits = [];
    this.clearLine();
    if (g.ui.dialogueOpen) g.ui.closeModal(null);
    this.hideCard();
    this.el.black?.classList.remove('on');
    this.el.root?.classList.remove('on');
    this.el.root?.classList.add('hidden');
    this.active = false;
    this.skipped = false;
    if (g.player) g.player.mesh.visible = true;
    g.ui.showHUD(true);
    // hand the frame back to the fixed-camera director
    const room = g.rooms[g.state.roomId];
    if (room && g.player) {
      g.camera.enterZone(room, g.player.position);
      g.camera.resize(g.renderer.aspect);
    }
    g.input?.pressed?.clear?.();
  }

  skip() {
    if (!this.active || !this._skipArmed || this.skipped) return;
    this.skipped = true;
    if (this.game.ui.dialogueOpen) this.game.ui.closeModal(null);
    // resolve everything in flight; tweens snap to their end state
    for (const t of this.tweens) { t.apply(1); t.resolve(); }
    this.tweens = [];
    for (const w of this.waits) w.resolve();
    this.waits = [];
    this.clearLine();
  }

  /** called from Game.update every frame while active */
  update(dt) {
    this.time += dt;
    this._autoAdvance(dt);
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const t = this.tweens[i];
      t.t += dt;
      const k = Math.min(1, t.t / t.dur);
      t.apply(t.ease(k));
      if (k >= 1) { this.tweens.splice(i, 1); t.resolve(); }
    }
    for (let i = this.waits.length - 1; i >= 0; i--) {
      const w = this.waits[i];
      w.t -= dt;
      if (w.t <= 0) { this.waits.splice(i, 1); w.resolve(); }
    }
    // walking actors swing their legs
    for (const a of this.actors.values()) {
      const m = a.model;
      if (!m.legL) continue;
      if (a.walking) {
        a.phase += dt * a.stride;
        const s = Math.sin(a.phase);
        m.legL.rotation.x = s * 0.55;
        m.legR.rotation.x = -s * 0.55;
        if (!a.holdArms) { m.armL.rotation.x = -s * 0.4; m.armR.rotation.x = s * 0.4; }
        m.rig.position.y = Math.abs(Math.cos(a.phase)) * 0.03;
      } else if (a.phase !== 0) {
        a.phase = 0;
        m.legL.rotation.x = 0; m.legR.rotation.x = 0;
        if (!a.holdArms) { m.armL.rotation.x = 0; m.armR.rotation.x = 0; }
        m.rig.position.y = 0;
      }
    }
    // vehicles' light bars
    for (const a of this.actors.values()) a.vehicle?.update?.(this.time);

    // camera: authored pose plus shake
    const cam = this.game.camera.camera;
    cam.position.copy(this._pos);
    const look = this._look;
    if (this.shakeAmt > 0.001) {
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.2);
      const s = this.shakeAmt * this.shakeAmt;
      cam.position.x += (Math.random() - 0.5) * s * 0.5;
      cam.position.y += (Math.random() - 0.5) * s * 0.4;
      cam.lookAt(look.x + (Math.random() - 0.5) * s, look.y + (Math.random() - 0.5) * s * 0.6, look.z);
    } else {
      cam.lookAt(look);
    }
  }

  /* ---------------- timing ---------------- */

  wait(sec) {
    if (this.skipped || sec <= 0) return Promise.resolve();
    return new Promise((resolve) => this.waits.push({ t: sec, resolve }));
  }

  /** run `apply(k)` for k in 0..1 over `dur` seconds */
  tween(dur, apply, curve = 'inOut') {
    if (this.skipped || dur <= 0) { apply(1); return Promise.resolve(); }
    return new Promise((resolve) => {
      this.tweens.push({ t: 0, dur, apply, resolve, ease: ease[curve] || ease.inOut });
    });
  }

  /* ---------------- camera ---------------- */

  /** hard cut */
  shot({ pos, look, fov = 60 }) {
    this._pos.fromArray(pos);
    this._look.fromArray(look);
    const cam = this.game.camera.camera;
    cam.fov = fov;
    cam.updateProjectionMatrix();
    cam.position.copy(this._pos);
    cam.lookAt(this._look);
  }

  /** move the camera from the current pose to a new one */
  pan({ pos, look, fov }, dur = 2, curve = 'inOut') {
    const p0 = this._pos.clone(), l0 = this._look.clone();
    const p1 = pos ? new THREE.Vector3().fromArray(pos) : p0.clone();
    const l1 = look ? new THREE.Vector3().fromArray(look) : l0.clone();
    const cam = this.game.camera.camera;
    const f0 = cam.fov, f1 = fov ?? f0;
    return this.tween(dur, (k) => {
      this._pos.lerpVectors(p0, p1, k);
      this._look.lerpVectors(l0, l1, k);
      if (f1 !== f0) { cam.fov = f0 + (f1 - f0) * k; cam.updateProjectionMatrix(); }
    }, curve);
  }

  /** keep the camera looking at a moving actor for `dur` seconds */
  follow(actor, dur, { offset = [0, 1.1, 0], from = null } = {}) {
    const fromPos = from ? new THREE.Vector3().fromArray(from) : null;
    return this.tween(dur, () => {
      const o = actor.root.position;
      this._look.set(o.x + offset[0], offset[1], o.z + offset[2]);
      if (fromPos) this._pos.copy(fromPos);
    }, 'linear');
  }

  shake(a = 0.8) { if (!this.skipped) this.shakeAmt = Math.min(1.8, this.shakeAmt + a); }

  /* ---------------- text ---------------- */

  /**
   * A line of dialogue in the game's own dialogue box: it types itself out,
   * E / Enter reveals the rest, and E / Enter again moves on. The scene waits
   * for the player, exactly like a conversation outside a cutscene.
   */
  async say(who, text) {
    if (this.skipped) return;
    const escaped = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    await this.game.ui.dialogue(who || '', escaped, [{ value: 'ok' }]);
  }

  /** E / Enter during a scene: hurry the open line along (Esc skips the scene) */
  advance() {
    const ui = this.game.ui;
    if (ui.dialogueOpen) { ui.advanceDialogue(); this._lineHold = 0; }
  }

  /**
   * Once a page of the dialogue box has finished typing, give the player time
   * to read it and then turn the page. Runs on game time, so it pauses with
   * the game; the typing itself is the dialogue box's own effect.
   */
  _autoAdvance(dt) {
    const ui = this.game.ui;
    if (!ui.dialogueOpen) { this._linePage = -1; this._lineHold = 0; return; }
    const pages = ui._dialoguePages || [];
    const idx = ui._dialogueIndex ?? 0;
    const page = pages[idx] || '';
    if (idx !== this._linePage || page !== this._lineText) {
      this._linePage = idx; this._lineText = page; this._lineHold = 0;
    }
    if ((ui._dialogueChars ?? 0) < page.length) return;      // still typing
    this._lineHold += dt;
    if (this._lineHold >= 1.0 + page.length * 0.032) {
      this._lineHold = 0;
      this._linePage = -1;
      ui.advanceDialogue();
    }
  }

  clearLine() { this.el.line?.classList.remove('on'); }

  /** a centred title card (location / time stamps) */
  async card(title, sub = '', sec = 2.8, { black = false } = {}) {
    if (this.skipped) return;
    const el = this.el;
    el.cardTitle.textContent = title;
    el.cardSub.textContent = sub;
    if (black) el.black.classList.add('on');
    el.card.classList.add('on');
    await this.wait(sec);
    el.card.classList.remove('on');
    await this.wait(0.5);
  }
  hideCard() { this.el.card?.classList.remove('on'); }

  /** cover / reveal the frame */
  async black(on, sec = 0.6) {
    const el = this.el.black;
    if (!el) return;
    el.style.transition = this.skipped ? 'none' : `opacity ${sec}s`;
    el.classList.toggle('on', on);
    await this.wait(sec);
  }

  /* ---------------- actors ---------------- */

  /**
   * Put a figure into the current room. kind: 'hale' | 'calloway' | 'zombie'.
   * Actors belong to the zone group, so leaving the room cleans them up.
   */
  actor(id, kind, { x = 0, z = 0, yaw = 0, y = 0 } = {}) {
    this.remove(id);
    const model = kind === 'calloway' ? makeTrucker()
      : kind === 'zombie' ? makeZombie(Math.floor(Math.random() * 6))
      : kind === 'sheriff' ? makeBoss('sheriff')
      : makePlayer(kind);
    model.root.position.set(x, y, z);
    model.root.rotation.y = yaw;
    this._parent().add(model.root);
    const a = { id, kind, model, root: model.root, walking: false, phase: 0, stride: 7.5, holdArms: kind === 'zombie' };
    this.actors.set(id, a);
    return a;
  }

  /** a vehicle from vehicles.js; returns an actor whose root is the vehicle */
  vehicle(id, kind, { x = 0, z = 0, yaw = 0, lightsOn = false } = {}) {
    this.remove(id);
    const v = VEHICLE_BUILDERS[kind](this.game.renderer, { lightsOn });
    v.group.position.set(x, 0, z);
    v.group.rotation.y = yaw;
    this._parent().add(v.group);
    const a = { id, kind, vehicle: v, model: {}, root: v.group, walking: false, phase: 0 };
    this.actors.set(id, a);
    // the zone disposes vehicles it owns when the room is torn down
    const zone = this.game.walkZone;
    if (zone) { zone._disposables.push(v); zone.vehicles = zone.vehicles || []; zone.vehicles.push(v); }
    return a;
  }

  get(id) { return this.actors.get(id); }

  remove(id) {
    const a = this.actors.get(id);
    if (!a) return;
    a.root.parent?.remove(a.root);
    if (a.model?.dispose) a.model.dispose();
    this.actors.delete(id);
  }

  /** forget actors without removing them (they stay as set dressing) */
  release(id) { this.actors.delete(id); }

  /** drop every actor reference — the zone owns the meshes from here */
  releaseAll() { this.actors.clear(); }

  face(a, x, z) { a.root.rotation.y = Math.atan2(x - a.root.position.x, z - a.root.position.z); }

  /** walk an actor along waypoints at `speed` m/s, facing the direction of travel */
  async walk(a, points, speed = 1.4) {
    a.walking = true;
    a.stride = 4 + speed * 2.6;
    for (const [x, z] of points) {
      const sx = a.root.position.x, sz = a.root.position.z;
      const d = Math.hypot(x - sx, z - sz);
      if (d < 0.01) continue;
      a.root.rotation.y = Math.atan2(x - sx, z - sz);
      await this.tween(d / speed, (k) => {
        a.root.position.x = sx + (x - sx) * k;
        a.root.position.z = sz + (z - sz) * k;
      }, 'linear');
    }
    a.walking = false;
  }

  /** move a vehicle (or anything) to x,z over `dur` seconds */
  drive(a, x, z, dur, curve = 'inOut', { yaw = null } = {}) {
    const sx = a.root.position.x, sz = a.root.position.z, sy = a.root.rotation.y;
    const ty = yaw ?? sy;
    return this.tween(dur, (k) => {
      a.root.position.x = sx + (x - sx) * k;
      a.root.position.z = sz + (z - sz) * k;
      a.root.rotation.y = sy + (ty - sy) * k;
    }, curve);
  }

  /* ---------------- effects ---------------- */

  sfx(name, ...args) {
    if (this.skipped) return;
    try { this.game.audio[name]?.(...args); } catch (_) {}
  }

  /** a fuel explosion: flash, fireball smoke, light pulse, sound, shake */
  explode(x, y, z, scale = 1) {
    const g = this.game;
    this.sfx('explosion', 0);
    this.shake(1.6 * scale);
    if (this.skipped) return;
    g.fx.flashPool.flash(x, y, z, { color: 0xffb050, size: 5 * scale, life: 0.35 });
    g.fx.smoke.burst(x, y, z, 22, { scale: 2.2 * scale, life: 2.8, color: 0x2a2420, opacity: 0.7, vy: 2.6, spread: 2.4 * scale });
    g.fx.smoke.burst(x, y, z, 16, { scale: 1.6 * scale, life: 1.4, color: 0xff8a3a, opacity: 0.9, vy: 2.2, spread: 2.0 * scale, additive: true });
    const light = new THREE.PointLight(0xffa040, 30 * scale, 30, 2);
    light.position.set(x, y + 1.5, z);
    g.scene.add(light);
    this.tween(1.4, (k) => {
      light.intensity = 30 * scale * (1 - k);
      if (k >= 1) { g.scene.remove(light); light.dispose(); }
    }, 'out');
  }

  /** a fire that keeps burning after the scene, owned by the room */
  fire(x, z, scale = 1, light = false) {
    const zone = this.game.walkZone;
    if (!zone) return null;
    const f = new Flame({ x, y: 0, z, scale, light, lightI: 2.4 });
    zone.group.add(f.group);
    zone.flames.push(f);
    return f;
  }

  _parent() { return this.game.walkZone?.group || this.game.scene; }
}

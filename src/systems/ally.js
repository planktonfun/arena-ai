// ============================================================
// ally.js — Wes Calloway as a fighting companion
//
// Wes holds a position (the laundromat counter, the motor pool
// generator, the medical examiner's doorway) and covers Nora: he picks
// the threat nearest to her, turns, raises the revolver and fires every
// couple of seconds. Most rounds land, some do not, so the player still
// carries the fight. He never fires while Nora is in his line.
// ============================================================
import * as THREE from 'three';
import { makeTrucker } from '../entities/models.js';

const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** rotate `a` toward `b` at up to `rate` rad/s, the short way round */
const turnToward = (a, b, rate, dt) => {
  const d = wrapPi(b - a);
  return a + Math.sign(d) * Math.min(Math.abs(d), rate * dt);
};

export class Ally {
  /**
   * @param game the Game
   * @param post { x, z, yaw } where he stands
   * @param opts { range } how far he will engage
   */
  constructor(game, post, { range = 11 } = {}) {
    this.game = game;
    this.post = post;
    this.range = range;
    const fig = makeTrucker();
    fig.root.position.set(post.x, 0, post.z);
    fig.root.rotation.y = post.yaw ?? 0;
    fig.armR.rotation.x = -0.6;
    (game.walkZone?.group || game.scene).add(fig.root);
    this.fig = fig;
    this.t = 0;
    this.cooldown = 1.4;
    this.target = null;
    this.holdBark = 0;
    this.shots = 0;
    this.hits = 0;
  }

  get alive() { return !!this.fig?.root.parent; }

  remove() {
    if (!this.fig) return;
    this.fig.root.parent?.remove(this.fig.root);
    this.fig.dispose?.();
    this.fig = null;
  }

  update(dt) {
    const f = this.fig, g = this.game;
    if (!f || !f.root.parent) { this.fig = null; return; }
    this.t += dt;
    this.cooldown -= dt;
    this.holdBark = Math.max(0, this.holdBark - dt);
    const wx = f.root.position.x, wz = f.root.position.z;

    // keep a target while it is a threat; otherwise cover whoever is nearest Nora
    const t0 = this.target;
    if (!t0 || !t0.alive || t0.downed || !g.enemies.includes(t0)) {
      this.target = null;
      let best = null, bestD = Infinity;
      for (const e of g.enemies) {
        if (!e.alive || e.downed) continue;
        if (Math.hypot(e.x - wx, e.z - wz) > this.range) continue;
        // a boss is always the priority
        const d = Math.hypot(e.x - g.player.x, e.z - g.player.z) - (e.isBoss ? 100 : 0);
        if (d < bestD) { bestD = d; best = e; }
      }
      this.target = best;
    }

    const t = this.target;
    if (!t) {
      // nothing to shoot: lower the gun, shift his weight
      f.root.rotation.y = turnToward(f.root.rotation.y, (this.post.yaw ?? 0) + Math.sin(this.t * 0.6) * 0.3, 3, dt);
      f.armR.rotation.x += (-0.6 - f.armR.rotation.x) * Math.min(1, dt * 5);
      f.armL.rotation.x += (0 - f.armL.rotation.x) * Math.min(1, dt * 5);
      return;
    }

    const want = Math.atan2(t.x - wx, t.z - wz);
    f.root.rotation.y = turnToward(f.root.rotation.y, want, 7, dt);
    f.armR.rotation.x += (-1.52 - f.armR.rotation.x) * Math.min(1, dt * 9);
    f.armL.rotation.x += (-1.25 - f.armL.rotation.x) * Math.min(1, dt * 9);
    const onTarget = Math.abs(wrapPi(want - f.root.rotation.y)) < 0.2 && f.armR.rotation.x < -1.35;
    if (this.cooldown > 0 || !onTarget) return;

    // never through Nora: hold fire while she is in the line
    const p = g.player;
    const lx = t.x - wx, lz = t.z - wz, len = Math.hypot(lx, lz) || 1;
    const along = ((p.x - wx) * lx + (p.z - wz) * lz) / len;
    const off = Math.abs((p.x - wx) * lz - (p.z - wz) * lx) / len;
    if (along > 0 && along < len && off < 0.65) {
      this.cooldown = 0.4;
      if (!this.holdBark) { g.ui.subtitle('WES: "Get out of my line, Deputy!"', 1800); this.holdBark = 6; }
      return;
    }
    this.fire(t, len);
  }

  fire(t, dist) {
    const g = this.game, f = this.fig;
    this.cooldown = 1.5 + Math.random() * 0.8;
    this.shots++;
    const m = f.muzzle.getWorldPosition(new THREE.Vector3());
    const pan = Math.max(-1, Math.min(1, (m.x - g.player.x) * 0.08));
    g.audio.gunshot('handgun', pan);
    g.fx.flashPool.flash(m.x, m.y, m.z, { color: 0xffd080, size: 0.7, life: 0.06 });
    g.fx.smoke.spawn(m.x, m.y, m.z, { scale: 0.25, life: 0.5, opacity: 0.35, vy: 0.4 });
    g.emitNoise(f.root.position.x, f.root.position.z, 0.7, 12);
    f.armR.rotation.x -= 0.35;                        // recoil kick
    const hitChance = dist < 6 ? 0.85 : 0.7;
    if (Math.random() < hitChance) {
      this.hits++;
      const dir = Math.atan2(t.x - f.root.position.x, t.z - f.root.position.z);
      t.damage(17 + Math.random() * 8, {
        source: 'ally', type: 'bullet', dir,
        point: { x: t.x, y: (t.hitY ?? 1.2) + Math.random() * 0.25, z: t.z },
      });
      g.audio.hitFlesh(pan);
      if (!t.alive && !t.isBoss && Math.random() < 0.5) {
        g.ui.subtitle(['WES: "Got one!"', 'WES: "Stay down!"', 'WES: "That\'s one less."'][Math.floor(Math.random() * 3)], 1800);
      }
    } else {
      // a miss chips the wall behind it
      const mx = t.x + (Math.random() - 0.5) * 0.8, mz = t.z + 0.6;
      g.fx.sparks(mx, 1.0 + Math.random() * 0.8, mz, { color: 0xffbb66, size: 0.22, life: 0.05 });
      g.audio.hitWall(pan);
    }
  }
}

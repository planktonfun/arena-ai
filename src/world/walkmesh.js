// ============================================================
// walkmesh.js — walkable areas + blocker collision (2.5D, XZ plane)
// Zones own a Walkmesh; swapping zones swaps the active walkmesh.
// ============================================================
import { circleVsRect, clamp } from '../core/utils.js';

export class Walkmesh {
  constructor(name = 'zone') {
    this.name = name;
    this.areas = [];      // walkable rects: {x1,z1,x2,z2,surface,y}
    this.blockers = [];   // {type:'rect'|'circle', ...}
  }

  /** walkable floor rect (also the ground plane extents for rendering) */
  addArea(x1, z1, x2, z2, surface = 'wet', y = 0) {
    const a = {
      x1: Math.min(x1, x2), z1: Math.min(z1, z2),
      x2: Math.max(x1, x2), z2: Math.max(z1, z2),
      surface, y,
    };
    this.areas.push(a);
    return a;
  }

  addBlockerRect(x1, z1, x2, z2) {
    /* A NaN rect (a prop authored without its width/depth) makes every
       push-out against it nonsense: things inside the room get flung to an
       arbitrary edge. Refuse it loudly instead of corrupting movement. */
    if (![x1, z1, x2, z2].every(Number.isFinite)) {
      console.warn(`walkmesh ${this.name}: ignored blocker with invalid bounds`, x1, z1, x2, z2);
      return { type: 'rect', x1: 0, z1: 0, x2: 0, z2: 0, invalid: true };
    }
    const b = {
      type: 'rect',
      x1: Math.min(x1, x2), z1: Math.min(z1, z2),
      x2: Math.max(x1, x2), z2: Math.max(z1, z2),
    };
    this.blockers.push(b);
    return b;
  }
  addBlockerCircle(x, z, r) {
    const b = { type: 'circle', x, z, r };
    this.blockers.push(b);
    return b;
  }
  /** remove a blocker (e.g. barrel destroyed) */
  removeBlocker(b) {
    const i = this.blockers.indexOf(b);
    if (i >= 0) this.blockers.splice(i, 1);
  }

  isWalkable(x, z, pad = 0) {
    for (const a of this.areas) {
      if (x >= a.x1 - pad && x <= a.x2 + pad && z >= a.z1 - pad && z <= a.z2 + pad) return true;
    }
    return false;
  }

  surfaceAt(x, z) {
    for (const a of this.areas) {
      if (x >= a.x1 && x <= a.x2 && z >= a.z1 && z <= a.z2) return a.surface;
    }
    return 'wet';
  }

  heightAt(x, z) {
    for (const a of this.areas) {
      if (x >= a.x1 && x <= a.x2 && z >= a.z1 && z <= a.z2) return a.y;
    }
    return 0;
  }

  /** push a circle of radius r out of all blockers */
  resolveBlockers(x, z, r) {
    let px = x, pz = z;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const b of this.blockers) {
        if (b.type === 'rect') {
          const res = circleVsRect(px, pz, r, b.x1, b.z1, b.x2, b.z2);
          if (res) { px = res.x; pz = res.z; moved = true; }
        } else {
          const dx = px - b.x, dz = pz - b.z;
          const rr = r + b.r;
          const d2 = dx * dx + dz * dz;
          if (d2 < rr * rr && d2 > 1e-9) {
            const d = Math.sqrt(d2);
            px = b.x + (dx / d) * rr;
            pz = b.z + (dz / d) * rr;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
    return { x: px, z: pz };
  }

  /** can a point see across the walkmesh without hitting a tall blocker? */
  segmentBlocked(x1, z1, x2, z2, ignoreCircles = true) {
    const steps = Math.max(4, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.28));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = x1 + (x2 - x1) * t;
      const z = z1 + (z2 - z1) * t;
      for (const b of this.blockers) {
        if (b.type !== 'rect' || b.low) continue;
        if (x > b.x1 && x < b.x2 && z > b.z1 && z < b.z2) return true;
      }
    }
    return false;
  }

  /**
   * Attempt to move a circle from (x,z) by (dx,dz) with wall sliding.
   * returns final position + whether we actually moved
   */
  move(x, z, dx, dz, r = 0.34) {
    let nx = x + dx, nz = z + dz;
    let hit = false;

    // full move
    if (this.isWalkable(nx, nz, -r * 0.55)) {
      const res = this.resolveBlockers(nx, nz, r);
      nx = res.x; nz = res.z;
      if (!this.isWalkable(nx, nz, -r * 0.55)) { nx = x + dx; nz = z; }
      return { x: clamp(nx, -999, 999), z: nz, hit };
    }

    // slide on X
    hit = true;
    if (this.isWalkable(x + dx, z, -r * 0.55)) {
      const res = this.resolveBlockers(x + dx, z, r);
      if (this.isWalkable(res.x, res.z, -r * 0.55)) return { x: res.x, z: res.z, hit };
    }
    // slide on Z
    if (this.isWalkable(x, z + dz, -r * 0.55)) {
      const res = this.resolveBlockers(x, z + dz, r);
      if (this.isWalkable(res.x, res.z, -r * 0.55)) return { x: res.x, z: res.z, hit };
    }
    return { x, z, hit };
  }
}

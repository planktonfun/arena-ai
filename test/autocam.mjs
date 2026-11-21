// ============================================================
// autocam.mjs — searches camera placements that (a) frame the
// whole activation region at 94%+, (b) sit inside the room shell,
// (c) keep a cinematic downward angle and sane distance.
// Writes a JSON patch the camera file can be regenerated from.
// ============================================================
import * as THREE from '../vendor/three.module.js';
import { ROOMS } from '../src/world/cameraZones.js';
import { writeFileSync } from 'node:fs';

function probePoints(room) {
  const pts = [];
  const push = (x, z) => pts.push([x, z]);
  push(room.spawn.x, room.spawn.z);
  for (const p of room.props || []) if (p.type === 'door') push(p.x, p.z);
  for (const it of room.items || []) push(it.x, it.z);
  for (const [x1, z1, x2, z2] of room.walk) {
    for (let x = x1 + 0.8; x <= x2 - 0.8; x += 1.4) {
      for (let z = z1 + 0.8; z <= z2 - 0.8; z += 1.4) push(x, z);
    }
  }
  return pts;
}

/** room shell bounds from floor + wall props */
function shell(room) {
  let x1 = Infinity, x2 = -Infinity, z1 = Infinity, z2 = -Infinity, h = 5;
  for (const p of room.props || []) {
    if (p.type !== 'floor' && p.type !== 'ceiling') continue;
    x1 = Math.min(x1, p.x - p.w / 2); x2 = Math.max(x2, p.x + p.w / 2);
    z1 = Math.min(z1, p.z - p.d / 2); z2 = Math.max(z2, p.z + p.d / 2);
    if (p.type === 'ceiling') h = p.y;
  }
  for (const [a, b, c, d] of room.walk) {
    x1 = Math.min(x1, a); z1 = Math.min(z1, b);
    x2 = Math.max(x2, c); z2 = Math.max(z2, d);
  }
  return { x1, x2, z1, z2, h: Math.min(h, 6) };
}

/** approximate wall rects so we can reject blocked views */
function wallRects(room) {
  const out = [];
  for (const p of room.props || []) {
    if (p.type === 'wall') {
      out.push({ x1: p.x - p.w / 2, z1: p.z - p.d / 2, x2: p.x + p.w / 2, z2: p.z + p.d / 2, h: p.h });
    }
    if ((p.type === 'bookshelf' || p.type === 'pillarBlock') && p.h === undefined) {
      out.push({ x1: p.x - (p.w || 1) / 2, z1: p.z - (p.d || 1) / 2, x2: p.x + (p.w || 1) / 2, z2: p.z + (p.d || 1) / 2, h: 2.2 });
    }
  }
  return out;
}

const SOLID_TYPES = new Set(['wall', 'bookshelf', 'pillarBlock', 'desk', 'readingTable', 'bench',
  'cellRow', 'vault', 'terminals', 'terminal', 'elevator', 'gurney', 'centrifuge', 'stasisPod',
  'locker', 'car', 'counter', 'shelf', 'crate', 'typewriter', 'itembox', 'pedestal', 'crestWall']);
const DEFAULT_H = { wall: 6, bookshelf: 2.4, pillarBlock: 2.6, desk: 0.95, readingTable: 0.95,
  bench: 0.9, cellRow: 3.2, vault: 3.0, terminal: 1.4, elevator: 2.6, gurney: 1.0,
  centrifuge: 1.2, stasisPod: 2.4, locker: 2.0, car: 1.5, counter: 1.1, shelf: 2.0,
  crate: 0.9, typewriter: 0.9, itembox: 1.0, pedestal: 1.3, crestWall: 3.0 };

function solidsFor(room) {
  const out = [];
  for (const p of room.props || []) {
    if (!SOLID_TYPES.has(p.type)) continue;
    const w = p.w ?? (p.type === 'bookshelf' ? 1.0 : 1.0);
    const d = p.d ?? (p.type === 'bookshelf' ? 6.0 : 1.0);
    out.push({
      x1: p.x - w / 2, z1: p.z - d / 2, x2: p.x + w / 2, z2: p.z + d / 2,
      h: p.h ?? DEFAULT_H[p.type] ?? 1.5,
    });
  }
  return out;
}

function insideSolid(px, pz, py, solids, margin = 0.45) {
  for (const s of solids) {
    if (px > s.x1 - margin && px < s.x2 + margin && pz > s.z1 - margin && pz < s.z2 + margin && py < s.h + 0.2) return true;
  }
  return false;
}

function segBlocked(x1, z1, x2, z2, rects, camY) {
  // sample along the segment; a wall blocks if it is taller than the camera's
  // line-of-sight height at that point
  const steps = 22;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t;
    for (const r of rects) {
      if (x > r.x1 && x < r.x2 && z > r.z1 && z < r.z2) {
        // walls are 4-8m; assume eye line drops from camY to 1.0
        const lineY = camY + (1.0 - camY) * t;
        if (lineY < (r.h ?? 6)) return true;
      }
    }
  }
  return false;
}

const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 200);
const v = new THREE.Vector3();

function scorePlacement(pos, look, fov, pts, bounds, rects) {
  cam.fov = fov; cam.position.copy(pos); cam.lookAt(look);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  let inside = 0, spread = 0;
  for (const [x, z] of pts) {
    v.set(x, 0.95, z).project(cam);
    const ax = Math.abs(v.x), ay = Math.abs(v.y);
    const framed = v.z < 1 && ax < 0.94 && ay < 0.94;
    if (framed) {
      inside++;
      // a framed point still needs an unblocked line of sight
      if (segBlocked(pos.x, pos.z, x, z, rects, pos.y)) inside -= 0.35;
    }
    spread += Math.max(ax, ay);
  }
  const coverage = inside / pts.length;
  const dist = Math.hypot(pos.x - look.x, pos.z - look.z);
  const outX = Math.max(0, bounds.x1 + 0.5 - pos.x) + Math.max(0, pos.x - (bounds.x2 - 0.5));
  const outZ = Math.max(0, bounds.z1 + 0.5 - pos.z) + Math.max(0, pos.z - (bounds.z2 - 0.5));
  if (outX + outZ > 0) return { s: -1e6, coverage };   // camera must stay inside the shell

  // Lexicographic: coverage first (94% is "good enough"), then composition quality.
  // Quality = tight-ish fov, high camera (classic down angle), sensible distance.
  const quality =
    -(fov - 60) * 1.1
    - Math.max(0, 3.8 - pos.y) * 9
    - Math.abs(dist - 8.0) * 1.3;
  const s = (coverage >= 0.90 ? 1000 : coverage * 1111) + quality;
  return { s, coverage };
}

const out = {};
for (const [id, room] of Object.entries(ROOMS)) {
  const bounds = shell(room);
  const pts = probePoints(room);
  const rects = wallRects(room);
  const solids = solidsFor(room);
  out[id] = [];
  for (const c of room.cameras) {
    const r = c.region;
    const own = pts.filter(([x, z]) => x >= r.x1 - 0.01 && x <= r.x2 + 0.01 && z >= r.z1 - 0.01 && z <= r.z2 + 0.01);
    const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
    const rx = (r.x2 - r.x1) / 2, rz = (r.z2 - r.z1) / 2;
    const radius = Math.hypot(rx, rz);

    let best = { s: -1e9 };

    // Candidate ring around the zone plus the four shell corners, filtered so a
    // lens can never end up inside a solid prop or pressed against a tall one.
    // grid over the shell interior — works for big halls and tiny safe rooms
    const cands = [];
    for (let px = bounds.x1 + 0.8; px <= bounds.x2 - 0.8; px += 1.15) {
      for (let pz = bounds.z1 + 0.8; pz <= bounds.z2 - 0.8; pz += 1.15) cands.push([px, pz]);
    }

    for (const [px, pz] of cands) {
      if (px < bounds.x1 + 0.7 || px > bounds.x2 - 0.7) continue;
      if (pz < bounds.z1 + 0.7 || pz > bounds.z2 - 0.7) continue;
      for (const py of [3.0, 3.4, 3.8, 4.2, 4.6, 5.0, 5.4, 5.8]) {
        if (py > bounds.h - 0.35) continue;
        if (insideSolid(px, pz, py, solids)) continue;
        // reject lenses jammed against a tall prop
        let near = 0;
        for (const sd of solids) {
          const nx = Math.max(sd.x1, Math.min(px, sd.x2)), nz = Math.max(sd.z1, Math.min(pz, sd.z2));
          if (sd.h > py - 0.6 && Math.hypot(px - nx, pz - nz) < 1.3) { near = 1; break; }
        }
        if (near) continue;
        for (const fov of [62, 66, 70, 74, 78]) {
          for (const back of [0, 0.3]) {
            const look = new THREE.Vector3(cx - (px - cx) * back, 1.05, cz - (pz - cz) * back);
            const { s, coverage } = scorePlacement(
              new THREE.Vector3(px, py, pz), look, fov, own, bounds, rects);
            if (s > best.s) best = { s, coverage, pos: [px, py, pz], look: [look.x, look.y, look.z], fov };
          }
        }
      }
    }
    if (!best.pos) { best = { pos: c.pos, look: c.look, fov: c.fov, coverage: 0 }; }
    out[id].push({
      id: c.id, region: c.region,
      pos: best.pos.map(n => +n.toFixed(2)),
      look: best.look.map(n => +n.toFixed(2)),
      fov: best.fov,
      coverage: +(best.coverage * 100).toFixed(0),
    });
    console.log(`${id.padEnd(14)} ${c.id.padEnd(7)} ${(best.coverage * 100).toFixed(0)}%  pos=${JSON.stringify(best.pos.map(n => +n.toFixed(1)))} fov=${best.fov}`);
  }
}
writeFileSync('test/cams-tuning.json', JSON.stringify(out, null, 2));
console.log('wrote test/cams-tuning.json');

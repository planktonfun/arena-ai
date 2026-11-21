// static camera coverage checker — no browser needed
import * as THREE from '../vendor/three.module.js';
import { ROOMS } from '../src/world/cameraZones.js';

const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 200);

function probesFor(room) {
  const pts = [];
  const push = (x, z, label) => pts.push({ x, z, label });
  push(room.spawn.x, room.spawn.z, 'spawn');
  for (const p of room.props || []) {
    if (p.type === 'door') push(p.x, p.z, 'door:' + p.id);
  }
  for (const it of room.items || []) push(it.x, it.z, 'item:' + it.kind);
  for (const [x1, z1, x2, z2] of room.walk) {
    for (let x = x1 + 1; x <= x2 - 1; x += 1.5) {
      for (let z = z1 + 1; z <= z2 - 1; z += 1.5) push(x, z, 'walk');
    }
  }
  return pts;
}

let bad = 0;
for (const [id, room] of Object.entries(ROOMS)) {
  const pts = probesFor(room);
  for (const c of room.cameras) {
    cam.fov = c.fov; cam.position.set(...c.pos);
    cam.lookAt(new THREE.Vector3(...c.look));
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const r = c.region;
    const own = pts.filter(p => p.x >= r.x1 && p.x <= r.x2 && p.z >= r.z1 && p.z <= r.z2);
    let cover = 0, worst = null, worstD = 0;
    for (const p of own) {
      const v = new THREE.Vector3(p.x, 0.95, p.z).project(cam);
      const ok = v.z < 1 && Math.abs(v.x) < 0.93 && Math.abs(v.y) < 0.93;
      if (ok) cover++;
      const off = Math.max(Math.abs(v.x), Math.abs(v.y));
      if (!ok && off > worstD) { worstD = off; worst = p; }
    }
    const pct = (cover / Math.max(1, own.length) * 100).toFixed(0);
    const flag = Number(pct) < 70 ? '  <<< LOW' : '';
    if (flag) bad++;
    console.log(`${id.padEnd(14)} ${c.id.padEnd(7)} cover ${String(pct).padStart(3)}%  n=${own.length}  worst=${worst ? worst.label + '@' + worst.x.toFixed(1) + ',' + worst.z.toFixed(1) : '-'}${flag}`);
  }
}
console.log(bad ? `${bad} cameras below 70% static coverage` : 'all cameras OK (static framing)');
console.log('note: runtime look-correction keeps the player in frame below 100% static coverage;');
console.log('      node test/visibility.mjs is the authoritative check.');

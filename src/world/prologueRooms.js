// ============================================================
// prologueRooms.js — HOLLOW CREEK prologue maps
//
// An original opening chapter: Deputy Nora Hale and trucker Wes
// Calloway reach the river town of Hollow Creek separately, meet in
// an all-night laundromat as the dead arrive, and are split up on the
// drawbridge into town. Both head for the county sheriff's building.
//
//   [ROUTE 9 — COUNTY LINE] → [SUDS & SPIN LAUNDROMAT]
//                 (drive)  ↓
//   [HOLLOW CREEK BRIDGE] → [FRONT STREET] → sheriff's building
//
// Same data contract as cameraZones.js ROOMS. `spawns` replaces the
// shared SPAWNS table for these rooms (see resolveSpawn).
// ============================================================

const PI = Math.PI;

export const PROLOGUE_ROOMS = {

  /* ==========================================================
     ROUTE 9 — the county line, 11:48 PM. Nobody on the road.
     Road runs east–west; the laundromat sits on the north side.
     ========================================================== */
  pr_route9: {
    id: 'pr_route9',
    name: 'ROUTE 9 — HOLLOW CREEK LIMITS',
    wing: 'PROLOGUE',
    prologue: true,
    objective: 'The laundromat lights are on. Someone may still be awake.',
    ambience: 'corridor',
    sky: 'night',
    fog: { color: 0x141c24, near: 14, far: 52 },
    ambient: { color: 0x8a98b0, intensity: 5.4 },
    hemi: { sky: 0x7a8cb0, ground: 0x2c2822, intensity: 3.6 },
    sun: { color: 0xb0c4e0, intensity: 1.8, pos: [-8, 14, 10] },
    spawn: { x: -5.6, z: 0.4, yaw: PI },
    spawns: {
      _default: { x: -5.6, z: 0.4, yaw: PI },
      from_laundromat: { x: 2.0, z: -3.6, yaw: 0 },
    },
    walk: [[-14, -6, 12, 6, 'wet']],
    cameras: [
      { id: 'r9_w', region: { x1: -14, z1: -6, x2: -4, z2: 6 }, pos: [-1.6, 4.6, 6.4], look: [-9, 0.9, -0.5], fov: 72 },
      { id: 'r9_c', region: { x1: -4, z1: -6, x2: 5, z2: 6 }, pos: [-6.5, 4.8, 6.6], look: [1.8, 1.0, -3.0], fov: 68 },
      { id: 'r9_e', region: { x1: 5, z1: -6, x2: 12, z2: 6 }, pos: [3.0, 4.4, -4.9], look: [9.5, 0.9, 2.0], fov: 74 },
    ],
    props: [
      // two-lane road with the sidewalk and storefront along its north edge
      { type: 'floor', x: 0, z: 2.0, w: 80, d: 8.2, mat: 'asphalt' },
      { type: 'floor', x: 0, z: -4.1, w: 80, d: 4.0, mat: 'sidewalk' },
      { type: 'floor', x: 0, z: 14, w: 80, d: 16, mat: 'concrete', y: -0.04 },
      { type: 'wall', x: 0, z: -6.5, w: 80, h: 4.6, d: 0.8, mat: 'brick' },
      { type: 'neonSign', x: 2.0, y: 3.5, z: -6.05, w: 3.6, text: 'SUDS & SPIN\nOPEN 24 HRS', color: '#7ff0ff', font: 22 },
      { type: 'neonSign', x: -9.0, y: 2.2, z: -6.05, w: 2.8, text: 'HOLLOW CREEK\nPOP. 4,120', color: '#e8e2c8', bg: '#203a2a', lit: false, font: 22 },
      { type: 'boardedWindow', x: -2.2, z: -6.0, w: 1.8, d: 0.2 },
      { type: 'boardedWindow', x: 6.2, z: -6.0, w: 1.8, d: 0.2 },
      { type: 'door', id: 'to_laundromat', x: 2.0, z: -6.1, yaw: 0, mat: 'wood', label: 'SUDS & SPIN LAUNDROMAT', to: { room: 'pr_laundromat', spawn: 'from_street' } },
      // a hedge-line of debris along the south verge keeps the road a corridor
      { type: 'wall', x: -1, z: 6.6, w: 30, h: 0.9, d: 0.5, mat: 'concrete' },
      { type: 'wall', x: -14.4, z: 0, w: 0.5, h: 0.9, d: 13, mat: 'concrete' },
      { type: 'wall', x: 12.4, z: 0, w: 0.5, h: 0.9, d: 13, mat: 'concrete' },
      { type: 'lamp', x: -10.5, z: -2.4 },
      { type: 'lamp', x: 0.5, z: -2.4, broken: true },
      { type: 'lamp', x: 9.0, z: -2.4 },
      { type: 'car', x: -11.2, z: 4.4, yaw: 1.7, burning: false },
      { type: 'dumpster', x: -12.6, z: -4.6, yaw: 0 },
      { type: 'debris', x: -3.0, z: 4.8 },
      { type: 'debris', x: 6.0, z: -4.0 },
      { type: 'blood', x: 7.8, z: 2.6, rot: 0.6 },
      { type: 'graffiti', x: -6.0, z: -6.0 },
      { type: 'crate', x: 10.8, z: -4.8 },
    ],
    items: [
      { kind: 'handgun_ammo', x: -12.0, z: -3.6 },
      { kind: 'green_herb', x: 10.6, z: -3.4 },
    ],
    enemies: [
      // the only thing moving on Route 9 — far end of the road
      { type: 'zombie', x: 10.6, z: 1.0, yaw: -PI / 2, variant: 4 },
    ],
    trigger: null,
  },

  /* ==========================================================
     SUDS & SPIN — the meeting. Washers west, dryers east,
     the counter at the back where Wes is hiding.
     ========================================================== */
  pr_laundromat: {
    id: 'pr_laundromat',
    name: 'SUDS & SPIN LAUNDROMAT',
    wing: 'PROLOGUE',
    prologue: true,
    objective: 'Find whoever left the lights on.',
    ambience: 'save',
    sky: 'none',
    fog: { color: 0x1e2a2c, near: 12, far: 30 },
    ambient: { color: 0xb8d8d4, intensity: 2.4 },
    hemi: { sky: 0xc8e4e0, ground: 0x3a3a34, intensity: 1.8 },
    sun: { color: 0xd8f0ee, intensity: 1.0, pos: [0, 9, 2] },
    spawn: { x: 0, z: 3.3, yaw: PI },
    spawns: {
      _default: { x: 0, z: 3.3, yaw: PI },
      from_street: { x: 0, z: 3.3, yaw: PI },
    },
    walk: [[-6, -4.6, 6, 4.6, 'stone']],
    cameras: [
      { id: 'lm_front', region: { x1: -6, z1: 0, x2: 6, z2: 4.6 }, pos: [-4.6, 3.9, -3.6], look: [0.6, 0.9, 2.4], fov: 78 },
      { id: 'lm_back', region: { x1: -6, z1: -4.6, x2: 6, z2: 0 }, pos: [4.8, 3.9, 4.0], look: [-0.6, 0.9, -1.8], fov: 76 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 12.4, d: 9.6, mat: 'tile' },
      { type: 'wall', x: 0, z: -5.1, w: 13, h: 4, d: 0.6, mat: 'panel' },
      { type: 'wall', x: -6.3, z: 0, w: 0.6, h: 4, d: 10.6, mat: 'panel' },
      { type: 'wall', x: 6.3, z: 0, w: 0.6, h: 4, d: 10.6, mat: 'panel' },
      { type: 'wall', x: 0, z: 5.1, w: 13, h: 4, d: 0.6, mat: 'brick' },
      { type: 'ceiling', x: 0, z: 0, w: 13, d: 10.6, y: 3.8 },
      { type: 'door', id: 'to_street', x: 0, z: 4.75, yaw: PI, mat: 'wood', label: 'ROUTE 9', to: { room: 'pr_route9', spawn: 'from_laundromat' }, lock: { flag: 'pr_wave_clear' } },
      { type: 'boardedWindow', x: -3.6, z: 4.8, w: 1.8, d: 0.2 },
      { type: 'boardedWindow', x: 3.6, z: 4.8, w: 1.8, d: 0.2 },
      // washers along the west wall
      { type: 'washer', x: -5.5, z: -3.0, yaw: PI / 2 },
      { type: 'washer', x: -5.5, z: -2.0, yaw: PI / 2 },
      { type: 'washer', x: -5.5, z: -1.0, yaw: PI / 2 },
      { type: 'washer', x: -5.5, z: 0.0, yaw: PI / 2 },
      { type: 'washer', x: -5.5, z: 1.0, yaw: PI / 2 },
      { type: 'washer', x: -5.5, z: 2.0, yaw: PI / 2 },
      // stacked dryers along the east wall
      { type: 'washer', x: 5.5, z: -1.8, yaw: -PI / 2, stack: 2, tint: 0xc8c4b6 },
      { type: 'washer', x: 5.5, z: -0.8, yaw: -PI / 2, stack: 2, tint: 0xc8c4b6 },
      { type: 'washer', x: 5.5, z: 0.2, yaw: -PI / 2, stack: 2, tint: 0xc8c4b6 },
      { type: 'washer', x: 5.5, z: 1.2, yaw: -PI / 2, stack: 2, tint: 0xc8c4b6 },
      { type: 'washer', x: 5.5, z: 2.2, yaw: -PI / 2, stack: 2, tint: 0xc8c4b6 },
      // folding table and the attendant's counter
      { type: 'readingTable', x: 0, z: 0.6, yaw: 0 },
      { type: 'counter', x: 0.6, z: -3.4, w: 4.4, d: 0.8, h: 1.05 },
      { type: 'bench', x: -2.6, z: 3.6, yaw: 0 },
      { type: 'neonSign', x: 0.6, y: 2.7, z: -4.75, w: 2.4, text: 'NO OVERNIGHT\nLOITERING', color: '#f0d27a', font: 20, lightI: 1.0 },
      { type: 'lamp', x: -2.6, z: -1.0, indoor: true },
      { type: 'lamp', x: 2.6, z: 1.6, indoor: true },
      { type: 'blood', x: 4.2, z: -3.6, rot: 2.2 },
    ],
    items: [
      { kind: 'handgun_ammo', x: -4.4, z: 3.6 },
      { kind: 'green_herb', x: 4.4, z: 3.8 },
    ],
    enemies: [],
    trigger: null,
  },

  /* ==========================================================
     HOLLOW CREEK BRIDGE — the drawbridge into town.
     The span hinges at z = ±6. South (z > 0) is the road back
     out of town; north (z < 0) is Hollow Creek. After the crash
     only the north half is walkable.
     ========================================================== */
  pr_bridge: {
    id: 'pr_bridge',
    name: 'HOLLOW CREEK BRIDGE',
    wing: 'PROLOGUE',
    prologue: true,
    objective: 'Get off the bridge. Front Street leads to the sheriff\'s building.',
    ambience: 'corridor',
    sky: 'night',
    fog: { color: 0x182028, near: 18, far: 70 },
    ambient: { color: 0x8a98b0, intensity: 5.0 },
    hemi: { sky: 0x7a8cb0, ground: 0x30201a, intensity: 3.4 },
    sun: { color: 0xb0c4e0, intensity: 1.6, pos: [10, 14, -8] },
    spawn: { x: 0, z: -9.0, yaw: PI },
    spawns: {
      _default: { x: 0, z: -9.0, yaw: PI },
      from_street: { x: 0, z: -27.0, yaw: 0 },
    },
    walk: [[-3.4, -29, 3.4, -7.0, 'wet']],
    cameras: [
      { id: 'br_gap', region: { x1: -3.4, z1: -18, x2: 3.4, z2: -7 }, pos: [2.8, 4.6, -23.5], look: [0, 1.0, -9.5], fov: 62 },
      { id: 'br_far', region: { x1: -3.4, z1: -29, x2: 3.4, z2: -18 }, pos: [-2.6, 4.4, -9.0], look: [0, 1.0, -25], fov: 66 },
    ],
    props: [
      // fixed approach decks either side of the moving span
      { type: 'floor', x: 0, z: -18.5, w: 7.6, d: 25, mat: 'asphalt' },
      { type: 'floor', x: 0, z: 46, w: 7.6, d: 80, mat: 'asphalt' },
      { type: 'water', x: 0, z: 0, w: 140, d: 140, y: -5 },
      // parapets
      { type: 'wall', x: -3.9, z: -18.5, w: 0.4, h: 1.1, d: 25, mat: 'concrete' },
      { type: 'wall', x: 3.9, z: -18.5, w: 0.4, h: 1.1, d: 25, mat: 'concrete' },
      { type: 'wall', x: -3.9, z: 46, w: 0.4, h: 1.1, d: 80, mat: 'concrete' },
      { type: 'wall', x: 3.9, z: 46, w: 0.4, h: 1.1, d: 80, mat: 'concrete' },
      // bridge-tender houses at each hinge
      { type: 'wall', x: -5.4, z: -7.6, w: 2.4, h: 4.2, d: 2.4, mat: 'concrete' },
      { type: 'wall', x: 5.4, z: -7.6, w: 2.4, h: 4.2, d: 2.4, mat: 'concrete' },
      { type: 'wall', x: -5.4, z: 7.6, w: 2.4, h: 4.2, d: 2.4, mat: 'concrete' },
      { type: 'wall', x: 5.4, z: 7.6, w: 2.4, h: 4.2, d: 2.4, mat: 'concrete' },
      { type: 'neonSign', x: 0, y: 4.6, z: -29.6, w: 4.4, text: 'WELCOME TO\nHOLLOW CREEK', color: '#e8e2c8', bg: '#203a2a', lit: false, font: 22, yaw: 0 },
      { type: 'lamp', x: -3.4, z: -14 },
      { type: 'lamp', x: -3.4, z: -24, broken: true },
      { type: 'lamp', x: -3.4, z: 14 },
      { type: 'lamp', x: 3.4, z: 28 },
      { type: 'lamp', x: 3.4, z: -18 },
      { type: 'debris', x: 1.6, z: -12.0 },
      { type: 'blood', x: -1.2, z: -20.0, rot: 1.2 },
      { type: 'door', id: 'to_front_street', x: 0, z: -29.0, yaw: 0, mat: 'metal', label: 'FRONT STREET', to: { room: 'pr_front_street', spawn: 'from_bridge' }, width: 3.4 },
      { type: 'wall', x: 0, z: -29.6, w: 7.6, h: 3.2, d: 0.5, mat: 'brick' },
    ],
    items: [
      { kind: 'handgun_ammo', x: 2.6, z: -16.0 },
    ],
    enemies: [
      { type: 'zombie', x: -1.6, z: -23.0, yaw: 0, if: 'pr_bridge_crashed' },
      { type: 'zombie', x: 1.8, z: -26.0, yaw: 0, if: 'pr_bridge_crashed' },
    ],
    trigger: null,
  },

  /* ==========================================================
     FRONT STREET — the walk to the sheriff's building.
     Player enters from the bridge at the south end.
     ========================================================== */
  pr_front_street: {
    id: 'pr_front_street',
    name: 'FRONT STREET — HOLLOW CREEK',
    wing: 'PROLOGUE',
    prologue: true,
    objective: 'The county sheriff\'s building is at the end of Front Street.',
    ambience: 'corridor',
    sky: 'night',
    fog: { color: 0x1e1a16, near: 14, far: 50 },
    ambient: { color: 0xa8988a, intensity: 5.0 },
    hemi: { sky: 0x8a8aa0, ground: 0x3a2a1c, intensity: 3.4 },
    sun: { color: 0xffb070, intensity: 1.6, pos: [6, 12, 10] },
    spawn: { x: 0, z: 14.2, yaw: PI },
    spawns: {
      _default: { x: 0, z: 14.2, yaw: PI },
      from_bridge: { x: 0, z: 14.2, yaw: PI },
    },
    walk: [[-6.6, -15.6, 6.6, 16, 'wet']],
    cameras: [
      { id: 'fs_s', region: { x1: -6.6, z1: 5, x2: 6.6, z2: 16 }, pos: [-5.4, 5.2, 15.6], look: [1.5, 1.0, 6.0], fov: 72 },
      { id: 'fs_m', region: { x1: -6.6, z1: -5, x2: 6.6, z2: 5 }, pos: [5.4, 5.6, 8.0], look: [-1.0, 1.0, -1.5], fov: 72 },
      { id: 'fs_n', region: { x1: -6.6, z1: -15.6, x2: 6.6, z2: -5 }, pos: [-5.2, 5.0, -2.4], look: [1.0, 1.6, -12.5], fov: 72 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 14, d: 33, mat: 'asphalt' },
      { type: 'floor', x: -5.6, z: 0, w: 2.2, d: 33, mat: 'sidewalk', y: 0.03 },
      { type: 'floor', x: 5.6, z: 0, w: 2.2, d: 33, mat: 'sidewalk', y: 0.03 },
      // storefront rows
      { type: 'wall', x: -7.3, z: 0, w: 0.8, h: 7, d: 34, mat: 'brick' },
      { type: 'wall', x: 7.3, z: 0, w: 0.8, h: 7, d: 34, mat: 'window' },
      { type: 'wall', x: 0, z: 16.6, w: 15, h: 3.2, d: 0.6, mat: 'brick' },
      { type: 'door', id: 'to_bridge', x: 0, z: 16.25, yaw: PI, mat: 'metal', label: 'HOLLOW CREEK BRIDGE', to: { room: 'pr_bridge', spawn: 'from_street' }, width: 3.4 },
      { type: 'neonSign', x: -6.85, y: 3.2, z: 6.0, w: 3.0, text: 'HARLAN DRUG', color: '#ff7a4a', yaw: PI / 2, font: 28 },
      { type: 'neonSign', x: 6.85, y: 3.2, z: -2.0, w: 3.0, text: 'CREEKSIDE DINER', color: '#7affb0', yaw: -PI / 2, font: 22, light: false },
      // the sheriff's building closes the north end
      { type: 'wall', x: 0, z: -16.4, w: 15, h: 8, d: 0.8, mat: 'concrete' },
      { type: 'column', x: -2.2, z: -15.4 },
      { type: 'column', x: 2.2, z: -15.4 },
      { type: 'neonSign', x: 0, y: 4.6, z: -15.95, w: 5.2, text: 'HOLLOW CREEK COUNTY\nSHERIFF', color: '#e8dcae', bg: '#2a2a26', lit: false, font: 20 },
      { type: 'door', id: 'to_sheriff', x: 0, z: -15.9, yaw: 0, mat: 'wood', label: 'COUNTY SHERIFF', to: { room: 'pr_end', cinematic: 'prologue_end' } },
      // the street
      { type: 'car', x: -3.4, z: 9.0, yaw: 0.25, burning: true },
      { type: 'car', x: 3.6, z: 2.0, yaw: -0.5, burning: false },
      { type: 'vehicle', kind: 'cruiser', x: -3.6, z: -9.6, yaw: 0.6, lightsOn: true },
      { type: 'barricade', x: 2.6, z: -8.4, yaw: 0.2 },
      { type: 'debris', x: 0.6, z: 5.6 },
      { type: 'debris', x: -1.8, z: -4.0 },
      { type: 'rubble', x: 5.2, z: 12.0 },
      { type: 'blood', x: 1.0, z: -1.0, rot: 0.4 },
      { type: 'blood', x: -2.0, z: -12.6, rot: 2.6 },
      { type: 'lamp', x: -5.8, z: 12.0 },
      { type: 'lamp', x: 5.8, z: 0.0 },
      { type: 'lamp', x: -5.8, z: -11.0 },
    ],
    items: [
      { kind: 'handgun_ammo', x: 5.6, z: 14.4 },
      { kind: 'green_herb', x: -5.8, z: -2.4 },
      { kind: 'handgun_ammo', x: 5.4, z: -13.2 },
    ],
    enemies: [
      { type: 'zombie', x: 2.0, z: 7.0, yaw: 2.6 },
      { type: 'zombie', x: -2.4, z: -1.0, yaw: 0.4 },
      { type: 'zombie', x: 3.0, z: -6.0, yaw: -2.2 },
      { type: 'zombie', x: -1.0, z: -12.4, yaw: 0.0 },
    ],
    trigger: null,
  },
};

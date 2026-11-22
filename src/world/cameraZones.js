// ============================================================
// cameraZones.js — R.P.D. room definitions + fixed-camera director
//
// Every ROOM declares an ordered list of camera presets. Each preset
// owns an XZ activation region; crossing into a new region performs a
// PS1 hard cut. All cameras are placed INSIDE the room shell so walls
// never swallow the frame.
//
// Layout (grid coords are metres, X east, Z south→north, Y up):
//
//        2F   [S.T.A.R.S. OFFICE]      [LIBRARY]
//                     |                    |
//        1F   [WEST CORRIDOR] -- [MAIN HALL] -- [EAST CORRIDOR]
//              |        |            |
//          [OPERATIONS][DARK ROOM]    |
//         B1                        [JAIL] --- [PARKING]
//                                            |
//         B2                              [LAB]
// ============================================================
import * as THREE from 'three';
import { clamp, damp } from '../core/utils.js';
import { PROLOGUE_ROOMS } from './prologueRooms.js';

export class CameraDirector {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(52, 4 / 3, 0.12, 130);
    this.camera.position.set(0, 4, 9);
    this.current = null;
    this.zone = null;
    this.shake = 0;
    this.shakeDecay = 3.4;
    this._lookAt = new THREE.Vector3();
    this._basePos = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._probe = new THREE.Vector3();
    this._toPlayer = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._frameCheck = new THREE.Vector3();
    this._savedLook = new THREE.Vector3();
    this.lookBias = 0;
    this.transition = null;
    this.locked = false;
    this.fovKick = 0;
    this.targetFov = 52;
  }

  enterZone(zone, playerPos, forceId = null) {
    this.zone = zone;
    this.current = null;
    this.transition = null;
    const preset = forceId
      ? zone.cameras.find((c) => c.id === forceId) || zone.cameras[0]
      : this.pickPreset(zone, playerPos) || zone.cameras[0];
    this.applyPreset(preset, true);
  }

  /**
   * Is the player actually inside this preset's frustum?
   *
   * Regions are authored rectangles on the FLOOR, and a shot tuned to a region
   * can still fail to contain a player standing at its edge — especially near a
   * wall, where the character ends up behind the frame line. Choosing purely by
   * region therefore loses the player, which is the one thing a fixed camera in
   * a horror game must never do.
   *
   * Cheap: one matrix build and one projection. Cached per preset id.
   */
  framesPlayer(c, x, z, margin = 0.92) {
    if (!this._probeCam) {
      this._probeCam = new THREE.PerspectiveCamera(52, 4 / 3, 0.1, 200);
      this._probeV = new THREE.Vector3();
    }
    const cam = this._probeCam;
    cam.fov = c.fov ?? 52;
    cam.aspect = this.camera.aspect || 4 / 3;
    cam.position.fromArray(c.pos);
    cam.updateProjectionMatrix();
    cam.lookAt(c.look[0], c.look[1], c.look[2]);
    cam.updateMatrixWorld(true);
    this._probeV.set(x, 1.1, z).project(cam);
    const v = this._probeV;
    return Math.abs(v.x) <= margin && Math.abs(v.y) <= margin && v.z < 1;
  }

  pickPreset(zone, p) {
    if (!zone || !zone.cameras) return null;
    let best = null, bestScore = -Infinity;
    let fallback = null, fallbackD = Infinity;
    for (const c of zone.cameras) {
      if (!c.region) return zone.cameras[0];
      const r = c.region;
      const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
      const d = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
      if (d < fallbackD) { fallbackD = d; fallback = c; }
      if (p.x < r.x1 || p.x > r.x2 || p.z < r.z1 || p.z > r.z2) continue;
      /* Nearest centre wins, not smallest area. Overlapping strips (a doorway
         shot laid over a room-wide one) then behave predictably: you get the
         doorway shot near the door and the room shot everywhere else. */
      if (-d > bestScore) { bestScore = -d; best = c; }
    }
    // no region claims the player (corner gaps): use the nearest region's camera
    const chosen = best || fallback;

    /* ---- never lose the player ----
       If the region's shot does not actually contain them, look for one that
       does. Staying on the current shot when it still works prevents the view
       flickering between two presets that both see the same spot. */
    if (chosen && !this.framesPlayer(chosen, p.x, p.z)) {
      const current = zone.cameras.find((c) => c.id === this.current);
      if (current && this.framesPlayer(current, p.x, p.z)) return current;
      let alt = null, altBest = -Infinity;
      for (const c of zone.cameras) {
        if (c === chosen) continue;
        if (!this.framesPlayer(c, p.x, p.z, 0.86)) continue;
        // prefer the one with the player nearest the middle of the frame
        const cam = this._probeCam;
        const v = this._probeV;
        const off = Math.max(Math.abs(v.x), Math.abs(v.y));
        const score = -off;
        if (score > altBest) { altBest = score; alt = c; }
      }
      if (alt) return alt;
    }
    return chosen;
  }

  applyPreset(preset, instant = false) {
    if (!preset) return;
    this.current = preset.id;
    this.lookBias = 0;
    this._basePos.fromArray(preset.pos);
    this._lookAt.fromArray(preset.look);
    /* A new preset is a new SHOT: new position AND new angle, applied as one
       hard cut. This flag is what tells update() to re-aim once. Without it the
       camera moved to the new corner and kept the old orientation — the cut
       looked like the world sliding sideways under a static view. */
    this._needsAim = true;
    this.targetFov = preset.fov ?? 52;
    this.camera.fov = this.targetFov;
    this.camera.updateProjectionMatrix();
    // RE2 language: every preset change is a HARD CUT. No sliding the camera
    // between marks, no easing the view across the room.
    this.transition = null;
    this.camera.position.copy(this._basePos);
    this.camera.lookAt(this._lookAt);
  }

  cut(id, zone = this.zone) {
    const p = zone?.cameras.find((c) => c.id === id);
    if (p) this.applyPreset(p, true);
  }

  addShake(a = 0.4) { this.shake = Math.min(1.7, this.shake + a); }

  update(playerPos, dt) {
    if (!this.zone) return;
    if (!this.locked) {
      const found = this.pickPreset(this.zone, playerPos);
      if (found && found.id !== this.current) this.applyPreset(found, false);
    }

    // Hard-locked position: the camera never slides between presets.
    this.camera.position.copy(this._basePos);

    /* ---- NO LIVETRACKING. NONE. ----------------------------------------
       There used to be a "keep the player in frame" block here: measure the
       angle to the player, and if they had drifted outside the frustum, ease
       the look target toward them. It seemed harmless — it only engaged when
       the player was off-screen — but it meant the camera was CONTINUOUSLY
       ROTATING whenever you walked near the edge of a preset's coverage. The
       view swung to follow you, which is exactly the free-camera feel RE2's
       fixed shots do not have. Reported twice; this is the cause.

       A fixed camera's whole character comes from the angle being a decision
       someone made, not a value that tracks you. If you walk out of a preset's
       frame, the correct response is to be out of frame — or for the zone to
       hand over to a different preset with a hard cut, which `pickPreset`
       above already handles. It is never to slowly rotate.

       The camera is pinned to its preset. Full stop. `lookAt` below is
       evaluated against a target that only changes on a hard cut (or shake). */

    /* Between cuts the orientation must not change AT ALL. Re-running lookAt
       every frame with the same target is harmless in value but leaves the
       quaternion being recomputed 60 times a second; worse, the shake below is
       the one legitimate reason to move the target, and when the shake decays
       to zero the view must land back EXACTLY on the preset rather than
       near-enough. So: only re-aim when there is genuinely something to aim
       at, and restore the authored orientation when the shake ends. */
    /* Re-aim exactly once per shot. A cut changes `_lookAt`, so the new angle
       must be applied; between cuts nothing re-aims, which is what keeps the
       view pinned. (This replaces an unconditional lookAt-every-frame, which
       re-computed the orientation 60 times a second.) */
    if (this._needsAim) {
      this._needsAim = false;
      this.camera.lookAt(this._lookAt);
    }

    // the look target: the authored one, offset only while a shake is running
    const look = this._tmp.copy(this._lookAt);

    if (this.shake > 0.0005) {
      this.shake = Math.max(0, this.shake - this.shakeDecay * dt);
      const sh = this.shake * this.shake;
      look.x += (Math.random() - 0.5) * sh * 0.8;
      look.y += (Math.random() - 0.5) * sh * 0.6;
      look.z += (Math.random() - 0.5) * sh * 0.8;
      this.camera.lookAt(look);
      this._aimedByShake = true;
    } else if (this._aimedByShake) {
      // the shake is over — snap back to the exact authored angle
      this._aimedByShake = false;
      this.camera.lookAt(this._lookAt);
    }

    if (this.fovKick !== 0) {
      this.fovKick = damp(this.fovKick, 0, 8, dt);
      this.camera.fov = this.targetFov + this.fovKick;
      this.camera.updateProjectionMatrix();
    }
  }

  resize(aspect) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
}

/* ============================================================
   ROOMS
   ------------------------------------------------------------
   props[]    : see zoneBuilder.js for the full type list
   items[]    : {kind, x, z, y?, if?}  — `if` = scenario flag gate
   enemies[]  : {type, x, z, yaw?, if?}
   doors[]    : {id, x, z, yaw, label, to:{room, spawn}, lock?}
   lock       : {key:'spade_key'} or {flag:'vault_open'} etc.
   ============================================================ */

export const ROOMS = {

  /* ==========================================================
     1F — MAIN HALL (the hub)
     ========================================================== */
  // A quiet first room gives new arrivals a safe place to learn the controls.
  checkpoint: {
    id: 'checkpoint', name: 'R.P.D. ENTRANCE CHECKPOINT', wing: '1F ENTRANCE',
    ambience: 'save', sky: 'none',
    fog: { color: 0x373735, near: 15, far: 35 },
    ambient: { color: 0xbfb9a4, intensity: 2.6 },
    hemi: { sky: 0xc3d1d2, ground: 0x51483d, intensity: 1.8 },
    sun: { color: 0xffddad, intensity: 1.4, pos: [0, 9, 4] },
    spawn: { x: 0, z: 3.8, yaw: Math.PI },
    walk: [[-5, -5.5, 5, 5.5, 'stone']],
    cameras: [
      { id: 'check_front', region: { x1: -5, z1: 0, x2: 5, z2: 5.5 }, pos: [-4.2, 4.2, 4.8], look: [0, 0.9, 1.0], fov: 80 },
      { id: 'check_exit', region: { x1: -5, z1: -5.5, x2: 5, z2: 0 }, pos: [4.4, 4.3, 3.9], look: [0, 0.9, -2.7], fov: 75 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 10.4, d: 11.4, mat: 'marble' },
      { type: 'wall', x: 0, z: -5.8, w: 11, h: 5, d: 0.6, mat: 'panel' },
      { type: 'wall', x: -5.3, z: 0, w: 0.6, h: 5, d: 12, mat: 'panel' },
      { type: 'wall', x: 5.3, z: 0, w: 0.6, h: 5, d: 12, mat: 'panel' },
      { type: 'wall', x: 0, z: 5.8, w: 11, h: 5, d: 0.6, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 11, d: 12, y: 4.8 },
      { type: 'rug', x: 0, z: 0, w: 4.0, d: 6.5, mat: 'rug_red' },
      { type: 'desk', x: 3.4, z: 0.0, w: 2.0, d: 0.9, yaw: 0 },
      { type: 'bench', x: -3.3, z: 1.2, yaw: Math.PI / 2 },
      { type: 'lamp', x: 3.7, z: -2.8, indoor: true, warm: true },
      { type: 'lamp', x: -3.7, z: 3.0, indoor: true },
      { type: 'guide_npc', id: 'officer_morgan', x: 1.3, z: 2.2, yaw: 0 },
      { type: 'door', id: 'checkpoint_to_hall', x: 0, z: -5.45, yaw: 0, mat: 'wood', label: 'MAIN HALL', to: { room: 'main_hall', spawn: 'from_checkpoint' } },
    ],
    items: [], enemies: [], trigger: null,
  },

  main_hall: {
    id: 'main_hall',
    name: 'R.P.D. MAIN HALL',
    wing: '1F CENTRE',
    objective: 'Three medallions. One of them is already missing.',
    ambience: 'hall',
    sky: 'none',
    fog: { color: 0x4a4038, near: 20, far: 60 },
    ambient: { color: 0xc0b09a, intensity: 3.3 },
    hemi: { sky: 0xd8c8ae, ground: 0x584c3e, intensity: 2.4 },
    sun: { color: 0xffe0b0, intensity: 2.0, pos: [0, 16, 6] },
    spawn: { x: 0, z: 9.0, yaw: Math.PI },
    walk: [[-11, -14, 11, 14, 'stone'], [-11, 14, 11, 16.5, 'stone']],
    /* ---- SIX shots, not three ----
       The old set had a fatal flaw at the south end: `mh_s` was AT z=15.6,
       inside the entrance strip it was meant to cover, looking north. Everything
       from z=12 to the back wall — including the B1 STAIRS door and the whole
       bottom of the hall — was behind the camera. Walking there meant walking
       off screen entirely: no character, no door, just wall.

       One wide shot per band cannot fix that, because a camera placed far
       enough back to see the south wall is outside the room. So the hall is cut
       into six regions (three bands x two halves) and each gets its own shot
       from a high side position. Every placement below was solved against the
       actual geometry: every walkable point in every region is inside the
       frustum AND has an unobstructed line of sight to the camera. */
    cameras: [
      /* South band — the entrance, both corridor doors, the B1 stairs door.
         Re-solved with DOOR VISIBILITY as an explicit objective: these shots
         used to be graded on the floor alone, so they framed nothing but
         carpet and the doorways set into the walls were never on screen. */
      { id: 'mh_s_w', region: { x1: -11.4, z1: 9.5, x2: 0, z2: 16.5 }, pos: [-10.6, 3.8, 6], look: [-5.7, 1.1, 13], fov: 62 },
      { id: 'mh_s_e', region: { x1: 0, z1: 9.5, x2: 11.4, z2: 16.5 }, pos: [0.7, 3.8, 6], look: [5.7, 1.1, 13], fov: 62 },
      /* Doorway shots. These two exist purely so the corridor doors are actually
         on screen as you walk up to them: a room-wide shot wide enough to hold
         11 m of hall cannot also be aimed flat at a side wall, so the doorway
         ends up out at the frame edge. They own a thin strip in front of each
         door and the nearest-centre rule hands over as you approach. */
      { id: 'mh_dw_w', region: { x1: -11.4, z1: 4.4, x2: -7.2, z2: 7.6 }, pos: [-8.4, 3.4, 6.4], look: [-11.4, 1.2, 6], fov: 128 },
      { id: 'mh_dw_e', region: { x1: 7.2, z1: 4.4, x2: 11.4, z2: 7.6 }, pos: [8.2, 4, 6.4], look: [11.4, 1.2, 6], fov: 120 },
      { id: 'mh_c_w', region: { x1: -11.4, z1: -2, x2: 0, z2: 9.5 }, pos: [-7.8, 7.4, -3.3], look: [-5.7, 1.1, 3.8], fov: 86 },
      { id: 'mh_c_e', region: { x1: 0, z1: -2, x2: 11.4, z2: 9.5 }, pos: [0.7, 3.8, -3.3], look: [5.7, 1.1, 3.8], fov: 78 },
      /* North band — the staircase, balcony and crest wall. Four narrow columns:
         a half-hall shot had to reach 12 m across the pocket behind the
         mezzanine and kept catching the balustrade. */
      { id: 'mh_n_a', region: { x1: -11.4, z1: -14.5, x2: -5.7, z2: -2 }, pos: [-7.8, 7.4, -1.4], look: [-8.6, 1.1, -8.3], fov: 86 },
      { id: 'mh_n_b', region: { x1: -5.7, z1: -14.5, x2: 0, z2: -2 }, pos: [-7.8, 5.4, -7], look: [-2.9, 1.1, -8.3], fov: 86 },
      { id: 'mh_n_c', region: { x1: 0, z1: -14.5, x2: 5.7, z2: -2 }, pos: [-2.1, 3.8, -2.8], look: [2.9, 1.1, -8.3], fov: 78 },
      { id: 'mh_n_d', region: { x1: 5.7, z1: -14.5, x2: 11.4, z2: -2 }, pos: [10.6, 7.4, -1.4], look: [8.6, 1.1, -8.3], fov: 78 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 22.4, d: 30.4, mat: 'marble' },
      // outer shell
      { type: 'wall', x: 0, z: -15.2, w: 23, h: 11, d: 1.2, mat: 'panel' },
      { type: 'wall', x: -11.7, z: 0, w: 1.2, h: 11, d: 31, mat: 'panel' },
      { type: 'wall', x: 11.7, z: 0, w: 1.2, h: 11, d: 31, mat: 'panel' },
      { type: 'wall', x: -7.4, z: 15.8, w: 9.0, h: 11, d: 1.2, mat: 'panel' },
      { type: 'wall', x: 7.4, z: 15.8, w: 9.0, h: 11, d: 1.2, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 23, d: 31, y: 10.4 },
      // grand staircase (2F balcony visual)
      { type: 'stairs', x: 0, z: -8.6, w: 9.0, steps: 9, rise: 0.34, depth: 0.7 },
      { type: 'balcony', x: 0, z: -12.4, w: 16, d: 3.4, y: 3.2 },
      { type: 'railing', x: 0, z: -10.8, w: 16 },
      // the three medallion pedestals — centre of the hall
      { type: 'pedestal', id: 'ped_lion', x: -3.2, z: -2.0, medallion: 'lion', label: 'LION' },
      { type: 'pedestal', id: 'ped_unicorn', x: 0.0, z: -2.0, medallion: 'unicorn', label: 'UNICORN' },
      { type: 'pedestal', id: 'ped_maiden', x: 3.2, z: -2.0, medallion: 'maiden', label: 'MAIDEN' },
      // furniture / dressing
      { type: 'desk', x: -8.4, z: 6.4, w: 2.6, d: 1.2, yaw: 0.2 },
      { type: 'desk', x: 8.4, z: 6.4, w: 2.6, d: 1.2, yaw: -0.2 },
      { type: 'typewriter', x: -8.4, z: 6.4, y: 0.95, yaw: 0.2 },
      { type: 'itembox', x: 8.4, z: 6.4, yaw: 0.9 },
      { type: 'rug', x: 0, z: 2.0, w: 10, d: 8, mat: 'rug_red' },
      { type: 'statue', x: -9.2, z: -12.0 },
      { type: 'statue', x: 9.2, z: -12.0 },
      { type: 'crestWall', x: 0, z: -14.5 },
      { type: 'lamp', x: -8.0, z: -6.0, indoor: true, warm: true },
      { type: 'lamp', x: 8.0, z: -6.0, indoor: true, warm: true },
      { type: 'lamp', x: -8.0, z: 10.0, indoor: true },
      { type: 'lamp', x: 8.0, z: 10.0, indoor: true },
      { type: 'blood', x: 4.2, z: 5.0, rot: 1.1 },
      { type: 'blood', x: -5.6, z: -6.0, rot: 2.3 },
      { type: 'debris', x: 6.0, z: -8.0 },
      { type: 'crate', x: -10.0, z: 12.0 },
      // doors
      { type: 'door', id: 'to_checkpoint', x: 0, z: 15.4, yaw: Math.PI, mat: 'wood', label: 'ENTRANCE CHECKPOINT', to: { room: 'checkpoint', spawn: 'from_hall' } },
      { type: 'door', id: 'to_west', x: -11.4, z: 6.0, yaw: -Math.PI / 2, mat: 'wood', label: 'WEST CORRIDOR', to: { room: 'west_corridor', spawn: 'from_hall' } },
      { type: 'door', id: 'to_east', x: 11.4, z: 6.0, yaw: Math.PI / 2, mat: 'wood', label: 'EAST CORRIDOR', to: { room: 'east_corridor', spawn: 'from_hall' } },
      { type: 'door', id: 'to_stairs_b1', x: -9.4, z: 15.4, yaw: Math.PI, mat: 'metal', label: 'B1 STAIRS', to: { room: 'parking', spawn: 'from_hall' }, lock: { flag: 'stairs_open' } },
    ],
    items: [
      { kind: 'green_herb', x: -9.6, z: 8.6 },
      { kind: 'handgun_ammo', x: 9.6, z: 8.6 },
      { kind: 'file_report', x: -8.4, z: 6.0, y: 1.0 },
      { kind: 'unicorn_medallion', x: 0.0, z: -13.0, y: 1.0, if: 'scenario_b' },
    ],
    enemies: [
      { type: 'zombie', x: -4.0, z: 12.0, yaw: 3.0 },
      { type: 'zombie', x: 5.0, z: 9.0, yaw: 2.4 },
    ],
    trigger: null,
  },

  /* ==========================================================
     1F — WEST CORRIDOR
     ========================================================== */
  west_corridor: {
    id: 'west_corridor',
    name: 'WEST CORRIDOR — 1F',
    wing: '1F WEST',
    objective: 'The dark room is the only place that still feels safe.',
    ambience: 'corridor',
    sky: 'none',
    fog: { color: 0x3e444c, near: 16, far: 46 },
    ambient: { color: 0xb0bccc, intensity: 2.9 },
    hemi: { sky: 0xc4d2e4, ground: 0x4a525c, intensity: 2.1 },
    sun: { color: 0xd0e2f4, intensity: 1.4, pos: [0, 10, 0] },
    spawn: { x: 8.0, z: 0.0, yaw: -Math.PI / 2 },
    walk: [[-9.0, -2.4, 9.0, 2.4, 'tile'], [-3.0, -2.4, 3.0, 7.0, 'tile']],
    cameras: [
      { id: 'wc_e', region: { x1: 2, z1: -2.4, x2: 9, z2: 7 }, pos: [-1.8, 3.8, -0.15], look: [5.5, 1.05, 2.3], fov: 62 },
      { id: 'wc_m', region: { x1: -3, z1: -2.4, x2: 3, z2: 7 }, pos: [-7.55, 3.8, -0.15], look: [0, 1.05, 2.3], fov: 62 },
      { id: 'wc_w', region: { x1: -9, z1: -2.4, x2: -3, z2: 7 }, pos: [1.65, 3.8, -0.15], look: [-6, 1.05, 2.3], fov: 62 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 18.4, d: 5.4, mat: 'tile' },
      { type: 'floor', x: 0, z: 4.6, w: 6.4, d: 4.6, mat: 'tile' },
      { type: 'wall', x: 0, z: -3.1, w: 19, h: 4.6, d: 1.0, mat: 'panel' },
      { type: 'wall', x: 0, z: 3.1, w: 19, h: 4.6, d: 1.0, mat: 'panel' },
      { type: 'wall', x: -9.6, z: 0, w: 1.0, h: 4.6, d: 6.5, mat: 'panel' },
      { type: 'wall', x: 9.6, z: 0, w: 1.0, h: 4.6, d: 6.5, mat: 'panel' },
      { type: 'wall', x: -3.6, z: 7.1, w: 1.2, h: 4.6, d: 1.0, mat: 'panel' },
      { type: 'wall', x: 3.6, z: 7.1, w: 1.2, h: 4.6, d: 1.0, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 19, d: 6.5, y: 4.3 },
      { type: 'lamp', x: 5.0, z: 0, indoor: true },
      { type: 'lamp', x: 0.0, z: 0, indoor: true, broken: true },
      { type: 'lamp', x: -6.4, z: 0, indoor: true },
      { type: 'bench', x: -6.0, z: -2.2, yaw: 0 },
      { type: 'bench', x: 6.0, z: -2.2, yaw: 0 },
      { type: 'boardedWindow', x: -8.8, z: -2.6 },
      { type: 'boardedWindow', x: 4.2, z: -2.6 },
      { type: 'blood', x: 2.4, z: 0.6, rot: 0.3 },
      { type: 'blood', x: -4.2, z: -1.0, rot: 2.0 },
      { type: 'debris', x: -2.0, z: 1.4 },
      { type: 'door', id: 'to_hall', x: 8.9, z: 0.0, yaw: Math.PI / 2, mat: 'wood', label: 'MAIN HALL', to: { room: 'main_hall', spawn: 'from_west' } },
      { type: 'door', id: 'to_dark', x: 0.0, z: 6.9, yaw: Math.PI, mat: 'wood', label: 'DARK ROOM', to: { room: 'dark_room', spawn: 'from_west' } },
      { type: 'door', id: 'to_ops', x: -8.9, z: 0.0, yaw: -Math.PI / 2, mat: 'metal', label: 'OPERATIONS', to: { room: 'operations', spawn: 'from_west' }, lock: { key: 'club_key' } },
      { type: 'door', id: 'to_library', x: 4.0, z: 2.9, yaw: 0, mat: 'wood', label: 'LIBRARY — 2F', to: { room: 'library', spawn: 'from_west' }, lock: { key: 'spade_key' } },
    ],
    items: [
      { kind: 'handgun_ammo', x: -7.4, z: -1.6 },
      { kind: 'green_herb', x: 7.4, z: -1.6 },
      { kind: 'ink_ribbon', x: 0.0, z: 5.4, if: 'scenario_a' },
    ],
    enemies: [
      { type: 'zombie', x: -1.0, z: -0.6, yaw: 1.6 },
      { type: 'zombie', x: 4.4, z: 1.0, yaw: -1.4 },
      { type: 'dog', x: -5.0, z: 4.6, yaw: 0.2, if: 'scenario_b' },
    ],
    trigger: null,
  },

  /* ==========================================================
     1F — EAST CORRIDOR
     ========================================================== */
  east_corridor: {
    id: 'east_corridor',
    name: 'EAST CORRIDOR — 1F',
    wing: '1F EAST',
    objective: 'The jail stairs are past the barricade.',
    ambience: 'corridor',
    sky: 'none',
    fog: { color: 0x423a3a, near: 15, far: 44 },
    ambient: { color: 0xb8b0b4, intensity: 2.9 },
    hemi: { sky: 0xccbcc0, ground: 0x4c4448, intensity: 2.1 },
    sun: { color: 0xe8d0c8, intensity: 1.4, pos: [2, 10, 2] },
    spawn: { x: -8.0, z: 0.0, yaw: Math.PI / 2 },
    walk: [[-9.0, -2.4, 9.0, 2.4, 'tile'], [5.0, 2.4, 9.0, 7.0, 'tile']],
    cameras: [
      { id: 'ec_w', region: { x1: -9, z1: -2.4, x2: -2, z2: 7 }, pos: [2.8, 3.8, 1], look: [-5.5, 1.05, 2.3], fov: 62 },
      { id: 'ec_m', region: { x1: -2, z1: -2.4, x2: 4, z2: 7 }, pos: [-6.4, 3.8, -0.15], look: [1, 1.05, 2.3], fov: 62 },
      { id: 'ec_e', region: { x1: 4, z1: -2.4, x2: 9, z2: 2.4 }, pos: [0.5, 3.8, 1], look: [8.3, 1.05, -0.3], fov: 62 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 18.4, d: 5.4, mat: 'tile' },
      { type: 'floor', x: 7.0, z: 4.6, w: 4.4, d: 4.6, mat: 'tile' },
      { type: 'wall', x: 0, z: -3.1, w: 19, h: 4.8, d: 1.0, mat: 'panel' },
      { type: 'wall', x: 0, z: 3.1, w: 19, h: 4.8, d: 1.0, mat: 'panel' },
      { type: 'wall', x: -9.6, z: 0, w: 1.0, h: 4.8, d: 6.5, mat: 'panel' },
      { type: 'wall', x: 9.6, z: 0, w: 1.0, h: 4.8, d: 6.5, mat: 'panel' },
      { type: 'wall', x: 4.4, z: 7.1, w: 1.2, h: 4.8, d: 1.0, mat: 'panel' },
      { type: 'wall', x: 9.6, z: 5.0, w: 1.0, h: 4.8, d: 3.0, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 19, d: 6.5, y: 4.5 },
      { type: 'lamp', x: -4.0, z: 0, indoor: true },
      { type: 'lamp', x: 2.0, z: 0, indoor: true, broken: true },
      { type: 'lamp', x: 7.0, z: 4.4, indoor: true },
      { type: 'lamp', x: 7.6, z: 0, indoor: true },
      { type: 'barricade', x: 3.0, z: 0.4, yaw: 0.05 },
      { type: 'barricade', x: -3.4, z: -0.4, yaw: -0.08 },
      { type: 'boardedWindow', x: 2.0, z: -2.6 },
      { type: 'boardedWindow', x: -6.6, z: -2.6 },
      { type: 'blood', x: 5.0, z: 0.4, rot: 1.7 },
      { type: 'crate', x: 8.2, z: 5.8 },
      { type: 'desk', x: -7.8, z: 1.8, w: 2.2, d: 1.0, yaw: -0.3 },
      /* a filing chest against the south wall, clear of the west door and the
         desk, front facing into the corridor */
      { type: 'drawer', id: 'ec_files', x: -5.4, z: 2.35, yaw: 0, w: 1.3, h: 1.05, drawers: 3,
        label: 'FILING DRAWERS',
        contents: [{ kind: 'shotgun_shells', qty: 6 }, { kind: 'red_herb', qty: 1 }] },
      { type: 'drawer', id: 'ec_desk', x: -7.8, z: 1.15, yaw: 0, w: 1.1, h: 0.9, drawers: 2,
        label: 'DESK DRAWERS',
        contents: [{ kind: 'spade_key', qty: 1 }] },
      { type: 'door', id: 'to_hall', x: -8.9, z: 0.0, yaw: -Math.PI / 2, mat: 'wood', label: 'MAIN HALL', to: { room: 'main_hall', spawn: 'from_east' } },
      { type: 'door', id: 'to_stars', x: 7.0, z: 6.9, yaw: Math.PI, mat: 'wood', label: 'S.T.A.R.S. OFFICE', to: { room: 'stars_office', spawn: 'from_east' } },
      { type: 'door', id: 'to_jail', x: 8.9, z: 2.4, yaw: Math.PI / 2, mat: 'metal', label: 'JAIL — B1', to: { room: 'jail', spawn: 'from_east' }, lock: { flag: 'jail_open' } },
    ],
    /* Everything of value in this corridor is now IN something.
       These three used to spawn as glowing octahedrons at (-8, 1.6), (8, 5.8)
       and (-7.8, 1.8) — the first two inside a crate and a wall, the third on
       top of a desk. The stash was 3.8 m from any floor a player could stand
       on, so it glowed at you forever and could never be collected. */
    items: [],
    enemies: [
      { type: 'zombie', x: -3.0, z: 1.0, yaw: -0.8 },
      { type: 'zombie', x: 1.4, z: -1.0, yaw: 1.2 },
      { type: 'zombie', x: 6.0, z: 3.6, yaw: 2.8 },
    ],
    trigger: null,
  },

  /* ==========================================================
     1F — DARK ROOM (save room)
     ========================================================== */
  dark_room: {
    id: 'dark_room',
    name: 'DARK ROOM',
    wing: '1F WEST',
    objective: 'Save here. Then go back out there.',
    ambience: 'save',
    sky: 'none',
    fog: { color: 0x463c30, near: 18, far: 40 },
    ambient: { color: 0xd8c8a8, intensity: 7.0 },
    hemi: { sky: 0xe4d0a8, ground: 0x585040, intensity: 4.6 },
    sun: { color: 0xffd8a0, intensity: 2.4, pos: [2, 8, 3] },
    spawn: { x: 0.0, z: 3.6, yaw: Math.PI },
    walk: [[-4.6, -4.6, 4.6, 4.6, 'wood']],
    cameras: [
      /* Split east/west. One camera in a corner of a 9x9 room cannot hold the
         far diagonal — the old single shot lost you for the whole far wall. */
      { id: 'dr_e', region: { x1: 0, z1: -4.6, x2: 4.6, z2: 4.6 }, pos: [-3.9, 3.5, 3.9], look: [1.6, 1.0, 0], fov: 76 },
      { id: 'dr_w', region: { x1: -4.6, z1: -4.6, x2: 0, z2: 4.6 }, pos: [3.9, 3.5, 3.9], look: [-1.6, 1.0, 0], fov: 76 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 9.4, d: 9.4, mat: 'wood' },
      { type: 'wall', x: 0, z: -5.0, w: 10, h: 4.2, d: 0.8, mat: 'panel' },
      { type: 'wall', x: -5.0, z: 0, w: 0.8, h: 4.2, d: 10, mat: 'panel' },
      { type: 'wall', x: 5.0, z: 0, w: 0.8, h: 4.2, d: 10, mat: 'panel' },
      { type: 'wall', x: -2.6, z: 5.0, w: 4.4, h: 4.2, d: 0.8, mat: 'panel' },
      { type: 'wall', x: 2.6, z: 5.0, w: 4.4, h: 4.2, d: 0.8, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 10, d: 10, y: 4.0 },
      { type: 'typewriter', x: -3.0, z: -3.8, yaw: 0.4 },
      { type: 'itembox', x: 3.2, z: -3.8, yaw: -0.4 },
      { type: 'desk', x: 0.0, z: -3.9, w: 2.4, d: 1.0, yaw: 0 },
      { type: 'lamp', x: 0, z: 0, indoor: true, warm: true },
      { type: 'lamp', x: -2.8, z: -3.6, indoor: true, warm: true },
      { type: 'lamp', x: 3.0, z: 2.4, indoor: true },
      { type: 'rug', x: 0, z: 0.6, w: 5, d: 4.5, mat: 'rug_red' },
      { type: 'shelf', x: 4.4, z: 2.0 },
      { type: 'filmPoster', x: -4.9, z: -1.2 },
      { type: 'door', id: 'to_west', x: 0.2, z: 4.8, yaw: Math.PI, mat: 'wood', label: 'WEST CORRIDOR', to: { room: 'west_corridor', spawn: 'from_dark' } },
    ],
    items: [
      { kind: 'green_herb', x: -3.8, z: 2.8 },
      { kind: 'red_herb', x: -3.8, z: 1.8 },
      { kind: 'ink_ribbon', x: 2.2, z: 3.4 },
      { kind: 'film_unused', x: 3.6, z: -3.6, y: 1.0, if: 'scenario_b' },
    ],
    enemies: [],
    trigger: null,
  },

  /* ==========================================================
     1F — OPERATIONS ROOM (vault + medallion puzzle)
     ========================================================== */
  operations: {
    id: 'operations',
    name: 'OPERATIONS ROOM',
    wing: '1F WEST',
    objective: 'A vault, a switchboard, and no power.',
    ambience: 'interior',
    sky: 'none',
    fog: { color: 0x3a4048, near: 14, far: 38 },
    ambient: { color: 0xa8b4c4, intensity: 2.8 },
    hemi: { sky: 0xbcccdc, ground: 0x464e58, intensity: 2.0 },
    sun: { color: 0xc8dcf0, intensity: 1.2, pos: [3, 10, 3] },
    spawn: { x: 4.6, z: 0.0, yaw: -Math.PI / 2 },
    walk: [[-6.4, -5.0, 6.4, 5.0, 'tile']],
    cameras: [
      /* Two shots: a 13x10 room from one corner has a dead far corner. */
      { id: 'op_w', region: { x1: -6.4, z1: -5, x2: 0, z2: 5 }, pos: [6.0, 4.3, 4.8], look: [-1.5, 1.0, 0], fov: 76 },
      { id: 'op_e', region: { x1: 0, z1: -5, x2: 6.4, z2: 5 }, pos: [-6.0, 4.3, 4.8], look: [1.5, 1.0, 0], fov: 76 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 13.4, d: 10.6, mat: 'tile' },
      { type: 'wall', x: 0, z: -5.6, w: 14, h: 4.8, d: 1.0, mat: 'panel' },
      { type: 'wall', x: -7.1, z: 0, w: 1.0, h: 4.8, d: 12, mat: 'panel' },
      { type: 'wall', x: 7.1, z: 0, w: 1.0, h: 4.8, d: 12, mat: 'panel' },
      { type: 'wall', x: -2.0, z: 5.6, w: 9.2, h: 4.8, d: 1.0, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 14, d: 12, y: 4.6 },
      { type: 'vault', x: -4.6, z: -5.2, id: 'vault' },
      { type: 'vaultSwitch', x: 4.8, z: -5.4 },
      { type: 'desk', x: -1.0, z: 1.8, w: 3.0, d: 1.4, yaw: 0 },
      { type: 'terminal', x: -1.0, z: 1.8, y: 0.95 },
      { type: 'lamp', x: -3.0, z: 3.0, indoor: true },
      { type: 'lamp', x: 3.2, z: -2.0, indoor: true, broken: true },
      { type: 'lamp', x: 2.0, z: 4.0, indoor: true },
      { type: 'shelf', x: 5.8, z: 2.2 },
      { type: 'blood', x: 1.0, z: -2.0, rot: 0.8 },
      { type: 'crate', x: -5.8, z: 3.6 },
      { type: 'door', id: 'to_west', x: 7.0, z: 0.0, yaw: Math.PI / 2, mat: 'metal', label: 'WEST CORRIDOR', to: { room: 'west_corridor', spawn: 'from_ops' } },
    ],
    items: [
      { kind: 'magnum_part_a', x: -4.6, z: -4.0, y: 1.0, if: 'vault_open' },
      { kind: 'magnum_ammo', x: -4.6, z: -4.0, if: 'vault_open' },
      { kind: 'club_key', x: 4.8, z: -4.2, y: 1.0 },
      { kind: 'file_memo', x: -1.0, z: 1.6, y: 1.0 },
      { kind: 'fuse', x: 5.6, z: 2.2, y: 0.9 },
    ],
    enemies: [
      { type: 'zombie', x: 0.6, z: -1.6, yaw: 0.4 },
      { type: 'zombie', x: -2.0, z: -3.6, yaw: 2.2 },
    ],
    trigger: null,
  },

  /* ==========================================================
     2F — LIBRARY
     ========================================================== */
  library: {
    id: 'library',
    name: 'LIBRARY — 2F',
    wing: '2F EAST',
    objective: 'Something in here hunts by sound. Do not run.',
    ambience: 'library',
    sky: 'none',
    fog: { color: 0x3e3722, near: 22, far: 52 },
    ambient: { color: 0xc8bc94, intensity: 8.2 },
    hemi: { sky: 0xd8cca8, ground: 0x5a5238, intensity: 5.6 },
    sun: { color: 0xf0dca8, intensity: 2.2, pos: [-4, 12, 4] },
    spawn: { x: 0.0, z: 6.0, yaw: Math.PI },
    walk: [[-9, -7, 9, 7, 'wood']],
    cameras: [
      { id: 'lb_se', region: { x1: 1.5, z1: 0, x2: 9, z2: 7 }, pos: [-1.8, 5.4, -0.3], look: [5.25, 1.05, 3.5], fov: 62 },
      { id: 'lb_sw', region: { x1: -9, z1: 0, x2: 1.5, z2: 7 }, pos: [-0.65, 5, -3.75], look: [-3.75, 1.05, 3.5], fov: 62 },
      { id: 'lb_n', region: { x1: -9, z1: -7, x2: 9, z2: 0 }, pos: [1.65, 5.4, 5.45], look: [0, 1.05, -3.5], fov: 78 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 18.4, d: 14.4, mat: 'wood' },
      { type: 'wall', x: 0, z: -7.6, w: 19, h: 8, d: 1.2, mat: 'panel' },
      { type: 'wall', x: -9.6, z: 0, w: 1.2, h: 8, d: 16, mat: 'panel' },
      { type: 'wall', x: 9.6, z: 0, w: 1.2, h: 8, d: 16, mat: 'panel' },
      { type: 'wall', x: -5.0, z: 7.6, w: 10, h: 8, d: 1.2, mat: 'panel' },
      { type: 'wall', x: 5.0, z: 7.6, w: 10, h: 8, d: 1.2, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 19, d: 16, y: 7.4 },
      // book aisles create real line-of-sight lanes and a licker ambush corridor
      { type: 'bookshelf', x: -5.4, z: -3.0, w: 1.0, d: 7.0 },
      { type: 'bookshelf', x: -1.8, z: -3.0, w: 1.0, d: 7.0 },
      { type: 'bookshelf', x: 1.8, z: -3.0, w: 1.0, d: 7.0 },
      { type: 'bookshelf', x: 5.4, z: -3.0, w: 1.0, d: 7.0 },
      { type: 'bookshelf', x: -5.4, z: 4.6, w: 1.0, d: 4.0 },
      { type: 'bookshelf', x: 5.4, z: 4.6, w: 1.0, d: 4.0 },
      { type: 'readingTable', x: 0, z: 4.2, w: 3.4, d: 1.8 },
      { type: 'lamp', x: -8.0, z: -5.0, indoor: true },
      { type: 'lamp', x: 8.0, z: -5.0, indoor: true },
      { type: 'lamp', x: 0, z: 4.2, indoor: true, warm: true },
      { type: 'lamp', x: -8.0, z: 4.0, indoor: true, broken: true },
      { type: 'blood', x: 0.4, z: -1.0, rot: 2.4 },
      { type: 'blood', x: 3.0, z: 2.0, rot: 0.6 },
      { type: 'debris', x: -3.0, z: 2.6 },
      { type: 'crate', x: -8.4, z: 6.2 },
      { type: 'door', id: 'to_west', x: 0.0, z: 7.4, yaw: Math.PI, mat: 'wood', label: 'WEST CORRIDOR', to: { room: 'west_corridor', spawn: 'from_library' } },
    ],
    items: [
      { kind: 'lion_medallion', x: 0.0, z: -6.4, y: 1.0 },
      { kind: 'shotgun', x: 0.0, z: 4.2, y: 0.95 },
      { kind: 'bow_gun', x: 0.0, z: 4.2, y: 0.95, if: 'scenario_a' },
      { kind: 'blue_herb', x: -8.4, z: 6.2, y: 0.95 },
      { kind: 'file_diary', x: 6.6, z: 4.6, y: 1.1 },
      { kind: 'ink_ribbon', x: -6.2, z: 4.6, y: 1.1 },
    ],
    enemies: [
      { type: 'licker', x: 0.0, z: -4.0, yaw: 0.0 },
      { type: 'zombie', x: 3.0, z: 5.4, yaw: 2.0 },
      { type: 'zombie', x: -3.0, z: -5.4, yaw: 1.0, if: 'scenario_b' },
    ],
    trigger: null,
  },

  /* ==========================================================
     2F — S.T.A.R.S. OFFICE
     ========================================================== */
  stars_office: {
    id: 'stars_office',
    name: 'S.T.A.R.S. OFFICE',
    wing: '2F EAST',
    objective: 'They left their gear behind. Take what you need.',
    ambience: 'interior',
    sky: 'none',
    fog: { color: 0x36383e, near: 14, far: 36 },
    ambient: { color: 0xa6aab4, intensity: 2.7 },
    hemi: { sky: 0xb8bcc8, ground: 0x44464e, intensity: 2.0 },
    sun: { color: 0xc8ccdc, intensity: 1.2, pos: [-3, 10, 4] },
    spawn: { x: 0.0, z: 4.6, yaw: Math.PI },
    walk: [[-7.0, -4.4, 7.0, 4.4, 'wood']],
    cameras: [
      { id: 'so_w', region: { x1: -7, z1: -4.4, x2: 0, z2: 4.4 }, pos: [6.2, 4.0, 4.0], look: [-1.8, 1.0, 0], fov: 78 },
      { id: 'so_e', region: { x1: 0, z1: -4.4, x2: 7, z2: 4.4 }, pos: [-6.2, 4.0, 4.0], look: [1.8, 1.0, 0], fov: 78 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 14.4, d: 9.4, mat: 'wood' },
      { type: 'wall', x: 0, z: -5.0, w: 15, h: 4.4, d: 1.0, mat: 'panel' },
      { type: 'wall', x: -7.6, z: 0, w: 1.0, h: 4.4, d: 10, mat: 'panel' },
      { type: 'wall', x: 7.6, z: 0, w: 1.0, h: 4.4, d: 10, mat: 'panel' },
      { type: 'wall', x: -3.6, z: 5.0, w: 8, h: 4.4, d: 1.0, mat: 'panel' },
      { type: 'ceiling', x: 0, z: 0, w: 15, d: 10, y: 4.2 },
      { type: 'desk', x: -4.6, z: -3.6, w: 2.6, d: 1.2, yaw: 0.1 },
      { type: 'desk', x: 0.0, z: -3.6, w: 2.6, d: 1.2, yaw: -0.1 },
      { type: 'desk', x: 4.6, z: -3.6, w: 2.6, d: 1.2, yaw: 0 },
      { type: 'locker', x: 6.8, z: 1.2, id: 'stars_locker' },
      { type: 'terminal', x: -4.6, z: -3.6, y: 0.95 },
      { type: 'starsBanner', x: 0, z: -4.7 },
      { type: 'lamp', x: 0, z: 0, indoor: true },
      { type: 'lamp', x: -5.6, z: 2.6, indoor: true, broken: true },
      { type: 'lamp', x: 5.6, z: -1.0, indoor: true },
      { type: 'blood', x: 2.0, z: 2.0, rot: 1.2 },
      { type: 'debris', x: -2.0, z: 2.6 },
      { type: 'door', id: 'to_east', x: -3.4, z: 4.8, yaw: Math.PI, mat: 'wood', label: 'EAST CORRIDOR', to: { room: 'east_corridor', spawn: 'from_stars' } },
    ],
    items: [
      { kind: 'magnum_part_b', x: -4.6, z: -3.4, y: 1.0 },
      { kind: 'handgun_ammo', x: 0.0, z: -3.4, y: 1.0 },
      { kind: 'file_stars', x: 4.6, z: -3.4, y: 1.0 },
      { kind: 'ink_ribbon', x: 4.6, z: -3.0, y: 1.0 },
      { kind: 'heart_key', x: 6.8, z: 1.2, y: 1.2, if: 'locker_open' },
      { kind: 'spark_shot', x: 6.8, z: 1.2, y: 1.2, if: 'locker_open' },
    ],
    enemies: [
      { type: 'zombie', x: 2.0, z: 0.0, yaw: 3.0 },
    ],
    trigger: null,
  },

  /* ==========================================================
     B1 — JAIL BLOCK
     ========================================================== */
  jail: {
    id: 'jail',
    name: 'JAIL BLOCK — B1',
    wing: 'B1 SOUTH',
    objective: 'The cells were locked from the outside.',
    ambience: 'jail',
    sky: 'none',
    fog: { color: 0x2a3438, near: 12, far: 34 },
    ambient: { color: 0x8fa0ac, intensity: 2.6 },
    hemi: { sky: 0xa0b2c0, ground: 0x3c464c, intensity: 1.9 },
    sun: { color: 0xa8c0d4, intensity: 1.0, pos: [0, 9, 0] },
    spawn: { x: 0.0, z: 8.4, yaw: Math.PI },
    walk: [[-4.4, -9.0, 4.4, 9.0, 'tile'], [-8.0, -9.0, -4.4, -5.0, 'tile']],
    cameras: [
      { id: 'jl_s', region: { x1: -9, z1: 2, x2: 4.4, z2: 10 }, pos: [-2.8, 3.8, -2.6], look: [-2.0, 1.0, 6], fov: 78 },
      { id: 'jl_m', region: { x1: -9, z1: -3, x2: 4.4, z2: 2 }, pos: [-1.65, 3.8, 7.4], look: [-2.0, 1.0, -0.5], fov: 78 },
      { id: 'jl_n', region: { x1: -9, z1: -10, x2: 4.4, z2: -3 }, pos: [2.95, 3.8, 1.6], look: [-2.0, 1.0, -6.5], fov: 78 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 9.4, d: 19.4, mat: 'tile' },
      { type: 'floor', x: -6.2, z: -7.0, w: 4.0, d: 4.4, mat: 'tile' },
      { type: 'wall', x: 0, z: -9.7, w: 10, h: 4.2, d: 1.2, mat: 'jail' },
      { type: 'wall', x: 0, z: 9.7, w: 10, h: 4.2, d: 1.2, mat: 'jail' },
      { type: 'wall', x: -5.0, z: 2.0, w: 1.2, h: 4.2, d: 15, mat: 'jail' },
      { type: 'wall', x: 5.0, z: 2.0, w: 1.2, h: 4.2, d: 15, mat: 'jail' },
      { type: 'wall', x: -5.0, z: -9.0, w: 1.2, h: 4.2, d: 3.0, mat: 'jail' },
      { type: 'wall', x: -8.4, z: -4.6, w: 4.4, h: 4.2, d: 1.0, mat: 'jail' },
      { type: 'ceiling', x: 0, z: 0, w: 10, d: 20, y: 4.0 },
      { type: 'cellRow', x: 4.0, z: -2.0, count: 3, yaw: Math.PI / 2 },
      { type: 'cellRow', x: -4.0, z: -6.0, count: 2, yaw: -Math.PI / 2 },
      { type: 'lamp', x: 0, z: 6.0, indoor: true },
      { type: 'lamp', x: 0, z: 0.0, indoor: true, broken: true },
      { type: 'lamp', x: 0, z: -7.0, indoor: true },
      { type: 'lamp', x: -6.2, z: -7.0, indoor: true, broken: true },
      { type: 'blood', x: 1.2, z: 3.0, rot: 0.4 },
      { type: 'blood', x: -1.4, z: -2.0, rot: 2.8 },
      { type: 'debris', x: 2.4, z: -5.0 },
      { type: 'crate', x: -3.4, z: 7.4 },
      { type: 'door', id: 'to_east', x: 0.0, z: 9.5, yaw: Math.PI, mat: 'metal', label: 'EAST CORRIDOR', to: { room: 'east_corridor', spawn: 'from_jail' } },
      { type: 'door', id: 'to_parking', x: -8.4, z: -6.0, yaw: -Math.PI / 2, mat: 'metal', label: 'PARKING GARAGE', to: { room: 'parking', spawn: 'from_jail' } },
    ],
    items: [
      { kind: 'shotgun_shells', x: 3.4, z: 5.0 },
      { kind: 'green_herb', x: -3.2, z: 0.0 },
      { kind: 'diamond_key', x: -6.2, z: -7.4, y: 0.95, if: 'scenario_a' },
      { kind: 'magnum_ammo', x: -6.2, z: -7.8, if: 'scenario_b' },
      { kind: 'ink_ribbon', x: 3.6, z: -7.0 },
    ],
    enemies: [
      { type: 'zombie', x: 0.0, z: 2.0, yaw: 0.6 },
      { type: 'zombie', x: -1.4, z: -1.0, yaw: 2.2 },
      { type: 'zombie', x: 1.6, z: -6.0, yaw: 1.4 },
      { type: 'dog', x: 0.6, z: -8.0, yaw: 0.0 },
    ],
    trigger: null,
  },

  /* ==========================================================
     B1 — PARKING GARAGE (shortcut + boss arena)
     ========================================================== */
  parking: {
    id: 'parking',
    name: 'PARKING GARAGE — B1',
    wing: 'B1 NORTH',
    objective: 'The elevator is the shortcut. Something is between you and it.',
    ambience: 'garage',
    sky: 'none',
    fog: { color: 0x38424a, near: 18, far: 48 },
    ambient: { color: 0xa6b4bc, intensity: 6.2 },
    hemi: { sky: 0xbacccf, ground: 0x4a5258, intensity: 4.2 },
    sun: { color: 0xc0d4dc, intensity: 1.1, pos: [-6, 10, 6] },
    spawn: { x: 0.0, z: 6.2, yaw: Math.PI },
    walk: [[-10, -10, 10, 10, 'asphalt']],
    cameras: [
      { id: 'pk_s', region: { x1: -10, z1: 2, x2: 10, z2: 10 }, pos: [7.5, 5.4, -3.6], look: [0, 1.0, 6.5], fov: 80 },
      { id: 'pk_n', region: { x1: -10, z1: -11, x2: 10, z2: 2 }, pos: [5.6, 5.6, 8.8], look: [0, 1.0, -5.5], fov: 86 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 20.4, d: 20.4, mat: 'asphalt' },
      { type: 'wall', x: 0, z: -10.6, w: 22, h: 5.4, d: 1.2, mat: 'garage' },
      { type: 'wall', x: -10.6, z: 0, w: 1.2, h: 5.4, d: 22, mat: 'garage' },
      { type: 'wall', x: 10.6, z: 0, w: 1.2, h: 5.4, d: 22, mat: 'garage' },
      { type: 'wall', x: -6.0, z: 10.6, w: 9, h: 5.4, d: 1.2, mat: 'garage' },
      { type: 'wall', x: 6.0, z: 10.6, w: 9, h: 5.4, d: 1.2, mat: 'garage' },
      { type: 'ceiling', x: 0, z: 0, w: 22, d: 22, y: 5.2 },
      { type: 'car', x: -6.0, z: 4.0, yaw: 0.2, burning: false },
      { type: 'car', x: 5.4, z: -1.0, yaw: -0.3, burning: true },
      { type: 'car', x: -1.0, z: -7.0, yaw: 1.4, burning: false },
      { type: 'elevator', x: 8.4, z: -9.0, id: 'shortcut_elevator' },
      { type: 'barrel', x: 2.0, z: 6.0, hazard: true },
      { type: 'barrel', x: 2.8, z: 6.6, hazard: true },
      { type: 'barrel', x: -3.0, z: -3.0, hazard: true },
      { type: 'pillarBlock', x: -4.0, z: 8.0 },
      { type: 'pillarBlock', x: 4.0, z: 8.0 },
      { type: 'pillarBlock', x: -4.0, z: -4.0 },
      { type: 'pillarBlock', x: 4.0, z: -4.0 },
      { type: 'lamp', x: -7.0, z: -2.0, indoor: true },
      { type: 'lamp', x: 0.0, z: -1.0, indoor: true },
      { type: 'lamp', x: 7.0, z: 2.0, indoor: true, broken: true },
      { type: 'lamp', x: 0.0, z: 8.0, indoor: true },
      { type: 'blood', x: 0.0, z: 0.0, rot: 1.0 },
      { type: 'debris', x: 8.0, z: 6.0 },
      { type: 'rubble', x: -8.0, z: -8.0 },
      { type: 'door', id: 'to_jail', x: -4.0, z: 10.4, yaw: Math.PI, mat: 'metal', label: 'JAIL BLOCK', to: { room: 'jail', spawn: 'from_parking' } },
      { type: 'door', id: 'to_lab', x: 9.4, z: -4.0, yaw: Math.PI / 2, mat: 'metal', label: 'SUB-LEVEL LAB', to: { room: 'lab', spawn: 'from_parking' }, lock: { key: 'diamond_key' } },
      { type: 'door', id: 'to_hall_stairs', x: 0.0, z: 10.4, yaw: Math.PI, mat: 'metal', label: 'MAIN HALL — STAIRS', to: { room: 'main_hall', spawn: 'from_parking' }, lock: { flag: 'stairs_open' } },
    ],
    items: [
      { kind: 'shotgun_shells', x: -8.6, z: 8.4 },
      { kind: 'green_herb', x: 8.6, z: 8.4 },
      { kind: 'red_herb', x: 8.6, z: 7.2 },
      { kind: 'handgun_ammo', x: -8.6, z: -8.4 },
      { kind: 'cord', x: -1.0, z: -5.6, if: 'scenario_a' },
      { kind: 'hook', x: -1.0, z: -5.6, if: 'scenario_b' },
    ],
    enemies: [
      { type: 'zombie', x: -2.0, z: 2.0, yaw: 0.4 },
      { type: 'zombie', x: 4.0, z: 3.0, yaw: 2.0 },
      { type: 'boss', x: 0.0, z: -6.0, yaw: 0.0, if: 'boss_trigger' },
    ],
    trigger: { id: 'parking_boss', x1: -11, z1: -4, x2: 11, z2: 2, boss: 'tyrant' },
  },

  /* ==========================================================
     B2 — SUB-LEVEL LAB (finale)
     ========================================================== */
  lab: {
    id: 'lab',
    name: 'SUB-LEVEL LAB',
    wing: 'B2',
    objective: 'The vaccine is here. So is what they made.',
    ambience: 'lab',
    sky: 'none',
    fog: { color: 0x2a3a40, near: 13, far: 40 },
    ambient: { color: 0x9cc4cc, intensity: 2.8 },
    hemi: { sky: 0xaed4dc, ground: 0x3c4c52, intensity: 2.0 },
    sun: { color: 0xc0ecf4, intensity: 1.2, pos: [0, 10, 0] },
    spawn: { x: 0.0, z: 8.0, yaw: Math.PI },
    walk: [[-7, -9, 7, 9, 'lab']],
    cameras: [
      { id: 'lb2_s', region: { x1: -7, z1: 1, x2: 7, z2: 9 }, pos: [3.4, 4.2, -2.6], look: [0, 1.0, 5], fov: 78 },
      /* The camera sat at the north edge of its own region, so the strip right
         under the lens projected out of frame. Pull it back past z=1 and lift. */
      { id: 'lb2_n', region: { x1: -7, z1: -10, x2: 7, z2: 1 }, pos: [6.4, 6.2, 6.5], look: [-1.5, 1.0, -5.5], fov: 82 },
    ],
    props: [
      { type: 'floor', x: 0, z: 0, w: 14.4, d: 18.4, mat: 'lab' },
      { type: 'wall', x: 0, z: -9.6, w: 15, h: 5.4, d: 1.2, mat: 'labwall' },
      { type: 'wall', x: -7.6, z: 0, w: 1.2, h: 5.4, d: 20, mat: 'labwall' },
      { type: 'wall', x: 7.6, z: 0, w: 1.2, h: 5.4, d: 20, mat: 'labwall' },
      { type: 'wall', x: -3.6, z: 9.6, w: 8, h: 5.4, d: 1.2, mat: 'labwall' },
      { type: 'wall', x: 3.6, z: 9.6, w: 8, h: 5.4, d: 1.2, mat: 'labwall' },
      { type: 'ceiling', x: 0, z: 0, w: 15, d: 20, y: 5.2 },
      { type: 'stasisPod', x: -4.6, z: -7.4, id: 'pod_a' },
      { type: 'stasisPod', x: -1.6, z: -7.4 },
      { type: 'stasisPod', x: 1.6, z: -7.4 },
      { type: 'stasisPod', x: 4.6, z: -7.4 },
      { type: 'terminal', x: 0.0, z: -3.0, y: 0.95, big: true },
      { type: 'desk', x: 0.0, z: -3.0, w: 4.2, d: 1.4, yaw: 0 },
      { type: 'centrifuge', x: 5.6, z: 0.0 },
      { type: 'gurney', x: -5.6, z: 2.0, yaw: 0.1 },
      { type: 'gurney', x: -5.6, z: 4.4, yaw: -0.1 },
      { type: 'lamp', x: 0, z: 6.0, indoor: true },
      { type: 'lamp', x: 0, z: -1.0, indoor: true, broken: true },
      { type: 'lamp', x: 0, z: -7.0, indoor: true },
      { type: 'lamp', x: -6.0, z: -7.0, indoor: true },
      { type: 'lamp', x: 6.0, z: 3.0, indoor: true },
      { type: 'blood', x: 0.6, z: -1.0, rot: 0.9 },
      { type: 'blood', x: -2.6, z: 3.0, rot: 2.1 },
      { type: 'debris', x: 3.0, z: 5.0 },
      { type: 'door', id: 'to_parking', x: 0.0, z: 9.4, yaw: Math.PI, mat: 'metal', label: 'PARKING GARAGE', to: { room: 'parking', spawn: 'from_lab' } },
    ],
    items: [
      { kind: 'vaccine', x: 0.0, z: -3.6, y: 1.0, if: 'fuse_installed' },
      { kind: 'fuse', x: 5.6, z: 0.0, y: 0.9, if: 'no' },
      { kind: 'magnum_ammo', x: -5.6, z: 4.4, y: 0.9 },
      { kind: 'green_herb', x: -5.6, z: 2.0, y: 0.9 },
      { kind: 'first_aid', x: 5.6, z: 3.0 },
      { kind: 'file_lab', x: 0.0, z: -3.4, y: 1.0 },
    ],
    enemies: [
      { type: 'zombie', x: -2.0, z: 0.0, yaw: 0.8 },
      { type: 'zombie', x: 3.0, z: -4.0, yaw: 2.4 },
    ],
    trigger: { id: 'lab_boss', x1: -8, z1: -10, x2: 8, z2: -1, boss: 'g_strain' },
  },
};

// Hollow Creek prologue maps live in their own file but share the room table.
Object.assign(ROOMS, PROLOGUE_ROOMS);

/* ---------------------------------------------------------- */
/** spawn points by room + door-spawn id */
const SPAWNS = {
  checkpoint: {
    _default: { x: 0, z: 3.8, yaw: Math.PI },
    from_hall: { x: 0, z: -3.8, yaw: 0 },
  },
  main_hall: {
    _default: { x: 0, z: 9.0, yaw: Math.PI },
    from_checkpoint: { x: 0, z: 13.4, yaw: Math.PI },
    from_west: { x: -9.4, z: 6.0, yaw: Math.PI / 2 },
    from_east: { x: 9.4, z: 6.0, yaw: -Math.PI / 2 },
    from_parking: { x: -9.4, z: 13.6, yaw: Math.PI },
  },
  west_corridor: {
    _default: { x: 8.0, z: 0.0, yaw: -Math.PI / 2 },
    from_hall: { x: 7.8, z: 0.0, yaw: -Math.PI / 2 },
    from_dark: { x: 0.0, z: 5.6, yaw: 0 },
    from_ops: { x: -7.8, z: 0.0, yaw: Math.PI / 2 },
    from_library: { x: 4.0, z: 2.0, yaw: 0 },
  },
  east_corridor: {
    _default: { x: -8.0, z: 0.0, yaw: Math.PI / 2 },
    from_hall: { x: -7.8, z: 0.0, yaw: Math.PI / 2 },
    from_stars: { x: 7.0, z: 5.6, yaw: 0 },
    from_jail: { x: 7.8, z: 2.4, yaw: -Math.PI / 2 },
  },
  dark_room: {
    _default: { x: 0.0, z: 3.6, yaw: Math.PI },
    from_west: { x: 0.2, z: 3.0, yaw: Math.PI },
  },
  operations: {
    _default: { x: 4.6, z: 0.0, yaw: -Math.PI / 2 },
    from_west: { x: 5.6, z: 0.0, yaw: -Math.PI / 2 },
  },
  library: {
    _default: { x: 8.0, z: 6.0, yaw: -Math.PI / 2 },
    from_west: { x: 0.0, z: 5.6, yaw: 0 },
  },
  stars_office: {
    _default: { x: 0.0, z: 4.6, yaw: Math.PI },
    from_east: { x: -3.4, z: 3.6, yaw: Math.PI },
  },
  jail: {
    _default: { x: 0.0, z: 8.4, yaw: Math.PI },
    from_east: { x: 0.0, z: 7.6, yaw: Math.PI },
    from_parking: { x: -6.2, z: -6.0, yaw: Math.PI / 2 },
  },
  parking: {
    _default: { x: 6.6, z: 6.6, yaw: Math.PI },
    from_jail: { x: -4.0, z: 8.2, yaw: Math.PI },
    from_lab: { x: 8.0, z: -4.0, yaw: -Math.PI / 2 },
    from_hall: { x: 0.0, z: 8.4, yaw: Math.PI },
  },
  lab: {
    _default: { x: 0.0, z: 8.0, yaw: Math.PI },
    from_parking: { x: 0.0, z: 7.6, yaw: Math.PI },
  },
};

export function resolveSpawn(room, spawnId) {
  const table = SPAWNS[room?.id] || room?.spawns || {};
  if (spawnId && table[spawnId]) return { ...table[spawnId] };
  if (table._default) return { ...table._default };
  return { ...(room?.spawn || { x: 0, z: 0, yaw: 0 }) };
}

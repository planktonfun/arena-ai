// ============================================================
// zoneBuilder.js — data -> geometry. Builds props, lights, doors,
// hazard barrels, and the matching Walkmesh for a zone.
// ============================================================
import * as THREE from 'three';
import { T } from './textures.js';
import { Walkmesh } from './walkmesh.js';
import { Flame, EmberField } from './effects.js';
import { makeHumanoid } from '../entities/models.js';
import { VEHICLE_BUILDERS } from './vehicles.js';

const MAT_ALIASES = {
  brick: T.brick, concrete: T.concrete, tile: T.tile, wood: T.wood,
  metal: T.metal, asphalt: T.asphalt, sidewalk: T.sidewalk, window: T.window,
  rug: T.rug, crate: T.crate, blood: T.blood, graffiti: T.graffitti,
  saveDoor: T.saveDoor, doorWood: T.doorWood, doorMetal: T.doorMetal,
  barrel: T.barrel, sky: T.sky,
  // R.P.D.
  marble: T.marble, panel: T.panel, jail: T.jail, garage: T.garage,
  lab: T.lab, labwall: T.labwall, rug_red: T.rug_red, bookSpine: T.bookSpine,
};

/** the plane every prop floor is drawn on — kept well clear of the base slab */
export const FLOOR_Y = 0.02;

export class ZoneInstance {
  constructor(data, renderer) {
    this.data = data;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'zone:' + data.id;
    this.walk = new Walkmesh(data.id);
    this.doors = [];
    this.lamps = [];
    this.flames = [];
    this.barrels = [];
    this.itemProps = [];   // typewriter / itembox meshes
    this.lights = [];
    this._disposables = [];
    this.emberField = null;
    this.interactables = [];
    this.guideNpcs = [];
    this.pedestals = [];
    this.terminals = [];
    this.pods = [];
    this.vault = null;
    this._matCache = new Map();
    this.build();
  }

  /* ---------------- material helpers ---------------- */
  mat(name, { repeat = [1, 1], emissive = null, tint = null } = {}) {
    const key = `${name}|${repeat[0]}|${repeat[1]}|${emissive}|${tint}`;
    if (this._matCache.has(key)) return this._matCache.get(key);
    const builder = MAT_ALIASES[name] || T.concrete;
    const canvas = builder();
    const t = this.renderer.textureFromCanvas(canvas, { repeat });
    const m = this.renderer.surface({
      color: tint ?? 0xffffff, map: t,
      emissive: emissive ?? 0x000000,
    });
    m.userData.tex = t;
    this._matCache.set(key, m);
    this._disposables.push(m, t);
    return m;
  }

  box(w, h, d, matName, opts = {}) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const rep = opts.repeat || [Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2))];
    const mesh = new THREE.Mesh(geo, this.mat(matName, { ...opts, repeat: rep }));
    mesh.castShadow = false; mesh.receiveShadow = false;
    this._disposables.push(geo);
    return mesh;
  }

  plane(w, d, matName, opts = {}) {
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    const rep = opts.repeat || [Math.max(1, w / 2), Math.max(1, d / 2)];
    const mesh = new THREE.Mesh(geo, this.mat(matName, { ...opts, repeat: rep }));
    this._disposables.push(geo);
    return mesh;
  }

  /* ---------------- build ---------------- */
  build() {
    const d = this.data;

    // walkmesh
    for (const a of d.walk || []) this.walk.addArea(a[0], a[1], a[2], a[3], a[4] || 'wet', 0);

    // sky dome / backdrop
    this.buildSky();

    // base ground plane covering walk areas
    for (const a of this.walk.areas) {
      const w = a.x2 - a.x1, h = a.z2 - a.z1;
      const g = this.plane(w, h, a.surface === 'stone' ? 'concrete' : a.surface === 'wood' ? 'wood' : a.surface === 'wet' ? 'asphalt' : 'sidewalk', {
        repeat: [Math.max(1, w / 2.2), Math.max(1, h / 2.2)],
      });
      // base slab sits clearly BELOW any prop floor plane. They used to be
      // 15 mm apart, which z-fights badly once the PS1 renderer quantises depth.
      g.position.set((a.x1 + a.x2) / 2, -0.06, (a.z1 + a.z2) / 2);
      this.group.add(g);
    }

    /* Cut every doorway BEFORE the walls are built.
       Doors are authored as their own props, but the wall they sit in is a
       solid box declared separately. Rather than hand-annotating a dozen walls
       (and inevitably missing one), derive the openings from the door list:
       any wall whose footprint contains a door gets a hole at that door. */
    this._deriveOpenings(d);

    for (const p of d.props || []) this.prop(p);

    // lights
    this.buildLights(d);

    // outdoor embers
    if (d.sky && d.sky !== 'none') {
      const biggest = this.walk.areas.reduce((m, a) => Math.max(m, a.x2 - a.x1, a.z2 - a.z1), 10);
      this.emberField = new EmberField(Math.round(Math.min(220, biggest * 9)), biggest * 0.7);
      this.group.add(this.emberField.points);
    }
  }

  buildSky() {
    const d = this.data;
    if (!d.sky || d.sky === 'none') {
      // interior: dark room shell handled by walls/ceiling
      return;
    }
    const tex = this.renderer.textureFromCanvas(T.sky(), { repeat: [4, 1], wrap: THREE.ClampToEdgeWrapping });
    const geo = new THREE.CylinderGeometry(48, 48, 42, 16, 1, true);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false });
    this.renderer._patch(mat);
    const sky = new THREE.Mesh(geo, mat);
    sky.position.y = 6;
    this.group.add(sky);
    this._disposables.push(geo, mat, tex);
    this.skyMesh = sky;
  }

  buildLights(d) {
    const amb = new THREE.AmbientLight(d.ambient?.color ?? 0x404040, d.ambient?.intensity ?? 0.8);
    this.group.add(amb);
    this.lights.push(amb);

    if (d.hemi) {
      const hemi = new THREE.HemisphereLight(d.hemi.sky, d.hemi.ground, d.hemi.intensity);
      this.group.add(hemi);
      this.lights.push(hemi);
    }
    if (d.sun) {
      const dir = new THREE.DirectionalLight(d.sun.color, d.sun.intensity);
      dir.position.fromArray(d.sun.pos);
      this.group.add(dir);
      dir.target.position.set(0, 0, 0);
      this.group.add(dir.target);
      this.lights.push(dir);
    }
  }

  addPointLight(color, intensity, dist, x, y, z) {
    if (this.lights.filter((l) => l.isPointLight).length >= 8) return null;
    const l = new THREE.PointLight(color, intensity, dist, 2);
    l.position.set(x, y, z);
    this.group.add(l);
    this.lights.push(l);
    return l;
  }

  /* ---------------- prop dispatch ---------------- */
  prop(p) {
    switch (p.type) {
      case 'wall': return this.pWall(p);
      case 'floor': return this.pFloor(p);
      case 'ceiling': return this.pCeiling(p);
      case 'buildingFace': return this.pBuildingFace(p);
      case 'lamp': return this.pLamp(p);
      case 'car': return this.pCar(p);
      case 'barricade': return this.pBarricade(p);
      case 'debris': return this.pDebris(p);
      case 'rubble': return this.pRubble(p);
      case 'barrel': return this.pBarrel(p);
      case 'firePit': return this.pFirePit(p);
      case 'blood': return this.pBlood(p);
      case 'graffiti': return this.pGraffiti(p);
      case 'crate': return this.pCrate(p);
      case 'door': return this.pDoor(p);
      case 'guide_npc': return this.pGuideNpc(p);
      case 'counter': return this.pCounter(p);
      case 'typewriter': return this.pTypewriter(p);
      case 'itembox': return this.pItemBox(p);
      case 'rug': return this.pRug(p);
      case 'shelf': return this.pShelf(p);
      case 'dumpster': return this.pDumpster(p);
      case 'fireEscape': return this.pFireEscape(p);
      case 'column': return this.pColumn(p);
      case 'clock': return this.pClock(p);
      case 'gear': return this.pGear(p);
      case 'statue': return this.pStatue(p);
      case 'fountain': return this.pFountain(p);
      case 'stairs': return this.pStairs(p);
      case 'balcony': return this.pBalcony(p);
      case 'railing': return this.pRailing(p);
      case 'pedestal': return this.pPedestal(p);
      case 'crestWall': return this.pCrestWall(p);
      case 'desk': return this.pDesk(p);
      case 'bench': return this.pBench(p);
      case 'boardedWindow': return this.pBoardedWindow(p);
      case 'bookshelf': return this.pBookshelf(p);
      case 'readingTable': return this.pReadingTable(p);
      case 'locker': return this.pLocker(p);
      case 'drawer': return this.pDrawer(p);
      case 'starsBanner': return this.pStarsBanner(p);
      case 'cellRow': return this.pCellRow(p);
      case 'vault': return this.pVault(p);
      case 'vaultSwitch': return this.pVaultSwitch(p);
      case 'terminal': return this.pTerminal(p);
      case 'elevator': return this.pElevator(p);
      case 'pillarBlock': return this.pPillarBlock(p);
      case 'stasisPod': return this.pStasisPod(p);
      case 'centrifuge': return this.pCentrifuge(p);
      case 'gurney': return this.pGurney(p);
      case 'filmPoster': return this.pFilmPoster(p);
      // ---- Hollow Creek prologue ----
      case 'washer': return this.pWasher(p);
      case 'neonSign': return this.pNeonSign(p);
      case 'vehicle': return this.pVehicle(p);
      case 'water': return this.pWater(p);
      // ---- Hollow Creek: Sheriff's Office ----
      case 'flagStand': return this.pFlagStand(p);
      case 'caseBoard': return this.pCaseBoard(p);
      case 'keypad': return this.pKeypad(p);
      case 'generator': return this.pGenerator(p);
      case 'shutter': return this.pShutter(p);
      case 'morgueWall': return this.pMorgueWall(p);
      case 'hotspot': return this.pHotspot(p);
      default: return null;
    }
  }

  /* ---------- individual props ---------- */
  _deriveOpenings(d) {
    const props = d.props || [];
    const doors = props.filter((p) => p.type === 'door');
    if (!doors.length) return;
    for (const w of props) {
      if (w.type !== 'wall') continue;
      const hw = w.w / 2, hd = w.d / 2;
      const alongX = w.w >= w.d;
      const openings = [];
      for (const dr of doors) {
        // door centre must lie within the wall's footprint (with a little slack)
        if (dr.x < w.x - hw - 0.5 || dr.x > w.x + hw + 0.5) continue;
        if (dr.z < w.z - hd - 0.5 || dr.z > w.z + hd + 0.5) continue;
        const along = alongX ? dr.x - w.x : dr.z - w.z;
        const width = dr.width || 1.7;
        const height = dr.height || 2.6;
        // don't duplicate an opening someone already authored by hand
        if ((w.openings || []).some((o) => Math.abs(o.at - along) < 0.3)) continue;
        openings.push({ at: along, width, height });
      }
      if (openings.length) w.openings = (w.openings || []).concat(openings);
    }
  }

  /**
   * A wall is one solid box unless it declares `openings`.
   *
   * Doors used to be decorative meshes standing in front of an unbroken wall,
   * so the doorway you walked through was never actually there — the hall had
   * no visible exit at all. Each opening becomes a doorway-shaped hole: the
   * wall is split into the pieces either side of it, plus a lintel above, and
   * the doorway itself gets a dark recess so it reads as a passage and not a
   * painted rectangle.
   *
   * p.openings: [{ at, width, height }]
   *   `at` is the offset from the wall's centre along its LONG axis (metres).
   */
  pWall(p) {
    const matName = p.mat || 'brick';
    const rep = [Math.max(1, p.w / 2), Math.max(1, p.h / 2)];
    const halfW = p.w / 2, halfD = p.d / 2;
    const alongX = p.w >= p.d;              // long axis of the wall
    const span = alongX ? p.w : p.d;
    const thick = alongX ? p.d : p.w;

    const openings = (p.openings || []).slice().sort((a, b) => a.at - b.at);
    if (!openings.length) {
      const m = this.box(p.w, p.h, p.d, matName, { repeat: rep });
      m.position.set(p.x, p.h / 2, p.z);
      this.group.add(m);
      this.walk.addBlockerRect(p.x - halfW, p.z - halfD, p.x + halfW, p.z + halfD);
      return m;
    }

    // walk blockers are laid down per SOLID segment, never across the opening,
    // or the doorway becomes a wall you can see through but not walk through
    const solidCaps = [];
    let cursor = -span / 2;
    for (const o of openings) {
      const oHalf = (o.width || 1.6) / 2;
      const oStart = o.at - oHalf, oEnd = o.at + oHalf;
      if (oStart > cursor) solidCaps.push([cursor, oStart]);
      cursor = Math.max(cursor, oEnd);
      this._buildDoorway(p, o, { alongX, thick, matName });
    }
    if (cursor < span / 2) solidCaps.push([cursor, span / 2]);

    for (const [a, b] of solidCaps) {
      const len = b - a;
      if (len <= 0.001) continue;
      const mid = (a + b) / 2;
      const w = alongX ? len : p.w;
      const d = alongX ? p.d : len;
      const m = this.box(w, p.h, d, matName, { repeat: rep });
      m.position.set(
        alongX ? p.x + mid : p.x,
        p.h / 2,
        alongX ? p.z : p.z + mid,
      );
      this.group.add(m);
      // blocker for this segment only
      this.walk.addBlockerRect(
        m.position.x - w / 2, m.position.z - d / 2,
        m.position.x + w / 2, m.position.z + d / 2,
      );
    }

    // lintel over each opening so the wall still reads as continuous above it
    for (const o of openings) {
      const oh = o.height || 2.6;
      const lh = p.h - oh;
      if (lh <= 0.05) continue;
      const w = alongX ? (o.width || 1.6) : p.w;
      const d = alongX ? p.d : (o.width || 1.6);
      const lintel = this.box(w, lh, d, matName, { repeat: rep });
      lintel.position.set(
        alongX ? p.x + o.at : p.x,
        oh + lh / 2,
        alongX ? p.z : p.z + o.at,
      );
      this.group.add(lintel);
    }
    return null;
  }

  /** the dark recess the player walks into, sitting inside the wall thickness */
  _buildDoorway(p, o, { alongX, thick, matName }) {
    // an open archway (an alcove mouth) is just a gap: no dark recess in it
    if (o.open) return;
    const oh = o.height || 2.6;
    const ow = o.width || 1.6;
    // a shadowed box the thickness of the wall, so you see INTO the doorway
    const mat = this.mat('concrete', { tint: 0x14161a, repeat: [1, 2] });
    /* The dark recess covers the half of the wall thickness BEHIND the slab,
       giving the doorway depth without swallowing the door itself. */
    const geo = new THREE.BoxGeometry(
      alongX ? ow - 0.12 : thick * 0.5,
      oh,
      alongX ? thick * 0.5 : ow - 0.12,
    );
    const recess = new THREE.Mesh(geo, mat);
    recess.position.set(
      alongX ? p.x + o.at : p.x,
      oh / 2,
      alongX ? p.z : p.z + o.at,
    );
    this.group.add(recess);
    this._disposables.push(geo);
  }

  pFloor(p) {
    const g = this.plane(p.w, p.d, p.mat || 'tile', { repeat: [Math.max(1, p.w / 2), Math.max(1, p.d / 2)] });
    g.position.set(p.x, p.y ?? FLOOR_Y, p.z);
    // two floor layers on the same level fight for the same depth values, so
    // bias prop floors toward the camera in the depth buffer as well
    g.material.polygonOffset = true;
    g.material.polygonOffsetFactor = -1;
    g.material.polygonOffsetUnits = -2;
    this.group.add(g);
  }

  pCeiling(p) {
    const geo = new THREE.PlaneGeometry(p.w, p.d);
    geo.rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this.mat('concrete', { repeat: [Math.max(1, p.w / 2), Math.max(1, p.d / 2)], tint: 0x555a5e }));
    mesh.position.set(p.x, p.y ?? 3.4, p.z);
    this.group.add(mesh);
    this._disposables.push(geo);
  }

  pBuildingFace(p) {
    const m = this.box(p.w, p.h, 0.6, p.tag === 'burning' ? 'brick' : 'window', {
      repeat: [Math.max(1, p.w / 3), Math.max(1, p.h / 3)],
    });
    m.position.set(p.x, p.h / 2, p.z);
    this.group.add(m);
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - 0.3, p.x + p.w / 2, p.z + 0.3);
    // windows glow
    if (p.tag === 'burning') {
      const f = new Flame({ x: p.x + p.w * 0.2, y: 1.2, z: p.z + 0.9, scale: 0.8 });
      this.group.add(f.group);
      this.flames.push(f);
    }
    // sill / awning
    const sill = this.box(p.w * 1.02, 0.22, 1.0, 'concrete');
    sill.position.set(p.x, 2.6, p.z + 0.8);
    this.group.add(sill);
  }

  pLamp(p) {
    const g = new THREE.Group();
    const poleH = p.indoor ? 0.12 : 4.4;
    if (!p.indoor) {
      const pole = this.box(0.14, 4.2, 0.14, 'metal', { repeat: [1, 4] });
      pole.position.y = 2.1;
      g.add(pole);
      const arm = this.box(0.8, 0.1, 0.1, 'metal');
      arm.position.set(0.35, 4.15, 0);
      g.add(arm);
      const head = this.box(0.5, 0.22, 0.44, 'metal');
      head.position.set(0.68, 4.06, 0);
      g.add(head);
    } else {
      // indoor lamp: closed cone shade (open-ended cones read as floating pyramids)
      const shadeY = 3.05;
      const cord = this.box(0.035, 0.9, 0.035, 'metal');
      cord.position.y = shadeY + 0.52;
      g.add(cord);
      const shadeGeo = new THREE.ConeGeometry(0.24, 0.24, 6, 1, false);
      const shadeMat = this.renderer.surface({ color: 0x33332e });
      const shade = new THREE.Mesh(shadeGeo, shadeMat);
      shade.position.y = shadeY;
      g.add(shade);
      const capGeo = new THREE.CircleGeometry(0.24, 6);
      capGeo.rotateX(Math.PI / 2);
      const cap = new THREE.Mesh(capGeo, this.renderer.surface({ color: 0x1e1e1a }));
      cap.position.y = shadeY + 0.02;
      g.add(cap);
      this._disposables.push(shadeGeo, shadeMat, capGeo, cap.material);
    }

    const bulbY = p.indoor ? 2.94 : 3.95;
    const bulbMat = this.renderer.glow({ color: p.broken ? 0x3a3a34 : (p.warm ? 0xffcf8a : 0xa8c8ff) });
    const bulbGeo = new THREE.SphereGeometry(p.indoor ? 0.1 : 0.14, 6, 5);
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(p.indoor ? 0 : 0.68, bulbY, 0);
    g.add(bulb);
    this._disposables.push(bulbMat, bulbGeo);

    let light = null;
    if (!p.broken) {
      light = this.addPointLight(
        p.warm ? 0xffc88a : p.indoor ? 0xb8d4f4 : 0x9cc4ff,
        p.indoor ? 4.2 : 3.0,
        p.indoor ? 13 : 12,
        p.x + (p.indoor ? 0 : 0.68),
        bulbY - 0.1,
        p.z
      );
      // glow halo sprite
    }
    g.position.set(p.x, p.indoor ? 0 : 0, p.z);
    this.group.add(g);

    this.lamps.push({ group: g, bulb, light, broken: !!p.broken, flicker: Math.random() * 10 });
    if (!p.indoor) this.walk.addBlockerCircle(p.x, p.z, 0.22);
  }

  pCar(p) {
    const g = new THREE.Group();
    const body = this.box(1.9, 0.72, 4.1, 'metal', { repeat: [2, 1] });
    body.position.y = 0.62;
    g.add(body);
    const cabin = this.box(1.66, 0.6, 2.1, 'window', { repeat: [2, 1] });
    cabin.position.set(0, 1.22, -0.2);
    g.add(cabin);
    // wheels
    const wg = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 7);
    const wm = this.renderer.surface({ color: 0x16161a });
    this._disposables.push(wg, wm);
    [[-0.9, 1.35], [0.9, 1.35], [-0.9, -1.4], [0.9, -1.4]].forEach(([x, z]) => {
      const w = new THREE.Mesh(wg, wm);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.33, z);
      g.add(w);
    });
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.15, p.z - 2.15, p.x + 1.15, p.z + 2.15);

    if (p.burning) {
      const f = new Flame({ x: p.x, y: 1.0, z: p.z, scale: 1.05, lightI: 2.2 });
      this.group.add(f.group);
      this.flames.push(f);
    } else {
      // faint reflected highlight
    }
  }

  pBarricade(p) {
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const plank = this.box(2.2, 0.16, 0.1, 'wood', { repeat: [2, 1] });
      plank.position.set(0, 0.35 + i * 0.34, 0);
      plank.rotation.z = (Math.random() - 0.5) * 0.12;
      g.add(plank);
    }
    [-0.8, 0.8].forEach((x) => {
      const leg = this.box(0.12, 1.15, 0.12, 'wood');
      leg.position.set(x, 0.57, 0);
      g.add(leg);
    });
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.1, p.z - 0.25, p.x + 1.1, p.z + 0.25);
  }

  pDebris(p) {
    const g = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const s = 0.12 + Math.random() * 0.3;
      const b = this.box(s, s * 0.5, s * 0.8, Math.random() > 0.5 ? 'concrete' : 'metal');
      b.position.set((Math.random() - 0.5) * 1.4, s * 0.25, (Math.random() - 0.5) * 1.4);
      b.rotation.set(Math.random(), Math.random() * 3, Math.random());
      g.add(b);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    // debris is low: does NOT block
  }

  pRubble(p) {
    const g = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const s = 0.3 + Math.random() * 0.8;
      const b = this.box(s, s * 0.7, s, 'concrete');
      b.position.set((Math.random() - 0.5) * 3, s * 0.35 + Math.random() * 0.3, (Math.random() - 0.5) * 3);
      b.rotation.set(Math.random() * 0.4, Math.random() * 3, Math.random() * 0.4);
      g.add(b);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 1.5);
  }

  pBarrel(p) {
    const g = new THREE.Group();
    const tex = this.renderer.textureFromCanvas(T.barrel(), { repeat: [1, 1] });
    const bodyMat = this.renderer.surface({ color: 0xffffff, map: tex });
    const geo = new THREE.CylinderGeometry(0.34, 0.34, 0.95, 9);
    const body = new THREE.Mesh(geo, bodyMat);
    body.position.y = 0.48;
    g.add(body);
    const lidGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.07, 9);
    const lid = new THREE.Mesh(lidGeo, this.renderer.surface({ color: 0x6a2a20 }));
    lid.position.y = 0.97;
    g.add(lid);
    this._disposables.push(geo, lidGeo, bodyMat, tex);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);

    const blocker = this.walk.addBlockerCircle(p.x, p.z, 0.4);
    const rec = {
      mesh: g, x: p.x, z: p.z, y: 0.48, hp: p.hp ?? 1,
      alive: true, blocker, explodeRadius: 3.4, damage: 46,
    };
    this.barrels.push(rec);
    return g;
  }

  pFirePit(p) {
    const sc = p.scale || 1;
    // scorch mark
    const scorchGeo = new THREE.PlaneGeometry(1.9 * sc, 1.9 * sc);
    scorchGeo.rotateX(-Math.PI / 2);
    const scorchMat = new THREE.MeshBasicMaterial({ color: 0x120c08, transparent: true, opacity: 0.55, depthWrite: false });
    const scorch = new THREE.Mesh(scorchGeo, scorchMat);
    scorch.position.set(p.x, FLOOR_Y + 0.130, p.z);
    this.group.add(scorch);
    this._disposables.push(scorchGeo, scorchMat);

    // logs
    for (let i = 0; i < 4; i++) {
      const log = this.box(0.14, 0.14, 0.9 * sc, 'wood');
      log.position.set(p.x + (Math.random() - 0.5) * 0.5 * sc, 0.09, p.z + (Math.random() - 0.5) * 0.5 * sc);
      log.rotation.y = Math.random() * 3;
      log.rotation.z = (Math.random() - 0.5) * 0.3;
      this.group.add(log);
    }
    const f = new Flame({ x: p.x, y: 0.1, z: p.z, scale: sc, lightI: 2.0 });
    this.group.add(f.group);
    this.flames.push(f);
    this.walk.addBlockerCircle(p.x, p.z, 0.45 * sc);
  }

  /** decal layers, bottom to top — keep every flat overlay 1 cm apart */
  static get DECAL() { return { floor: 0.02, pool: 0.10, mark: 0.13, splat: 0.14 }; }

  pBlood(p) {
    const geo = new THREE.PlaneGeometry(1.6, 1.6);
    geo.rotateX(-Math.PI / 2);
    const tex = this.renderer.textureFromCanvas(T.blood(), { repeat: [1, 1] });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.8, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p.x, FLOOR_Y + 0.115, p.z);   // blood: above boards AND above rugs
    m.rotation.y = p.rot || 0;
    this.group.add(m);
    this._disposables.push(geo, mat, tex);
  }

  pGraffiti(p) {
    const geo = new THREE.PlaneGeometry(1.7, 1.0);
    const tex = this.renderer.textureFromCanvas(T.graffitti(), { repeat: [1, 1], wrap: THREE.ClampToEdgeWrapping });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    // face nearest wall: nudge toward wall based on position
    m.position.set(p.x, 1.6, p.z);
    m.rotation.y = p.z > 0 ? Math.PI : 0;
    this.group.add(m);
    this._disposables.push(geo, mat, tex);
  }

  pCrate(p) {
    const m = this.box(0.95, 0.95, 0.95, 'crate', { repeat: [1, 1] });
    m.position.set(p.x, 0.48, p.z);
    m.rotation.y = Math.random() * 0.6;
    this.group.add(m);
    this.walk.addBlockerRect(p.x - 0.5, p.z - 0.5, p.x + 0.5, p.z + 0.5).low = true;
  }

  /**
   * Which side of this door is the room?
   *
   * The local +z of a door is its facing, but several doors are authored with
   * that facing pointing into the masonry. Offsetting the slab along +z then
   * buried it in the wall on one door and left it floating outside the room on
   * another. Sampling the walkmesh on both sides is unambiguous.
   */
  _roomNormal(d) {
    const nx = Math.sin(d.yaw || 0), nz = Math.cos(d.yaw || 0);
    const probe = (sx, sz) => {
      for (const a of this.walk.areas) {
        if (sx >= a.x1 && sx <= a.x2 && sz >= a.z1 && sz <= a.z2) return true;
      }
      return false;
    };
    const a = probe(d.x + nx * 1.0, d.z + nz * 1.0) ? 1 : 0;
    const b = probe(d.x - nx * 1.0, d.z - nz * 1.0) ? 1 : 0;
    if (a && !b) return [nx, nz];
    if (b && !a) return [-nx, -nz];
    return [nx, nz];      // ambiguous (corridor both sides): keep authored facing
  }

  pGuideNpc(p) {
    // A stationary, friendly officer: this is not an enemy or a combat target.
    const figure = makeHumanoid({ skin: 0xb28e79, torso: 0x33475d, legs: 0x222b35, hair: 0x302c25 });
    figure.root.position.set(p.x, 0, p.z);
    figure.root.rotation.y = p.yaw ?? 0;
    // Lying on his back with his head toward the player, still breathing.
    figure.rig.rotation.x = -Math.PI / 2;
    figure.rig.position.y = 0.2;
    figure.armL.rotation.x = -0.4;
    figure.armL.rotation.z = 0.55;
    figure.armR.rotation.x = -0.8;
    figure.armR.rotation.z = -0.45;
    // Badge, cap and a conspicuous bloodied bite on the uniform.
    const detail = (w, h, d, color, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
      mesh.position.set(x, y, z);
      figure.rig.add(mesh);
      this._disposables.push(mesh.material);
    };
    detail(0.32, 0.08, 0.3, 0x202b39, 0, figure.head.position.y + 0.19, 0);
    detail(0.07, 0.09, 0.02, 0xc7a258, -0.12, 1.31, 0.145);
    detail(0.22, 0.25, 0.025, 0x8a1010, 0.1, 1.12, 0.15);
    this.group.add(figure.root);
    figure.root.traverse(o => {
      if (o.isMesh && o.material) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) this._disposables.push(m);
      }
    });
    // Blood beneath his upper body, above both floor and rug. Kept in the
    // room so it remains after he turns and on subsequent visits.
    const poolGeo = new THREE.CircleGeometry(0.75, 12);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({ color: 0x94100d, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.scale.set(0.82, 1, 1.2);
    pool.position.set(p.x + Math.sin(p.yaw ?? 0) * 1.0, FLOOR_Y + 0.12, p.z + Math.cos(p.yaw ?? 0) * 1.0);
    this.group.add(pool);
    this._disposables.push(poolGeo, poolMat);
    // A small, floating amber diamond identifies a person you can speak to.
    const markerGeo = new THREE.OctahedronGeometry(0.11);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xf5cc78 });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.set(p.x + Math.sin(p.yaw ?? 0), 1.05, p.z + Math.cos(p.yaw ?? 0));
    this.group.add(marker);
    this._disposables.push(markerGeo, markerMat);
    const blocker = this.walk.addBlockerCircle(p.x, p.z, 0.35);
    this.guideNpcs.push({ id: p.id, x: p.x, z: p.z, yaw: p.yaw ?? 0, radius: 2.2, figure, marker, blocker });
  }

  pDoor(p) {
    const g = new THREE.Group();
    const matName = p.mat === 'save' ? 'saveDoor' : p.mat === 'metal' ? 'doorMetal' : 'doorWood';
    const doorTexFn = MAT_ALIASES[matName] || T.doorWood;
    const tex = this.renderer.textureFromCanvas(doorTexFn(), { repeat: [1, 1], wrap: THREE.ClampToEdgeWrapping });
    const doorMat = this.renderer.surface({ color: 0xffffff, map: tex });
    /* The slab sits slightly PROUD of the wall face so it is never swallowed by
       the wall box. At 0.14 thick in a 1.2 thick wall the whole panel used to
       end up inside the masonry — which is exactly why the hall looked like it
       had no doors at all. */
    /* Sit the slab just inside the room-facing edge of the wall, so the
       doorway is a lit recess you can see into rather than a panel swallowed by
       the masonry. */
    const room = this._roomNormal(p);
    const localZ = Math.sin(p.yaw || 0) * room[0] + Math.cos(p.yaw || 0) * room[1];
    const inset = (localZ >= 0 ? 1 : -1) * 0.45;

    const geo = new THREE.BoxGeometry(1.25, 2.35, 0.14);
    const mesh = new THREE.Mesh(geo, doorMat);
    mesh.position.y = 1.18;
    mesh.position.z = inset;
    g.add(mesh);

    // frame
    const frameMat = this.renderer.surface({ color: p.mat === 'save' ? 0x3a4a34 : 0x2a2c30 });
    const fL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.6, 0.26), frameMat);
    fL.position.set(-0.72, 1.3, inset);
    const fR = fL.clone(); fR.position.x = 0.72;
    const fT = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.16, 0.26), frameMat);
    fT.position.set(0, 2.55, inset);
    g.add(fL, fR, fT);

    // exit glow marker (subtle PS1 wayfinding)
    const markMat = this.renderer.glow({ color: p.mat === 'save' ? 0x7dff9c : 0xffc451 });
    const markGeo = new THREE.PlaneGeometry(0.5, 0.06);
    const mark = new THREE.Mesh(markGeo, markMat);
    mark.position.set(0, 0.195, inset + 0.1);
    mark.rotation.x = -Math.PI / 2;
    g.add(mark);
    this._disposables.push(geo, markGeo, markMat);

    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);

    // blocker at the doorway (rect along the door's facing)
    const rot = p.yaw || 0;
    const halfW = Math.abs(Math.cos(rot)) * 0.75 + Math.abs(Math.sin(rot)) * 0.2;
    const halfD = Math.abs(Math.sin(rot)) * 0.75 + Math.abs(Math.cos(rot)) * 0.2;
    this.walk.addBlockerRect(p.x - halfW, p.z - halfD, p.x + halfW, p.z + halfD);

    const door = {
      id: p.id, x: p.x, z: p.z, yaw: rot, label: p.label || 'DOOR',
      to: p.to, mesh: g, matName: p.mat, radius: 1.35,
      lock: p.lock || null, unlocked: !p.lock,
    };
    this.doors.push(door);
    return g;
  }

  pCounter(p) {
    const m = this.box(p.w, p.h, p.d, 'wood', { repeat: [2, 1] });
    m.position.set(p.x, p.h / 2, p.z);
    this.group.add(m);
    const top = this.box(p.w + 0.1, 0.08, p.d + 0.1, 'concrete', { repeat: [2, 1] });
    top.position.set(p.x, p.h + 0.04, p.z);
    this.group.add(top);
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2).low = true;
  }

  pTypewriter(p) {
    const g = new THREE.Group();
    const base = this.box(0.62, 0.16, 0.42, 'metal');
    base.position.y = 0.09;
    g.add(base);
    const body = this.box(0.5, 0.2, 0.3, 'metal');
    body.position.y = 0.26;
    g.add(body);
    // keys
    const keyMat = this.renderer.glow({ color: 0xcfc7b0 });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
      const kg = new THREE.CylinderGeometry(0.022, 0.022, 0.02, 5);
      const k = new THREE.Mesh(kg, keyMat);
      k.position.set(-0.2 + c * 0.08, 0.36, 0.05 + r * 0.05);
      g.add(k);
      this._disposables.push(kg);
    }
    // paper
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.34), this.renderer.glow({ color: 0xded6bd }));
    paper.position.set(0, 0.52, -0.06);
    paper.rotation.x = -0.32;
    g.add(paper);
    this._disposables.push(paper.geometry, paper.material);

    g.position.set(p.x, p.onCounter ? 1.12 : 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);

    // warm pool of light on the typewriter — the classic safe-feeling glow
    const l = this.addPointLight(0xffd9a0, 1.1, 4.5, p.x, g.position.y + 0.8, p.z);
    this.itemProps.push({ type: 'typewriter', x: p.x, z: p.z, y: g.position.y, mesh: g, radius: 1.25, light: l });
    return g;
  }

  pItemBox(p) {
    const g = new THREE.Group();
    const body = this.box(0.9, 0.85, 0.6, 'metal', { repeat: [1, 1] });
    body.position.y = 0.44;
    g.add(body);
    const lid = this.box(0.96, 0.1, 0.66, 'metal');
    lid.position.y = 0.9;
    g.add(lid);
    const lockMat = this.renderer.glow({ color: 0xc8a03a });
    const lock = this.box(0.16, 0.16, 0.06, 'metal');
    lock.material = lockMat;
    lock.position.set(0, 0.6, 0.32);
    g.add(lock);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 0.5);
    this.itemProps.push({ type: 'itembox', x: p.x, z: p.z, y: 0, mesh: g, radius: 1.3 });
    return g;
  }

  pRug(p) {
    const geo = new THREE.PlaneGeometry(p.w, p.d);
    geo.rotateX(-Math.PI / 2);
    const tex = this.renderer.textureFromCanvas(T.rug(), { repeat: [Math.max(1, p.w / 2), Math.max(1, p.d / 2)] });
    const mat = new THREE.MeshLambertMaterial({ map: tex, color: 0xffffff });
    const m = new THREE.Mesh(geo, mat);
    // A rug is a THIN SLAB, not a decal: 4 mm above the boards was close enough
    // for the depth buffer to interleave the two and shimmer. Give it real
    // separation plus a depth bias so the carpet always wins.
    m.position.set(p.x, FLOOR_Y + 0.035, p.z);
    m.material.polygonOffset = true;
    m.material.polygonOffsetFactor = -2;
    m.material.polygonOffsetUnits = -4;
    this.group.add(m);
    this._disposables.push(geo, mat, tex);
  }

  pShelf(p) {
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const s = this.box(1.2, 0.08, 0.5, 'wood');
      s.position.y = 0.5 + i * 0.55;
      g.add(s);
    }
    [-0.56, 0.56].forEach((x) => {
      const up = this.box(0.08, 1.7, 0.5, 'metal');
      up.position.set(x, 0.85, 0);
      g.add(up);
    });
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw ?? (p.x > 0 ? -Math.PI / 2 : Math.PI / 2);
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 0.7, p.z - 0.4, p.x + 0.7, p.z + 0.4);
  }

  pDumpster(p) {
    const g = new THREE.Group();
    const body = this.box(2.0, 1.2, 1.1, 'metal', { repeat: [2, 1] });
    body.position.y = 0.62;
    g.add(body);
    const lid = this.box(2.05, 0.1, 1.15, 'metal');
    lid.position.set(0, 1.3, -0.1);
    lid.rotation.x = -0.2;
    g.add(lid);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.1, p.z - 0.65, p.x + 1.1, p.z + 0.65);
  }

  pFireEscape(p) {
    const g = new THREE.Group();
    const mat = 'metal';
    for (let i = 0; i < 3; i++) {
      const plat = this.box(1.7, 0.1, 0.9, mat, { repeat: [2, 1] });
      plat.position.set(0, 2.2 + i * 1.9, 0);
      g.add(plat);
      const rail = this.box(1.7, 0.06, 0.06, mat);
      rail.position.set(0, 2.9 + i * 1.9, 0.42);
      g.add(rail);
    }
    // ladder
    for (let i = 0; i < 2; i++) {
      const l = this.box(0.06, 1.9, 0.06, mat);
      l.position.set(-0.55 + i * 1.1, 1.0, -0.3);
      g.add(l);
    }
    for (let i = 0; i < 4; i++) {
      const r = this.box(1.1, 0.05, 0.05, mat);
      r.position.set(0, 0.3 + i * 0.55, -0.3);
      g.add(r);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = -Math.PI / 2;
    this.group.add(g);
    // no walkmesh blocker (it's mounted on the wall, above head height near the wall edge)
  }

  pColumn(p) {
    const geo = new THREE.CylinderGeometry(0.55, 0.62, 8.4, 8);
    const m = new THREE.Mesh(geo, this.mat('concrete', { repeat: [2, 4] }));
    m.position.set(p.x, 4.2, p.z);
    this.group.add(m);
    this._disposables.push(geo);
    this.walk.addBlockerCircle(p.x, p.z, 0.6);
    // capital
    const cap = this.box(1.4, 0.4, 1.4, 'concrete');
    cap.position.set(p.x, 8.5, p.z);
    this.group.add(cap);
  }

  pClock(p) {
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r, 0.2, 16), this.renderer.surface({ color: 0xd8ccae, emissive: 0x1a1408 }));
    face.rotation.x = Math.PI / 2;
    g.add(face);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(p.r + 0.06, 0.1, 6, 18), this.renderer.surface({ color: 0x5a3c1e }));
    g.add(ring);
    // hands
    const handMat = this.renderer.glow({ color: 0x1a1208 });
    const handGeo = new THREE.BoxGeometry(0.1, p.r * 0.7, 0.05);
    handGeo.translate(0, p.r * 0.32, 0);
    const h1 = new THREE.Mesh(handGeo, handMat);
    h1.position.z = 0.14;
    const h2 = new THREE.Mesh(handGeo, handMat);
    h2.position.z = 0.16; h2.scale.set(0.7, 0.55, 1);
    g.add(h1, h2);
    // ticks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.04), handMat);
      t.position.set(Math.sin(a) * p.r * 0.85, Math.cos(a) * p.r * 0.85, 0.13);
      t.rotation.z = -a;
      g.add(t);
      this._disposables.push(t.geometry);
    }
    g.position.set(p.x, 4.4, p.z);
    this.group.add(g);
    this._disposables.push(face.geometry, ring.geometry, handGeo, handMat);
    this.clockHands = [h1, h2];

    // hanging chains
    for (let i = -1; i <= 1; i += 2) {
      const chain = this.box(0.05, 2.2, 0.05, 'metal');
      chain.position.set(p.x + i * 1.6, 7.4, p.z + 0.1);
      this.group.add(chain);
    }
  }

  pGear(p) {
    const g = new THREE.Group();
    const mat = this.renderer.surface({ color: 0x6a5a3a });
    const geo = new THREE.TorusGeometry(p.r, 0.12, 5, 14);
    const ring = new THREE.Mesh(geo, mat);
    g.add(ring);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.18), mat);
      tooth.position.set(Math.sin(a) * (p.r + 0.12), Math.cos(a) * (p.r + 0.12), 0);
      tooth.rotation.z = -a;
      g.add(tooth);
      this._disposables.push(tooth.geometry);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.1, p.r * 2, 0.1), mat);
      spoke.rotation.z = a;
      g.add(spoke);
      this._disposables.push(spoke.geometry);
    }
    g.position.set(p.x, p.y || 2, p.z);
    this.group.add(g);
    this._disposables.push(geo);
    this.gearMesh = g;
  }

  pStatue(p) {
    const g = new THREE.Group();
    const base = this.box(1.8, 0.6, 1.8, 'concrete');
    base.position.y = 0.3;
    g.add(base);
    const ped = this.box(1.2, 1.4, 1.2, 'concrete');
    ped.position.y = 1.3;
    g.add(ped);
    // robed figure
    const bodyGeo = new THREE.ConeGeometry(0.5, 1.9, 6);
    const body = new THREE.Mesh(bodyGeo, this.renderer.surface({ color: 0x7a7768 }));
    body.position.y = 2.9;
    g.add(body);
    const headGeo = new THREE.SphereGeometry(0.24, 6, 5);
    const head = new THREE.Mesh(headGeo, this.renderer.surface({ color: 0x8a8778 }));
    head.position.y = 4.0;
    g.add(head);
    this._disposables.push(bodyGeo, headGeo, body.material, head.material);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 1.0);
  }

  pFountain(p) {
    const g = new THREE.Group();
    const basinGeo = new THREE.CylinderGeometry(2.6, 2.8, 0.7, 12);
    const basin = new THREE.Mesh(basinGeo, this.mat('concrete', { repeat: [4, 1] }));
    basin.position.y = 0.35;
    g.add(basin);
    const waterGeo = new THREE.CircleGeometry(2.45, 12);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(waterGeo, new THREE.MeshBasicMaterial({ color: 0x1a2a2e }));
    water.position.y = 0.6;
    g.add(water);
    const pillarGeo = new THREE.CylinderGeometry(0.35, 0.5, 2.0, 8);
    const pillar = new THREE.Mesh(pillarGeo, this.mat('concrete', { repeat: [1, 2] }));
    pillar.position.y = 1.4;
    g.add(pillar);
    this._disposables.push(basinGeo, waterGeo, pillarGeo, water.material);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 2.9);
    this.fountainWater = water;
  }


  /* ================= R.P.D. PROPS ================= */

  pStairs(p) {
    // grand staircase: a run of stepped boxes + side stringers
    const g = new THREE.Group();
    const stepD = p.depth ?? 0.7;
    for (let i = 0; i < p.steps; i++) {
      const w = p.w * (1 - i * 0.02);
      const step = this.box(w, p.rise, stepD, 'marble', { repeat: [4, 1] });
      step.position.set(0, p.rise / 2 + i * p.rise, -i * stepD);
      g.add(step);
    }
    // upper landing
    const land = this.box(p.w, 0.3, 2.2, 'marble', { repeat: [4, 1] });
    land.position.set(0, p.steps * p.rise, -(p.steps * stepD) - 1.0);
    g.add(land);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    // blockers: the stairs themselves are solid (visual only, 2.5D game)
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - (p.steps * stepD) - 2.2, p.x + p.w / 2, p.z + 0.6);
  }

  pBalcony(p) {
    const slab = this.box(p.w, 0.4, p.d, 'marble', { repeat: [6, 1] });
    slab.position.set(p.x, p.y, p.z);
    this.group.add(slab);
    // balustrade posts
    for (let i = -p.w / 2 + 0.4; i <= p.w / 2 - 0.4; i += 1.1) {
      const post = this.box(0.14, 0.9, 0.14, 'marble');
      post.position.set(p.x + i, p.y + 0.65, p.z + p.d / 2 - 0.3);
      this.group.add(post);
    }
    const rail = this.box(p.w, 0.14, 0.22, 'marble');
    rail.position.set(p.x, p.y + 1.15, p.z + p.d / 2 - 0.3);
    this.group.add(rail);
  }

  pRailing(p) {
    const rail = this.box(p.w, 0.12, 0.18, 'marble');
    rail.position.set(p.x, 1.15, p.z);
    this.group.add(rail);
    for (let i = -p.w / 2 + 0.3; i <= p.w / 2 - 0.3; i += 0.9) {
      const post = this.box(0.1, 1.0, 0.1, 'marble');
      post.position.set(p.x + i, 0.6, p.z);
      this.group.add(post);
    }
  }

  pPedestal(p) {
    const g = new THREE.Group();
    const base = this.box(0.9, 0.35, 0.9, 'marble', { repeat: [1, 1] });
    base.position.y = 0.17;
    g.add(base);
    const col = this.box(0.5, 1.0, 0.5, 'marble');
    col.position.y = 0.85;
    g.add(col);
    const cap = this.box(0.8, 0.14, 0.8, 'marble');
    cap.position.y = 1.42;
    g.add(cap);

    // recessed socket where a medallion sits
    const socketMat = this.renderer.glow({ color: 0x2a2318 });
    const socket = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), socketMat);
    socket.position.set(0, 1.5, 0);
    socket.rotation.x = -Math.PI / 2;
    g.add(socket);

    // the medallion itself is toggled at runtime
    const medalMat = this.renderer.glow({ color: 0xd8b04a });
    const medal = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.07, 12), medalMat);
    medal.position.set(0, 1.56, 0);
    medal.visible = false;
    g.add(medal);
    this._disposables.push(socket.geometry, socketMat, medal.geometry, medalMat);

    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 0.55);

    this.pedestals = this.pedestals || [];
    this.pedestals.push({ id: p.id, medallion: p.medallion, label: p.label, x: p.x, z: p.z, medal, socket });
  }

  pCrestWall(p) {
    // the relief above the hall stairs — the three-medallion crest
    const g = new THREE.Group();
    const panel = this.box(4.6, 2.6, 0.24, 'marble', { repeat: [3, 2] });
    panel.position.set(0, 0, 0);
    g.add(panel);
    const goldMat = this.renderer.glow({ color: 0xb8963c });
    for (let i = 0; i < 3; i++) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 14), goldMat);
      disc.position.set(-1.3 + i * 1.3, 0.35, 0.14);
      g.add(disc);
      this._disposables.push(disc.geometry);
    }
    this._disposables.push(goldMat);
    g.position.set(p.x, 5.2, p.z + 0.2);
    this.group.add(g);
    this.crestSign = g;
  }

  pDesk(p) {
    const g = new THREE.Group();
    const top = this.box(p.w, 0.1, p.d, 'wood', { repeat: [2, 1] });
    top.position.y = 0.86;
    g.add(top);
    // legs + pedestal sides only, so desks read as furniture and not as blocks
    for (const sx of [-1, 1]) {
      const side = this.box(0.14, 0.8, p.d - 0.1, 'wood');
      side.position.set(sx * (p.w / 2 - 0.12), 0.42, 0);
      g.add(side);
    }
    const back = this.box(p.w - 0.2, 0.5, 0.12, 'wood', { repeat: [2, 1] });
    back.position.set(0, 0.58, -p.d / 2 + 0.18);
    g.add(back);
    // drawers
    for (let i = 0; i < 3; i++) {
      const dr = this.box(p.w * 0.3, 0.18, 0.04, 'wood');
      dr.position.set(p.w * 0.3, 0.3 + i * 0.22, p.d / 2);
      g.add(dr);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    /* waist-high: blocks walking, not bullets or sight (see Walkmesh.segmentBlocked) */
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2).low = true;
  }

  pBench(p) {
    const g = new THREE.Group();
    const seat = this.box(2.2, 0.12, 0.6, 'wood', { repeat: [2, 1] });
    seat.position.y = 0.46;
    g.add(seat);
    const back = this.box(2.2, 0.5, 0.1, 'wood', { repeat: [2, 1] });
    back.position.set(0, 0.74, -0.25);
    g.add(back);
    for (const x of [-0.9, 0.9]) {
      const leg = this.box(0.12, 0.46, 0.5, 'metal');
      leg.position.set(x, 0.23, 0);
      g.add(leg);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.1, p.z - 0.4, p.x + 1.1, p.z + 0.4).low = true;
  }

  pBoardedWindow(p) {
    const g = new THREE.Group();
    const frame = this.box(1.8, 1.9, 0.16, 'wood');
    frame.position.y = 2.2;
    g.add(frame);
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.6),
      new THREE.MeshBasicMaterial({ color: 0x1a2430 })
    );
    glass.position.set(0, 2.2, 0.1);
    g.add(glass);
    this._disposables.push(glass.geometry, glass.material);
    // planks
    for (let i = 0; i < 4; i++) {
      const plank = this.box(1.9, 0.22, 0.06, 'wood');
      plank.position.set((Math.random() - 0.5) * 0.15, 1.5 + i * 0.45, 0.16);
      plank.rotation.z = (Math.random() - 0.5) * 0.3;
      g.add(plank);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.z < 0 ? 0 : Math.PI;
    this.group.add(g);
  }

  pBookshelf(p) {
    const g = new THREE.Group();
    const h = 2.8;
    const frame = this.box(p.w, h, p.d, 'wood', { repeat: [1, 3] });
    frame.position.y = h / 2;
    g.add(frame);
    // book spines on both faces
    const tex = this.renderer.textureFromCanvas(T.bookSpine(), { repeat: [1, 3] });
    const bookMat = this.renderer.surface({ color: 0xffffff, map: tex });
    this._disposables.push(tex, bookMat);
    for (const side of [-1, 1]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(p.w * 0.78, h * 0.82), bookMat);
      face.position.set(0, h / 2 + 0.05, side * (p.d / 2 + 0.01));
      if (side < 0) face.rotation.y = Math.PI;
      g.add(face);
      this._disposables.push(face.geometry);
    }
    // shelf dividers
    for (let i = 1; i < 4; i++) {
      const shelf = this.box(p.w * 1.02, 0.08, p.d * 1.04, 'wood');
      shelf.position.y = (h / 4) * i;
      g.add(shelf);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2);
  }

  pReadingTable(p) {
    const g = new THREE.Group();
    const top = this.box(p.w, 0.12, p.d, 'wood', { repeat: [3, 1] });
    top.position.y = 0.82;
    g.add(top);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = this.box(0.14, 0.82, 0.14, 'wood');
      leg.position.set(sx * (p.w / 2 - 0.2), 0.41, sz * (p.d / 2 - 0.2));
      g.add(leg);
    }
    // scattered books
    for (let i = 0; i < 3; i++) {
      const b = this.box(0.5, 0.07, 0.36, 'wood');
      b.position.set(-0.9 + i * 0.9, 0.91, (Math.random() - 0.5) * 0.5);
      b.rotation.y = (Math.random() - 0.5) * 0.6;
      g.add(b);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerRect(p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2).low = true;
  }

  /**
   * A chest of drawers you have to OPEN.
   *
   * Items in a horror game should be found, not beamed at you. A glowing
   * octahedron on the carpet is hand-holding: it tells you exactly where to
   * walk and what is worth walking to. A drawer gives you nothing until you are
   * close enough to be offered "[E] SEARCH", and then it slides open and shows
   * you what is inside — or that there is nothing.
   *
   * p: { x, z, yaw, w, d, h, drawers, contents: [{ kind, qty }], id, empty }
   */
  pDrawer(p) {
    const g = new THREE.Group();
    const w = p.w || 1.15, h = p.h || 1.0, d = p.d || 0.58;
    const n = Math.max(1, p.drawers || 3);

    const carcass = this.box(w, h, d, 'wood', { repeat: [2, 2] });
    carcass.position.y = h / 2;
    g.add(carcass);

    // top surface, slightly proud so it catches the light
    const top = this.box(w + 0.08, 0.06, d + 0.08, 'wood', { repeat: [2, 1] });
    top.position.y = h + 0.03;
    g.add(top);

    /* Each drawer face is its own group so it can be pulled out on search.
       They all start flush; opening one is the whole point. */
    const faces = [];
    const faceH = (h - 0.12) / n;
    for (let i = 0; i < n; i++) {
      const fg = new THREE.Group();
      const face = this.box(w * 0.92, faceH * 0.86, 0.06, 'wood', { repeat: [2, 1] });
      fg.add(face);
      // brass pull
      const pull = this.box(0.26, 0.045, 0.05, 'metal');
      pull.position.set(0, 0, 0.05);
      fg.add(pull);
      fg.position.set(0, 0.09 + faceH * (i + 0.5), d / 2 + 0.03);
      fg.userData.closedZ = fg.position.z;
      fg.userData.openZ = fg.position.z + 0.34;
      g.add(fg);
      faces.push(fg);
    }

    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);

    // it is furniture: solid, and you stand in front of it to search
    const rot = p.yaw || 0;
    const halfW = Math.abs(Math.cos(rot)) * w / 2 + Math.abs(Math.sin(rot)) * d / 2;
    const halfD = Math.abs(Math.sin(rot)) * w / 2 + Math.abs(Math.cos(rot)) * d / 2;
    this.walk.addBlockerRect(p.x - halfW, p.z - halfD, p.x + halfW, p.z + halfD);

    this.interactables.push({
      type: 'drawer',
      id: p.id || ('drawer_' + Math.round(p.x * 10) + '_' + Math.round(p.z * 10)),
      x: p.x, z: p.z,
      // reach over the front edge from the room side; tight enough that two
      // chests a couple of metres apart do not both claim the same spot
      radius: 1.15,
      label: p.label || 'DRAWERS',
      contents: (p.contents || []).map((c) => ({ ...c })),
      searched: false,
      faces,
      group: g,
    });
    return g;
  }

  pLocker(p) {
    const g = new THREE.Group();
    const body = this.box(1.1, 2.3, 0.7, 'metal', { repeat: [1, 3] });
    body.position.y = 1.15;
    g.add(body);
    // doors
    for (const dx of [-0.27, 0.27]) {
      const door = this.box(0.5, 2.1, 0.06, 'metal', { repeat: [1, 2] });
      door.position.set(dx, 1.15, 0.37);
      g.add(door);
      const handle = this.box(0.06, 0.22, 0.08, 'metal');
      handle.position.set(dx + (dx > 0 ? -0.18 : 0.18), 1.15, 0.43);
      g.add(handle);
    }
    // vents
    for (let i = 0; i < 4; i++) {
      const v = this.box(0.34, 0.04, 0.02, 'metal');
      v.position.set(0, 1.9 + i * 0.08, 0.4);
      g.add(v);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 0.6, p.z - 0.4, p.x + 0.6, p.z + 0.4);

    this.interactables = this.interactables || [];
    this.interactables.push({
      type: 'locker', id: p.id, x: p.x, z: p.z, radius: 1.3,
      label: p.label || 'LOCKER', flag: p.flag || 'locker_open', mesh: g,
      code: p.code || null, contents: (p.contents || []).map((c) => ({ ...c })),
      openText: p.openText || null,
    });
  }

  pStarsBanner(p) {
    const g = new THREE.Group();
    const geo = new THREE.PlaneGeometry(5.2, 2.2);
    const c = document.createElement('canvas'); c.width = 64; c.height = 32;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#2a3a5a'; ctx.fillRect(0, 0, 64, 32);
    ctx.fillStyle = '#c8b040';
    ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center';
    ctx.fillText('S.T.A.R.S.', 32, 16);
    ctx.font = 'bold 5px monospace';
    ctx.fillText('SPECIAL TACTICS AND RESCUE', 32, 23);
    const tex = this.renderer.textureFromCanvas(c, { repeat: [1, 1], wrap: THREE.ClampToEdgeWrapping });
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p.x, 2.8, p.z + 0.1);
    this.group.add(m);
    this._disposables.push(geo, mat, tex);
  }

  pCellRow(p) {
    const g = new THREE.Group();
    const cellW = 3.0, cellD = 3.4;
    for (let i = 0; i < p.count; i++) {
      const cz = (i - (p.count - 1) / 2) * (cellD + 0.4);
      // back + side walls
      const back = this.box(cellW, 3.2, 0.18, 'jail', { repeat: [2, 3] });
      back.position.set(-cellW / 2 + 0.1, 1.6, cz);
      back.rotation.y = Math.PI / 2;
      g.add(back);
      // bars facing the corridor
      for (let b = 0; b < 8; b++) {
        const bar = this.box(0.07, 3.0, 0.07, 'metal');
        bar.position.set(cellW / 2, 1.5, cz - cellW / 2 + 0.25 + b * 0.36);
        g.add(bar);
      }
      const rail = this.box(0.1, 0.1, cellW, 'metal');
      rail.position.set(cellW / 2, 3.0, cz);
      g.add(rail);
      // bunk
      const bunk = this.box(1.1, 0.12, 2.0, 'metal');
      bunk.position.set(-cellW / 2 + 1.1, 0.6, cz);
      bunk.rotation.y = Math.PI / 2;
      g.add(bunk);
      const bunk2 = bunk.clone();
      bunk2.position.y = 1.25;
      g.add(bunk2);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    // solid row
    const span = p.count * (cellD + 0.4);
    if (Math.abs(p.yaw) > 1) this.walk.addBlockerRect(p.x - 1.8, p.z - span / 2, p.x + 1.8, p.z + span / 2);
    else this.walk.addBlockerRect(p.x - span / 2, p.z - 1.8, p.x + span / 2, p.z + 1.8);
  }

  pVault(p) {
    const g = new THREE.Group();
    const body = this.box(2.6, 2.8, 0.5, 'metal', { repeat: [2, 3] });
    body.position.set(0, 1.4, 0);
    g.add(body);
    // door
    const door = this.box(1.9, 2.4, 0.18, 'metal', { repeat: [2, 2] });
    door.position.set(0, 1.3, 0.3);
    g.add(door);
    // wheel
    const wheelGeo = new THREE.TorusGeometry(0.36, 0.06, 5, 12);
    const wheel = new THREE.Mesh(wheelGeo, this.renderer.surface({ color: 0x9aa2aa }));
    wheel.position.set(0, 1.4, 0.44);
    g.add(wheel);
    for (let i = 0; i < 4; i++) {
      const spoke = this.box(0.62, 0.06, 0.06, 'metal');
      spoke.position.set(0, 1.4, 0.44);
      spoke.rotation.z = (i / 4) * Math.PI;
      g.add(spoke);
    }
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.4, p.z - 0.4, p.x + 1.4, p.z + 0.4);
    this._disposables.push(wheelGeo, wheel.material);

    this.vault = { x: p.x, z: p.z, mesh: g, door, wheel: wheel, id: p.id };
    this.interactables = this.interactables || [];
    this.interactables.push({ type: 'vault', id: p.id, x: p.x, z: p.z + 0.9, radius: 1.5, label: 'VAULT', flag: 'vault_open' });
  }

  pVaultSwitch(p) {
    const g = new THREE.Group();
    const panel = this.box(1.0, 1.3, 0.14, 'metal', { repeat: [1, 1] });
    panel.position.set(0, 1.6, 0);
    g.add(panel);
    const lever = this.box(0.1, 0.5, 0.1, 'metal');
    lever.position.set(0, 1.5, 0.14);
    lever.rotation.x = -0.5;
    g.add(lever);
    // a bright red lamp and a red wash on the wall: the panel should read
    // from across the room, not only when you are standing on top of it
    const lampMat = this.renderer.glow({ color: 0xff2414 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), lampMat);
    lamp.position.set(0, 2.15, 0.14);
    g.add(lamp);
    this._disposables.push(lamp.geometry, lampMat);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    if (p.label) {
      this.pNeonSign({ x: p.x, y: 2.75, z: p.z + 0.1, w: 1.5, text: p.label, color: '#ff4a3a', bg: '#1a0806', font: 30, light: false });
    }
    this.addPointLight(0xff3424, 2.4, 6.5, p.x, 2.4, p.z + 0.7);

    this.interactables = this.interactables || [];
    this.interactables.push({
      // the reach point sits in front of the panel, not inside the wall
      type: 'switch', id: p.id || 'vault_switch', x: p.ax ?? p.x, z: p.az ?? (p.z + 0.8), radius: p.radius || 1.7,
      label: p.label || 'VAULT RELEASE', flag: p.flag || 'vault_open',
      also: p.alsoFlags || [], doneText: p.doneText || null, lamp, lampMat,
    });
  }

  pTerminal(p) {
    const g = new THREE.Group();
    const base = this.box(p.big ? 0.9 : 0.7, 0.16, 0.5, 'metal');
    base.position.y = p.y !== undefined ? 0 : 0.08;
    g.add(base);
    const stand = this.box(0.14, 0.34, 0.14, 'metal');
    stand.position.y = 0.32;
    g.add(stand);
    const screenMat = this.renderer.glow({ color: 0x3ad8a0 });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(p.big ? 0.8 : 0.6, p.big ? 0.55 : 0.4), screenMat);
    screen.position.set(0, 0.66, 0.09);
    screen.rotation.x = -0.18;
    g.add(screen);
    const bezel = this.box(p.big ? 0.9 : 0.68, p.big ? 0.66 : 0.5, 0.1, 'metal');
    bezel.position.set(0, 0.64, 0);
    g.add(bezel);
    this._disposables.push(screen.geometry, screenMat);
    g.position.set(p.x, p.y || 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.terminals = this.terminals || [];
    this.terminals.push({ x: p.x, z: p.z, screenMat, mesh: g });
  }

  pElevator(p) {
    const g = new THREE.Group();
    const frame = this.box(2.6, 2.6, 0.4, 'metal', { repeat: [2, 2] });
    frame.position.set(0, 1.3, 0);
    g.add(frame);
    for (const dx of [-0.62, 0.62]) {
      const door = this.box(1.1, 2.3, 0.1, 'metal', { repeat: [1, 3] });
      door.position.set(dx, 1.2, 0.24);
      g.add(door);
    }
    const lampMat = this.renderer.glow({ color: 0x8a2018 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 5), lampMat);
    lamp.position.set(0, 2.75, 0.24);
    g.add(lamp);
    this._disposables.push(lamp.geometry, lampMat);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.interactables = this.interactables || [];
    this.interactables.push({
      type: 'elevator', id: p.id, x: p.x, z: p.z + 1.2, radius: 1.6,
      label: 'ELEVATOR', flag: 'elevator_fixed', lampMat,
    });
  }

  pPillarBlock(p) {
    // low concrete parking pillar with painted number
    const col = this.box(0.9, 5.0, 0.9, 'garage', { repeat: [1, 4] });
    col.position.set(p.x, 2.5, p.z);
    this.group.add(col);
    this.walk.addBlockerCircle(p.x, p.z, 0.62);
  }

  pStasisPod(p) {
    const g = new THREE.Group();
    const base = this.box(0.9, 0.35, 0.9, 'metal');
    base.position.y = 0.17;
    g.add(base);
    const glassMat = new THREE.MeshLambertMaterial({
      color: 0x8fc8d8, transparent: true, opacity: 0.34, flatShading: true,
    });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 2.0, 8), glassMat);
    tube.position.y = 1.3;
    g.add(tube);
    // something inside
    const innerMat = this.renderer.surface({ color: 0x6a7a72 });
    const innerGeo = THREE.CapsuleGeometry
      ? new THREE.CapsuleGeometry(0.18, 0.8, 3, 5)
      : new THREE.CylinderGeometry(0.18, 0.18, 1.0, 6);
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.y = 1.2;
    g.add(inner);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.16, 8), this.renderer.surface({ color: 0x5a6268 }));
    cap.position.y = 2.35;
    g.add(cap);
    // fluid glow
    const glowMat = this.renderer.glow({ color: 0x3aa8c8, opacity: 0.3 });
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.9, 8), glowMat);
    glow.position.y = 1.3;
    g.add(glow);
    this._disposables.push(glassMat, innerMat, cap.geometry, cap.material, glow.geometry, glowMat, tube.geometry);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 0.55);
    this.pods = this.pods || [];
    this.pods.push({ x: p.x, z: p.z, glowMat, id: p.id });
  }

  pCentrifuge(p) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 1.1, 10), this.renderer.surface({ color: 0xc0c8cc }));
    body.position.y = 0.55;
    g.add(body);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.14, 10), this.renderer.surface({ color: 0x8a9498 }));
    lid.position.y = 1.16;
    g.add(lid);
    const lampMat = this.renderer.glow({ color: 0x40d090 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 5, 4), lampMat);
    lamp.position.set(0.4, 1.0, 0.6);
    g.add(lamp);
    this._disposables.push(body.geometry, body.material, lid.geometry, lid.material, lamp.geometry, lampMat);
    g.position.set(p.x, 0, p.z);
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 0.85);
  }

  pGurney(p) {
    const g = new THREE.Group();
    const bed = this.box(0.9, 0.1, 2.0, 'metal', { repeat: [1, 2] });
    bed.position.y = 0.85;
    g.add(bed);
    const sheet = this.box(0.86, 0.16, 1.7, 'concrete');
    sheet.position.y = 0.96;
    g.add(sheet);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = this.box(0.07, 0.85, 0.07, 'metal');
      leg.position.set(sx * 0.36, 0.42, sz * 0.85);
      g.add(leg);
    }
    // blood pooling under it
    const bloodGeo = new THREE.PlaneGeometry(1.6, 2.4);
    bloodGeo.rotateX(-Math.PI / 2);
    const bloodMat = new THREE.MeshBasicMaterial({ color: 0x3a0806, transparent: true, opacity: 0.6, depthWrite: false });
    const blood = new THREE.Mesh(bloodGeo, bloodMat);
    blood.position.y = 0.02;
    g.add(blood);
    this._disposables.push(bloodGeo, bloodMat);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 0.55, p.z - 1.1, p.x + 0.55, p.z + 1.1).low = true;
  }

  pFilmPoster(p) {
    const g = new THREE.Group();
    const geo = new THREE.PlaneGeometry(1.2, 1.7);
    const c = document.createElement('canvas'); c.width = 32; c.height = 48;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#d8cfb8'; ctx.fillRect(0, 0, 32, 48);
    ctx.fillStyle = '#8a1a12'; ctx.fillRect(2, 2, 28, 20);
    ctx.fillStyle = '#d8cfb8'; ctx.font = 'bold 5px monospace'; ctx.textAlign = 'center';
    ctx.fillText('DARK', 16, 10); ctx.fillText('ROOM', 16, 17);
    ctx.fillStyle = '#22303a'; ctx.fillRect(4, 26, 24, 18);
    ctx.fillStyle = '#d8cfb8'; ctx.font = 'bold 3px monospace';
    ctx.fillText('DO NOT', 16, 32); ctx.fillText('ENTER', 16, 37);
    const tex = this.renderer.textureFromCanvas(c, { repeat: [1, 1], wrap: THREE.ClampToEdgeWrapping });
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
    m.position.set(p.x, 2.0, p.z);
    m.rotation.y = Math.PI / 2;
    g.add(m);
    this.group.add(g);
    this._disposables.push(geo, tex, m.material);
  }

  /* ---------------- runtime ---------------- */
  /* ---------------- Hollow Creek prologue props ---------------- */

  /** coin-op washer, or a stacked pair of dryers with `stack: 2` */
  pWasher(p) {
    const g = new THREE.Group();
    const stack = p.stack || 1;
    const unitH = stack > 1 ? 0.86 : 0.95;
    const shell = this.renderer.surface({ color: p.tint ?? 0xd6d3c8 });
    const dark = this.renderer.surface({ color: 0x1a2026 });
    const rim = this.renderer.surface({ color: 0x8a8e90 });
    /* The face details stand clear of the cabinet (4-6 cm, not 5 mm) AND carry
       a slope-scaled depth bias. The PS1 vertex snap shifts triangles by up to
       half a screen cell, which at the steep angles of a fixed camera is far
       more depth error than a few millimetres of separation can absorb. */
    for (const m of [dark, rim]) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4; }
    const doorGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.06, 12);
    doorGeo.rotateX(Math.PI / 2);
    const rimGeo = new THREE.RingGeometry(0.24, 0.31, 12);
    const panelGeo = new THREE.BoxGeometry(0.76, 0.1, 0.06);
    this._disposables.push(shell, dark, rim, doorGeo, rimGeo, panelGeo);
    for (let i = 0; i < stack; i++) {
      const y0 = i * unitH;
      const body = this.box(0.8, unitH - 0.02, 0.74, 'metal', { tint: p.tint ?? 0xd6d3c8, repeat: [1, 1] });
      body.material = shell;
      body.position.y = y0 + unitH / 2;
      g.add(body);
      // porthole: a short drum standing 6 cm proud of the cabinet face (z = 0.37)
      const door = new THREE.Mesh(doorGeo, dark);
      door.position.set(0, y0 + unitH * 0.48, 0.40);
      // chrome rim sits around the drum, never over it
      const ring = new THREE.Mesh(rimGeo, rim);
      ring.position.set(0, door.position.y, 0.415);
      g.add(door, ring);
      const panel = new THREE.Mesh(panelGeo, rim);
      panel.position.set(0, y0 + unitH - 0.1, 0.39);
      g.add(panel);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    const blk = this.walk.addBlockerRect(p.x - 0.45, p.z - 0.45, p.x + 0.45, p.z + 0.45);
    if (stack < 2) blk.low = true;          // a single washer is waist-high; stacked dryers are not
    return g;
  }

  /** a lit storefront / road sign drawn from text, faces +Z rotated by yaw */
  pNeonSign(p) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = p.bg || '#0a0c0e';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = p.color || '#ff5a8a';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, 248, 56);
    ctx.fillStyle = p.color || '#ff5a8a';
    ctx.font = `bold ${p.font || 26}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = String(p.text || '').split('\n');
    lines.forEach((ln, i) => ctx.fillText(ln, 128, 32 + (i - (lines.length - 1) / 2) * 24));
    const tex = this.renderer.textureFromCanvas(c, { repeat: [1, 1], wrap: THREE.ClampToEdgeWrapping });
    const mat = p.lit === false ? this.renderer.surface({ map: tex }) : this.renderer.glow({ map: tex, color: 0xffffff });
    // signs hang just off a wall: bias them forward so they never sink into it
    mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -4;
    const w = p.w || 3, h = p.h || w / 4;
    const geo = new THREE.PlaneGeometry(w, h);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p.x, p.y ?? 3.2, p.z);
    m.rotation.y = p.yaw || 0;
    this.group.add(m);
    this._disposables.push(tex, mat, geo);
    if (p.post) {
      const post = this.box(0.12, p.y ?? 2, 0.12, 'metal');
      post.position.set(p.x, (p.y ?? 2) / 2 - h / 2, p.z - 0.05);
      this.group.add(post);
    }
    if (p.lit !== false && p.light !== false) {
      const col = new THREE.Color(p.color || '#ff5a8a').getHex();
      this.addPointLight(col, p.lightI ?? 1.6, 7, p.x, (p.y ?? 3.2) - 0.4, p.z + 0.8 * Math.cos(p.yaw || 0));
    }
    return m;
  }

  /** a parked vehicle from vehicles.js — solid, and its light bar can strobe */
  pVehicle(p) {
    const build = VEHICLE_BUILDERS[p.kind] || VEHICLE_BUILDERS.cruiser;
    const v = build(this.renderer, { lightsOn: !!p.lightsOn });
    v.group.position.set(p.x, 0, p.z);
    v.group.rotation.y = p.yaw || 0;
    this.group.add(v.group);
    this._disposables.push(v);
    this.vehicles = this.vehicles || [];
    this.vehicles.push(v);
    if (p.solid !== false) this.vehicleBlocker(p.x, p.z, p.yaw || 0, v.length, v.width);
    return v;
  }

  /** axis-aligned blocker covering a vehicle's rotated footprint */
  vehicleBlocker(x, z, yaw, length, width) {
    const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
    const hx = (s * length + c * width) / 2;
    const hz = (c * length + s * width) / 2;
    return this.walk.addBlockerRect(x - hx, z - hz, x + hx, z + hz);
  }

  /** dark moving water far below a bridge deck */
  pWater(p) {
    const geo = new THREE.PlaneGeometry(p.w, p.d, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: p.color ?? 0x0b141a, fog: true });
    this.renderer._patch(mat);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p.x, p.y ?? -4, p.z);
    this.group.add(m);
    this._disposables.push(geo, mat);
    return m;
  }

  /* ---------------- Hollow Creek: Sheriff's Office props ---------------- */

  /** a flag on a pole with a brass finial — lobby dressing */
  pFlagStand(p) {
    const g = new THREE.Group();
    const base = this.box(0.6, 0.12, 0.6, 'metal');
    base.position.y = 0.06;
    g.add(base);
    const pole = this.box(0.07, 3.0, 0.07, 'metal');
    pole.position.y = 1.56;
    g.add(pole);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), this.renderer.surface({ color: 0xc8a030 }));
    finial.position.y = 3.12;
    g.add(finial);
    const cloth = this.box(0.04, 1.1, 1.4, 'concrete', { tint: p.color ?? 0x2a4a7a, repeat: [1, 1] });
    cloth.position.set(0, 2.3, 0.74);
    cloth.rotation.x = 0.12;
    g.add(cloth);
    this._disposables.push(finial.geometry, finial.material);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerCircle(p.x, p.z, 0.4);
  }

  /** a detective's case board: pinned photos, notes and red string */
  pCaseBoard(p) {
    const g = new THREE.Group();
    const frame = this.box(p.w || 4.4, 2.0, 0.08, 'wood', { repeat: [2, 1] });
    g.add(frame);
    const cork = this.box((p.w || 4.4) - 0.2, 1.8, 0.02, 'crate', { tint: 0xb08a5a, repeat: [2, 1] });
    cork.position.z = 0.05;
    g.add(cork);
    const paper = this.renderer.surface({ color: 0xe0dccc });
    const photo = this.renderer.surface({ color: 0x3a3a40 });
    const red = this.renderer.glow({ color: 0xb02020 });
    this._disposables.push(paper, photo, red);
    const pins = [[-1.6, 0.5], [-0.7, -0.4], [0.2, 0.55], [1.1, -0.3], [1.7, 0.45], [-1.2, -0.55], [0.6, 0.05]];
    pins.forEach(([x, y], i) => {
      const geo = new THREE.BoxGeometry(i % 3 === 0 ? 0.42 : 0.34, i % 3 === 0 ? 0.32 : 0.44, 0.01);
      const m = new THREE.Mesh(geo, i % 2 ? photo : paper);
      m.position.set(x, y, 0.07);
      m.rotation.z = ((i * 37) % 9 - 4) * 0.03;
      g.add(m);
      this._disposables.push(geo);
    });
    // string between the pins
    for (let i = 0; i < pins.length - 1; i++) {
      const [x1, y1] = pins[i], [x2, y2] = pins[i + 1];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const geo = new THREE.BoxGeometry(len, 0.015, 0.01);
      const m = new THREE.Mesh(geo, red);
      m.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0.085);
      m.rotation.z = Math.atan2(y2 - y1, x2 - x1);
      g.add(m);
      this._disposables.push(geo);
    }
    for (const m of [paper, photo, red]) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4; }
    g.position.set(p.x, p.y ?? 2.2, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
  }

  /** a wall keypad: lit buttons, a small readout; entering its code sets a flag */
  pKeypad(p) {
    const g = new THREE.Group();
    const plate = this.box(0.34, 0.5, 0.06, 'metal');
    g.add(plate);
    const lit = this.renderer.glow({ color: 0x9ae0a0 });
    const screenMat = this.renderer.glow({ color: 0x1a3a22 });
    lit.polygonOffset = screenMat.polygonOffset = true;
    lit.polygonOffsetFactor = screenMat.polygonOffsetFactor = -2;
    lit.polygonOffsetUnits = screenMat.polygonOffsetUnits = -4;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.08), screenMat);
    screen.position.set(0, 0.16, 0.035);
    g.add(screen);
    const keyGeo = new THREE.PlaneGeometry(0.06, 0.05);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
      const k = new THREE.Mesh(keyGeo, lit);
      k.position.set(-0.08 + c * 0.08, 0.06 - r * 0.07, 0.035);
      g.add(k);
    }
    this._disposables.push(lit, screenMat, screen.geometry, keyGeo);
    g.position.set(p.x, p.y ?? 1.4, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.interactables = this.interactables || [];
    this.interactables.push({
      type: 'keypad', id: p.id, x: p.ax ?? p.x, z: p.az ?? p.z, radius: p.radius || 1.25,
      label: p.label || 'KEYPAD', code: String(p.code), flag: p.flag,
      requires: p.requires || null, lockedText: p.lockedText || null,
      contents: (p.contents || []).map((c) => ({ ...c })), screenMat, doneText: p.doneText || null,
    });
  }

  /** a skid-mounted diesel generator with a control box and an exhaust stack */
  pGenerator(p) {
    const g = new THREE.Group();
    const skid = this.box(2.6, 0.2, 1.4, 'metal');
    skid.position.y = 0.1;
    g.add(skid);
    const engine = this.box(1.5, 1.1, 1.1, 'metal', { tint: 0x5a6a4a });
    engine.position.set(-0.4, 0.75, 0);
    g.add(engine);
    const tank = this.box(0.9, 0.7, 1.2, 'metal', { tint: 0x8a3a2a });
    tank.position.set(0.8, 0.55, 0);
    g.add(tank);
    const stack = this.box(0.16, 1.6, 0.16, 'metal');
    stack.position.set(-0.9, 1.9, -0.35);
    g.add(stack);
    const box = this.box(0.5, 0.6, 0.2, 'metal');
    box.position.set(0.3, 1.5, 0.5);
    g.add(box);
    const lampMat = this.renderer.glow({ color: 0x551010 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 5), lampMat);
    lamp.position.set(0.3, 1.72, 0.62);
    g.add(lamp);
    this._disposables.push(lamp.geometry, lampMat);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.walk.addBlockerRect(p.x - 1.4, p.z - 0.8, p.x + 1.4, p.z + 0.8).low = true;
    this.interactables = this.interactables || [];
    this.interactables.push({
      type: 'generator', id: p.id || 'generator', x: p.ax ?? p.x, z: p.az ?? (p.z + 1.3), radius: 1.6,
      label: 'GENERATOR', lampMat, mesh: g,
    });
    this.generator = { lampMat, mesh: g };
  }

  /** a corrugated roll-up vehicle door set into a wall (visual) */
  pShutter(p) {
    const g = new THREE.Group();
    const w = p.w || 3.6, h = p.h || 3.2;
    const slab = this.box(w, h, 0.12, 'garage', { tint: 0x8a8e90, repeat: [2, 2] });
    slab.position.y = h / 2;
    g.add(slab);
    const rib = this.renderer.surface({ color: 0x5a5e60 });
    this._disposables.push(rib);
    for (let i = 0; i < 9; i++) {
      const geo = new THREE.BoxGeometry(w, 0.05, 0.04);
      const r = new THREE.Mesh(geo, rib);
      r.position.set(0, 0.25 + i * (h - 0.4) / 8, 0.08);
      g.add(r);
      this._disposables.push(geo);
    }
    rib.polygonOffset = true; rib.polygonOffsetFactor = -2; rib.polygonOffsetUnits = -4;
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    this.shutter = { mesh: slab, group: g, h };
  }

  /** a bank of morgue cold-chamber doors along a wall */
  pMorgueWall(p) {
    const g = new THREE.Group();
    const cols = p.cols || 3, rows = 3, cw = 0.9, ch = 0.72;
    const body = this.box(cols * cw + 0.2, rows * ch + 0.3, 0.9, 'labwall', { repeat: [2, 2] });
    body.position.y = (rows * ch + 0.3) / 2;
    g.add(body);
    const door = this.renderer.surface({ color: 0xb8bcbc });
    const handle = this.renderer.surface({ color: 0x5a5e60 });
    door.polygonOffset = handle.polygonOffset = true;
    door.polygonOffsetFactor = handle.polygonOffsetFactor = -2;
    door.polygonOffsetUnits = handle.polygonOffsetUnits = -4;
    this._disposables.push(door, handle);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const geo = new THREE.BoxGeometry(cw - 0.12, ch - 0.12, 0.05);
      const d = new THREE.Mesh(geo, door);
      d.position.set(-((cols - 1) * cw) / 2 + c * cw, 0.2 + ch / 2 + r * ch, 0.47);
      g.add(d);
      const hg = new THREE.BoxGeometry(0.2, 0.05, 0.06);
      const hm = new THREE.Mesh(hg, handle);
      hm.position.set(d.position.x + 0.2, d.position.y, 0.51);
      g.add(hm);
      this._disposables.push(geo, hg);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw || 0;
    this.group.add(g);
    // footprint, rotated
    const len = cols * cw + 0.2, dep = 0.9;
    const along = Math.abs(Math.cos(p.yaw || 0)) > 0.5;
    const hx = (along ? len : dep) / 2, hz = (along ? dep : len) / 2;
    this.walk.addBlockerRect(p.x - hx, p.z - hz, p.x + hx, p.z + hz);
  }

  /** an invisible interaction point (radio console, notes on a wall, ...) */
  pHotspot(p) {
    this.interactables = this.interactables || [];
    this.interactables.push({
      type: p.action, id: p.id, x: p.x, z: p.z, radius: p.radius || 1.4, label: p.label || '',
    });
  }

  update(dt, camera, t) {
    for (const f of this.flames) f.update(dt, camera);
    for (const v of this.vehicles || []) v.update(t);
    if (this.emberField) this.emberField.update(dt);
    for (const npc of this.guideNpcs) {
      if (npc.dying) continue;
      npc.figure.rig.rotation.x = -Math.PI / 2 + Math.sin(t * 1.4) * 0.018;
      npc.marker.position.y = 1.05 + Math.sin(t * 2.4) * 0.08;
      npc.marker.rotation.y += dt * 1.2;
    }
    // lamp flicker
    for (const l of this.lamps) {
      if (l.broken || !l.light) continue;
      l.flicker += dt;
      const n = Math.sin(l.flicker * 13.1) * 0.06 + Math.sin(l.flicker * 31.7) * 0.04 + (Math.random() - 0.5) * 0.05;
      l.light.intensity = Math.max(0.4, l.light.userData.base ?? (l.light.userData.base = l.light.intensity)) * (1 + n);
    }
    if (this.clockHands) {
      this.clockHands[0].rotation.z = -((t * 0.05) % (Math.PI * 2));
      this.clockHands[1].rotation.z = -((t * 0.6) % (Math.PI * 2));
    }
    if (this.gearMesh) this.gearMesh.rotation.z += dt * 0.25;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh || o.isPoints || o.isSprite) {
        if (o.geometry) o.geometry.dispose();
      }
    });
    for (const d of this._disposables) {
      try { d.dispose && d.dispose(); } catch (_) {}
    }
    for (const f of this.flames) f.light && f.light.dispose && f.light.dispose();
    if (this.emberField) this.emberField.dispose();
    this._matCache.clear();
    this.group.clear();
  }
}

export function buildZone(zoneData, renderer) {
  return new ZoneInstance(zoneData, renderer);
}

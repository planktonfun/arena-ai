// ============================================================
// effects.js — billboard fire, embers, smoke and spark pools.
// All sprite work, zero assets: canvases from textures.js.
// ============================================================
import * as THREE from 'three';
import { spriteFire, spriteSmoke, spriteGlow, T } from './textures.js';

const T_bloodSplat = (seed) => T.splat(seed);

let _fireTexBase = null;
let _smokeTexBase = null;
let _glowTex = null;

function fireTex() {
  if (!_fireTexBase) {
    const t = new THREE.CanvasTexture(spriteFire());
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.repeat.set(0.25, 1);
    t.colorSpace = THREE.SRGBColorSpace;
    _fireTexBase = t;
  }
  return _fireTexBase.clone();
}
function smokeTex() {
  if (!_smokeTexBase) {
    const t = new THREE.CanvasTexture(spriteSmoke());
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.repeat.set(0.25, 1);
    t.colorSpace = THREE.SRGBColorSpace;
    _smokeTexBase = t;
  }
  return _smokeTexBase.clone();
}
function glowTex() {
  if (!_glowTex) {
    const t = new THREE.CanvasTexture(spriteGlow());
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    _glowTex = t;
  }
  return _glowTex;
}

/* ------------------------------------------------------------------ */
/** A single burning flame made from stacked billboards + optional light */
export class Flame {
  constructor({ x, y = 0, z, scale = 1, light = true, lightColor = 0xff7a22, lightI = 1.6 }) {
    this.group = new THREE.Group();
    this.group.position.set(x, y, z);
    this.scale = scale;
    this.sprites = [];
    this.flick = Math.random() * 10;

    const pops = [
      { s: 1.5, y: 0.55, life: 1.0, op: 0.95 },
      { s: 1.05, y: 0.95, life: 1.3, op: 0.8 },
      { s: 0.7, y: 1.35, life: 1.6, op: 0.55 },
      { s: 0.42, y: 1.7, life: 1.9, op: 0.35 },
    ];
    pops.forEach((p, i) => {
      const tex = fireTex();
      tex.offset.x = Math.random() * 0.75;
      const mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, opacity: p.op,
        blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffffff, fog: true,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(p.s * scale * 1.5, p.s * scale * 2.0, 1);
      sp.position.y = p.y * scale;
      sp.userData = { base: p.s * scale, phase: i * 0.37 + Math.random() };
      this.sprites.push(sp);
      this.group.add(sp);
    });

    // smoke column above the flame
    for (let i = 0; i < 3; i++) {
      const tex = smokeTex();
      tex.offset.x = Math.random() * 0.75;
      const mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, opacity: 0.16 + i * 0.05, depthWrite: false,
        color: 0x4a4642, fog: true,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.setScalar((1.6 + i * 0.9) * scale);
      sp.position.y = (1.9 + i * 1.1) * scale;
      sp.userData = { base: (1.6 + i * 0.9) * scale, phase: Math.random() * 6, smoke: true, drift: (Math.random() - 0.5) * 0.4 };
      this.sprites.push(sp);
      this.group.add(sp);
    }

    if (light) {
      this.light = new THREE.PointLight(lightColor, lightI * scale, 9 * scale, 2);
      this.light.position.set(0, 1.0 * scale, 0);
      this.group.add(this.light);
    }
    this.t = 0;
  }

  update(dt, camera) {
    this.t += dt;
    for (const sp of this.sprites) {
      const ud = sp.userData;
      if (ud.smoke) {
        sp.position.y += dt * 0.45;
        if (sp.position.y > (2.0 + ud.base) * 1.9) sp.position.y = 1.7 * this.scale;
        sp.position.x = Math.sin(this.t * 0.5 + ud.phase) * 0.28 * this.scale + ud.drift * this.t % 1;
        const life = (Math.sin(this.t * 0.7 + ud.phase) + 1) * 0.5;
        sp.material.opacity = 0.09 + life * 0.14;
        sp.scale.setScalar(ud.base * (1 + life * 0.35));
        // animate flipbook
        sp.material.map.offset.x = Math.floor(((this.t * 6 + ud.phase * 10) % 4)) * 0.25;
      } else {
        const life = (Math.sin(this.t * 7 + ud.phase * 6.28) + 1) * 0.5;
        sp.material.opacity = 0.5 + life * 0.45;
        sp.scale.set(ud.base * (1.2 + life * 0.55) * 1.5, ud.base * (1.7 + life * 0.7) * 2.0, 1);
        sp.position.x = Math.sin(this.t * 5 + ud.phase * 4) * 0.06 * this.scale;
        sp.material.map.offset.x = Math.floor(((this.t * 12 + ud.phase * 10) % 4)) * 0.25;
      }
    }
    if (this.light) {
      const f = 0.72 + Math.sin(this.t * 11.3) * 0.12 + Math.sin(this.t * 23.7) * 0.08 + Math.random() * 0.1;
      this.light.intensity = 1.5 * this.scale * f;
    }
  }
}

/* ------------------------------------------------------------------ */
/** Drifting ember points — cheap, sells the burning city */
export class EmberField {
  constructor(count = 180, radius = 22) {
    this.count = count;
    const pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * radius * 2;
      pos[i * 3 + 1] = Math.random() * 9;
      pos[i * 3 + 2] = (Math.random() - 0.5) * radius * 2;
      this.vel[i * 3] = (Math.random() - 0.5) * 0.25;
      this.vel[i * 3 + 1] = 0.25 + Math.random() * 0.75;
      this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.25;
      this.phase[i] = Math.random() * 6.28;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xff8a3a, size: 0.11, sizeAttenuation: true,
      transparent: true, opacity: 0.9, depthWrite: false,
      blending: THREE.AdditiveBlending, map: glowTex(), fog: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.radius = radius;
    this.t = 0;
  }
  update(dt) {
    this.t += dt;
    const p = this.points.geometry.attributes.position;
    const a = p.array;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      a[i3] += (this.vel[i3] + Math.sin(this.t * 1.7 + this.phase[i]) * 0.35) * dt;
      a[i3 + 1] += this.vel[i3 + 1] * dt;
      a[i3 + 2] += (this.vel[i3 + 2] + Math.cos(this.t * 1.3 + this.phase[i]) * 0.3) * dt;
      if (a[i3 + 1] > 10) { a[i3 + 1] = -0.2; a[i3] = (Math.random() - 0.5) * this.radius * 1.6; a[i3 + 2] = (Math.random() - 0.5) * this.radius * 1.6; }
    }
    p.needsUpdate = true;
    this.points.material.opacity = 0.6 + Math.sin(this.t * 2.4) * 0.18;
  }
  dispose() { this.points.geometry.dispose(); this.points.material.dispose(); }
}

/* ------------------------------------------------------------------ */
/** Pooled smoke puffs + sparks for explosions / impacts */
export class PuffPool {
  constructor(scene, size = 40) {
    this.scene = scene;
    this.items = [];
    this.idx = 0;
    for (let i = 0; i < size; i++) {
      const tex = smokeTex();
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, color: 0x777069, fog: true });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      scene.add(sp);
      this.items.push({ sp, life: 0, max: 1, vy: 0, vx: 0, vz: 0, grow: 1, spin: 0, tex });
    }
  }
  spawn(x, y, z, { scale = 1.2, life = 1.6, color = 0x777069, opacity = 0.5, vy = 0.7, spread = 0.2, additive = false } = {}) {
    const it = this.items[this.idx];
    this.idx = (this.idx + 1) % this.items.length;
    it.sp.position.set(x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread);
    it.sp.scale.setScalar(scale);
    it.sp.material.color.setHex(color);
    it.sp.material.opacity = opacity;
    it.sp.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    it.sp.material.needsUpdate = true;
    it.sp.visible = true;
    it.life = 0; it.max = life; it.scale = scale; it.vy = vy;
    it.vx = (Math.random() - 0.5) * 1.2;
    it.vz = (Math.random() - 0.5) * 1.2;
    it.grow = 1 + Math.random() * 1.4;
    return it;
  }
  burst(x, y, z, n = 10, opts = {}) {
    for (let i = 0; i < n; i++) {
      this.spawn(x + (Math.random() - 0.5) * 0.6, y + Math.random() * 0.6, z + (Math.random() - 0.5) * 0.6, {
        scale: (opts.scale || 1.1) * (0.6 + Math.random() * 0.9),
        life: (opts.life || 1.5) * (0.6 + Math.random() * 0.8),
        opacity: (opts.opacity || 0.45) * (0.6 + Math.random() * 0.7),
        color: opts.color || 0x777069,
        vy: (opts.vy || 0.8) * (0.5 + Math.random()),
        spread: opts.spread || 0.5,
        additive: opts.additive,
      });
    }
  }
  update(dt) {
    for (const it of this.items) {
      if (!it.sp.visible) continue;
      it.life += dt;
      const t = it.life / it.max;
      if (t >= 1) { it.sp.visible = false; continue; }
      it.sp.position.x += it.vx * dt;
      it.sp.position.y += it.vy * dt;
      it.sp.position.z += it.vz * dt;
      it.vy *= (1 - dt * 0.7);
      const s = it.scale * (1 + t * it.grow);
      it.sp.scale.setScalar(s);
      it.sp.material.opacity = (1 - t) * (1 - t) * 0.75;
      it.sp.material.map.offset.x = Math.floor(((it.life * 8) % 4)) * 0.25;
    }
  }
  dispose() {
    for (const it of this.items) { it.sp.material.dispose(); this.scene.remove(it.sp); }
  }
}

/* ------------------------------------------------------------------ */
/** Short-lived additive flash sprite (muzzle flash, impacts, ice) */
export class FlashPool {
  constructor(scene, size = 14) {
    this.scene = scene;
    this.items = [];
    this.idx = 0;
    for (let i = 0; i < size; i++) {
      const mat = new THREE.SpriteMaterial({
        map: glowTex(), transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, color: 0xffcc66, fog: true,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      scene.add(sp);
      this.items.push({ sp, life: 0, max: 0.1, base: 1 });
    }
  }
  flash(x, y, z, { color = 0xffcc66, size = 1.0, life = 0.09 } = {}) {
    const it = this.items[this.idx];
    this.idx = (this.idx + 1) % this.items.length;
    it.sp.position.set(x, y, z);
    it.sp.material.color.setHex(color);
    it.sp.material.opacity = 1;
    it.sp.visible = true;
    it.sp.scale.setScalar(size);
    it.base = size; it.life = 0; it.max = life;
  }
  update(dt) {
    for (const it of this.items) {
      if (!it.sp.visible) continue;
      it.life += dt;
      const t = it.life / it.max;
      if (t >= 1) { it.sp.visible = false; continue; }
      it.sp.material.opacity = 1 - t;
      it.sp.scale.setScalar(it.base * (1 + t * 0.7));
    }
  }
  dispose() {
    for (const it of this.items) { it.sp.material.dispose(); this.scene.remove(it.sp); }
  }
}

/* ============================================================
   BloodSystem — sprays, growing pools, and screen droplets.

   Three layers, because RE2 blood is read at three distances:
     1. floor pools   — persist, expand, never fade (the room remembers)
     2. arc droplets  — short-lived sprites flung from the wound
     3. screen beads  — drips on the lens when something bites you
   ============================================================ */

const _splatCache = new Map();
let _impactBloodTex = null;
function splatTex(renderer, seed) {
  const key = seed % 5;
  if (!_splatCache.has(key)) {
    const t = renderer.textureFromCanvas(T_bloodSplat(key), { repeat: [1, 1] });
    _splatCache.set(key, t);
  }
  return _splatCache.get(key);
}

// Spent casings bounce once, sound on impact, and are bounded per room.
export class ShellSystem {
  constructor(game) {
    this.game = game;
    this.items = [];
    this.geometry = new THREE.CylinderGeometry(0.025, 0.025, 0.11, 6);
    this.material = new THREE.MeshStandardMaterial({ color: 0xc6a451, metalness: 0.65, roughness: 0.38 });
    this.shotgunMaterial = new THREE.MeshStandardMaterial({ color: 0x922c22, metalness: 0.2, roughness: 0.5 });
    this.max = 40;
  }

  eject(position, yaw, shotgun = false) {
    const mesh = new THREE.Mesh(this.geometry, shotgun ? this.shotgunMaterial : this.material);
    mesh.position.copy(position);
    mesh.rotation.z = Math.PI / 2;
    this.game.scene.add(mesh);
    const speed = 1.1 + Math.random() * 0.45;
    this.items.push({ mesh, vx: Math.cos(yaw) * speed, vz: -Math.sin(yaw) * speed,
      vy: 1.8 + Math.random() * 0.4, age: 0, landed: false });
    while (this.items.length > this.max) this.game.scene.remove(this.items.shift().mesh);
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const shell = this.items[i];
      shell.age += dt;
      if (!shell.landed) {
        shell.vy -= 9.8 * dt;
        shell.mesh.position.x += shell.vx * dt;
        shell.mesh.position.z += shell.vz * dt;
        shell.mesh.position.y += shell.vy * dt;
        shell.mesh.rotation.x += dt * 14;
        shell.mesh.rotation.z += dt * 11;
        if (shell.mesh.position.y <= 0.08) {
          shell.mesh.position.y = 0.08;
          shell.mesh.rotation.set(0, shell.mesh.rotation.y, Math.PI / 2);
          shell.landed = true;
          const pan = Math.max(-1, Math.min(1, (shell.mesh.position.x - (this.game.player?.x ?? 0)) * 0.06));
          this.game.audio.shellLand?.(pan);
        }
      }
      if (shell.age >= 12) {
        this.game.scene.remove(shell.mesh);
        this.items.splice(i, 1);
      }
    }
  }

  clear() {
    for (const item of this.items) this.game.scene.remove(item.mesh);
    this.items.length = 0;
  }
}

export class BloodSystem {
  constructor(game) {
    this.game = game;
    this.pools = [];      // persistent floor stains  { mesh, mat, born, cap }
    this.drops = [];      // airborne sprites        { mesh, mat, vy, life }
    this.beads = [];      // screen-space drips      { el, life }
    this.screen = null;
    this.maxPools = 70;
    this.maxDrops = 240;
    this.roomCache = new Map();
    /* the trail layer: cheap beads left by anything bleeding as it walks */
    this.trail = [];
    this.trailPool = [];
    this.maxTrail = 260;
    this._buildScreen();
  }

  _buildScreen() {
    const host = document.getElementById('screen') || document.body;
    let el = document.getElementById('bloodLens');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bloodLens';
      host.appendChild(el);
    }
    this.screen = el;
  }

  /* ---- floor pools ------------------------------------------------------ */
  addPuddle(x, z, radius = 0.55, { seed = null, grow = 0.55, opacity = 0.9 } = {}) {
    const renderer = this.game.renderer;
    const s = seed == null ? Math.floor(Math.random() * 5) : seed;
    const tex = splatTex(renderer, s);
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    });
    const m = new THREE.Mesh(geo, mat);
    // above the prop floor (0.02) and its decals, in a tight random band so
    // overlapping pools never share a depth value
    m.position.set(x, 0.20 + Math.random() * 0.02, z);
    m.rotation.y = Math.random() * Math.PI * 2;
    m.scale.setScalar(radius * 0.35);
    this.game.scene.add(m);
    const pool = { mesh: m, mat, geo, radius, grow, target: opacity, t: 0 };
    this.pools.push(pool);
    // keep the room's memory bounded
    while (this.pools.length > this.maxPools) {
      const old = this.pools.shift();
      this.game.scene.remove(old.mesh);
      old.geo.dispose(); old.mat.dispose();
    }
    return pool;
  }

  /**
   * A BEAD OF BLOOD LEFT BEHIND BY SOMETHING WALKING.
   *
   * Trails need to be cheap: a limping horde crossing a hall can drop hundreds
   * of these. A full `addPuddle` (own geometry, own texture lookup, a shader
   * material and an animated growth curve) is far too heavy at that volume, so
   * these are pooled, pre-made, and never individually animated — they just
   * appear, hold, and get recycled oldest-first.
   *
   * `opacity` sits low on purpose: a trail should read as a smear you notice at
   * an angle, not as a stripe of paint down the middle of the floor.
   */
  dropTrail(x, z, size = 0.1, { opacity = 0.62, yaw = 0 } = {}) {
    const renderer = this.game.renderer;
    if (!this._trailTex) {
      this._trailTex = splatTex(renderer, Math.floor(Math.random() * 5));
    }
    let m = this.trailPool.pop();
    if (!m) {
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: this._trailTex, transparent: true, opacity, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      });
      m = new THREE.Mesh(geo, mat);
      m.userData.ownGeo = geo;
    }
    m.material.opacity = opacity;
    m.position.set(x, 0.17 + Math.random() * 0.015, z);
    m.rotation.y = yaw + (Math.random() - 0.5) * 0.6;
    m.scale.set(size * (0.65 + Math.random() * 0.7), 1, size * (0.65 + Math.random() * 0.7));
    m.visible = true;
    this.game.scene.add(m);
    this.trail.push(m);
    this._trimTrail();
    return m;
  }

  _trimTrail() {
    while (this.trail.length > this.maxTrail) {
      const old = this.trail.shift();
      this.game.scene.remove(old);
      this.trailPool.push(old);
    }
  }

  /** wipe the trail layer — used when a room is torn down */
  clearTrail() {
    for (const m of this.trail) {
      this.game.scene.remove(m);
      this.trailPool.push(m);
    }
    this.trail.length = 0;
  }

  /** a wound that keeps bleeding: the pool widens toward `radius` over `grow` s */
  bleed(x, z, radius = 0.9, grow = 3.2) {
    return this.addPuddle(x, z, radius, { grow, opacity: 0.95 });
  }

  /* ---- spray ------------------------------------------------------------ */
  spray(x, y, z, { count = 10, power = 1, dirX = 0, dirZ = 0, impact = false } = {}) {
    const renderer = this.game.renderer;
    if (impact && !_impactBloodTex) _impactBloodTex = renderer.textureFromCanvas(T.impactBlood(), { repeat: [1, 1] });
    const tex = impact ? _impactBloodTex : splatTex(renderer, Math.floor(Math.random() * 5));
    // Start the burst toward the camera so the hit isn't buried in the model.
    const camera = this.game.camera?.camera;
    const toward = impact && camera ? new THREE.Vector3().subVectors(camera.position, new THREE.Vector3(x, y, z)).normalize().multiplyScalar(0.3) : null;
    for (let i = 0; i < count; i++) {
      // Bound the active particle count during rapid or multi-pellet hits.
      while (this.drops.length >= (this.maxDrops ?? 240)) {
        const old = this.drops.shift();
        this.game.scene.remove(old.mesh);
        old.geo.dispose(); old.mat.dispose();
      }
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.95, depthWrite: false, fog: !impact, toneMapped: !impact });
      const m = new THREE.Mesh(geo, mat);
      const a = Math.random() * Math.PI * 2;
      m.position.set(x + Math.cos(a) * 0.08 + (toward?.x || 0), y + (Math.random() - 0.3) * 0.25 + (toward?.y || 0), z + Math.sin(a) * 0.08 + (toward?.z || 0));
      const sz = impact ? 0.14 + Math.random() * 0.13 : 0.028 + Math.random() * 0.055;
      m.scale.setScalar(sz);
      if (this.game.camera?.camera) m.quaternion.copy(this.game.camera.camera.quaternion);
      this.game.scene.add(m);
      this.drops.push({
        mesh: m, geo, mat,
        vx: Math.cos(a) * (0.7 + Math.random() * 1.3) * power + dirX,
        vy: 1.1 + Math.random() * 1.5 * power,
        vz: Math.sin(a) * (0.7 + Math.random() * 1.3) * power + dirZ,
        life: impact ? 0.9 + Math.random() * 0.45 : 0.55 + Math.random() * 0.5,
        maxLife: impact ? 1.35 : 1.05,
        size: sz,
      });
    }
  }

  /* ---- screen beads ----------------------------------------------------- */
  beadsOn(n = 5) {
    if (!this.screen) return;
    for (let i = 0; i < n; i++) {
      const el = document.createElement('i');
      // a smear with a fat head and a thin tail, not a beach ball
      const sz = 5 + Math.random() * 8;
      const tail = sz * (1.9 + Math.random() * 2.2);
      const edge = Math.random();
      // hug the frame: blood hits the lens at the edges, not the centre
      const left = edge < 0.5 ? 3 + Math.random() * 22 : 74 + Math.random() * 22;
      const top = 4 + Math.random() * 78;
      el.style.cssText = `position:absolute;
        left:${left}%;top:${top}%;
        width:${sz}px;height:${sz}px;
        border-radius:62% 38% 55% 45% / 58% 52% 48% 42%;
        background:radial-gradient(ellipse at 38% 30%, rgba(150,26,20,.92), rgba(58,4,5,.96));
        filter:blur(.35px);opacity:1;`;
      // the drip trailing off it
      const t = document.createElement('b');
      t.style.cssText = `position:absolute;left:${sz * 0.42}px;top:${sz * 0.6}px;
        width:${Math.max(1.5, sz * 0.22)}px;height:${tail}px;
        border-radius:0 0 50% 50%;
        background:linear-gradient(180deg, rgba(96,8,8,.85), rgba(70,4,5,.12));`;
      el.appendChild(t);
      this.screen.appendChild(el);
      this.beads.push({ el, life: 2.4 + Math.random() * 2.6, max: 5.0 });
    }
  }

  clearBeads() {
    for (const b of this.beads) b.el.remove();
    this.beads.length = 0;
  }

  update(dt) {
    // pools grow then hold forever
    for (const p of this.pools) {
      if (p.t >= 1) continue;
      const step = dt / Math.max(0.001, p.grow);
      p.t = Math.min(1, p.t + step);
      const e = 1 - Math.pow(1 - p.t, 2.2);
      p.mesh.scale.setScalar(p.radius * (0.35 + e * 0.65));
      p.mat.opacity = p.target * Math.min(1, p.t * 2.2);
    }
    // droplets arc, land, leave a tiny stain
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life -= dt;
      d.vy -= 9.4 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      if (this.game.camera?.camera) d.mesh.quaternion.copy(this.game.camera.camera.quaternion);
      if (d.mesh.position.y <= 0.02) {
        // landed: stain the floor
        this.game.scene.remove(d.mesh);
        d.geo.dispose(); d.mat.dispose();
        this.drops.splice(i, 1);
        if (d.size > 0.05 && Math.random() < 0.4) {
          this.addPuddle(d.mesh.position.x, d.mesh.position.z, 0.11 + Math.random() * 0.1, { grow: 0.4, opacity: 0.5 });
        }
        continue;
      }
      d.mat.opacity = Math.min(0.95, d.life / 0.4);
      if (d.life <= 0) {
        this.game.scene.remove(d.mesh);
        d.geo.dispose(); d.mat.dispose();
        this.drops.splice(i, 1);
      }
    }
    // screen beads slide and fade
    for (let i = this.beads.length - 1; i >= 0; i--) {
      const b = this.beads[i];
      b.life -= dt;
      const t = Math.max(0, b.life / b.max);
      b.el.style.opacity = String(Math.min(1, t * 1.6));
      b.el.style.transform = `translateY(${(1 - t) * 14}px)`;
      if (b.life <= 0) { b.el.remove(); this.beads.splice(i, 1); }
    }
  }

  // Keep room-local decals and in-flight droplets detached until revisited.
  leaveRoom(roomId) {
    for (const p of this.pools) this.game.scene.remove(p.mesh);
    for (const m of this.trail) this.game.scene.remove(m);
    for (const d of this.drops) this.game.scene.remove(d.mesh);
    this.roomCache.set(roomId, { pools: this.pools, trail: this.trail, drops: this.drops });
    this.pools = []; this.trail = []; this.drops = [];
    this.clearBeads();
  }

  enterRoom(roomId) {
    const saved = this.roomCache.get(roomId);
    if (!saved) return;
    this.roomCache.delete(roomId);
    this.pools = saved.pools; this.trail = saved.trail; this.drops = saved.drops;
    for (const p of this.pools) this.game.scene.add(p.mesh);
    for (const m of this.trail) this.game.scene.add(m);
    for (const d of this.drops) this.game.scene.add(d.mesh);
  }

  resetRooms() {
    this.clear();
    for (const saved of this.roomCache.values()) {
      for (const p of saved.pools) { p.geo.dispose(); p.mat.dispose(); }
      for (const m of saved.trail) { m.geometry.dispose(); m.material.dispose(); }
      for (const d of saved.drops) { d.geo.dispose(); d.mat.dispose(); }
    }
    this.roomCache.clear();
  }

  clear() {
    for (const p of this.pools) { this.game.scene.remove(p.mesh); p.geo.dispose(); p.mat.dispose(); }
    this.pools.length = 0;
    this.clearTrail();
    for (const d of this.drops) { this.game.scene.remove(d.mesh); d.geo.dispose(); d.mat.dispose(); }
    this.drops.length = 0;
    this.clearBeads();
  }
}

// ============================================================
// prologue.js — HOLLOW CREEK, the opening chapter
//
// Stages:
//   arrivals  Nora's patrol car and Wes's rig reach Route 9 separately
//   street    free play on Route 9; the laundromat is the only light
//   meeting   (cutscene) they meet inside Suds & Spin
//   wave      the dead come through the front of the laundromat
//   bridge    (cutscene) the drive into town, the tanker, the fire
//   town      free play: the bridge and Front Street
//   done      Nora reaches the sheriff's building
//
// Every cutscene leaves the world in a state `dress()` can rebuild, so a
// retry after death (or a skipped scene) lands in the same place.
// ============================================================
import * as THREE from 'three';
import { ZOMBIE_VARIANTS, makeTrucker } from '../entities/models.js';

const PI = Math.PI;

/* where Wes takes cover in the laundromat */
const WES_POST = { x: 1.2, z: -4.35 };

const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** rotate `a` toward `b` at up to `rate` rad/s, the short way round */
const turnToward = (a, b, rate, dt) => {
  const d = wrapPi(b - a);
  return a + Math.sign(d) * Math.min(Math.abs(d), rate * dt);
};

/* drawbridge geometry (pr_bridge): leaves hinge at z = ±6 */
const HINGE = 6;
const LEAF_RAISED = 0.34;

/* the wreck, where the crash cutscene leaves it */
const WRECK = {
  cruiser: { x: 1.4, z: 7.6, yaw: PI + 1.15 },
  tanker: { x: -0.4, z: 13.0, yaw: PI - 0.45 },
  fires: [[-2.2, 6.6, 1.3, true], [0.2, 7.2, 1.6, false], [2.4, 6.4, 1.2, false], [-1.0, 9.4, 1.5, true], [1.6, 10.6, 1.1, false], [-0.4, 13.0, 1.8, false]],
};

export class Prologue {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.active = false;
    this.stage = null;
    this.wave = null;
    this.waveAttempt = 0;
    this.set = null;
    this._clearTimer = 0;
    this._busy = false;
  }

  get flags() { return this.game.scenario.flags; }

  /* ==========================================================
     ENTRY
     ========================================================== */
  async begin() {
    const g = this.game;
    g.ui.closeModal?.('start');
    await g.audio.prepare?.();
    g.ui.showTitle(false);
    g.startRun({ character: 'hale', scenario: 'a', difficulty: 'standard', carryover: false });
    this.active = true;
    this.stage = 'arrivals';
    await g.loadRoom('pr_route9', null, {});
    g.ui.fadeIn(10);
    await this.playArrivals();
    this.stage = 'street';
    g.setObjective(g.rooms.pr_route9.objective);
    g.ui.subtitle('NORA HALE — Hollow Creek, 11:52 PM. Walk up to a door to enter it.', 5200);
    g.refreshHUD();
  }

  /** after loadRoom builds a room (also on retry): rebuild set dressing */
  onRoomLoaded(roomId) {
    if (!this.active) return;
    this.set = null;
    if (roomId === 'pr_route9') this.dressRoute9();
    if (roomId === 'pr_laundromat') {
      if (this.stage === 'wave' || this.stage === 'escape') this.placeWes();
      if (this.stage === 'wave') this.startWave();
    }
    if (roomId === 'pr_bridge') this.dressBridge(!!this.flags.pr_bridge_crashed);
  }

  /** after a door transition has finished and the player can see the room */
  onArrive(roomId) {
    if (!this.active || this._busy) return;
    if (roomId === 'pr_laundromat' && this.stage === 'street') this.runMeeting();
  }

  /** a door whose `to.cinematic` names a scene instead of a room */
  special(door) {
    if (!this.active) {
      this.game.ui.dialogue('LOCKED', 'The doors are barred from inside.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    if (door.to.cinematic === 'prologue_end' && !this._busy) this.runEnding();
  }

  /* ==========================================================
     PER-FRAME (player in control)
     ========================================================== */
  update(dt) {
    if (!this.active) return;
    const g = this.game;
    this._t = (this._t || 0) + dt;

    // bridge warning lights blink whenever the set is built
    if (this.set?.warn) {
      const on = Math.floor(this._t * 2.4) % 2 === 0;
      for (const m of this.set.warn) m.visible = on;
    }

    if (this.stage === 'wave' && g.state.roomId === 'pr_laundromat' && this.wave) {
      const w = this.wave;
      w.t += dt;
      while (w.queue.length && w.queue[0].at <= w.t) {
        const s = w.queue.shift();
        this.spawnWaveZombie(s.x, s.z, s.yaw);
        g.audio.zombieGroan(s.x * 0.1, 0.9, 1);
        if (s.bark) g.ui.subtitle(s.bark, 2600);
      }
      this.updateWes(dt);
      const cleared = !w.queue.length && w.keys.length && w.keys.every((k) => g.enemiesDead.has(k));
      if (cleared) {
        this._clearTimer += dt;
        if (this._clearTimer > 1.6 && !this._busy) this.runEscape();
      } else this._clearTimer = 0;
    }
  }

  /* ==========================================================
     ROUTE 9
     ========================================================== */
  dressRoute9() {
    const g = this.game, zone = g.walkZone;
    if (this.stage === 'arrivals') return;          // the cutscene places them
    this._addVehicle(zone, 'cruiser', -6.4, 1.6, PI / 2);
    this._addVehicle(zone, 'semi', 8.4, 3.7, -PI / 2);
  }

  _addVehicle(zone, kind, x, z, yaw, opts = {}) {
    const v = zone.pVehicle({ kind, x, z, yaw, ...opts });
    return v;
  }

  async playArrivals() {
    const g = this.game, c = g.cine;
    await c.play(async (c) => {
      c.black(true, 0);
      c.shot({ pos: [-15, 3.0, 6.2], look: [-22, 1.0, 1.6], fov: 55 });
      await c.card('HOLLOW CREEK', 'THE COUNTY LINE · 11:48 PM', 3.2, { black: true });

      // ---- Nora: the patrol car rolls in from the west ----
      const car = c.vehicle('cruiser', 'cruiser', { x: -30, z: 1.6, yaw: PI / 2 });
      c.black(false, 1.2);
      await Promise.all([
        c.drive(car, -6.4, 1.6, 6.5, 'out'),
        c.pan({ pos: [-11.5, 2.4, 6.4], look: [-6.6, 1.0, 1.4] }, 6.5),
      ]);
      c.sfx('doorSlam');
      const nora = c.actor('nora', 'hale', { x: -6.6, z: 0.3, yaw: 0.4 });
      c.shot({ pos: [-3.4, 1.7, -2.8], look: [-6.6, 1.3, 0.8], fov: 52 });
      await c.wait(0.6);
      await c.say('NORA', 'Dispatch, Unit Twelve. I\'m at the county line.');
      c.sfx('_burst', { dur: 1.1, freq: 2400, q: 0.4, gain: 0.08, type: 'bandpass', bus: 'ui' });
      await c.say('RADIO', '— static —', 1.4);
      await c.say('NORA', 'Dispatch, come back.');
      await c.say('NORA', 'Not one car on Route 9. Not one.');

      // ---- Wes: the rig pulls up at the east end ----
      const semi = c.vehicle('semi', 'semi', { x: 34, z: 3.7, yaw: -PI / 2 });
      c.shot({ pos: [4.6, 2.2, -4.4], look: [16, 1.8, 3.2], fov: 56 });
      await Promise.all([
        c.drive(semi, 8.4, 3.7, 5.5, 'out'),
        c.pan({ look: [8.0, 1.8, 3.4] }, 5.5),
      ]);
      c.sfx('_burst', { dur: 0.9, freq: 900, q: 0.5, gain: 0.22, type: 'highpass' });
      await c.wait(0.5);
      const wes = c.actor('wes', 'calloway', { x: 4.4, z: 2.0, yaw: PI });
      c.sfx('doorSlam');
      await c.wait(0.4);
      c.shot({ pos: [6.8, 1.7, -3.6], look: [3.6, 1.4, -1.2], fov: 54 });
      await c.say('WES', 'Three hundred miles of nothing, and the one place lit up is a laundromat.');
      await c.walk(wes, [[3.2, -1.0], [2.0, -5.2]], 1.5);
      c.sfx('doorCreak', 0, 1.0);
      c.remove('wes');

      // ---- back to Nora ----
      c.shot({ pos: [-9.6, 1.9, -3.6], look: [-5.4, 1.3, 0.2], fov: 52 });
      c.face(nora, 2, -6);
      await c.wait(0.4);
      await c.walk(nora, [[-5.0, -0.6]], 1.2);
      await c.say('NORA', 'Somebody\'s awake in there.');

      // hand over: Nora becomes the player, the vehicles stay parked
      this._placePlayer(-5.0, -0.6, Math.atan2(2 - -5.0, -6 - -0.6));
      c.remove('nora');
      c.releaseAll();
      g.walkZone.vehicleBlocker(-6.4, 1.6, PI / 2, car.vehicle.length, car.vehicle.width);
      g.walkZone.vehicleBlocker(8.4, 3.7, -PI / 2, semi.vehicle.length, semi.vehicle.width);
    });
  }

  /* ==========================================================
     SUDS & SPIN
     ========================================================== */
  /** Wes behind the counter with his revolver */
  placeWes() {
    const zone = this.game.walkZone;
    const fig = makeTrucker();
    fig.root.position.set(WES_POST.x, 0, WES_POST.z);
    fig.root.rotation.y = 0;
    fig.armR.rotation.x = -0.6;
    zone.group.add(fig.root);
    this.wesFig = fig;
    this._wesT = 0;
    this.wesAim = { cooldown: 1.4, target: null, holdBark: 0 };
    this.wesShots = 0;
  }

  /**
   * Wes fights. He covers Nora from behind the counter: picks the zombie
   * closest to her, turns, raises the revolver and fires every couple of
   * seconds. He is a decent shot, not a turret — most rounds land, some
   * do not — so the player still has to carry the fight.
   */
  updateWes(dt) {
    const f = this.wesFig, g = this.game;
    if (!f || !f.root.parent) { this.wesFig = null; return; }
    const w = this.wesAim;
    this._wesT += dt;
    w.cooldown -= dt;
    w.holdBark = Math.max(0, w.holdBark - dt);
    const wx = f.root.position.x, wz = f.root.position.z;

    // keep a target while it is a threat; otherwise cover whoever is nearest Nora
    if (!w.target || !w.target.alive || w.target.downed || !g.enemies.includes(w.target)) {
      w.target = null;
      let best = null, bestD = Infinity;
      for (const e of g.enemies) {
        if (!e.alive || e.downed || e.type !== 'zombie') continue;
        if (Math.hypot(e.x - wx, e.z - wz) > 11) continue;
        const d = Math.hypot(e.x - g.player.x, e.z - g.player.z);
        if (d < bestD) { bestD = d; best = e; }
      }
      w.target = best;
    }

    const t = w.target;
    if (!t) {
      // nothing to shoot: lower the gun, shift his weight
      f.root.rotation.y = turnToward(f.root.rotation.y, Math.sin(this._wesT * 0.6) * 0.3, 3, dt);
      f.armR.rotation.x += (-0.6 - f.armR.rotation.x) * Math.min(1, dt * 5);
      f.armL.rotation.x += (0 - f.armL.rotation.x) * Math.min(1, dt * 5);
      return;
    }

    const want = Math.atan2(t.x - wx, t.z - wz);
    f.root.rotation.y = turnToward(f.root.rotation.y, want, 7, dt);
    f.armR.rotation.x += (-1.52 - f.armR.rotation.x) * Math.min(1, dt * 9);
    f.armL.rotation.x += (-1.25 - f.armL.rotation.x) * Math.min(1, dt * 9);
    const onTarget = Math.abs(wrapPi(want - f.root.rotation.y)) < 0.2 && f.armR.rotation.x < -1.35;
    if (w.cooldown > 0 || !onTarget) return;

    // never through Nora: hold fire while she is in the line
    const p = g.player;
    const lx = t.x - wx, lz = t.z - wz, len = Math.hypot(lx, lz) || 1;
    const along = ((p.x - wx) * lx + (p.z - wz) * lz) / len;
    const off = Math.abs((p.x - wx) * lz - (p.z - wz) * lx) / len;
    if (along > 0 && along < len && off < 0.65) {
      w.cooldown = 0.4;
      if (!w.holdBark) { g.ui.subtitle('WES: "Get out of my line, Deputy!"', 1800); w.holdBark = 6; }
      return;
    }
    this.wesFire(t, len);
  }

  wesFire(t, dist) {
    const g = this.game, f = this.wesFig, w = this.wesAim;
    w.cooldown = 1.5 + Math.random() * 0.8;
    this.wesShots++;
    const m = f.muzzle.getWorldPosition(new THREE.Vector3());
    const pan = Math.max(-1, Math.min(1, (m.x - g.player.x) * 0.08));
    g.audio.gunshot('handgun', pan);
    g.fx.flashPool.flash(m.x, m.y, m.z, { color: 0xffd080, size: 0.7, life: 0.06 });
    g.fx.smoke.spawn(m.x, m.y, m.z, { scale: 0.25, life: 0.5, opacity: 0.35, vy: 0.4 });
    g.emitNoise(f.root.position.x, f.root.position.z, 0.7, 12);
    f.armR.rotation.x -= 0.35;                        // recoil kick
    const hitChance = dist < 6 ? 0.85 : 0.7;
    if (Math.random() < hitChance) {
      const dir = Math.atan2(t.x - f.root.position.x, t.z - f.root.position.z);
      t.damage(17 + Math.random() * 8, {
        source: 'ally', type: 'bullet', dir,
        point: { x: t.x, y: 1.2 + Math.random() * 0.25, z: t.z },
      });
      g.audio.hitFlesh(pan);
      if (!t.alive && Math.random() < 0.5) {
        g.ui.subtitle(['WES: "Got one!"', 'WES: "Stay down!"', 'WES: "That\'s for the windows."'][Math.floor(Math.random() * 3)], 1800);
      }
    } else {
      // a miss chips the wall behind it
      const mx = t.x + (Math.random() - 0.5) * 0.8, mz = t.z + 0.6;
      g.fx.sparks(mx, 1.0 + Math.random() * 0.8, mz, { color: 0xffbb66, size: 0.22, life: 0.05 });
      g.audio.hitWall(pan);
    }
  }

  async runMeeting() {
    const g = this.game;
    this._busy = true;
    this.stage = 'meeting';
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: 0, z: 3.3, yaw: PI });
      const wes = c.actor('wes', 'calloway', { x: 1.2, z: -4.35, yaw: 0 });
      wes.model.rig.position.y = -0.62;        // crouched out of sight behind the counter
      wes.model.legL.rotation.x = -1.2; wes.model.legR.rotation.x = -1.2;

      c.shot({ pos: [4.8, 2.3, 4.1], look: [0, 1.1, 0], fov: 64 });
      await c.walk(nora, [[1.6, 2.0], [1.4, -1.6]], 1.1);
      c.sfx('floorCreak', 0);
      await c.wait(0.5);

      // he comes up with the revolver levelled at her
      c.shot({ pos: [-1.8, 1.1, -4.6], look: [1.3, 1.3, -1.4], fov: 56 });
      c.sfx('ouch', 'hit', 'calloway');
      await c.tween(0.35, (k) => {
        wes.model.rig.position.y = -0.62 * (1 - k);
        wes.model.legL.rotation.x = -1.2 * (1 - k); wes.model.legR.rotation.x = -1.2 * (1 - k);
        wes.model.armR.rotation.x = -1.52 * k;
        wes.model.armL.rotation.x = -1.25 * k;
      }, 'out');
      c.shake(0.3);
      await c.say('WES', 'Stay back! I swear I\'ll—', 1.6);
      c.shot({ pos: [1.9, 1.9, -5.0], look: [1.3, 1.3, -1.3], fov: 52 });
      await c.say('NORA', 'Easy. County sheriff\'s department. Put that down.');
      await c.tween(0.6, (k) => {
        wes.model.armR.rotation.x = -1.52 + 0.92 * k;
        wes.model.armL.rotation.x = -1.25 + 1.25 * k;
      });
      await c.say('WES', 'You\'re real. Okay. Okay.');
      c.shot({ pos: [-2.6, 1.7, -0.6], look: [1.2, 1.4, -3.4], fov: 54 });
      await c.say('WES', 'Guy who runs this place went out back an hour ago. Came back wrong. I locked him out.');
      await c.say('NORA', 'Phones?');
      await c.say('WES', 'Dead. Radio in my rig\'s nothing but hiss.');

      // the front of the shop
      c.sfx('zombieGroan', 0, 0.9, 1);
      c.sfx('doorSlam');
      c.shake(0.6);
      c.shot({ pos: [0.4, 2.5, -2.2], look: [0, 1.5, 4.6], fov: 66 });
      await c.wait(0.8);
      c.sfx('zombieGroan', -0.4, 0.8, 2);
      await c.say('WES', 'That\'s him. And he brought friends.');
      c.shot({ pos: [3.6, 1.8, 0.6], look: [1.3, 1.3, -1.6], fov: 52 });
      c.face(nora, 0, 4.5);
      await c.say('NORA', 'Stay behind the counter and cover me. I\'ve got the door.');

      this._placePlayer(1.4, -1.4, 0);
      c.remove('nora');
      c.remove('wes');
    });
    this.stage = 'wave';
    this.placeWes();
    this.startWave();
    this._busy = false;
  }

  /** (re)start the laundromat fight: a fresh set of zombies for this attempt */
  startWave() {
    const g = this.game;
    // clear anything left from a previous attempt
    for (const e of g.enemies.slice()) {
      if (e.deathKey?.startsWith('pr_wave:')) { g.removeEnemy(e); e.dispose?.(); }
    }
    for (const k of [...g.roster.keys()]) if (k.startsWith('pr_wave:')) g.roster.delete(k);
    this.waveAttempt++;
    this._clearTimer = 0;
    this.wave = {
      t: 0, keys: [],
      queue: [
        { at: 0.4, x: -4.4, z: 3.7, yaw: PI, bark: 'The glass gives way.' },
        { at: 1.2, x: 3.6, z: 3.7, yaw: PI },
        { at: 7.5, x: 0.0, z: 3.8, yaw: PI, bark: 'WES: "Front door!"' },
        { at: 9.0, x: 1.2, z: 3.9, yaw: PI },
        { at: 15.0, x: 3.8, z: 3.5, yaw: PI, bark: 'WES: "One more — right window!"' },
      ],
    };
    g.setObjective('Hold the laundromat. Wes is covering you from the counter.');
    g.ui.subtitle('Hold R to aim, F to fire. Keep out of Wes\'s line of fire.', 4200);
  }

  spawnWaveZombie(x, z, yaw) {
    const g = this.game;
    const key = `pr_wave:${this.waveAttempt}:${this.wave.keys.length}`;
    const variant = Math.floor(Math.random() * (ZOMBIE_VARIANTS - 1));
    // they are coming through the glass, not sitting down to eat
    const e = new g.EnemyClass(g, 'zombie', x, z, yaw, { variant, feast: false });
    e.makeFeast = false;
    e.deathKey = key;
    e.aware = true;
    e.state = 'chase';
    g.enemies.push(e);
    g.scene.add(e.model.root);
    g.roster.set(key, {
      type: 'zombie', variant, x, z, yaw, hp: e.hp, maxHp: e.maxHp,
      alive: true, downed: false, deadTime: 0, aware: true,
      homeRoom: 'pr_laundromat', lastRoom: 'pr_laundromat',
    });
    this.wave.keys.push(key);
    return e;
  }

  async runEscape() {
    const g = this.game;
    this._busy = true;
    this.stage = 'escape';
    g.scenario.setFlag('pr_wave_clear');
    // the wave corpses stay where they fell
    if (this.wesFig) { this.wesFig.root.parent?.remove(this.wesFig.root); this.wesFig.dispose(); this.wesFig = null; }
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: g.player.yaw });
      const wes = c.actor('wes', 'calloway', { x: 1.2, z: -4.35, yaw: 0 });
      c.shot({ pos: [4.9, 2.4, 4.1], look: [0.8, 1.2, -2.4], fov: 64 });
      await c.walk(wes, [[3.4, -4.2], [3.3, -2.4], [2.2, -1.6]], 1.3);
      c.face(nora, wes.root.position.x, wes.root.position.z);
      await c.say('WES', 'That the last of them?');
      await c.say('NORA', 'For now. My car\'s out front.');
      await c.say('NORA', 'Sheriff\'s building is across the creek. If anyone\'s organising, it\'s there.');
      await c.say('WES', 'Then let\'s not keep \'em waiting, Deputy.');
      await c.black(true, 1.0);
      c.remove('nora'); c.remove('wes');
    });
    // hard cut under black into the drive
    g.ui.fadeOut(1);
    this.stage = 'bridge';
    await g.loadRoom('pr_bridge', null, {});
    g.ui.fadeIn(1);
    await this.playCrash();
    this.stage = 'town';
    g.setObjective(g.rooms.pr_bridge.objective);
    this._busy = false;
  }

  /* ==========================================================
     HOLLOW CREEK BRIDGE
     ========================================================== */
  dressBridge(crashed) {
    const g = this.game, zone = g.walkZone, r = g.renderer;
    const leafMat = r.surface({ color: 0x4a4c50 });
    const stripeMat = r.surface({ color: 0xc8a030 });
    const redMat = r.glow({ color: 0xff2a1a });
    const geo = new THREE.BoxGeometry(7.6, 0.4, HINGE);
    const stripeGeo = new THREE.BoxGeometry(7.6, 0.42, 0.3);
    const lampGeo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
    zone._disposables.push(leafMat, stripeMat, redMat, geo, stripeGeo, lampGeo);

    const leaf = (hingeZ, dir) => {
      const pivot = new THREE.Group();
      pivot.position.set(0, -0.18, hingeZ);
      const deck = new THREE.Mesh(geo, leafMat);
      deck.position.z = dir * HINGE / 2;
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.z = dir * (HINGE - 0.2);
      pivot.add(deck, stripe);
      zone.group.add(pivot);
      return pivot;
    };
    // north leaf extends south (+z) from its hinge, south leaf extends north
    const north = leaf(-HINGE, 1);
    const south = leaf(HINGE, -1);
    const warn = [];
    for (const [x, z] of [[-5.4, -6.3], [5.4, -6.3], [-5.4, 6.3], [5.4, 6.3]]) {
      const m = new THREE.Mesh(lampGeo, redMat);
      m.position.set(x, 4.4, z);
      zone.group.add(m);
      warn.push(m);
    }
    this.set = {
      north, south, warn,
      raise: (a) => { north.rotation.x = -a; south.rotation.x = a; },
    };
    if (crashed) {
      this.set.raise(LEAF_RAISED);
      this._addVehicle(zone, 'cruiser', WRECK.cruiser.x, WRECK.cruiser.z, WRECK.cruiser.yaw, { solid: false });
      this._addVehicle(zone, 'tanker', WRECK.tanker.x, WRECK.tanker.z, WRECK.tanker.yaw, { solid: false });
      for (const [x, z, s, light] of WRECK.fires) g.cine.fire(x, z, s, light);
    }
  }

  async playCrash() {
    const g = this.game;
    await g.cine.play(async (c) => {
      c.black(true, 0);
      await c.card('HOLLOW CREEK BRIDGE', '12:31 AM', 2.6, { black: true });
      const car = c.vehicle('cruiser', 'cruiser', { x: -1.6, z: 40, yaw: PI, lightsOn: true });
      c.shot({ pos: [3.4, 1.5, 20], look: [-1.6, 1.0, 34], fov: 56 });
      c.black(false, 1.0);
      await Promise.all([
        c.drive(car, -1.6, 13.2, 6.5, 'out'),
        c.follow(car, 6.5, { offset: [0, 1.0, 0] }),
        (async () => {
          await c.wait(1.0);
          await c.say('WES', 'Your radio still dead?');
          await c.say('NORA', 'Since eleven. Like somebody pulled the plug on the whole county.');
        })(),
      ]);

      // the span is opening and nobody is in the tender house
      const bell = () => c.sfx('_tone', { freq: 1180, dur: 0.16, type: 'square', gain: 0.06, bus: 'sfx' });
      bell();
      c.shot({ pos: [-3.0, 3.6, 2.4], look: [-0.6, 0.8, 12], fov: 60 });
      const rising = c.tween(14, (k) => this.set.raise(0.1 * k), 'linear');
      await c.wait(0.4); bell();
      await c.say('NORA', 'The bridge is going up. Nobody\'s in the tender house.');
      bell();
      const nora = c.actor('nora', 'hale', { x: -2.7, z: 13.0, yaw: PI });
      const wes = c.actor('wes', 'calloway', { x: -0.4, z: 13.4, yaw: PI });
      c.sfx('doorSlam');
      await c.say('NORA', 'Stay with the car. The controls are on the town side.');
      c.shot({ pos: [3.2, 2.6, -13.5], look: [-1.2, 1.1, 4], fov: 58 });
      await c.walk(nora, [[-2.4, 5.0], [-1.6, -8.4]], 3.2);
      c.face(nora, -1.6, 20);

      // headlights, and they are not braking
      const tanker = c.vehicle('tanker', 'tanker', { x: -1.4, z: 70, yaw: PI });
      c.shot({ pos: [2.8, 1.3, 15.5], look: [-1.4, 1.8, 44], fov: 54 });
      c.sfx('_tone', { freq: 196, to: 174, dur: 1.4, type: 'sawtooth', gain: 0.14, bus: 'sfx' });
      c.say('WES', 'That truck isn\'t slowing down—!');     // does not hold the shot
      await c.drive(tanker, -1.4, 34, 2.0, 'linear');
      c.walk(wes, [[2.9, 9.8]], 4.2);
      c.sfx('ouch', 'big', 'calloway');                    // he dives clear
      await c.drive(tanker, -1.4, 20.4, 0.75, 'linear');

      // impact
      c.sfx('doorSlam'); c.sfx('hitWall', 0);
      c.shake(1.2);
      await Promise.all([
        c.drive(car, WRECK.cruiser.x, WRECK.cruiser.z, 0.8, 'out', { yaw: WRECK.cruiser.yaw }),
        c.drive(tanker, WRECK.tanker.x, WRECK.tanker.z, 1.1, 'out', { yaw: WRECK.tanker.yaw }),
      ]);
      c.shot({ pos: [-3.4, 2.2, -2.0], look: [0.4, 1.0, 10.5], fov: 60 });
      await c.wait(0.7);
      c.explode(0.4, 1.2, 8.4, 1.4);
      for (const [x, z, s, light] of WRECK.fires.slice(0, 3)) c.fire(x, z, s, light);
      await c.wait(0.5);
      c.explode(-0.4, 2.2, 13.0, 1.8);
      for (const [x, z, s, light] of WRECK.fires.slice(3)) c.fire(x, z, s, light);
      // the span lurches open the rest of the way
      await rising;
      await c.tween(2.2, (k) => this.set.raise(0.1 + (LEAF_RAISED - 0.1) * k), 'out');

      c.shot({ pos: [1.8, 1.9, -15], look: [-1.0, 1.5, 2], fov: 54 });
      await c.say('NORA', 'WES!', 1.2);
      c.shot({ pos: [-3.2, 1.8, 19], look: [2.4, 1.4, 9], fov: 56 });
      c.face(wes, -1.6, -8);
      await c.say('WES', 'I\'m okay! I\'m okay — I can\'t get across!');
      c.shot({ pos: [1.6, 1.8, -13.6], look: [-1.4, 1.4, -6], fov: 50 });
      await c.say('NORA', 'Sheriff\'s building, Front Street! Find another way over!');
      c.shot({ pos: [-3.2, 1.8, 19], look: [2.4, 1.4, 9], fov: 56 });
      await c.say('WES', 'Go! I\'ll meet you there!');
      await c.walk(wes, [[3.0, 18], [2.4, 30]], 2.4);
      c.remove('wes');
      c.shot({ pos: [2.8, 4.6, -23.5], look: [0, 1.0, -9.5], fov: 62 });
      c.face(nora, 0, -30);

      g.scenario.setFlag('pr_bridge_crashed');
      this._placePlayer(-1.6, -8.4, PI);
      c.remove('nora');
      c.release('cruiser'); c.release('tanker');
    });
    // the town end of the bridge is not empty
    g.spawnRoomEnemies(g.rooms.pr_bridge);
    g.ui.subtitle('Wes is on the far bank. The sheriff\'s building is at the end of Front Street.', 5200);
  }

  /* ==========================================================
     THE SHERIFF'S BUILDING
     ========================================================== */
  async runEnding() {
    const g = this.game;
    this._busy = true;
    this.stage = 'done';
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: g.player.yaw });
      c.shot({ pos: [3.6, 1.6, -9.8], look: [0, 2.6, -16], fov: 56 });
      await c.walk(nora, [[0, -14.6]], 1.3);
      c.face(nora, 0, -20);
      await c.say('NORA', 'Lights are on inside.');
      await c.say('NORA', 'Hold on, Wes. I\'m almost there.');
      c.sfx('doorKnob');
      await c.wait(0.5);
      c.sfx('doorCreak', 0, 1.6);
      await c.walk(nora, [[0, -16.2]], 0.9);
      await c.black(true, 1.4);
      c.remove('nora');
      await c.card('HOLLOW CREEK', 'PROLOGUE COMPLETE · TO BE CONTINUED', 3.6, { black: true });
    });
    const s = g.stats;
    const mins = Math.floor(g.playTime / 60000), secs = Math.floor(g.playTime / 1000) % 60;
    await g.ui.modal('PROLOGUE COMPLETE',
      `<p>Nora made it to the county sheriff's building. Wes is somewhere on the far side of the creek.</p>
       <p style="color:#8d8779">TIME ${mins}:${String(secs).padStart(2, '0')} · KILLS ${s.kills} · SHOTS ${s.shotsFired}</p>`,
      [{ label: 'TITLE', value: 'title' }]);
    this._busy = false;
    g.toTitle();
  }

  /* ---------------- helpers ---------------- */
  _placePlayer(x, z, yaw) {
    const p = this.game.player;
    p.x = x; p.z = z; p.yaw = yaw;
    p.state = 'idle';
    p.vx = 0; p.vz = 0;
    p.invuln = Math.max(p.invuln || 0, 1.2);
    p.applyTransform();
  }
}


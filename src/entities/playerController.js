// ============================================================
// playerController.js — classic tank controls + aim stance +
// dodge step + quick turn + weapon handling.
// ============================================================
import * as THREE from 'three';
import { makePlayer } from './models.js';
import { clamp, angleDamp, wrapAngle, damp, dist2, angleDiff } from '../core/utils.js';
import { createLimpGait, gaitAdvance, limpPose, applyPoseToPlayer } from '../core/limpGait.js';
import { WEAPONS, itemDef, ammoPoolFor, AMMO_KIND } from '../systems/items.js';
import { haptic } from '../platform.js';

export const PlayerState = {
  IDLE: 'idle',
  WALK: 'walk',
  RUN: 'run',
  BACK: 'back',
  AIM: 'aim',
  DODGE: 'dodge',
  QUICKTURN: 'quickturn',
  HURT: 'hurt',
  DEAD: 'dead',
  INTERACT: 'interact',
  GRABBED: 'grabbed',
  LIMP: 'limp',
};

/**
 * Lowest world-space Y of every mesh under `root`.
 * The pose has just been mutated, so the matrices MUST be refreshed first —
 * measuring against stale matrices reports the body's standing height and the
 * ground clamp silently does nothing.
 */
function measureLowestPoint(root) {
  root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isMesh) o.updateMatrixWorld(true); });
  let minY = Infinity;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || o.userData.silhouette) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox;
    if (!bb) return;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(
        i & 1 ? bb.max.x : bb.min.x,
        i & 2 ? bb.max.y : bb.min.y,
        i & 4 ? bb.max.z : bb.min.z,
      );
      v.applyMatrix4(o.matrixWorld);
      if (v.y < minY) minY = v.y;
    }
  });
  return minY;
}

const smoothstep = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

const WALK_SPEED = 1.72;
const RUN_SPEED = 3.55;
const BACK_SPEED = 1.05;
const TURN_SPEED = 2.5;      // rad/s
const AIM_TURN_SPEED = 1.9;
const RADIUS = 0.33;

export class PlayerController {
  constructor(game) {
    this.game = game;
    this.rig = makePlayer(game.scenario?.character || 'hale');
    this.mesh = this.rig.root;
    this._buildSilhouette();

    this.x = 0; this.z = 0; this.yaw = 0;
    this.vx = 0; this.vz = 0;
    this.state = PlayerState.IDLE;
    this.stateTime = 0;

    // stats — driven by the chosen character
    const char = game.scenario?.char;
    this.maxHp = char?.hp ?? 100;
    this.hp = this.maxHp;
    this.speedMul = char?.speedMul ?? 1;
    this.poisoned = false;
    this.poisonTick = 0;
    this.stamina = 100;
    this.maxStamina = 100;

    // combat
    this.weaponId = 'knife';
    this.clip = 0;               // rounds in the gun (per-weapon stored below)
    this.clips = { knife: Infinity, handgun: 0, shotgun: 0, magnum: 0, grenade: 0 };
    this.ammoType = null;        // active ammo pool currently loaded ('handgun' etc.)
    this.fireCooldown = 0;
    this.knifeSwing = null;
    this.aiming = false;
    this.aimTarget = null;
    this.reloadState = 0;
    this.reloadTimer = 0;
    this.recoil = 0;
    this.muzzleTimer = 0;

    // grab / bite (zombie holds you, mash to escape)
    this.grabbedBy = null;
    this.grabTimer = 0;
    this.grabMash = 0;
    this.biteTimer = 0;
    this.shoveTimer = 0;

    // dodge
    this.dodgeCooldown = 0;
    this.invuln = 0;
    this.dodgeDir = 0;
    this.dodgePose = 0;

    // animation
    this.walkPhase = 0;
    this.breath = 0;
    this.hurtTimer = 0;
    this.deadTimer = 0;
    this.stepTimer = 0;
    this.quickTurnProgress = 0;
    this.quickTurnFrom = 0;
    this.quickTurnTo = 0;
    this.quickTurnHit = false;

    this._tmp = new THREE.Vector3();
  }

  /* ------------------------------------------------------------ */
  get position() { return this._tmp.set(this.x, 0, this.z); }
  get forward() { return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) }; }
  get weapon() { return WEAPONS[this.weaponId] || WEAPONS.knife; }
  get alive() { return this.hp > 0 && this.state !== PlayerState.DEAD; }
  get condition() {
    if (this.hp <= 0) return 'DEAD';
    if (this.hp < 26) return 'DANGER';
    if (this.hp < 56) return 'CAUTION';
    return 'FINE';
  }

  /* ------------------------------------------------------------ */
  equipWeapon(weaponId, ammoType = null) {
    if (!WEAPONS[weaponId]) return;
    this.weaponId = weaponId;
    this.cancelKnifeSwing();
    if (ammoType) this.ammoType = ammoType;
    if (!this.ammoType || !WEAPONS[weaponId].ammo?.includes(this.ammoType)) {
      this.ammoType = WEAPONS[weaponId].ammo?.[0] ?? null;
    }
    this.reloadState = 0;
    this.reloadTimer = 0;
    this.game.refreshHUD();
  }

  /** total reserve ammo for the current weapon */
  reserveAmmo() {
    const w = this.weapon;
    if (!w.ammo) return Infinity;
    const pools = w.ammo;
    return pools.reduce((n, p) => n + this.game.inventory.count(AMMO_KIND[p] || 'ammo_' + p), 0);
  }

  refreshFromInventory() {
    const inv = this.game.inventory;
    // equipped weapon wins
    const eq = inv.equippedWeapon;
    if (eq && eq.id !== this.weaponId) this.equipWeapon(eq.id);
    else if (!eq && this.weaponId !== 'knife' && !inv.items.some((i) => itemDef(i.kind).weapon === this.weaponId)) {
      this.equipWeapon('knife');
    }
  }

  /* ------------------------------------------------------------ */
  update(dt, input, walk) {
    this.stateTime += dt;
    this.breath += dt;
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.dodgeCooldown > 0) this.dodgeCooldown -= dt;
    if (this.invuln > 0) this.invuln -= dt;
    if (this.hurtTimer > 0) this.hurtTimer -= dt;
    if (this.muzzleTimer > 0) { this.muzzleTimer -= dt; if (this.muzzleTimer <= 0) this.rig.gun.visible = this.aiming && this.weapon.kind !== 'melee'; }
    if (this.chargeCooldown > 0) this.chargeCooldown -= dt;
    this.recoil = damp(this.recoil, 0, 9, dt);

    // poison
    if (this.poisoned && this.alive) {
      this.poisonTick += dt;
      if (this.poisonTick > 3.4) {
        this.poisonTick = 0;
        this.damage(2.5, { silent: true, noStagger: true });
        this.game.audio.hitFlesh(0);
      }
    }

    // stamina regen
    if (this.state !== PlayerState.RUN && this.state !== PlayerState.DODGE) {
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 16);
    } else if (this.state === PlayerState.RUN && this.stamina < 22 && Math.random() < dt * 1.6) {
      this.game.audio.ouch('gasp', this.game.voiceWho);
    }

    if (this.state === PlayerState.DEAD) { this.animate(dt, 0); return; }

    /* -------- grabbed by a zombie: mash to break free -------- */
    if (this.grabbedBy) { this.cancelKnifeSwing(); this.updateGrab(dt, input); this.animate(dt, 0); return; }
    if (this.knifeSwing) {
      if (this.state === PlayerState.HURT || this.state === PlayerState.DODGE || this.state === PlayerState.QUICKTURN) this.cancelKnifeSwing();
      else this.updateKnifeSwing(dt);
    }
    if (this.shoveTimer > 0) { this.shoveTimer -= dt; }

    // reload handling — the animation owns the arms and the gun while it runs
    if (this.reloadState > 0) {
      this.reloadTimer -= dt;
      this.animateReload(dt);
      if (this.reloadTimer <= 0) this._finishReload();
      // Reload owns the pose and input until it completes.
      return;
    }

    const itemBusy = this.game.uiBlocking();

    /* -------- dodge (highest priority action) -------- */
    if (!itemBusy && input.take('dodge') && this.dodgeCooldown <= 0 && this.state !== PlayerState.DODGE &&
        this.stamina >= 30 && !this.aiming) {
      this.startDodge(input);
    }

    if (this.state === PlayerState.DODGE) {
      this.updateDodge(dt, walk);
      this.animate(dt, 1);
      return;
    }
    if (this.state === PlayerState.QUICKTURN) {
      this.updateQuickTurn(dt);
      this.animate(dt, 0);
      return;
    }
    if (this.hurtTimer > 0 && this.state === PlayerState.HURT) {
      this.animate(dt, 0);
      return;
    }

    if (itemBusy) {
      this.state = PlayerState.IDLE;
      this.animate(dt, 0);
      return;
    }

    /* -------- aim stance -------- */
    const wantAim = input.isDown('aim') && this.alive;
    const startingAim = wantAim && !this.aiming;
    this.aiming = wantAim && this.state !== PlayerState.DODGE;
    this.rig.gun.visible = this.aiming && this.weapon.kind !== 'melee';
    if (this.rig.knife) this.rig.knife.visible = this.weapon.kind === 'melee' && (this.aiming || !!this.knifeSwing);
    if (startingAim && this.aiming) this.acquireAimTarget();
    this.rig.spot.intensity = damp(this.rig.spot.intensity, this.aiming ? 1.4 : 0.0, 8, dt);

    /* -------- quick turn -------- */
    if (input.take('quickTurn') && !this.aiming) {
      this.startQuickTurn();
      return;
    }
    // Down + Run = quick turn (classic RE3 alternative)
    if (!this.aiming && input.isDown('down') && input.isDown('run') && !this.quickTurnHit) {
      this.quickTurnHit = true;
      this.startQuickTurn();
      return;
    }
    if (!input.isDown('down') || !input.isDown('run')) this.quickTurnHit = false;

    /* -------- fire --------
       Read the edge BEFORE consuming it, so aiming still sees the press. */
    const firePressed = input.wasPressed('fire');
    const fireHeld = input.isDown('fire');
    if (this.aiming) {
      // Continuous fire is fine while loaded, but an empty weapon clicks only
      // on a new press, not once per frame while the trigger is held.
      if (firePressed || (fireHeld && (this.weapon.kind === 'melee' || this.clip > 0))) this.tryFire();
      input.take('fire');       // consume so it can't double-fire elsewhere
    } else if (firePressed) {
      // firing without aiming = quick ready + shot (feels responsive)
      input.take('fire');
      this.aiming = true;
      this.rig.gun.visible = this.weapon.kind !== 'melee';
      if (this.rig.knife) this.rig.knife.visible = this.weapon.kind === 'melee';
      this.acquireAimTarget();
      this.tryFire();
    }

    // The last shot may have started a reload during this frame.
    if (this.reloadState > 0) {
      this.animateReload(0);
      return;
    }

    /* -------- movement -------- */
    const { f, t } = input.tankAxis();
    let moved = false;

    if (this.aiming) {
      // strafe-free: only pivoting while aiming, very slow shuffle
      if (t !== 0) this.yaw = wrapAngle(this.yaw + t * AIM_TURN_SPEED * dt);
      this.state = PlayerState.AIM;
      this.updateAimTarget();
      // slight backstep allowed
      if (f < 0) {
        const sp = BACK_SPEED * 0.55;
        this.tryMove(-Math.sin(this.yaw) * sp * dt, -Math.cos(this.yaw) * sp * dt, walk, 1.6);
      }
      this.animate(dt, 0);
      this.applyTransform();
      return;
    }

    if (t !== 0) {
      this.yaw = wrapAngle(this.yaw + t * TURN_SPEED * dt);
      moved = true;
    }

    const running = input.isDown('run') && f > 0 && this.stamina > 4;
    let speed = 0;
    if (f > 0) {
      speed = (running ? RUN_SPEED : WALK_SPEED) * this.speedMul * (this.limping ? 0.55 : 1);
      if (running) this.stamina = Math.max(0, this.stamina - dt * 22);
    } else if (f < 0) {
      speed = -BACK_SPEED * this.speedMul * (this.limping ? 0.55 : 1);
    }

    if (speed !== 0) {
      /* ---- LIMPING IS A LOCOMOTION PROBLEM, NOT A POSE PROBLEM ----
         The old code translated at a constant, smoothly-interpolated velocity
         and animated the legs separately, so the feet slid along under a body
         that never faltered — a mannequin on rails. When limping, the distance
         actually covered is now gated by the gait clock: it lurches forward
         during the good leg's push, then nearly stops dead while it commits
         weight to a leg that will not hold it. The feet land where the body is
         because the same clock produces both. */
      let dist = speed * dt;
      if (this.limping) {
        if (!this.limpGait) this.limpGait = createLimpGait(0.92);
        if (this.badLeg == null) this.badLeg = this.limpGait.badSide;
        else this.limpGait.badSide = this.badLeg;
        dist = gaitAdvance(this.limpGait, Math.abs(dist), dt) * Math.sign(speed);
        this.walkPhase = this.limpGait.phase * Math.PI * 2;
      }
      const dx = Math.sin(this.yaw) * dist;
      const dz = Math.cos(this.yaw) * dist;
      const res = this.tryMove(dx, dz, walk, running ? 1.5 : 1);
      moved = moved || res.moved;
      if (this.limping) this._bleedTrail(Math.abs(dist));

      // ---- shoulder charge ----
      // Sprinting into a zombie bowls it over. This is how you get out of a
      // corridor you let one walk into: spend stamina, take the hit to your
      // footing, and put it on the floor. Only while actually running.
      if (running) this._sprintShove();

      /* Footsteps fire off the GAIT CLOCK now, not a free-running timer. This
         is what makes the sound match the picture: the plant happens at s=0.52
         when the body stalls on the good leg, the scuff at s=0.88 when the bad
         foot drags to a stop. A timer could never stay in sync with a lurch. */
      const surf = walk.surfaceAt(this.x, this.z);
      if (this.limping && this.limpGait) {
        const s = this.limpGait.phase;
        const crossed = (m) => this._lastGaitPhase !== undefined &&
          this._lastGaitPhase < m && s >= m;
        if (crossed(0.52)) {
          // the good foot plants — the heaviest sound in the cycle
          this.game.audio.footstep(surf, 0.21, 0);
          this.game.emitNoise(this.x, this.z, 0.34, 7);
        } else if (crossed(0.86)) {
          // the bad foot scuffs — quiet, late, and dragged
          this.game.audio.footstep(surf, 0.09, 0);
          this.game.audio.zombieDrag?.(0, 0.7);
        }
        this._lastGaitPhase = s;
      } else {
        const spd = Math.abs(speed);
        this.stepTimer -= dt * spd;
        if (this.stepTimer <= 0) {
          this.stepTimer = 1.35;
          this.game.audio.footstep(surf, running ? 0.26 : 0.18, 0);
          if (running) this.game.emitNoise(this.x, this.z, 1.0, 15);
          else if (Math.abs(speed) > 0.6) this.game.emitNoise(this.x, this.z, 0.34, 7);
        }
      }
    }

    // state machine
    if (this.hurtTimer > 0) this.state = PlayerState.HURT;
    else if (f > 0) this.state = running ? PlayerState.RUN : PlayerState.WALK;
    else if (f < 0) this.state = PlayerState.BACK;
    else this.state = PlayerState.IDLE;

    this.animate(dt, 0);
    this.applyTransform();
  }

  tryMove(dx, dz, walk, animScale = 1) {
    const before = { x: this.x, z: this.z };
    const r = walk.move(this.x, this.z, dx, dz, RADIUS);
    this.x = r.x; this.z = r.z;
    const moved = Math.hypot(this.x - before.x, this.z - before.z) > 1e-4;
    if (!moved && (Math.abs(dx) + Math.abs(dz) > 0.001)) {
      // small wall bump feel
    }
    return { moved };
  }

  startDodge(input) {
    const { t, f } = input.tankAxis();
    // dodge sideways if a turn is held, otherwise backwards
    this.dodgeDir = t !== 0 ? -Math.sign(t) : (f < 0 ? 1 : -1);
    this.state = PlayerState.DODGE;
    this.stateTime = 0;
    this.dodgeCooldown = 0.95;
    this.invuln = 0.52;
    this.stamina -= 30;
    this.dodgeTime = 0;
    this.dodgePose = 0;
    this.game.audio.footstep(this.game.walk?.surfaceAt(this.x, this.z) || 'wet', 0.3, 0);
    this.game.audio._burst({ dur: 0.18, freq: 700, q: 1.1, gain: 0.14, type: 'bandpass' });
    this.game.camera.fovKick = 3;
  }

  updateDodge(dt, walk) {
    this.dodgeTime += dt;
    const T = 0.42;
    const p = clamp(this.dodgeTime / T, 0, 1);
    const speed = 6.2 * (1 - p * p);
    // lateral relative to facing
    const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const dx = (rightX * this.dodgeDir + fx * -0.35) * speed * dt;
    const dz = (rightZ * this.dodgeDir + fz * -0.35) * speed * dt;
    this.tryMove(dx, dz, walk, 2);
    this.dodgePose = Math.sin(p * Math.PI);
    if (p >= 1) {
      this.state = PlayerState.IDLE;
      this.stateTime = 0;
    }
  }

  /* ------------------------------------------------------------ */
  /* grab / bite                                                  */
  /* ------------------------------------------------------------ */
  /** called by a zombie when its lunge connects */
  beGrabbed(enemy) {
    if (!this.alive || this.grabbedBy || this.dodgeActive) return false;
    this.cancelKnifeSwing();
    this.grabbedBy = enemy;
    this.state = PlayerState.GRABBED;
    haptic('warning');
    this.grabTimer = 0;
    this.grabMash = 0;
    this.biteTimer = 0.55;
    this.aiming = false;
    this.rig.gun.visible = false;
    this.game.audio.ouch('grab', this.game.voiceWho);
    this.game.camera.addShake(0.7);
    this.game.ui.setGrabPrompt(0);

    // blood on the initial grab: the fingers dig in
    const bx = (this.x + enemy.x) / 2, bz = (this.z + enemy.z) / 2;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    this.game.blood?.spray(bx, 1.05, bz, { count: 7, power: 0.8, dirX: -fx * 0.5, dirZ: -fz * 0.5 });
    this.game.blood?.addPuddle(this.x, this.z, 0.5, { grow: 1.4, opacity: 0.8 });
    this.game.blood?.beadsOn(3);
    return true;
  }

  updateGrab(dt, input) {
    const e = this.grabbedBy;
    if (!e || !e.alive) { this.releaseGrab(false); return; }
    this.grabTimer += dt;

    // keep the pair locked together, facing each other
    const a = Math.atan2(e.x - this.x, e.z - this.z);
    this.yaw = wrapAngle(a);
    this.mesh.rotation.y = this.yaw;
    const d = Math.hypot(e.x - this.x, e.z - this.z);
    if (d > 0.95) {
      const pull = (d - 0.9) * 0.5;
      this.x += Math.sin(a) * pull * dt * 6;
      this.z += Math.cos(a) * pull * dt * 6;
      this.mesh.position.set(this.x, 0, this.z);
    }

    // mashing anything that reads as "struggle"
    let mash = 0;
    for (const k of ['left', 'right', 'up', 'down', 'fire', 'dodge']) {
      if (input.take(k)) mash++;
    }
    this.grabMash += mash;
    if (mash) this.game.audio.struggle(0);

    // bite cadence — a chomp every ~1.1 s while held
    this.biteTimer -= dt;
    if (this.biteTimer <= 0) {
      this.biteTimer = 1.1;
      const dmg = this.game.godmode ? 0 : (e.damage_ ?? 12) * 0.42;
      this.invuln = 0;
      this.hp = Math.max(0, this.hp - dmg);
      this.game.stats.damageTaken += dmg;
      this.game.hurtFlash();
      this.game.camera.addShake(0.85);
      this.game.audio.bite(0);
      this.game.audio.ouch('bite', this.game.voiceWho);
      this.game.fx.smoke.spawn(this.x, 1.15, this.z, { scale: 0.4, life: 0.6, color: 0x6a0d0b, opacity: 0.7, vy: 0.8, spread: 0.3 });
      this.game.ui.hurtFlash();

      // ---- the bite bleeds ----
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.game.blood?.spray(this.x, 1.25, this.z, {
        impact: true, count: 20, power: 1.3, dirX: -fx * 0.9, dirZ: -fz * 0.9,
      });
      // the pool under the pair widens a little with every chomp
      this.game.blood?.bleed(this.x - fx * 0.25, this.z - fz * 0.25, 0.75 + this.grabTimer * 0.22, 2.4);
      this.game.blood?.beadsOn(4);
      this.game.audio.squelch?.(0);
      if (this.hp <= 0) { this.grabbedBy = null; this.die(); return; }
    }

    // escape: enough mashing, or the zombie gets staggered/killed
    const need = 5;
    this.game.ui.setGrabPrompt(Math.min(1, this.grabMash / need));
    if (this.grabMash >= need || this.grabTimer > 5.2) {
      this.releaseGrab(true);
    }
  }

  releaseGrab(shoved = true) {
    const e = this.grabbedBy;
    this.grabbedBy = null;
    this.state = PlayerState.IDLE;
    this.game.ui.setGrabPrompt(null);
    /* Tell the zombie the hold is over. Without this its `hasGrabbed` stayed
       true forever, and because a zombie only ever grabs once per lifetime
       (`!this.hasGrabbed`), ANY zombie you escaped from could never grab
       again — it would just walk into you and stand there. */
    if (e) {
      e.hasGrabbed = false;
      e.grabPending = false;
      e.grabCooldown = 1.1;
      if (e.state === 'grabbing') { e.state = 'chase'; e.stateTime = 0; }
    }
    if (shoved) {
      this.shoveTimer = 0.35;
      this.invuln = Math.max(this.invuln, 0.55);
      if (e && e.alive) this.shoveZombie(e);
    }
  }

  /**
   * Running into a zombie knocks it aside. Costs stamina and the charge has a
   * cooldown so it cannot be used as a free bulldozer — you get one shove per
   * committed sprint, not a permanent shield.
   */
  _sprintShove() {
    if (this.chargeCooldown > 0 || this.stamina < 12) return;
    for (const e of this.game.enemies) {
      if (!e.alive || e.downed) continue;
      const er = (e.hitRadius ?? 0.4) + 0.62;   // reach a little past arm's length
      if (Math.hypot(e.x - this.x, e.z - this.z) > er) continue;
      // only shove what is actually in front of you
      const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      const dx = e.x - this.x, dz = e.z - this.z;
      if (ax * dx + az * dz <= 0) continue;

      this.chargeCooldown = 0.85;
      this.stamina = Math.max(0, this.stamina - 16);
      this.shoveZombie(e, { sprint: true });
      this.game.camera.addShake(0.45);
      this.game.emitNoise(this.x, this.z, 0.9, 12);
      this.game.ui.subtitle('You shoulder it aside.', 1200);
      break;
    }
  }

  /**
   * Breaking free throws the zombie off you. It is not a teleport: the body is
   * shoved along the ground with a bit of sideways scatter (so it goes ASIDE,
   * not just backwards), and roughly one time in three the shove puts it on the
   * floor. A knocked-down zombie lies there for a few seconds and then gets up.
   */
  shoveZombie(e, opts = {}) {
    const sprint = !!opts.sprint;
    const away = Math.atan2(e.x - this.x, e.z - this.z);
    // sideways scatter so repeated escapes don't stack bodies in one line
    const side = (Math.random() - 0.5) * 0.85;
    const ang = away + side;
    const force = (sprint ? 1.9 : 1.25) + Math.random() * (sprint ? 0.8 : 0.6);

    // push in small steps so the walkmesh gets a chance to slide it round walls
    const steps = 6;
    let px = e.x, pz = e.z;
    for (let i = 0; i < steps; i++) {
      const r = this.game.walk.move(px, pz, (Math.sin(ang) * force) / steps, (Math.cos(ang) * force) / steps, e.hitRadius * 0.9);
      px = r.x; pz = r.z;
      if (r.hit) break;
    }
    /* Slide it there over a quarter second instead of setting the position:
       an instant 1.3-1.9 m jump reads as the zombie teleporting. Enemy.update
       plays the slide before anything else touches its position. */
    e.shoveAnim = { fx: e.x, fz: e.z, tx: px, tz: pz, t: 0, dur: 0.24 };

    // a scuff of dust and a hitch in the groan
    this.game.fx.smoke.spawn(px, 0.35, pz, { scale: 0.5, life: 0.5, color: 0x6a6055, opacity: 0.35, vy: 0.5, spread: 0.5 });
    this.game.audio.struggle?.(clamp((e.x - this.x) * 0.05, -1, 1));

    // a full sprint charge puts it on the floor far more often than a scramble out of a grab
    const knockedDown = Math.random() < (sprint ? 0.78 : 0.34);
    if (knockedDown && e.enterDowned) {
      // the shove floors it. It is not dead — it will be up again shortly.
      e.enterDowned((sprint ? 3.0 : 2.4) + Math.random() * 2.0, { alive: true });
      this.game.camera.addShake(0.35);
    } else {
      e.stagger = Math.max(e.stagger, 0.85);
      e.state = 'stagger';
    }
  }

  /** low health: slow down and limp */
  get limping() {
    // a turned body always drags a leg, however much health the game gave it
    if (this.forcedLimp && this.hasTurned) return true;
    return this.hp > 0 && this.hp < this.maxHp * 0.32;
  }

  startQuickTurn() {
    this.state = PlayerState.QUICKTURN;
    this.stateTime = 0;
    this.quickTurnFrom = this.yaw;
    this.quickTurnTo = wrapAngle(this.yaw + Math.PI);
    this.quickTurnProgress = 0;
    this.game.audio.footstep(this.game.walk?.surfaceAt(this.x, this.z) || 'wet', 0.22, 0);
  }

  updateQuickTurn(dt) {
    this.quickTurnProgress += dt / 0.38;
    const p = clamp(this.quickTurnProgress, 0, 1);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    this.yaw = wrapAngle(this.quickTurnFrom + wrapAngle(this.quickTurnTo - this.quickTurnFrom) * e);
    if (p >= 1) {
      this.state = PlayerState.IDLE;
      this.yaw = this.quickTurnTo;
    }
    this.applyTransform();
  }

  /* ------------------------------------------------------------ */
  /* combat                                                       */
  /* ------------------------------------------------------------ */
  // Snap once on entering aim; manual turning remains available while held.
  acquireAimTarget() {
    let best = null, distance = Infinity;
    for (const e of this.game.enemies) {
      if (!e.alive || e.type !== 'zombie') continue;
      const d = Math.hypot(e.x - this.x, e.z - this.z);
      if (d > this.weapon.range || d >= distance) continue;
      if (this.game.walk.segmentBlocked(this.x, this.z, e.x, e.z)) continue;
      best = e; distance = d;
    }
    this.aimTarget = best;
    if (best) {
      this.yaw = Math.atan2(best.x - this.x, best.z - this.z);
      this.applyTransform();
    }
  }

  updateAimTarget() {
    const enemies = this.game.enemies;
    const w = this.weapon;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let best = null, bestScore = -Infinity;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = e.x - this.x, dz = e.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d > w.range + 4) continue;
      const dot = (dx / (d || 1)) * fx + (dz / (d || 1)) * fz;
      if (dot < 0.55) continue;                     // outside ~56° cone
      if (this.game.walk.segmentBlocked(this.x, this.z, e.x, e.z)) continue;
      const score = dot * 2 - d * 0.08;
      if (score > bestScore) { bestScore = score; best = e; }
    }
    this.aimTarget = best;
  }

  tryFire() {
    if (this.fireCooldown > 0 || this.reloadState > 0) return;
    const w = this.weapon;
    const game = this.game;

    if (w.kind === 'melee') {
      this.fireCooldown = w.rate;
      game.audio.gunshot('knife');
      this.knifeSwing = { elapsed: 0, duration: w.rate, hit: false };
      this.rig.gun.visible = false;
      if (this.rig.knife) this.rig.knife.visible = true;
      game.camera.addShake(0.12);
      return;
    }

    // ammo check
    if (this.clip <= 0) {
      game.audio.dryFire();
      this.startReload();
      return;
    }

    this.clip--;
    game.stats.shotsFired++;
    // Ranged weapons fire at half their previous rate; melee is unchanged.
    this.fireCooldown = w.rate * 2;
    this.recoil = w.kick * 0.22;
    this.muzzleTimer = 0.06;
    this.rig.gun.visible = true;
    game.camera.fovKick = w.kick * 1.2;
    game.camera.addShake(w.kick * 0.28);
    game.audio.gunshot(w.sound, 0);
    haptic(w.id === 'handgun' ? { intensity: 0.5, sharpness: 0.9 } : { intensity: 0.95, sharpness: 0.55 });
    if (game.fx.shells && (w.id === 'handgun' || w.id === 'shotgun')) {
      const eject = new THREE.Vector3();
      this.rig.gun.getWorldPosition(eject);
      game.fx.shells?.eject(eject, this.yaw, w.id === 'shotgun');
    }
    if (w.silent) game.emitNoise(this.x, this.z, 0.22, 4);
    else game.noise(this.x, this.z, w.kind === 'gun' ? 16 : 9);
    if (!w.silent) game.emitNoise(this.x, this.z, 1.0, 26);

    // muzzle flash
    const mp = new THREE.Vector3();
    this.rig.muzzle.getWorldPosition(mp);
    const flashColor = this.ammoType === 'freeze' ? 0x88ddff : this.ammoType === 'acid' ? 0xadff44 : 0xffcc66;
    game.fx.sparks(mp.x, mp.y, mp.z, { color: flashColor, size: w.kind === 'gun' ? 0.75 : 0.5, life: 0.08 });
    game.fx.sparks(mp.x, mp.y, mp.z, { color: 0xffffff, size: 0.35, life: 0.05 });

    // spread / pellets
    if (w.kind === 'launcher') {
      this._fireGrenade(w);
      if (this.clip <= 0) this.startReload();
      game.refreshHUD();
      return;
    }
    let hits = 0;
    for (let i = 0; i < w.pellets; i++) {
      const spread = (Math.random() - 0.5) * w.spread;
      const yaw = this.yaw + spread;
      const res = this._raycastShot(yaw, w.range);
      if (res.enemy) {
        const char = this.game.scenario?.char;
        let charMul = 1;
        if (w.id === 'handgun') charMul = char?.handgunDmgMul ?? 1;
        else if (w.id === 'shotgun') charMul = char?.shotgunDmgMul ?? 1;
        const dmg = w.damage * charMul * (res.dist < 3 ? 1.25 : 1) * (0.85 + Math.random() * 0.3);
        res.enemy.damage(dmg, {
          source: 'player', point: res.point, impulse: w.kick,
          type: w.stun ? 'spark' : (this.ammoType || 'bullet'),
        });
        if (w.stun && res.enemy.alive) res.enemy.freeze = Math.max(res.enemy.freeze, w.stun);
        hits++;
      }
      if (res.barrel) {
        res.barrel.hp -= 1;
        game.fx.sparks(res.point.x, res.point.y, res.point.z, { color: 0xffaa44, size: 0.4 });
        if (res.barrel.hp <= 0) game.explodeBarrel(res.barrel);
      }
      if (res.wall) {
        game.audio.hitWall(0);
        game.fx.sparks(res.point.x, res.point.y, res.point.z, { color: 0xffbb66, size: 0.22, life: 0.05 });
        game.fx.smoke.spawn(res.point.x, res.point.y, res.point.z, { scale: 0.3, life: 0.5, opacity: 0.3, vy: 0.3 });
      }
    }
    if (hits > 0) game.audio.hitFlesh(0);

    if (this.clip <= 0) this.startReload();
    game.refreshHUD();
  }

  cancelKnifeSwing() {
    this.knifeSwing = null;
    if (this.rig?.knife) this.rig.knife.visible = false;
  }

  updateKnifeSwing(dt) {
    const swing = this.knifeSwing;
    if (!swing) return;
    swing.elapsed += dt;
    if (!swing.hit && swing.elapsed >= swing.duration * 0.42) {
      swing.hit = true;
      this._meleeHit(this.weapon);
    }
    if (swing.elapsed >= swing.duration) this.knifeSwing = null;
  }

  _meleeHit(w) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    for (const e of this.game.enemies) {
      if (!e.alive) continue;
      const dx = e.x - this.x, dz = e.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d > w.range + 0.5) continue;
      const dot = (dx / (d || 1)) * fx + (dz / (d || 1)) * fz;
      if (dot < 0.6) continue;
      e.damage(w.damage, { source: 'player', type: 'melee', knockback: 0.6 });
      this.game.audio.hitFlesh(0);
      if (e.type !== 'zombie') this.game.fx.sparks(e.x, 0.9, e.z, { color: 0xaa2222, size: 0.4, life: 0.1 });
      break;
    }
  }

  _fireGrenade(w) {
    const type = this.ammoType || 'flame';
    const proj = this.game.spawnProjectile({
      x: this.x + Math.sin(this.yaw) * 0.5,
      z: this.z + Math.cos(this.yaw) * 0.5,
      y: 1.0,
      yaw: this.yaw,
      speed: 14,
      range: w.range,
      damage: w.damage,
      type,
      splash: w.splash,
    });
    return proj;
  }

  _raycastShot(yaw, range) {
    const game = this.game;
    const ox = this.x, oz = this.z;
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    const step = 0.22;
    const point = new THREE.Vector3();
    for (let d = 0.4; d < range; d += step) {
      const px = ox + dx * d, pz = oz + dz * d;
      // barrels
      for (const b of game.walkZone?.barrels || []) {
        if (!b.alive) continue;
        if (Math.hypot(px - b.x, pz - b.z) < 0.45) {
          return { barrel: b, point: point.set(px, 0.75, pz), dist: d };
        }
      }
      // enemies
      for (const e of game.enemies) {
        if (!e.alive) continue;
        const er = e.hitRadius ?? 0.4;
        if (Math.hypot(px - e.x, pz - e.z) < er) {
          return { enemy: e, point: point.set(px, e.hitY ?? 1.0, pz), dist: d };
        }
      }
      // walls / geometry
      if (!game.walk.isWalkable(px, pz, 0.02) || game.walk.segmentBlocked(ox, oz, px, pz)) {
        return { wall: true, point: point.set(px, 1.0, pz), dist: d };
      }
    }
    return { none: true, point: point.set(ox + dx * range, 1.0, oz + dz * range), dist: range };
  }

  /**
   * Reloading is a commitment, not a tap. It runs on a timer and plays a staged
   * animation — drop the magazine, seat a new one, rack the slide — and you
   * cannot fire until the slide goes forward. Panic-reloading in a corridor with
   * a zombie walking at you is supposed to be a bad idea.
   */
  startReload() {
    if (this.reloadState > 0) return;
    const w = this.weapon;
    if (w.ammo == null || w.id === 'knife') return;
    const pools = w.ammo;
    const available = pools.reduce((n, p) => n + this.game.inventory.count(AMMO_KIND[p] || 'ammo_' + p), 0);
    if (available <= 0) { this.game.toast('No ammunition.'); return; }
    if (this.clip >= w.clip) { this.game.toast('Magazine full.'); return; }

    this.reloadState = 1;
    this._reloadCues = new Set();
    // long enough to matter: the handgun is the quickest, the magnum the worst
    this.reloadTimer = this.reloadDuration;
    this.reloadTotal = this.reloadTimer;
    this.reloadAnimT = 0;
    this.aiming = false;             // you cannot hold a bead while reloading
  }

  /** total reload time in seconds, by weapon */
  get reloadDuration() {
    const id = this.weapon?.id;
    if (id === 'shotgun') return 2.3;      // shell by shell
    if (id === 'magnum') return 2.5;       // swing-out cylinder
    if (id === 'grenade') return 2.8;
    if (id === 'smg') return 1.7;
    return 1.45;                           // handgun
  }

  /**
   * The reload animation. Three beats, driven off normalised progress so it
   * stays in sync with the (variable) reload time:
   *   0.00-0.30  the gun drops out of frame and the left hand goes to the mag
   *   0.30-0.62  the empty magazine falls and the fresh one is seated
   *   0.62-0.85  the slide is racked back
   *   0.85-1.00  the gun comes back up onto target
   * The sounds are fired from here rather than from setTimeout(), which used to
   * drift out of sync whenever the frame rate stuttered.
   */
  animateReload(dt) {
    const r = this.rig;
    const t = clamp(this.reloadAnimT / this.reloadTotal, 0, 1);

    // sound cues, once each, keyed to the animation beat
    const cue = (name) => {
      if (this._reloadCues?.has(name)) return;
      (this._reloadCues ||= new Set()).add(name);
      this.game.audio.reload(name);
    };
    if (t >= 0.42) cue(0);                     // magazine inserted
    if (t >= 0.72) cue(1);                     // rack the slide

    // how far the gun has dropped out of the aim line (0 = up, 1 = fully down)
    let dip;
    if (t < 0.30) dip = smoothstep(t / 0.30);
    else if (t < 0.85) dip = 1;
    else dip = 1 - smoothstep((t - 0.85) / 0.15);

    // ---- gun position through the sequence ----
    const gun = r.gun;
    if (gun) {
      gun.visible = true;
      gun.position.set(0, -0.34 - dip * 0.30, 0.1 - dip * 0.06);
      // a sharp rack kick at the end
      const rack = t > 0.72 && t < 0.80 ? Math.sin(((t - 0.72) / 0.08) * Math.PI) : 0;
      gun.rotation.x = 1.45 - dip * 1.15 + rack * 0.22;
      gun.rotation.z = dip * 0.55;             // canted over, ejection port up
    }

    // ---- arms ----
    // right arm stays on the grip but the whole gun drops; left arm works the mag
    r.armR.rotation.x = -1.52 + dip * 0.85;
    r.armR.rotation.z = 0.06 + dip * 0.18;

    // left hand: down to the belt, back up to the magwell, then to the slide
    let leftX, leftZ;
    if (t < 0.30) {
      const k = smoothstep(t / 0.30);
      leftX = -1.15 + k * 1.30;       // down toward the hip
      leftZ = -0.22 - k * 0.55;
    } else if (t < 0.62) {
      const k = smoothstep((t - 0.30) / 0.32);
      leftX = 0.15 - k * 1.75;        // back up to the magazine well
      leftZ = -0.77 + k * 0.42;
    } else if (t < 0.85) {
      const k = smoothstep((t - 0.62) / 0.23);
      leftX = -1.60 + k * 0.35;       // reaches over for the slide
      leftZ = -0.35 + k * 0.10;
    } else {
      // settle back to the aim pose
      const k = smoothstep((t - 0.85) / 0.15);
      leftX = -1.25 + k * 0.10;
      leftZ = -0.25 + k * 0.03;
    }
    r.armL.rotation.x = damp(r.armL.rotation.x, leftX, 22, dt);
    r.armL.rotation.z = damp(r.armL.rotation.z, leftZ, 22, dt);

    // torso dips and turns slightly with the work
    r.rig.position.y = -0.03 - dip * 0.05;
    r.head.rotation.x = -0.05 + dip * 0.30;   // looks down at what the hands are doing
    r.rig.rotation.y = damp(r.rig.rotation.y, dip * 0.22, 10, dt);

    this.reloadAnimT += dt;
    this.applyTransform();
  }

  _finishReload() {
    const w = this.weapon;
    this.reloadState = 0;
    this.reloadAnimT = 0;
    this._reloadCues = new Set();
    if (!w.ammo) return;
    // choose the ammo pool with the most rounds
    let bestPool = null, bestCount = 0;
    for (const p of w.ammo) {
      const c = this.game.inventory.count(AMMO_KIND[p] || 'ammo_' + p);
      if (c > bestCount) { bestCount = c; bestPool = p; }
    }
    if (!bestPool) { this.clip = 0; this.game.refreshHUD(); return; }
    this.ammoType = bestPool;
    const need = w.clip - this.clip;
    const take = Math.min(need, bestCount);
    this.game.inventory.remove(AMMO_KIND[bestPool] || 'ammo_' + bestPool, take);
    this.clip += take;
    this.game.toast(`${w.name} LOADED — ${this.clip}/${w.clip}`);
    this.game.refreshHUD();
  }

  /** swap active ammo type (grenade launcher) */
  cycleAmmoType() {
    const w = this.weapon;
    if (!w.ammo || w.ammo.length < 2) return;
    const idx = w.ammo.indexOf(this.ammoType);
    const next = w.ammo[(idx + 1) % w.ammo.length];
    if (this.game.inventory.count(AMMO_KIND[next] || 'ammo_' + next) <= 0) { this.game.audio.uiError(); return; }
    this.ammoType = next;
    this.clip = 0;
    this.game.audio.uiSelect();
    this.game.toast('AMMO: ' + next.toUpperCase());
    this.game.refreshHUD();
  }

  /* ------------------------------------------------------------ */
  damage(amount, opts = {}) {
    if (!this.alive || this.invuln > 0) return;
    if (this.game.godmode) return;            // sandbox GOD toggle
    this.hp = Math.max(0, this.hp - amount);
    this.game.stats.damageTaken += amount;
    this.game.camera.addShake(Math.min(1.1, amount * 0.05));

    // you bleed where you are hit
    if (amount > 4 && this.game.blood) {
      const heavy = amount > 15;
      this.game.blood.spray(this.x, 1.1, this.z, { count: heavy ? 10 : 4, power: heavy ? 1.1 : 0.6 });
      this.game.blood.addPuddle(this.x, this.z, heavy ? 0.7 : 0.4, { grow: heavy ? 2.4 : 1.6, opacity: 0.75 });
      if (heavy) this.game.blood.beadsOn(2);
    }
    this.game.hurtFlash();
    this.game.audio.hitFlesh(0);
    haptic(amount > 18 ? 'thud' : { intensity: 0.75, sharpness: 0.35 });
    // the character's voice: bigger hits get a bigger reaction
    if (!opts.silent) {
      const who = this.game.voiceWho;
      this.game.audio.ouch(amount > 18 ? 'big' : 'hit', who);
    }
    if (!opts.noStagger) {
      this.cancelKnifeSwing();
      this.hurtTimer = amount > 18 ? 0.55 : 0.3;
      this.state = PlayerState.HURT;
      this.game.camera.fovKick = amount > 18 ? 6 : 2.5;
    }
    if (this.hp <= 0) this.die();
    this.game.refreshHUD();
  }

  heal(amount) {
    this.hp = Math.min(this.maxHp, this.hp + amount);
    this.game.refreshHUD();
  }

  die() {
    this.game.audio.ouch('death', this.game.voiceWho);
    haptic('error');
    this.cancelKnifeSwing();
    this.state = PlayerState.DEAD;
    this.deadTimer = 0;
    this._fallSoundPlayed = false;
    this.aiming = false;
    this.rig.gun.visible = false;
    this.turning = false;
    this.turnTimer = 0;
    this.hasTurned = false;
    this.turnDelay = null;
    this.game.onPlayerDeath();
    // Game-time delay starts only after the feeders have left.
    this.turnDelay = 3;
    this._deadClamped = false;
  }

  /** the corpse you left starts moving. This is not a rescue. */
  beginTurning() {
    if (this.state !== PlayerState.DEAD || this.turning) return;
    this.turning = true;
    this.turnTimer = 0;
    this._riseStartY = this.rig.rig.position.y;
    this.turnIntoZombie();
    this.game.audio.riseMoan?.(0);
    this.game.audio._burst?.({ dur: 0.6, freq: 320, q: 1.1, gain: 0.4, type: 'lowpass', bus: 'world' });
    this.game.ui.subtitle('Something in the room is moving. It used to be you.', 4200);
    this.game.camera.addShake?.(0.5);
  }

  /** count down to the turn while the body lies on the floor */
  updateDeathPause(dt) {
    if (this.state !== PlayerState.DEAD || this.turning) return;
    if (this.turnDelay == null) return;
    // Wait for approaching and feeding zombies to finish, then leave a quiet beat.
    const busy = this.game.enemies.some(e => e.alive && !e.downed && e.type === 'zombie' && !e.isBoss &&
      (e.feedingPlayer || (!e.corpseDone && this.deadTimer < 35 && Math.hypot(e.x - this.x, e.z - this.z) < 9)));
    if (busy) { this.turnDelay = 3; return; }
    this.turnDelay -= dt;
    if (this.turnDelay <= 0) { this.turnDelay = null; this.beginTurning(); }
  }

  updateTurning(dt) {
    this.turnTimer += dt;
    const r = this.rig;
    // The corpse changes colour first, lies still, twitches, then rises.
    const t = clamp((this.turnTimer - 3.5) / 3.2, 0, 1);
    const e = smoothstep(t);
    const twitch = this.turnTimer >= 1.2 && this.turnTimer < 3.5
      ? Math.pow(Math.max(0, Math.sin((this.turnTimer - 1.2) * 8)), 8) : 0;
    r.rig.rotation.x = (1 - e) * (-Math.PI / 2) * 0.98 + e * 0.10;
    r.rig.rotation.z = twitch * 0.09 + Math.sin(this.turnTimer * 5) * 0.08 * e;
    r.rig.position.y = (1 - e) * (this._riseStartY ?? 0.20);
    r.armL.rotation.x = -0.7 - twitch * 0.22 - e * 0.45;
    r.armR.rotation.x = -0.62 + twitch * 0.28 - e * 0.38;
    r.head.rotation.x = 0.4 + twitch * 0.12 - e * 0.1;
    if (t >= 1) {
      this.state = PlayerState.IDLE;
      this.hp = Math.max(1, Math.round(this.maxHp * 0.12));
      this.turning = false;
      this.deadTimer = 0;      // clear this or the HUD stays on the flat line
      this.hasTurned = true;   // the pulse now runs at a colder rhythm
      this.wanderPause = 2;
      this.wanderMoveLeft = 0;
      this.game.ui.subtitle('You are on your feet again. The pulse is back. It is not yours.', 4000);
    }
  }

  /**
   * Undo `turnIntoZombie()`. Called on retry so a fresh run is a fresh survivor
   * and not a pale corpse with the player's name. Rather than trying to invert
   * the colour maths, the rig is rebuilt from the character definition — it is
   * cheap, and it cannot leave a stray material behind.
   */
  restoreHumanLook() {
    const look = this.rig.character || 'claire';
    const fresh = makePlayer(look);
    // copy the original colours back onto the live meshes, matching by index
    const freshMeshes = [];
    fresh.root.traverse((o) => { if (o.isMesh && o.material?.color && !o.userData.silhouette) freshMeshes.push(o); });
    const liveMeshes = [];
    // the occlusion silhouette rides on the same meshes; it is not part of the look
    this.mesh.traverse((o) => { if (o.isMesh && o.material?.color && !o.userData.silhouette) liveMeshes.push(o); });
    const n = Math.min(freshMeshes.length, liveMeshes.length);
    for (let i = 0; i < n; i++) {
      liveMeshes[i].material.color.copy(freshMeshes[i].material.color);
    }
    // tear the temporary rig down
    fresh.root.traverse?.((o) => { if (o.isMesh && o.geometry) o.geometry.dispose?.(); });
    this.hasTurned = false;
    this.forcedLimp = false;
  }

  /**
   * You are a zombie now, and you should look like one.
   * Repaints every material on the rig to the sallow, dead-green palette the
   * horde uses, darkens the clothes, and drops the gun. The silhouette stays
   * recognisably Claire — that is the point — but the colour reads instantly as
   * "that used to be you".
   */
  turnIntoZombie() {
    this.forcedLimp = true;
    const deadSkin = 0x8a9478;
    const deadShirt = 0x5c332c;
    const deadPants = 0x24262a;
    const deadHair = 0x2a2418;
    const skinTones = new Set([0xc09478, 0xe6c0a0, 0x9a7f6a]);
    const shirtTones = new Set([0x9e3630, 0x2f3b52, 0x3d4a5a]);
    const hairTones = new Set([0x74341a, 0x2a1d12, 0x241a14]);

    this.mesh.traverse((o) => {
      if (!o.isMesh || !o.material || o.userData.silhouette) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m.color) continue;
        const c = m.color.getHex();
        if (skinTones.has(c)) m.color.setHex(deadSkin);
        else if (shirtTones.has(c)) m.color.setHex(deadShirt);
        else if (hairTones.has(c)) m.color.setHex(deadHair);
        else if (c === 0x262832 || c === 0x252c3a || c === 0x2b3340) m.color.setHex(deadPants);
        // everything else gets pushed toward the same sickly green cast
        else m.color.lerp(new THREE.Color(deadSkin), 0.22);
      }
    });
    // no more gun, and the eye-glow of the horde
    this.rig.gun.visible = false;
    if (this.rig.spot) this.rig.spot.intensity = 0;
    this.game.audio.riseMoan?.(0);
  }

  /**
   * A turned player has no will of their own to drive the tank controls, so the
   * body shambles itself around the room the same way the horde does. Input is
   * ignored — you are a passenger.
   */
  updateWander(dt) {
    const g = this.game;
    if ((this.wanderPause ?? 0) > 0) {
      this.wanderPause -= dt;
      this.state = PlayerState.IDLE;
      this.animate(dt, 0);
      this.applyTransform();
      return;
    }
    this.wanderMoveLeft = (this.wanderMoveLeft ?? 0) - dt;
    if (this.wanderMoveLeft <= 0) {
      this.wanderMoveLeft = 2 + Math.random() * 3;
      this.wanderPause = 1.2 + Math.random() * 2.5;
      this.wanderTarget = null;
      return;
    }
    if (!this.wanderTarget || Math.hypot(this.wanderTarget.x - this.x, this.wanderTarget.z - this.z) < 0.6) {
      const zone = g.walk || g.walkZone?.walk;
      if (!zone) return;
      // pick somewhere walkable within a few metres
      for (let tries = 0; tries < 14; tries++) {
        const a = Math.random() * Math.PI * 2;
        const r = 1.5 + Math.random() * 4.5;
        const tx = this.x + Math.sin(a) * r, tz = this.z + Math.cos(a) * r;
        if (zone.isWalkable(tx, tz, 0.35)) { this.wanderTarget = { x: tx, z: tz }; break; }
      }
      if (!this.wanderTarget) this.wanderTarget = { x: this.x, z: this.z };
    }
    const dx = this.wanderTarget.x - this.x, dz = this.wanderTarget.z - this.z;
    const wantYaw = Math.atan2(dx, dz);
    this.yaw = angleDamp(this.yaw, wantYaw, 1.6, dt);
    /* A turned body is the clearest case of all: nobody is steering it, so the
       only thing stopping it looking like it is on rails is the gait clock. The
       distance it actually covers is gated by the same clock that poses the
       legs — it lurches, stalls while it trades weight to the dead leg, and
       shuffles on. */
    const nominal = 0.62;
    this.forcedLimp = true;
    if (!this.limpGait) this.limpGait = createLimpGait(0.78);
    if (this.badLeg == null) this.badLeg = this.limpGait.badSide;
    this.limpGait.badSide = this.badLeg;
    const dist = gaitAdvance(this.limpGait, nominal * dt, dt);
    this.walkPhase = this.limpGait.phase * Math.PI * 2;

    const step = Math.sin(this.yaw) * dist;
    const stepZ = Math.cos(this.yaw) * dist;
    const r = this.game.walk.move(this.x, this.z, step, stepZ, 0.3);
    this.x = r.x; this.z = r.z;

    this.state = PlayerState.WALK;
    this.applyTransform();
    this.animate(dt, 0);

    // idle groan, and the occasional door
    this.groanTimer = (this.groanTimer ?? 3) - dt;
    if (this.groanTimer <= 0) {
      this.groanTimer = 3.5 + Math.random() * 3;
      g.audio.zombieGroan(0, 1, 3);
    }
  }

  /* ------------------------------------------------------------ */
  /**
   * Where a wall or a cabinet hides Nora, draw her as a chequered silhouette,
   * with a chevron at her feet showing which way she faces. Fixed cameras put
   * the character behind scenery a lot, and with tank controls you cannot
   * steer what you cannot see.
   *
   * How it stays off the parts of her you CAN see: everything here is opaque
   * and ordered. The room draws first (renderOrder 0), then the silhouette
   * (1) with depthFunc GreaterDepth, so it only lands where scenery already in
   * the depth buffer is in front of her; then her real body (2) draws over
   * every visible pixel. Her own arms never tint her chest, because her body
   * is not in the depth buffer yet when the silhouette is drawn. The chequer
   * (every other pixel discarded) reads as see-through at PS1 resolution.
   */
  _buildSilhouette() {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x8fd6ff, depthWrite: false, depthFunc: THREE.GreaterDepth, fog: false, side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('void main() {',
        'void main() {\n  if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 1.0) discard;');
    };
    this.game.renderer?._patch?.(mat);          // same vertex snap as the body it traces
    mat.customProgramCacheKey = () => 'ps1snap-silhouette';
    this._silMat = mat;

    const meshes = [];
    this.rig.root.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const m of meshes) {
      m.renderOrder = 2;
      const sil = new THREE.Mesh(m.geometry, mat);
      sil.renderOrder = 1;
      sil.userData.silhouette = true;
      m.add(sil);
    }

    // the facing chevron, flat on the floor just ahead of her feet
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0.42, -0.26, 0, 0.0, 0, 0, 0.14,
      0, 0, 0.42, 0, 0, 0.14, 0.26, 0, 0.0,
    ], 3));
    geo.computeVertexNormals();
    const chevron = new THREE.Mesh(geo, mat);
    chevron.position.set(0, 0.06, 0.38);
    chevron.renderOrder = 1;
    chevron.userData.silhouette = true;
    this.rig.root.add(chevron);
    this._silChevron = chevron;
  }

  applyTransform() {
    this.mesh.position.set(this.x, 0, this.z);
    this.mesh.rotation.y = this.yaw;
  }

  animate(dt, priority = 0) {
    const r = this.rig;
    const s = this.state;
    let legSwing = 0, armSwing = 0, bodyBob = 0, lean = 0;

    if (s === PlayerState.DEAD) {
      this.deadTimer += dt;
      if (!this._fallSoundPlayed && this.deadTimer >= 0.7) {
        this._fallSoundPlayed = true;
        this.game.audio.creatureFall?.(0);
      }
      this.updateDeathPause(dt);
      if (this.turning) { this.updateTurning(dt); return; }
      /* Fall flat on your BACK and stay on top of the boards.
         This used to be `rotation.x = +(PI/2)*0.92` with `position.y = -0.1`,
         which rolled the body face-first and then sank it a further 10 cm, so
         the corpse ended up buried in the carpet. `-PI/2` lays it on its back
         (same convention as the zombie corpses) and the rig is LIFTED instead
         of lowered so nothing clips through the floor. */
      const t = clamp(this.deadTimer / 0.9, 0, 1);
      const e = t * t * (3 - 2 * t);
      /* The prone pose is re-asserted every frame. Anything that moves the rig
         (a dodge pose left over from the frame you died, the shove recoil, the
         walk cycle) would otherwise leave the body sitting up while zombies are
         supposedly eating it. */
      r.rig.rotation.x = e * (-Math.PI / 2) * 0.98;
      r.rig.rotation.z = e * 0.06 * Math.sin(this.deadTimer * 0.7);
      // up, never down. Once the ground clamp has measured the resting pose we
      // STOP rewriting this, or the clamp is overwritten every frame.
      if (!this._deadClamped) r.rig.position.y = e * 0.20;
      // limbs flop out — left at their standing angle they splay through the floor
      r.armL.rotation.x = -0.28 - e * 0.42;
      r.armR.rotation.x = -0.22 - e * 0.40;
      r.armL.rotation.z = e * 0.62;
      r.armR.rotation.z = -e * 0.62;
      r.legL.rotation.x = -0.06 * (1 - e);
      r.legR.rotation.x = -0.06 * (1 - e);
      r.head.rotation.x = e * 0.40;
      // Feeding jolts the otherwise-prone body in irregular, brief spasms.
      if (t >= 1 && this.game.enemies?.some(enemy => enemy.alive && enemy.feedingPlayer)) {
        const jolt = Math.pow(Math.max(0, Math.sin(this.deadTimer * 7.1) * Math.cos(this.deadTimer * 2.3)), 5);
        r.rig.rotation.z += jolt * 0.075;
        r.armL.rotation.x -= jolt * 0.24;
        r.armR.rotation.x += jolt * 0.18;
        r.legL.rotation.x += jolt * 0.10;
        r.head.rotation.x += jolt * 0.12;
      }
      /* Ground clamp. The body is built from boxes of different sizes and the
         prone pose can put ANY of them below the floor — chasing individual
         magic offsets is how the zombie corpse ended up buried three times.
         Once the fall has settled, measure the lowest point of the whole rig in
         world space and lift it so the body rests ON the boards. */
      if (t >= 1 && !this._deadClamped) {
        // the pose was just set above, so the matrices are stale — refreshing
        // them is the difference between measuring the corpse and measuring
        // where it used to be standing
        const minY = measureLowestPoint(this.mesh);
        // lift by the shortfall: 10 mm of clearance over the floor surface
        if (Number.isFinite(minY) && minY < 0.01) r.rig.position.y = 0.20 + (0.01 - minY);
        this._deadClamped = true;
        this.mesh.updateMatrixWorld(true);
      }
      return;
    }

    if (s === PlayerState.DODGE) {
      const p = this.dodgePose;
      r.rig.rotation.z = -this.dodgeDir * p * 0.75;
      r.rig.rotation.x = p * 0.5;
      r.rig.position.y = -p * 0.28;
      r.armL.rotation.x = -p * 1.6;
      r.armR.rotation.x = -p * 1.1;
      r.legL.rotation.x = p * 1.1;
      r.legR.rotation.x = -p * 0.7;
      return;
    }

    if (s === PlayerState.QUICKTURN) {
      const p = Math.sin(clamp(this.stateTime / 0.38, 0, 1) * Math.PI);
      r.rig.position.y = p * 0.05;
      r.armL.rotation.x = -p * 0.9;
      r.armR.rotation.x = p * 0.6;
      r.legL.rotation.x = p * 0.4;
      r.legR.rotation.x = -p * 0.4;
      return;
    }

    if (s === PlayerState.GRABBED) {
      // struggling: shoulders wrenched forward, body rocking, on the back foot
      const struggle = Math.sin(this.grabTimer * 16) * 0.22;
      const shove = this.shoveTimer > 0 ? this.shoveTimer / 0.35 : 0;
      r.rig.rotation.x = -0.3 + struggle * 0.5 - shove * 0.25;
      r.rig.rotation.z = struggle * 0.35;
      r.rig.position.y = -0.12 - shove * 0.06;
      r.armL.rotation.x = -1.5 + struggle;
      r.armR.rotation.x = -1.5 - struggle;
      r.armL.rotation.z = 0.5 + struggle * 0.3;
      r.armR.rotation.z = -0.5 - struggle * 0.3;
      r.armL.userData.fore.rotation.x = -1.0;
      r.armR.userData.fore.rotation.x = -1.0;
      r.head.rotation.x = 0.35;
      r.legL.rotation.x = 0.34; r.legR.rotation.x = -0.3;
      this.mesh.position.set(this.x, 0, this.z);
      this.mesh.rotation.y = this.yaw;
      return;
    }

    if (s === PlayerState.HURT) {
      const p = clamp(this.hurtTimer * 2.4, 0, 1);
      r.rig.rotation.x = -p * 0.28;
      r.rig.position.y = -p * 0.05;
      r.armL.rotation.x = -0.6 - p * 0.7;
      r.armR.rotation.x = -0.4 - p * 0.4;
      return;
    }

    if (this.knifeSwing && this.weapon.kind === 'melee') {
      // Draw back, slash across the front, and recover into the ready pose.
      const t = clamp(this.knifeSwing.elapsed / this.knifeSwing.duration, 0, 1);
      const slash = t < 0.3 ? -0.75 * smoothstep(t / 0.3)
        : t < 0.68 ? -0.75 + 2.0 * smoothstep((t - 0.3) / 0.38)
        : 1.25 * (1 - smoothstep((t - 0.68) / 0.32));
      r.armR.rotation.x = -1.25 - Math.sin(t * Math.PI) * 0.35;
      r.armR.rotation.y = slash;
      r.armR.rotation.z = 0.12 + slash * 0.28;
      r.armR.userData.fore.rotation.x = -0.45;
      r.armL.rotation.x = -0.65;
      r.armL.rotation.z = -0.25;
      r.rig.rotation.y = -slash * 0.22;
      r.rig.rotation.x = 0.08 + Math.sin(t * Math.PI) * 0.12;
      r.rig.position.y = -0.03;
      r.legL.rotation.x = 0.18; r.legR.rotation.x = -0.18;
      this.applyTransform();
      return;
    }

    r.armR.rotation.y = damp(r.armR.rotation.y, 0, 12, dt);
    r.rig.rotation.y = damp(r.rig.rotation.y, 0, 12, dt);
    // reset transforms
    r.rig.rotation.z = damp(r.rig.rotation.z, 0, 10, dt);
    r.rig.rotation.x = damp(r.rig.rotation.x, 0, 10, dt);
    r.rig.position.y = damp(r.rig.position.y, 0, 10, dt);

    if (this.aiming) {
      // aim pose: right arm forward, slight crouch
      r.armR.rotation.x = damp(r.armR.rotation.x, -1.52 + this.recoil * 0.5, 16, dt);
      r.armR.rotation.z = damp(r.armR.rotation.z, 0.06, 12, dt);
      r.armL.rotation.x = damp(r.armL.rotation.x, -1.15, 12, dt);
      r.armL.rotation.z = damp(r.armL.rotation.z, -0.22, 12, dt);
      r.legL.rotation.x = damp(r.legL.rotation.x, 0.14, 10, dt);
      r.legR.rotation.x = damp(r.legR.rotation.x, -0.18, 10, dt);
      r.rig.rotation.y = 0;
      r.rig.position.y = -0.03 + Math.sin(this.breath * 3) * 0.008;
      r.head.rotation.x = damp(r.head.rotation.x, -0.05, 10, dt);
      this.applyTransform();
      return;
    }

    // reset arms from aim
    r.armL.rotation.z = damp(r.armL.rotation.z, 0, 12, dt);
    r.armR.rotation.z = damp(r.armR.rotation.z, 0, 12, dt);
    r.head.rotation.x = damp(r.head.rotation.x, 0, 8, dt);

    let speed = 0;
    if (s === PlayerState.WALK) speed = WALK_SPEED;
    else if (s === PlayerState.RUN) speed = RUN_SPEED;
    else if (s === PlayerState.BACK) speed = BACK_SPEED;

    if (speed > 0) {
      this.walkPhase += dt * speed * (s === PlayerState.RUN ? 3.5 : 4.6);
      const amp = s === PlayerState.RUN ? 0.85 : s === PlayerState.WALK ? 0.52 : 0.3;
      const back = s === PlayerState.BACK ? -1 : 1;
      legSwing = Math.sin(this.walkPhase) * amp * back;
      armSwing = -Math.sin(this.walkPhase) * amp * 0.7 * back;
      bodyBob = Math.abs(Math.sin(this.walkPhase * 2)) * (s === PlayerState.RUN ? 0.055 : 0.028);
      lean = s === PlayerState.RUN ? 0.13 : s === PlayerState.BACK ? -0.08 : 0.04;
    } else {
      // idle breathing
      bodyBob = Math.sin(this.breath * 2.1) * 0.009;
      legSwing = 0; armSwing = 0;
      r.legL.rotation.x = damp(r.legL.rotation.x, 0, 8, dt);
      r.legR.rotation.x = damp(r.legR.rotation.x, 0, 8, dt);
    }

    /* ================================================================
       REAL LIMPING — one leg works, the other is sprained
       ================================================================
       The pose comes from the same gait clock that decided how far the body was
       allowed to travel this frame (see core/limpGait.js). That shared clock is
       the entire point: the planted foot is genuinely under the body when it
       bears weight, so the feet stop sliding.

       A real limp is asymmetric in TIME, not amplitude. The good leg does all
       the work; the bad leg cannot extend under load or push off, so its knee
       is clamped half-bent and it only ever swings during the hurried hop. The
       body drops 1:1 with the cycle — the signature of a limp, where a healthy
       walk bobs 2:1 and symmetric — and it rolls away from the dead side.
       ================================================================ */
    const limpAmt = (this.forcedLimp && this.hasTurned)
      ? 1.0
      : this.limping ? clamp(1 - this.hp / (this.maxHp * 0.32), 0.55, 1) : 0;
    if (limpAmt > 0.01 && speed > 0) {
      if (!this.limpGait) this.limpGait = createLimpGait(0.92);
      if (this.badLeg == null) this.badLeg = this.limpGait.badSide;
      this.limpGait.badSide = this.badLeg;
      const pose = limpPose(this.limpGait, { effort: 0.7 + limpAmt * 0.45 });
      applyPoseToPlayer(r, pose, dt, damp);
      this.mesh.position.set(this.x, 0, this.z);
      this.mesh.rotation.y = this.yaw;
      return;                       // the normal walk pose must not overwrite this
    }

    /* ---- the legs ----
       These two lines went missing when the limping branch was rewritten: the
       swing was computed every frame and then simply never applied, so a
       healthy Claire walked with her legs locked straight while her arms and
       body bobbed. The limp branch returns early, so this path only ever runs
       for a normal walk — meaning the ONLY thing keeping the normal walk
       animated was these two assignments. */
    if (speed > 0) {
      r.legL.rotation.x = damp(r.legL.rotation.x, legSwing, 20, dt);
      r.legR.rotation.x = damp(r.legR.rotation.x, -legSwing, 20, dt);
      // knees fold on the back-swing, so it reads as a step and not a scissor
      r.legL.userData.shin.rotation.x =
        damp(r.legL.userData.shin.rotation.x, Math.max(0, -legSwing) * 1.05, 18, dt);
      r.legR.userData.shin.rotation.x =
        damp(r.legR.userData.shin.rotation.x, Math.max(0, legSwing) * 1.05, 18, dt);
    }

    r.armL.rotation.x = damp(r.armL.rotation.x, armSwing, 16, dt);
    r.armR.rotation.x = damp(r.armR.rotation.x, -armSwing, 16, dt);
    r.armL.userData.fore.rotation.x = damp(r.armL.userData.fore.rotation.x, -0.2 - Math.abs(armSwing) * 0.3, 14, dt);
    r.armR.userData.fore.rotation.x = damp(r.armR.userData.fore.rotation.x, -0.52, 14, dt);

    r.rig.position.y = bodyBob;
    r.rig.rotation.x = damp(r.rig.rotation.x, lean, 10, dt);
    this.mesh.position.set(this.x, 0, this.z);
    this.mesh.rotation.y = this.yaw;
  }

  /**
   * A limping survivor leaves blood behind.
   *
   * If you are dragging a leg at 12% health, one of the things wrong with you is
   * open. The trail is spaced by distance travelled, so it stays even through
   * the gait's lurches and stalls instead of bunching up during the drive phase
   * and stopping dead during the stall.
   */
  _bleedTrail(dist) {
    const b = this.game.blood;
    if (!b || !(dist > 0)) return;
    this.trailAccum = (this.trailAccum ?? 0) + dist;
    if (this.trailGap == null) this.trailGap = 0.4 + Math.random() * 0.35;
    if (this.trailAccum < this.trailGap) return;
    this.trailAccum = 0;
    this.trailGap = 0.36 + Math.random() * 0.5;
    const side = (Math.random() - 0.5) * 0.24;
    const px = this.x + Math.cos(this.yaw) * side;
    const pz = this.z - Math.sin(this.yaw) * side;
    b.dropTrail(px, pz, 0.15 + Math.random() * 0.12, {
      opacity: 0.58 + Math.random() * 0.26,
      yaw: this.yaw,
    });
    if (Math.random() < 0.30) {
      b.addPuddle(px, pz, 0.15 + Math.random() * 0.11, { grow: 0.45, opacity: 0.58 });
    }
  }

  dispose() {
    // take the model out of the scene too, or a previous run's survivor is
    // left standing wherever they were when the run ended
    this.mesh?.parent?.remove(this.mesh);
    this.rig.dispose();
  }
}

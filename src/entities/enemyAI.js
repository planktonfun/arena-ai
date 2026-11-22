// ============================================================
// enemyAI.js — zombie / dog / licker / boss AI
//
// The licker is the centrepiece: it is BLIND. It cannot see you at
// all. It hunts purely on noise. Running, gunfire and sprinting make
// noise; walking slowly and standing still do not. That single rule
// changes how the whole library must be played.
// ============================================================
import * as THREE from 'three';
import { makeZombie, makeDog, makeLicker, makeBoss, makeCivilianCorpse, disposeObject, ZOMBIE_VARIANTS } from './models.js';
import { clamp, angleDamp, wrapAngle, damp, dist2 } from '../core/utils.js';
import { createLimpGait, gaitAdvance, limpPose, groundContact } from '../core/limpGait.js';

const baseEnemy = {
  alive: true, attackCooldown: 0, hitFlash: 0, stagger: 0, yaw: 0,
  hitRadius: 0.4, hitY: 1.0, sightRadius: 11, hearRadius: 9,
};

export class Enemy {
  constructor(game, type, x, z, yaw = 0, opts = {}) {
    this.game = game;
    this.type = type;
    this.opts = opts;
    Object.assign(this, baseEnemy);
    this.x = x; this.z = z; this.yaw = yaw;
    this.state = 'idle';
    this.stateTime = 0;
    this.thinkTimer = Math.random() * 0.4;
    this.targetYaw = yaw;
    this.attackCooldown = Math.random() * 0.5;
    this.pathJitter = Math.random() * 6.28;
    this.aware = false;
    this.alertness = 0;      // 0..1 — how sure the creature is you're there
    this.burn = 0; this.acid = 0; this.freeze = 0;
    this.deadTime = 0;
    // corpse / rising lifecycle: alive -> downed -> (maybe) rising again
    this.downed = false;          // lying on the floor, will get back up
    this.riseTimer = 0;
    this.riseDuration = 1.4;
    this.hasRisen = false;
    this.canRise = opts.canRise ?? false;
    // feeding on a civilian
    this.feedingOn = null;
    this.feedingTimer = 0;
    // grab attack bookkeeping
    this.grabPending = false;
    this.hasGrabbed = false;
    this.grabCooldown = 0;
    this.doorHuntTimer = 0;
    this.feedingPlayer = false;
    this.stepPhase = 0;
    this.stepLeg = 0;

    const hpMul = game.scenario?.scen?.enemyHpMul ?? 1;
    const dmgMul = game.scenario?.scen?.enemyDmgMul ?? 1;

    switch (type) {
      case 'zombie':
        this.model = makeZombie(opts.variant ?? Math.floor(Math.random() * ZOMBIE_VARIANTS));
        this.hp = this.maxHp = 62 * hpMul;
        /* Speed budget — a zombie drags a dead leg. It is not a jogger.
           Player: walk 1.72, run 3.55, limp 0.95.
           Zombie: shamble 0.82–1.02, lunge 2.3.
           The previous 1.38–1.60 was faster than a WALK, which made the limp
           meaningless and let corpses outrun a healthy survivor. A shambling
           zombie must be comfortably slower than walking, so you can always
           back away; the threat comes from corners, stairs and the lunge. */
        this.speed = 0.5;
        this.chaseSpeed = 0.82 + Math.random() * 0.20;
        this.lungeSpeed = 2.30;          // sudden surge at grab range
        this.damage_ = 12 * dmgMul;
        this.attackRange = 1.05; this.hitRadius = 0.42; this.hitY = 1.1;
        this.hearRadius = 8; this.sightRadius = 10.5;
        this.score = 100; this.groanTimer = Math.random() * 6;
        break;

      case 'dog':
        this.model = makeDog(opts.variant ?? Math.floor(Math.random() * 3));
        this.hp = this.maxHp = 34 * hpMul;
        this.speed = 1.5; this.chaseSpeed = 4.0;
        this.damage_ = 9 * dmgMul;
        this.attackRange = 1.0; this.hitRadius = 0.36; this.hitY = 0.55;
        this.hearRadius = 13; this.sightRadius = 15;
        this.score = 160; this.groanTimer = Math.random() * 4;
        this.lungeCooldown = 0; this.lungeTimer = 0;
        break;

      case 'licker':
        this.model = makeLicker(opts.variant ?? 0);
        this.hp = this.maxHp = 110 * hpMul;
        this.speed = 0.9; this.chaseSpeed = 3.9;
        this.damage_ = 22 * dmgMul;
        this.attackRange = 1.5; this.hitRadius = 0.45; this.hitY = 1.1;
        // BLIND: zero sight. Hearing is everything.
        this.blind = true;
        this.sightRadius = 0;
        this.hearRadius = 16;
        this.score = 320; this.groanTimer = Math.random() * 5;
        this.climbTimer = 0;
        this.tongueCooldown = 0;
        break;

      case 'boss':
        this.model = makeBoss(opts.kind || 'tyrant');
        this.hp = this.maxHp = (opts.kind === 'g_strain' ? 520 : opts.kind === 'sheriff' ? 600 : 620) * hpMul;
        this.speed = 1.0; this.chaseSpeed = 2.35;
        this.damage_ = 30 * dmgMul;
        this.attackRange = 1.9; this.hitRadius = 0.6; this.hitY = 1.5;
        this.hearRadius = 999; this.sightRadius = 40;
        this.score = 3000;
        this.isBoss = true;
        this.bossKind = opts.kind || 'tyrant';
        this.phase = 1;
        this.roarTimer = 2.0;
        this.groanTimer = 3;
        this.stepTimer = 0;
        this.slamCooldown = 6;
        this.chargeCooldown = 9;
        this.charging = 0;
        break;
    }
    this.model.root.position.set(x, 0, z);
    this.model.root.rotation.y = yaw;
    this.walkPhase = Math.random() * 6.28;
    // which leg they drag — random per body so a crowd never marches in step
    this.limpSide = Math.random() < 0.5 ? 1 : -1;
    this.limpAmount = 0.7 + Math.random() * 0.3;

    // a zombie can start the room kneeling over a civilian
    this.makeFeast = (opts.feast ?? (type === 'zombie' && Math.random() < 0.18));
  }

  /** drop a civilian corpse in front of this zombie and set it feeding */
  startFeeding(variant = 0) {
    const corpse = makeCivilianCorpse(variant);
    // lay the body just ahead of the zombie, turned across its line of approach
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    corpse.root.position.set(this.x + fx * 0.75, 0.012, this.z + fz * 0.75);
    corpse.root.rotation.y = this.yaw + (Math.random() - 0.5) * 0.5;
    // nudge it sideways a touch so it reads as dragged, not placed
    corpse.root.position.x += Math.cos(this.yaw) * (Math.random() - 0.5) * 0.3;
    corpse.root.position.z -= Math.sin(this.yaw) * (Math.random() - 0.5) * 0.3;
    /* Parent the body to the ROOM. It used to go straight into the scene, and
       nothing ever took it out again: every body a zombie had knelt over stayed
       lying in every later room, and in the next run after returning to the
       title. Owned by the zone, it goes when the room is torn down. */
    const zone = this.game.walkZone;
    if (zone) {
      zone.group.add(corpse.root);
      zone._disposables.push({ dispose: () => disposeObject(corpse.root) });
    } else {
      this.game.scene.add(corpse.root);
    }
    this.feedingOn = { model: corpse, variant };
    this.state = 'feed';
    this.stateTime = 0;
    this.feedingTimer = 0.6 + Math.random() * 0.5;
    // knee down over the body
    this.model.rig.position.y = -0.22;
    this.model.rig.rotation.x = 0.62;
    this.model.armL.rotation.x = -1.55;
    this.model.armR.rotation.x = -1.5;
    this.model.head.rotation.x = 0.55;
  }

  get mesh() { return this.model.root; }

  /* ========================================================== */
  update(dt, player, walk) {
    // a shove plays out as a short slide (see PlayerController.shoveZombie)
    if (this.shoveAnim) {
      const s = this.shoveAnim;
      s.t = Math.min(1, s.t + dt / s.dur);
      const k = 1 - (1 - s.t) * (1 - s.t);
      this.x = s.fx + (s.tx - s.fx) * k;
      this.z = s.fz + (s.tz - s.fz) * k;
      this.model.root.position.set(this.x, 0, this.z);
      if (s.t >= 1) this.shoveAnim = null;
    }
    // downed zombies are still "dead" so they can't be targeted, but they keep
    // running their corpse -> reviving state machine
    if (!this.alive && !this.downed) { this.updateDead(dt); return; }
    this.stateTime += dt;
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.grabCooldown > 0) this.grabCooldown = Math.max(0, this.grabCooldown - dt);
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt * 3.2);
    if (this.freeze > 0) this.freeze -= dt;
    if (this.stagger > 0) this.stagger -= dt;

    // status effects
    if (this.burn > 0) {
      this.burn -= dt;
      this.damage(9 * dt, { silent: true, noStagger: true, type: 'fire' });
      if (Math.random() < dt * 14) this.game.fx.smoke.spawn(this.x, 1.0, this.z, { scale: 0.4, life: 0.6, color: 0xff7722, opacity: 0.5, additive: true, vy: 1.2 });
    }
    if (this.acid > 0) {
      this.acid -= dt;
      this.damage(6 * dt, { silent: true, noStagger: true, type: 'acid' });
    }

    // Damage-over-time can kill during this very update. Do not let perception
    // or the standing animation overwrite the newly-dead pose afterwards.
    if (!this.alive && !this.downed) { this.updateDead(dt); return; }
    // The corpse/rising state machine owns the pose until it is on its feet.
    // Feeding, perception and the walking gait must not run over it.
    if (this.downed) {
      if (this.state === 'reviving') this.updateRising(dt, walk);
      else this.updateDowned(dt);
      this.model.root.position.set(this.x, 0, this.z);
      this.model.root.rotation.y = this.yaw;
      return;
    }

    const dx = player.x - this.x;
    const dz = player.z - this.z;
    const dist = Math.hypot(dx, dz);
    this.distToPlayer = dist;
    const toPlayer = Math.atan2(dx, dz);

    // first-look: kneel over a civilian
    if (this.makeFeast && !this.hasFeasted) {
      this.hasFeasted = true;
      this.startFeeding(this.opts.variant ?? Math.floor(Math.random() * 3));
    }

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer = this.blind ? 0.22 : 0.35;
      this.perceive(player, dist, walk);
    }

    switch (this.state) {
      case 'idle': this.doIdle(dt, walk); break;
      case 'wander': this.doWander(dt, walk); break;
      case 'investigate': this.doInvestigate(dt, walk); break;
      case 'chase': this.doChase(dt, player, dist, toPlayer, walk); break;
      case 'windup': this.doWindup(dt, player, dist, toPlayer, walk); break;
      case 'attack': this.doAttack(dt, player, dist); break;
      case 'stagger': if (this.stagger <= 0) this.state = this.aware ? 'chase' : 'idle'; break;
      case 'feed':
        if (this.feedingPlayer) this.doFeedPlayer(dt, player);
        else this.doFeed(dt, player, dist, walk);
        break;
      case 'grabbing': this.updateGrabbing(dt, player); break;
      case 'corpse': this.updateDowned(dt); break;
      case 'reviving': this.updateRising(dt, walk); break;
      case 'doorhunt': {
        // it lost you. Rather than milling about, it goes for the nearest door.
        this.doorHuntTimer -= dt;
        if (this.doorHuntTimer <= 0) { this.state = 'wander'; break; }
        this.game.enemyUseDoor(this, dt);
        break;
      }
    }

    /* ---- idle groans ----
       A zombie standing in the dark still moans. This is the sound that tells
       you how many of them are in the building and roughly where, so it has to
       be consistent and it has to carry: roughly one groan every 2.5-5 s out to
       24 m, with attenuation that stays audible at distance instead of being
       clamped almost to nothing. Zombies at rest groan LESS often than ones
       that have seen you, which makes a room going quiet read as a threat. */
    if (dist < 24) {
      this.groanTimer -= dt;
      if (this.groanTimer <= 0) {
        const agitated = this.aware || this.state === 'chase' || this.state === 'windup';
        this.groanTimer = (this.type === 'dog' ? 2.6 : this.type === 'licker' ? 3.4
          : this.isBoss ? 2.0 : agitated ? 2.0 : 2.9) + Math.random() * 2.2;
        const pan = clamp((this.x - player.x) * 0.06, -1, 1);
        // keep real volume at range: a zombie 15 m away is still clearly audible
        const att = clamp(1 - dist / 30, 0.35, 1);
        if (this.type === 'dog') this.game.audio.dogBark(pan, att);
        else if (this.type === 'licker') this.game.audio.lickerScuttle(pan, att);
        else if (this.isBoss) this.game.audio.bossRoar(pan, att * 0.7);
        else this.game.audio.zombieGroan(pan, att, this.opts.variant || 0);
      }
    }

    this.animate(dt, dist);
    this.model.root.position.set(this.x, 0, this.z);
    this.model.root.rotation.y = this.yaw;
  }

  /* ---------------- perception ---------------- */
  /**
   * Blind creatures ignore sight entirely and rely on
   * `game.noiseLevelAt(x,z)` which the player's actions feed.
   */
  perceive(player, dist, walk) {
    /* You are a zombie yourself now. The horde does not hunt its own. */
    if (player?.hasTurned && !this.isBoss) {
      this.aware = false;
      this.alertness = 0;
      if (this.state === 'chase' || this.state === 'windup' || this.state === 'attack' ||
          this.state === 'grabbing') {
        this.state = 'wander';
        this.stateTime = 0;
      }
      this.grabPending = false;
      this.hasGrabbed = false;
      return;
    }
    const game = this.game;

    if (this.isBoss) {
      this.aware = true;
      if (this.state === 'idle' || this.state === 'wander') this.state = 'chase';
      return;
    }

    if (this.blind) {
      const noise = game.noiseLevelAt(this.x, this.z);
      const heard = noise > 0.12 && dist < this.hearRadius;
      if (heard) {
        this.alertness = clamp(this.alertness + noise * 0.9, 0, 1);
      } else {
        this.alertness = clamp(this.alertness - 0.35, 0, 1);
      }
      if (this.alertness > 0.45) {
        if (!this.aware) this.game.audio.lickerShriek(clamp((this.x - player.x) * 0.06, -1, 1));
        this.aware = true;
        if (this.state !== 'stagger' && this.state !== 'attack' && this.state !== 'windup') this.state = 'chase';
      } else if (this.alertness <= 0.05 && this.aware) {
        this.aware = false;
        this.state = 'investigate';
        this.investigatePoint = { x: player.x, z: player.z };
      }
      return;
    }

    // sighted enemies
    const los = !walk.segmentBlocked(this.x, this.z, player.x, player.z);
    const canSee = dist < this.sightRadius && los;
    const canHear = dist < this.hearRadius * 0.7 && game.noiseLevelAt(this.x, this.z) > 0.15;

    if (canSee || canHear) {
      if (!this.aware) {
        this.aware = true;
        if (this.type === 'dog') this.game.audio.creatureShriek(clamp((this.x - player.x) * 0.06, -1, 1), 0.7);
      }
      if (this.state === 'idle' || this.state === 'wander' || this.state === 'investigate') this.state = 'chase';
    } else if (this.aware && dist > this.sightRadius * 1.6) {
      this.aware = false;
      this.state = 'wander';
      // It does not simply forget you. If it remembers where you went, it walks
      // to a door and follows — you will hear it open.
      if (this.type === 'zombie' && !this.isBoss && Math.random() < 0.55) {
        this.state = 'doorhunt';
        this.doorHuntTimer = 6 + Math.random() * 4;
      }
    }
  }

  /* ---------------- behaviours ---------------- */
  doIdle(dt) { if (Math.random() < dt * 0.2) this.state = 'wander'; }

  doWander(dt, walk) {
    this.pathJitter += dt * 0.8;
    this.targetYaw = this.yaw + Math.sin(this.pathJitter) * 0.5;
    this.moveForward(this.speed * 0.3, dt, walk);
    if (Math.random() < dt * 0.14) this.targetYaw += Math.PI * 0.7;
  }

  doInvestigate(dt, walk) {
    if (!this.investigatePoint) { this.state = 'wander'; return; }
    const dx = this.investigatePoint.x - this.x;
    const dz = this.investigatePoint.z - this.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) { this.state = 'wander'; this.investigatePoint = null; return; }
    this.targetYaw = Math.atan2(dx, dz);
    this.moveForward(this.chaseSpeed * 0.55, dt, walk);
  }

  doChase(dt, player, dist, toPlayer, walk) {
    if (this.freeze > 0) { this.yaw = angleDamp(this.yaw, toPlayer, 3, dt); return; }
    if (this.stagger > 0) return;

    // boss specials
    if (this.isBoss) { this.bossBehaviours(dt, player, dist, toPlayer, walk); return; }

    if (dist < this.attackRange && this.attackCooldown <= 0) {
      this.state = 'windup';
      this.stateTime = 0;
      // zombies only ever grab; everything else swipes
      if (this.type === 'zombie') {
        this.grabPending = true;
        this.grabSpeed = this.lungeSpeed;
        this.game.audio.zombieLunge(clamp((this.x - player.x) * 0.06, -1, 1));
      }
      if (this.type === 'dog') this.game.audio.dogBark(clamp((this.x - player.x) * 0.06, -1, 1), 1);
      if (this.type === 'licker') {
        this.model.tongue.visible = true;
        this.game.audio.lickerLash(clamp((this.x - player.x) * 0.06, -1, 1));
      }
      return;
    }

    let targetYaw = toPlayer;
    if (this.type === 'zombie') targetYaw += Math.sin(this.stateTime * 1.7 + this.pathJitter) * 0.26;
    this.targetYaw = targetYaw;

    this.moveForward(this.chaseSpeed, dt, walk);

    if (this.type === 'dog') {
      this.lungeCooldown -= dt;
      if (this.lungeCooldown <= 0 && dist < 4.2 && dist > 1.4) {
        this.lungeCooldown = 2.3;
        this.lungeTimer = 0.42;
        this.game.audio.creatureShriek(clamp((this.x - player.x) * 0.06, -1, 1), 0.9);
      }
      if (this.lungeTimer > 0) { this.lungeTimer -= dt; this.moveForward(this.chaseSpeed * 2.1, dt, walk); }
    }
  }

  bossBehaviours(dt, player, dist, toPlayer, walk) {
    this.phase = this.hp < this.maxHp * 0.5 ? 2 : 1;
    const enraged = this.phase === 2;
    this.roarTimer -= dt;
    if (this.roarTimer <= 0) {
      this.roarTimer = 9 + Math.random() * 5;
      this.game.audio.bossRoar(clamp((this.x - player.x) * 0.05, -1, 1), 1);
      this.game.camera.addShake(0.5);
    }

    this.slamCooldown -= dt;
    this.chargeCooldown -= dt;

    // ground slam AoE when close
    if (dist < 3.2 && this.slamCooldown <= 0 && this.charging <= 0) {
      this.slamCooldown = enraged ? 4.5 : 7;
      this.state = 'windup';
      this.stateTime = 0;
      this.slamPending = true;
      return;
    }
    // charge across the room
    if (this.charging > 0) {
      this.charging -= dt;
      this.moveForward(this.chaseSpeed * 2.9, dt, walk);
      if (Math.random() < dt * 20) {
        this.game.fx.smoke.spawn(this.x, 0.3, this.z, { scale: 0.7, life: 0.7, color: 0x6a6258, opacity: 0.4, vy: 0.4 });
      }
      if (dist < 1.9 && this.attackCooldown <= 0) {
        player.damage(this.damage_ * 1.3);
        this.attackCooldown = 1.5;
        this.charging = 0;
      }
      return;
    }
    if (dist > 4 && dist < 14 && this.chargeCooldown <= 0 && Math.random() < dt * 0.6) {
      this.chargeCooldown = enraged ? 7 : 11;
      this.charging = 1.1;
      this.targetYaw = toPlayer;
      this.game.audio.bossRoar(clamp((this.x - player.x) * 0.05, -1, 1), 0.8);
      return;
    }

    if (dist < this.attackRange && this.attackCooldown <= 0) {
      this.state = 'windup'; this.stateTime = 0; return;
    }

    this.targetYaw = toPlayer;
    this.moveForward(this.chaseSpeed * (enraged ? 1.15 : 1), dt, walk);

    // heavy footfall
    this.stepTimer -= dt * 1.9;
    if (this.stepTimer <= 0) {
      this.stepTimer = 1;
      this.game.audio.bossStep(clamp((this.x - player.x) * 0.05, -1, 1));
      this.game.camera.addShake(0.12);
    }
  }

  /**
   * Winding up. It turns on the spot and PLANTS ITS FEET — an enemy must never
   * be able to close distance and land the blow in the same motion, which is
   * what made it feel like they hit you while still walking. The lunge is gone;
   * what makes the last metre dangerous is that they stop and commit, so you
   * get a readable wind-up to dodge or shoot through.
   */
  doWindup(dt, player, dist, toPlayer, walk) {
    this.yaw = angleDamp(this.yaw, toPlayer, 9, dt);
    // no forward motion at all while winding up
    const wind = this.isBoss ? 0.62 : this.type === 'dog' ? 0.30 : this.type === 'licker' ? 0.40 : 0.54;
    if (this.stateTime > wind) {
      this.state = 'attack';
      this.stateTime = 0;
    }
  }

  doAttack(dt, player, dist) {
    // a swing is committed: feet planted until it resolves
    const swing = this.isBoss ? 0.9 : 0.55;
    if (this.stateTime > swing) {
      this.state = this.aware ? 'chase' : 'idle';
      this.attackCooldown = this.type === 'dog' ? 0.5 : this.type === 'licker' ? 0.8 : 1.1;
      return;
    }
    if (this.stateTime < dt * 1.6) {
      if (this.slamPending) {
        // boss ground slam: wide radius
        this.slamPending = false;
        this.game.camera.addShake(1.4);
        this.game.audio.explosion(0);
        this.game.fx.smoke.burst(this.x, 0.3, this.z, 12, { scale: 1.4, life: 1.4, color: 0x6a6258, opacity: 0.5, vy: 1.0, spread: 1.6 });
        if (dist < 4.4) player.damage(this.damage_ * 0.85);
      } else if (dist < this.attackRange + 0.6) {
        if (this.type === 'zombie' && this.grabPending && !this.hasGrabbed
            && !(this.grabCooldown > 0)) {
          // GRAB: hold the player and bite; they must mash free
          this.grabPending = false;
          const got = player.beGrabbed(this);
          if (got) {
            this.hasGrabbed = true;
            this.state = 'grabbing';
          } else {
            /* The grab missed — it lunges, gets nothing, and has to try again.
               It used to claw you for 60% damage here, which meant "only grabs"
               was not actually true: you could be whittled down by failed
               grapples without ever being held. A miss is now a miss. */
            this.attackCooldown = 0.9;
            this.game.audio.struggle(clamp((this.x - player.x) * 0.06, -1, 1));
          }
        } else if (this.type === 'zombie') {
          /* A zombie has exactly one move: the grab.
             It used to have a fallback swipe that dealt damage directly if the
             grab failed or had already been used, which made the encounter feel
             like a boxing match. Now a failed grab simply does nothing but cost
             it the swing — the only way a zombie hurts you is by getting hold of
             you and biting, and the only way out is to mash free. */
          this.grabPending = true;
          if (this.attackCooldown <= 0) this.attackCooldown = 0.7;
        } else {
          player.damage(this.damage_);
          const a = Math.atan2(player.x - this.x, player.z - this.z);
          player.tryMove(Math.sin(a) * 0.3, Math.cos(a) * 0.3, this.game.walk, 1);
          this.game.audio.hitFlesh(0);
          if (this.type === 'licker') this.game.camera.addShake(0.5);
        }
      }
    }
    if (this.stateTime > (this.isBoss ? 0.5 : 0.34)) {
      this.state = dist < this.sightRadius * 2 || this.aware ? 'chase' : 'idle';
      this.attackCooldown = this.isBoss ? 1.4 : this.type === 'dog' ? 0.85 : this.type === 'licker' ? 1.1 : 1.35;
      if (this.type === 'licker') this.model.tongue.visible = false;
    }
  }

  /* ---------------- grab hold ---------------- */
  updateGrabbing(dt, player) {
    // stay glued to the player while they struggle
    if (!player.grabbedBy || player.grabbedBy !== this) {
      this.state = 'chase';
      this.hasGrabbed = false;
      this.grabPending = false;
      this.attackCooldown = 1.0;
      return;
    }
    const a = Math.atan2(player.x - this.x, player.z - this.z);
    this.yaw = wrapAngle(a);
    this.targetYaw = this.yaw;
    const d = Math.hypot(player.x - this.x, player.z - this.z);
    if (d > 0.78) {
      const step = (d - 0.75) * 0.5;
      this.x += Math.sin(a) * step * dt * 6;
      this.z += Math.cos(a) * step * dt * 6;
    }
    this.model.root.position.set(this.x, 0, this.z);
    this.model.root.rotation.y = this.yaw;

    /* ---- THE BITE ------------------------------------------------------
       Holding you was previously just a proximity pose: the zombie stood there
       gripping while the HUD told you to mash. Nothing showed it was actually
       eating you. Now the hold is a loop of three visible stages:

         lean   (0.55 s) — it pulls you in, jaw opening
         bite   (0.18 s) — head SNAPS down onto your throat
         tear   (0.75 s) — it wrenches its head back, and blood comes with it

       The bite frame is the one that matters: a hard head snap, both arms
       clamping, a blood spray aimed off the victim, a puddle under them, and a
       bite sound every single time. */
    const m = this.model;
    this.bitePhase = (this.bitePhase ?? 0.9) - dt;
    const stage = this.bitePhase;
    if (stage > 0.55) {
      // lean in, jaw opening
      const e = clamp((0.9 - stage) / 0.35, 0, 1);
      m.rig.rotation.x = damp(m.rig.rotation.x, 0.34 + e * 0.12, 10, dt);
      m.head.rotation.x = damp(m.head.rotation.x, 0.10 - e * 0.22, 14, dt);
      m.armL.rotation.x = damp(m.armL.rotation.x, -1.30, 12, dt);
      m.armR.rotation.x = damp(m.armR.rotation.x, -1.22, 12, dt);
    } else if (stage > 0.37) {
      // THE SNAP — head drives down and forward
      const e = clamp((0.55 - stage) / 0.18, 0, 1);
      const snap = Math.sin(e * Math.PI * 0.85);
      m.rig.rotation.x = damp(m.rig.rotation.x, 0.46 + snap * 0.22, 34, dt);
      m.head.rotation.x = damp(m.head.rotation.x, -0.30 + snap * 0.95, 40, dt);
      m.armL.rotation.x = damp(m.armL.rotation.x, -1.52, 30, dt);
      m.armR.rotation.x = damp(m.armR.rotation.x, -1.48, 30, dt);
      // the actual bite: fires once, on entry to this stage
      if (!this._bitThisCycle) {
        this._bitThisCycle = true;
        const pan = clamp((this.x - player.x) * 0.06, -1, 1);
        this.game.audio.bite(pan);
        this.game.audio.feeding(pan, 0.9);
        // blood comes out — aimed away from the zombie, off the victim's throat
        const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
        this.game.blood?.spray(player.x + ax * 0.25, 1.28, player.z + az * 0.25, {
          impact: true, count: 16, power: 1.2, dirX: ax * 0.6, dirZ: az * 0.6,
        });
        this.game.blood?.addPuddle(player.x, player.z, 0.42, { grow: 1.15, opacity: 0.75 });
        this.game.camera.addShake(0.16);
        this.game.ui.subtitle('Teeth.', 900);
      }
    } else {
      // tear — wrenches back, dragging
      const e = clamp((0.37 - stage) / 0.37, 0, 1);
      const tear = Math.sin(e * Math.PI);
      m.rig.rotation.x = damp(m.rig.rotation.x, 0.40 - tear * 0.16, 16, dt);
      m.head.rotation.x = damp(m.head.rotation.x, 0.62 - tear * 0.5, 18, dt);
      m.head.rotation.z = damp(m.head.rotation.z, tear * (Math.random() - 0.5) * 0.5, 20, dt);
      m.armL.rotation.x = damp(m.armL.rotation.x, -1.34 + tear * 0.2, 16, dt);
      m.armR.rotation.x = damp(m.armR.rotation.x, -1.28 + tear * 0.22, 16, dt);
      // drips coming off the wound while it works
      if (tear > 0.6 && Math.random() < dt * 7) {
        this.game.blood?.spray(player.x, 1.10, player.z,
          { count: 2, power: 0.35, dirX: 0, dirZ: 0 });
      }
    }
    if (this.bitePhase <= 0) {
      this.bitePhase = 1.35 + Math.random() * 0.55;   // next bite
      this._bitThisCycle = false;
    }
  }

  /* ---------------- feeding on a civilian ---------------- */
  doFeed(dt, player, dist, walk) {
    const c = this.feedingOn;
    if (!c) { this.state = 'wander'; return; }
    this.feedingTimer -= dt;
    if (this.feedingTimer <= 0) {
      this.feedingTimer = 1.6 + Math.random() * 1.8;
      this.game.audio.feeding(clamp((this.x - player.x) * 0.06, -1, 1), clamp(1 - dist / 14, 0.2, 1));
      // twitch over the body
      if (this.model) {
        this.model.rig.rotation.x = 0.55 + Math.random() * 0.2;
        this.model.armL.rotation.x = -1.5 + Math.random() * 0.3;
        this.model.armR.rotation.x = -1.5 + Math.random() * 0.3;
      }
    }
    if (this.model) {
      const bob = Math.sin(this.stateTime * 7) * 0.035;
      this.model.rig.position.y = -0.18 + bob;
    }
    // stands up when it notices you (noise or sight)
    if ((this.aware && dist < this.sightRadius) || this.game.noiseLevelAt(this.x, this.z) > 0.45) {
      this.stopFeeding();
      this.state = 'chase';
      this.attackCooldown = 0.5;
      this.game.audio.zombieGroan(clamp((this.x - player.x) * 0.06, -1, 1), 1, 2);
    }
  }

  /**
   * Kneel over the PLAYER's body and eat it where it lies.
   *
   * The civilian-corpse feeder spawns its own prop and hauls the zombie down
   * over it. The player already has a body — a prone, ground-clamped rig lying
   * on the floor — so this mode must NOT spawn anything, must NOT stand the
   * zombie up, and must aim the head and arms at where the body actually is.
   * The zombie drops to its knees beside the corpse and works on it.
   */
  feedOnPlayer(player) {
    if (this.type !== 'zombie' || this.isBoss) return false;
    if (!player || player.hasTurned) return false;
    this.feedingOn = null;              // no prop: the body IS the prop
    this.feedingPlayer = true;
    this.state = 'feed';
    this.stateTime = 0;
    this.feedingTimer = 0.5 + Math.random() * 0.4;
    /* A zombie does not eat forever. Once the body has been stripped it loses
       interest and goes back to walking the building — which is what gives a
       death its shape: the feeding, then the slow drift away. */
    this.playerFeedLeft = 14 + Math.random() * 10;
    this.corpseDone = false;          // this one is fair game again
    this.grabPending = false;
    this.hasGrabbed = false;
    const dx = player.x - this.x, dz = player.z - this.z;
    const d = Math.hypot(dx, dz) || 1;
    this.yaw = Math.atan2(dx, dz);
    this.targetYaw = this.yaw;
    // kneel right beside the body, not on top of it
    const stand = Math.max(0, Math.min(d - 0.62, 1.1));
    this.x = player.x - (dx / d) * Math.max(0.62, stand);
    this.z = player.z - (dz / d) * Math.max(0.62, stand);
    // down on its knees
    this.model.rig.rotation.x = 0.7;
    this.model.rig.position.y = -0.30;
    this.model.head.rotation.x = 0.62;
    this.model.armL.rotation.x = -1.62;
    this.model.armR.rotation.x = -1.58;
    this.game.audio.riseMoan?.(clamp((this.x - player.x) * 0.06, -1, 1), 0.6);
    return true;
  }

  /** eat the player's prone body, staying down on the floor the whole time */
  doFeedPlayer(dt, player) {
    const dx = player.x - this.x, dz = player.z - this.z;
    const d = Math.hypot(dx, dz);
    this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 4, dt);

    // stay kneeling over the body and follow it if it is dragged
    if (d > 1.35) {
      const ux = dx / (d || 1), uz = dz / (d || 1);
      this.x += ux * dt * 0.7;
      this.z += uz * dt * 0.7;
    }

    // --- the eating pose: hunched over, head down, jaw working ---
    this.feedingTimer -= dt;
    const bob = Math.sin(this.stateTime * 6.5) * 0.028;
    this.model.rig.rotation.x = 0.72 + Math.sin(this.stateTime * 3.1) * 0.09;
    this.model.rig.position.y = -0.30 + bob;
    this.model.head.rotation.x = 0.66 + Math.sin(this.stateTime * 9) * 0.07;
    // arms reach down into the body and tear
    this.model.armL.rotation.x = -1.58 + Math.sin(this.stateTime * 7.3) * 0.16;
    this.model.armR.rotation.x = -1.54 + Math.sin(this.stateTime * 6.7 + 1.4) * 0.16;
    this.model.armL.rotation.z = 0.18;
    this.model.armR.rotation.z = -0.18;

    if (this.feedingTimer <= 0) {
      this.feedingTimer = 1.35 + Math.random() * 1.5;
      const pan = clamp((this.x - player.x) * 0.06, -1, 1);
      this.game.audio.feeding(pan, 1);
      this.game.audio.bite(pan);
      // blood on the floor where it is working
      this.game.blood?.bleed(player.x, player.z, 0.9 + Math.random() * 0.7, 2.6);
      this.game.blood?.spray(this.x, 0.35, this.z, { count: 5, power: 0.5 });
      this.game.camera.addShake(0.10);
      this.game.emitNoise(this.x, this.z, 0.5, 6);
    }

    /* ---- and then it is done ----
       Two ways this ends. Either a live threat appears (the player is up and
       not one of the horde), or the body is finished and there is nothing left
       worth staying for. Without the second case a kill left the horde pinned
       to the corpse forever, which is both wrong and static: the building is
       supposed to keep moving behind you. They get up and go. */
    const liveThreat = player.alive && !player.hasTurned && player.state !== 'dead';
    this.playerFeedLeft -= dt;
    if (liveThreat || this.playerFeedLeft <= 0) {
      this.stopFeeding();
      this.leaveCorpseSite();
      this.state = 'wander';
      this.stateTime = 0;
      this.attackCooldown = 0.5;
      this.aware = false;
      this.alertness = 0;
      this.corpseDone = true;        // it is finished with this body
      // and it wanders with a destination rather than milling on the spot
      this.wanderTarget = null;
      this.pathJitter = Math.random() * 6.28;
    }
  }

  /**
   * Step away from the body so it does not immediately re-enter feed range and
   * re-trigger `_convergeOnBody`. Without this the zombie would get up, be
   * inside 1.15 m, and be pulled straight back down onto the corpse.
   */
  leaveCorpseSite() {
    const p = this.game.player;
    if (!p) return;
    const dx = this.x - p.x, dz = this.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const push = Math.max(0, 1.9 - d);
    this.x += (dx / d) * push;
    this.z += (dz / d) * push;
    if (this.model) this.model.root.position.set(this.x, 0, this.z);
    // a fresh direction to shamble in
    this.targetYaw = Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.2;
    this.yaw = this.targetYaw;
  }

  stopFeeding() {
    this.feedingPlayer = false;
    this.feedingOn = null;
    /* Only the humanoid dead kneel to feed. kill() calls this for every enemy
       type, and a dog's model has no rig/head/arms: resetting the pose threw,
       which aborted kill() half-way and left the dog neither alive nor dead. */
    const m = this.model;
    if (m?.rig && m.head && m.armL && m.armR) {
      this.model.rig.rotation.x = 0.22;
      this.model.rig.rotation.z = 0;
      this.model.rig.position.y = 0;
      this.model.head.rotation.x = 0.3;
      this.model.armL.rotation.x = -1.15;
      this.model.armR.rotation.x = -1.05;
    }
  }

  /* ---------------- corpse lifecycle ---------------- */
  /**
   * A killing blow can drop a zombie instead of destroying it. Downed bodies
   * lie still for a few seconds, then haul themselves back up — the RE2
   * "it's not dead" moment.
   */
  /* ---- falling flat on the floor ----
     Rotating +90° about X pitches the body FORWARD, which drives the whole
     geometry underground. -90° lays it on its back with the crown of the head
     pointing back and the feet forward; a small positive Y lift puts the lowest
     vertex just above the floor plane. Measured empirically: rotX -PI/2 with
     y = +0.2 spans 0.013 .. 0.945, i.e. flush with the ground. */
  get PRONE_ROT() { return -Math.PI / 2; }
  get PRONE_Y() { return 0.2; }

  enterDowned(seconds = 4, opts = {}) {
    this.downed = true;
    // A body cannot begin a new feeding scene when it gets back up.
    this.makeFeast = false;
    this._fallSoundPlayed = !!opts.restoring;
    // A knocked-down LIVING zombie keeps its wounds. Only a body that was dead
    // and is now getting back up comes back at partial health.
    this.knockedDown = !!opts.alive;
    this.model.rig.rotation.z = 0;   // drop the limp roll, or the body tilts into the floor
    this.riseTimer = seconds;
    this.deadTime = 0;
    this.state = 'corpse';
    this.deadTime = 0;
    this.model.rig.rotation.set(0, 0, 0);
    this.model.rig.position.set(0, 0, 0);
  }

  updateDowned(dt) {
    this.riseTimer -= dt;
    const t = clamp(this.deadTime / 0.6, 0, 1);
    const e = t * t * (3 - 2 * t);
    // lie down: settle onto the back, never through the boards
    this.model.rig.rotation.x = e * this.PRONE_ROT;
    this.model.rig.position.y = e * this.PRONE_Y;
    // flatten the limbs: a mid-stride leg shoved sideways pokes through the floor
    this.model.armL.rotation.x += (-0.2 - this.model.armL.rotation.x) * 0.25;
    this.model.armR.rotation.x += (-0.2 - this.model.armR.rotation.x) * 0.25;
    this.model.armL.rotation.z += (0.5 - this.model.armL.rotation.z) * 0.25;
    this.model.armR.rotation.z += (-0.5 - this.model.armR.rotation.z) * 0.25;
    this.model.legL.rotation.x += (-0.06 - this.model.legL.rotation.x) * 0.25;
    this.model.legR.rotation.x += (-0.06 - this.model.legR.rotation.x) * 0.25;
    this.model.legL.userData.shin.rotation.x += (0.18 - this.model.legL.userData.shin.rotation.x) * 0.25;
    this.model.legR.userData.shin.rotation.x += (0.18 - this.model.legR.userData.shin.rotation.x) * 0.25;
    this.deadTime += dt;
    if (!this._fallSoundPlayed && this.deadTime >= 0.45) {
      this._fallSoundPlayed = true;
      const pan = clamp((this.x - (this.game.player?.x ?? this.x)) * 0.06, -1, 1);
      this.game.audio.creatureFall?.(pan);
    }
    // a twitch before it rises, so a careful player can notice
    if (this.riseTimer < 1.2 && this.riseTimer > 0) {
      const tw = Math.sin((1.2 - this.riseTimer) * 26) * 0.06;
      this.model.armL.rotation.x = -0.3 + tw;
      this.model.armR.rotation.x = -0.3 - tw;
    }
    if (this.riseTimer <= 0) {
      this.state = 'reviving';
      this.stateTime = 0;
      if (!this.knockedDown) {
        this.hasRisen = true;
        this.hp = this.maxHp * 0.55;   // a dead body that got up is weakened
      }
      this.aware = true;
      this.game.audio.riseMoan(clamp((this.x - this.game.player.x) * 0.06, -1, 1), 1);
      this.game.audio.zombieGroan(clamp((this.x - this.game.player.x) * 0.06, -1, 1), 1, 1);
    }
  }

  updateRising(dt, walk) {
    const t = clamp(this.stateTime / this.riseDuration, 0, 1);
    const e = t * t * (3 - 2 * t);
    // starts flat on its back and rolls up onto its feet
    this.model.rig.rotation.x = (1 - e) * this.PRONE_ROT;
    this.model.rig.rotation.z = 0;
    this.model.rig.position.y = (1 - e) * this.PRONE_Y;
    // arms push up off the floor
    this.model.armL.rotation.x = -1.9 * (1 - e) - 0.2;
    this.model.armR.rotation.x = -1.9 * (1 - e) - 0.1;
    if (t >= 1) {
      this.alive = true;            // back on its feet and targetable again
      this.downed = false;
      this.knockedDown = false;
      this.state = 'chase';
      this.model.rig.rotation.x = 0.22;
      this.model.rig.rotation.z = 0;
      this.model.rig.position.y = 0;
      this.model.armL.rotation.x = -1.15;
      this.model.armR.rotation.x = -1.05;
      this.attackCooldown = 0.6;
    }
  }

  /**
   * Footsteps. Zombies were completely silent on their feet, which made them
   * read as gliding. Each step is driven by distance travelled, not a timer, so
   * a dragged limp naturally produces an uneven rhythm: the bad leg lands close
   * behind the good one and scrapes.
   */
  _stepSounds(dt, speed) {
    if (!this.alive || this.downed) return;
    if (this.type !== 'zombie' && !this.isBoss) { this.stepDist = 0; return; }
    const player = this.game.player;
    const dx = this.x - player.x, dz = this.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 22) { this.stepDist = 0; return; }

    const pan = clamp(dx * 0.06, -1, 1);
    const att = clamp(1 - dist / 20, 0.12, 1);

    if (this.type === 'zombie' && !this.isBoss) {
      this.stepPhase = (this.stepPhase || 0) + speed * dt;
      this.stepLeg = this.stepLeg || 0;
      const stride = 0.62;              // metres per step
      if (this.stepPhase > stride) {
        this.stepPhase -= stride;
        this.stepLeg = 1 - this.stepLeg;
        /* Same footstep the player makes — same weight, same three echo taps
           bouncing off the walls — just heavier and dragged. Reusing
           audio.footstep() is what makes a zombie audible as a body moving
           through the same room you are standing in, instead of a separate,
           thinner sound effect that reads as a prop. */
        const surface = this.game.walk?.surfaceAt?.(this.x, this.z) || 'wet';
        const limpingSide = this.limpSide > 0 ? 1 : 0;
        const dragging = this.stepLeg === limpingSide;
        // the bad leg cannot plant: quieter, and it scrapes instead of landing
        const vol = dragging ? 0.13 : 0.20;
        this.game.audio.footstep(surface, vol * att, pan, true);
        if (dragging) this.game.audio.zombieDrag(pan, att);
        // scuffed dust off the dragging foot
        if (dragging && att > 0.4 && Math.random() < 0.35) {
          this.game.fx.smoke.spawn(this.x, 0.12, this.z,
            { scale: 0.28, life: 0.55, color: 0x6b6355, opacity: 0.14, vy: 0.22, spread: 0.3 });
        }
      }
    }
  }

  /**
   * Bodies are solid. A shambling horde used to walk straight through each
   * other and stack into one flickering figure. Push apart on overlap, weighted
   * by radius, and skip anything already on the floor (you may walk over a
   * corpse — it is the only way through a corridor sometimes).
   */
  separateFromOthers(dt) {
    if (this.downed || !this.alive) return;
    const mine = this.hitRadius ?? 0.4;
    for (const o of this.game.enemies) {
      if (o === this || !o.alive || o.downed) continue;
      if (o.isBoss || this.isBoss) continue;          // bosses shove, they are not shoved
      const theirs = o.hitRadius ?? 0.4;
      const dx = this.x - o.x, dz = this.z - o.z;
      const want = mine + theirs;
      let d = Math.hypot(dx, dz);
      if (d >= want) continue;
      if (d < 1e-4) { d = 1e-4; }
      // push each a fair share so neither is favoured, capped per frame so it
      // resolves smoothly instead of snapping
      const overlap = (want - d) * 0.5;
      const push = Math.min(overlap, 1.6 * dt + 0.012);
      const nx = dx / d, nz = dz / d;
      this.x += nx * push; this.z += nz * push;
      o.x -= nx * push; o.z -= nz * push;
    }
    // never let separation shove a body through a wall
    if (!this.game.walk.isWalkable(this.x, this.z, mine * 0.5)) {
      const w = this.game.walk.resolveBlockers(this.x, this.z, mine);
      this.x = w.x; this.z = w.z;
    }
  }

  moveForward(speed, dt, walk) {
    const turn = this.type === 'dog' ? 6.5 : this.type === 'licker' ? 5.5 : this.isBoss ? 3.0 : 2.6;
    this.yaw = angleDamp(this.yaw, this.targetYaw, turn, dt);
    if (this.stagger > 0) return;
    /* A humanoid zombie is gated by the same gait clock the player uses. It is
       not enough to animate the dead leg — the body has to actually falter, or
       the whole thing reads as sliding. It lurches on the good leg's push, then
       stalls while it transfers weight it cannot support. */
    let dist = speed * dt;
    if ((this.type === 'zombie' || this.isBoss) && !this.downed) {
      if (!this.gait) this.gait = createLimpGait(this.isBoss ? 1.15 : 0.74);
      this.gait.badSide = this.limpSide ?? this.gait.badSide;
      dist = gaitAdvance(this.gait, Math.abs(dist), dt) * Math.sign(speed || 1);
      this.walkPhase = this.gait.phase * Math.PI * 2;
    }
    const dx = Math.sin(this.yaw) * dist;
    const dz = Math.cos(this.yaw) * dist;
    const r = walk.move(this.x, this.z, dx, dz, this.hitRadius * 0.9);
    const travelled = Math.hypot(r.x - this.x, r.z - this.z);
    this.x = r.x; this.z = r.z;
    this.separateFromOthers(dt);
    this._stepSounds(dt, travelled / Math.max(dt, 1e-4));
    this._bleedTrail(dt, travelled);
    if (r.hit) this.targetYaw = this.yaw + (Math.random() - 0.5) * 1.6;
  }

  /**
   * THE TRAIL.
   *
   * A zombie with a torn throat walks with it open. There is no valve, no
   * clotting, and nothing in there pumping — blood simply runs down and falls
   * off it, and it leaves a line on the floor behind it wherever it goes. This
   * is one of the most legible things a shambling body does, and its absence is
   * why a walking zombie read as "a model moving" rather than "a wound moving".
   *
   * Beads are dropped per metre travelled, not per frame, so the trail stays
   * evenly spaced whether the body is lurching at 1.9 m/s or stalling at 0.1.
   * The gap grows with each step: the wound runs out, then the next lurch
   * squeezes a little more out.
   */
  _bleedTrail(dt, travelled) {
    /* `leaveCorpse` is only set inside kill(), so gating on it meant a LIVING
       zombie never bled — the trail only appeared on enemies that had already
       died, which is the one case where it does not matter. Gate on the type
       instead. */
    if (this.downed || this.feedingPlayer || !this.alive) return;
    if (this.type !== 'zombie' && !this.isBoss) return;
    const b = this.game.blood;
    if (!b || !(travelled > 0)) return;

    this.trailAccum = (this.trailAccum ?? 0) + travelled;
    // spacing drifts between 0.35 m and 0.75 m so the line is not mechanical
    if (this.trailGap == null) this.trailGap = 0.35 + Math.random() * 0.4;
    if (this.trailAccum < this.trailGap) return;
    this.trailAccum = 0;
    this.trailGap = 0.32 + Math.random() * 0.55;

    // the bead lands where the body is, nudged out from the centre line so it
    // does not read as a bead chain laid along a ruler
    const side = (Math.random() - 0.5) * 0.28;
    const px = this.x + Math.cos(this.yaw) * side;
    const pz = this.z - Math.sin(this.yaw) * side;
    b.dropTrail(px, pz, 0.17 + Math.random() * 0.14, {
      opacity: 0.62 + Math.random() * 0.28,
      yaw: this.yaw,
    });
    // and regularly a proper spatter, as each lurch shakes more loose
    if (Math.random() < 0.34) {
      b.addPuddle(px, pz, 0.16 + Math.random() * 0.13, { grow: 0.5, opacity: 0.62 });
    }
  }

  /* ---------------- damage / death ---------------- */
  damage(amount, opts = {}) {
    if (!this.alive) return;
    this.hp -= amount;
    if (this.type !== 'zombie') this.hitFlash = 1;
    if (this.type === 'zombie' && !opts.silent && amount > 0) {
      const point = opts.point;
      const player = this.game.player;
      const dx = this.x - (player?.x ?? this.x);
      const dz = this.z - (player?.z ?? this.z);
      const length = Math.hypot(dx, dz) || 1;
      this.game.blood?.spray(point?.x ?? this.x, point?.y ?? this.hitY, point?.z ?? this.z, {
        impact: true,
        count: Math.min(24, Math.max(16, Math.ceil(amount / 2))),
        power: Math.min(1.7, 1.1 + amount / 100),
        dirX: dx / length * 1.2, dirZ: dz / length * 1.2,
      });
    }
    if (!opts.silent) this.aware = true;
    if (!opts.silent && this.blind) this.alertness = 1;   // being shot tells it exactly where you are

    if (opts.type === 'fire') this.burn = Math.max(this.burn, 2.4);
    if (opts.type === 'acid') this.acid = Math.max(this.acid, 3.2);
    if (opts.type === 'freeze') { this.freeze = Math.max(this.freeze, 2.0); this.game.audio.freeze(); }
    if (opts.type === 'spark') { this.freeze = Math.max(this.freeze, 0.8); }

    const heavy = amount > this.maxHp * 0.25 || opts.knockback;
    if (heavy && !this.isBoss) {
      this.stagger = 0.42;
      this.state = 'stagger';
      const a = opts.dir ?? this.yaw + Math.PI;
      const kb = (opts.knockback ? 0.5 : 0.2) * Math.min(2, amount / 20);
      const r = this.game.walk.move(this.x, this.z, Math.sin(a) * kb, Math.cos(a) * kb, this.hitRadius);
      this.x = r.x; this.z = r.z;
    } else if (heavy && this.isBoss) {
      this.stagger = 0.12;
    }

    if (!opts.silent && this.type !== 'zombie') {
      this.game.fx.smoke.spawn(this.x, this.hitY, this.z, { scale: 0.45, life: 0.7, color: 0x6a0d0b, opacity: 0.6, vy: 0.4, spread: 0.3 });
    }
    if (this.hp <= 0) this.kill(opts);
  }

  kill(opts = {}) {
    this.alive = false;
    this.downed = false;
    this.knockedDown = false;
    this.deadTime = 0;
    this.state = 'dead';
    if (this.game.player?.grabbedBy === this) this.game.player.releaseGrab(false);
    this._fallSoundPlayed = false;
    this.stoppedFeeding = !!this.feedingOn;
    this.stopFeeding();
    this.tongue && (this.model.tongue.visible = false);
    this.game.onEnemyKilled(this, opts);
    this.hp = 0;

    // A zombie killed by ordinary gunfire usually just goes down — and stays
    // on the floor as a body. Some of them get back up.
    const gibbed = opts.type === 'fire' || opts.type === 'acid' || opts.headshot;
    this.leaveCorpse = this.type === 'zombie' && !gibbed && !this.isBoss;
    this.willRise = this.leaveCorpse && !this.hasRisen && opts.source !== 'debug';
    // Some of the dead are only resting. They lie there, twitch, and stand up.
    if (this.willRise) {
      this.riseAt = Math.random() < 0.32 ? 4.5 + Math.random() * 7 : null;
    } else {
      this.riseAt = null;
    }

    /* ---- blood ----
       A killing hit throws an arc, and then the body keeps going: a corpse is an
       open wound with nothing left to stop it, so it drains into a pool that
       spreads out until it reaches the radius the body can supply and stays
       there forever. The floor around a dead zombie is the clearest evidence in
       the room that something happened here.

       Three layers, because one flat disc never reads as liquid:
         - a wide, slow dark halo that soaks outward underneath
         - the main pool, spreading under the body itself
         - a scatter of run-off beads, which is what makes the edge look wet    */
    if (this.game.blood && this.type !== 'dog') {
      const big = gibbed || this.isBoss;
      const b = this.game.blood;
      b.spray(this.x, 0.95, this.z, {
        count: big ? 26 : 15,
        power: big ? 1.6 : 1.05,
      });
      // the wide stain, laid first so the brighter pool sits on top of it
      b.addPuddle(this.x, this.z, big ? 2.15 : 1.45, { grow: big ? 7.0 : 5.2, opacity: 0.55 });
      // the body's own pool
      b.bleed(this.x, this.z, big ? 1.6 : 1.15, big ? 5.0 : 3.8);
      // run-off spatter around the rim
      const n = big ? 9 : 5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.7;
        const r = (big ? 0.9 : 0.6) + Math.random() * (big ? 0.7 : 0.45);
        b.addPuddle(this.x + Math.cos(a) * r, this.z + Math.sin(a) * r,
          0.14 + Math.random() * 0.16, { grow: 1.2, opacity: 0.7 });
      }
    }

    if (this.game.player) {
      const pan = clamp((this.x - this.game.player.x) * 0.06, -1, 1);
      if (this.type === 'zombie') this.game.audio.zombieDeath(pan);
      else if (this.type === 'dog') this.game.audio.dogYelp(pan);
    }
  }

  updateDead(dt) {
    this.deadTime += dt;
    if (!this._fallSoundPlayed && this.deadTime >= 0.65) {
      this._fallSoundPlayed = true;
      const pan = clamp((this.x - (this.game.player?.x ?? this.x)) * 0.06, -1, 1);
      this.game.audio.creatureFall?.(pan);
    }
    // the shamble's sideways list must not follow the body down
    this.model.rig.rotation.z *= 0.90;
    if (Math.abs(this.model.rig.rotation.z) < 0.004) this.model.rig.rotation.z = 0;
    // a fresh corpse keeps seeping for the first couple of seconds
    if (this.leaveCorpse && !this._bledOut && this.deadTime > 0.9) {
      this._bledOut = true;
      // the second seep: the pool keeps creeping outward as the body settles
      this.game.blood?.addPuddle(this.x, this.z, 1.75, { grow: 6.5, opacity: 0.5 });
      this.game.blood?.bleed(this.x, this.z, 1.3, 4.2);
    }
    const t = clamp(this.deadTime / 0.85, 0, 1);
    const e = t * t * (3 - 2 * t);
    if (this.type === 'zombie' && !this.isBoss) {
      // lies on its back, resting ON the floor
      this.model.rig.rotation.x = e * this.PRONE_ROT;
      this.model.rig.position.y = e * this.PRONE_Y;
      // arms flop out to the sides. Left at their standing angle they splay
      // downward once the body is horizontal and poke through the boards.
      this.model.armL.rotation.x = -0.28 - e * 0.35;
      this.model.armR.rotation.x = -0.22 - e * 0.35;
      this.model.armL.rotation.z = e * 0.55;
      this.model.armR.rotation.z = -e * 0.55;
      this.model.head.rotation.x = e * 0.45;
      /* The legs are mid-stride at the moment it drops, and the limp leaves the
         dragging shin permanently bent. Kept at those angles the feet swing
         DOWN through the boards once the body is horizontal, so the whole
         lower half has to be straightened for the prone pose. */
      this.model.legL.rotation.x = -0.06 * (1 - e);
      this.model.legR.rotation.x = -0.06 * (1 - e);
      this.model.legL.userData.shin.rotation.x = 0.18 * (1 - e);
      this.model.legR.userData.shin.rotation.x = 0.18 * (1 - e);
    } else {
      // dogs, lickers and bosses crumple rather than fall flat
      this.model.rig.rotation.x = e * (Math.PI / 2) * 0.55;
      const drop = this.type === 'dog' ? 0.18 : this.type === 'licker' ? 0.3 : 0.5;
      this.model.rig.position.y = e * drop;
    }

    /* ---- the corpse twitches, then gets up ----
       Not every body is a body. A zombie that dropped but has a `riseAt` time
       lies still for a while, then its fingers and head start working, and it
       rolls back onto its feet. The warning is deliberate — you get a couple of
       seconds of twitching to put a bullet in it or leave. */
    if (this.type === 'zombie' && this.riseAt != null) {
      if (!this.twitching && this.deadTime >= this.riseAt) {
        this.twitching = true;
        const pan = clamp((this.x - this.game.player.x) * 0.06, -1, 1);
        this.game.audio.riseMoan(pan, 0.7);
        if (this.game.player) {
          const d = Math.hypot(this.x - this.game.player.x, this.z - this.game.player.z);
          if (d < 7) this.game.ui.subtitle('The body on the floor moves.', 1800);
        }
      }

      if (this.twitching) {
        this.twitchT = (this.twitchT || 0) + dt;
        const k = Math.min(1, this.twitchT / 2.0);
        // irregular, twitchy — not a smooth sine
        const jitter = Math.sin(this.twitchT * 27) * Math.cos(this.twitchT * 11.3);
        this.model.armL.rotation.x = -0.63 + jitter * 0.38 * k;
        this.model.armR.rotation.x = -0.57 - jitter * 0.30 * k;
        this.model.head.rotation.x = 0.45 - k * 0.5 + jitter * 0.1;
        this.model.rig.rotation.x = this.PRONE_ROT + k * 0.28;

        if (this.twitchT > 2.4) {
          // up it gets, at partial health
          this.riseAt = null;
          this.twitching = false;
          this.alive = true;
          this.hasRisen = true;
          this.hp = Math.max(8, Math.round(this.maxHp * 0.4));
          this.state = 'reviving';
          this.stateTime = 0;
          this.aware = true;
          this.downed = true;              // keeps the prone pose until it is up
          const pan = clamp((this.x - this.game.player.x) * 0.06, -1, 1);
          this.game.audio.riseMoan(pan, 1);
          this.game.audio.zombieGroan(pan, 1, 2);
          this.game.emitNoise(this.x, this.z, 0.5, 7);
        }
        return;
      }
    }

    // bodies persist: they never fade. The room keeps its dead.
    if (this.type === 'zombie') return;

    if (this.deadTime > 2.6) {
      const fade = clamp((this.deadTime - 2.6) / 2.0, 0, 1);
      this.model.root.traverse((o) => {
        if (o.isMesh && o.material) { o.material.transparent = true; o.material.opacity = 1 - fade; }
      });
      if (fade >= 1 && !this.removed) {
        this.removed = true;
        this.game.removeEnemy(this);
      }
    }
  }

  /* ---------------- animation ---------------- */
  animate(dt, dist) {
    const m = this.model;
    /* When it is feeding on the player's body the pose is owned by
       doFeedPlayer(); running the walk cycle over the top of it stood the
       zombie back up, which is exactly the bug this mode exists to fix. */
    if (this.feedingPlayer) return;
    const chasing = this.state === 'chase';
    const speedFactor = chasing ? (this.type === 'dog' ? 3.6 : this.type === 'licker' ? 4.2 : this.isBoss ? 1.6 : 2.2) : 0.8;
    this.walkPhase += dt * speedFactor;

    if (this.type === 'dog') {
      const sw = Math.sin(this.walkPhase * 2.4);
      m.legs[0].rotation.x = sw * 0.85; m.legs[1].rotation.x = -sw * 0.85;
      m.legs[2].rotation.x = -sw * 0.85; m.legs[3].rotation.x = sw * 0.85;
      m.head.rotation.x = Math.sin(this.walkPhase * 1.2) * 0.08 + (this.state === 'windup' ? -0.3 : 0);
      m.rig.position.y = Math.abs(Math.sin(this.walkPhase * 4.8)) * 0.05;
      m.rig.rotation.x = this.lungeTimer > 0 ? -0.32 : damp(m.rig.rotation.x, 0.06, 8, dt);

    } else if (this.type === 'licker') {
      // low, twitchy, unnaturally fast limbs
      const sw = Math.sin(this.walkPhase) * (chasing ? 1.0 : 0.4);
      m.arms[0].rotation.x = -0.5 + sw * 0.9;
      m.arms[1].rotation.x = -0.5 - sw * 0.9;
      m.legs[0].rotation.x = -sw * 0.9;
      m.legs[1].rotation.x = sw * 0.9;
      m.legs[0].userData.shin.rotation.x = Math.max(0, sw) * 0.8;
      m.legs[1].userData.shin.rotation.x = Math.max(0, -sw) * 0.8;
      m.rig.position.y = Math.abs(Math.sin(this.walkPhase * 2)) * 0.07;
      m.rig.rotation.x = -0.12 + (chasing ? 0.1 : 0);
      // brain twitch: head jerks toward noise
      const twitch = Math.sin(this.stateTime * 11 + this.pathJitter) * (this.aware ? 0.28 : 0.08);
      m.head.rotation.y = twitch;
      m.head.rotation.z = Math.sin(this.stateTime * 7) * 0.06;

    } else {
      // humanoid (zombie / boss)
      const isBoss = this.isBoss;

      /* ---- the shamble: a LIMP, not a walk -------------------------------
         The pose comes from core/limpGait.js — the same clock that decided how
         far this body was allowed to travel in moveForward(). That shared clock
         is what stops the feet sliding: the planted foot is under the body at
         the moment it bears weight, because the same `s` produced both. */
      if (!isBoss) {
        if (!this.gait) this.gait = createLimpGait(0.74);
        this.gait.badSide = this.limpSide ?? this.gait.badSide;
        const pose = limpPose(this.gait, { effort: chasing ? 1.0 : 0.62 });
        const bad = pose.badSide;
        const goodLeg = bad < 0 ? m.legR : m.legL;
        const badLeg = bad < 0 ? m.legL : m.legR;

        goodLeg.rotation.x = damp(goodLeg.rotation.x, pose.goodSwing, 22, dt);
        badLeg.rotation.x = damp(badLeg.rotation.x, pose.badSwing, 26, dt);
        // a dead knee cannot straighten: clamp, never ease back to zero
        badLeg.userData.shin.rotation.x =
          Math.max(pose.badKnee, damp(badLeg.userData.shin.rotation.x, pose.badKnee, 26, dt));
        goodLeg.userData.shin.rotation.x =
          damp(goodLeg.userData.shin.rotation.x, pose.goodKnee, 22, dt);
        badLeg.rotation.z = damp(badLeg.rotation.z, bad * -0.12, 12, dt);

        /* Drop the body 1:1 with the cycle, then PLANT IT. Without the ground
           solve the pose floats or sinks depending on gait phase and which leg
           is dead — which is exactly why some zombies hovered and others did
           not. The solve measures where the feet actually ended up and drops
           the rig so the lower one touches the floor. */
        m.rig.position.y = damp(m.rig.position.y, pose.bodyY - 0.02, 20, dt);
        m.rig.position.y = groundContact(m.rig, [m.legL, m.legR], m.rig.position.y);
        m.rig.rotation.z = damp(m.rig.rotation.z, pose.roll, 14, dt);
        m.rig.rotation.x = damp(m.rig.rotation.x, pose.pitch, 12, dt);
        m.head.rotation.x = damp(m.head.rotation.x, pose.pitch * 0.45, 10, dt);
        m.head.rotation.z = damp(m.head.rotation.z, pose.sway, 8, dt);
        // one shoulder sits lower than the other
        m.armL.rotation.z = damp(m.armL.rotation.z, 0.12, 8, dt);
        m.armR.rotation.z = damp(m.armR.rotation.z, -0.05, 8, dt);
      } else {
        const sw = Math.sin(this.walkPhase) * 0.6;
        m.legL.rotation.x = sw; m.legR.rotation.x = -sw;
        m.legL.userData.shin.rotation.x = Math.max(0, -sw) * 0.9;
        m.legR.userData.shin.rotation.x = Math.max(0, sw) * 0.9;
        m.rig.position.y = Math.abs(Math.sin(this.walkPhase * 2)) * 0.06;
      }

      const reach = this.state === 'chase' ? -1.15 : this.state === 'windup' ? -1.9 : -0.9;
      const wind = this.state === 'windup' ? Math.sin(clamp(this.stateTime / 0.5, 0, 1) * Math.PI) : 0;
      m.armL.rotation.x = damp(m.armL.rotation.x, reach - wind * 0.4, 8, dt);
      m.armR.rotation.x = damp(m.armR.rotation.x, reach - 0.1 + wind * 0.9, 8, dt);

      if (isBoss) {
        m.rig.rotation.x = damp(m.rig.rotation.x, 0.08, 5, dt);
        // core pulses brighter in phase 2
        const pulse = 0.5 + Math.sin(this.stateTime * (this.phase === 2 ? 9 : 4)) * 0.3;
        const tint = this.bossKind === 'g_strain' ? [0.5, 1.0, 0.3]
          : this.bossKind === 'sheriff' ? [1.0, 0.72, 0.18] : [1.0, 0.3, 0.1];
        if (m.coreMat) m.coreMat.color.setRGB(tint[0] * pulse, tint[1] * pulse, tint[2] * pulse);
        if (m.glow) m.glow.material.opacity = 0.35 + pulse * 0.4;
      } else {
        m.head.rotation.x = 0.26 + Math.sin(this.walkPhase * 0.7) * 0.12;
        m.head.rotation.z = Math.sin(this.walkPhase * 0.4) * 0.16;
        m.rig.rotation.z = Math.sin(this.walkPhase * 0.55) * 0.07;
      }
    }

    // hit flash
    if (this.type !== 'zombie' && this.hitFlash > 0) {
      const f = this.hitFlash;
      m.root.traverse((o) => {
        if (o.isMesh && o.material && o.material.emissive) o.material.emissive.setRGB(f * 0.6, f * 0.06, f * 0.06);
      });
    }
    // frozen tint
    if (this.freeze > 0) {
      m.root.traverse((o) => {
        if (o.isMesh && o.material && o.material.color) {
          if (!o.userData._baseColor) o.userData._baseColor = o.material.color.getHex();
          o.material.color.setHex(0x9fd8ee);
        }
      });
    } else {
      m.root.traverse((o) => {
        if (o.isMesh && o.material && o.userData._baseColor) {
          o.material.color.setHex(o.userData._baseColor);
          o.userData._baseColor = null;
        }
      });
    }
  }

  dispose() {
    disposeObject(this.model.root);
    this.model.root.parent?.remove(this.model.root);
  }
}

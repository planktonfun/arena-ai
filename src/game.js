// ============================================================
// game.js — orchestrator: rooms, zapping, combat, saves, endings
// ============================================================
import * as THREE from 'three';
import { PS1Renderer } from './renderer.js';
import { Input } from './core/input.js';
import { audio } from './core/audio.js';
import { ROOMS, CameraDirector, resolveSpawn } from './world/cameraZones.js';
import { buildZone } from './world/zoneBuilder.js';
import { spriteGlow } from './world/textures.js';
import { PuffPool, FlashPool, BloodSystem, ShellSystem } from './world/effects.js';
import { PlayerController } from './entities/playerController.js';
import { Enemy } from './entities/enemyAI.js';
import { Input as InputClass } from './core/input.js';
import { makePickupMesh, disposeObject, ZOMBIE_VARIANTS } from './entities/models.js';
import { Inventory, ItemBox, InventoryUI, MAX_SLOTS } from './systems/inventory.js';
import { ITEMS, itemDef, DROP_TABLE, WEAPONS, AMMO_KIND } from './systems/items.js';
import { ScenarioState, CHARACTERS, SCENARIOS, ENDINGS } from './systems/scenarioState.js';
import { SaveSystem, DIFFICULTIES, fmtPlay } from './systems/saveSystem.js';
import { UI } from './ui/ui.js';
import { DebugPanel } from './ui/debug.js';
import { clamp, dist2 } from './core/utils.js';
import { Cinematic } from './systems/cinematic.js';
import { Prologue } from './systems/prologue.js';
import { Chapter } from './systems/chapter.js';
import { haptic, platform } from './platform.js';

// the wounded desk sergeant who briefs you and then turns (internal key kept stable)
const MORGAN_KEY = 'checkpoint:sgt_pruitt';

const PICKUP_COLORS = {
  weapon: 0xffd070, ammo: 0xd8c070, herb: 0x70d878, powder: 0xc09050,
  key: 0xe8c020, medallion: 0xe8b830, save: 0xd070d8, part: 0x90b8e0,
  file: 0xd8d0b0, quest: 0x70d8e8,
};

export class Game {
  constructor(canvas) {
    this.renderer = new PS1Renderer(canvas);
    this.scene = new THREE.Scene();
    this.camera = new CameraDirector();
    this.canvas = canvas;

    // camera-anchored fill so the player always reads in fixed shots
    this.camFill = new THREE.PointLight(0xffe0c0, 4.6, 26, 1.35);
    this.scene.add(this.camFill);

    this.input = new InputClass(window);
    this.audio = audio;
    this.ui = new UI(this);
    this.inventory = new Inventory(MAX_SLOTS);
    this.itemBox = new ItemBox();
    this.inventoryUI = new InventoryUI(this);
    this.scenario = new ScenarioState();
    this.saves = new SaveSystem(this);
    this.difficulty = DIFFICULTIES.standard;

    this.rooms = ROOMS;
    this.walkZone = null;
    this.walk = null;
    this.enemies = [];
    this.bodies = [];              // zombies left lying on the floor
    this.projectiles = [];
    this.pickups = [];
    this.hazardPatches = [];
    this.takenItems = new Set();
    this.enemiesDead = new Set();
    /* The roster remembers EVERY enemy that has ever existed, in every room —
       where it was, what state it was in, how hurt it is. That is what makes a
       zombie follow you through the building instead of politely waiting in the
       room it spawned in. Keyed by the same stable `deathKey` used for kills. */
    this.roster = new Map();

    // shared soft-glow texture (sprites without a map render as solid squares)
    this.glowTex = this.renderer.textureFromCanvas(spriteGlow());

    this.fx = {
      smoke: new PuffPool(this.scene, 46),
      flashPool: new FlashPool(this.scene, 16),
      shells: new ShellSystem(this),
    };
    this.fx.sparks = (x, y, z, o) => this.fx.flashPool.flash(x, y, z, o);
    this.blood = new BloodSystem(this);

    this.running = false;
    this.paused = false;
    this.transitioning = false;
    this.doorCooldown = 0;
    this.arrivedByDoor = null;   // door id you just walked through
    this.godmode = false;
    this.infiniteRibbons = true;
    this.randomizerOn = true;
    this.objective = '';
    this.playTime = 0;
    this.fps = 60;
    this._fpsAcc = 0; this._fpsFrames = 0;
    this.atItemBox = false;
    this.atTypewriter = false;
    this.state = { roomId: 'main_hall' };
    this.stats = this.freshStats();
    this.clockT = 0;
    this.lastTime = 0;
    this.endingShown = false;
    this.medallionsPlaced = new Set();

    // ---- noise model (drives licker AI) ----
    this.noiseEvents = [];

    this.EnemyClass = Enemy;
    this.debug = new DebugPanel(this);
    this.cine = new Cinematic(this);
    this.prologue = new Prologue(this);
    this.chapter = new Chapter(this);

    /* ---- the universal escape hatch ----
       A modal used to be a trap. `update()` early-returns while one is open, so
       nothing in the game loop ever looked at the keyboard, and a lock dialog
       whose CLOSE button had lost focus or been covered left you stuck staring
       at it with a zombie walking into your back. The input hook fires on the
       keydown itself, before any of that early-return logic.
       ESC / E / Enter / P all dismiss the front-most modal. */
    this.input.setKeyHook((action, ev) => {
      // the keypad reads digits itself; nothing else may act on these keys
      if (this.ui.keypadOpen) { this.input.pressed.clear(); return true; }
      // a cutscene owns the keyboard; any confirm/back key skips it
      if (this.cine?.active) {
        if (['cancel', 'interact', 'confirm', 'pause'].includes(action)) {
          ev?.preventDefault?.();
          if (!ev?.repeat) {
            // E / Enter hurry the dialogue along; only Esc / P skip the scene,
            // so mashing "continue" never throws away a whole cutscene
            if (action === 'interact' || action === 'confirm') this.cine.advance();
            else this.cine.skip();
          }
          this.input.pressed.clear();
        }
        return true;
      }
      // dead on the floor: ESC offers the retry/title card, but the body keeps
      // lying there and can still turn while the card is up
      if (!this.ui.modalOpen && action === 'cancel' && this.player?.state === 'dead' && this.running) {
        ev?.preventDefault?.();
        this.offerDeathMenu();
        this.input.pressed.clear();
        return true;
      }
      if (!this.ui.modalOpen) return false;
      if (this.ui.dialogueOpen) {
        if (['cancel', 'interact', 'confirm', 'pause'].includes(action)) {
          ev?.preventDefault?.();
          if (!ev?.repeat) this.ui.advanceDialogue();
          this.input.pressed.clear();
        }
        return true;
      }
      if (this.ui._survivorPicking && action === 'confirm') {
        const button = document.activeElement;
        if (button && this.ui.el.modalActions.contains(button)) {
          ev?.preventDefault?.();
          button.click();
          this.input.pressed.clear();
          return true;
        }
      }
      if ((action === 'up' || action === 'down') && this.ui.scrollModal(action === 'up' ? -1 : 1)) {
        ev?.preventDefault?.();
        this.input.pressed.clear();
        return true;
      }
      if (action === 'cancel' || action === 'interact' || action === 'confirm' || action === 'pause') {
        ev?.preventDefault?.();
        this.ui.cancelModal();
        // The hook runs on the DOM keydown, but the game loop reads the same
        // edge out of `input.pressed` on its next frame — so ESC would dismiss
        // the lock dialog and then immediately open the PAUSE menu. Consume the
        // edge here as well, or the modal appears to refuse to close.
        this.input.take(action);
        this.input.pressed.clear();
        return true;                 // swallow it, do not also fire gameplay
      }
      return true;                   // modals eat gameplay input entirely
    });

    this._bindTitle();
  }

  get diff() { return this.difficulty; }

  freshStats() {
    return {
      kills: 0, shotsFired: 0, damageTaken: 0, itemsFound: 0,
      barrelsExploded: 0, headshots: 0, bossKills: 0,
      doorsUsed: 0, savesUsed: 0, distance: 0,
      startTime: performance.now(), endTime: 0,
    };
  }

  /* ==========================================================
     NOISE MODEL
     Lickers are blind. They hunt this. `emitNoise` records a
     decaying event; `noiseLevelAt` sums contributors in range.
     ========================================================== */
  emitNoise(x, z, strength = 1, radius = 12) {
    this.noiseEvents.push({ x, z, strength, radius, life: 0.55, maxLife: 0.55 });
    if (this.noiseEvents.length > 24) this.noiseEvents.shift();
  }

  noiseLevelAt(x, z) {
    let best = 0;
    for (const n of this.noiseEvents) {
      if (n.life <= 0) continue;
      const d = Math.hypot(x - n.x, z - n.z);
      if (d > n.radius) continue;
      const falloff = 1 - d / n.radius;
      const decay = n.life / n.maxLife;
      best = Math.max(best, n.strength * falloff * decay);
    }
    return best;
  }

  /** legacy shim used by some call sites */
  noise(x, z, radius) {
    for (const e of this.enemies) {
      if (!e.alive || e.isBoss) continue;
      if (e.blind) continue;            // blind enemies use the noise model, not this
      if (dist2(x, z, e.x, e.z) < radius * radius) {
        e.aware = true;
        if (e.state === 'idle' || e.state === 'wander') e.state = 'chase';
      }
    }
  }

  /* ==========================================================
     RUN SETUP
     ========================================================== */
  startRun({ character = 'hale', scenario = 'a', difficulty = 'standard', carryover = false, fresh = true } = {}) {
    this.prologue?.reset();
    this.chapter?.reset();
    this.disposeRoom();
    this.blood.resetRooms();
    this.difficulty = DIFFICULTIES[difficulty] || DIFFICULTIES.standard;
    this.scenario = SaveSystem.newRunState({ character, scenario, diff: difficulty, carryover });

    this.inventory = new Inventory(MAX_SLOTS);
    this.itemBox = new ItemBox();
    this.inventoryUI.game = this;
    this.takenItems = new Set();
    this.filesRead = new Set();
    this.enemiesDead = new Set();
    /* The roster remembers EVERY enemy that has ever existed, in every room —
       where it was, what state it was in, how hurt it is. That is what makes a
       zombie follow you through the building instead of politely waiting in the
       room it spawned in. Keyed by the same stable `deathKey` used for kills. */
    this.roster = new Map();
    this.medallionsPlaced = new Set(this.scenario.medallionsPlaced);
    this.stats = this.freshStats();
    this.playTime = 0;
    this.endingShown = false;
    this.noiseEvents = [];

    // player
    this.player?.dispose?.();
    this.player = new PlayerController(this);
    this.scene.add(this.player.mesh);

    // starting kit from the character definition
    const char = this.scenario.char;
    this.inventory.add('weapon_knife', 1);
    this.inventory.add(`weapon_${char.startWeapon}`, 1);
    for (const [kind, qty] of char.startItems) {
      // Starting handgun ammunition is fixed: 22 spare + 8 loaded = 30.
      const scaled = kind !== 'handgun_ammo' && (kind.endsWith('ammo') || kind.endsWith('shells'))
        ? Math.max(1, Math.round(qty * (this.difficulty.ammoMul ?? 1) * (this.scenario.scen.ammoMul ?? 1)))
        : qty;
      this.inventory.add(kind, scaled);
    }
    // items stashed by the previous protagonist (zapping reward)
    for (const s of this.scenario.stash) this.inventory.add(s.kind, s.qty);

    const wp = this.inventory.find(`weapon_${char.startWeapon}`);
    if (wp) this.inventory.equip(wp.uid);
    this.player.equipWeapon(char.startWeapon);
    this.player.clip = WEAPONS[char.startWeapon].clip;

    this.ui.showTitle(false);
    this.ui.showHUD(true);
    this.running = true;
    this.paused = false;
  }

  async loadRoom(roomId, spawnId, opts = {}) {
    const data = this.rooms[roomId];
    if (!data) { console.warn('unknown room', roomId); return; }

    // remember where every living thing was standing before the room is torn down
    this.stashRoomEnemies();

    this.disposeRoom();

    const zone = buildZone(data, this.renderer);
    this.zoneGroup = zone.group;
    this.scene.add(zone.group);
    this.walkZone = zone;
    this.walk = zone.walk;

    const f = data.fog || { color: 0x404040, near: 16, far: 50 };
    this.scene.fog = new THREE.Fog(f.color, f.near, f.far);
    this.scene.background = new THREE.Color(0x0a0806);

    this.state.roomId = roomId;
    this.blood.enterRoom(roomId);

    // ---- player placement ----
    const sp = spawnId ? resolveSpawn(data, spawnId) : { ...data.spawn };
    this.player.x = sp.x; this.player.z = sp.z; this.player.yaw = sp.yaw ?? 0;

    /* ---- face away from the door you just came through ----
       Spawn yaws are hand-authored data, and hand-authored data drifts: the
       main hall's west/east arrivals were both inverted, so stepping into a
       doorway and stepping back out left you facing the door you had just
       walked through instead of into the room. Rather than trust the table,
       derive the facing from the arrival door itself — it cannot be wrong,
       because it is computed from where the door actually is. */
    if (spawnId) {
      const back = (zone.doors || []).find(
        (d) => d.to?.room === this.arrivedByDoor?.fromRoom || d.to?.spawn === spawnId);
      if (back) {
        const dx = this.player.x - back.x, dz = this.player.z - back.z;
        if (Math.hypot(dx, dz) > 0.01) this.player.yaw = Math.atan2(dx, dz);
      }
    }
    this.player.state = 'idle';
    this.player.invuln = 0.7;
    this.player.applyTransform();

    this.camera.enterZone(data, this.player.position);
    this.camera.resize(this.renderer.aspect);
    this.doorCooldown = 1.3;

    // Never materialise inside a door trigger. Spawn points sit close to the
    // doorway, and standing on one used to re-fire the transition the moment the
    // cooldown lapsed — bouncing you back and forth between rooms forever.
    this._nudgeOffDoors(zone);

    // ---- gates & locks resolved by scenario state ----
    this.applyPersistentWorldState(zone);

    // ---- enemies ----
    this.spawnRoomEnemies(data);
    if (roomId === 'checkpoint' && this.scenario.flags.morgan_turned) {
      const npc = zone.guideNpcs[0];
      if (npc) this.removeGuide(npc);
      // Older saves can lack a roster record; never revive a killed officer.
      if (!this.roster.has(MORGAN_KEY) && !this.enemiesDead.has(MORGAN_KEY)) {
        this.spawnMorganZombie(npc, false);
      }
    }

    // ---- items ----
    this.spawnRoomItems(data);

    // ---- medallion pedestals reflect placed medallions ----
    this.refreshPedestals();

    // ambience
    this.audio.stopAmbience();
    this.audio.startAmbience(data.ambience || 'hall');
    this.audio.stopRpdAmbience();
    this.audio.rpdAmbience(data.ambience || 'hall');

    // story set dressing (vehicles, the drawbridge, Wes) for this room
    this.prologue?.onRoomLoaded(roomId);
    this.chapter?.onRoomLoaded(roomId);

    if (this.chapter?.active) this.chapter.refreshObjective();
    else if (data.objective) this.setObjective(data.objective);
    this.refreshHUD();
    this.ui.showHUD(!this.cine?.active);
  }

  /* ==========================================================
     PERSISTENT ENEMIES
     `disposeRoom()` destroys every enemy object when you walk through a door.
     Without a roster that means the building resets itself behind you: you can
     kite a zombie into a corridor, leave, come back, and it is back at its spawn
     point at full health, or gone entirely. The roster keeps the truth.
     ========================================================== */

  /** write the current room's enemies into the roster before they are torn down */
  stashRoomEnemies() {
    const roomId = this.state.roomId;
    if (!roomId) return;
    for (const e of this.enemies) {
      if (!e.deathKey) continue;
      if (e.removed) continue;
      /* A follower we just moved into the NEXT room is still a live object here.
         Writing its old position back over the follower record would strand it
         in the room we are leaving, so skip anything already relocated. */
      const known = this.roster.get(e.deathKey);
      if (known && known.lastRoom && known.lastRoom !== roomId) continue;
      const isCorpse = !e.alive && !e.downed;
      this.roster.set(e.deathKey, {
        type: e.type,
        kind: e.bossKind,
        variant: e.opts?.variant,
        x: e.x, z: e.z, yaw: e.yaw,
        hp: e.hp, maxHp: e.maxHp,
        alive: e.alive,
        downed: !!e.downed,
        riseTimer: e.riseTimer,
        deadTime: e.deadTime,
        hasRisen: e.hasRisen,
        // a body on the floor is persistent scenery, not a despawn
        corpse: isCorpse,
        riseAt: e.riseAt ?? null,
        removed: false,
        // a chase that spans a doorway keeps chasing
        aware: !!e.aware,
        state: e.state,
        homeRoom: this.roster.get(e.deathKey)?.homeRoom || roomId,
        lastRoom: roomId,
      });
    }
  }

  /** true if this roster entry should be materialised in `roomId` right now */
  /**
   * Should this roster entry be materialised in `roomId` right now?
   * NOTE: corpses count. They used to be filtered out here (`!alive &&
   * !downed` → skip) which quietly deleted every body the moment you left the
   * room — the "bodies persist" guarantee only held within a single room. A
   * body that has stopped moving now counts as `corpse: true` and is restored
   * lying exactly where it fell, from any room you revisit.
   */
  _shouldSpawnHere(entry, roomId) {
    if (!entry) return false;
    if (entry.removed) return false;
    return (entry.lastRoom || entry.homeRoom) === roomId;
  }

  disposeRoom() {
    if (this.zoneGroup) this.blood?.leaveRoom(this.state.roomId);
    this.fx.shells.clear();
    for (const pr of this.projectiles || []) { if (pr.alive) { this.scene.remove(pr.mesh); disposeObject(pr.mesh); } }
    this.projectiles = [];
    for (const e of this.enemies) e.dispose();
    this.enemies = [];
    for (const b of this.bodies) {
      if (b.enemy.feedingOn?.model) { this.scene.remove(b.enemy.feedingOn.model.root); disposeObject(b.enemy.feedingOn.model.root); }
    }
    this.bodies = [];
    for (const p of this.pickups) { this.scene.remove(p.mesh); disposeObject(p.mesh); }
    this.pickups = [];
    for (const h of this.hazardPatches) { this.scene.remove(h.mesh); disposeObject(h.mesh); }
    this.hazardPatches = [];
    if (this.zoneGroup) {
      this.scene.remove(this.zoneGroup);
      this.walkZone?.dispose();
    }
    this.zoneGroup = null;
    this.walkZone = null;
  }

  /** apply persisted switches to door locks / interactables */
  applyPersistentWorldState(zone) {
    const fl = this.scenario.flags;
    for (const d of zone.doors) {
      if (!d.lock) continue;
      const keyOk = !d.lock.key || this.inventory.has(d.lock.key) || !!fl['used_' + d.lock.key];
      const flagOk = !d.lock.flag || !!fl[d.lock.flag];
      // both halves must hold: the M.E. door needs the keycard AND power
      if (keyOk && flagOk) d.unlocked = true;
    }
    // vault door open
    if (zone.vault && fl.vault_open) {
      zone.vault.door.rotation.y = -1.9;
      zone.vault.door.position.x = -1.1;
    }
    // interactable lamps reflect state
    for (const it of zone.interactables || []) {
      if (it.flag && fl[it.flag] && it.lampMat) it.lampMat.color.setHex(0x40d080);
      if (it.type === 'elevator' && fl.elevator_fixed && it.lampMat) it.lampMat.color.setHex(0x40d080);
    }
    // power restored in the lab
    if (fl.fuse_installed) {
      for (const t of zone.terminals || []) t.screenMat.color.setHex(0x3ad8a0);
    }
  }

  _spawnRosterEnemy(key, entry) {
    // a zombie that has just shoved through a door does not arrive mid-meal
    const walkedIn = !!entry.arrival;
    if (entry.arrival) {
      const spot = this._arrivalPosition(entry.arrival, this.walk, this.player);
      entry.x = spot.x; entry.z = spot.z;
      entry.arrival = null;
    }
    const e = new Enemy(this, entry.type, entry.x, entry.z, entry.yaw ?? 0, {
      variant: entry.variant, kind: entry.kind,
    });
    e.deathKey = key;
    if (key === MORGAN_KEY) e.makeFeast = false;
    e.hp = entry.hp;
    e.maxHp = entry.maxHp ?? e.maxHp;
    e.aware = entry.aware;
    if (entry.aware || walkedIn) e.makeFeast = false;
    e.hasRisen = !!entry.hasRisen;

    if (entry.downed) {
      e.alive = entry.alive;
      // it was on the floor when you left the room — it still is
      e.enterDowned(entry.riseTimer ?? 3, { alive: entry.alive, restoring: true });
      e.deadTime = entry.deadTime ?? 0;
    } else if (!entry.alive) {
      // a corpse that persists — settle it into the prone pose immediately
      e.alive = false;
      e.downed = false;
      e.state = 'dead';
      e.deadTime = Math.max(entry.deadTime ?? 0, 1.2);
      e._fallSoundPlayed = true;
      e.riseAt = entry.riseAt ?? null;
      // drive the death animation to its resting pose
      for (let i = 0; i < 6; i++) e.updateDead(0.2);
    } else if (entry.aware) {
      e.state = 'chase';
      e.targetYaw = e.yaw;
    }

    this.enemies.push(e);
    this.scene.add(e.model.root);
    return e;
  }

  _arrivalPosition(spawn, walk = null, player = null) {
    // Spawn just inside the actual destination doorway, never at room origin.
    const yaw = spawn.yaw ?? 0;
    const candidates = [];
    for (const forward of [0.25, 0.65, 1.05, 1.6, 2.2, 0]) {
      for (const side of [0, 0.6, -0.6, 1.2, -1.2]) {
        candidates.push({ x: spawn.x + Math.sin(yaw) * forward + Math.cos(yaw) * side,
          z: spawn.z + Math.cos(yaw) * forward - Math.sin(yaw) * side });
      }
    }
    return candidates.find(p => (!walk || walk.isWalkable(p.x, p.z, 0.35)) &&
      (!player || Math.hypot(p.x - player.x, p.z - player.z) >= 1.1) &&
      !(this.enemies || []).some(e => e.alive && Math.hypot(p.x - e.x, p.z - e.z) < 0.7)) ||
      candidates.find(p => !walk || walk.isWalkable(p.x, p.z, 0.35)) || { x: spawn.x, z: spawn.z };
  }

  _doorPassable(door) {
    // scripted exits (and doors to rooms that do not exist) are not for zombies
    if (door.to?.cinematic || !this.rooms[door.to?.room]) return false;
    // The starting checkpoint is a safe briefing room, not a horde spawn.
    if (door.to?.room === 'checkpoint') return false;
    if (!door.lock || door.unlocked) return true;
    const { key, flag } = door.lock;
    const keyOk = !key || !!this.inventory?.has(key) || !!this.scenario?.flags?.['used_' + key];
    return keyOk && (!flag || !!this.scenario?.flags?.[flag]);
  }

  spawnRoomEnemies(data) {
    const roomId = data.id;

    /* ---- 1. restore everything the roster believes is in this room ---- */
    const restored = new Set();
    for (const [key, entry] of this.roster) {
      if (!this._shouldSpawnHere(entry, roomId)) continue;
      /* `enemiesDead` is the "this spawn slot is finished" set — it is what stops
         a killed enemy from coming back at full health. It is NOT the corpse
         filter: a body on the floor is a corpse, not a respawn, and skipping it
         here is what silently deleted every body the moment you left a room.
         Corpses are only skipped if they have actually been removed. */
      const isCorpseEntry = !entry.alive && !entry.downed;
      if (!isCorpseEntry && this.enemiesDead.has(key)) continue;
      if (isCorpseEntry && entry.removed) continue;

      this._spawnRosterEnemy(key, entry);
      restored.add(key);
      if (entry.lastRoom === roomId) entry.homeRoom = roomId;
    }

    /* ---- 2. spawn anything new that belongs to this room ---- */
    (data.enemies || []).forEach((spec, idx) => {
      const key = `${data.id}:enemy:${idx}`;
      if (this.enemiesDead.has(key) || restored.has(key)) return;
      // already known to the roster but currently elsewhere? leave a gap here.
      if (this.roster.has(key)) return;

      const resolved = this.scenario.resolveEnemy(spec);
      if (!resolved) return;
      if (resolved.type === 'boss' && !this.scenario.bossAlive(resolved.kind || 'tyrant')) return;

      // draw the full wardrobe, not just the first four entries
      const variant = resolved.variant ?? Math.floor(Math.random() * ZOMBIE_VARIANTS);
      const e = new Enemy(this, resolved.type, resolved.x, resolved.z, resolved.yaw ?? 0, {
        variant, kind: resolved.kind,
      });
      // a share of the dead begin as bodies on the floor and get up when you pass
      if (e.type === 'zombie' && !e.willRise && Math.random() < 0.22) {
        e.enterDowned(1.2 + Math.random() * 2.6);
        e.state = 'corpse';
        e.aware = false;
      }
      e.deathKey = key;
      this.roster.set(key, {
        type: e.type, kind: resolved.kind, variant,
        x: e.x, z: e.z, yaw: e.yaw, hp: e.hp, maxHp: e.maxHp,
        alive: true, downed: !!e.downed, riseTimer: e.riseTimer,
        deadTime: 0, aware: false, homeRoom: data.id, lastRoom: data.id,
      });
      this.enemies.push(e);
      this.scene.add(e.model.root);
    });

    // extra enemies for scenario B, seeded by room
    const extra = this.scenario.scen.extraEnemies || 0;
    if (extra > 0 && data.walk && data.id !== 'checkpoint') {
      const a = data.walk[0];
      for (let i = 0; i < extra; i++) {
        const key = `${data.id}:extra:${i}`;
        if (this.enemiesDead.has(key) || restored.has(key) || this.roster.has(key)) continue;
        const x = a[0] + 2 + Math.random() * (a[2] - a[0] - 4);
        const z = a[1] + 2 + Math.random() * (a[3] - a[1] - 4);
        if (dist2(x, z, this.player.x, this.player.z) < 25) continue;
        const type = Math.random() < 0.2 && data.id === 'library' ? 'licker' : 'zombie';
        const e = new Enemy(this, type, x, z, Math.random() * 6.28, {
          variant: Math.floor(Math.random() * ZOMBIE_VARIANTS),
        });
        e.deathKey = key;
        this.roster.set(key, {
          type, x, z, yaw: e.yaw, hp: e.hp, maxHp: e.maxHp,
          alive: true, downed: false, deadTime: 0, aware: false,
          homeRoom: data.id, lastRoom: data.id,
        });
        this.enemies.push(e);
        this.scene.add(e.model.root);
      }
    }
  }

  /* ==========================================================
     BODIES TRAVEL TOO
     A corpse that is still `riseAt`-armed gets up on its own timer even in a
     room you have left, walks to a door, and shoves through it. That is how a
     body you left in the corridor turns up standing in the next room later.
     This runs on the roster, not on live objects, so it happens off-screen.
     ========================================================== */
  /**
   * Off-screen zombie simulation.
   *
   * A zombie in a room you are not standing in still lives its life: it
   * shambles around, finds a door, and walks through it. Over a couple of
   * minutes the horde redistributes itself through the building, which is what
   * makes a room you cleared feel reclaimed when you come back up the stairs.
   *
   * This is deliberately cheap — no pathfinding, no perception. Each entry gets
   * a wander clock; when it expires the zombie moves to a doorway and steps
   * through into a neighbouring room (weighted toward rooms you are NOT in, so
   * they spread out rather than all dogpiling into the current room).
   */
  tickOffscreenRoster(dt) {
    if (!this.roster.size) return;
    const here = this.state.roomId;
    const rooms = this.rooms;

    for (const [key, entry] of this.roster) {
      if (entry.removed) continue;
      if (!entry.alive && !entry.downed && !entry.riseAt) continue;  // a permanent body
      if (entry.lastRoom === here) continue;      // on screen: the live enemy owns it
      // prologue rooms are scripted: their dead stay where the story put them
      if (rooms[entry.lastRoom]?.prologue) continue;

      entry.offscreenClock = (entry.offscreenClock ?? 0) + dt;
      if (key === MORGAN_KEY && entry.downed) {
        entry.riseTimer = (entry.riseTimer ?? 4) - dt;
        if (entry.riseTimer <= 0) {
          entry.downed = false;
          entry.alive = true;
          entry.hasRisen = true;
          entry.hp = (entry.maxHp ?? 62) * 0.55;
        }
      }

      /* ---- a resting corpse stands up ---- */
      if (!entry.alive && entry.riseAt != null) {
        if (entry.offscreenClock < entry.riseAt + 2.4) continue;
        entry.alive = true;
        entry.downed = false;
        entry.aware = false;
        entry.hasRisen = true;
        entry.riseAt = null;
        entry.hp = Math.max(8, Math.round((entry.maxHp ?? 62) * 0.4));
        entry.wanderAt = 2 + Math.random() * 4;
        entry.offscreenClock = 0;
      }

      if (!entry.alive || entry.downed || entry.type !== 'zombie') continue;

      /* ---- a living zombie wanders, and eventually goes through a door ---- */
      if (entry.wanderAt == null) entry.wanderAt = 3 + Math.random() * 10;
      if (entry.offscreenClock < entry.wanderAt) continue;

      const from = rooms[entry.lastRoom];
      if (!from) { entry.removed = true; continue; }

      const exits = this._doorsOfRoom(entry.lastRoom)
        .filter((d) => d.to?.room && rooms[d.to.room] && this._doorPassable(d));
      if (!exits.length) {
        // nowhere to go from here: it mills about in place
        entry.offscreenClock = 0;
        entry.wanderAt = 8 + Math.random() * 14;
        continue;
      }

      /* Prefer somewhere that is not the room the player is standing in, so the
         building fills up instead of every zombie walking into your lap. */
      const away = exits.filter((d) => d.to.room !== here);
      const pool = (away.length && Math.random() < 0.8) ? away : exits;
      const door = pool[Math.floor(Math.random() * pool.length)];

      // Door coordinates belong to the old room; use the destination spawn.
      const ds = resolveSpawn(rooms[door.to.room], door.to.spawn);
      entry.x = ds.x; entry.z = ds.z; entry.yaw = ds.yaw ?? 0;
      entry.arrival = { ...ds };
      entry.lastRoom = door.to.room;
      entry.homeRoom = entry.homeRoom || door.to.room;
      entry.offscreenClock = 0;
      entry.wanderAt = 6 + Math.random() * 14;
      entry.trips = (entry.trips ?? 0) + 1;

      // if it just walked into the room YOU are in, you hear it happen
      if (door.to.room === here) {
        if (!this.enemies.some(e => e.deathKey === key)) this._spawnRosterEnemy(key, entry);
        const pan = Math.max(-1, Math.min(1, (entry.x - this.player.x) * 0.06));
        this.audio.doorCreak(pan, 0.9);
        this.toast('A door opens behind you.');
      }
    }
  }

  /** every door belonging to a room, even if it is not loaded right now */
  _doorsOfRoom(roomId) {
    const cached = this._doorCache?.get(roomId);
    if (cached) return cached;
    const data = this.rooms[roomId];
    if (!data) return [];
    // doors live in `props` with type:'door', not in a dedicated array
    const doors = (data.props || []).filter(p => p.type === 'door' && p.to?.room);
    this._doorCache ||= new Map();
    this._doorCache.set(roomId, doors);
    return doors;
  }

  /* ==========================================================
     ZOMBIES OPEN DOORS
     A zombie that loses you does not give up at the threshold. It walks to the
     nearest door, shoves it open (you hear it), and comes through.
     ========================================================== */
  /** the door in the current room that leads to `roomId`, or null */
  doorTo(roomId, zone = this.walkZone) {
    if (!zone?.doors) return null;
    return zone.doors.find((d) => d.to?.room === roomId) || null;
  }

  /**
   * Called the instant you leave a room. Any zombie that was actively chasing
   * you and standing near the door you used follows you through it — that is
   * what makes a door a tactical decision instead of a free reset. They are
   * given a short head start penalty so they do not arrive on top of you.
   */
  followPlayerThroughDoor(fromRoom, toRoom, spawnId, usedDoor = null) {
    if (toRoom === 'checkpoint') return 0;
    const door = usedDoor || this.doorTo(toRoom);
    if (!door) return 0;
    const spawn = { x: door.x, z: door.z };
    let followers = 0;
    for (const e of this.enemies) {
      if (!e.alive || e.downed) continue;
      if (e.type !== 'zombie' && !e.isBoss) continue;
      if (e.isBoss) continue;
      // only the ones that actually noticed you
      if (!e.aware && e.state !== 'chase' && e.state !== 'grabbing') continue;
      const d = Math.hypot(e.x - spawn.x, e.z - spawn.z);
      if (d > 7) continue;                       // too far back to have seen which way you went
      if (!e.deathKey) continue;

      followers++;
      const destination = resolveSpawn(this.rooms[toRoom], spawnId);
      this.roster.set(e.deathKey, {
        type: e.type, kind: e.bossKind, variant: e.opts?.variant,
        x: destination.x, z: destination.z, yaw: destination.yaw ?? e.yaw,
        arrival: { ...destination },
        hp: e.hp, maxHp: e.maxHp,
        alive: true, downed: false, aware: true, state: 'chase',
        hasRisen: e.hasRisen,
        homeRoom: this.roster.get(e.deathKey)?.homeRoom || fromRoom,
        lastRoom: toRoom,
      });
    }
    return followers;
  }

  enemyUseDoor(enemy, dt) {
    const zone = this.walkZone;
    if (!zone?.doors?.length) return false;
    // find the door closest to the enemy that leads somewhere
    let best = null, bestD = Infinity;
    for (const d of zone.doors) {
      if (!d.to?.room || !this._doorPassable(d)) continue;
      const dd = Math.hypot(d.x - enemy.x, d.z - enemy.z);
      if (dd < bestD) { bestD = dd; best = d; }
    }
    if (!best) return false;

    // walk toward it if it is not there yet
    if (bestD > 1.15) {
      enemy.targetYaw = Math.atan2(best.x - enemy.x, best.z - enemy.z);
      enemy.yaw = enemy.targetYaw;
      enemy.moveForward(enemy.chaseSpeed * 0.8, dt, this.walk);
      return true;
    }

    // at the door: shove it open with a groan and a heavy thump
    const pan = Math.max(-1, Math.min(1, (best.x - this.player.x) * 0.06));
    this.audio.doorCreak(pan, 0.9);
    this.audio.zombieGroan(pan, 0.9, 1);

    const destination = resolveSpawn(this.rooms[best.to.room], best.to.spawn);
    this.roster.set(enemy.deathKey, {
      ...(this.roster.get(enemy.deathKey) || {}),
      type: enemy.type, kind: enemy.bossKind, variant: enemy.opts?.variant,
      x: destination.x, z: destination.z, yaw: destination.yaw ?? enemy.yaw,
      arrival: { ...destination },
      hp: enemy.hp, maxHp: enemy.maxHp, alive: true, downed: false,
      aware: true, state: 'chase',
      homeRoom: this.roster.get(enemy.deathKey)?.homeRoom || this.state.roomId,
      lastRoom: best.to.room,
    });
    this.removeEnemy(enemy);
    enemy.dispose();
    this.toast('Something opens a door.');
    return true;
  }

  spawnRoomItems(data) {
    (data.items || []).forEach((spec, idx) => {
      const key = `${data.id}:item:${idx}`;
      if (this.takenItems.has(key)) return;

      // scenario-aware key substitution: the same spot yields a different key
      let resolved = this.scenario.resolveItem(spec, data.id, idx);
      if (!resolved) return;
      let kind = resolved.kind;
      if (kind === 'spade_key' && spec.if === 'scenario_a') {
        kind = this.scenario.whichKey();
      }
      if (kind === 'film_unused' || kind === 'cord' || kind === 'hook') {
        // character-exclusive quest item
        if (spec.if) kind = this.scenario.exclusiveItemFor();
      }

      this.addPickup(kind, resolved.x, resolved.z, resolved.y ?? 0, { key, data });
    });
    this._snapPickupsReachable();
  }

  /**
   * Is there anywhere a player could actually STAND to pick this up?
   * Being "walkable" is not enough: a pickup tucked behind a crate is walkable
   * on its own tile but no player can get within grab range of it, and it just
   * sits there glowing forever, unreachable.
   */
  _pickupReachable(x, z, grabReach = 0.78) {
    if (this.walk.isWalkable(x, z, 0.22)) {
      // even a reachable-looking spot needs open ground next to it
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        for (const rad of [0.45, 0.65]) {
          const tx = x + Math.sin(ang) * rad, tz = z + Math.cos(ang) * rad;
          if (this.walk.isWalkable(tx, tz, 0.3) &&
              !this.walk.segmentBlocked(tx, tz, x, z)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Nudge a pickup out of whatever prop it spawned inside. Spirals outward from
   * the intended spot until it finds floor a player can reach, and gives up only
   * after a wide search — by which point the nearest legal tile is better than
   * an item nobody can ever collect.
   */
  _resolvePickupSpot(x, z, y) {
    if (this._pickupReachable(x, z)) return { x, z, y };
    const step = 0.3;
    for (let ring = 1; ring <= 26; ring++) {
      const rad = ring * step;
      const n = Math.min(24, 6 + ring * 3);
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + ring * 0.4;
        const tx = x + Math.sin(ang) * rad, tz = z + Math.cos(ang) * rad;
        if (this._pickupReachable(tx, tz)) return { x: tx, z: tz, y };
      }
    }
    return { x, z, y };
  }

  /**
   * Guarantee every pickup sits somewhere a player can stand next to.
   *
   * The spiral resolve above is a heuristic and still fails when a stash lands
   * in a sealed pocket — the east corridor had one 3.8 m from any floor, and
   * the west corridor, jail and parking each had another. This is the backstop:
   * flood-fill the real walkable floor from where the player is standing and
   * snap anything stranded to the nearest tile in that set.
   */
  _snapPickupsReachable() {
    if (!this.pickups.length) return;
    const S = 0.4;
    const key = (i, j) => i + ',' + j;
    const standable = (x, z) => {
      if (!this.walk.isWalkable(x, z, 0.3)) return false;
      for (const b of this.walk.blockers) {
        if (b.type === 'rect') {
          if (x > b.x1 - 0.35 && x < b.x2 + 0.35 && z > b.z1 - 0.35 && z < b.z2 + 0.35) return false;
        } else if ((x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 0.35) ** 2) return false;
      }
      return true;
    };
    const st = { i: Math.round(this.player.x / S), j: Math.round(this.player.z / S) };
    if (!this.walk.isWalkable(st.i * S, st.j * S, 0.3)) return;
    const seen = new Set([key(st.i, st.j)]);
    const q = [st];
    while (q.length) {
      const { i, j } = q.pop();
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj, k = key(ni, nj);
        if (seen.has(k)) continue;
        if (!standable(ni * S, nj * S)) continue;
        seen.add(k); q.push({ i: ni, j: nj });
      }
    }
    if (!seen.size) return;
    const floor = [...seen].map((k) => k.split(',').map((v) => Number(v) * S));
    for (const p of this.pickups) {
      let best = null, bestD = Infinity;
      for (const [fx, fz] of floor) {
        const d = (fx - p.x) ** 2 + (fz - p.z) ** 2;
        if (d < bestD) { bestD = d; best = [fx, fz]; }
      }
      // only move it if it is genuinely out of grabbing range
      if (best && Math.sqrt(bestD) > 0.85) {
        p.x = best[0]; p.z = best[1];
        p.mesh.position.set(p.x, p.y, p.z);
      }
    }
  }

  addPickup(kind, x, z, y = 0, meta = {}) {
    const def = itemDef(kind);
    if (!def) return;
    // never leave an item buried in a wall or a crate
    ({ x, z, y } = this._resolvePickupSpot(x, z, y));
    const color = PICKUP_COLORS[def.category] || 0xffd070;
    const mesh = makePickupMesh(color);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.pickups.push({ kind, x, z, y, mesh, key: meta.key, bob: Math.random() * 6.28 });
  }

  /**
   * Files are read where they lie and kept in a log, not in a pocket slot:
   * ten slots is tight enough with keys and weapons. Returns whether this was
   * the first time it was read.
   */
  readFile(kind, { show = true } = {}) {
    const def = itemDef(kind);
    this.filesRead = this.filesRead || new Set();
    const first = !this.filesRead.has(kind);
    this.filesRead.add(kind);
    if (first) this.stats.itemsFound++;
    this.audio.pickup();
    this.chapter?.onFileRead?.(kind);
    if (show) this.ui.dialogue(def?.name || 'FILE', def?.desc || '', [{ label: 'CLOSE', value: 'x' }]);
    return first;
  }

  giveItem(kind, qty = 1) {
    if (itemDef(kind)?.category === 'file') {
      this.readFile(kind, { show: false });
      this.toast('+ ' + (itemDef(kind)?.name || kind) + ' (noted)');
      return true;
    }
    const left = this.inventory.add(kind, qty);
    if (left > 0) { this.audio.uiError(); this.toast('Inventory full.'); return false; }
    this.chapter?.onItem?.(kind);
    this.audio.pickup();
    haptic('tap');
    const def = itemDef(kind);
    this.toast('+ ' + (def?.name || kind) + (qty > 1 ? ` x${qty}` : ''));
    this.stats.itemsFound += qty;
    this.refreshHUD();
    return true;
  }

  /**
   * Walk the player forward out of any door trigger volume they spawned inside.
   * Prefers the spawn's facing; falls back to the shortest escape vector.
   */
  _nudgeOffDoors(zone, pad = 0.7) {
    const p = this.player;
    if (!p || !zone?.doors) return;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (const d of zone.doors) {
        const r = d.radius + pad;
        const dx = p.x - d.x, dz = p.z - d.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= r) continue;
        // push along the way you are facing; if that lands you back on the door,
        // use the radial direction instead
        let ux = Math.sin(p.yaw), uz = Math.cos(p.yaw);
        const ahead = { x: d.x + ux * (r + 0.05), z: d.z + uz * (r + 0.05) };
        const wm = this.walk || zone.walk;
        const aheadObstructed = wm ? !wm.isWalkable(ahead.x, ahead.z, 0.35) : false;
        if (aheadObstructed || (ux * dx + uz * dz) < 0) {
          const len = dist || 1;
          ux = dx / len; uz = dz / len;
        }
        p.x = d.x + ux * (r + 0.05);
        p.z = d.z + uz * (r + 0.05);
        moved = true;
      }
      if (!moved) break;
    }
    p.applyTransform();
  }

  /* ==========================================================
     DOORS
     ========================================================== */
  async useDoor(door) {
    if (this.transitioning) return;

    /* ---- a refused door must go quiet ----
       This used to `return` on a locked door WITHOUT disarming it. The trigger
       loop re-fires on any armed door you are standing inside, every frame, so
       the LOCKED dialog was re-shown the instant after you dismissed it. CLOSE
       was working perfectly — the dialog was simply being reopened a frame
       later, forever, which is exactly what "the window is stuck" looks like.

       Disarming until the player steps back out of the radius gives at most one
       dialog per approach; the trigger re-arms as soon as they walk away. */
    if (door.lock && !door.unlocked) {
      const { key, flag } = door.lock;
      const keyMissing = !!(key && !this.inventory.has(key) && !this.scenario.flags['used_' + key]);
      const flagMissing = !!(flag && !this.scenario.flags[flag]);
      if (keyMissing || flagMissing) {
        door.armed = false;
        this.doorCooldown = Math.max(this.doorCooldown, 0.4);
      }
      if (keyMissing) {
        this.audio.uiError();
        const def = itemDef(key);
        this.ui.dialogue('LOCKED', `The door will not move.<br><br><span style="color:#8d8779">It needs the <b style="color:#e0a32a">${def?.name || key}</b>.</span>`, [{ label: 'CLOSE', value: 'x' }]);
        return;
      }
      if (flagMissing) {
        this.audio.uiError();
        const msg = {
          stairs_open: 'The basement fire door is sealed shut. It releases from the fire panel in Dispatch.',
          power_on: 'An electric lock. Its panel is dark: the building has no power.',
          hatch_open: 'A flood hatch, bolted from inside the wall. The keypad beside it controls the bolt.',
          pr_wave_clear: 'Not with them at the door — and not without Wes.',
        }[flag] || 'It will not open. Not yet.';
        this.ui.dialogue('LOCKED', msg, [{ label: 'CLOSE', value: 'x' }]);
        return;
      }
      door.unlocked = true;
    }

    /* A key that has opened its door is done: it leaves the inventory and the
       door stays open for good (every key here opens exactly one). This runs
       whenever a key-locked door is actually passed — the room may already
       have marked the door unlocked on load because the key was in the bag. */
    const usedKey = door.lock?.key;
    if (usedKey && this.inventory.has(usedKey) && !this.scenario.flags['used_' + usedKey]) {
      this.scenario.setFlag('used_' + usedKey);
      this.inventory.remove(usedKey, 1);
      this.toast(`${itemDef(usedKey)?.name || usedKey} — used, and no longer needed`);
      this.refreshHUD();
    }

    // a scripted door plays a scene instead of loading a room
    if (door.to?.cinematic) {
      door.armed = false;
      if (door.to.cinematic === 'ending') this.chapter.special(door);
      else this.prologue.special(door);
      return;
    }

    this.transitioning = true;
    this.player.state = 'interact';
    this.player.aiming = false;
    this.player.cancelKnifeSwing();
    this.player.rig.gun.visible = false;
    this.stats.doorsUsed++;
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();

    // cut to black, open the door in front of you, then cut to the new room
    const targetName = this.rooms[door.to.room]?.name || '';
    // remember the exit of the room we are leaving so the arrival spawn can be
    // nudged clear of its own trigger volume
    this.arrivedByDoor = { fromRoom: this.state.roomId, toRoom: door.to.room, spawn: door.to.spawn };
    // whoever is chasing you comes through with you
    const stalkers = this.followPlayerThroughDoor(this.state.roomId, door.to.room, door.to.spawn, door);
    await this.ui.doorTransition({ label: door.label || targetName, ms: 1500 });
    await this.loadRoom(door.to.room, door.to.spawn);
    // a direction held through the door must not walk you straight back
    // through it: ignore held keys until they are released and pressed again
    this.input.latchHeld();
    await new Promise((r) => setTimeout(r, 120));
    this.ui.hideDoor();
    await this.ui.fadeIn(280);
    this.transitioning = false;
    // you cannot be hit in the first moment of a new room: enemies need to
    // wake up, and the player needs a frame to see where they are standing
    this.player.invuln = Math.max(this.player.invuln, 1.6);
    // and nothing is allowed to already be swinging at you
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.state === 'windup' || e.state === 'attack' || e.state === 'grabbing') {
        e.state = e.aware ? 'chase' : 'idle';
        e.stateTime = 0;
      }
      e.attackCooldown = Math.max(e.attackCooldown, 0.9);
      e.grabPending = false;
      e.hasGrabbed = false;
    }
    if (stalkers > 0) {
      this.ui.subtitle(stalkers === 1
        ? 'Something follows you through.'
        : 'They follow you through.', 2600);
      this.audio.doorSlam();
    }
    if (this.scenario.flags.vaccine_taken) this.checkEndings();
    this.prologue?.onArrive(this.state.roomId);
    this.chapter?.onArrive(this.state.roomId);
  }

  /* ==========================================================
     INTERACTABLES (pedestals, vault, lockers, switches)
     ========================================================== */
  refreshPedestals() {
    const zone = this.walkZone;
    if (!zone?.pedestals) return;
    for (const p of zone.pedestals) {
      const placed = this.medallionsPlaced.has(p.medallion);
      p.medal.visible = placed;
      p.socket.material.color.setHex(placed ? 0x8a6a20 : 0x2a2318);
    }
    if (zone.crestSign) {
      zone.crestSign.visible = this.medallionsPlaced.size < 3;
    }
  }

  async usePedestal(p) {
    if (this.medallionsPlaced.has(p.medallion)) {
      this.ui.dialogue('', 'That medallion is already set.');
      return;
    }
    const kind = `${p.medallion}_medallion`;
    if (!this.inventory.has(kind)) {
      this.audio.uiError();
      this.ui.dialogue('', `The ${p.label} socket is empty.`);
      return;
    }
    this.inventory.remove(kind, 1);
    this.medallionsPlaced.add(p.medallion);
    this.scenario.medallionsPlaced = new Set(this.medallionsPlaced);
    this.audio.itemUse();
    this.audio.saveConfirm();
    this.refreshPedestals();
    this.toast(`${p.label} MEDALLION SET — ${this.medallionsPlaced.size}/3`);
    this.refreshHUD();

    if (this.medallionsPlaced.size >= 3) {
      this.scenario.setFlag('stairs_open', true);
      this.audio.doorSlam();
      this.camera.addShake(0.9);
      await this.ui.dialogue('THE CREST OPENS', `The three medallions lock together with a sound like a bolt drawing back.<br><br>
        <span style="color:#8d8779">Somewhere below the hall, the stairwell unseals. The B1 stairs in the south wall are open.</span>`,
        [{ label: 'GO', value: 'ok' }]);
      this.setObjective('The stairwell is open. Find the parking garage.');
    } else {
      this.setObjective(`Medallions set: ${this.medallionsPlaced.size}/3.`);
    }
  }

  async useVault() {
    const fl = this.scenario.flags;
    if (fl.vault_open) {
      this.ui.dialogue('ARMORY CAGE', 'The cage stands open. Whatever was inside is on the floor in front of it.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    this.audio.uiError();
    await this.ui.dialogue('ARMORY CAGE', `The armory cage is locked. Its bolt is wired to the building's fire system —<br>
      <span style="color:#8d8779">the fire panel in this room releases it.</span>`, [{ label: 'CLOSE', value: 'x' }]);
  }

  async useSwitch(it) {
    if (this.scenario.flags[it.flag]) { this.ui.dialogue('', 'The release is already thrown.'); return; }
    this.scenario.setFlag(it.flag, true);
    for (const f of it.also || []) this.scenario.setFlag(f, true);
    if (it.lampMat) it.lampMat.color.setHex(0x40d080);
    this.audio.itemUse();
    this.audio.doorSlam();
    this.camera.addShake(0.4);
    // animate the vault door open
    const v = this.walkZone?.vault;
    if (v) {
      const start = performance.now();
      const anim = () => {
        const t = Math.min(1, (performance.now() - start) / 700);
        v.door.rotation.y = -1.9 * t;
        v.door.position.x = -1.1 * t;
        v.wheel.rotation.z = t * Math.PI * 2;
        if (t < 1) requestAnimationFrame(anim);
      };
      anim();
      setTimeout(() => {
        this.addPickup('magnum_part_a', v.x, v.z + 1.0, 0.6, { key: 'vault:part' });
        this.addPickup('magnum_ammo', v.x + 0.6, v.z + 1.0, 0.6, { key: 'vault:ammo' });
      }, 500);
    }
    this.toast(`${it.label || 'RELEASE'} THROWN`);
    if (it.doneText) {
      await this.ui.dialogue(it.label || '', it.doneText, [{ label: 'OK', value: 'ok' }]);
    }
    this.chapter.onFlagChange?.();
  }

  async useLocker(it) {
    const flags = this.scenario.flags;
    if (flags[it.flag] && !it.contents?.length) { this.ui.dialogue('', 'The locker is empty.'); return; }
    if (it.code && !flags[it.flag]) {
      const entered = await this.ui.keypad({ title: it.label || 'COMBINATION', length: it.code.length });
      if (entered == null) return;
      if (entered !== it.code) {
        this.audio.uiError();
        this.toast('WRONG COMBINATION');
        return;
      }
    }
    this.scenario.setFlag(it.flag, true);
    this.audio.doorCreak(0);
    if (it.openText && !it._opened) await this.ui.dialogue(it.label || '', it.openText, [{ label: 'TAKE IT', value: 'ok' }]);
    it._opened = true;
    // hand everything over; whatever does not fit stays in the locker
    it.contents = (it.contents || []).filter((c) => !this.giveItem(c.kind, c.qty || 1));
    if (it.contents.length) this.toast('Inventory full — the rest stays in the locker.');
    this.chapter.onFlagChange?.();
  }

  /**
   * A wall keypad (the flood hatch). Some refuse input until a condition
   * holds; the right code sets the keypad's flag, which is what the door's
   * lock is waiting on.
   */
  async useKeypad(it) {
    const flags = this.scenario.flags;
    if (flags[it.flag]) { this.ui.dialogue(it.label, 'All four lights are green.', [{ label: 'CLOSE', value: 'x' }]); return; }
    if (it.requires && !flags[it.requires]) {
      this.audio.uiError();
      this.ui.dialogue(it.label, it.lockedText || 'It will not take input.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    const entered = await this.ui.keypad({ title: it.label, length: it.code.length });
    if (entered == null) return;
    if (entered !== it.code) {
      this.audio.uiError();
      this.toast('WRONG CODE');
      return;
    }
    this.scenario.setFlag(it.flag, true);
    if (it.screenMat) it.screenMat.color.setHex(0x3ad870);
    this.audio.saveConfirm();
    this.audio.doorSlam();
    this.camera.addShake(0.4);
    for (const c of it.contents || []) this.giveItem(c.kind, c.qty || 1);
    if (it.doneText) await this.ui.dialogue(it.label, it.doneText, [{ label: 'OK', value: 'ok' }]);
    // the door this keypad controls is now passable
    for (const d of this.walkZone?.doors || []) if (d.lock?.flag === it.flag) d.unlocked = true;
    this.chapter.onFlagChange?.();
  }

  /**
   * Search a drawer. Slides the front open, hands over whatever is inside, and
   * is never worth searching twice.
   */
  async searchDrawer(it) {
    if (it.searched) { this.audio.uiError(); this.ui.dialogue('', 'Already searched.'); return; }
    it.searched = true;

    // pull the faces out, one after another, so it reads as rummaging
    const faces = it.faces || [];
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      f.userData.opening = true;
      f.userData.t = 0;
      if (i === faces.length - 1) break;
      this.audio.drawerSlide && this.audio.drawerSlide();
      await new Promise((r) => setTimeout(r, 130));
    }
    if (this.audio.drawerSlide) this.audio.drawerSlide();
    else this.audio.doorCreak ? this.audio.doorCreak(0.6) : null;

    const found = [];
    for (const c of it.contents) {
      if (this.giveItem(c.kind, c.qty || 1)) found.push(c);
    }
    it.contents = [];

    if (found.length) {
      const names = found.map((c) => {
        const def = itemDef(c.kind);
        return (c.qty > 1 ? `${c.qty}× ` : '') + (def ? def.name : c.kind);
      }).join('<br>');
      await this.ui.dialogue(it.label, `You found:<br><b style="color:#d8d0bd">${names}</b>`,
        [{ label: 'TAKE', value: 'x' }]);
    } else {
      this.ui.dialogue('', 'Nothing but old receipts.');
    }
  }

  async useElevator(it) {
    if (this.scenario.flags.elevator_fixed) {
      this.audio.uiSelect();
      await this.ui.dialogue('ELEVATOR', 'The car is powered. It only runs between B1 and the parking level.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    const needs = this.scenario.character === 'leon' ? 'cord' : 'hook';
    const alt = this.scenario.character === 'leon' ? 'hook' : 'cord';
    if (this.inventory.has(needs)) {
      this.inventory.remove(needs, 1);
      this.scenario.setFlag('elevator_fixed', true);
      if (it.lampMat) it.lampMat.color.setHex(0x40d080);
      this.audio.itemUse();
      this.audio.saveConfirm();
      this.scenario.setFlag('stairs_open', true);
      await this.ui.dialogue('SHORTCUT OPEN', `You wire the car.<br><br>
        <span style="color:#8d8779">The elevator now runs straight from the parking garage to the main hall —
        a permanent shortcut through the whole west wing.</span>`, [{ label: 'GOOD', value: 'ok' }]);
      this.setObjective('Shortcut open: parking garage ↔ main hall.');
      return;
    }
    if (this.inventory.has(alt)) {
      this.audio.uiError();
      this.ui.dialogue('', 'That will not fit the coupling.');
      return;
    }
    this.audio.uiError();
    await this.ui.dialogue('ELEVATOR', this.scenario.character === 'leon'
      ? 'The car has no power. The feed cable has been cut —<br><span style="color:#8d8779">you need an extension cord.</span>'
      : 'The shutter is jammed and the car has no power.<br><span style="color:#8d8779">A lifting hook could force it.</span>',
    [{ label: 'CLOSE', value: 'x' }]);
  }

  /* ==========================================================
     COMBAT EVENTS
     ========================================================== */
  explodeBarrel(barrel) {
    if (!barrel.alive) return;
    barrel.alive = false;
    this.stats.barrelsExploded++;
    this.walkZone?.walk.removeBlocker(barrel.blocker);
    this.scene.remove(barrel.mesh);
    disposeObject(barrel.mesh);

    const { x, z } = barrel;
    this.audio.explosion(0);
    this.camera.addShake(1.3);
    this.fx.flashPool.flash(x, 0.8, z, { color: 0xffaa44, size: 3.0, life: 0.2 });
    this.fx.smoke.burst(x, 0.7, z, 18, { scale: 1.4, life: 2.0, color: 0x3a3430, opacity: 0.6, vy: 1.8, spread: 1.2 });
    this.fx.smoke.burst(x, 0.5, z, 12, { scale: 1.0, life: 1.2, color: 0xff8844, opacity: 0.8, vy: 1.6, spread: 1.0, additive: true });

    const fl = new THREE.PointLight(0xffa040, 12, 14, 2);
    fl.position.set(x, 1.2, z);
    this.scene.add(fl);
    const start = performance.now();
    const fadeLight = () => {
      const t = (performance.now() - start) / 420;
      if (t >= 1) { this.scene.remove(fl); fl.dispose(); return; }
      fl.intensity = 12 * (1 - t);
      requestAnimationFrame(fadeLight);
    };
    fadeLight();

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.sqrt(dist2(x, z, e.x, e.z));
      if (d < barrel.explodeRadius) {
        const falloff = 1 - d / barrel.explodeRadius;
        e.damage(barrel.damage * (0.4 + falloff), { type: 'fire', dir: Math.atan2(e.x - x, e.z - z), knockback: 1.2 });
        e.burn = Math.max(e.burn, 2.2);
      }
    }
    const pd = Math.sqrt(dist2(x, z, this.player.x, this.player.z));
    if (pd < barrel.explodeRadius) this.player.damage(barrel.damage * 0.55 * (1 - pd / barrel.explodeRadius));
    for (const b of this.walkZone?.barrels || []) {
      if (b.alive && dist2(x, z, b.x, b.z) < 9) setTimeout(() => this.explodeBarrel(b), 130 + Math.random() * 120);
    }
    this.spawnHazardPatch(x, z, 'fire', 4.5);
    this.emitNoise(x, z, 1.0, 30);
    this.noise(x, z, 22);
  }

  spawnHazardPatch(x, z, type, duration = 3) {
    const color = type === 'fire' ? 0xff6622 : 0x9aff44;
    const geo = new THREE.CircleGeometry(1.5, 10);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 0.03, z);
    this.scene.add(mesh);
    this.hazardPatches.push({ x, z, type, time: 0, duration, mesh, mat });
  }

  onEnemyKilled(enemy, opts = {}) {
    this.stats.kills++;
    this.player.stamina = Math.min(this.player.maxStamina, this.player.stamina + 12);
    this.audio.hitFlesh(0);
    if (enemy.deathKey) this.enemiesDead.add(enemy.deathKey);

    if (enemy.isBoss) {
      this.stats.bossKills++;
      this.scenario.recordBossKill(enemy.bossKind);
      this.camera.addShake(1.6);
      this.audio.bossRoar(0, 1);
      for (let i = 0; i < 16; i++) {
        this.fx.smoke.spawn(enemy.x, 1.0 + Math.random() * 1.5, enemy.z, { scale: 1.2, life: 1.8, color: 0x2a2622, opacity: 0.55, vy: 1.4, spread: 1.0 });
      }
      this.ui.subtitle('It stops moving. The building gets very quiet.', 3400);
      this.setObjective('It is down. Keep moving.');
      this.addPickup('first_aid', enemy.x + 0.5, enemy.z, 0.1, { key: `boss:${enemy.bossKind}` });
      this.addPickup('magnum_ammo', enemy.x - 0.5, enemy.z, 0.1, { key: `bossa:${enemy.bossKind}` });
    } else if (enemy.type === 'zombie') {
      // The body stays in the room. Some of them are only resting: `riseAt`
      // (set in kill()) makes the corpse twitch and then stand up on its own.
      if (enemy.riseAt != null) {
        this.bodies.push({ enemy, kind: 'riser' });
      } else {
        this.bodies.push({ enemy, kind: 'corpse' });
      }
      if (Math.random() < 0.22) {
        const kind = DROP_TABLE[Math.floor(Math.random() * DROP_TABLE.length)];
        this.addPickup(kind, enemy.x + 0.2, enemy.z + 0.2, 0.05, {});
      }
    } else if (Math.random() < 0.22) {
      const kind = DROP_TABLE[Math.floor(Math.random() * DROP_TABLE.length)];
      this.addPickup(kind, enemy.x + 0.2, enemy.z + 0.2, 0.05, {});
    }
  }

  /**
   * While you are dead on the floor the room does not stop: enemies keep
   * shuffling, blood keeps pooling and the HUD keeps ticking — which is what
   * lets the pulse flatline and then read NEGATIVE once the body turns.
   */
  _deadStep(dt) {
    const p = this.player;
    // teardown can leave us without a player or an enemy list for a frame
    if (!p) return;

    /* ---- the horde eats the body ---- */
    if (p.state === 'dead' && !p.hasTurned && !p.turning) this._convergeOnBody(dt, p);

    for (const e of this.enemies || []) {
      if (!e.alive && !e.downed) { e.updateDead(dt); continue; }
      // a corpse on the floor is not something anything can be aware of
      if (p.state === 'dead' && !p.hasTurned) { e.aware = false; }
      e.update(dt, p, this.walk);
    }
    this.blood?.update(dt);
    for (const pr of this.projectiles || []) pr.update(dt);
    this.fx.smoke.update(dt);
    this.fx.shells.update(dt);
    this.tickOffscreenRoster(dt);

    /* The retry card STAYS UP after the body turns.
       Being a zombie is not a second chance to play — the run is over the moment
       you died, and the card is how you get out. It used to close itself when the
       turn finished, which stranded the player with no way back to a title screen
       short of pressing keys they had no reason to know about. */
    if (this.ui.modalOpen && this.deathMenuOffered && !p.hasTurned) {
      // (nothing to do; kept for clarity)
    }

    // bring the card up on its own, and keep bringing it back if dismissed —
    // including after turning
    if ((p.state === 'dead' || p.hasTurned) && !this.ui.modalOpen && !this.transitioning) {
      this.deathMenuTimer = (this.deathMenuTimer ?? 0) + dt;
      // after turning it comes back a little slower, so you get a moment to
      // watch the body get up before the card slides in
      const wait = this.player.hasTurned ? 3.0 : (this.deathMenuAt ?? 3.2);
      if (this.deathMenuTimer > wait) {
        this.deathMenuTimer = 0;
        this.offerDeathMenu();
      }
    }

    this.ui.refresh();
  }

  /**
   * Zombies converge on the body you left on the floor and start eating it
   * WITHOUT standing up first. They walk to it, kneel, and work on the corpse
   * where it lies — the body is already prone, so `enemyAI.feedOnPlayer()` aims
   * the head and arms down at it instead of spawning a prop and hauling the
   * zombie upright over it.
   */
  _convergeOnBody(dt, p) {
    let eaters = 0;
    for (const e of this.enemies) {
      if (!e.alive || e.downed) continue;
      if (e.type !== 'zombie' || e.isBoss) continue;
      if (e.feedingPlayer) { eaters++; continue; }
      /* A zombie that has finished with the body — or that was never close
         enough to care — must not be dragged back. Without this the "gets bored
         and wanders off" behaviour is undone the very next frame, because this
         loop walks anything within 9 m back onto the corpse. */
      if (e.corpseDone) continue;

      const d = Math.hypot(e.x - p.x, e.z - p.z);
      // let a couple of them feed; the rest just stand over the body
      if (d < 1.15 && eaters < 3) {
        if (e.feedOnPlayer(p)) eaters++;
        continue;
      }
      if (d > 1.15 && d < 9) {
        // walk toward the body, not toward the nearest live player
        e.targetYaw = Math.atan2(p.x - e.x, p.z - e.z);
        e.yaw = e.targetYaw;
        const step = Math.min(0.85, d - 0.95);
        if (step > 0) {
          const r = this.walk.move(e.x, e.z,
            Math.sin(e.targetYaw) * step * dt * 1.4,
            Math.cos(e.targetYaw) * step * dt * 1.4, e.hitRadius * 0.9);
          e.x = r.x; e.z = r.z;
        }
        // the shambling gait, so they are visibly walking over to you
        e.animate(dt, 0);
        e.model.root.position.set(e.x, 0, e.z);
      } else if (d >= 9) {
        // too far to have noticed; go through a door instead
        e.state = e.state === 'feed' ? 'wander' : e.state;
        /* and it is not coming back for this one — otherwise every increase in
           distance is undone as soon as it wanders within 9 m again */
        e.corpseDone = true;
      }
    }
  }

  /* projectile weapons (spark shot / flame rounds) */
  spawnProjectile({ x, z, y = 1.0, yaw, speed = 14, range = 12, damage = 20, type = 'spark', splash = 1.6 }) {
    const geo = new THREE.SphereGeometry(0.12, 6, 5);
    const col = type === 'flame' ? 0xff7722 : 0x8fd8ff;
    const mat = new THREE.MeshBasicMaterial({ color: col });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      color: col, map: this.glowTex, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    halo.scale.setScalar(0.95);
    mesh.add(halo);
    this.scene.add(mesh);

    const proj = {
      x, z, y, yaw, speed, range, damage, type, splash, alive: true, travelled: 0, mesh,
      update: (dt) => {
        if (!proj.alive) return;
        const step = proj.speed * dt;
        proj.x += Math.sin(proj.yaw) * step;
        proj.z += Math.cos(proj.yaw) * step;
        proj.travelled += step;
        mesh.position.set(proj.x, proj.y, proj.z);
        this.fx.flashPool.flash(proj.x, proj.y, proj.z, { color: col, size: 0.5, life: 0.09 });

        let hit = proj.travelled >= proj.range || !this.walk || !this.walk.isWalkable(proj.x, proj.z, 0);
        if (!hit) {
          for (const e of this.enemies) {
            if (!e.alive) continue;
            if (dist2(proj.x, proj.z, e.x, e.z) < 0.55 * 0.55) { hit = true; break; }
          }
        }
        if (hit) {
          proj.alive = false;
          this.scene.remove(mesh); disposeObject(mesh);
          this.fx.flashPool.flash(proj.x, proj.y, proj.z, { color: col, size: 2.0, life: 0.22 });
          this.audio.explosion(0);
          this.camera.addShake(0.45);
          this.emitNoise(proj.x, proj.z, 0.9, 22);
          for (const e of this.enemies) {
            if (!e.alive) continue;
            const d = Math.sqrt(dist2(proj.x, proj.z, e.x, e.z));
            if (d < proj.splash) e.damage(proj.damage * (1 - d / proj.splash), { type: proj.type, source: 'player' });
          }
          const i = this.projectiles.indexOf(proj);
          if (i >= 0) this.projectiles.splice(i, 1);
        }
      },
    };
    (this.projectiles = this.projectiles || []).push(proj);
    return proj;
  }

  /** additive halo material that is safe with or without a map */
  haloMat(color, opacity = 0.8) {
    const mat = this.renderer.glow({ color, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
    if (this.glowTex) mat.map = this.glowTex;
    return mat;
  }

  removeEnemy(e) {
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    this.scene.remove(e.model.root);
  }

  /**
   * You died. The old behaviour threw a RETRY/TITLE modal up 0.9 s later, which
   * meant the body turned into a zombie behind a dialog box that nobody ever
   * saw. Now the game keeps running: the corpse lies on the floor, the pulse
   * flatlines, and if you leave it alone it gets back up with a negative pulse.
   * The retry/title cards only appear if you press a key to ask for them.
   */
  onPlayerDeath() {
    if (this.endingShown) return;
    this.endingShown = true;
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();
    this.audio._tone({ freq: 90, to: 30, dur: 2.2, type: 'sawtooth', gain: 0.3, bus: 'music' });
    this.ui.subtitle('You are down. Wait, and see what gets up — or press ESC for the menu.', 6000);
    this.deathMenuOffered = false;
    /* RETRY has to be reachable without knowing a magic key. The card appears
       on its own a few seconds after you drop — late enough that you see the
       body fall and the pulse flatline first, early enough that nobody sits
       there wondering how to get out. Dismissing it leaves you on the floor and
       it comes back, so it can never become unreachable. */
    this.deathMenuAt = 3.2;
    this.deathMenuTimer = 0;
  }

  /** the small menu you can ask for after dying; it no longer steals the turn */
  offerDeathMenu() {
    if (this.deathMenuOffered) return;
    this.deathMenuTimer = 0;
    this.deathMenuOffered = true;
    const ctx = {
      charName: this.scenario.char.name,
      kills: this.stats.kills,
      damageTaken: this.stats.damageTaken,
      hint: 'Typewriters: Main Lobby, Photo Lab (west hall), Motor Pool (B1).',
    };
    this.ui.modal(ENDINGS.dead.title, ENDINGS.dead.text(ctx).replace(/\n/g, '<br>'), [
      { label: 'RETRY ROOM', value: 'retry' },
      { label: 'TITLE', value: 'title' },
    ], { deathCard: true }).then((v) => {
      this.deathMenuOffered = false;
      if (v === 'retry') this.retryRoom();
      else if (v === 'title') this.toTitle();
      // dismissed with ESC: back to lying on the floor, the turn continues
    });
  }


  retryRoom() {
    const p = this.player;
    p.hp = p.maxHp;
    p.poisoned = false;
    p.state = 'idle';
    p.stamina = p.maxStamina;
    p.aiming = false;
    /* A retry is a clean slate. This used to leave `hasTurned` set, so pressing
       RETRY after dying respawned you still a zombie — green, wandering, and
       unable to pick anything up. Everything the turn did has to be undone. */
    p.hasTurned = false;
    p.turning = false;
    p.turnTimer = 0;
    p.turnDelay = null;
    p.deadTimer = 0;
    p._deadClamped = false;
    p.wanderTarget = null;
    p.cancelKnifeSwing();
    p.rig.rig.rotation.set(0, 0, 0);
    p.rig.rig.position.set(0, 0, 0);
    p.rig.armL.rotation.set(0, 0, 0);
    p.rig.armR.rotation.set(0, 0, 0);
    p.rig.legL.rotation.set(0, 0, 0);
    p.rig.legR.rotation.set(0, 0, 0);
    p.rig.head.rotation.set(0, 0, 0);
    p.restoreHumanLook();
    p.rig.gun.visible = false;
    if (p.rig.spot) p.rig.spot.intensity = 0.0;
    // and the death bookkeeping that goes with it
    this.endingShown = false;
    this.deathMenuOffered = false;
    this.deathMenuTimer = 0;
    this.audio.stopAmbience();
    this.audio.startAmbience(this.rooms[this.state.roomId]?.ambience || 'hall');
    // mercy kit
    this.inventory.add('handgun_ammo', 1);
    if (!this.inventory.has('green_herb')) this.inventory.add('green_herb', 1);
    this.player.clip = Math.min(this.player.weapon.clip, this.player.clip + 8);
    this.loadRoom(this.state.roomId, null, {});
    this.ui.fadeIn(400);
    this.refreshHUD();
  }

  toTitle() {
    this.prologue?.reset();
    this.chapter?.reset();
    this.disposeRoom();
    this.running = false;
    this.ui.showHUD(false);
    this.ui.showTitle(true);
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();
    this.endingShown = false;
  }

  /* ==========================================================
     ENDINGS + ZAPPING
     ========================================================== */
  checkEndings() {
    if (this.endingShown) return;
    if (!this.scenario.flags.vaccine_taken) return;
    if (this.state.roomId !== 'lab') return;
    this.finishRun('true_escape');
  }

  finishRun(endingId) {
    if (this.endingShown) return;
    this.endingShown = true;
    this.running = false;
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();
    this.audio.saveConfirm();

    const meta = SaveSystem.meta();
    const otherScenario = this.scenario.scenario === 'a' ? 'b' : 'a';
    const otherKey = `${this.scenario.character}_${otherScenario}`;
    const thisKey = `${this.scenario.character}_${this.scenario.scenario}`;
    const bothCleared = !!(meta.clears?.[otherKey] || meta.clears?.[`${this.otherChar()}_${otherScenario}`]);

    // pick the ending flavour
    let eid = endingId;
    if (eid === 'true_escape' && !bothCleared) eid = 'solo_escape';
    const ending = ENDINGS[eid] || ENDINGS.solo_escape;

    SaveSystem.recordClear(this.scenario.character, this.scenario.scenario, this.playTime, eid);
    this.scenario.completed = true;
    this.scenario.endingId = eid;

    // ---- THE ZAP: persist carryover for the other route ----
    const stash = this.itemBox.items.map((i) => ({ kind: i.kind, qty: i.qty }));
    SaveSystem.writeZap(this.scenario, {
      stash,
      medallions: [...this.medallionsPlaced],
      endingId: eid,
    });

    const ctx = {
      charName: this.scenario.char.name,
      aName: this.scenario.scenario === 'a' ? this.scenario.char.name : this.otherCharName(),
      bName: this.scenario.scenario === 'b' ? this.scenario.char.name : this.otherCharName(),
      kills: this.stats.kills,
      damageTaken: this.stats.damageTaken,
    };

    const summary = `
      <div style="margin-top:14px;border-top:1px solid rgba(216,208,189,.18);padding-top:12px;font-size:11px;color:#8d8779;line-height:1.9">
        ${this.scenario.char.name} · ${SCENARIOS[this.scenario.scenario].label.toUpperCase()}<br>
        TIME ${fmtPlay(this.playTime)} · KILLS ${this.stats.kills} · BOSSES ${this.stats.bossKills}<br>
        DAMAGE ${Math.round(this.stats.damageTaken)} · ITEMS ${this.stats.itemsFound} · SAVES ${this.stats.savesUsed}
      </div>
      <div style="margin-top:12px;padding:10px;border-left:2px solid #e0a32a;background:rgba(224,163,42,.06);font-size:10px;color:#a89a72;line-height:1.8">
        <b style="color:#e0a32a">ZAPPING SYSTEM</b><br>
        Your world state has been carried over. Doors you opened, switches you threw,
        containers you emptied and bosses you killed will stay that way —
        and ${stash.length} item${stash.length === 1 ? '' : 's'} left in the Item Box will be waiting.
      </div>`;

    setTimeout(() => {
      this.ui.modal(ending.title, ending.text(ctx).replace(/\n/g, '<br>') + summary, [
        { label: `PLAY ${this.otherCharName().split(' ')[0]} — SCENARIO B`, value: 'zap' },
        { label: 'TITLE', value: 'title' },
      ]).then((v) => {
        this.endingShown = false;
        if (v === 'zap') this.offerZapRun();
        else this.toTitle();
      });
    }, 600);
  }

  otherChar() { return this.scenario.character === 'leon' ? 'claire' : 'leon'; }
  otherCharName() { return CHARACTERS[this.otherChar()].name; }

  /** start the handoff run using the persisted zap state */
  offerZapRun() {
    const zap = SaveSystem.readZap();
    const char = this.otherChar();
    this.ui.showTitle(false);
    this.startRun({ character: char, scenario: 'b', difficulty: this.difficulty.id, carryover: true });
    this.loadRoom('main_hall', null, {}).then(() => {
      this.ui.fadeIn(500);
      const placed = this.medallionsPlaced.size;
      this.ui.subtitle(
        placed >= 3
          ? 'The medallions are already set. This building remembers the last one through it.'
          : 'Someone else came through here first. The doors are already open.',
        5200
      );
      this.setObjective(placed >= 3 ? 'The hall passage is already open. Go down.' : 'Three medallions. Two of them are still out there.');
    });
  }

  /* ==========================================================
     ITEM USE
     ========================================================== */
  useItem(uid) {
    const inv = this.inventory;
    const it = inv.items.find((i) => i.uid === uid);
    if (!it) return { ok: false };
    const def = itemDef(it.kind);

    if (def.category === 'herb') {
      if (this.player.hp >= this.player.maxHp && !this.player.poisoned && !def.cures) {
        return { ok: false, msg: 'You are not injured enough.' };
      }
      if (def.heals > 0) this.player.heal(def.heals);
      if (def.cures && this.player.poisoned) { this.player.poisoned = false; this.toast('Poison cleared.'); }
      inv.removeUid(uid, 1);
      this.audio.heal();
      this.toast(`${def.name} — ${this.player.condition}`);
      this.refreshHUD();
      return { ok: true };
    }
    if (def.category === 'file') {
      this.ui.dialogue(def.name, def.desc, [{ label: 'CLOSE', value: 'ok' }]);
      return { ok: true };
    }
    if (def.category === 'medallion') {
      this.ui.dialogue(def.name, `${def.desc}<br><br><span style="color:#8d8779">Use it on the matching pedestal in the Main Hall.</span>`, [{ label: 'CLOSE', value: 'ok' }]);
      return { ok: true };
    }
    if (def.category === 'key' || def.category === 'quest') {
      this.ui.dialogue(def.name, def.desc, [{ label: 'CLOSE', value: 'ok' }]);
      return { ok: true };
    }
    if (def.category === 'save') { this.toast('Ink ribbons are used at typewriters.'); return { ok: false }; }
    if (def.category === 'weapon') {
      inv.equip(uid);
      this.player.equipWeapon(def.weapon);
      this.audio.uiSelect();
      this.refreshHUD();
      return { ok: true };
    }
    if (def.category === 'ammo') {
      const w = this.player.weapon;
      if (w.ammo && w.ammo.includes(def.ammoType)) { this.player.startReload(); return { ok: true }; }
      this.toast('No compatible weapon equipped.');
      return { ok: false };
    }
    this.toast('Nothing happens.');
    return { ok: false };
  }

  refreshHUD() { this.player?.refreshFromInventory?.(); this.ui.refresh(); }
  toast(m, ms) { this.ui.toast(m, ms); }
  modal(t, b, a) { return this.ui.dialogue(t, b, a); }
  flashMessage(t) { this.ui.subtitle(t, 2200); }
  hurtFlash() { this.ui.hurtFlash(); }
  get voiceWho() {
    const c = this.scenario?.character;
    return c === 'claire' || c === 'hale' ? c : 'leon';
  }
  setObjective(t) { this.objective = t; this.ui.refresh(); }

  /* ==========================================================
     LOOP
     ========================================================== */
  start() {
    this.running = false;
    this.lastTime = performance.now();
    const loop = (t) => {
      requestAnimationFrame(loop);
      const rawDt = Math.min(0.05, (t - this.lastTime) / 1000);
      this.lastTime = t;
      this._fpsAcc += rawDt; this._fpsFrames++;
      if (this._fpsAcc > 0.5) { this.fps = this._fpsFrames / this._fpsAcc; this._fpsAcc = 0; this._fpsFrames = 0; }
      try { this.update(rawDt); } catch (e) { console.error(e); }
      this.renderer.render(this.scene, this.camera.camera, rawDt);
    };
    requestAnimationFrame(loop);
  }

  uiBlocking() {
    return this.ui.modalOpen || this.inventoryUI.open || this.transitioning || !this.running || this.ui.titleOpen;
  }

  /** slide any opened drawer faces out; cheap, only runs while opening */
  updateDrawers(dt) {
    const drawers = this.walkZone?.interactables;
    if (!drawers) return;
    for (const it of drawers) {
      if (it.type !== 'drawer' || !it.faces) continue;
      for (const f of it.faces) {
        if (!f.userData.opening) continue;
        f.userData.t = Math.min(1, (f.userData.t || 0) + dt / 0.22);
        const e = 1 - (1 - f.userData.t) * (1 - f.userData.t);   // ease-out
        f.position.z = f.userData.closedZ +
          (f.userData.openZ - f.userData.closedZ) * e;
        if (f.userData.t >= 1) f.userData.opening = false;
      }
    }
  }

  update(dt) {
    this.clockT += dt;
    this.updateDrawers(dt);

    // decay noise events
    for (let i = this.noiseEvents.length - 1; i >= 0; i--) {
      const n = this.noiseEvents[i];
      n.life -= dt;
      if (n.life <= 0) this.noiseEvents.splice(i, 1);
    }

    if (!this.running || !this.player || this.player.state === 'dead') {
      this.walkZone?.update(dt, this.camera.camera, this.clockT);
      this.fx.smoke.update(dt);
      this.fx.flashPool.update(dt);
      this.player?.animate?.(dt, 0);
      // the world keeps breathing around the body
      this._deadStep(dt);
      this.camera.update(this.player?.position || new THREE.Vector3(), dt);
      return;
    }

    /* ---- cutscene: the director drives the camera, the world is frozen ---- */
    if (this.cine.active) {
      this.cine.update(dt);
      this.walkZone?.update(dt, this.camera.camera, this.clockT);
      this.fx.smoke.update(dt);
      this.fx.flashPool.update(dt);
      this.blood?.update(dt);
      this.player?.animate?.(dt, 0);
      this.input.endFrame();
      return;
    }

    /* The death card is translucent and sits at the bottom while a zombie
       shambles around behind it. Blocking the whole update here is what made
       the game look frozen the moment you turned — the body stopped dead and
       nothing in the room moved. Input is still swallowed, but the world runs. */
    if (this.ui.modalOpen) {
      this.input.endFrame();
      if (this.player?.hasTurned) {
        this.player.updateWander(dt);
        this._worldStep(dt, { playerDriven: false });
        this.ui.refresh();
      }
      return;
    }

    /* ---- the panel is a window, not a pause ----
       RE-style menus used to be a safe room. Here the world keeps running behind
       the panel so reading your inventory is a risk — that is the paranoia. */
    if (this.inventoryUI.open) {
      this.inventoryUI.handleKey(this.input);
      // the character stands still, but enemies, hazards and the room keep living
      this.player.animate(dt, 0);
      this.player.aiming = false;
      this._worldStep(dt, { playerDriven: false });
      this.ui.refresh();
      this.input.endFrame();
      return;
    }

    if (this.ui.typeCardOpen) {
      this.ui.refresh();
      this._worldStep(dt, { playerDriven: false });
      if (this.input.take('cancel') || this.input.take('pause') || this.input.take('interact')) {
        this.ui.closeTypewriterCard();
      }
      this.input.endFrame();
      return;
    }

    if (this.input.take('inventory')) {
      if (!this.transitioning) { this.inventoryUI.show('inventory'); this.audio.uiSelect(); }
      this.player.aiming = false;
    }
    if (this.input.take('pause') || this.input.take('cancel')) { this.togglePause(); return; }

    if (this.debug.visible) { this.input.endFrame(); return; }

    /* A door transition cuts to black and swaps the room underneath. The player
       object still holds the OLD room's coordinates until loadRoom() runs, so
       stepping the world during the transition meant the freshly spawned
       enemies of the NEW room were placed relative to a player standing in a
       different room — they attacked empty air, and the moment the room loaded
       those already-connecting hits landed on you. Nothing moves while the
       screen is black. */
    if (this.transitioning) {
      this.ui.refresh();
      this.input.endFrame();
      return;
    }

    const p = this.player;
    /* A turned survivor is not player-controlled any more: the body shambles
       itself around the room and ignores the keyboard entirely. */
    if (p.hasTurned && p.state !== 'dead') p.updateWander(dt);
    else p.update(dt, this.input, this.walk);
    this.playTime += dt * 1000;

    if (this._lastPos) {
      const d = Math.hypot(p.x - this._lastPos.x, p.z - this._lastPos.z);
      if (d < 1) this.stats.distance += d;
    }
    this._lastPos = { x: p.x, z: p.z };

    this._worldStep(dt, { playerDriven: true });
    this.prologue.update(dt);
    this.chapter.update(dt);
    this.ui.refresh();
    this.input.endFrame();
  }

  /** everything that keeps happening whether or not the player is in control:
   *  enemies, hazards, projectiles, pickups, effects, camera. */
  _worldStep(dt, { playerDriven = true } = {}) {
    const p = this.player;

    /* If you have turned, you are one of them and they leave you alone: no
       chasing, no grabbing, no biting. Without this the horde kept circling a
       body that was already a zombie and attacking it, which is the one thing
       that makes no sense in the fiction. */
    const playerIsOneOfThem = !!p.hasTurned;
    if (playerIsOneOfThem && p.grabbedBy) {
      // anything that was holding you lets go
      p.grabbedBy.grabState = null;
      p.grabbedBy.state = 'wander';
      p.grabbedBy.hasGrabbed = false;
      p.grabbedBy = null;
    }

    this.updateMorganCollapse(dt);
    // enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.morganCollapsing) continue;
      if (playerIsOneOfThem) {
        e.aware = false;
        if (e.state === 'chase' || e.state === 'windup' || e.state === 'attack' ||
            e.state === 'grabbing' || e.state === 'stagger') {
          e.state = 'wander';
          e.stateTime = 0;
        }
        e.grabPending = false;
        e.hasGrabbed = false;
        e.attackCooldown = 1.5;
      }
      if (p.grabbedBy === e) {
        // the holder is driving the pair; it must not run its own chase logic
        if (e.state !== 'grabbing') e.state = 'grabbing';
        e.update(dt, p, this.walk);
        continue;
      }
      e.update(dt, p, this.walk);
    }

    // hazards
    for (let i = this.hazardPatches.length - 1; i >= 0; i--) {
      const h = this.hazardPatches[i];
      h.time += dt;
      const t = h.time / h.duration;
      if (t >= 1) {
        this.scene.remove(h.mesh); disposeObject(h.mesh);
        this.hazardPatches.splice(i, 1);
        continue;
      }
      h.mat.opacity = 0.42 * (1 - t);
      h.mesh.scale.setScalar(0.85 + Math.sin(h.time * 4) * 0.06);
      if (h.time % 0.5 < dt) {
        for (const e of this.enemies) {
          if (e.alive && dist2(h.x, h.z, e.x, e.z) < 2.1) e.damage(h.type === 'fire' ? 5 : 4, { type: h.type, silent: true, noStagger: true });
        }
        if (dist2(h.x, h.z, p.x, p.z) < 2.1) p.damage(h.type === 'fire' ? 7 : 5, { noStagger: true });
      }
    }

    // projectiles
    for (const pr of this.projectiles || []) pr.update(dt);

    // pickups
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.bob += dt * 2.2;
      pk.mesh.position.y = pk.y + Math.sin(pk.bob) * 0.07;
      pk.mesh.userData.spin.rotation.y += dt * 1.7;
      pk.mesh.userData.spin.rotation.x += dt * 0.6;
      pk.mesh.userData.ring.rotation.z += dt * 0.5;
      if (dist2(pk.x, pk.z, p.x, p.z) < 0.72 * 0.72) {
        if (itemDef(pk.kind)?.category === 'file') {
          if (pk.key) this.takenItems.add(pk.key);
          this.scene.remove(pk.mesh); disposeObject(pk.mesh);
          this.pickups.splice(i, 1);
          this.readFile(pk.kind);
          continue;
        }
        if (!this.inventory.canFit(pk.kind, 1)) {
          const now = performance.now();
          if (!this._fullToastAt || now - this._fullToastAt > 3500) {
            this._fullToastAt = now;
            this.toast('Inventory full — leave something in an item box (Main Lobby, Photo Lab).');
          }
        }
        if (this.inventory.canFit(pk.kind, 1)) {
          this.inventory.add(pk.kind, 1);
          this.chapter?.onItem?.(pk.kind);
          this.audio.pickup();
          haptic('tap');
          this.toast('+ ' + (itemDef(pk.kind)?.name || pk.kind));
          this.stats.itemsFound++;
          if (pk.key) this.takenItems.add(pk.key);
          this.scene.remove(pk.mesh); disposeObject(pk.mesh);
          this.pickups.splice(i, 1);
          this.refreshHUD();
        }
      }
    }

    this.tickOffscreenRoster(dt);
    this.updateInteractions(dt);
    this.walkZone?.update(dt, this.camera.camera, this.clockT);
    this.camera.update(p.position, dt);
    this.camFill.position.copy(this.camera.camera.position).lerp(new THREE.Vector3(p.x, 1.6, p.z), 0.55);
    this.fx.smoke.update(dt);
    this.fx.flashPool.update(dt);
    this.fx.shells.update(dt);
    this.blood?.update(dt);

    // threat-driven audio/grade
    let nearest = 99;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      nearest = Math.min(nearest, Math.hypot(e.x - p.x, e.z - p.z));
    }
    const threat = clamp(1 - nearest / 14, 0, 1);
    this.audio.setAmbienceIntensity(threat);
    // when you stop moving the room tone opens up
    const moving = Math.abs(p.vx) + Math.abs(p.vz) > 0.05 || p.state === 'run' || p.state === 'walk';
    this._still = clamp((this._still ?? 0) + (moving ? -dt * 2 : dt * 1.2), 0, 1);
    this.audio.setStillness?.(this._still);
    this.renderer.setDamage(clamp((1 - p.hp / p.maxHp) * 0.34, 0, 0.34));
    if (threat > 0.75 && p.hp < 45) this.audio.heartbeat(threat * 0.8);

    this.ui.refresh();
    this.input.endFrame();
  }

  updateInteractions(dt) {
    const p = this.player;
    if (this.doorCooldown > 0) this.doorCooldown -= dt;
    if (this.transitioning) { this.ui.setPrompt(''); return; }
    const zone = this.walkZone;
    if (!zone) return;

    // doors by proximity.
    // Each door must be "armed": you have to stand outside its radius at least
    // once after arriving. Without this, spawning on a doorway re-triggered the
    // transition as soon as the cooldown lapsed, ping-ponging between two rooms.
    for (const d of zone.doors) {
      const inside = dist2(d.x, d.z, p.x, p.z) < d.radius * d.radius;
      if (!inside) { d.armed = true; continue; }
      if (d.armed === undefined) d.armed = false;
    }
    /* Never raise a door dialog on top of one that is already open. The
       disarm above is what actually fixes the stuck LOCKED window, but this is
       the belt to that braces: whatever reason a door has to keep firing, it
       cannot stack dialogs. */
    if (this.doorCooldown <= 0 && !this.ui.modalOpen) {
      for (const d of zone.doors) {
        if (d.armed && dist2(d.x, d.z, p.x, p.z) < d.radius * d.radius) { this.useDoor(d); return; }
      }
    }

    // promptable things
    this.atTypewriter = false;
    this.atItemBox = false;
    let prompt = null;
    let action = null;

    for (const it of zone.itemProps) {
      if (dist2(it.x, it.z, p.x, p.z) > it.radius * it.radius) continue;
      if (it.type === 'typewriter') { this.atTypewriter = true; prompt = '[E] TYPEWRITER — save progress'; action = () => this.ui.openTypewriterCard(this); }
      else if (it.type === 'itembox') { this.atItemBox = true; prompt = '[E] ITEM BOX — store & retrieve'; action = () => { this.audio.uiSelect(); this.inventoryUI.show('box'); }; }
    }

    // pedestals
    for (const ped of zone.pedestals || []) {
      if (dist2(ped.x, ped.z, p.x, p.z) > 1.5 * 1.5) continue;
      const placed = this.medallionsPlaced.has(ped.medallion);
      prompt = placed ? `[E] ${ped.label} MEDALLION — already set` : `[E] SET THE ${ped.label} MEDALLION`;
      action = () => this.usePedestal(ped);
    }

    /* vault / switch / locker / elevator / drawer.
       When two things overlap, the NEAREST wins — otherwise a chest behind you
       steals the prompt from the one you are standing at. */
    const near = (zone.interactables || [])
      .filter((it) => dist2(it.x, it.z, p.x, p.z) <= it.radius * it.radius)
      .sort((a, b) => dist2(a.x, a.z, p.x, p.z) - dist2(b.x, b.z, p.x, p.z));
    for (const it of near) {
      const done = it.flag && this.scenario.flags[it.flag];
      if (it.type === 'vault') { prompt = done ? '[E] ARMORY CAGE — open' : '[E] ARMORY CAGE — locked'; action = () => this.useVault(); }
      else if (it.type === 'switch') { prompt = done ? `[E] ${it.label} — released` : `[E] USE THE ${it.label}`; action = () => this.useSwitch(it); }
      else if (it.type === 'locker') {
        const empty = done && !it.contents?.length;
        prompt = empty ? `[E] ${it.label} — empty` : (it.code && !done ? `[E] ${it.label} — combination lock` : `[E] OPEN ${it.label}`);
        action = () => this.useLocker(it);
      }
      else if (it.type === 'keypad') { prompt = done ? `[E] ${it.label} — open` : `[E] ${it.label}`; action = () => this.useKeypad(it); }
      else if (it.type === 'generator' || it.type === 'radio') {
        prompt = this.chapter.promptFor(it);
        action = () => this.chapter.interact(it);
      }
      else if (it.type === 'drawer') {
        /* No glow, no marker. You only learn a drawer exists by standing
           next to it. Searching is one-way: once you have been through it, it
           says empty and stays empty. */
        prompt = it.searched ? `[E] ${it.label} — empty` : `[E] SEARCH THE ${it.label}`;
        action = () => this.searchDrawer(it);
      }
      else if (it.type === 'elevator') { prompt = done ? '[E] ELEVATOR — powered' : '[E] ELEVATOR — no power'; action = () => this.useElevator(it); }
    }

    const guide = (zone.guideNpcs || []).find(npc => !npc.dying && dist2(npc.x, npc.z, p.x, p.z) <= npc.radius * npc.radius);
    if (guide) {
      prompt = '[E] TALK TO SGT. PRUITT';
      action = () => this.talkToGuide();
    }
    this.ui.setPrompt(prompt || '');
    if (prompt && this.input.take('interact')) action();
    else if (this.atItemBox && this.input.take('itembox')) { this.audio.uiSelect(); this.inventoryUI.show('box'); }
  }

  removeGuide(npc) {
    if (!npc) return;
    npc.figure.root.visible = false;
    npc.marker.visible = false;
    npc.dying = true;
    this.walkZone.walk.removeBlocker(npc.blocker);
  }

  spawnMorganZombie(npc, collapsing = true) {
    if (!npc) return;
    const e = new Enemy(this, 'zombie', npc.x, npc.z, npc.yaw, { variant: 6, feast: false });
    e.deathKey = MORGAN_KEY;
    e.alive = false;
    e.enterDowned(4, { alive: false, restoring: true });
    // Morgan is already on the floor: the zombie must appear in the same pose.
    e.deadTime = 0.6;
    e.updateDowned(0);
    e.makeFeast = false;
    e.morganCollapsing = collapsing;
    e.model.root.visible = !collapsing;
    this.enemies.push(e);
    this.scene.add(e.model.root);
    this.roster.set(MORGAN_KEY, { type: 'zombie', variant: 6, x: e.x, z: e.z, yaw: e.yaw,
      hp: e.hp, maxHp: e.maxHp, alive: false, downed: true, riseTimer: 4,
      deadTime: 0.6, homeRoom: 'checkpoint', lastRoom: 'checkpoint' });
    if (collapsing) {
      npc.dying = true;
      npc.marker.visible = false;
      npc.collapseTime = 0;
      npc.zombie = e;
      this.walkZone.walk.removeBlocker(npc.blocker);
      this.ui.subtitle('Pruitt: "It\'s in me... get back, Hale!"', 3000);
    }
  }

  updateMorganCollapse(dt) {
    for (const npc of this.walkZone?.guideNpcs || []) {
      if (!npc.zombie) continue;
      npc.collapseTime += dt;
      const t = Math.min(1, npc.collapseTime / 1.5);
      // He is already lying wounded; breathing and movement fade away.
      npc.figure.rig.rotation.x = -Math.PI / 2 + Math.sin(npc.collapseTime * 5) * 0.025 * (1 - t);
      npc.figure.rig.position.y = 0.2;
      npc.figure.armL.rotation.x = -0.4 + Math.sin(npc.collapseTime * 4) * 0.12 * (1 - t);
      if (t >= 1) {
        npc.figure.root.visible = false;
        npc.zombie.model.root.visible = true;
        npc.zombie.morganCollapsing = false;
        npc.zombie = null;
        this.ui.subtitle('Sgt. Pruitt has stopped breathing...', 3000);
      }
    }
  }

  async talkToGuide() {
    const npc = this.walkZone?.guideNpcs.find(n => !n.dying);
    if (!npc) return;
    const scenario = this.scenario;
    const mission = scenario.flags.stairs_open
      ? '"The basement\'s open. The generator is down in the motor pool. Get the power back."'
      : '"Phones are dead and the radio needs power. Marsh pulled the generator fuse to keep the Sheriff locked in his cell. Lieutenant Ames kept a spare Records key in his desk, east hall. The Dispatch key is in the Records Room. The fire panel in Dispatch opens the basement."';
    const answer = await this.ui.dialogue('SGT. RAY PRUITT',
      `<p>"Hale? Thank God. Sheriff Brandt came back from the Kessler plant wrong. He got out of his cell. He bit me."</p>
       <p>${mission}</p>
       <p><b>Getting around:</b> Arrow keys or WASD move and turn; hold <b>Shift</b> to run. Walk up to a door to enter. Press <b>E</b> to talk or use things.</p>
       <p><b>Survival:</b> Hold <b>R</b> to aim and press <b>F</b> to fire. Open your inventory with <b>I</b>. Walk over supplies to pick them up. The dead follow you through doors.</p>
       <p>"Typewriter in the lobby if you need to save. Now go, before I'm one of them."</p>`,
      [{ label: 'UNDERSTOOD', value: 'ok' }]);
    // A cancelled/replaced modal or new run must not affect another room/run.
    if (answer == null || this.scenario !== scenario || !this.walkZone?.guideNpcs.includes(npc) || npc.dying) return;
    scenario.setFlag('guide_briefed');
    scenario.setFlag('morgan_turned');
    this.chapter?.refreshObjective();
    this.spawnMorganZombie(npc);
  }

  async openTypewriter() {
    const limited = this.difficulty.ribbons && !this.infiniteRibbons;
    this.audio.typewriter();
    if (limited && !this.inventory.has('ink_ribbon')) {
      await this.ui.dialogue('TYPEWRITER', 'The ribbon spool is empty.<br><span style="color:#6f6a5e">You need an ink ribbon.</span>', [{ label: 'CLOSE', value: 'x' }]);
      this.audio.uiError();
      return;
    }
    const saves = SaveSystem.all();
    const actions = ['slot1', 'slot2', 'slot3'].map((s) => ({
      label: (saves[s] ? 'OVERWRITE ' : 'SAVE TO ') + s.toUpperCase(), value: s,
    }));
    actions.push({ label: 'CANCEL', value: null });
    const lines = [];
    for (const s of ['slot1', 'slot2', 'slot3']) {
      if (saves[s]) lines.push(`<span style="color:#6f6a5e;font-size:10px">${s.toUpperCase()}: ${saves[s].label}</span>`);
    }
    const slot = await this.ui.modal('TYPEWRITER', `
      <b style="color:#d8d0bd">Record your progress?</b><br>
      <span style="color:#8d8779">Ink ribbons: ${this.infiniteRibbons ? '∞' : this.inventory.count('ink_ribbon')}</span>
      ${lines.length ? '<br>' + lines.join('<br>') : ''}
    `, actions);
    if (!slot) return;
    this.doSave(slot);
  }

  doSave(slot) {
    const limited = this.difficulty.ribbons && !this.infiniteRibbons;
    if (limited) {
      if (!this.inventory.has('ink_ribbon')) { this.audio.uiError(); this.toast('No ink ribbons.'); return false; }
      this.inventory.remove('ink_ribbon', 1);
    }
    this.audio.typewriter();
    this.stashRoomEnemies();
    const data = this.saves.snapshot(this);
    const ok = SaveSystem.write(slot, data);
    if (ok) {
      this.stats.savesUsed++;
      this.toast('PROGRESS SAVED — ' + data.label);
      this.ui.subtitle('The typewriter keys bite. A moment of safety, bought with ink.', 3000);
    } else {
      this.toast('Could not write save data.');
    }
    this.refreshHUD();
    return ok;
  }

  async loadSave(slot) {
    const data = SaveSystem.read(slot);
    if (!data) { this.toast('No save in that slot.'); return; }
    this.prologue?.reset();
    this.chapter?.reset();
    this.disposeRoom();
    this.roster = new Map(data.morganRoster ? [[MORGAN_KEY, data.morganRoster]] : []);
    this.blood.resetRooms();
    this.difficulty = DIFFICULTIES[data.difficulty] || DIFFICULTIES.standard;
    this.scenario = ScenarioState.deserialize(data.scenario);
    this.takenItems = new Set(data.taken || []);
    this.filesRead = new Set();
    this.enemiesDead = new Set(data.enemiesDead || []);
    this.medallionsPlaced = new Set(this.scenario.medallionsPlaced);
    this.stats = { ...this.freshStats(), ...(data.stats || {}) };
    this.playTime = data.playTime || 0;
    this.endingShown = false;

    this.inventory = Inventory.deserialize(data.inventory);
    this.itemBox = new ItemBox();
    this.itemBox.deserialize(data.itemBox);

    this.player?.dispose?.();
    this.player = new PlayerController(this);
    this.scene.add(this.player.mesh);
    const p = data.player;
    this.player.hp = p.hp;
    this.player.poisoned = !!p.poisoned;
    this.player.weaponId = p.weaponId;
    this.player.clip = p.clip ?? 0;
    this.player.ammoType = p.ammoType;
    // Older saves may contain a larger handgun magazine; keep the excess as reserve.
    if (this.player.weaponId === 'handgun' && this.player.clip > WEAPONS.handgun.clip) {
      const excess = this.player.clip - WEAPONS.handgun.clip;
      const kind = p.ammoType === 'handgun_enh' ? 'handgun_enh' : 'handgun_ammo';
      const leftover = this.inventory.add(kind, excess);
      this.player.clip -= excess - (leftover || 0);
    }
    this.player.stamina = p.stamina ?? 100;

    this.ui.showTitle(false);
    this.ui.showHUD(true);
    this.running = true;
    this.paused = false;
    await this.loadRoom(data.roomId, null, {});
    this.player.x = p.x; this.player.z = p.z; this.player.yaw = p.yaw;
    this.player.applyTransform();
    this.objective = data.objective || '';
    this.ui.fadeIn(500);
    this.toast('CONTINUE — ' + data.label);
    this.refreshHUD();
  }

  togglePause() {
    this.paused = !this.paused;
    if (!this.paused) return;
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();
    this._pauseMenu();
  }

  async _pauseMenu() {
    const next = this.chapter?.active || this.prologue?.active ? (this.objective || '') : '';
    const v = await this.ui.modal('PAUSED', `Hollow Creek holds its breath.${next ? `<br><span style="color:#c9b98a">${next}</span>` : ''}
      <br><span style="color:#6f6a5e">Press ESC to resume. Lost? Open the WALKTHROUGH.</span>`, [
      { label: 'RESUME', value: 'resume' },
      { label: 'WALKTHROUGH', value: 'walkthrough' },
      { label: 'TITLE', value: 'title' },
    ]);
    // the walkthrough opens over the pause menu and comes back to it
    if (v === 'walkthrough') {
      await this.ui.showWalkthrough(this);
      if (this.paused && this.running) return this._pauseMenu();
    }
    this.paused = false;
    const room = this.rooms[this.state.roomId];
    this.audio.startAmbience(room?.ambience || 'hall');
    this.audio.rpdAmbience(room?.ambience || 'hall');
    if (v === 'title') this.toTitle();
  }

  /** the touch controller's "?" button: the walkthrough over a paused game */
  async openWalkthrough() {
    if (this.ui.modalOpen || this.inventoryUI.open || this.ui.keypadOpen) return;
    if (!this.running) { this.ui.showWalkthrough(this); return; }
    if (this.paused || this.transitioning || this.cine?.active) return;
    this.paused = true;
    this.audio.stopAmbience();
    this.audio.stopRpdAmbience();
    await this.ui.showWalkthrough(this);
    this.paused = false;
    const room = this.rooms[this.state.roomId];
    this.audio.startAmbience(room?.ambience || 'hall');
    this.audio.rpdAmbience(room?.ambience || 'hall');
  }

  /* ---------------- debug helpers ---------------- */
  spawnOffset(dist = 3) {
    return { x: this.player.x + Math.sin(this.player.yaw) * dist, z: this.player.z + Math.cos(this.player.yaw) * dist };
  }
  cutNextCamera() {
    const room = this.rooms[this.state.roomId];
    if (!room?.cameras?.length) return;
    const idx = room.cameras.findIndex((c) => c.id === this.camera.current);
    const next = room.cameras[(idx + 1) % room.cameras.length];
    this.camera.applyPreset(next, true);
    this.toast('CAMERA → ' + next.id);
  }
  warpTo(roomId) { this.loadRoom(roomId, null, {}); this.toast('WARPED → ' + (this.rooms[roomId]?.name || roomId)); }

  /* ---------------- title binding ---------------- */
  _bindTitle() {
    document.getElementById('title')?.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b || b.disabled || this.ui._startingSurvivor) return;
      if (platform.mode === 'edit') return;          // Astrocade's editor: the title is a still
      await this.audio.init();
      if (b.dataset.act === 'new') this.audio.newGameSting();
      else this.audio.uiSelect();
      this.onTitleAction(b.dataset.act);
    });
  }

  onTitleAction(act) {
    if (act === 'new') this.prologue.begin();
    else if (act === 'load') this.ui.showLoadMenu(this);
    else if (act === 'options') this.ui.showOptions(this);
    else if (act === 'walkthrough') this.ui.showWalkthrough(this);
    else if (act === 'wipe') this.ui.confirmWipeSaves(this);
  }
}

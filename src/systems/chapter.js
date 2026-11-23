// ============================================================
// chapter.js — HOLLOW CREEK, Chapter 1: the Sheriff's Office
//
// Picks up where the prologue ends: Nora walks into the county
// Sheriff's Office on emergency lighting. The beats below are all
// driven by scenario flags, so a save, a load or a retry lands in the
// same place:
//
//   ch1_started     Nora is inside (set by the prologue hand-off)
//   stairs_open     fire panel in Dispatch released the basement door
//   locker_open     Marsh's locker opened with 417 (fuse + shotgun)
//   wes_reunited    Wes came in through the motor pool shutter
//   power_on        fuse + diesel in the generator: the building is live
//   radio_called    State Police gave the culvert route and code 1937
//   wes_in_lab      Wes followed Nora into the medical examiner's office
//   boss_sheriff_dead  the thing that was Sheriff Brandt is down
//   case_taken      Dr. Okafor's sample case is in Nora's hands
//   hatch_open      the flood hatch accepted 1937; the culvert is the exit
// ============================================================
import { Ally } from './ally.js';
import { haptic, submitClearTime } from '../platform.js';

const PI = Math.PI;

/* where Wes stands in each room once he is with Nora */
const WES_MOTOR_POOL = { x: 6.6, z: -7.2, yaw: -0.74 };
const WES_LAB = { x: -2.8, z: 6.6, yaw: PI };
/* the Sheriff waits in a cold chamber on the west wall of the M.E.'s office */
const BOSS_KEY = 'lab:boss:sheriff';
const BOSS_SPAWN = { x: -4.6, z: -5.0, yaw: PI / 2 };
const BOSS_ZONE_Z = -1.6;          // crossing north of this line wakes him

export class Chapter {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.wes?.remove();
    this.wes = null;
    this._busy = false;
    this.bossSpawned = false;
    this.boss = null;
    this.introDone = false;      // the arrival scene at the Front Desk has finished
  }

  get flags() { return this.game.scenario?.flags || {}; }
  get active() { return !!this.flags.ch1_started; }

  /* ==========================================================
     ENTRY
     ========================================================== */
  /** called by the prologue once Nora steps through the sheriff's doors */
  async enterBuilding() {
    const g = this.game;
    const scenario = g.scenario;
    this._busy = true;
    this.introDone = false;
    scenario.setFlag('ch1_started');
    await g.loadRoom('checkpoint', null, {});
    await g.ui.fadeIn(400);
    // abandoned during the fade (back to the title, a new run): do nothing
    if (g.scenario !== scenario || g.ui.titleOpen) { this._busy = false; return; }
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: 0, z: 4.6, yaw: PI });
      c.shot({ pos: [-3.6, 2.1, 4.6], look: [1.0, 0.9, 1.6], fov: 60 });
      await c.walk(nora, [[0, 3.6]], 1.1);
      await c.say('NORA', 'Sheriff\'s department! Anyone?');
      c.shot({ pos: [3.8, 1.5, 4.2], look: [1.3, 0.5, 2.2], fov: 52 });
      await c.say('SGT. PRUITT', 'Hale...? Over here. Behind the desk.');
      this._placePlayer(0, 3.6, PI);
      c.remove('nora');
    });
    this.refreshObjective();
    g.ui.subtitle('The Sheriff\'s Office. Typewriters save your progress: lobby, photo lab, motor pool.', 5200);
    g.refreshHUD();
    this._busy = false;
    this.introDone = true;
  }

  /** testing / sandbox: start a run already inside the building */
  async debugStart(roomId = 'checkpoint', flags = []) {
    const g = this.game;
    g.startRun({ character: 'hale', scenario: 'a', difficulty: 'standard', carryover: false });
    g.scenario.setFlag('ch1_started');
    for (const f of flags) g.scenario.setFlag(f);
    await g.loadRoom(roomId, null, {});
    g.ui.fadeIn(10);
    g.refreshHUD();
    this.introDone = true;
  }

  /* ==========================================================
     ROOM HOOKS
     ========================================================== */
  onRoomLoaded(roomId) {
    if (!this.active) return;
    const g = this.game, fl = this.flags, zone = g.walkZone;
    this.wes?.remove();
    this.wes = null;
    this.bossSpawned = false;
    this.boss = null;

    // with the generator running, the building is a little brighter
    if (fl.power_on && zone?.lights?.[0]) zone.lights[0].intensity *= 1.2;

    if (roomId === 'parking') {
      if (zone.shutter && fl.wes_reunited) zone.shutter.mesh.position.y += 1.15;
      if (zone.generator && fl.power_on) zone.generator.lampMat.color.setHex(0x40d080);
      if (fl.wes_reunited && !fl.wes_in_lab) this.wes = new Ally(g, WES_MOTOR_POOL);
    }

    if (roomId === 'lab') {
      if (fl.wes_in_lab) this.wes = new Ally(g, WES_LAB);
      // an unfinished fight starts over: the Sheriff goes back in his chamber
      // and the intro plays again when Nora crosses the room
      for (const e of g.enemies.slice()) {
        if (e.deathKey === BOSS_KEY && !fl.boss_sheriff_dead) { g.removeEnemy(e); e.dispose?.(); }
      }
      if (!fl.boss_sheriff_dead) g.roster.delete(BOSS_KEY);
    }
  }

  /** after a door transition has finished and the room is on screen */
  onArrive(roomId) {
    if (!this.active || this._busy) return;
    const fl = this.flags;
    if (roomId === 'parking' && !fl.wes_reunited) this.runReunion();
    else if (roomId === 'lab' && fl.wes_reunited && !fl.wes_in_lab) this.runWesFollows();
  }

  /** a door whose `to.cinematic` names a scene: the culvert hatch */
  special(door) {
    if (door.to.cinematic === 'ending' && !this._busy) this.runEnding();
  }

  /**
   * The next required step, worked out from what has been done. The HUD's
   * objective line always shows this inside the building, so the player is
   * never left with a stale hint from the last room they walked through.
   */
  nextObjective() {
    const g = this.game, fl = this.flags, inv = g.inventory;
    const have = (k) => inv.has(k) || !!fl['used_' + k];
    if (!fl.guide_briefed) return 'Talk to Sgt. Pruitt at the front desk (E).';
    if (!have('records_key')) return 'Get the Records Key: lieutenant\'s desk, East Hall.';
    if (!have('dispatch_key')) return 'Get the Dispatch Key: far end of the Records Room (West Hall).';
    if (!fl.locker_open) {
      return g.filesRead?.has('file_roster')
        ? 'Open Marsh\'s locker in the Detective Bureau (far end of the East Hall): code 417.'
        : 'Read the personnel roster on the Records Room table: it has Marsh\'s locker code.';
    }
    if (!fl.stairs_open) return 'Use the fire panel in Dispatch (West Hall) to open the basement stairs.';
    if (!fl.wes_reunited) return 'Take the Basement Stairs (Main Lobby, beside the Front Desk door) down to the Motor Pool.';
    if (!fl.power_on) return this._generatorNeeds();
    if (!have('me_keycard')) return 'Get Dr. Okafor\'s keycard: Holding Cells, off the Motor Pool.';
    if (!fl.radio_called) return 'Call for help on the Dispatch radio (West Hall). The Holding Cells door to the East Hall is a shortcut up.';
    if (!fl.boss_sheriff_dead) {
      return this.bossSpawned && g.state.roomId === 'lab'
        ? 'Put down the thing that was Sheriff Brandt. Shotgun up close, and keep moving.'
        : 'Go to the Medical Examiner\'s office: the M.E. door of the Motor Pool.';
    }
    if (!fl.hatch_open) return 'Type 1937 on the flood hatch keypad, beside the hatch.';
    return 'Go through the STORM CULVERT hatch.';
  }

  refreshObjective() {
    if (this.active) this.game.setObjective(this.nextObjective());
  }

  /** a file was just read, an item taken, a flag changed: re-aim the objective */
  onFileRead() { this.refreshObjective(); }
  onItem() { this.refreshObjective(); }
  onFlagChange() { this.refreshObjective(); }

  update(dt) {
    if (!this.active) return;
    const g = this.game, fl = this.flags;
    this.wes?.update(dt);

    if (g.state.roomId === 'lab' && !this._busy && !g.cine.active) {
      // the Sheriff wakes when Nora crosses into the north half of the room
      if (!fl.boss_sheriff_dead && !this.bossSpawned && g.player.z < BOSS_ZONE_Z) this.runBossIntro();
      // and the aftermath plays once he is down
      if (fl.boss_sheriff_dead && !fl.case_taken && this.bossSpawned) this.runAftermath();
    }
  }

  /* ==========================================================
     INTERACTIONS
     ========================================================== */
  promptFor(it) {
    const fl = this.flags;
    if (it.type === 'generator') {
      if (fl.power_on) return '[E] GENERATOR — running';
      return '[E] GENERATOR — needs its main fuse and diesel';
    }
    if (it.type === 'radio') {
      if (fl.radio_called) return '[E] DISPATCH RADIO — the State Police channel';
      return fl.power_on ? '[E] USE THE DISPATCH RADIO' : '[E] DISPATCH RADIO — no power';
    }
    return '';
  }

  interact(it) {
    if (this._busy) return;
    if (it.type === 'generator') this.useGenerator();
    else if (it.type === 'radio') this.useRadio();
  }

  _generatorNeeds() {
    const inv = this.game.inventory;
    const fuse = inv.has('fuse'), can = inv.has('jerry_can');
    if (fuse && can) return 'Bring the MAIN FUSE and the JERRY CAN to Wes at the generator (motor pool, north-east corner).';
    const parts = [];
    if (!fuse) parts.push('the MAIN FUSE (Marsh\'s locker, Detective Bureau, code 417)');
    if (!can) parts.push('the JERRY CAN (motor pool, by the parked car on the north side)');
    return `Wes needs ${parts.join(' and ')}.`;
  }

  async useGenerator() {
    const g = this.game, fl = this.flags, inv = g.inventory;
    if (fl.power_on) {
      g.ui.dialogue('GENERATOR', 'It hammers away in the corner. Wes keeps one hand on the throttle.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    const fuse = inv.has('fuse'), can = inv.has('jerry_can');
    if (!fuse || !can) {
      g.audio.uiError();
      const missing = [!fuse && 'the main fuse', !can && 'diesel'].filter(Boolean).join(' and ');
      await g.ui.dialogue('WES', `"Can't start her without ${missing}." ${this._generatorNeeds()}`, [{ label: 'OK', value: 'ok' }]);
      this.refreshObjective();
      return;
    }
    this._busy = true;
    inv.remove('fuse', 1);
    inv.remove('jerry_can', 1);
    g.refreshHUD();
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: g.player.yaw });
      c.face(nora, 8.4, -9.0);
      this.wes?.fig && (this.wes.fig.root.visible = false);
      const wes = c.actor('wes', 'calloway', { x: WES_MOTOR_POOL.x, z: WES_MOTOR_POOL.z, yaw: WES_MOTOR_POOL.yaw });
      c.shot({ pos: [3.4, 2.4, -3.4], look: [8.0, 1.0, -8.6], fov: 58 });
      await c.walk(wes, [[7.6, -7.6]], 1.4);
      c.face(wes, 8.4, -9.0);
      await c.say('WES', 'Fuse goes in here... and she drinks diesel like my old rig.');
      c.sfx('itemUse');
      await c.wait(0.6);
      c.sfx('_burst', { dur: 0.7, freq: 160, q: 0.6, gain: 0.3, type: 'lowpass' });
      c.shake(0.4);
      await c.wait(0.5);
      c.sfx('_burst', { dur: 1.6, freq: 120, q: 0.5, gain: 0.35, type: 'lowpass' });
      c.shake(0.6);
      const zone = g.walkZone;
      if (zone.generator) zone.generator.lampMat.color.setHex(0x40d080);
      const amb = zone.lights?.[0];
      const base = amb?.intensity ?? 0;
      await c.tween(1.2, (k) => { if (amb) amb.intensity = base * (1 + 0.2 * k); });
      await c.say('WES', 'There. Lights, door locks, radio. The whole building\'s live.');
      c.face(wes, nora.root.position.x, nora.root.position.z);
      await c.say('NORA', 'Then I can call for help. The dispatch radio is upstairs.');
      await c.say('WES', 'Go. I\'ll keep the garage clear.');
      await c.walk(wes, [[WES_MOTOR_POOL.x, WES_MOTOR_POOL.z]], 1.4);
      c.remove('nora');
      c.remove('wes');
    });
    if (this.wes?.fig) this.wes.fig.root.visible = true;
    g.scenario.setFlag('power_on');
    g.audio.saveConfirm();
    this.refreshObjective();
    g.ui.subtitle('Power is on: the radio, the Holding Cells door and the M.E. door all work now.', 5000);
    this._busy = false;
  }

  async useRadio() {
    const g = this.game, fl = this.flags;
    if (!fl.power_on) {
      g.audio.uiError();
      g.ui.dialogue('DISPATCH RADIO', 'Dead. The console needs the building\'s power back — the generator is in the basement motor pool.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    if (fl.radio_called) {
      g.ui.dialogue('DISPATCH RADIO', 'Static now. You wrote it down: pickup at the Millrace rail yard at 5 A.M., through the storm culvert. Flood hatch code 1-9-3-7.', [{ label: 'CLOSE', value: 'x' }]);
      return;
    }
    this._busy = true;
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: 0 });
      c.face(nora, -1.0, 1.8);
      c.shot({ pos: [2.6, 1.8, -1.6], look: [-1.0, 1.1, 1.2], fov: 54 });
      c.sfx('_burst', { dur: 0.8, freq: 2400, q: 0.4, gain: 0.08, type: 'bandpass', bus: 'ui' });
      await c.say('NORA', 'This is Deputy Nora Hale, Hollow Creek County. Is anyone on this channel?');
      await c.say('STATE POLICE', 'Hale? This is State Police dispatch, Region Four. We lost Hollow Creek at eleven.');
      await c.say('NORA', 'The town is gone. Something in the water from the Kessler plant. The bridge is down.');
      await c.say('STATE POLICE', 'Listen carefully. The Guard seals the creek at first light. Nothing crosses after that.');
      await c.say('STATE POLICE', 'There\'s a train at the Millrace rail yard at five A.M. Get there and you\'re on it.');
      await c.say('NORA', 'How? The bridge is gone.');
      await c.say('STATE POLICE', 'Go under it. The county storm culvert runs from your basement to the rail yard.');
      await c.say('STATE POLICE', 'The entrance is a flood hatch in the medical examiner\'s office. Override code is one-nine-three-seven.');
      await c.say('NORA', 'One-nine-three-seven. Copy that.');
      c.remove('nora');
    });
    g.scenario.setFlag('radio_called');
    g.giveItem('radio_notes', 1);
    this.refreshObjective();
    this._busy = false;
  }

  /* ==========================================================
     SCENES
     ========================================================== */
  async runReunion() {
    const g = this.game;
    this._busy = true;
    const zone = g.walkZone;
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: g.player.yaw });
      c.shot({ pos: [-1.4, 2.4, 3.6], look: [-9.4, 1.2, -4.0], fov: 60 });
      c.sfx('doorSlam'); c.shake(0.3);
      await c.wait(0.5);
      c.sfx('doorSlam'); c.shake(0.3);
      await c.say('VOICE', 'Hello?! Anybody alive in there?');
      await c.say('NORA', 'Wes?');
      // the shutter grinds up a metre and he ducks under it
      const slab = zone.shutter?.mesh;
      const y0 = slab ? slab.position.y : 0;
      c.sfx('drawerSlide');
      await c.tween(1.0, (k) => { if (slab) slab.position.y = y0 + 1.15 * k; }, 'out');
      const wes = c.actor('wes', 'calloway', { x: -10.6, z: -4.0, yaw: PI / 2 });
      wes.model.rig.position.y = -0.45;
      await c.drive(wes, -8.8, -4.0, 0.9, 'out');
      wes.model.rig.position.y = 0;
      await c.walk(wes, [[-7.0, -2.6]], 1.4);
      c.face(nora, wes.root.position.x, wes.root.position.z);
      await c.walk(nora, [[-4.4, -1.0]], 1.6);
      c.face(wes, -4.4, -1.0);
      c.shot({ pos: [-2.2, 1.8, 1.8], look: [-6.0, 1.3, -2.2], fov: 52 });
      await c.say('WES', 'Told you I\'d find another way across. There\'s a rail trestle two miles upstream.');
      await c.say('NORA', 'The building\'s dark. Sgt. Pruitt said the generator is down here.');
      c.shot({ pos: [2.4, 2.6, -2.6], look: [8.4, 1.0, -9.0], fov: 56 });
      await c.say('WES', 'That\'s her. I can run it — I fixed engines before I drove them.');
      await c.say('WES', 'But somebody pulled the main fuse, and she\'s bone dry.');
      await c.say('WES', 'Find me the fuse and some diesel. I\'ll keep the garage clear.');
      await c.walk(wes, [[-2.0, -4.6], [WES_MOTOR_POOL.x, WES_MOTOR_POOL.z]], 2.2);
      this._placePlayer(nora.root.position.x, nora.root.position.z, nora.root.rotation.y);
      c.remove('nora');
      c.remove('wes');
    });
    g.scenario.setFlag('wes_reunited');
    this.wes = new Ally(g, WES_MOTOR_POOL);
    this.refreshObjective();
    this._busy = false;
  }

  async runWesFollows() {
    const g = this.game;
    this._busy = true;
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: PI });
      c.shot({ pos: [3.2, 2.2, 2.0], look: [-0.6, 1.2, 7.6], fov: 58 });
      const wes = c.actor('wes', 'calloway', { x: 0.6, z: 8.9, yaw: PI });
      await c.walk(wes, [[WES_LAB.x, WES_LAB.z]], 1.6);
      c.face(wes, nora.root.position.x, nora.root.position.z);
      await c.say('WES', 'You\'re not going down here alone.');
      await c.say('NORA', 'Then hold the door. If anything comes at me, put it down.');
      c.face(wes, 0, -6);
      c.remove('nora');
      c.remove('wes');
    });
    g.scenario.setFlag('wes_in_lab');
    this.wes = new Ally(g, WES_LAB);
    this.refreshObjective();
    this._busy = false;
  }

  async runBossIntro() {
    const g = this.game;
    this._busy = true;
    this.bossSpawned = true;
    if (this.wes?.fig) this.wes.fig.root.visible = false;
    await g.cine.play(async (c) => {
      c.shot({ pos: [2.8, 2.0, -1.2], look: [-5.6, 1.3, -5.0], fov: 56 });
      c.sfx('doorSlam'); c.shake(0.8);
      await c.wait(0.6);
      c.sfx('doorSlam'); c.shake(1.2);
      const brandt = c.actor('brandt', 'sheriff', { x: -6.0, z: -5.0, yaw: PI / 2 });
      c.sfx('bossRoar', 0, 1);
      await c.drive(brandt, BOSS_SPAWN.x, BOSS_SPAWN.z, 1.2, 'out');
      await c.say('NORA', 'Sheriff Brandt...');
      c.shot({ pos: [-1.6, 1.6, 7.4], look: [-4.0, 1.8, -4.4], fov: 52 });
      await c.say('WES', 'That\'s not the sheriff anymore! Shoot it!');
      c.remove('brandt');
    });
    if (this.wes?.fig) this.wes.fig.root.visible = true;
    // the real fight
    const e = new g.EnemyClass(g, 'boss', BOSS_SPAWN.x, BOSS_SPAWN.z, BOSS_SPAWN.yaw, { kind: 'sheriff' });
    e.deathKey = BOSS_KEY;
    e.aware = true;
    e.state = 'chase';
    g.enemies.push(e);
    g.scene.add(e.model.root);
    this.boss = e;
    g.audio.bossRoar?.(0, 1);
    this.refreshObjective();
    this._busy = false;
  }

  async runAftermath() {
    const g = this.game;
    this._busy = true;
    await new Promise((r) => setTimeout(r, 1200));
    await g.cine.play(async (c) => {
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: g.player.yaw });
      if (this.wes?.fig) this.wes.fig.root.visible = false;
      const wes = c.actor('wes', 'calloway', { x: WES_LAB.x, z: WES_LAB.z, yaw: PI });
      c.shot({ pos: [3.6, 2.2, 1.6], look: [-0.4, 1.0, -3.4], fov: 58 });
      await c.walk(nora, [[0.0, -2.0]], 1.4);
      c.face(nora, 0, -3.0);
      await c.walk(wes, [[-1.6, -0.6]], 1.6);
      await c.say('WES', 'Is it... done?');
      await c.say('NORA', 'He\'s done. And Okafor left her samples on the desk. Proof of what Kessler did.');
      c.sfx('pickup');
      await c.say('WES', 'Then let\'s get them out of here. The hatch code was one-nine-three-seven.');
      this._placePlayer(nora.root.position.x, nora.root.position.z, nora.root.rotation.y);
      c.remove('nora');
      c.remove('wes');
    });
    if (this.wes?.fig) this.wes.fig.root.visible = true;
    g.scenario.setFlag('case_taken');
    g.giveItem('sample_case', 1);
    this.refreshObjective();
    this._busy = false;
  }

  async runEnding() {
    const g = this.game;
    this._busy = true;
    await g.cine.play(async (c) => {
      if (this.wes?.fig) this.wes.fig.root.visible = false;
      const nora = c.actor('nora', 'hale', { x: g.player.x, z: g.player.z, yaw: PI });
      const wes = c.actor('wes', 'calloway', { x: WES_LAB.x, z: Math.min(WES_LAB.z, g.player.z + 2.5), yaw: PI });
      c.shot({ pos: [3.4, 2.0, -3.6], look: [0, 1.4, -9.0], fov: 56 });
      c.sfx('doorCreak', 0, 1.6);
      await Promise.all([
        c.walk(nora, [[0, -8.0]], 1.3),
        c.walk(wes, [[-0.8, -6.6], [-0.6, -8.0]], 1.5),
      ]);
      await c.walk(nora, [[0, -9.8]], 1.0);
      await c.walk(wes, [[0, -9.8]], 1.0);
      await c.black(true, 1.2);
      c.remove('nora'); c.remove('wes');
      await c.card('THE STORM CULVERT', '4:12 AM', 2.6, { black: true });
      await c.say('WES', 'Two miles of storm drain. I am never complaining about a truck cab again.');
      await c.card('MILLRACE RAIL YARD', '4:58 AM', 2.6, { black: true });
      await c.say('NORA', 'The train\'s still here.');
      await c.say('WES', 'You think anyone\'s going to believe us?');
      await c.say('NORA', 'They\'ll believe Okafor\'s samples. And they\'ll believe me.');
      await c.card('HOLLOW CREEK', 'THE END', 3.4, { black: true });
    });
    const s = g.stats;
    const mins = Math.floor(g.playTime / 60000), secs = Math.floor(g.playTime / 1000) % 60;
    haptic('success');
    // Astrocade: the clear time goes on the "fastest escape" board
    const rank = await submitClearTime(Math.max(1, Math.round(g.playTime / 1000)));
    await g.ui.modal('THE END',
      `<p>Nora and Wes made the 5 A.M. train with Dr. Okafor's samples. The Guard sealed Hollow Creek at first light.</p>
       <p style="color:#8d8779">TIME ${mins}:${String(secs).padStart(2, '0')} · KILLS ${s.kills} · SHOTS ${s.shotsFired} · SAVES ${s.savesUsed}</p>
       ${rank ? `<p style="color:#e0a32a">FASTEST ESCAPES · YOU ARE #${rank}</p>` : ''}`,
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

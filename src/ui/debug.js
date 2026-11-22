// ============================================================
// debug.js — sandbox: warp rooms, grant items & ribbons, spawn
// encounters, flip scenario flags, drive the zapping system.
// Backquote (`) toggles.
// ============================================================
import { ITEMS, WEAPONS } from '../systems/items.js';
import { ROOMS } from '../world/cameraZones.js';
import { SaveSystem, DIFFICULTIES, fmtPlay } from '../systems/saveSystem.js';
import { SCENARIOS, CHARACTERS } from '../systems/scenarioState.js';

const el = (tag, attrs = {}, html = '') => {
  const n = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') n.className = v;
    else if (k === 'onclick') n.onclick = v;
    else n.setAttribute(k, v);
  });
  n.innerHTML = html;
  return n;
};

const FLAGS = [
  ['ch1_started', 'In the Sheriff\'s Office'],
  ['stairs_open', 'Basement stairs open'],
  ['vault_open', 'Armory cage open'],
  ['locker_open', 'Marsh\'s locker open'],
  ['wes_reunited', 'Wes reunited'],
  ['power_on', 'Generator power on'],
  ['radio_called', 'Radio call made'],
  ['wes_in_lab', 'Wes in the M.E. office'],
  ['boss_sheriff_dead', 'Sheriff killed'],
  ['hatch_open', 'Flood hatch open'],
];

export class DebugPanel {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('debugPanel');
    this.body = document.getElementById('dbgBody');
    this.visible = false;
    document.getElementById('dbgClose').onclick = () => this.hide();
    this.build();
  }

  toggle() { this.visible ? this.hide() : this.show(); }
  show() { this.visible = true; this.root.classList.remove('hidden'); this.build(); }
  hide() { this.visible = false; this.root.classList.add('hidden'); this.game.input.clear(); }

  section(t) { this.body.appendChild(el('div', { class: 'dbg-sec' }, t)); }
  row(...kids) { const r = el('div', { class: 'dbg-row' }); kids.forEach((k) => r.appendChild(k)); this.body.appendChild(r); return r; }
  btn(label, fn) { return el('button', { onclick: () => { fn(); this.build(); } }, label); }
  slider(label, value, min, max, step, onChange) {
    const wrap = el('div', {});
    const lab = el('div', { class: 'dbg-label' }, `<span>${label}</span><span>${value}</span>`);
    const input = el('input', { type: 'range', min, max, step, value, style: 'width:100%' });
    input.oninput = () => { lab.lastChild.textContent = input.value; onChange(parseFloat(input.value)); };
    wrap.appendChild(lab); wrap.appendChild(input);
    this.body.appendChild(wrap);
    return input;
  }

  build() {
    if (!this.visible) return;
    this.body.innerHTML = '';
    const g = this.game;

    /* ---- room warp ---- */
    this.section('WARP — ROOM');
    const warp = el('div', { class: 'dbg-row', style: 'grid-template-columns:1fr 1fr;gap:3px' });
    for (const id of Object.keys(ROOMS)) {
      warp.appendChild(this.btn(ROOMS[id].name.split('—')[0].trim(), () => g.warpTo(id)));
    }
    this.body.appendChild(warp);
    this.row(
      this.btn('RELOAD ROOM', () => g.loadRoom(g.state.roomId, null, {})),
      this.btn('CAMERA: CUT', () => g.cutNextCamera()),
    );

    /* ---- encounters ---- */
    this.section('ENCOUNTERS');
    this.row(
      this.btn('+ ZOMBIE', () => this.spawn('zombie')),
      this.btn('+ DOG', () => this.spawn('dog')),
    );
    this.row(
      this.btn('+ LICKER', () => this.spawn('licker', 6)),
      this.btn('+ HORDE (5)', () => { for (let i = 0; i < 5; i++) this.spawn(Math.random() < 0.25 ? 'dog' : 'zombie'); }),
    );
    this.row(
      this.btn('BOSS: TYRANT', () => this.spawn('boss', 8, 'tyrant')),
      this.btn('BOSS: G-STRAIN', () => this.spawn('boss', 8, 'g_strain')),
    );
    this.row(
      this.btn('KILL ALL', () => g.enemies.forEach((e) => e.alive && e.kill({ source: 'debug' }))),
      this.btn('CLEAR', () => g.enemies.slice().forEach((e) => g.removeEnemy(e))),
    );
    this.row(
      this.btn('MAKE NOISE x5', () => { for (let i = 0; i < 5; i++) g.emitNoise(g.player.x, g.player.z, 1, 22); }),
      this.btn('GOD: ' + (g.godmode ? 'ON' : 'OFF'), () => { g.godmode = !g.godmode; }),
    );
    this.row(
      this.btn('+ FEEDING ZOMBIE', () => {
        const e = new g.EnemyClass(g, 'zombie', g.player.x + 3, g.player.z + 1, 0, { feast: true });
        g.enemies.push(e); g.scene.add(e.model.root);
        e.startFeeding(Math.floor(Math.random() * 3));
      }),
      this.btn('+ CORPSE ON FLOOR', () => {
        const e = new g.EnemyClass(g, 'zombie', g.player.x + 2.5, g.player.z, 0, {});
        g.enemies.push(e); g.scene.add(e.model.root);
        e.damage(999, { source: 'debug', type: 'bullet' });
        e.enterDowned(3);
      }),
    );
    this.row(
      this.btn('GRAB ME', () => {
        const e = new g.EnemyClass(g, 'zombie', g.player.x + 0.9, g.player.z + 0.3, 0, {});
        g.enemies.push(e); g.scene.add(e.model.root);
        g.player.beGrabbed(e);
      }),
      this.btn('LIMP: HP 25%', () => { g.player.hp = g.player.maxHp * 0.25; g.refreshHUD(); }),
    );

    /* ---- items ---- */
    this.section('GIVE ITEM');
    const grid = el('div', { class: 'dbg-row', style: 'max-height:130px;overflow-y:auto' });
    for (const kind of Object.keys(ITEMS)) {
      grid.appendChild(this.btn(kind.replace(/_/g, ' ').slice(0, 14), () => g.giveItem(kind, 1)));
    }
    this.body.appendChild(grid);
    this.row(
      this.btn('INK RIBBON x3', () => g.giveItem('ink_ribbon', 3)),
      this.btn('ALL AMMO x3', () => ['ammo_handgun', 'ammo_shotgun', 'ammo_magnum', 'ammo_bowgun', 'ammo_spark'].forEach((k) => g.giveItem(k, 3))),
    );
    this.row(
      this.btn('ALL KEYS', () => ['records_key', 'dispatch_key', 'me_keycard', 'fuse', 'jerry_can'].forEach((k) => g.giveItem(k, 1))),
      this.btn('ALL WEAPONS', () => Object.values(WEAPONS).forEach((w) => g.giveItem(`weapon_${w.id}`, 1))),
    );
    this.row(
      this.btn('FULL HEAL', () => { g.player.hp = g.player.maxHp; g.player.poisoned = false; g.player.stamina = g.player.maxStamina; g.refreshHUD(); }),
      this.btn('HURT 40', () => g.player.damage(40, { noStagger: true })),
    );

    /* ---- scenario flags / zapping ---- */
    this.section('SCENARIO FLAGS');
    const frow = el('div', { class: 'dbg-row' });
    for (const [flag, label] of FLAGS) {
      const on = !!g.scenario.flags[flag];
      frow.appendChild(el('button', {
        style: on ? 'background:#17401f;border-color:#3fa05a;color:#7dfab0' : '',
        onclick: () => { g.scenario.setFlag(flag, !on); g.applyPersistentWorldState(g.walkZone); g.toast(`${flag} = ${!on}`); this.build(); },
      }, (on ? '✔ ' : '· ') + label));
    }
    this.body.appendChild(frow);


    this.section('STORY');
    const fl = g.scenario.flags;
    this.body.appendChild(el('div', { style: 'color:#6fae85;line-height:1.7;font-size:9px' },
      `PROLOGUE ${g.prologue.active ? g.prologue.stage : 'done/off'}<br>
       CHAPTER ${g.chapter.active ? 'active' : 'off'} · POWER ${fl.power_on ? 'on' : 'off'} · BOSS ${fl.boss_sheriff_dead ? 'dead' : 'alive'}`));
    this.row(
      this.btn('NEW STORY', () => g.prologue.begin()),
      this.btn('OFFICE: FRONT DESK', () => g.chapter.debugStart('checkpoint')),
    );
    this.row(
      this.btn('B1 WITH POWER', () => g.chapter.debugStart('parking', ['stairs_open', 'locker_open', 'wes_reunited', 'power_on'])),
      this.btn('M.E. OFFICE', () => g.chapter.debugStart('lab', ['stairs_open', 'wes_reunited', 'power_on', 'radio_called'])),
    );

    /* ---- save / difficulty ---- */
    this.section('GAME');
    this.row(
      this.btn('FREE SAVE', () => { const ok = g.doSave('slot1'); g.toast(ok ? 'SAVED slot1' : 'SAVE FAILED'); }),
      this.btn('LOAD slot1', () => g.loadSave('slot1')),
    );
    this.row(
      this.btn('DIFF: ' + g.difficulty.label, () => {
        const keys = Object.keys(DIFFICULTIES);
        g.difficulty = DIFFICULTIES[keys[(keys.indexOf(g.difficulty.id) + 1) % keys.length]];
        g.toast('DIFFICULTY: ' + g.difficulty.label);
      }),
      this.btn('RIBBONS: ' + (g.infiniteRibbons ? 'INF' : 'LIMITED'), () => { g.infiniteRibbons = !g.infiniteRibbons; }),
    );

    /* ---- render ---- */
    this.section('PS1 RENDER');
    this.slider('RES SCALE', g.renderer.resScale.toFixed(2), 0.05, 1, 0.05, (v) => g.renderer.setResolutionScale(v));
    this.slider('VERTEX SNAP', g.renderer.snapStrength.toFixed(2), 0, 1, 0.05, (v) => { g.renderer.snapStrength = v; });
    this.slider('DITHER', g.renderer.dither.toFixed(2), 0, 2, 0.05, (v) => { g.renderer.dither = v; });
    this.slider('COLOR LEVELS', g.renderer.colorLevels, 4, 64, 1, (v) => { g.renderer.colorLevels = v; });
    this.slider('SCANLINES', 0.14, 0, 0.5, 0.01, (v) => { const s = document.getElementById('scan'); if (s) s.style.opacity = v; });

    const alive = g.enemies.filter((e) => e.alive).length;
    this.body.appendChild(el('div', { style: 'color:#6fae85;line-height:1.6;font-size:9px' },
      `ROOM ${g.state.roomId}<br>CAM ${g.camera.current || '-'}<br>ALIVE ${alive}<br>
       NOISE ${g.noiseEvents.length}<br>FPS ${g.fps.toFixed(0)}<br>TIME ${fmtPlay(g.playTime)}`));
  }

  spawn(type, dist = 3.2, kind) {
    const g = this.game;
    const a = g.player.yaw + (Math.random() - 0.5) * 1.6;
    const x = g.player.x + Math.sin(a) * dist;
    const z = g.player.z + Math.cos(a) * dist;
    const e = new g.EnemyClass(g, type, x, z, 0, { kind, variant: Math.floor(Math.random() * 4) });
    g.enemies.push(e);
    g.scene.add(e.model.root);
    g.toast('SPAWNED ' + type.toUpperCase());
  }
}

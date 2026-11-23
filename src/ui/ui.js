// ============================================================
// ui.js — HUD, modals, scenario select, load menu, options
// ============================================================
import { itemDef, AMMO_KIND } from '../systems/items.js';
import { CHARACTERS, SCENARIOS } from '../systems/scenarioState.js';
import { SaveSystem, fmtPlay, DIFFICULTIES } from '../systems/saveSystem.js';
import { DoorScene } from '../world/doorScene.js';
import { walkthroughHtml } from './walkthrough.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'), condition: $('condition'),
      zoneName: $('zoneName'), wName: $('wName'), ammoHud: $('ammoHud'), objective: $('objective'),
      prompt: $('promptHud'), subtitle: $('subtitle'), toast: $('toast'),
      fade: $('fade'), hurt: $('hurtFlash'), title: $('title'),
      modal: $('modal'), modalTitle: $('modalTitle'), modalBody: $('modalBody'), modalActions: $('modalActions'),
      dialogue: $('dialogue'), dialogueSpeaker: $('dialogueSpeaker'), dialogueText: $('dialogueText'), dialogueNext: $('dialogueNext'),
      routeHud: $('routeHud'),
      door: $('doorScene'),
      grab: $('grabPrompt'),
      pulse: $('pulse'),
      pulseTrace: $('pulseTrace'),
      pulseTraceGhost: $('pulseTraceGhost'),
      pulseBpm: $('pulseBpm'),
      typeCard: $('typeCard'), tcBody: $('tcBody'), tcSlots: $('tcSlots'), tcRibbons: $('tcRibbons'),
      keypad: $('keypad'), kpTitle: $('kpTitle'), kpScreen: $('kpScreen'), kpKeys: $('kpKeys'), kpClose: $('kpClose'),
    };
    this.keypadOpen = false;
    this.typeCardOpen = false;
    this.doorScene = new DoorScene();
    this._toastTimer = null;
    this._subTimer = null;
    this._promptText = '';
    this.modalOpen = false;
    this._modalResolve = null;
    this.dialogueOpen = false;
    this.el.dialogueNext.addEventListener('click', () => this.advanceDialogue());
    this.titleOpen = true;
  }

  /* ---------------- HUD ---------------- */
  refresh() {
    const p = this.game.player;
    if (!p) return;
    const cond = p.condition;
    this.el.condition.textContent = cond;
    this.el.condition.className = cond === 'DANGER' ? 'cond-danger' : cond === 'CAUTION' ? 'cond-caution' : 'cond-fine';
    this.updatePulse(p);

    const w = p.weapon;
    this.el.wName.textContent = w.name + (p.ammoType ? ' · ' + p.ammoType.toUpperCase() : '');
    if (w.ammo == null) this.el.ammoHud.textContent = '∞';
    else {
      const reserve = w.ammo.reduce((n, a) => n + this.game.inventory.count(AMMO_KIND[a] || 'ammo_' + a), 0);
      this.el.ammoHud.innerHTML = `${p.clip}<span style="font-size:11px;color:#8d8779"> / ${reserve}</span>`;
    }
    const room = this.game.rooms[this.game.state.roomId];
    this.el.zoneName.textContent = room ? `${room.name}` : '';
    this.el.objective.textContent = this.game.objective || '';

    if (this.el.routeHud) {
      const sc = this.game.scenario;
      if (this.game.prologue?.active || this.game.chapter?.active) {
        const part = this.game.prologue?.active ? 'PROLOGUE' : 'SHERIFF\'S OFFICE';
        this.el.routeHud.textContent = `${sc.char.name.split(' ')[0]} · ${part}`;
        this.el.routeHud.style.color = '#e0a32a';
      } else {
        this.el.routeHud.textContent = `${sc.char.name.split(' ')[0]} · ${SCENARIOS[sc.scenario].label}`;
        this.el.routeHud.style.color = sc.scenario === 'b' ? '#d2312c' : '#7dfab0';
      }
    }
  }

  /* ---------------- pulse meter ----------------
     An ECG trace whose rate and amplitude are the player's condition:
     FINE = steady 72 bpm, CAUTION = 104 bpm, DANGER = 138 bpm and ragged.
     Drawn into an SVG path so it stays crisp at any size. */
  updatePulse(p) {
    const trace = this.el.pulseTrace;
    if (!trace) return;

    /* ---- death ----
       The heart stops. One short, decaying contraction and then a DEAD FLAT
       LINE that does not scroll. When the body turns, the strip comes back:
       slower and red, because the thing walking around in your clothes is not
       running on a living heart. */
    const dying = p.state === 'dead' || p.deadTimer > 0 || p.turning;
    if (dying) {
      const w = 158, mid = 21;
      const turned = !!p.turning;

      if (!turned && p.deadTimer < 0.9) {
        // ---- the last beat, fading out ----
        const k = Math.max(0, 1 - p.deadTimer / 0.9);
        const pts = [];
        for (let x = 0; x <= w; x += 1) {
          const u = (x / w) * 2;
          let y = 0;
          if (u > 0.86 && u < 0.92) y = Math.sin(((u - 0.86) / 0.06) * Math.PI) * 15 * k;
          pts.push(`${x},${(mid + y).toFixed(1)}`);
        }
        const dPath = 'M' + pts.join(' L');
        trace.setAttribute('d', dPath);
        this.el.pulseTraceGhost.setAttribute('d', dPath);
        trace.setAttribute('stroke', '#7dfab0');
        this.el.pulseTraceGhost.setAttribute('stroke', '#7dfab0');
        trace.setAttribute('opacity', String((0.4 + k * 0.6).toFixed(2)));
        this.el.pulseBpm.textContent = String(Math.round(72 * k));
        this.el.condition.textContent = 'DEAD';
        this.el.condition.className = '';
        return;
      }

      // ---- flat line ----
      const line = `M0,${mid} L${w},${mid}`;
      trace.setAttribute('d', line);
      // no afterimage on a still line — a doubled line just reads as a smudge
      this.el.pulseTraceGhost.setAttribute('d', line);
      this.el.pulseTraceGhost.setAttribute('opacity', '0');
      const col = turned ? '#d2312c' : '#9c968a';
      trace.setAttribute('stroke', col);
      trace.setAttribute('opacity', turned ? '0.85' : '0.8');
      this.el.pulse?.classList.remove('stop', 'warn');
      this.el.pulseBpm.textContent = '0';
      this.el.pulseBpm.style.color = col;
      this.el.condition.textContent = turned ? 'TURNING' : 'DEAD';
      this.el.condition.style.color = col;
      this.el.condition.className = turned ? 'cond-danger' : '';
      return;
    }

    this.el.condition.style.color = '';   // restore the stylesheet colour
    this.el.pulseBpm.style.color = '';
    this.el.pulseTraceGhost.setAttribute('opacity', '');
    this.el.condition.textContent = p.condition;
    this.el.condition.className = p.condition === 'DANGER' ? 'cond-danger'
      : p.condition === 'CAUTION' ? 'cond-caution' : 'cond-fine';

    const cond = p.condition;
    const ratio = Math.max(0, Math.min(1, p.hp / p.maxHp));
    /* Once you have turned, the heart is not beating — it is running backwards.
       The number is NEGATIVE and the trace scrolls right-to-left, so at a glance
       the HUD says "this body is not alive" without a single word of text. */
    const undead = !!p.hasTurned;
    const bpm = undead ? -8 : cond === 'DANGER' ? 138 : cond === 'CAUTION' ? 104 : 72;
    const amp = undead ? 0.85 : cond === 'DANGER' ? 1 : cond === 'CAUTION' ? 0.8 : 0.62;
    const color = undead ? '#cf4438' : cond === 'DANGER' ? '#d2312c' : cond === 'CAUTION' ? '#e8cf4a' : '#7dfab0';

    this.el.pulse.className.baseVal = cond === 'DANGER' ? 'stop' : cond === 'CAUTION' ? 'warn' : '';
    trace.setAttribute('stroke', color);
    this.el.pulseTraceGhost.setAttribute('stroke', color);

    this._pulseT = (this._pulseT || 0) + (1 / 60);
    /* A negative bpm makes `period` negative, which scrolls the whole waveform
       the OTHER WAY — the trace crawls right-to-left, like a recording played in
       reverse. Combined with the negative number and the inverted QRS (the body
       dips instead of spiking) the strip reads unmistakably as "not alive". */
    const period = 60 / bpm;
    const w = 158, h = 30, mid = 21;
    const pts = [];
    for (let x = 0; x <= w; x += 1) {
      const u = ((x / w) * 2 + this._pulseT / period) % 1;   // two beats per sweep
      let y;
      if (u < 0.06) y = -Math.sin((u / 0.06) * Math.PI) * 3 * amp;              // P wave
      else if (u < 0.10) y = 0;
      else if (u < 0.13) y = Math.sin(((u - 0.10) / 0.03) * Math.PI) * 15 * amp; // QRS spike
      else if (u < 0.16) y = -Math.sin(((u - 0.13) / 0.03) * Math.PI) * 5 * amp;
      else if (u < 0.30) y = -Math.sin(((u - 0.16) / 0.14) * Math.PI) * 4 * amp; // T wave
      else y = 0;
      // a failing heart is noisy
      if (cond === 'DANGER') y += (Math.random() - 0.5) * 1.6;
      // the turned body's trace is INVERTED: it dips where a heart would spike
      if (undead) y = -y * 1.25;
      pts.push(`${x},${(mid + y).toFixed(1)}`);
    }
    const d = 'M' + pts.join(' L');
    trace.setAttribute('d', d);
    this.el.pulseTraceGhost.setAttribute('d', d);
    if (this.el.pulseBpm) {
      // negative number, and the label stops claiming you are FINE
      this.el.pulseBpm.textContent = String(bpm);
      if (undead) {
        this.el.condition.textContent = 'UNDEAD';
        this.el.condition.className = 'cond-danger';
      }
    }

    // the trace dims as the player weakens, so the strip itself reads as health
    trace.setAttribute('opacity', (0.35 + ratio * 0.65).toFixed(2));
  }

  setPrompt(text) {
    if (text === this._promptText) return;
    this._promptText = text;
    // promptFilter: the touch build says [USE] where the keyboard says [E]
    if (text) { this.el.prompt.textContent = this.promptFilter ? this.promptFilter(text) : text; this.el.prompt.classList.add('on'); }
    else this.el.prompt.classList.remove('on');
  }

  toast(msg, ms = 2000) {
    this.el.toast.textContent = msg;
    this.el.toast.classList.add('on');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.el.toast.classList.remove('on'), ms);
  }

  subtitle(text, ms = 3200) {
    this.el.subtitle.textContent = text;
    this.el.subtitle.classList.add('on');
    clearTimeout(this._subTimer);
    this._subTimer = setTimeout(() => this.el.subtitle.classList.remove('on'), ms);
  }

  hurtFlash() {
    this.el.hurt.classList.add('on');
    clearTimeout(this._hurtTimer);
    this._hurtTimer = setTimeout(() => this.el.hurt.classList.remove('on'), 220);
  }

  showHUD(show = true) { this.el.hud.classList.toggle('hidden', !show); }

  /* ---------------- the door transition ----------------
     Classic PS1 language: cut to black, show a single door in a spotlight,
     creak it open, then cut to the new room. Total ~1.5 s, and it teaches
     the player "this is a load, but a load in a haunted house". */
  async doorTransition({ label = '', locked = false, ms = 1500 } = {}) {
    const el = this.el.door;
    if (!el || !this.doorScene) { return this.fadeOut(240); }
    el.querySelector('.door-label').textContent = label;
    el.classList.toggle('door-locked', locked);

    const ds = this.doorScene;
    ds.show();

    // make sure there is a context to play into before the cut begins
    if (this.game.audio && !this.game.audio.ready) {
      try { await this.game.audio.init(); } catch (_) {}
    }

    // STEP 1 — the handle turns. Sound leads the picture by a hair so the
    // hand-on-metal reads even on a low frame rate.
    this.game.audio.doorKnob?.();
    await new Promise((r) => setTimeout(r, 480));

    if (locked) {
      // it does not give: the lever springs back and something clunks inside
      this.game.audio.doorLocked?.();
      await new Promise((r) => setTimeout(r, 620));
      ds.hide();
      return;
    }

    // STEP 2 — the weight of it swings in, slowly. The creak runs for exactly
    // as long as the panel is moving.
    this.game.audio.doorCreak(0, ds.duration);
    await new Promise((r) => setTimeout(r, ds.duration * 1000 - 480));
    this.game.audio.doorSlam();
    el.querySelector('.door-label').textContent = '';
    await new Promise((r) => setTimeout(r, 220));
    ds.hide();
  }

  hideDoor() {
    this.doorScene?.hide();
    this.el.door?.classList.add('hidden');
  }

  /** the grab prompt: a mash meter while a zombie holds you */
  setGrabPrompt(v) {
    const el = this.el.grab;
    if (!el) return;
    if (v == null) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.querySelector('.grab-fill').style.width = `${Math.round(v * 100)}%`;
    el.querySelector('.grab-hint').textContent = v > 0.55 ? 'ALMOST FREE' : 'MASH ↑ ↓ ← → TO BREAK FREE';
  }

  fadeOut(ms = 340) {
    return new Promise((res) => {
      this.el.fade.style.transition = `opacity ${ms}ms`;
      this.el.fade.classList.add('on');
      setTimeout(res, ms + 20);
    });
  }
  fadeIn(ms = 380) {
    return new Promise((res) => {
      this.el.fade.style.transition = `opacity ${ms}ms`;
      this.el.fade.classList.remove('on');
      setTimeout(res, ms + 20);
    });
  }

  /* Narrative text is paginated to stay readable on the game screen. */
  dialogue(title, bodyHtml, actions = [{ value: 'ok' }]) {
    if (this.modalOpen) this.closeModal(null);
    const plain = document.createElement('div');
    plain.innerHTML = bodyHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n');
    const paragraphs = (plain.textContent || '').split(/\n+/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const pages = [];
    for (const paragraph of paragraphs) {
      let page = '';
      for (const word of paragraph.split(' ')) {
        if (page && page.length + word.length + 1 > 135) { pages.push(page); page = ''; }
        page += (page ? ' ' : '') + word;
      }
      if (page) pages.push(page);
    }
    this._dialoguePages = pages.length ? pages : [''];
    this._dialogueIndex = 0;
    this._dialogueValue = actions[0]?.value ?? 'ok';
    this.dialogueOpen = true;
    this.modalOpen = true; // preserve gameplay pause and interaction guards
    this.el.dialogueSpeaker.textContent = title || '';
    this.el.dialogue.classList.remove('hidden');
    this.setPrompt('');
    this._showDialoguePage();
    return new Promise(resolve => { this._dialogueResolve = resolve; });
  }

  _showDialoguePage() {
    clearInterval(this._dialogueTimer);
    const text = this._dialoguePages[this._dialogueIndex];
    this._dialogueChars = 0;
    this.el.dialogueText.textContent = '';
    this.el.dialogueNext.textContent = `${this.advanceHint || 'E / ENTER'} · REVEAL ▾`;
    this._dialogueTimer = setInterval(() => {
      this._dialogueChars = Math.min(text.length, this._dialogueChars + 1);
      this.el.dialogueText.textContent = text.slice(0, this._dialogueChars);
      if (this._dialogueChars >= text.length) {
        clearInterval(this._dialogueTimer);
        this.el.dialogueNext.textContent = `${this.advanceHint || 'E / ENTER'} · CONTINUE ▾`;
      }
    }, 25);
  }

  advanceDialogue() {
    if (!this.dialogueOpen) return false;
    const page = this._dialoguePages[this._dialogueIndex];
    if (this._dialogueChars < page.length) {
      clearInterval(this._dialogueTimer);
      this._dialogueChars = page.length;
      this.el.dialogueText.textContent = page;
      this.el.dialogueNext.textContent = `${this.advanceHint || 'E / ENTER'} · CONTINUE ▾`;
    } else if (this._dialogueIndex + 1 < this._dialoguePages.length) {
      this._dialogueIndex++;
      this._showDialoguePage();
    } else {
      this.closeModal(this._dialogueValue);
    }
    return true;
  }

  /* ---------------- modal ---------------- */
  modal(title, bodyHtml, actions = [{ label: 'CLOSE', value: 'ok' }], opts = {}) {
    if (this.dialogueOpen) this.closeModal(null);
    // 'death-card' pins the box to the bottom centre and makes it translucent
    this.el.modal.classList.toggle('death-card', !!opts.deathCard);
    // an optional panel style (the scrolling walkthrough)
    if (this._modalClass) this.el.modal.classList.remove(this._modalClass);
    this._modalClass = opts.className || null;
    if (this._modalClass) this.el.modal.classList.add(this._modalClass);
    // if a modal was already awaiting an answer, resolve it as cancelled first,
    // otherwise its promise dangles forever and its resolver is overwritten
    if (this._modalResolve) {
      const prev = this._modalResolve;
      this._modalResolve = null;
      prev(null);
    }
    this.modalOpen = true;
    this.el.modal.classList.remove('hidden');
    this.el.modalTitle.textContent = title;
    this.el.modalBody.innerHTML = bodyHtml;
    this.el.modalActions.innerHTML = '';
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.textContent = a.label;
      b.dataset.value = a.value ?? a.label;
      b.onclick = () => { this.game.audio.uiSelect(); this.closeModal(a.value ?? a.label); };
      this.el.modalActions.appendChild(b);
    });
    // A modal must ALWAYS have a way out. If every action button is somehow
    // unclickable (paused/faded UI, a lock dialog fired mid-transition, focus
    // stolen by the canvas) the player is trapped with no way to resume. The
    // close button is stamped with data-close so the escape hatch below can
    // find it, and Escape / E are wired as a universal dismiss.
    const box = this.el.modal.querySelector('.modal-box');
    if (box) {
      box.onclick = (e) => {
        // clicking the dark space around the box also dismisses
        if (e.target === this.el.modal) {
          this.game.audio.uiBack();
          this.closeModal(this._firstActionValue ?? null);
        }
      };
    }
    this.el.modal.onclick = (e) => {
      if (e.target === this.el.modal) {
        this.game.audio.uiBack();
        this.closeModal(this._firstActionValue ?? null);
      }
    };
    this._firstActionValue = actions[0]?.value ?? null;
    return new Promise((res) => { this._modalResolve = res; });
  }

  /**
   * Universal cancel for the open modal. Called from the input layer, so a
   * modal can never trap the player: ESC, E, or Enter all dismiss it.
   * Returns true if a modal was open and has now been closed.
   */
  cancelModal() {
    if (!this.modalOpen) return false;
    this.game.audio.uiBack();
    this.closeModal(this._firstActionValue ?? null);
    return true;
  }

  closeModal(value) {
    if (!this.modalOpen) return;
    if (this.dialogueOpen) {
      clearInterval(this._dialogueTimer);
      this.dialogueOpen = false;
      this.modalOpen = false;
      this.el.dialogue.classList.add('hidden');
      const resolve = this._dialogueResolve;
      this._dialogueResolve = null;
      resolve?.(value);
      return;
    }
    this.modalOpen = false;
    this.el.modal.classList.add('hidden');
    this.el.modal.classList.remove('death-card');
    if (this._modalClass) { this.el.modal.classList.remove(this._modalClass); this._modalClass = null; }
    const r = this._modalResolve;
    this._modalResolve = null;
    r && r(value);
  }

  /* ---------------- walkthrough ----------------
     The whole route in one scrolling panel, the player's next step on top.
     Opened from the title menu and the pause menu. */
  showWalkthrough(game) {
    const p = this.modal('WALKTHROUGH', walkthroughHtml(game), [{ label: 'CLOSE', value: 'ok' }], { className: 'walkthrough' });
    this.el.modalBody.scrollTop = 0;
    return p;
  }

  /** arrow keys scroll a long panel (the walkthrough); true if it scrolled */
  scrollModal(dir) {
    const b = this.el.modalBody;
    if (!this.modalOpen || this.dialogueOpen || b.scrollHeight <= b.clientHeight + 2) return false;
    b.scrollTop += dir * 56;
    return true;
  }

  /* ---------------- title ---------------- */
  showTitle(show = true) {
    this.titleOpen = show;
    this.el.title.classList.toggle('hidden', !show);
    if (show && this.game.audio.ready && !this._startingSurvivor) this.game.audio.startTitleMusic();
    if (!show) this.game.audio.stopTitleMusic();
    if (show) {
      const loadBtn = this.el.title.querySelector('button[data-act="load"]');
      if (loadBtn) loadBtn.disabled = Object.keys(SaveSystem.all()).length === 0;
      const zap = SaveSystem.readZap();
      const zapBtn = this.el.title.querySelector('button[data-act="zap"]');
      if (zapBtn) {
        zapBtn.disabled = !zap;
        zapBtn.textContent = zap ? `CONTINUE THE OTHER ROUTE (${CHARACTERS[zap.from.character].name.split(' ')[0]})` : 'CONTINUE THE OTHER ROUTE';
      }
    }
  }

  /* ---------------- keypad ----------------
     A small combination entry. Resolves with the digits typed, or null when
     the player steps away. While it is open it owns the keyboard: the game's
     key hook defers to it (see Game constructor). */
  keypad({ title = 'KEYPAD', length = 4 } = {}) {
    if (this.keypadOpen) return Promise.resolve(null);
    const el = this.el;
    let entry = '';
    const show = () => {
      el.kpScreen.className = '';
      el.kpScreen.textContent = entry.padEnd(length, '-');
    };
    el.kpTitle.textContent = title;
    el.kpKeys.innerHTML = '';
    const press = (k) => {
      if (k === 'CLR') { entry = ''; show(); this.game.audio.uiBack(); return; }
      if (k === 'ENT') { finish(entry.length ? entry : null, true); return; }
      if (entry.length >= length) return;
      entry += k;
      this.game.audio.uiMove();
      show();
      if (entry.length === length) setTimeout(() => finish(entry, true), 180);
    };
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', 'ENT']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = k;
      b.onclick = () => press(k);
      el.kpKeys.appendChild(b);
    }
    if (el.kpClose) el.kpClose.onclick = () => finish(null, false);
    show();
    el.keypad.classList.remove('hidden');
    this.keypadOpen = true;
    this.modalOpen = true;
    let done = false, resolveFn;
    const onKey = (e) => {
      if (e.repeat) return;
      const digit = /^(Digit|Numpad)([0-9])$/.exec(e.code);
      if (digit) { e.preventDefault(); press(digit[2]); return; }
      if (e.code === 'Backspace') { e.preventDefault(); entry = entry.slice(0, -1); show(); return; }
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'KeyE') { e.preventDefault(); press('ENT'); return; }
      if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); finish(null, false); }
    };
    const finish = (value, tried) => {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey, true);
      el.keypad.classList.add('hidden');
      this.keypadOpen = false;
      this.modalOpen = false;
      this.game.input.clear();
      if (!tried) this.game.audio.uiBack();
      resolveFn(value);
    };
    window.addEventListener('keydown', onKey, true);
    return new Promise((resolve) => { resolveFn = resolve; });
  }

  /* ---------------- scenario select ---------------- */
  async showScenarioSelect(game) {
    if (this._startingSurvivor) return;
    this._survivorPicking = true;
    const pending = this.modal('SELECT YOUR SURVIVOR',
      '<p class="survivor-prompt">Choose who will enter the station.</p>', [
        { label: 'LEON', value: 'leon' },
        { label: 'CLAIRE', value: 'claire' },
      ]);
    // Escape cancels instead of implicitly selecting the first survivor.
    this._firstActionValue = null;
    this.el.modalActions.classList.add('survivor-actions');
    this.el.modalActions.querySelector('button')?.focus();
    const choice = await pending;
    this.el.modalActions.classList.remove('survivor-actions');
    this._survivorPicking = false;
    if (choice !== 'leon' && choice !== 'claire') return;
    this._startingSurvivor = true;
    this.el.title.classList.add('starting');
    try {
      this.toast('ENTERING THE STATION…', 5000);
      await game.audio.playSurvivorIntro();
      await this.beginRun(game, choice, 'a', 'standard');
    } finally {
      this._startingSurvivor = false;
      this.el.title.classList.remove('starting');
    }
  }

  showScenarioPick(game, charId) {
    const meta = SaveSystem.meta();
    const zap = SaveSystem.readZap();
    const char = CHARACTERS[charId];
    const aUnlocked = true;
    const bCleared = !!meta.clears?.[`${charId}_b`];
    const aCleared = !!meta.clears?.[`${charId}_a`];
    const bUnlocked = SaveSystem.isScenarioUnlocked(charId, 'b') || !!zap;
    const diffKeys = Object.keys(DIFFICULTIES);
    const diffIdx = diffKeys.indexOf(this._diffId || 'standard');

    const body = `
      <div style="font-size:12px;line-height:1.9;color:#a9a291">
        <b style="color:#d8d0bd">${char.name}</b> — ${char.role}<br>
        <span style="color:#8d8779">${char.desc}</span>
      </div>
      <div class="pick-grid" style="margin-top:14px">
        <button class="pick-card" data-scen="a">
          <div class="pick-name" style="color:#7dfab0">SCENARIO A</div>
          <div class="pick-role">${char.scenarioA}</div>
          <div class="pick-desc">${SCENARIOS.a.desc}</div>
          <div class="pick-meta">${aCleared ? '<span style="color:#7dfab0">CLEARED · ' + fmtPlay(meta.clears[charId + '_a'].best) + '</span>' : 'STANDARD PRESSURE'}</div>
        </button>
        <button class="pick-card" data-scen="b" ${bUnlocked ? '' : 'disabled style="opacity:.4"'}>
          <div class="pick-name" style="color:#d2312c">SCENARIO B</div>
          <div class="pick-role">${char.scenarioB}</div>
          <div class="pick-desc">${bUnlocked ? SCENARIOS.b.desc : 'Locked — clear Scenario A, or continue from a completed route.'}</div>
          <div class="pick-meta">${bCleared ? '<span style="color:#d2312c">CLEARED · ' + fmtPlay(meta.clears[charId + '_b'].best) + '</span>' : (bUnlocked ? 'INHERITS WORLD STATE' : 'LOCKED')}</div>
        </button>
      </div>
      <div style="margin-top:14px;font-size:10px;color:#8d8779">
        DIFFICULTY: <b style="color:#e0a32a">${DIFFICULTIES[diffKeys[diffIdx]].label}</b> — ${DIFFICULTIES[diffKeys[diffIdx]].desc}
      </div>`;

    const actions = [
      { label: 'SCENARIO A', value: 'a' },
      { label: bUnlocked ? 'SCENARIO B' : 'B (LOCKED)', value: bUnlocked ? 'b' : null },
      { label: 'DIFFICULTY', value: 'diff' },
      { label: 'BACK', value: null },
    ];

    const routeModal = this.modal(`CHOOSE ROUTE — ${char.name.split(' ')[0]}`, body, actions);
    this.el.modalBody.querySelectorAll('.pick-card[data-scen]').forEach((card) => {
      if (card.disabled) return;
      card.onclick = () => {
        this.game.audio.uiSelect();
        this.closeModal(card.dataset.scen);
      };
    });

    routeModal.then((v) => {
      if (v === 'diff') {
        this._diffId = diffKeys[(diffIdx + 1) % diffKeys.length];
        this.showScenarioPick(game, charId);
        return;
      }
      if (v === 'a' || v === 'b') this.beginRun(game, charId, v, diffKeys[diffIdx]);
    });
  }

  async beginRun(game, charId, scenario, difficulty) {
    this.closeModal('start');
    this.toast('PREPARING AUDIO…');
    await game.audio.prepare();
    this.showTitle(false);
    game.startRun({ character: charId, scenario, difficulty, carryover: scenario === 'b' });
    await game.loadRoom('checkpoint', null, {});
    game.ui.fadeIn(600);

    const sc = game.scenario;
    game.ui.subtitle(`${sc.char.name} — Raccoon City, 29 September 1998. Talk to the officer before entering the station.`, 6500);
    game.setObjective('Speak to Officer Morgan, then enter the Main Hall.');
    game.refreshHUD();
  }

  /* ---------------- typewriter: a panel, not a pause ----------------
     The save card docks in the corner and the room keeps moving behind it, so
     writing your progress is a decision you make while something is coming. */
  openTypewriterCard(game) {
    const limited = game.difficulty.ribbons && !game.infiniteRibbons;
    const ribbons = game.infiniteRibbons ? Infinity : game.inventory.count('ink_ribbon');
    if (limited && ribbons <= 0) {
      this.toast('THE RIBBON SPOOL IS EMPTY');
      game.audio.uiError();
      return;
    }
    const saves = SaveSystem.all();
    this.el.tcBody.innerHTML = `<b>Record your progress?</b><br>The keys are cold. The room is not.`;
    this.el.tcRibbons.textContent = `INK RIBBONS: ${ribbons === Infinity ? '∞' : ribbons}`;
    this.el.tcSlots.innerHTML = '';
    for (const slot of ['slot1', 'slot2', 'slot3']) {
      const b = document.createElement('button');
      b.innerHTML = `${saves[slot] ? 'OVERWRITE' : 'SAVE TO'} ${slot.toUpperCase()}` +
        `<span>${saves[slot] ? (saves[slot].label || '').slice(0, 18) : 'EMPTY'}</span>`;
      b.onclick = () => {
        game.audio.uiSelect();
        game.doSave(slot);
        this.closeTypewriterCard();
      };
      this.el.tcSlots.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.innerHTML = 'STEP AWAY<span>ESC</span>';
    cancel.onclick = () => this.closeTypewriterCard();
    this.el.tcSlots.appendChild(cancel);

    this.el.typeCard.classList.remove('hidden');
    this.typeCardOpen = true;
    game.audio.typewriter();
  }

  closeTypewriterCard() {
    this.el.typeCard.classList.add('hidden');
    this.typeCardOpen = false;
    this.doorScene = new DoorScene();
  }

  /* ---------------- clear all saves ---------------- */
  async confirmWipeSaves(game) {
    const saves = Object.keys(SaveSystem.all()).length;
    const meta = SaveSystem.meta();
    const clears = Object.keys(meta.clears || {}).length;
    if (!saves && !clears && !SaveSystem.readZap()) {
      this.toast('There is nothing to clear.');
      return;
    }
    const yes = await this.modal('CLEAR ALL SAVES', `
      <b style="color:#d2312c">This cannot be undone.</b><br><br>
      <span style="color:#8d8779">
      ${saves} save slot${saves === 1 ? '' : 's'}, ${clears} cleared route${clears === 1 ? '' : 's'} and all
      Zapping carryover will be erased. The route unlocks go back to Scenario A only.
      </span>`, [
      { label: 'CLEAR EVERYTHING', value: 'yes' },
      { label: 'KEEP MY DATA', value: null },
    ]);
    if (yes !== 'yes') return;
    SaveSystem.wipeAll();
    this.showTitle(true);           // refresh CONTINUE / ZAPPING buttons
    this.toast('ALL SAVE DATA CLEARED');
    this.game.audio.uiError();
  }

  /* ---------------- load menu ---------------- */
  async showLoadMenu(game) {
    const saves = SaveSystem.all();
    const keys = Object.keys(saves);
    if (!keys.length) { this.toast('No save data.'); return; }
    const body = keys.map((k) => {
      const s = saves[k];
      return `<div style="margin-bottom:9px;border-left:2px solid #8d0f10;padding-left:9px">
        <b style="color:#e0a32a">${k.toUpperCase()}</b> · ${s.label}<br>
        <span style="color:#6f6a5e;font-size:10px">${new Date(s.savedAt).toLocaleString()}</span></div>`;
    }).join('');
    const actions = keys.map((k) => ({ label: 'LOAD ' + k.toUpperCase(), value: k }));
    actions.push({ label: 'CANCEL', value: null });
    const pick = await this.modal('CONTINUE', body, actions);
    if (pick) {
      this.toast('PREPARING AUDIO…');
      await game.audio.prepare();
      this.showTitle(false);
      await game.loadSave(pick);
    }
  }

  /* ---------------- options ---------------- */
  async showOptions(game) {
    const c = await this.modal('OPTIONS', `
      <div style="line-height:2;font-size:11px">
        <b style="color:#d8d0bd">CONTROLS</b><br>
        <span style="color:#8d8779">↑/W walk · ↓/S back · ←→/AD pivot · SHIFT jog/run<br>
        Q quick-turn 180° · SPACE dodge · R aim (hold) · F fire<br>
        E interact · I inventory · ESC pause</span><br><br>
        <b style="color:#d8d0bd">LOST?</b><br>
        <span style="color:#8d8779">The line in the top-right corner always names the next step,
        and WALKTHROUGH (title or pause menu) has the whole route and every code.
        When Nora walks behind a wall, her blue outline and arrow show where she is facing.</span><br><br>
        <b style="color:#d8d0bd">SAVING</b><br>
        <span style="color:#8d8779">Typewriters save for free. Died? RETRY ROOM keeps everything
        you were carrying.</span>
      </div>`, [
      { label: 'TOGGLE MUTE', value: 'mute' },
      { label: 'LOW-RES: ' + (game.renderer.resScale < 0.5 ? 'ON' : 'OFF'), value: 'res' },
      { label: 'CLOSE', value: null },
    ]);
    if (c === 'mute') { const m = game.audio.toggleMute(); this.toast(m ? 'MUTED' : 'UNMUTED'); this.showOptions(game); }
    if (c === 'res') { game.renderer.setResolutionScale(game.renderer.resScale < 0.5 ? 0.85 : 0.15); this.showOptions(game); }
  }

  async bootProgress(steps, preload = Promise.resolve()) {
    const fill = $('bootFill');
    const hint = $('bootHint');
    for (let i = 0; i < steps.length; i++) {
      hint.textContent = steps[i] + '…';
      fill.style.width = `${((i + 1) / steps.length) * 80}%`;
      await new Promise((r) => setTimeout(r, 160 + Math.random() * 120));
    }
    hint.textContent = 'PRELOADING AUDIO…';
    fill.style.width = '90%';
    await preload;
    hint.textContent = 'READY';
    fill.style.width = '100%';
    $('boot').classList.add('gone');
    setTimeout(() => $('boot')?.remove(), 700);
  }
}

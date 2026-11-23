// ============================================================
// audio.js — sampled UI sounds plus procedural SFX, ambience and stings.
// ============================================================

import { haptic } from '../platform.js';

// Only explicitly named assets are mapped; numbered files need identification.
const SAMPLE_FILES = {
  uiMove: 'CURSOR (2).mp3', uiSelect: 'DECIDE.mp3', uiBack: 'Cancel (2).mp3',
  shoot: 'sounds/Weapons/shoot.mp3', swoosh: 'sounds/Weapons/swoosh.mp3',
  shellLand: 'sounds/Weapons/expelled-bullet-hitting-the-floor.mp3',
  reloadBegin: 'sounds/Weapons/reload-begin.mp3', reloadEnd: 'sounds/Weapons/reload-end.mp3',
  dryFire: 'sounds/Weapons/shoot-no-bullet.mp3',
  bodyFall: 'sounds/Rooms effect/fallen-down.mp3',
  doorOpen: 'sounds/Doors/door-opening.mp3', doorClose: 'sounds/Doors/door-closing.mp3',
  step1: 'sounds/Rooms effect/footstep-1.mp3', step2: 'sounds/Rooms effect/footstep-2.mp3',
  bite1: 'sounds/enemies/bite-sound-1.mp3', bite2: 'sounds/enemies/bite-sound-2.mp3',
  ...Object.fromEntries([1, 2, 3, 4].map(n => [`moan${n}`, `sounds/enemies/zombie-moan-${n}.mp3`])),
  ...Object.fromEntries(['claire', 'leo'].flatMap(who => [
    [`${who}Death`, `sounds/Voice, hurt effects/${who}-dies.mp3`],
    ...[1, 2, 3].map(n => [`${who}Hurt${n}`, `sounds/Voice, hurt effects/${who}-hurt-${n}.mp3`]),
  ])),
  titleMusic: 'sounds/Background Music/intro-reading.mp3',
  survivorIntro: 'sounds/Voice, hurt effects/CORE17 00002.mp3',
  newGame: 'sounds/Voice, hurt effects/CORE18 00002.mp3',
  explosion: 'sounds/Rooms effect/ROOM10A.mp3',
  ambientIndoor: 'sounds/Background Music/indoors.mp3',
  ambientHall: 'sounds/Background Music/indoors2.mp3',
};

/* Where a sample's bytes come from. Locally: the sound folder next to the
   page. The Astrocade build ships no third-party audio, so it installs its own
   resolver that maps a few names to the platform CDN and answers null for the
   rest, which then fall back to the synthesized sounds. */
let resolveSample = (name) => {
  const file = SAMPLE_FILES[name];
  return file ? 'assets/Resident Evil 2 SFX/' + file.split('/').map(encodeURIComponent).join('/') : null;
};
export function setSampleResolver(fn) { resolveSample = fn; }
/** per-sample loudness trims, for swapped-in recordings mastered louder or softer */
const SAMPLE_GAIN = {};
export function setSampleGains(g) { Object.assign(SAMPLE_GAIN, g); }

/** character id -> recorded hurt/death clip set (see SAMPLE_FILES) */
const VOICE_SETS = { leon: 'leo', claire: 'claire', hale: 'claire', calloway: 'leo' };

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.master = null;
    this.bus = {};
    this.ambienceOn = false;
    this._ambNodes = [];
    this.volume = 0.85;
    this.muted = false;
    this.samples = new Map();
    this._sampleLoads = new Map();
    this._sampleBytes = new Map();
    this._preloadPromise = null;
    this._ambienceGeneration = 0;
    this._titleGeneration = 0;
  }

  async init() {
    if (this.ready) return;
    if (this._initPromise) return this._initPromise;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    // NOTE: never await resume() — a blocked/suspended context can leave the
    // promise pending forever and would stall the whole boot sequence.
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    document.addEventListener('pointerdown', () => {
      if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    }, { passive: true });

    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 22; comp.ratio.value = 8;
    comp.attack.value = 0.004; comp.release.value = 0.22;
    this.master.connect(comp).connect(c.destination);

    // ---- reverb from synthesized impulse (smoother, no files) ----
    this.reverb = c.createConvolver();
    this.reverb.buffer = this._impulse(2.6, 2.4);
    this.revBus = c.createGain();
    this.revBus.gain.value = 0.5;
    this.revBus.connect(this.reverb).connect(this.master);

    this.bus = {
      sfx: this._gain(0.9),      // dry gameplay
      world: this._gain(1.15),   // positional-ish — needs to clear the ambience bed
      music: this._gain(0.5),
      ui: this._gain(0.65),
    };
    Object.values(this.bus).forEach((g) => g.connect(this.master));
    this.bus.world.connect(this.revBus);
    this.bus.music.connect(this.revBus);

    this.noise = this._noiseBuffer(2.0);
    this.ready = true;
    // Decode in the background as soon as a gesture unlocks audio.
    this._decodePromise = this._loadSamples();
  }

  // Fetch ahead of the first gesture; decoding still uses the unlocked context.
  preload() {
    if (this._preloadPromise) return this._preloadPromise;
    this._preloadPromise = Promise.all(Object.entries(SAMPLE_FILES).map(async ([name, file]) => {
      const url = resolveSample(name);
      if (!url) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        this._sampleBytes.set(name, await response.arrayBuffer());
      } catch (err) {
        console.warn(`Could not preload audio sample ${file}`, err);
      } finally { clearTimeout(timer); }
    }));
    return this._preloadPromise;
  }

  async prepare() {
    await this.init();
    await this._decodePromise;
  }

  async _loadSample(name) {
    if (this.samples.has(name)) return this.samples.get(name);
    if (this._sampleLoads.has(name)) return this._sampleLoads.get(name);
    const file = SAMPLE_FILES[name];
    const url = file ? resolveSample(name) : null;
    if (!url) return null;
    const promise = (async () => {
      try {
        if (this._preloadPromise) await this._preloadPromise;
        let bytes = this._sampleBytes.get(name);
        if (!bytes) {
          // A failed preload should not permanently silence a track.
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10000);
          try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            bytes = await response.arrayBuffer();
          } finally { clearTimeout(timer); }
        }
        const buffer = await this.ctx.decodeAudioData(bytes.slice(0));
        this._sampleBytes.delete(name);
        this.samples.set(name, buffer);
        return buffer;
      } catch (err) {
        console.warn(`Could not load audio sample ${file}`, err);
        return null;
      } finally {
        this._sampleLoads.delete(name);
      }
    })();
    this._sampleLoads.set(name, promise);
    return promise;
  }

  async _loadSamples() {
    await Promise.all(Object.keys(SAMPLE_FILES).map(name => this._loadSample(name)));
  }

  async _startRoomSample(profile) {
    const generation = this._ambienceGeneration;
    const name = profile === 'corridor' ? 'ambientHall' : 'ambientIndoor';
    const buffer = await this._loadSample(name);
    if (!this.ambienceOn || generation !== this._ambienceGeneration) return;
    if (!buffer) {
      this._startProceduralAmbience(profile);
      return;
    }
    const source = this.ctx.createBufferSource();
    const volume = this.ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    volume.gain.value = 0.8;
    source.connect(volume).connect(this.bus.music);
    source.start();
    this._roomSample = { source, volume };
  }

  async startTitleMusic() {
    if (!this.ready || this._titleMusic) return;
    const generation = ++this._titleGeneration;
    const buffer = await this._loadSample('titleMusic');
    if (!buffer || generation !== this._titleGeneration || this._titleMusic) return;
    const source = this.ctx.createBufferSource();
    const volume = this.ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    volume.gain.value = 0.7 * (SAMPLE_GAIN.titleMusic ?? 1);
    source.connect(volume).connect(this.bus.music);
    source.start();
    this._titleMusic = { source, volume };
  }

  stopTitleMusic() {
    this._titleGeneration++;
    if (!this._titleMusic) return;
    try { this._titleMusic.source.stop(); } catch (_) {}
    this._titleMusic.source.disconnect();
    this._titleMusic.volume.disconnect();
    this._titleMusic = null;
  }

  async playSurvivorIntro() {
    await this.prepare();
    this.stopTitleMusic();
    if (!this.ready) return;
    const buffer = await this._loadSample('survivorIntro');
    if (!buffer) return;
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (_) { return; }
      if (this.ctx.state === 'suspended') return;
    }
    await new Promise(resolve => {
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.bus.music);
      source.onended = () => { source.disconnect(); resolve(); };
      try { source.start(); } catch (_) { source.disconnect(); resolve(); }
    });
  }

  _playSample(name, { bus = 'sfx', gain = 1, pan = 0 } = {}) {
    const buffer = this.samples.get(name);
    if (!this.ready || !buffer) return false;
    const source = this.ctx.createBufferSource();
    const volume = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    source.buffer = buffer;
    volume.gain.value = gain * (SAMPLE_GAIN[name] ?? 1);
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(volume).connect(panner).connect(this.bus[bus] || this.bus.sfx);
    source.start();
    return true;
  }

  /* ---------------- primitives ---------------- */
  _gain(v = 1) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  _noiseBuffer(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _impulse(dur, decay) {
    const c = this.ctx, n = Math.floor(c.sampleRate * dur);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (0.6 + 0.4 * Math.sin(t * 90));
      }
    }
    return b;
  }

  get t() { return this.ctx.currentTime; }

  /** noise burst through filter */
  _burst({ dur = 0.2, freq = 1200, q = 1, type = 'bandpass', gain = 0.4, attack = 0.002, bus = 'sfx', pan = 0, rate = 1 }) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise; src.playbackRate.value = rate;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    const t0 = this.t;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.bus[bus] || this.bus.sfx);
    src.start(t0); src.stop(t0 + dur + 0.02);
    return { src, f, g };
  }

  /** tonal blip */
  _tone({ freq = 440, to = null, dur = 0.15, type = 'sine', gain = 0.25, attack = 0.005, bus = 'sfx', pan = 0, detune = 0 }) {
    const c = this.ctx, t0 = this.t;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    o.connect(g).connect(p).connect(this.bus[bus] || this.bus.sfx);
    o.start(t0); o.stop(t0 + dur + 0.02);
    return o;
  }

  /** simple FM voice for growls / growl-ish creature sounds */
  _fm({ carrier = 120, mod = 60, index = 300, dur = 0.6, gain = 0.3, pan = 0, bus = 'world', slide = 1 }) {
    const c = this.ctx, t0 = this.t;
    const car = c.createOscillator(); car.type = 'sawtooth'; car.frequency.value = carrier;
    const m = c.createOscillator(); m.type = 'square'; m.frequency.value = mod;
    const mg = c.createGain(); mg.gain.value = index;
    m.connect(mg).connect(car.frequency);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 6;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    car.frequency.exponentialRampToValueAtTime(Math.max(30, carrier * slide), t0 + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    car.connect(lp).connect(g).connect(p).connect(this.bus[bus] || this.bus.world);
    car.start(t0); m.start(t0);
    car.stop(t0 + dur + 0.05); m.stop(t0 + dur + 0.05);
  }

  /* ---------------- gameplay SFX ---------------- */
  /**
   * A footstep you can actually hear, in a big empty stone building.
   *
   * Three things make it read:
   *   1. a heavy low body (the weight going down) — this is the loud part
   *   2. a bright transient on top (heel / grit)
   *   3. a discrete slap-back ECHO off the corridor walls, in the reverb bus
   *
   * `vol` is multiplied by STEP_GAIN so the old call sites keep working but the
   * result is roughly 3x louder than before.
   */
  footstep(surface = 'wet', vol = 0.22, pan = 0, echo = true) {
    if (!this.ready) return;
    if (this._playSample(Math.random() < 0.5 ? 'step1' : 'step2', { gain: Math.min(1, vol * 2), pan })) return;
    const v = vol * 3.1;

    // ---- the weight ----
    if (surface === 'wet') {
      this._burst({ dur: 0.17, freq: 620, q: 0.7, gain: v * 1.15, pan, bus: 'sfx' });
      this._tone({ freq: 118, to: 52, dur: 0.15, type: 'sine', gain: v * 0.85, pan });
      this._burst({ dur: 0.07, freq: 2600, q: 1.5, gain: v * 0.5, pan, bus: 'sfx' });
    } else if (surface === 'metal') {
      this._tone({ freq: 200, to: 62, dur: 0.16, type: 'triangle', gain: v * 0.95, pan });
      this._tone({ freq: 96, to: 48, dur: 0.2, type: 'sine', gain: v * 0.8, pan });
      this._burst({ dur: 0.1, freq: 3300, q: 2.6, gain: v * 0.6, pan, bus: 'sfx' });
    } else if (surface === 'wood') {
      this._burst({ dur: 0.15, freq: 330, q: 1.1, gain: v * 1.1, pan, bus: 'sfx' });
      this._tone({ freq: 124, to: 58, dur: 0.14, type: 'sine', gain: v * 0.9, pan });
    } else { // carpet / stone
      this._burst({ dur: 0.14, freq: 520, q: 0.6, gain: v * 1.0, pan, bus: 'sfx' });
      this._tone({ freq: 108, to: 50, dur: 0.13, type: 'sine', gain: v * 0.7, pan });
    }

    // ---- the room answering back ----
    if (!echo) return;
    // two taps: a close wall slap and a longer hall tail
    const taps = [
      { at: 0.085, gain: 0.42, freq: 900, dur: 0.10, p: pan * 0.4 },
      { at: 0.19, gain: 0.26, freq: 640, dur: 0.14, p: -pan * 0.7 },
      { at: 0.34, gain: 0.14, freq: 480, dur: 0.20, p: pan * 0.9 },
    ];
    for (const t of taps) {
      setTimeout(() => {
        if (!this.ready) return;
        this._burst({ dur: t.dur, freq: t.freq, q: 0.8, gain: v * t.gain, pan: t.p, bus: 'world' });
      }, t.at * 1000);
    }
    // and a low thump bouncing back off the far end of the room
    setTimeout(() => {
      if (!this.ready) return;
      this._tone({ freq: 92, to: 44, dur: 0.26, type: 'sine', gain: v * 0.30, pan: -pan * 0.5, bus: 'world' });
    }, 210);
  }

  /**
   * A zombie's step. Deliberately unlike the player's: no crisp heel strike, no
   * bright transient. It is a heavy, flat, dragging scuff — the bad leg is
   * dragged, so the toe scrapes instead of landing. Low-passed so it reads as
   * dull and far away, with a faint fabric/leather creak on top.
   */
  zombieFootstep(pan = 0, att = 0.6, dragging = false) {
    if (!this.ready) return;
    const v = att * (dragging ? 0.9 : 1);
    // weight of the body settling onto the floor
    this._tone({ freq: dragging ? 78 : 92, to: 40, dur: dragging ? 0.3 : 0.22,
                 type: 'sine', gain: 0.30 * v, pan, bus: 'world' });
    // the flat, dull slap of a foot that does not lift properly
    this._burst({ dur: dragging ? 0.34 : 0.16, freq: dragging ? 340 : 620,
                  q: 0.7, gain: 0.26 * v, pan, bus: 'world', type: 'lowpass' });
    if (dragging) {
      // the scrape: filtered noise sliding down in pitch
      const b = this._burst({ dur: 0.36, freq: 1500, q: 2.2, gain: 0.16 * v,
                              pan, bus: 'world', type: 'bandpass' });
      try { b.f.frequency.exponentialRampToValueAtTime(420, this.t + 0.34); } catch {}
      // loose change / keys rattling in a pocket
      if (Math.random() < 0.4) {
        this._burst({ dur: 0.09, freq: 3800, q: 3, gain: 0.05 * v, pan, bus: 'world' });
      }
    }
  }

  /** the dragged foot: a filtered scrape, layered on top of the footstep */
  zombieDrag(pan = 0, att = 1) {
    if (!this.ready) return;
    const v = att;
    const b = this._burst({ dur: 0.34, freq: 1400, q: 2.0, gain: 0.11 * v, pan, bus: 'world', type: 'bandpass' });
    try { b.f.frequency.exponentialRampToValueAtTime(380, this.t + 0.32); } catch {}
    this._tone({ freq: 76, to: 44, dur: 0.26, type: 'sine', gain: 0.07 * v, pan, bus: 'world' });
  }

  gunshot(kind = 'handgun', pan = 0) {
    if (!this.ready) return;
    if (kind === 'handgun' && this._playSample('shoot', { pan })) return;
    if (kind === 'knife' && this._playSample('swoosh', { pan })) return;
    const cfg = {
      handgun: { f: 1800, dur: 0.16, g: 0.5, body: 220, toneTo: 60 },
      shotgun: { f: 900, dur: 0.4, g: 0.8, body: 120, toneTo: 34 },
      magnum: { f: 700, dur: 0.5, g: 0.9, body: 90, toneTo: 28 },
      grenade: { f: 500, dur: 0.55, g: 0.85, body: 70, toneTo: 24 },
      knife: { f: 3000, dur: 0.1, g: 0.25, body: 400, toneTo: 200 },
    }[kind] || {};
    if (kind === 'knife') {
      this._burst({ dur: 0.12, freq: 4200, q: 2, gain: 0.3, pan, type: 'highpass' });
      return;
    }
    this._burst({ dur: cfg.dur, freq: cfg.f, q: 0.6, gain: cfg.g, pan, type: 'lowpass' });
    this._burst({ dur: cfg.dur * 0.5, freq: 5200, q: 0.8, gain: cfg.g * 0.4, pan, type: 'highpass' });
    this._tone({ freq: cfg.body, to: cfg.toneTo, dur: cfg.dur * 1.4, type: 'triangle', gain: cfg.g * 0.55, pan });
  }

  dryFire() { if (!this.ready || this._playSample('dryFire')) return; this._burst({ dur: 0.05, freq: 2600, q: 4, gain: 0.18, type: 'bandpass', bus: 'ui' }); }

  shellLand(pan = 0) {
    if (!this.ready || this._playSample('shellLand', { pan, gain: 0.65 })) return;
    this._tone({ freq: 1900, to: 1100, dur: 0.08, type: 'triangle', gain: 0.08, pan });
  }

  /**
   * Two sampled reload cues, timed to the animation:
   *   0  fresh magazine seated
   *   1  slide racked
   */
  reload(stage = 0) {
    if (!this.ready) return;
    const sample = stage === 0 ? 'reloadBegin' : stage === 1 ? 'reloadEnd' : null;
    if (sample && this._playSample(sample)) return;
    if (stage === 0) {
      // small catch, then the magazine sliding out and dropping
      this._burst({ dur: 0.03, freq: 2200, q: 6, gain: 0.20, bus: 'sfx' });
      this._burst({ dur: 0.14, freq: 900, q: 2.4, gain: 0.14, bus: 'sfx' });
      this._tone({ freq: 300, to: 140, dur: 0.16, type: 'triangle', gain: 0.07, bus: 'sfx' });
    } else if (stage === 1) {
      // the mag seats: dull metal on metal, with body
      this._burst({ dur: 0.05, freq: 1700, q: 3.2, gain: 0.30, bus: 'sfx' });
      this._burst({ dur: 0.10, freq: 620, q: 1.4, gain: 0.20, bus: 'sfx' });
      this._tone({ freq: 190, to: 120, dur: 0.11, type: 'square', gain: 0.10, bus: 'sfx' });
    } else if (stage === 2) {
      // slide racked: sharp snap, metallic ring, spring twang
      this._burst({ dur: 0.04, freq: 3400, q: 3, gain: 0.32, bus: 'sfx' });
      this._burst({ dur: 0.09, freq: 1500, q: 2, gain: 0.22, bus: 'sfx' });
      this._tone({ freq: 2100, to: 900, dur: 0.09, type: 'sawtooth', gain: 0.07, bus: 'sfx' });
      this._tone({ freq: 240, to: 180, dur: 0.14, type: 'triangle', gain: 0.09, bus: 'sfx' });
    } else {
      this._burst({ dur: 0.05, freq: 1300, q: 5, gain: 0.2, bus: 'sfx' });
    }
  }

  hitFlesh(pan = 0) {
    if (!this.ready) return;
    this._burst({ dur: 0.14, freq: 320, q: 1.6, gain: 0.4, pan, type: 'lowpass' });
    this._burst({ dur: 0.06, freq: 1800, q: 1, gain: 0.16, pan });
  }
  hitWall(pan = 0) { if (!this.ready) return; this._burst({ dur: 0.07, freq: 3000, q: 3, gain: 0.18, pan }); }

  explosion(pan = 0) {
    haptic('thud');                 // every blast in the game comes through here
    if (!this.ready || this._playSample('explosion', { bus: 'sfx', pan })) return;
    this._burst({ dur: 1.1, freq: 480, q: 0.5, gain: 0.95, pan, type: 'lowpass', rate: 0.6 });
    this._burst({ dur: 0.9, freq: 160, q: 0.7, gain: 0.8, pan, type: 'lowpass', rate: 0.4 });
    this._tone({ freq: 90, to: 22, dur: 1.2, type: 'sine', gain: 0.7, pan });
    this._burst({ dur: 0.25, freq: 5000, q: 0.6, gain: 0.35, pan, type: 'highpass' });
  }

  /** the small metallic click of a handle turning */
  doorKnob(pan = 0) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1400, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.07);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.30, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 3;
    osc.connect(bp); bp.connect(g);
    g.connect(this.bus?.sfx || this.ctx.destination);
    osc.start(t); osc.stop(t + 0.14);
    // the lever catching, then the latch letting go a beat later
    this._burst({ dur: 0.07, freq: 1500, q: 2.4, gain: 0.20, pan, type: 'bandpass', bus: 'sfx' });
    setTimeout(() => {
      if (!this.ready) return;
      this._burst({ dur: 0.09, freq: 620, q: 2.0, gain: 0.26, pan, type: 'bandpass', bus: 'sfx' });
      this._tone({ freq: 260, to: 150, dur: 0.08, type: 'square', gain: 0.08, pan, bus: 'sfx' });
    }, 130);
  }

  /** a door that will not open: dead thunk, no give */
  doorLocked(pan = 0) {
    if (!this.ready) return;
    this._burst({ dur: 0.20, freq: 150, q: 1.1, gain: 0.30, pan, type: 'lowpass', bus: 'world' });
    this._burst({ dur: 0.09, freq: 2600, q: 2.0, gain: 0.07, pan, type: 'highpass', bus: 'sfx' });
  }

  /**
   * The hinge, complaining, for as long as the door is moving.
   * `dur` matches the swing in doorScene.js (1.65 s) so the sound and the
   * picture stop together.
   */
  /**
   * A wooden drawer being pulled open: a short dry scrape plus a knock as it
   * hits the end of its runners. Deliberately quiet — you are meant to be
   * listening for something else while you do this.
   */
  drawerSlide() {
    if (!this.ready) return;
    const c = this.ctx, t0 = this.t;

    // scrape: filtered noise sweeping down as the wood drags
    const len = Math.floor(c.sampleRate * 0.30);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[i] = (Math.random() * 2 - 1) * (1 - t) * (0.5 + 0.5 * Math.sin(t * 40));
    }
    const src = c.createBufferSource(); src.buffer = buf;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1500, t0);
    bp.frequency.exponentialRampToValueAtTime(420, t0 + 0.30);
    bp.Q.value = 1.6;
    const g = c.createGain();
    g.gain.setValueAtTime(0.10, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.30);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t0); src.stop(t0 + 0.31);

    // the thunk when it stops
    const o = c.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(150, t0 + 0.26);
    o.frequency.exponentialRampToValueAtTime(68, t0 + 0.38);
    const g2 = c.createGain();
    g2.gain.setValueAtTime(0, t0 + 0.26);
    g2.gain.linearRampToValueAtTime(0.13, t0 + 0.28);
    g2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.40);
    o.connect(g2).connect(this.master);
    o.start(t0 + 0.26); o.stop(t0 + 0.41);
  }

  doorCreak(pan = 0, dur = 1.7) {
    if (!this.ready) return;
    if (this._playSample('doorOpen', { bus: 'world', pan })) return;
    const c = this.ctx, t0 = this.t;

    // low wooden groan: two saws a hair apart, swept through a resonant band
    for (let k = 0; k < 2; k++) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(88 + k * 3, t0);
      o.frequency.linearRampToValueAtTime(210 + k * 6, t0 + dur * 0.45);
      o.frequency.linearRampToValueAtTime(132 + k * 4, t0 + dur * 0.8);
      o.frequency.linearRampToValueAtTime(165, t0 + dur);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass';
      bp.frequency.setValueAtTime(700, t0);
      bp.frequency.linearRampToValueAtTime(1500, t0 + dur * 0.5);
      bp.frequency.linearRampToValueAtTime(820, t0 + dur);
      bp.Q.value = 11;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.19, t0 + 0.15);
      g.gain.setValueAtTime(0.19, t0 + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      const p = c.createStereoPanner(); p.pan.value = pan * (k ? -0.6 : 1);
      // stick-slip wobble: the sound of wood binding on wood
      const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 6.5 + k * 1.7;
      const lg = c.createGain(); lg.gain.value = 30;
      lfo.connect(lg).connect(o.frequency);
      o.connect(bp).connect(g).connect(p).connect(this.bus.world);
      o.start(t0); lfo.start(t0); o.stop(t0 + dur); lfo.stop(t0 + dur);
    }

    // grit under the door and the tick of the hinge plate
    this._burst({ dur: dur * 0.9, freq: 2400, q: 1.4, gain: 0.075, pan, type: 'bandpass', bus: 'world' });
    setTimeout(() => { if (this.ready) this._burst({ dur: 0.1, freq: 3000, q: 4, gain: 0.16, pan, type: 'bandpass', bus: 'world' }); }, dur * 480);
  }

  doorSlam() {
    if (!this.ready) return;
    if (this._playSample('doorClose', { bus: 'world' })) return;
    this._burst({ dur: 0.34, freq: 300, q: 0.8, gain: 0.75, type: 'lowpass' });
    this._tone({ freq: 120, to: 38, dur: 0.4, type: 'sine', gain: 0.6 });
    // the building answering
    setTimeout(() => {
      if (!this.ready) return;
      this._burst({ dur: 0.5, freq: 260, q: 0.7, gain: 0.18, type: 'lowpass', bus: 'world' });
      this._tone({ freq: 70, to: 34, dur: 0.55, type: 'sine', gain: 0.16, bus: 'world' });
    }, 170);
  }

  typewriter() {
    if (!this.ready) return;
    for (let i = 0; i < 7; i++) {
      setTimeout(() => {
        if (!this.ready) return;
        this._burst({ dur: 0.035, freq: 2000 + Math.random() * 1800, q: 6, gain: 0.16, bus: 'ui', type: 'bandpass' });
        this._tone({ freq: 220, to: 120, dur: 0.03, type: 'square', gain: 0.04, bus: 'ui' });
      }, i * 78 + Math.random() * 30);
    }
    setTimeout(() => { if (this.ready) this._tone({ freq: 1400, dur: 0.25, type: 'triangle', gain: 0.09, bus: 'ui' }); }, 620);
  }

  pickup() {
    if (!this.ready) return;
    this._tone({ freq: 660, to: 990, dur: 0.12, type: 'triangle', gain: 0.16, bus: 'ui' });
    setTimeout(() => this.ready && this._tone({ freq: 990, dur: 0.1, type: 'triangle', gain: 0.1, bus: 'ui' }), 60);
  }
  itemUse() {
    if (!this.ready) return;
    this._tone({ freq: 300, to: 520, dur: 0.25, type: 'sine', gain: 0.18, bus: 'ui' });
  }
  heal() {
    if (!this.ready) return;
    [523, 659, 784].forEach((f, i) => setTimeout(() => this.ready && this._tone({ freq: f, dur: 0.4, type: 'sine', gain: 0.13, bus: 'ui' }), i * 90));
  }
  uiMove() { if (this.ready && !this._playSample('uiMove', { bus: 'ui' })) this._tone({ freq: 720, dur: 0.045, type: 'square', gain: 0.05, bus: 'ui' }); }
  uiSelect() { if (this.ready && !this._playSample('uiSelect', { bus: 'ui' })) this._tone({ freq: 420, to: 840, dur: 0.09, type: 'square', gain: 0.07, bus: 'ui' }); }
  /** NEW GAME: the recorded sting (decoded on demand if the click was the
   *  first gesture), else the ordinary select blip */
  newGameSting() {
    if (!this.ready) return;
    if (this._playSample('newGame', { bus: 'ui', gain: 1.4 })) return;
    if (!SAMPLE_FILES.newGame) { this.uiSelect(); return; }
    const asked = performance.now();
    this._loadSample('newGame').then((buf) => {
      // only if it is still the moment of the click, not seconds into the prologue
      if (buf && performance.now() - asked < 2500) this._playSample('newGame', { bus: 'ui', gain: 1.4 });
      else if (!buf) this.uiSelect();
    });
  }
  uiBack() { if (this.ready && !this._playSample('uiBack', { bus: 'ui' })) this._tone({ freq: 400, to: 210, dur: 0.1, type: 'square', gain: 0.06, bus: 'ui' }); }
  uiError() {
    if (!this.ready) return;
    this._tone({ freq: 180, dur: 0.12, type: 'sawtooth', gain: 0.1, bus: 'ui' });
    setTimeout(() => this.ready && this._tone({ freq: 140, dur: 0.16, type: 'sawtooth', gain: 0.1, bus: 'ui' }), 110);
  }

  zombieGroan(pan = 0, dist = 0.6, variant = 0) {
    if (!this.ready) return;
    if (this._playSample(`moan${Math.floor(Math.random() * 4) + 1}`, { bus: 'world', gain: Math.max(0, dist), pan })) return;
    const v = 0.9 + variant * 0.12;
    // The groan has to be audible from the other room or it does no work. The
    // old one was two quiet nodes at 0.16 gain and was swallowed whole; this
    // builds a proper throat — a voiced rasp with a gurgling sub under it.
    const g = Math.max(0.25, dist);
    this._fm({
      carrier: 84 * v, mod: 41, index: 300,
      dur: 1.6 + variant * 0.15, gain: 0.34 * g, pan, bus: 'world', slide: 0.62,
    });
    // second voice, slightly detuned, so it beats and sounds like two lungs
    this._fm({
      carrier: 96 * v, mod: 53, index: 210,
      dur: 1.4, gain: 0.16 * g, pan: pan * 0.8, bus: 'world', slide: 0.7,
    });
    // the wet rasp of a throat that has not swallowed in days
    this._burst({ dur: 1.35, freq: 560, q: 1.1, gain: 0.16 * g, pan, bus: 'world', type: 'bandpass' });
    this._burst({ dur: 1.1, freq: 1300, q: 2.2, gain: 0.07 * g, pan, bus: 'world', type: 'bandpass' });
    // gurgle underneath
    this._tone({ freq: 62, to: 44, dur: 1.5, type: 'sine', gain: 0.1 * g, pan, bus: 'world' });
  }

  creatureShriek(pan = 0, dist = 0.7) {
    if (!this.ready) return;
    this._fm({ carrier: 620, mod: 190, index: 520, dur: 0.5, gain: 0.18 * dist, pan, bus: 'world', slide: 1.7 });
    this._burst({ dur: 0.4, freq: 3400, q: 2.4, gain: 0.12 * dist, pan, bus: 'world', type: 'highpass' });
  }

  dogBark(pan = 0, dist = 0.7) {
    if (!this.ready) return;
    this._fm({ carrier: 300, mod: 90, index: 420, dur: 0.16, gain: 0.2 * dist, pan, bus: 'world', slide: 1.4 });
  }

  stalkerCue() {
    if (!this.ready) return;
    // two-note descending brass-ish sting
    this._tone({ freq: 138, to: 104, dur: 1.5, type: 'sawtooth', gain: 0.2, bus: 'music' });
    this._tone({ freq: 207, to: 156, dur: 1.5, type: 'sawtooth', gain: 0.1, bus: 'music', detune: -12 });
    setTimeout(() => this.ready && this._burst({ dur: 1.2, freq: 300, q: 0.6, gain: 0.16, bus: 'music', type: 'lowpass' }), 60);
  }
  stalkerStep(pan = 0) {
    if (!this.ready) return;
    this._tone({ freq: 62, to: 38, dur: 0.3, type: 'sine', gain: 0.36, pan, bus: 'world' });
    this._burst({ dur: 0.18, freq: 220, q: 0.9, gain: 0.2, pan, bus: 'world', type: 'lowpass' });
  }

  heartbeat(intensity = 1) {
    if (!this.ready) return;
    this._tone({ freq: 58, to: 34, dur: 0.16, type: 'sine', gain: 0.18 * intensity, bus: 'ui' });
    setTimeout(() => this.ready && this._tone({ freq: 50, to: 28, dur: 0.2, type: 'sine', gain: 0.13 * intensity, bus: 'ui' }), 190);
  }

  lsTick(final = false) {
    if (!this.ready) return;
    this._tone({ freq: final ? 1400 : 950, dur: final ? 0.14 : 0.05, type: 'square', gain: final ? 0.14 : 0.06, bus: 'ui' });
  }
  lsSting() {
    if (!this.ready) return;
    this._tone({ freq: 180, to: 900, dur: 0.35, type: 'sawtooth', gain: 0.2, bus: 'music' });
    this._burst({ dur: 0.4, freq: 2000, q: 0.5, gain: 0.2, type: 'bandpass', bus: 'music' });
  }
  freeze() {
    if (!this.ready) return;
    this._tone({ freq: 1200, to: 300, dur: 1.1, type: 'sine', gain: 0.12, bus: 'world' });
    this._burst({ dur: 1.0, freq: 6000, q: 0.9, gain: 0.16, type: 'highpass', bus: 'world' });
  }

  saveConfirm() {
    if (!this.ready) return;
    [392, 523, 659, 784].forEach((f, i) => setTimeout(() => this.ready && this._tone({ freq: f, dur: 0.5, type: 'triangle', gain: 0.11, bus: 'ui' }), i * 110));
  }

  tickMercs(secLeft) {
    if (!this.ready) return;
    this._tone({ freq: secLeft <= 5 ? 1600 : 1100, dur: 0.06, type: 'square', gain: 0.09, bus: 'ui' });
  }


  /* ---------------- RE2 creature set ---------------- */

  /** licker: dry chitinous scuttle — no voice, just movement */
  lickerScuttle(pan = 0, dist = 0.7) {
    if (!this.ready) return;
    for (let i = 0; i < 3; i++) {
      setTimeout(() => {
        if (!this.ready) return;
        this._burst({ dur: 0.05, freq: 2400 + Math.random() * 1600, q: 5, gain: 0.1 * dist, pan, type: 'bandpass', bus: 'world' });
      }, i * 70 + Math.random() * 40);
    }
    this._fm({ carrier: 140, mod: 70, index: 180, dur: 0.8, gain: 0.05 * dist, pan, bus: 'world', slide: 0.8 });
  }

  /** licker: the wet shriek when it locks onto your noise */
  lickerShriek(pan = 0) {
    if (!this.ready) return;
    this._fm({ carrier: 700, mod: 260, index: 700, dur: 0.7, gain: 0.22, pan, bus: 'world', slide: 1.6 });
    this._burst({ dur: 0.55, freq: 3800, q: 2.2, gain: 0.16, pan, bus: 'world', type: 'highpass' });
    this._burst({ dur: 0.4, freq: 700, q: 1.2, gain: 0.1, pan, bus: 'world' });
  }

  /** licker: tongue lash / claw rake */
  lickerLash(pan = 0) {
    if (!this.ready) return;
    this._burst({ dur: 0.16, freq: 1600, q: 1.6, gain: 0.3, pan, type: 'bandpass', rate: 0.7 });
    this._burst({ dur: 0.1, freq: 5200, q: 1.4, gain: 0.18, pan, type: 'highpass' });
  }

  /** boss: layered roar — sub, brass, and noise */
  bossRoar(pan = 0, intensity = 1) {
    if (!this.ready) return;
    this._fm({ carrier: 62, mod: 28, index: 420, dur: 1.6, gain: 0.34 * intensity, pan, bus: 'music', slide: 0.75 });
    this._tone({ freq: 48, to: 30, dur: 1.7, type: 'sawtooth', gain: 0.22 * intensity, pan, bus: 'music' });
    this._burst({ dur: 1.4, freq: 420, q: 0.6, gain: 0.2 * intensity, pan, bus: 'music', type: 'lowpass', rate: 0.5 });
    this._burst({ dur: 1.1, freq: 2600, q: 0.7, gain: 0.09 * intensity, pan, bus: 'music', type: 'highpass' });
  }

  bossStep(pan = 0) {
    if (!this.ready) return;
    this._tone({ freq: 54, to: 32, dur: 0.34, type: 'sine', gain: 0.42, pan, bus: 'world' });
    this._burst({ dur: 0.2, freq: 190, q: 0.9, gain: 0.24, pan, bus: 'world', type: 'lowpass' });
  }

  /** soft creak of a floorboard — the sound that betrays you */
  floorCreak(pan = 0) {
    if (!this.ready) return;
    this._tone({ freq: 320, to: 180, dur: 0.22, type: 'triangle', gain: 0.05, pan, bus: 'world' });
  }

  /** room tone for the RPD: distant water drip + HVAC hum */
  rpdAmbience(profile = 'hall') {
    // The MP3 is the room soundtrack, not a layer under the old synth bed.
    if (!this.ready || this._rpdOn || this.ambienceOn) return;
    const c = this.ctx;
    this._rpdOn = true;
    this._rpdNodes = [];

    const bedGain = this._gain(profile === 'hall' ? 0.055 : 0.04);
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.28;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 300; bp.Q.value = 0.7;
    src.connect(bp).connect(bedGain).connect(this.bus.world);
    src.start();
    this._rpdNodes.push(bedGain, src);

    // HVAC hum
    const humGain = this._gain(0.028);
    const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 58;
    const hum2 = c.createOscillator(); hum2.type = 'sine'; hum2.frequency.value = 87.4;
    hum.connect(humGain); hum2.connect(humGain);
    humGain.connect(this.bus.world);
    hum.start(); hum2.start();
    this._rpdNodes.push(humGain, hum, hum2);

    // random distant drips
    this._rpdTimer = setInterval(() => {
      if (!this.ready || !this._rpdOn) return;
      if (Math.random() < 0.45) {
        this._tone({
          freq: 900 + Math.random() * 900, to: 300, dur: 0.16, type: 'sine',
          gain: 0.035, pan: Math.random() * 1.6 - 0.8, bus: 'world',
        });
      }
    }, 1400);
  }

  stopRpdAmbience() {
    if (!this.ready || !this._rpdOn) return;
    this._rpdOn = false;
    clearInterval(this._rpdTimer);
    this._rpdNodes.forEach((n) => { try { n.stop && n.stop(); n.disconnect(); } catch (_) {} });
    this._rpdNodes = [];
  }


  /* ---------------- player voice: the "ouch" and struggling ---------------- */

  /**
   * Short human vocalisations, synthesized formant-ish so they read as a
   * person rather than a synth. `kind`: hit | big | grab | bite | death | gasp
   * `who`: 'leon' (lower) | 'claire' (higher)
   */
  ouch(kind = 'hit', who = null) {
    if (!this.ready) return;
    const W = who || this.who || 'leon';
    // which recorded hurt/death set each character uses:
    // Nora Hale shares the 'claire' clips, Wes Calloway the 'leo' clips
    const voice = VOICE_SETS[W];
    if (['hit', 'big', 'bite', 'death'].includes(kind) && voice) {
      const sample = kind === 'death' ? `${voice}Death` : `${voice}Hurt${Math.floor(Math.random() * 3) + 1}`;
      if (this._playSample(sample, { bus: 'sfx' })) return;
    }
    const base = W === 'claire' ? 232 : W === 'hale' ? 214 : W === 'calloway' ? 150 : 168;
    const fmt = (freq, dur, gain, slide = 1, fm2 = 2.4) => {
      // glottal source -> two formant bandpasses = a breathy "uh/ah"
      const t = this.ctx.currentTime;
      const g = this._gain(gain);
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(50, freq * slide), t + dur);
      const vib = this.ctx.createOscillator(); vib.frequency.value = 7 + Math.random() * 5;
      const vibG = this._gain(freq * 0.02);
      vib.connect(vibG).connect(o.frequency); vib.start(); vib.stop(t + dur + 0.05);

      const f1 = this.ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = freq * 2.6; f1.Q.value = 5;
      const f2 = this.ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = freq * fm2 * 2.4; f2.Q.value = 6;
      const mix = this._gain(1);
      o.connect(f1).connect(mix);
      o.connect(f2).connect(mix);
      mix.connect(g).connect(this.bus.music);
      o.start(); o.stop(t + dur + 0.05);
      // breath edge
      this._burst({ dur: dur * 0.8, freq: freq * 7, q: 1.4, gain: gain * 0.35, type: 'bandpass', bus: 'music' });
    };

    switch (kind) {
      case 'hit':
        fmt(base * 1.05, 0.19, 0.16, 0.82, 2.1);
        break;
      case 'big':
        fmt(base * 1.25, 0.34, 0.22, 0.7, 1.8);
        setTimeout(() => fmt(base * 0.95, 0.22, 0.12, 0.8, 2.2), 130);
        break;
      case 'grab':
        fmt(base * 1.35, 0.28, 0.2, 1.18, 2.6);   // startled, rising
        break;
      case 'bite':
        fmt(base * 1.5, 0.24, 0.24, 0.68, 3.0);   // pained, falling
        setTimeout(() => fmt(base * 1.1, 0.3, 0.14, 0.75, 2.4), 150);
        break;
      case 'struggle':
        fmt(base * (1.15 + Math.random() * 0.2), 0.12, 0.1, 0.9, 2.2);
        break;
      case 'death':
        fmt(base * 1.2, 0.9, 0.24, 0.45, 1.7);
        setTimeout(() => fmt(base * 0.8, 0.7, 0.14, 0.4, 1.5), 420);
        break;
      case 'gasp':
        this._burst({ dur: 0.3, freq: base * 6, q: 0.8, gain: 0.09, type: 'bandpass', bus: 'music' });
        break;
    }
  }

  /** fabric scuffle of the player fighting a grip */
  struggle(pan = 0) {
    if (!this.ready) return;
    this._burst({ dur: 0.1, freq: 900 + Math.random() * 700, q: 1.1, gain: 0.1, pan, type: 'bandpass', bus: 'world' });
    this._tone({ freq: 150 + Math.random() * 60, to: 90, dur: 0.08, type: 'triangle', gain: 0.05, pan, bus: 'world' });
  }

  /** wet chomp + the wet tear of a bite */
  /** wet, meaty wetness under the bite — a squelch, not a click */
  squelch(pan = 0, big = false) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    // filtered noise burst, pitch-swept down: flesh tearing
    const len = big ? 0.34 : 0.22;
    const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * len), this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const p = i / d.length;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - p, 2.1) * (1 + Math.sin(p * 60) * 0.25);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(big ? 1500 : 1100, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + len);
    lp.Q.value = 2.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(big ? 0.4 : 0.26, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const pn = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (pn) pn.pan.value = pan;
    src.connect(lp); lp.connect(g);
    const dest = this.bus?.world || this.ctx.destination;
    g.connect(pn || dest);
    if (pn) pn.connect(dest);
    src.start(t); src.stop(t + len + 0.02);
  }

  /** body hitting the floor — a heavy, flat thump */
  creatureFall(pan = 0) {
    if (!this.ready) return;
    if (this._playSample('bodyFall', { bus: 'world', pan })) return;
    this._burst({ dur: 0.22, freq: 260, q: 0.9, gain: 0.35, pan, type: 'lowpass', bus: 'world' });
    this._tone({ freq: 96, to: 44, dur: 0.26, type: 'sine', gain: 0.22, pan, bus: 'world' });
  }

  /**
   * Teeth going in. Three layers so it does not read as a single click: the
   * clack of the jaw, a meaty wet crush underneath it, and the ragged tearing
   * of the bite opening up afterwards.
   */
  bite(pan = 0) {
    if (!this.ready) return;
    if (this._playSample(Math.random() < 0.5 ? 'bite1' : 'bite2', { bus: 'world', pan })) return;
    // jaw snapping shut
    this._burst({ dur: 0.045, freq: 2600, q: 1.6, gain: 0.5, pan, bus: 'sfx' });
    this._tone({ freq: 220, to: 90, dur: 0.07, type: 'square', gain: 0.16, pan, bus: 'sfx' });
    // wet crush. lower and longer than a hit — this is meat, not a punch
    this._burst({ dur: 0.20, freq: 420, q: 0.8, gain: 0.48, pan, bus: 'sfx', type: 'lowpass' });
    this._tone({ freq: 120, to: 46, dur: 0.22, type: 'sine', gain: 0.34, pan, bus: 'sfx' });
    // and the tearing afterwards, smeared across the stereo field
    const tf = this._burst({ dur: 0.44, freq: 900, q: 1.4, gain: 0.3, pan, bus: 'sfx' });
    try {
      tf.f.frequency.setValueAtTime(1400, this.t + 0.06);
      tf.f.frequency.exponentialRampToValueAtTime(300, this.t + 0.46);
    } catch {}
    this._tone({ freq: 76, to: 52, dur: 0.5, type: 'triangle', gain: 0.12, pan, bus: 'sfx', detune: -14 });
    // a little room on it so it carries
    this._burst({ dur: 0.6, freq: 500, q: 0.6, gain: 0.08, pan: -pan * 0.6, bus: 'world', type: 'lowpass' });
  }

  zombieDeath(pan = 0) {
    if (!this.ready) return;
    this._fm({ carrier: 96, mod: 46, index: 240, dur: 1.15, gain: 0.16, pan, bus: 'world', slide: 0.5 });
    this._burst({ dur: 0.7, freq: 420, q: 1.1, gain: 0.1, pan, bus: 'world', type: 'lowpass', rate: 0.7 });
    this._tone({ freq: 88, to: 42, dur: 0.55, type: 'sine', gain: 0.1, pan, bus: 'world' });
  }

  dogYelp(pan = 0) {
    if (!this.ready) return;
    this._fm({ carrier: 640, mod: 260, index: 420, dur: 0.3, gain: 0.14, pan, bus: 'world', slide: 1.9 });
  }

  /** the sudden shuffle + snarl when a zombie lunges in for the grab */
  zombieLunge(pan = 0) {
    if (!this.ready) return;
    this._burst({ dur: 0.22, freq: 620, q: 0.9, gain: 0.16, pan, bus: 'world', type: 'bandpass', rate: 1.6 });
    this._fm({ carrier: 78, mod: 38, index: 260, dur: 0.42, gain: 0.12, pan, bus: 'world', slide: 1.35 });
  }

  /** the wet drag/tear of a zombie hauling itself off the floor */
  riseMoan(pan = 0, dist = 0.8) {
    if (!this.ready) return;
    this._fm({ carrier: 62, mod: 29, index: 210, dur: 2.1, gain: 0.13 * dist, pan, bus: 'world', slide: 1.5 });
    this._burst({ dur: 1.4, freq: 700, q: 0.7, gain: 0.05 * dist, pan, bus: 'world', type: 'bandpass', rate: 1.3 });
  }

  /** feeding: wet, rhythmic chewing */
  feeding(pan = 0, dist = 0.7) {
    if (!this.ready) return;
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        if (!this.ready) return;
        this._burst({ dur: 0.11, freq: 380 + Math.random() * 220, q: 1.6, gain: 0.14 * dist, pan, type: 'lowpass', bus: 'world' });
        this._burst({ dur: 0.05, freq: 1800 + Math.random() * 900, q: 2.2, gain: 0.06 * dist, pan, type: 'bandpass', bus: 'world' });
      }, i * (170 + Math.random() * 130));
    }
  }

  /* ---------------- ambience layers (dread bed) ---------------- */
  /**
   * A drone that carries each room's mood. `profile` picks the harmony and
   * the texture: the hall is a huge empty space, the corridors are tight and
   * hissing, the jail tick-tocks, the lab hums with mains current.
   */
  startAmbience(profile = 'hall') {
    if (!this.ready || this.ambienceOn) return;
    this.ambienceOn = true;
    this.profile = profile;
    this.stopRpdAmbience();
    this._startRoomSample(profile);
  }

  // Only used when the requested MP3 cannot be loaded or decoded.
  _startProceduralAmbience(profile) {
    const c = this.ctx;

    const PRESETS = {
      hall:     { root: 38, fifth: 57, lp: 150, noiseLp: 420, noiseGain: 0.05, wind: 0.045 },
      corridor: { root: 46, fifth: 69, lp: 240, noiseLp: 700, noiseGain: 0.038, wind: 0.055 },
      save:     { root: 55, fifth: 82.5, lp: 340, noiseLp: 520, noiseGain: 0.03, wind: 0.03 },
      interior: { root: 43, fifth: 64.5, lp: 210, noiseLp: 600, noiseGain: 0.032, wind: 0.04 },
      library:  { root: 36, fifth: 54, lp: 130, noiseLp: 380, noiseGain: 0.055, wind: 0.06 },
      jail:     { root: 41, fifth: 49, lp: 120, noiseLp: 900, noiseGain: 0.05, wind: 0.07 },
      garage:   { root: 34, fifth: 51, lp: 110, noiseLp: 300, noiseGain: 0.06, wind: 0.08 },
      lab:      { root: 48, fifth: 72, lp: 300, noiseLp: 1400, noiseGain: 0.04, wind: 0.03 },
    };
    const P = PRESETS[profile] || PRESETS.hall;

    /* 1. room tone: filtered noise bed */
    const bedGain = this._gain(P.noiseGain);
    const nsrc = c.createBufferSource(); nsrc.buffer = this.noise; nsrc.loop = true;
    nsrc.playbackRate.value = 0.22;
    const bedLp = c.createBiquadFilter(); bedLp.type = 'lowpass'; bedLp.frequency.value = P.noiseLp; bedLp.Q.value = 0.7;
    nsrc.connect(bedLp).connect(bedGain).connect(this.bus.world);
    nsrc.start();
    this._ambNodes.push(bedGain, nsrc, bedLp);

    /* 2. slow breathing swell on the bed (4-6 s cycle) — the "something is alive" cue */
    const swellGain = this._gain(0.5);
    const swellLfo = c.createOscillator(); swellLfo.frequency.value = 0.16;
    const swellDepth = this._gain(0.32);
    swellLfo.connect(swellDepth).connect(swellGain.gain);
    swellLfo.start();
    // route the noise bed through the swell
    bedGain.disconnect();
    bedGain.connect(swellGain).connect(this.bus.world);
    this._ambNodes.push(swellGain, swellLfo, swellDepth);

    /* 3. the dread drone: root + fifth, slightly detuned, lowpassed */
    const droneGain = this._gain(0.05);
    const droneLp = c.createBiquadFilter(); droneLp.type = 'lowpass'; droneLp.frequency.value = P.lp; droneLp.Q.value = 2.2;
    const drones = [];
    for (const [f, detune, g] of [[P.root, -6, 1], [P.root, 7, 0.8], [P.fifth, 3, 0.45], [P.fifth, -9, 0.3]]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = detune;
      const og = this._gain(g * 0.5);
      o.connect(og).connect(droneLp);
      o.start();
      drones.push(o, og);
    }
    droneLp.connect(droneGain).connect(this.bus.music);
    this._ambNodes.push(droneGain, droneLp, ...drones);

    /* 4. a very slow high shimmer that only appears when you stand still */
    const shimmerGain = this._gain(0.0);
    const shimmer = c.createOscillator(); shimmer.type = 'sine'; shimmer.frequency.value = P.fifth * 8;
    shimmer.connect(shimmerGain).connect(this.bus.music);
    shimmer.start();
    this._ambNodes.push(shimmerGain, shimmer);
    this._shimmerGain = shimmerGain;

    /* 5. distant events: drips, groans, metal settling, far-off moans */
    this._ambTimer = setInterval(() => {
      if (!this.ready || !this.ambienceOn) return;
      const roll = Math.random();
      const pan = Math.random() * 1.7 - 0.85;
      if (roll < 0.30) {
        // water drip
        this._tone({ freq: 1100 + Math.random() * 900, to: 320, dur: 0.15, type: 'sine', gain: 0.03, pan, bus: 'world' });
      } else if (roll < 0.52) {
        // metal settling / pipe knock
        this._burst({ dur: 0.09, freq: 900 + Math.random() * 1400, q: 6, gain: 0.035, pan, bus: 'world', type: 'bandpass' });
      } else if (roll < 0.70) {
        // very distant groan, muffled through walls
        this._fm({ carrier: 70 + Math.random() * 30, mod: 34, index: 180, dur: 1.9,
          gain: 0.045, pan, bus: 'world', slide: 0.62 });
      } else if (roll < 0.84) {
        // room creak
        this._tone({ freq: 190 + Math.random() * 90, to: 130, dur: 0.5, type: 'triangle', gain: 0.03, pan, bus: 'world' });
      } else {
        // something shifts in the dark — low thud
        this._tone({ freq: 62, to: 34, dur: 0.5, type: 'sine', gain: 0.05, pan, bus: 'world' });
      }
    }, 1900);

    /* 6. DISABLED: a phantom groan from nowhere.
       This used to fire a zombieGroan on a dice roll with no zombie attached,
       which is why the building groaned constantly while the actual zombies in
       the room were barely audible — the fake ones were drowning out the real
       ones, and it taught the player to ignore the sound that is supposed to be
       the most important information in the game. Groans must come from a
       zombie that exists and is near you; that is enemyAI's job. */
  }

  /** called with the player's stillness so the shimmer fades in when you stop */
  setStillness(v) {
    if (!this._shimmerGain) return;
    this._shimmerGain.gain.value = v * 0.012;
  }

  setAmbienceIntensity(v) {
    // called each frame with 0..1 based on terror/threat
    if (!this.ready || !this.ambienceOn) return;
    const node = this._ambNodes[0];
    if (node) node.gain.value = 0.05 + v * 0.12;
    // the drone swells with threat
    for (const n of this._ambNodes) {
      if (n.__drone) n.gain.value = 0.04 + v * 0.09;
    }
  }

  stopAmbience() {
    if (!this.ready) return;
    this.ambienceOn = false;
    this._ambienceGeneration++;
    if (this._roomSample) {
      try { this._roomSample.source.stop(); } catch (_) {}
      this._roomSample.source.disconnect();
      this._roomSample.volume.disconnect();
      this._roomSample = null;
    }
    clearInterval(this._ambTimer);
    clearInterval(this._groanTimer);
    this._ambNodes.forEach((n) => { try { n.stop && n.stop(); n.disconnect(); } catch (_) {} });
    this._ambNodes = [];
    this._shimmerGain = null;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = this.muted ? 0 : v;
  }
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
    return this.muted;
  }
}

export const audio = new AudioEngine();

// ============================================================
// doorScene.js — the doorway cut, in actual 3D.
//
// RE2's door shot is a LOCKED-OFF CAMERA. It never pans, never pushes in,
// never dollies. The only things that move are the handle and the door.
// We build a tiny separate three.js world for it:
//
//   step 1 (0.0 – 0.55s)  the hand is implicit: the knob ROTATES in place
//   step 2 (0.55 – 2.2s)  the panel swings inward, slowly, on its hinge
//   step 3                warm light widens through the gap
//
// The camera is set once in the constructor and never touched again.
// ============================================================
import * as THREE from 'three';

const KNOB_TURN = 1.15;        // radians the lever rotates
const KNOB_TIME = 0.42;        // s
const PUSH_DELAY = 0.55;       // s before the door starts to move
const PUSH_TIME = 1.65;        // s for the full swing
const MAX_SWING = -1.62;       // radians (~93°) inward

export class DoorScene {
  constructor() {
    this.canvas = document.getElementById('doorCanvas');
    this.root = document.getElementById('doorScene');
    this.ready = false;
    this.playing = false;
    this.t = 0;
    this.swing = 0;
    this.open = false;
    this._raf = 0;
  }

  _build() {
    if (this.ready || !this.canvas) return;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    // the whole cut happens in a void: black behind, black through the frame
    this.scene.background = new THREE.Color(0x000000);
    this.scene.fog = null;

    // ---- the camera: set ONCE, hard on the door, slightly below eye height.
    //      Never moved again. This is the whole point.
    this.camera = new THREE.PerspectiveCamera(46, 4 / 3, 0.1, 60);
    this.camera.position.set(0, 1.42, 4.15);
    this.camera.lookAt(0, 1.32, 0);

    this._buildTextures();
    this._buildHall();
    this._buildDoor();
    this.ready = true;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /* ---- cheap canvas textures so it isn't flat-shaded plastic ---------- */
  _buildTextures() {
    const grain = (base, streaks, vertical = true) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = base; g.fillRect(0, 0, 64, 64);
      for (let i = 0; i < 90; i++) {
        g.strokeStyle = streaks[(Math.random() * streaks.length) | 0];
        g.lineWidth = 0.5 + Math.random();
        g.beginPath();
        if (vertical) {
          const x = Math.random() * 64;
          g.moveTo(x, 0); g.lineTo(x + (Math.random() - 0.5) * 6, 64);
        } else {
          const y = Math.random() * 64;
          g.moveTo(0, y); g.lineTo(64, y + (Math.random() - 0.5) * 6);
        }
        g.stroke();
      }
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      return t;
    };
    this.woodTex = grain('#5a4430', ['rgba(30,20,12,.55)', 'rgba(110,88,60,.35)', 'rgba(20,12,6,.45)'], false);
    this.woodTex.repeat.set(2, 3);
    this.wallTex = null;
    this.floorTex = null;
  }

  /* ---- the void the door hangs in ---------------------------------------
     RE2's door cut has no set dressing: black field, one door, one light.
     The frame is the only geometry besides the door itself. */
  _buildHall() {
    // ---- doorway frame, floating in black
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x241c14 });
    const jL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.72, 0.3), frameMat);
    jL.position.set(-0.82, 1.32, -0.2);
    const jR = jL.clone(); jR.position.x = 0.82;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.2, 0.3), frameMat);
    lintel.position.set(0, 2.66, -0.2);
    this.scene.add(jL, jR, lintel);

    // ---- anything visible through the opening stays pitch black
    this.beyond = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 2.5),
      new THREE.MeshBasicMaterial({ color: 0x000000 })
    );
    this.beyond.position.set(0, 1.25, -1.4);
    this.scene.add(this.beyond);
    this.farGroup = [];

    // ---- light: a single soft key on the door, nothing else
    this.scene.add(new THREE.AmbientLight(0x2a2620, 1.1));
    const key = new THREE.PointLight(0xffcf8a, 26, 12, 2);
    key.position.set(-1.2, 2.8, 2.2);
    this.scene.add(key);
    // a cold rim from the other side so the door edge reads against the black
    this.spill = new THREE.PointLight(0x8fb0d0, 0, 6, 2);
    this.spill.position.set(0.4, 1.5, -0.9);
    this.scene.add(this.spill);
  }

  /* ---- the door itself ------------------------------------------------ */
  _buildDoor() {
    // hinge group sits on the LEFT edge of the doorway and rotates on Y
    this.hinge = new THREE.Group();
    this.hinge.position.set(-0.75, 0, -0.2);
    this.scene.add(this.hinge);

    const woodMat = new THREE.MeshLambertMaterial({ color: 0x9a8468, map: this.woodTex });
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.5, 0.09), woodMat);
    panel.position.set(0.75, 1.26, 0);
    this.hinge.add(panel);

    // recessed panels, so the door catches the light at an angle
    const insetMat = new THREE.MeshLambertMaterial({ color: 0x6d5a44, map: this.woodTex });
    for (const [cy, h] of [[1.86, 0.82], [0.72, 0.86]]) {
      const inset = new THREE.Mesh(new THREE.BoxGeometry(1.06, h, 0.02), insetMat);
      inset.position.set(0.75, cy, 0.055);
      this.hinge.add(inset);
    }

    // a thin brass handle plate + lever, on the far edge
    const brass = new THREE.MeshLambertMaterial({ color: 0x9c7f3e });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.03), brass);
    plate.position.set(1.36, 1.16, 0.06);
    this.hinge.add(plate);

    // the lever rotates with the knob: pivot at its axle
    this.knobPivot = new THREE.Group();
    this.knobPivot.position.set(1.36, 1.16, 0.09);
    this.hinge.add(this.knobPivot);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.045), brass);
    lever.position.set(-0.12, 0, 0);
    this.knobPivot.add(lever);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 10), brass);
    cap.rotation.x = Math.PI / 2;
    this.knobPivot.add(cap);
  }

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** jump straight to "closed, idle" and show the stage */
  show() {
    this._build();
    if (!this.ready) return;
    this.root.classList.remove('hidden');
    this.t = 0;
    this.swing = 0;
    this.open = false;
    this.knobPivot.rotation.z = 0;
    this.hinge.rotation.y = 0;
    this.spill.intensity = 0;
    this.beyond.material.color.setHex(0x000000);
    this.resize();
    this._render();
    this.playing = true;
    this._loop();
  }

  hide() {
    this.playing = false;
    cancelAnimationFrame(this._raf);
    this.root?.classList.add('hidden');
  }

  /** how long the whole sequence takes, so callers can pace themselves */
  get duration() { return PUSH_DELAY + PUSH_TIME; }

  _loop() {
    if (!this.playing) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this._last || now)) / 1000);
    this._last = now;
    this.update(dt);
    this._render();
    this._raf = requestAnimationFrame(() => this._loop());
  }

  update(dt) {
    this.t += dt;
    // ---- step 1: the lever turns
    const kt = Math.min(1, this.t / KNOB_TIME);
    this.knobPivot.rotation.z = -KNOB_TURN * (kt * kt * (3 - 2 * kt));

    // ---- step 2: the door is pushed in slowly, easing off at the end
    if (this.t > PUSH_DELAY) {
      const pt = Math.min(1, (this.t - PUSH_DELAY) / PUSH_TIME);
      // slow start (the weight of the door), steady, then a soft settle
      const e = pt < 0.5
        ? 2 * pt * pt
        : 1 - Math.pow(-2 * pt + 2, 2) / 2;
      this.hinge.rotation.y = MAX_SWING * e;
      // light floods the gap as it widens
      this.spill.intensity = 3.5 * e;   // just enough to catch the door's edge
      this.beyond.material.color.setRGB(0, 0, 0);
      if (pt >= 1) this.open = true;
    }
  }

  _render() {
    if (this.renderer) this.renderer.render(this.scene, this.camera);
  }

  /** close it again, used when a door is locked and you are bounced off it */
  close() {
    this.playing = true;
    if (!this._last) this._last = performance.now();
    this._loop();
  }
}

// ============================================================
// renderer.js — PS1 look: low internal res, vertex snapping,
// nearest-neighbour textures, palette quantization + dithering.
// ============================================================
import * as THREE from 'three';

/** Ordered 4x4 Bayer matrix for the dither pass */
const BAYER = `
float bayer4(vec2 p){
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0);
  return m[x + y * 4] / 16.0 - 0.5;
}`;

export class PS1Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.resScale = 1.0;       // 0 = chunkiest (240p), 1 = 480p-ish
    this.snapStrength = 1.0;
    this.dither = 1.0;
    this.colorLevels = 32.0;   // 5-bit-ish palette per channel
    this.enabled = true;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;

    this.snapUniform = { value: new THREE.Vector2(160, 120) };
    this.time = { value: 0 };

    // low-res offscreen target
    this.rt = new THREE.WebGLRenderTarget(320, 240, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.rt.texture.generateMipmaps = false;

    // post quad
    this.postScene = new THREE.Scene();
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.rt.texture },
        uRes: { value: new THREE.Vector2(320, 240) },
        uLevels: { value: this.colorLevels },
        uDither: { value: this.dither },
        uTime: { value: 0 },
        uTint: { value: new THREE.Color(0.92, 0.94, 1.0) },
        uDamage: { value: 0.0 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
      fragmentShader: `
        precision mediump float;
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform vec2 uRes;
        uniform float uLevels, uDither, uTime, uDamage;
        uniform vec3 uTint;
        ${BAYER}
        void main(){
          vec2 px = vUv * uRes;
          // slight horizontal chroma bleed like PS1 composite video
          float bleed = 0.0;
          vec3 col;
          col.r = texture2D(tDiffuse, vUv + vec2(bleed/uRes.x, 0.0)).r;
          col.g = texture2D(tDiffuse, vUv).g;
          col.b = texture2D(tDiffuse, vUv - vec2(bleed/uRes.x, 0.0)).b;
          col *= uTint;
          // damage tint
          col = mix(col, vec3(col.r*1.18 + 0.05, col.g*0.74, col.b*0.72), uDamage);
          // ordered dither then quantize (classic 15/16-bit look)
          float d = bayer4(px) * uDither;
          col += d / uLevels;
          col = floor(col * uLevels + 0.5) / uLevels;
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat);
    this.postQuad.frustumCulled = false;
    this.postScene.add(this.postQuad);

    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  /** internal render height, mimicking PS1 240p up to 480p */
  get internalHeight() { return Math.round(240 + this.resScale * 240); }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    const ih = this.internalHeight;
    const iw = Math.max(160, Math.round((w / Math.max(1, h)) * ih));
    this.rt.setSize(iw, ih);
    this.postMat.uniforms.uRes.value.set(iw, ih);
    this.snapUniform.value.set(iw * 0.5, ih * 0.5);
    this.width = iw; this.height = ih;
    this.aspect = w / Math.max(1, h);
  }

  setResolutionScale(v) {
    this.resScale = v;
    this.resize();
  }

  /**
   * Patch a material with PS1 vertex snapping (and optional affine UVs).
   * Cheap: reuses a shared uniform object.
   */
  _patch(material, opts = {}) {
    const snap = this.snapUniform;
    const affine = opts.affine ? { value: 1 } : null;
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      if (prev) prev(shader, renderer);
      shader.uniforms.uSnap = snap;
      shader.uniforms.uSnapOn = { value: this.snapStrength };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uSnap;\nuniform float uSnapOn;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           if (uSnapOn > 0.5 && gl_Position.w > 0.0) {
             vec2 ndc = gl_Position.xy / gl_Position.w;
             vec2 snapped = floor(ndc * uSnap + 0.5) / uSnap;
             gl_Position.xy = mix(ndc, snapped, uSnapOn) * gl_Position.w;
           }`
        );
    };
    material.customProgramCacheKey = () => 'ps1snap' + (opts.affine ? 'a' : '');
    material.needsUpdate = true;
    return material;
  }

  /** Standard PS1-ish surface material (lambert, flat shading, vertex colors ok) */
  surface({ color = 0x8899aa, map = null, vertexColors = false, flat = true, emissive = 0x000000, transparent = false, opacity = 1, side = THREE.FrontSide, snap = true, depthWrite = true } = {}) {
    const m = new THREE.MeshLambertMaterial({
      color, map, vertexColors, transparent, opacity, side, depthWrite,
      emissive: new THREE.Color(emissive),
      flatShading: flat,
      fog: true,
    });
    if (snap) this._patch(m);
    return m;
  }

  /** Unlit/emissive material for fire, lamps, glows, UI-in-world */
  glow({ color = 0xffaa33, map = null, opacity = 1, blending = THREE.NormalBlending, vertexColors = false, snap = true, depthWrite = true } = {}) {
    const m = new THREE.MeshBasicMaterial({
      color, map, transparent: opacity < 1 || blending !== THREE.NormalBlending,
      opacity, blending, vertexColors, depthWrite, fog: true,
    });
    if (snap) this._patch(m);
    return m;
  }

  /** nearest-neighbour canvas texture helper */
  textureFromCanvas(cv, { repeat = [1, 1], wrap = THREE.RepeatWrapping } = {}) {
    const t = new THREE.CanvasTexture(cv);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.wrapS = t.wrapT = wrap;
    t.repeat.set(repeat[0], repeat[1]);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  setDamage(v) { this.postMat.uniforms.uDamage.value = v; }

  render(scene, camera, dt) {
    this.time.value += dt;
    this.postMat.uniforms.uTime.value = this.time.value;
    this.postMat.uniforms.uDither.value = this.dither;
    this.postMat.uniforms.uLevels.value = this.colorLevels;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.postScene, this.postCam);
  }

  dispose() { window.removeEventListener('resize', this._onResize); this.renderer.dispose(); }
}

// ============================================================
// textures.js — procedural 32/64px pixel textures (canvas based)
// Keeps the whole game asset-free while staying era-authentic.
// ============================================================
import { mulberry32 } from '../core/utils.js';

const cache = new Map();

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  return { c, g };
}

function noiseFill(g, w, h, base, variance, rnd, alpha = 1) {
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * variance;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
}

/** cached texture factory: name -> canvas (call build() once) */
export function tex(name, build, size = 64) {
  if (cache.has(name)) return cache.get(name);
  const { c, g } = mk(size, size);
  build(g, size, size);
  cache.set(name, c);
  return c;
}

/* ------------------------------- surfaces ------------------------------ */

export const T = {
  asphalt: () => tex('asphalt', (g, w, h) => {
    const rnd = mulberry32(7);
    g.fillStyle = '#4a4c52'; g.fillRect(0, 0, w, h);
    // cracks
    g.strokeStyle = '#1b1c1e'; g.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      g.beginPath();
      let x = rnd() * w, y = rnd() * h;
      g.moveTo(x, y);
      for (let j = 0; j < 4; j++) { x += (rnd() - 0.5) * 18; y += (rnd() - 0.5) * 18; g.lineTo(x, y); }
      g.stroke();
    }
    // wet patches / reflective sheen
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(120,130,150,${0.03 + rnd() * 0.05})`;
      g.beginPath();
      g.ellipse(rnd() * w, rnd() * h, 6 + rnd() * 14, 3 + rnd() * 8, rnd() * 3, 0, 6.28);
      g.fill();
    }
    noiseFill(g, w, h, 0, 18, rnd);
  }, 64),

  sidewalk: () => tex('sidewalk', (g, w, h) => {
    const rnd = mulberry32(21);
    g.fillStyle = '#6e6a60'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#38362f'; g.lineWidth = 1;
    for (let x = 0; x <= w; x += 16) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, h); g.stroke(); }
    for (let y = 0; y <= h; y += 16) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(w, y + .5); g.stroke(); }
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(20,18,15,${0.08 + rnd() * 0.1})`;
      g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 4 + rnd() * 10, 3 + rnd() * 8);
    }
    noiseFill(g, w, h, 0, 16, rnd);
  }, 64),

  brick: () => tex('brick', (g, w, h) => {
    const rnd = mulberry32(33);
    g.fillStyle = '#5e4038'; g.fillRect(0, 0, w, h);
    const bw = 16, bh = 8;
    for (let y = 0; y < h; y += bh) {
      const off = (y / bh) % 2 ? bw / 2 : 0;
      for (let x = -bw; x < w; x += bw) {
        const v = rnd();
        g.fillStyle = v > 0.82 ? '#8a4c3c' : v > 0.5 ? '#744238' : '#68392f';
        g.fillRect(x + off + 1, y + 1, bw - 2, bh - 2);
        // soot gradient on upper bricks
        if (y < h * 0.4) { g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x + off + 1, y + 1, bw - 2, bh - 2); }
      }
    }
    noiseFill(g, w, h, 0, 14, rnd);
  }, 64),

  concrete: () => tex('concrete', (g, w, h) => {
    const rnd = mulberry32(44);
    g.fillStyle = '#8a877c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(${20 + rnd() * 40},${20 + rnd() * 40},${20 + rnd() * 35},${0.05 + rnd() * 0.16})`;
      g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 1 + rnd() * 12, 1 + rnd() * 12);
    }
    // grime streaks
    for (let i = 0; i < 10; i++) {
      g.fillStyle = 'rgba(18,17,15,0.14)';
      g.fillRect(Math.floor(rnd() * w), 0, 1 + rnd() * 3, h);
    }
    noiseFill(g, w, h, 0, 20, rnd);
  }, 64),

  tile: () => tex('tile', (g, w, h) => {
    const rnd = mulberry32(55);
    g.fillStyle = '#3a5262'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      const v = rnd();
      g.fillStyle = '#4a6474';
      g.fillStyle = `rgb(${64 + v * 22},${88 + v * 22},${100 + v * 18})`;
      g.fillRect(x + 1, y + 1, 14, 14);
      g.fillStyle = 'rgba(150,190,200,0.05)';
      g.fillRect(x + 1, y + 1, 14, 3);
    }
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),

  wood: () => tex('wood', (g, w, h) => {
    const rnd = mulberry32(66);
    g.fillStyle = '#6e5638'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      g.fillStyle = `rgb(${62 + rnd() * 22},${48 + rnd() * 18},${30 + rnd() * 14})`;
      g.fillRect(0, y + 1, w, 6);
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(0, y, w, 1);
      // grain lines
      g.fillStyle = 'rgba(30,22,14,0.35)';
      for (let i = 0; i < 3; i++) g.fillRect(rnd() * w, y + 2 + rnd() * 4, 6 + rnd() * 18, 1);
    }
    for (let i = 0; i < 4; i++) {
      g.fillStyle = 'rgba(20,14,8,0.5)';
      g.beginPath(); g.arc(rnd() * w, rnd() * h, 1.5 + rnd() * 2, 0, 6.28); g.fill();
    }
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),

  metal: () => tex('metal', (g, w, h) => {
    const rnd = mulberry32(77);
    g.fillStyle = '#767d86'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      g.fillStyle = `rgba(${70 + rnd() * 30},${75 + rnd() * 30},${80 + rnd() * 30},0.5)`;
      g.fillRect(0, y, w, 1);
    }
    // rivets
    for (let y = 6; y < h; y += 20) for (let x = 6; x < w; x += 20) {
      g.fillStyle = '#6d747c'; g.beginPath(); g.arc(x, y, 1.6, 0, 6.28); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.arc(x, y + 1, 1.4, 0, 6.28); g.fill();
    }
    // rust
    for (let i = 0; i < 16; i++) {
      g.fillStyle = `rgba(${110 + rnd() * 40},${50 + rnd() * 30},${20 + rnd() * 20},${0.1 + rnd() * 0.25})`;
      g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 7, 2 + rnd() * 5, rnd() * 3, 0, 6.28); g.fill();
    }
    noiseFill(g, w, h, 0, 16, rnd);
  }, 64),

  barrel: () => tex('barrel', (g, w, h) => {
    const rnd = mulberry32(88);
    g.fillStyle = '#8e1a12'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      g.fillStyle = `rgba(${150 + rnd() * 40},${30 + rnd() * 20},${22 + rnd() * 16},1)`;
      g.fillRect(x, 0, 14, h);
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 14, 0, 2, h);
    }
    g.fillStyle = '#d8c8b0';
    g.fillRect(0, h / 2 - 8, w, 16);
    g.fillStyle = '#241a12';
    g.font = 'bold 9px monospace'; g.textAlign = 'center';
    g.fillText('FLAM', w / 2, h / 2 - 1);
    g.fillText('MABLE', w / 2, h / 2 + 8);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 4, w, 3); g.fillRect(0, h - 7, w, 3);
    noiseFill(g, w, h, 0, 14, rnd);
  }, 64),

  doorWood: () => tex('doorWood', (g, w, h) => {
    const rnd = mulberry32(99);
    g.fillStyle = '#3c2c1c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#503a24'; g.fillRect(4, 4, w - 8, h - 8);
    g.strokeStyle = '#2a1e12'; g.lineWidth = 2; g.strokeRect(6, 6, w - 12, h - 12);
    // panels
    g.fillStyle = '#48331f'; g.fillRect(12, 12, w - 24, 20);
    g.fillStyle = '#48331f'; g.fillRect(12, 38, w - 24, 18);
    g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1; g.strokeRect(12.5, 12.5, w - 25, 19);
    g.strokeRect(12.5, 38.5, w - 25, 17);
    // handle
    g.fillStyle = '#b8a05a'; g.beginPath(); g.arc(w - 12, h / 2 + 2, 3, 0, 6.28); g.fill();
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),

  doorMetal: () => tex('doorMetal', (g, w, h) => {
    const rnd = mulberry32(111);
    g.fillStyle = '#3a4046'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#454c53'; g.fillRect(3, 3, w - 6, h - 6);
    for (let y = 8; y < h - 8; y += 8) {
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(6, y, w - 12, 2);
    }
    g.fillStyle = '#8b9298'; g.fillRect(w - 14, h / 2 - 2, 8, 4);
    g.fillStyle = 'rgba(140,30,20,0.5)';
    g.font = 'bold 8px monospace'; g.textAlign = 'center'; g.fillText('KEEP OUT', w / 2, 22);
    noiseFill(g, w, h, 0, 14, rnd);
  }, 64),

  saveDoor: () => tex('saveDoor', (g, w, h) => {
    const rnd = mulberry32(122);
    g.fillStyle = '#2c3a2c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#37482f'; g.fillRect(4, 4, w - 8, h - 8);
    g.strokeStyle = '#7a6a34'; g.lineWidth = 2; g.strokeRect(8, 8, w - 16, h - 16);
    // typewriter glyph
    g.fillStyle = '#c8b878';
    g.fillRect(w / 2 - 12, 26, 24, 12);
    g.fillRect(w / 2 - 8, 20, 16, 7);
    g.fillStyle = '#37482f';
    for (let i = 0; i < 5; i++) g.fillRect(w / 2 - 10 + i * 4, 28, 2, 2);
    g.fillStyle = '#c8b878'; g.fillRect(w / 2 - 14, 38, 28, 3);
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),

  window: () => tex('window', (g, w, h) => {
    const rnd = mulberry32(133);
    g.fillStyle = '#1a1c22'; g.fillRect(0, 0, w, h);
    // lit dull windows
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      const lit = rnd() > 0.45;
      g.fillStyle = lit ? `rgba(${150 + rnd() * 60},${90 + rnd() * 50},${30 + rnd() * 30},1)` : '#0e1014';
      g.fillRect(x + 2, y + 2, 12, 12);
      if (lit) {
        g.fillStyle = 'rgba(0,0,0,0.45)';
        // silhouettes / blinds
        if (rnd() > 0.5) g.fillRect(x + 2, y + 2, 12, 5);
        if (rnd() > 0.7) { g.fillRect(x + 7, y + 6, 3, 8); }
      }
    }
    noiseFill(g, w, h, 0, 10, rnd);
  }, 64),

  blood: () => tex('blood', (g, w, h) => {
    const rnd = mulberry32(144);
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) {
      g.fillStyle = `rgba(${60 + rnd() * 40},${4 + rnd() * 8},${6 + rnd() * 8},${0.45 + rnd() * 0.4})`;
      g.beginPath();
      g.ellipse(12 + rnd() * (w - 24), 12 + rnd() * (h - 24), 3 + rnd() * 14, 2 + rnd() * 10, rnd() * 3, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 18; i++) {
      g.fillStyle = `rgba(${50 + rnd() * 30},2,4,${0.4 + rnd() * 0.4})`;
      g.beginPath(); g.arc(rnd() * w, rnd() * h, 0.6 + rnd() * 2, 0, 6.28); g.fill();
    }
  }, 32),

  // Brighter, denser than floor stains so a hit reads at fixed-camera distance.
  impactBlood: () => tex('impactBlood', (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#bd0b10';
    g.beginPath();
    g.ellipse(w * 0.5, h * 0.5, w * 0.38, h * 0.33, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f12c23';
    g.beginPath();
    g.ellipse(w * 0.46, h * 0.43, w * 0.24, h * 0.19, -0.3, 0, Math.PI * 2);
    g.fill();
  }, 32),

  /** a single fresh splat — used for sprays and for growing pools */
  splat: (seed = 7) => tex('splat' + seed, (g, w, h) => {
    const rnd = mulberry32(seed * 31 + 5);
    g.clearRect(0, 0, w, h);
    const layers = [
      { r: 0.42, a: 0.30, c: '70,4,6' },
      { r: 0.30, a: 0.55, c: '96,8,10' },
      { r: 0.19, a: 0.80, c: '124,12,12' },
    ];
    for (const L of layers) {
      g.beginPath();
      // a lobed blob rather than a circle
      const steps = 22;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob = 1 + Math.sin(a * 3 + rnd() * 1.4) * 0.16 + Math.sin(a * 7 + rnd()) * 0.08;
        const rr = L.r * w * wob * (0.86 + rnd() * 0.26);
        const x = w / 2 + Math.cos(a) * rr;
        const y = h / 2 + Math.sin(a) * rr;
        i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.closePath();
      g.fillStyle = `rgba(${L.c},${L.a})`;
      g.fill();
    }
    // flung droplets around the edge
    for (let i = 0; i < 16; i++) {
      const a = rnd() * Math.PI * 2, d = (0.22 + rnd() * 0.28) * w;
      const rr = 0.6 + rnd() * 2.4;
      g.fillStyle = `rgba(${80 + rnd() * 50},${6 + rnd() * 8},${8 + rnd() * 8},${0.35 + rnd() * 0.45})`;
      g.beginPath();
      g.ellipse(w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, rr * 1.7, rr, a, 0, 6.28);
      g.fill();
    }
  }, 48),

  graffitti: () => tex('graffiti', (g, w, h) => {
    const rnd = mulberry32(155);
    g.clearRect(0, 0, w, h);
    g.strokeStyle = `rgba(${170 + rnd() * 60},${20 + rnd() * 30},${20 + rnd() * 30},0.75)`;
    g.lineWidth = 3;
    g.font = 'bold 15px monospace';
    g.fillStyle = 'rgba(190,40,30,0.8)';
    g.fillText('NO EXIT', 2, 20);
    g.fillStyle = 'rgba(220,200,180,0.5)';
    g.font = 'bold 10px monospace';
    g.fillText('THEY BITE', 4, 36);
  }, 64),

  sky: () => tex('sky', (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#0b0a12');
    grd.addColorStop(0.45, '#301018');
    grd.addColorStop(0.72, '#7a2a12');
    grd.addColorStop(1, '#c9601c');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(166);
    // smoke
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(${30 + rnd() * 40},${18 + rnd() * 20},${16 + rnd() * 16},${0.08 + rnd() * 0.16})`;
      g.beginPath(); g.ellipse(rnd() * w, rnd() * h * 0.8, 10 + rnd() * 32, 6 + rnd() * 18, rnd(), 0, 6.28); g.fill();
    }
    // embers
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${230 + rnd() * 25},${120 + rnd() * 80},${40},${rnd() * 0.9})`;
      g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 1, 1);
    }
  }, 128),

  crate: () => tex('crate', (g, w, h) => {
    const rnd = mulberry32(177);
    g.fillStyle = '#5a4326'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2e2113'; g.lineWidth = 3; g.strokeRect(2, 2, w - 4, h - 4);
    g.beginPath(); g.moveTo(3, 3); g.lineTo(w - 3, h - 3); g.moveTo(w - 3, 3); g.lineTo(3, h - 3); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.24)';
    for (let i = 0; i < 12; i++) g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 8, 1 + rnd() * 4);
    noiseFill(g, w, h, 0, 14, rnd);
  }, 64),

  rug: () => tex('rug', (g, w, h) => {
    const rnd = mulberry32(188);
    g.fillStyle = '#4a1a18'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#7a5a2a'; g.lineWidth = 2; g.strokeRect(4, 4, w - 8, h - 8);
    g.strokeStyle = '#8a6a32'; g.lineWidth = 1; g.strokeRect(9, 9, w - 18, h - 18);
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(120,90,50,${0.08 + rnd() * 0.14})`;
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),
  /* ---------------------- R.P.D. specific ---------------------- */

  marble: () => tex('marble', (g, w, h) => {
    const rnd = mulberry32(201);
    g.fillStyle = '#b8ae9c'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) {
      const dark = ((x / 32) + (y / 32)) % 2 === 0;
      g.fillStyle = dark ? '#8c8474' : '#c8bfab';
      g.fillRect(x, y, 32, 32);
      g.strokeStyle = dark ? 'rgba(60,54,46,0.5)' : 'rgba(120,112,98,0.45)';
      g.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        let vx = x + rnd() * 32, vy = y;
        g.moveTo(vx, vy);
        for (let j = 0; j < 3; j++) { vx += (rnd() - 0.5) * 8; vy += 10; g.lineTo(vx, vy); }
        g.stroke();
      }
    }
    g.strokeStyle = 'rgba(40,36,30,0.35)';
    for (let x = 0; x <= w; x += 32) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, h); g.stroke(); }
    for (let y = 0; y <= h; y += 32) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(w, y + .5); g.stroke(); }
    noiseFill(g, w, h, 0, 10, rnd);
  }, 64),

  panel: () => tex('panel', (g, w, h) => {
    const rnd = mulberry32(212);
    g.fillStyle = '#5e5644'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3e4a3c'; g.fillRect(0, h * 0.42, w, h * 0.58);
    g.fillStyle = '#6a6048'; g.fillRect(0, h * 0.38, w, 5);
    for (let x = 0; x < w; x += 16) {
      g.fillStyle = 'rgba(30,36,30,0.6)';
      g.fillRect(x + 2, h * 0.46, 12, h * 0.46);
      g.fillStyle = 'rgba(90,100,86,0.18)';
      g.fillRect(x + 3, h * 0.47, 10, h * 0.44);
    }
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, 0, w, 4);
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),

  jail: () => tex('jail', (g, w, h) => {
    const rnd = mulberry32(223);
    g.fillStyle = '#4a5258'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      g.fillStyle = `rgb(${74 + rnd() * 18 | 0},${82 + rnd() * 18 | 0},${88 + rnd() * 18 | 0})`;
      g.fillRect(0, y + 1, w, 14);
      g.fillStyle = 'rgba(20,24,28,0.5)'; g.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < 10; i++) {
      g.fillStyle = `rgba(${100 + rnd() * 40 | 0},${60 + rnd() * 30 | 0},30,${0.06 + rnd() * 0.12})`;
      g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 6 + rnd() * 20);
    }
    noiseFill(g, w, h, 0, 16, rnd);
  }, 64),

  garage: () => tex('garage', (g, w, h) => {
    const rnd = mulberry32(234);
    g.fillStyle = '#5a5e62'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) {
      g.fillStyle = `rgb(${86 + rnd() * 20 | 0},${90 + rnd() * 20 | 0},${94 + rnd() * 20 | 0})`;
      g.fillRect(x + 2, y + 2, 28, 28);
      g.strokeStyle = 'rgba(30,32,34,0.45)'; g.lineWidth = 1;
      g.strokeRect(x + .5, y + .5, 31, 31);
    }
    for (let i = 0; i < 18; i++) {
      g.fillStyle = `rgba(20,20,22,${0.05 + rnd() * 0.14})`;
      g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 3 + rnd() * 12, 2 + rnd() * 8, rnd() * 3, 0, 6.28); g.fill();
    }
    noiseFill(g, w, h, 0, 14, rnd);
  }, 64),

  lab: () => tex('lab', (g, w, h) => {
    const rnd = mulberry32(245);
    g.fillStyle = '#5e7078'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      const v = rnd();
      g.fillStyle = `rgb(${92 + v * 20 | 0},${112 + v * 20 | 0},${120 + v * 18 | 0})`;
      g.fillRect(x + 1, y + 1, 14, 14);
      g.fillStyle = 'rgba(200,230,236,0.06)';
      g.fillRect(x + 1, y + 1, 14, 2);
    }
    noiseFill(g, w, h, 0, 10, rnd);
  }, 64),

  labwall: () => tex('labwall', (g, w, h) => {
    const rnd = mulberry32(256);
    g.fillStyle = '#7a8c92'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(60,90,104,0.55)'; g.fillRect(0, h * 0.52, w, 6);
    g.fillStyle = 'rgba(40,60,70,0.3)'; g.fillRect(0, h * 0.55, w, 1);
    for (let x = 0; x < w; x += 32) {
      g.fillStyle = 'rgba(40,56,64,0.22)'; g.fillRect(x, 0, 1, h);
    }
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(30,44,50,${0.05 + rnd() * 0.1})`;
      g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 6, 4 + rnd() * 12);
    }
    noiseFill(g, w, h, 0, 10, rnd);
  }, 64),

  rug_red: () => tex('rug_red', (g, w, h) => {
    const rnd = mulberry32(267);
    g.fillStyle = '#5a2420'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3e1614'; g.fillRect(6, 6, w - 12, h - 12);
    g.strokeStyle = '#a8863c'; g.lineWidth = 2; g.strokeRect(9, 9, w - 18, h - 18);
    g.strokeStyle = 'rgba(168,134,60,0.5)'; g.lineWidth = 1; g.strokeRect(15, 15, w - 30, h - 30);
    g.strokeStyle = 'rgba(190,150,70,0.45)';
    g.beginPath(); g.arc(w / 2, h / 2, 11, 0, 6.28); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 5, 0, 6.28); g.stroke();
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(120,90,50,${0.06 + rnd() * 0.12})`;
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
    noiseFill(g, w, h, 0, 10, rnd);
  }, 64),

  bookSpine: () => tex('bookSpine', (g, w, h) => {
    const rnd = mulberry32(278);
    g.fillStyle = '#2c2418'; g.fillRect(0, 0, w, h);
    const cols = [[120,40,36],[42,60,92],[86,68,34],[36,72,52],[120,110,90]];
    for (let x = 0; x < w; x += 4) {
      const c = cols[Math.floor(rnd() * 5)];
      g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      g.fillRect(x, 2 + rnd() * 4, 3, h - 6 - rnd() * 6);
      g.fillStyle = 'rgba(220,200,150,0.35)';
      g.fillRect(x, 6 + rnd() * 4, 3, 2);
    }
    noiseFill(g, w, h, 0, 12, rnd);
  }, 64),
};

/* ------------------------- particle / sprite sheets ------------------------- */

/** radial soft glow sprite */
export const spriteGlow = (() => {
  let c;
  return () => {
    if (c) return c;
    const el = document.createElement('canvas'); el.width = el.height = 64;
    const g = el.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    c = el; return c;
  };
})();

/** 4-frame fire flipbook (row of 4 x 32px) */
export const spriteFire = (() => {
  let c;
  return () => {
    if (c) return c;
    const S = 32, el = document.createElement('canvas');
    el.width = S * 4; el.height = S;
    const g = el.getContext('2d');
    const rnd = mulberry32(321);
    for (let f = 0; f < 4; f++) {
      const ox = f * S;
      for (let i = 0; i < 26; i++) {
        const t = i / 26;
        const y = S - t * S * 0.95;
        const spread = (1 - t) * 9 + 2;
        const x = S / 2 + (rnd() - 0.5) * spread * 2;
        const r = (1 - t) * 7 + 2;
        const grd = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        const hue = 40 - t * 40;
        grd.addColorStop(0, `hsla(${hue + 30},100%,${70 - t * 15}%,0.95)`);
        grd.addColorStop(0.5, `hsla(${hue},100%,${52 - t * 26}%,0.7)`);
        grd.addColorStop(1, `hsla(${hue - 10},100%,30%,0)`);
        g.fillStyle = grd;
        g.beginPath(); g.arc(x + ox, y, r, 0, 6.28); g.fill();
      }
    }
    c = el; return c;
  };
})();

/** 4-frame smoke puff */
export const spriteSmoke = (() => {
  let c;
  return () => {
    if (c) return c;
    const S = 32, el = document.createElement('canvas');
    el.width = S * 4; el.height = S;
    const g = el.getContext('2d');
    const rnd = mulberry32(654);
    for (let f = 0; f < 4; f++) {
      const ox = f * S;
      for (let i = 0; i < 14; i++) {
        const a = rnd() * 6.28, d = rnd() * 8 + f * 2;
        const x = ox + S / 2 + Math.cos(a) * d;
        const y = S / 2 + Math.sin(a) * d;
        const r = 4 + rnd() * 6 + f;
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, `rgba(90,86,82,${0.22 - f * 0.03})`);
        grd.addColorStop(1, 'rgba(60,58,55,0)');
        g.fillStyle = grd;
        g.beginPath(); g.arc(x, y, r, 0, 6.28); g.fill();
      }
    }
    c = el; return c;
  };
})();

// ============================================================
// utils.js — tiny math / helper kit (no deps)
// ============================================================

export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (v - a) / (b - a);
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const deg = (d) => (d * Math.PI) / 180;

export function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}
export function angleDamp(a, b, lambda, dt) {
  return a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
}
export function angleDiff(a, b) { return Math.abs(wrapAngle(b - a)); }

export const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const distSq = (ax, az, bx, bz) => (ax - bx) ** 2 + (az - bz) ** 2;

export const randRange = (a, b, rnd = Math.random) => a + rnd() * (b - a);
export const randInt = (a, b, rnd = Math.random) => Math.floor(randRange(a, b + 1, rnd));
export const choice = (arr, rnd = Math.random) => arr[Math.floor(rnd() * arr.length)];

/** deterministic PRNG so runs are reproducible from a seed */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatTime(ms, showMs = true) {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const cs = Math.floor((t % 1000) / 10);
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return showMs ? `${p(m)}:${p(s)}:${p(cs)}` : `${p(m)}:${p(s)}`;
}

/** circle vs axis-aligned rect resolution; returns pushed-out position */
export function circleVsRect(x, z, r, x1, z1, x2, z2) {
  const cx = clamp(x, x1, x2);
  const cz = clamp(z, z1, z2);
  let dx = x - cx, dz = z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 > r * r) return null;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    return { x: cx + (dx / d) * r, z: cz + (dz / d) * r, nx: dx / d, nz: dz / d };
  }
  // center inside rect: push out via shortest axis
  const toL = x - x1, toR = x2 - x, toT = z - z1, toB = z2 - z;
  const m = Math.min(toL, toR, toT, toB);
  if (m === toL) return { x: x1 - r, z, nx: -1, nz: 0 };
  if (m === toR) return { x: x2 + r, z, nx: 1, nz: 0 };
  if (m === toT) return { x, z: z1 - r, nx: 0, nz: -1 };
  return { x, z: z2 + r, nx: 0, nz: 1 };
}

export const isTouch = () => matchMedia('(hover: none)').matches;

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const now = () => performance.now();

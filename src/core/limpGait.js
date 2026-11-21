/**
 * limpGait.js — the movement of something that cannot walk properly.
 *
 * ============================================================================
 * WHY THIS FILE EXISTS
 * ============================================================================
 * Two earlier attempts at "limping" both failed for the same reason: they
 * animated the legs and left the movement alone. The body kept translating at
 * a constant, smoothly-interpolated velocity while the limbs waved, which the
 * eye instantly reads as SLIDING — a mannequin carried past the camera.
 *
 * A real limp is a problem of LOCOMOTION, not of pose. The whole point is that
 * the body cannot move at a constant rate. So the gait clock here is the single
 * source of truth, and it drives BOTH:
 *
 *   1. TRANSLATION — the body advances in lurches. Fast while the good leg
 *      pushes, then it nearly stops dead because it has to commit weight to a
 *      leg that will not hold it.
 *   2. POSE — the good leg plants and drives, the bad leg is dragged, and the
 *      torso drops and rolls with the body's own momentum.
 *
 * Because both come from the same clock, the feet land where the body is. That
 * sync is the entire difference between walking and sliding.
 *
 * ============================================================================
 * THE CYCLE  (s = 0 .. 1, one full two-step cycle)
 * ============================================================================
 *
 *   s 0.00–0.10  HESITATION   the body is still, shifting onto the good foot.
 *                              Almost no travel. The pause before committing.
 *   s 0.10–0.52  DRIVE        the good leg pushes. Fastest part of the cycle —
 *                              the body genuinely lurches forward here.
 *   s 0.52–0.70  STALL        the good leg is spent and the weight MUST move
 *                              to the bad leg. It will not hold. Travel goes to
 *                              almost zero; the body dips and the head drops.
 *   s 0.70–0.88  HOP          a short, hurried transfer — far less ground than
 *                              the good leg covered, because a sprained leg
 *                              cannot push off.
 *   s 0.88–1.00  RECOVERY     the dragging foot scuffs to a stop.
 *
 * The tensor below integrates to a mean of exactly 1.0, so a limping character
 * covers the same ground per second as before — it just covers it violently.
 * ============================================================================
 */

export const TAU = Math.PI * 2;

/** how much of the "wanted" distance actually gets travelled at cycle point s */
const TENSOR_KEYS = [
  [0.00, 0.10],  // hesitation — barely moves
  [0.10, 1.00],  // drive begins
  [0.34, 1.85],  // peak push
  [0.52, 1.20],  // spent
  [0.60, 0.10],  // stall — the bad leg must take the weight
  [0.70, 0.22],
  [0.80, 0.85],  // the hurried hop
  [0.88, 0.60],
  [1.00, 0.10],  // scuff to a halt
];

function tensorAt(s) {
  for (let i = 0; i < TENSOR_KEYS.length - 1; i++) {
    const [s0, v0] = TENSOR_KEYS[i];
    const [s1, v1] = TENSOR_KEYS[i + 1];
    if (s >= s0 && s <= s1) {
      const t = (s - s0) / (s1 - s0 || 1);
      // smoothstep between the two keys so lurches have soft shoulders
      const e = t * t * (3 - 2 * t);
      return v0 + (v1 - v0) * e;
    }
  }
  return 0.1;
}

/** normalise the tensor so one full cycle travels the expected distance */
const TENSOR_MEAN = (() => {
  let sum = 0;
  const N = 512;
  for (let i = 0; i < N; i++) sum += tensorAt(i / N);
  return sum / N;
})();

export function gaitTensor(g, s = g.phase) {
  const base = tensorAt(s) / TENSOR_MEAN;
  // a stumble late in the cycle makes it worse, but only sometimes
  if (g.stumble > 0 && s > 0.5 && s < 0.78) return base * 0.25;
  return base;
}

/**
 * Create the gait state for one character.
 * `stride` is how far the character *wants* to travel per cycle.
 */
export function createLimpGait(stride = 0.92) {
  return {
    phase: Math.random(),   // desync a horde so they do not march in time
    stride,
    stumble: 0,             // frames of extra stumble remaining
    badSide: Math.random() < 0.5 ? -1 : 1,  // -1 = left leg is the dead one
    cycle: 0,
    dropSmoothed: 0,
    yawWobble: Math.random() * TAU,
  };
}

/**
 * Advance the gait. `wanted` is the distance the character would have covered
 * this frame at its nominal speed. Returns the distance it ACTUALLY covers —
 * which is the whole point, and which the caller must use for translation.
 */
export function gaitAdvance(g, wanted, dt = 0) {
  if (wanted <= 0) {
    // standing still: settle the phase into the neutral hesitation zone
    g.phase += dt * 0.55;
    if (g.phase >= 1) g.phase -= 1;
    g.stumble = Math.max(0, g.stumble - dt);
    return 0;
  }

  const s = g.phase;
  const moved = wanted * gaitTensor(g, s);

  // the cycle advances on EFFORT, not on distance travelled. This is the key
  // to the whole illusion: during a stall the feet keep shuffling while the
  // body gets nowhere, which is exactly what struggling to walk looks like.
  g.phase += wanted / g.stride;
  while (g.phase >= 1) {
    g.phase -= 1;
    g.cycle++;
    // each cycle is a little different; sometimes it nearly falls over
    g.stride = 0.80 + Math.random() * 0.26;
    if (Math.random() < 0.14) g.stumble = 0.28 + Math.random() * 0.22;
  }
  g.stumble = Math.max(0, g.stumble - dt);
  return moved;
}

/**
 * The pose. Everything here is derived from the same `s` that produced the
 * tensor, so the planted foot is genuinely under the body when it bears weight.
 *
 * Returns plain numbers; the caller maps them onto its own rig names.
 */
export function limpPose(g, opts = {}) {
  const s = g.phase;
  const bad = g.badSide;                 // -1 left, +1 right
  const effort = opts.effort ?? 1;

  // ---- which phase of the cycle are we in ----
  const drive = s > 0.10 && s < 0.52 ? 1 : 0;
  const stall = s > 0.52 && s < 0.70 ? 1 : 0;
  const hop = s > 0.70 && s < 0.88 ? 1 : 0;

  /* ---- GOOD LEG ----
     Swings back hard during hesitation, plants, then sweeps backward relative
     to the body through the drive as the ground is pushed away. */
  let goodSwing;
  if (s < 0.10) goodSwing = -0.45 + s * 2.0;              // cocked back
  else if (s < 0.52) goodSwing = -0.25 + ((s - 0.10) / 0.42) * 0.95;  // sweeping
  else if (s < 0.70) goodSwing = 0.70;                    // planted, bearing weight
  else goodSwing = 0.70 - ((s - 0.70) / 0.30) * 1.15;     // lifting off at the end
  goodSwing *= effort;

  /* ---- BAD LEG ----
     It cannot extend under load and it cannot push off. It stays close to the
     body, half-bent, and only swings during the hop — and even then barely. */
  let badSwing;
  if (s < 0.52) badSwing = 0.30;                          // trailing behind
  else if (s < 0.70) badSwing = 0.30 - ((s - 0.52) / 0.18) * 0.55; // dragged forward
  else if (s < 0.88) badSwing = -0.25 + ((s - 0.70) / 0.18) * 0.30; // the hop
  else badSwing = 0.05 - ((s - 0.88) / 0.12) * 0.25;
  badSwing *= effort * 0.55;

  // the knee: locked half-bent, spikes when it has to take weight
  const badKnee = 0.52 + stall * 0.45 + hop * 0.18 + (g.stumble > 0 ? 0.2 : 0);
  const goodKnee = Math.max(0, goodSwing) * 0.85 + drive * 0.15;

  /* ---- THE BODY ----
     The head drops when the weight goes onto the bad leg. This bob runs 1:1
     with the cycle (one dip per two steps), which is the signature of a limp;
     a healthy walk bobs 2:1 and is symmetric. */
  const baseY = Math.abs(Math.sin(s * TAU)) * 0.012;
  let drop = stall * 0.075 + hop * 0.030 + (s < 0.10 ? 0.045 : 0);
  if (g.stumble > 0) drop += 0.055 * Math.min(1, g.stumble / 0.3);
  const bodyY = baseY - drop;

  // it leans away from the bad side and rolls into the good one
  const roll = bad * (0.15 + stall * 0.16 + (g.stumble > 0 ? 0.10 : 0));
  // juts forward when it is struggling, straightens a touch during the drive
  const pitch = 0.16 + stall * 0.13 + hop * 0.06 - drive * 0.05
    + (g.stumble > 0 ? 0.09 : 0);

  // a slow lopsided sway, as if balance is a constant negotiation
  const sway = Math.sin(s * TAU + g.yawWobble) * 0.05;

  return {
    s, badSide: bad,
    goodSwing, badSwing, goodKnee, badKnee,
    bodyY, roll, pitch, sway,
    drive, stall, hop,
    stumbling: g.stumble > 0,
  };
}

/**
 * GROUND CONTACT SOLVE
 * ====================
 * Applying leg rotations without checking where the feet land is what made some
 * zombies hover and others sink: the lowest point of the mesh swung between
 * -17 cm (through the floor) and +4.6 cm (floating) purely from gait phase and
 * which leg was the dead one. The rig was posed, never *placed*.
 *
 * This measures the lowest point of the two legs and drops the whole rig so the
 * planted foot sits exactly on the ground. It runs after the pose, every frame,
 * because the correct offset changes every frame — a limping body stands at a
 * different height on every beat.
 *
 * `y0` is the rig's current local y, used to avoid a second matrix update.
 */
const _v = { x: 0, y: 0, z: 0 };
export function groundContact(rig, legs, y0 = 0) {
  let lowest = Infinity;
  for (const leg of legs) {
    if (!leg) continue;
    leg.updateWorldMatrix(true, true);
    leg.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const bb = o.geometry.boundingBox || (o.geometry.computeBoundingBox(), o.geometry.boundingBox);
      // the eight corners, so a rotated foot is measured properly
      for (let i = 0; i < 8; i++) {
        _v.x = i & 1 ? bb.max.x : bb.min.x;
        _v.y = i & 2 ? bb.max.y : bb.min.y;
        _v.z = i & 4 ? bb.max.z : bb.min.z;
        const e = o.matrixWorld.elements;
        const wy = e[1] * _v.x + e[5] * _v.y + e[9] * _v.z + e[13];
        if (wy < lowest) lowest = wy;
      }
    });
  }
  if (!isFinite(lowest)) return y0;
  // lowest is in world space; remove the rig's current offset to get the
  // offset the pose would have at y = 0, then invert it to plant the foot
  return -(lowest - y0);
}

/**
 * Map the shared pose onto a player rig. Kept here so player and zombie cannot
 * drift apart in how they read.
 */
export function applyPoseToPlayer(rig, pose, dt, dampFn) {
  const d = dampFn;
  const bad = pose.badSide;
  const goodLeg = bad < 0 ? rig.legR : rig.legL;
  const badLeg = bad < 0 ? rig.legL : rig.legR;

  badLeg.rotation.x = d(badLeg.rotation.x, pose.badSwing, 30, dt);
  goodLeg.rotation.x = d(goodLeg.rotation.x, pose.goodSwing, 26, dt);

  // a sprained knee CANNOT extend: clamp rather than ease, so it never pops straight
  badLeg.userData.shin.rotation.x =
    Math.max(pose.badKnee, d(badLeg.userData.shin.rotation.x, pose.badKnee, 30, dt));
  goodLeg.userData.shin.rotation.x =
    d(goodLeg.userData.shin.rotation.x, pose.goodKnee, 24, dt);

  // the bad hip is pulled in, the foot turns out
  badLeg.rotation.z = d(badLeg.rotation.z, bad * -0.11, 14, dt);
  badLeg.rotation.y = d(badLeg.rotation.y, bad * 0.18, 12, dt);

  rig.rig.position.y = d(rig.rig.position.y, pose.bodyY, 22, dt);
  // plant the feet: a limping body stands at a different height every frame
  rig.rig.position.y = groundContact(rig.rig, [rig.legL, rig.legR], rig.rig.position.y);
  rig.rig.rotation.z = d(rig.rig.rotation.z, pose.roll, 16, dt);
  rig.rig.rotation.x = d(rig.rig.rotation.x, pose.pitch, 14, dt);
  rig.head.rotation.x = d(rig.head.rotation.x, pose.pitch * 0.5, 12, dt);
  rig.head.rotation.z = d(rig.head.rotation.z, pose.sway, 8, dt);

  // one arm clutches the wound/ribs, the other hangs and counterbalances
  rig.armL.rotation.x = d(rig.armL.rotation.x, -0.95 + pose.sway, 10, dt);
  rig.armL.userData.fore.rotation.x = d(rig.armL.userData.fore.rotation.x, -1.5, 10, dt);
  rig.armR.rotation.x = d(rig.armR.rotation.x, -pose.goodSwing * 0.55, 14, dt);
  rig.armR.rotation.z = d(rig.armR.rotation.z, -bad * 0.14, 10, dt);
}

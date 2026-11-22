// ============================================================
// models.js — procedurally built low-poly characters.
// Every limb is a separate mesh parented to a pivot group so the
// animation code can be a handful of sine waves (PS1 style).
// ============================================================
import * as THREE from 'three';
import { spriteGlow } from '../world/textures.js';

/** shared soft-glow texture so sprite halos don't render as solid squares */
let _glowTexCache = null;
function glowTexture() {
  if (!_glowTexCache) {
    _glowTexCache = new THREE.CanvasTexture(spriteGlow());
    _glowTexCache.magFilter = THREE.LinearFilter;
    _glowTexCache.minFilter = THREE.LinearFilter;
    _glowTexCache.generateMipmaps = false;
  }
  return _glowTexCache;
}

const box = (w, h, d, color, { emissive = 0x000000 } = {}) => {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshLambertMaterial({ color, flatShading: true, emissive: new THREE.Color(emissive) });
  const m = new THREE.Mesh(geo, mat);
  return m;
};

const pivot = (x = 0, y = 0, z = 0) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  return g;
};

/* ------------------------------------------------------------------ */
/* HUMANOID — shared rig for player / zombie / stalker                */
/* ------------------------------------------------------------------ */
export function makeHumanoid({
  skin = 0x9a7f6a, torso = 0x3d4a5a, legs = 0x2b3340, hair = 0x241a14,
  scale = 1, bulk = 1, coat = false, torn = false, feminine = false,
} = {}) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  const hipY = 0.86 * scale * (feminine ? 0.97 : 1);
  const torsoH = 0.62 * scale * (coat ? 1.15 : 1);
  // a feminine build reads as: narrower shoulders, deeper chest, wider hips, smaller head
  const chestW = 0.46 * scale * bulk * (feminine ? 0.84 : 1);
  const chestD = 0.26 * scale * bulk * (feminine ? 1.06 : 1);
  const hipW = chestW * (feminine ? 1.16 : 0.86);
  const headScale = feminine ? 0.92 : 1;

  // ---- torso ----
  const chest = box(chestW, torsoH, chestD, torso);
  chest.position.y = hipY + torsoH / 2;
  rig.add(chest);

  // jacket skirt / coat tail
  if (coat) {
    const tail = box(chestW * 1.05, 0.5 * scale, chestD * 1.15, torso);
    tail.position.y = hipY - 0.16 * scale;
    rig.add(tail);
  }

  // ---- hips ----
  const pelvis = box(hipW, 0.24 * scale, chestD * 0.95, legs);
  pelvis.position.y = hipY - 0.03;
  rig.add(pelvis);

  // ---- head ----
  const neck = box(0.12 * scale, 0.1 * scale, 0.12 * scale, skin);
  neck.position.y = hipY + torsoH + 0.04 * scale;
  rig.add(neck);

  const head = box(0.28 * scale * bulk * headScale, 0.3 * scale * headScale, 0.28 * scale * headScale, skin);
  head.position.y = hipY + torsoH + 0.24 * scale;
  rig.add(head);
  const headPivot = head.position.clone();

  /* ---- hair: a cap on the crown + a back panel, never over the face ---- */
  const hw = 0.29 * scale * bulk * headScale;
  const hd = 0.29 * scale * headScale;
  const hairMesh = box(hw, 0.1 * scale, hd, hair);        // crown
  hairMesh.position.set(0, head.position.y + 0.15 * scale, -0.01 * scale);
  rig.add(hairMesh);
  const hairBack = box(hw * 0.98, 0.32 * scale, 0.07 * scale, hair);
  hairBack.position.set(0, head.position.y - 0.02 * scale, -0.14 * scale * (feminine ? 1.0 : 0.95));
  rig.add(hairBack);

  /* ---- face: two dark eye pixels. At 240p this is what sells "person". ---- */
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1410 });
  const eyes = new THREE.Group();
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045 * scale, 0.05 * scale, 0.02), eyeMat);
    eye.position.set(sx * 0.055 * scale * (feminine ? 1.06 : 1), head.position.y + 0.02 * scale, 0.145 * scale);
    eyes.add(eye);
  }
  rig.add(eyes);

  // ---- arms ----
  const armL = pivot(-chestW / 2 - 0.06 * scale, hipY + torsoH - 0.06 * scale, 0);
  const armR = pivot(chestW / 2 + 0.06 * scale, hipY + torsoH - 0.06 * scale, 0);
  const upperLen = 0.34 * scale;
  const foreLen = 0.32 * scale;
  for (const [arm, side] of [[armL, -1], [armR, 1]]) {
    const upper = box(0.13 * scale * bulk * (feminine ? 0.86 : 1), upperLen, 0.14 * scale, torso);
    upper.position.y = -upperLen / 2;
    arm.add(upper);
    const fore = pivot(0, -upperLen, 0);
    const foreMesh = box(0.11 * scale * bulk * (feminine ? 0.88 : 1), foreLen, 0.12 * scale, torn ? skin : torso);
    foreMesh.position.y = -foreLen / 2;
    fore.add(foreMesh);
    const hand = box(0.1 * scale, 0.11 * scale, 0.1 * scale, skin);
    hand.position.y = -foreLen - 0.04 * scale;
    fore.add(hand);
    arm.add(fore);
    arm.userData.fore = fore;
    arm.userData.side = side;
    rig.add(arm);
  }

  // ---- legs ----
  const legL = pivot(-hipW * 0.27, hipY - 0.08 * scale, 0);
  const legR = pivot(hipW * 0.27, hipY - 0.08 * scale, 0);
  const thighLen = 0.42 * scale;
  const shinLen = 0.38 * scale;
  for (const [leg] of [[legL], [legR]]) {
    const thigh = box(0.16 * scale * bulk, thighLen, 0.17 * scale, legs);
    thigh.position.y = -thighLen / 2;
    leg.add(thigh);
    const shin = pivot(0, -thighLen, 0);
    const shinMesh = box(0.14 * scale * bulk, shinLen, 0.15 * scale, legs);
    shinMesh.position.y = -shinLen / 2;
    shin.add(shinMesh);
    const foot = box(0.15 * scale, 0.1 * scale, 0.26 * scale, 0x1a1a1e);
    foot.position.set(0, -shinLen - 0.03 * scale, 0.05 * scale);
    shin.add(foot);
    leg.add(shin);
    leg.userData.shin = shin;
    rig.add(leg);
  }

  return {
    root, rig, head, headPivot, chest, hairMesh, armL, armR, legL, legR,
    height: (hipY + torsoH + 0.4) * 1,
    hipY, scale,
    dispose() {
      root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    },
  };
}

/* ------------------------------------------------------------------ */
/* PLAYER — Leon (R.P.D. rookie) and Claire (civilian), same rig        */
/* ------------------------------------------------------------------ */
const PLAYER_LOOKS = {
  leon: {
    skin: 0xc09478, torso: 0x2f3b52, legs: 0x252c3a, hair: 0x2a1d12,
    scale: 1.0, bulk: 1.02, feminine: false,
  },
  claire: {
    skin: 0xe6c0a0, torso: 0x9e3630, legs: 0x262832, hair: 0x74341a,
    scale: 0.95, bulk: 0.9, feminine: true,
  },
  // Deputy Nora Hale — tan county uniform shirt, olive trousers
  hale: {
    skin: 0xb88a6a, torso: 0x9a8656, legs: 0x3e3a2a, hair: 0x1e1610,
    scale: 0.97, bulk: 0.94, feminine: true,
  },
};

export function makePlayer(character = 'leon') {
  const look = PLAYER_LOOKS[character] || PLAYER_LOOKS.leon;
  const isClaire = character === 'claire';
  const h = makeHumanoid({ ...look, torn: false });

  if (isClaire) {
    /* ---------------- CLAIRE REDFIELD ----------------
       Red bomber jacket, black jeans, hair tied back in a ponytail with
       loose bangs. The ponytail itself is the read from the fixed cameras. */
    // jacket collar + open front
    const collar = box(0.34, 0.1, 0.22, 0x8e2a24);
    collar.position.y = h.hipY + 0.62;
    h.rig.add(collar);
    // chest zip line
    const zip = box(0.05, 0.5, 0.02, 0x5e1a16);
    zip.position.set(0, h.hipY + 0.38, 0.14);
    h.rig.add(zip);
    // belt (thin, high)
    const belt = box(0.4, 0.055, 0.26, 0x191a1e);
    belt.position.y = h.hipY + 0.02;
    h.rig.add(belt);

    // ponytail: two stacked boxes angled back off the crown
    const tailRoot = new THREE.Group();
    tailRoot.position.set(0, h.head.position.y + 0.06, -0.14);
    h.rig.add(tailRoot);
    const t1 = box(0.14, 0.18, 0.13, 0x8a4a1e);
    t1.position.y = -0.09;
    tailRoot.add(t1);
    const tail2 = pivot(0, -0.17, 0);
    const t2 = box(0.11, 0.2, 0.1, 0x7a3f18);
    t2.position.y = -0.1;
    tail2.add(t2);
    tailRoot.add(tail2);
    tailRoot.rotation.x = 0.5;
    h.ponytail = tailRoot;
    h.ponytailSeg = tail2;

    // a short fringe high on the forehead — the face stays clear
    const bangs = box(0.24, 0.055, 0.05, 0x74341a);
    bangs.position.set(0, h.head.position.y + 0.115, 0.125);
    h.rig.add(bangs);
    // side locks run down beside the jaw, tucked back so they frame the face
    for (const sx of [-1, 1]) {
      const lock = box(0.05, 0.26, 0.1, 0x6a2e16);
      lock.position.set(sx * 0.132, h.head.position.y - 0.06, -0.02);
      h.rig.add(lock);
      // a tapered tip in front of the shoulder
      const tip = box(0.045, 0.12, 0.07, 0x5e2814);
      tip.position.set(sx * 0.135, h.head.position.y - 0.22, 0.02);
      h.rig.add(tip);
    }

    // slimmer arms already handled by `feminine`; add rolled cuffs
    for (const arm of [h.armL, h.armR]) {
      const cuff = box(0.13, 0.06, 0.14, 0x5e1a16);
      cuff.position.y = -0.3;
      arm.userData.fore.add(cuff);
    }
  } else if (character === 'hale') {
    /* ---------------- DEPUTY NORA HALE ----------------
       Tan uniform shirt with dark epaulettes, a gold star on the chest,
       a duty belt, and a short dark bob. Hatless: she left it in the car. */
    for (const side of [-1, 1]) {
      const ep = box(0.14, 0.04, 0.22, 0x4a3e26);
      ep.position.set(side * 0.2, h.hipY + 0.6, 0);
      h.rig.add(ep);
      const pocket = box(0.11, 0.1, 0.02, 0x86733f);
      pocket.position.set(side * 0.1, h.hipY + 0.42, 0.14);
      h.rig.add(pocket);
    }
    const star = box(0.07, 0.07, 0.02, 0xe0b830);
    star.position.set(-0.1, h.hipY + 0.5, 0.15);
    h.rig.add(star);
    const belt = box(0.46, 0.09, 0.3, 0x1a1712);
    belt.position.y = h.hipY + 0.04;
    h.rig.add(belt);
    const holster = box(0.11, 0.2, 0.1, 0x1a1712);
    holster.position.set(0.24, h.hipY - 0.06, 0.02);
    h.rig.add(holster);
    const radio = box(0.07, 0.12, 0.06, 0x101012);
    radio.position.set(-0.2, h.hipY + 0.55, 0.12);
    h.rig.add(radio);
    // short bob: side panels to the jaw line
    for (const sx of [-1, 1]) {
      const side = box(0.05, 0.2, 0.22, 0x1e1610);
      side.position.set(sx * 0.135, h.head.position.y - 0.02, -0.03);
      h.rig.add(side);
    }
  } else {
    /* ---------------- LEON S. KENNEDY ---------------- */
    // shoulder pads
    for (const side of [-1, 1]) {
      const pad = box(0.2, 0.14, 0.26, 0x1e2530);
      pad.position.set(side * 0.28, h.hipY + 0.58, 0);
      h.rig.add(pad);
    }
    // belt + holster
    const belt = box(0.5, 0.08, 0.3, 0x14161a);
    belt.position.y = h.hipY + 0.06;
    h.rig.add(belt);
    const holster = box(0.12, 0.22, 0.1, 0x14161a);
    holster.position.set(0.26, h.hipY - 0.04, 0.02);
    h.rig.add(holster);
  }

  // hand-held gun (shown when aiming)
  const gun = new THREE.Group();
  const grip = box(0.06, 0.12, 0.07, 0x1a1c20);
  const slide = box(0.07, 0.08, 0.26, 0x3a4048);
  slide.position.set(0, 0.1, 0.1);
  gun.add(grip, slide);
  gun.position.set(0, -0.34, 0.1);
  gun.rotation.x = 1.45; // counter the raised arm so the barrel points forward
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.1, 0.24);
  gun.add(muzzle);
  h.armR.userData.fore.add(gun);
  gun.visible = false;

  // A combat knife sits in the right hand, pointing along the forearm.
  const knife = new THREE.Group();
  const handle = box(0.065, 0.14, 0.065, 0x292a28);
  const guard = box(0.13, 0.035, 0.075, 0x5a5d5c);
  const blade = box(0.085, 0.31, 0.025, 0xb3bcc0);
  handle.position.y = -0.02;
  guard.position.y = -0.105;
  blade.position.y = -0.27;
  knife.add(handle, guard, blade);
  knife.position.set(0, -0.36, 0.02);
  h.armR.userData.fore.add(knife);
  knife.visible = false;

  // flashlight cone (cheap spotlight parented to head)
  const spot = new THREE.SpotLight(0xfff0d0, 0, 14, 0.55, 0.6, 1.2);
  spot.position.set(0, 0, 0.1);
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, -0.2, 3);
  h.head.add(spot);
  h.head.add(spotTarget);
  spot.target = spotTarget;

  h.gun = gun;
  h.knife = knife;
  h.muzzle = muzzle;
  h.spot = spot;
  h.character = character;
  return h;
}

/* ------------------------------------------------------------------ */
/* WES CALLOWAY — long-haul trucker, Hollow Creek prologue NPC          */
/* ------------------------------------------------------------------ */
export function makeTrucker() {
  const h = makeHumanoid({
    skin: 0xb08068, torso: 0x7a3024, legs: 0x2c3a54, hair: 0x5a4a3a,
    scale: 1.03, bulk: 1.14, feminine: false,
  });
  // flannel check: darker bands across the chest
  for (let i = 0; i < 3; i++) {
    const band = box(0.54, 0.05, 0.31, 0x4a1a14);
    band.position.y = h.hipY + 0.16 + i * 0.18;
    h.rig.add(band);
  }
  // trucker cap with a forward bill
  const cap = box(0.31, 0.08, 0.31, 0x2a4a3a);
  cap.position.set(0, h.head.position.y + 0.19, 0);
  h.rig.add(cap);
  const bill = box(0.28, 0.03, 0.16, 0x2a4a3a);
  bill.position.set(0, h.head.position.y + 0.16, 0.2);
  h.rig.add(bill);
  // beard
  const beard = box(0.24, 0.1, 0.06, 0x5a4a3a);
  beard.position.set(0, h.head.position.y - 0.1, 0.13);
  h.rig.add(beard);
  // a long-barrel revolver from the cab, carried like the player's handgun:
  // with the arm raised to aim (rotation.x ~ -1.5) the barrel points forward
  const gun = new THREE.Group();
  const grip = box(0.06, 0.13, 0.07, 0x3a2416);
  const frame = box(0.07, 0.09, 0.13, 0x2a2c30);
  frame.position.set(0, 0.1, 0.03);
  const barrel = box(0.045, 0.045, 0.22, 0x3c4046);
  barrel.position.set(0, 0.12, 0.19);
  gun.add(grip, frame, barrel);
  gun.position.set(0, -0.34, 0.1);
  gun.rotation.x = 1.45;
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.12, 0.31);
  gun.add(muzzle);
  h.armR.userData.fore.add(gun);
  h.weapon = gun;
  h.muzzle = muzzle;
  h.character = 'calloway';
  return h;
}

/* ------------------------------------------------------------------ */
/* ZOMBIE — hunched, arms forward, ragged clothes                      */
/* ------------------------------------------------------------------ */
export const ZOMBIE_VARIANTS = 7;

export function makeZombie(variant = 0) {
  /* R.P.D. complement plus civilians caught in the outbreak. The palette leans
     on light shirts — pale grey, off-white, bone, washed linen — because a
     blood stain on a white shirt is the single most legible way to read "this
     thing has been eating" from a fixed camera thirty feet away. On a dark navy
     uniform the stains vanish entirely. A couple of darker ones stay for
     variety, but the light ones carry the read. */
  /* Ordered so that ANY prefix of the list is still mostly pale. The spawner
     picks a random variant in a limited range, and an earlier ordering put the
     one dark navy uniform early enough that a small room could easily roll a
     majority of dark shirts. */
  const shirts = [
    0xd6d2c4,  // dirty white — the clearest read for blood
    0xe0dccd,  // linen, mostly clean
    0xcfc8b4,  // stained bone
    0xbfc4bd,  // pale hospital grey
    0xc9c2ae,  // sand
    0x9aa2a0,  // cigarette grey (still light enough to show a stain)
    0x2a3244,  // the one R.P.D. uniform left on the force
  ];
  const skins = [0x8a9478, 0x8e9a80, 0x7c8a6e, 0x949e84];
  const h = makeHumanoid({
    skin: skins[variant % skins.length],
    torso: shirts[variant % shirts.length],
    legs: 0x2e3230,
    hair: 0x201a14,
    scale: 0.98 + (variant % 3) * 0.035,
    bulk: 1.0 + (variant % 2) * 0.12,
    torn: true,
  });

  // permanent hunch + arms forward
  h.rig.rotation.x = 0.22;
  h.armL.rotation.x = -1.15;
  h.armR.rotation.x = -1.05;
  h.head.rotation.x = 0.3;

  /* ---- BLOOD INJURY ----
     Every zombie carries at least one visible wound, sized and placed by
     variant so no two read the same. On the pale shirts these bloom outward in
     layers: a dark clotted centre inside a wetter halo, so the stain has depth
     instead of being a flat rectangle stuck on the chest. */
  const woundZ = 0.145;
  const wounds = [
    // {x, y offset from hip, w, h}  — one per variant, always at least one
    { x: 0.02, y: 0.28, w: 0.30, h: 0.26, rot: 0.0 },   // chest, bitten open
    { x: -0.10, y: 0.16, w: 0.20, h: 0.34, rot: 0.22 }, // gut, torn down
    { x: 0.12, y: 0.10, w: 0.26, h: 0.18, rot: -0.15 }, // flank
    { x: -0.04, y: 0.34, w: 0.34, h: 0.20, rot: 0.06 }, // shoulder/neck
  ];
  const wound = wounds[variant % wounds.length];
  /* Very dark blood reads as BLACK under this game's warm, dim lighting — the
     stains existed but were invisible in play. A saturated crimson with a touch
     of emissive is what actually reads as "wet" at a distance. */
  const stain = box(wound.w, wound.h, 0.02, 0x9e1410);
  stain.position.set(wound.x, h.hipY + wound.y, woundZ);
  stain.rotation.z = wound.rot;
  h.rig.add(stain);
  // the wet halo, slightly larger and offset
  const halo = box(wound.w * 1.45, wound.h * 1.4, 0.016, 0xb8352a);
  halo.position.set(wound.x + 0.015, h.hipY + wound.y - 0.01, woundZ - 0.004);
  halo.rotation.z = wound.rot;
  halo.material.transparent = true;
  halo.material.opacity = 0.72;
  h.rig.add(halo);
  // a smear running down from the wound
  const smear = box(wound.w * 0.32, wound.h * 1.9, 0.015, 0x7e120e);
  smear.position.set(wound.x + wound.w * 0.18, h.hipY + wound.y - wound.h * 0.9, woundZ - 0.007);
  smear.material.transparent = true;
  smear.material.opacity = 0.85;
  h.rig.add(smear);
  // a wet highlight, so the wound catches the light like torn tissue
  if (stain.material.emissive) {
    stain.material.emissive.setHex(0x3a0604);
    stain.material.emissiveIntensity = 1.0;
    smear.material.emissive?.setHex(0x240302);
  }

  // dangling jaw
  const jaw = box(0.2, 0.07, 0.24, 0x4e2220);
  jaw.position.set(0, h.head.position.y - 0.15, 0.02);
  h.rig.add(jaw);

  h.jaw = jaw;
  return h;
}

/* ------------------------------------------------------------------ */
/* CIVILIAN CORPSE — a body on the floor. Lie it flat with root.rotation.x  */
/* ------------------------------------------------------------------ */
export function makeCivilianCorpse(variant = 0) {
  const looks = [
    { shirt: 0x6a4a30, pants: 0x2a2a30, skin: 0x9c7a62 },
    { shirt: 0x3a4a58, pants: 0x24242a, skin: 0x8a6c58 },
    { shirt: 0x5a3a3a, pants: 0x2e2a26, skin: 0xa08068 },
    { shirt: 0x4a5240, pants: 0x20222a, skin: 0x2a2a28 },   // suit, older corpse
  ];
  const L = looks[variant % looks.length];
  // `root` carries position + yaw; the body itself is modelled already lying
  // along its local Z axis (head +Z, feet -Z) so no extra rotation is needed.
  const root = new THREE.Group();
  const g = new THREE.Group();
  root.add(g);

  // torso
  const torso = box(0.42, 0.56, 0.24, L.shirt);
  torso.position.y = 0.12;
  g.add(torso);

  // head, lolled to one side
  const head = box(0.24, 0.24, 0.24, L.skin);
  head.position.set(0.06, 0.16, 0.4);
  head.rotation.z = 0.4;
  g.add(head);

  // arms out
  const armL = box(0.11, 0.11, 0.46, L.shirt);
  armL.position.set(-0.26, 0.1, 0.16);
  armL.rotation.y = 0.5;
  g.add(armL);
  const armR = box(0.11, 0.11, 0.42, L.skin);
  armR.position.set(0.28, 0.1, -0.08);
  armR.rotation.y = -0.9;
  g.add(armR);

  // legs
  const legL = box(0.14, 0.13, 0.62, L.pants);
  legL.position.set(-0.12, 0.09, -0.44);
  legL.rotation.y = 0.14;
  g.add(legL);
  const legR = box(0.14, 0.13, 0.58, L.pants);
  legR.position.set(0.14, 0.09, -0.42);
  legR.rotation.y = -0.2;
  g.add(legR);

  // blood pool underneath
  const poolGeo = new THREE.CircleGeometry(0.62, 10);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ color: 0x4a0808, transparent: true, opacity: 0.8, depthWrite: false });
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.position.set(0, 0.02, 0.06);
  pool.scale.set(1.1, 1, 0.8);
  g.add(pool);
  // a couple of splatter blobs
  for (let i = 0; i < 3; i++) {
    const bGeo = new THREE.CircleGeometry(0.1 + Math.random() * 0.14, 6);
    bGeo.rotateX(-Math.PI / 2);
    const b = new THREE.Mesh(bGeo, new THREE.MeshBasicMaterial({ color: 0x3a0606, transparent: true, opacity: 0.7, depthWrite: false }));
    const a = Math.random() * 6.28, r = 0.55 + Math.random() * 0.5;
    b.position.set(Math.cos(a) * r, 0.015, Math.sin(a) * r - 0.05);
    g.add(b);
  }

  return {
    root, rig: g, flat: g, torso, head, variant,
    dispose() { root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); },
  };
}

/* ------------------------------------------------------------------ */
/* DOG — fast quadruped, low poly                                      */
/* ------------------------------------------------------------------ */
export function makeDog(variant = 0) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  const furColor = [0x4a2c22, 0x3a2a24, 0x382420][variant % 3];
  const body = box(0.34, 0.32, 0.82, furColor);
  body.position.y = 0.5;
  rig.add(body);

  const neck = box(0.24, 0.24, 0.22, furColor);
  neck.position.set(0, 0.6, 0.42);
  rig.add(neck);

  const head = box(0.26, 0.26, 0.34, furColor);
  head.position.set(0, 0.62, 0.66);
  rig.add(head);
  const snout = box(0.16, 0.14, 0.2, 0x2a1a14);
  snout.position.set(0, 0.56, 0.86);
  rig.add(snout);

  // exposed ribs / gore
  const gore = box(0.28, 0.12, 0.34, 0x6a1210);
  gore.position.set(0, 0.62, -0.06);
  rig.add(gore);

  // ears
  for (const s of [-1, 1]) {
    const ear = box(0.07, 0.14, 0.05, 0x241610);
    ear.position.set(s * 0.1, 0.78, 0.66);
    ear.rotation.z = s * 0.2;
    rig.add(ear);
  }

  // tail
  const tail = box(0.07, 0.07, 0.34, furColor);
  tail.position.set(0, 0.62, -0.5);
  tail.rotation.x = 0.35;
  rig.add(tail);

  // legs
  const legs = [];
  const positions = [
    [-0.15, 0.32, 0.3], [0.15, 0.32, 0.3],
    [-0.15, 0.32, -0.3], [0.15, 0.32, -0.3],
  ];
  for (const [x, y, z] of positions) {
    const p = pivot(x, y, z);
    const upper = box(0.1, 0.26, 0.11, furColor);
    upper.position.y = -0.13;
    p.add(upper);
    const lower = pivot(0, -0.26, 0);
    const lm = box(0.085, 0.24, 0.09, 0x2a1c16);
    lm.position.y = -0.12;
    lower.add(lm);
    const paw = box(0.11, 0.07, 0.16, 0x1e1410);
    paw.position.set(0, -0.26, 0.03);
    lower.add(paw);
    p.add(lower);
    p.userData.lower = lower;
    rig.add(p);
    legs.push(p);
  }

  return {
    root, rig, head, legs, body, snout,
    height: 0.9,
    dispose() { root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); },
  };
}

/* ------------------------------------------------------------------ */
/* STALKER — Nemesis-alike: tall, coated, stitched, glowing eyes       */
/* ------------------------------------------------------------------ */
export function makeStalker() {
  const h = makeHumanoid({
    skin: 0x8a8a78, torso: 0x1a1a1e, legs: 0x141418, hair: 0x0e0e10,
    scale: 1.32, bulk: 1.32, coat: true, torn: true,
  });

  // leather straps
  for (let i = 0; i < 3; i++) {
    const strap = box(0.52, 0.07, 0.3, 0x2c2018);
    strap.position.y = h.hipY + 0.12 + i * 0.2;
    strap.rotation.z = i % 2 ? 0.12 : -0.1;
    h.rig.add(strap);
  }

  // face plate / stitches
  const plate = box(0.24, 0.16, 0.03, 0x6a6a5a);
  plate.position.set(0, h.head.position.y + 0.02, 0.15);
  h.rig.add(plate);

  // glowing eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3311 });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.02), eyeMat);
    eye.position.set(s * 0.06, h.head.position.y + 0.04, 0.16);
    h.rig.add(eye);
  }
  const eyeGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    color: 0xff4422, transparent: true, opacity: 0.7, depthWrite: false,
    blending: THREE.AdditiveBlending, map: glowTexture(),
  }));
  eyeGlow.scale.setScalar(0.7);
  eyeGlow.position.set(0, h.head.position.y + 0.04, 0.2);
  h.rig.add(eyeGlow);
  h.eyeGlow = eyeGlow;

  // shoulder mass
  for (const s of [-1, 1]) {
    const pad = box(0.3, 0.2, 0.34, 0x121216);
    pad.position.set(s * 0.36, h.hipY + 0.62, 0);
    h.rig.add(pad);
  }

  // chest wound glow
  const woundMat = new THREE.MeshBasicMaterial({ color: 0x6a1c10 });
  const wound = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.02), woundMat);
  wound.position.set(0.04, h.hipY + 0.26, 0.16);
  h.rig.add(wound);
  h.wound = wound;

  h.height = 2.1;
  h.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  return h;
}


/* ------------------------------------------------------------------ */
/* LICKER — blind, sound-hunting ambusher. Exposed brain, long tongue. */
/* Low quadruped-crouch stance, unnervingly fast when it hears you.    */
/* ------------------------------------------------------------------ */
export function makeLicker(variant = 0) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  const skin = 0x8a4a4a;
  const skinDark = 0x5e2a2c;

  // low slung torso
  const torso = box(0.62, 0.44, 1.15, skin);
  torso.position.y = 0.92;
  torso.rotation.x = -0.16;
  rig.add(torso);

  // exposed ribcage / raw muscle
  const ribs = box(0.5, 0.2, 0.7, skinDark);
  ribs.position.set(0, 1.16, 0.02);
  rig.add(ribs);
  for (let i = 0; i < 4; i++) {
    const bone = box(0.56, 0.05, 0.06, 0xd8ccb8);
    bone.position.set(0, 1.2, -0.24 + i * 0.18);
    rig.add(bone);
  }

  // shoulders — heavy, forward
  const shoulders = box(0.86, 0.34, 0.44, skin);
  shoulders.position.set(0, 1.2, 0.46);
  rig.add(shoulders);

  // head: no eyes, exposed brain
  const head = box(0.42, 0.36, 0.46, skin);
  head.position.set(0, 1.26, 0.86);
  rig.add(head);
  const brain = box(0.34, 0.18, 0.34, 0xc07a88);
  brain.position.set(0, 1.46, 0.86);
  rig.add(brain);
  // skull plates peeled back
  for (const s of [-1, 1]) {
    const plate = box(0.1, 0.12, 0.3, 0xd8ccb8);
    plate.position.set(s * 0.2, 1.44, 0.82);
    plate.rotation.z = s * 0.3;
    rig.add(plate);
  }
  // jaw splits open in four directions
  const jawBase = pivot(0, 1.14, 1.0);
  const jawL = box(0.1, 0.1, 0.34, skinDark);
  jawL.position.set(-0.12, -0.06, 0.14); jawL.rotation.x = 0.4;
  const jawR = jawL.clone(); jawR.position.x = 0.12;
  jawBase.add(jawL, jawR);
  rig.add(jawBase);

  // the tongue — animates out on attack
  const tongueGeo = new THREE.BoxGeometry(0.1, 0.1, 0.9);
  tongueGeo.translate(0, 0, 0.45);
  const tongue = new THREE.Mesh(tongueGeo, new THREE.MeshLambertMaterial({ color: 0xa83a5a }));
  tongue.position.set(0, 1.12, 0.96);
  tongue.rotation.x = Math.PI / 2;
  tongue.visible = false;
  rig.add(tongue);

  // long forelimbs with claws
  const arms = [];
  for (const s of [-1, 1]) {
    const arm = pivot(s * 0.46, 1.16, 0.5);
    const upper = box(0.14, 0.6, 0.14, skin);
    upper.position.y = -0.3;
    arm.add(upper);
    const fore = pivot(0, -0.6, 0);
    const fm = box(0.12, 0.58, 0.12, skinDark);
    fm.position.y = -0.29;
    fore.add(fm);
    // three claws
    for (let c = -1; c <= 1; c++) {
      const claw = box(0.05, 0.26, 0.05, 0xe0d8c8);
      claw.position.set(c * 0.06, -0.68, 0.03);
      claw.rotation.x = 0.2;
      fore.add(claw);
    }
    arm.add(fore);
    arm.userData.fore = fore;
    rig.add(arm);
    arms.push(arm);
  }

  // digitigrade legs
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = pivot(s * 0.24, 0.86, -0.3);
    const thigh = box(0.2, 0.5, 0.24, skin);
    thigh.position.y = -0.25;
    leg.add(thigh);
    const shin = pivot(0, -0.5, 0);
    const sm = box(0.15, 0.44, 0.15, skinDark);
    sm.position.y = -0.22;
    shin.add(sm);
    const foot = box(0.2, 0.1, 0.4, skinDark);
    foot.position.set(0, -0.42, 0.1);
    shin.add(foot);
    leg.add(shin);
    leg.userData.shin = shin;
    rig.add(leg);
    legs.push(leg);
  }

  // tail
  const tail = box(0.12, 0.12, 1.1, skinDark);
  tail.position.set(0, 1.0, -0.85);
  tail.rotation.x = 0.28;
  rig.add(tail);

  return {
    root, rig, head, brain, tongue, jawBase, arms, legs,
    height: 1.5,
    dispose() { root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); },
  };
}

/* ------------------------------------------------------------------ */
/* BOSS — the Tyrant / G-strain silhouette: huge, asymmetrical.        */
/* ------------------------------------------------------------------ */
/**
 * SHERIFF HOLLIS BRANDT — Hollow Creek's final threat.
 *
 * He went to the Kessler plant at nine and came back with HC-7 in his blood.
 * Still in the county tan and the campaign hat, but the left arm has become
 * a fungal limb with three hooked claws, and a sac of glowing spores has
 * burst through the left shoulder. The sac is the core the boss AI pulses.
 */
function makeSheriffBoss() {
  const h = makeHumanoid({
    skin: 0x9c8c72, torso: 0x8e7b4e, legs: 0x3a3424, hair: 0x2a2018,
    scale: 1.58, bulk: 1.38, coat: false, torn: true,
  });
  const S = 1.58;
  const headY = h.head.position.y;

  // campaign hat: wide flat brim, pinched crown, dark band
  const brim = box(0.66 * S * 0.62, 0.035 * S, 0.66 * S * 0.62, 0x5a4a2c);
  brim.position.set(0, headY + 0.14 * S, 0);
  h.rig.add(brim);
  const crown = box(0.24 * S, 0.16 * S, 0.24 * S, 0x6a5834);
  crown.position.set(0, headY + 0.23 * S, 0);
  crown.rotation.y = Math.PI / 4;
  h.rig.add(crown);
  const band = box(0.25 * S, 0.035 * S, 0.25 * S, 0x2a2014);
  band.position.set(0, headY + 0.17 * S, 0);
  band.rotation.y = Math.PI / 4;
  h.rig.add(band);

  // eyes gone milky yellow
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xe8d060 });
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05 * S, 0.035 * S, 0.02), eyeMat);
    eye.position.set(sx * 0.055 * S, headY + 0.02 * S, 0.145 * S);
    h.rig.add(eye);
  }

  // the star, cracked
  const star = box(0.08 * S, 0.08 * S, 0.02, 0xc8a030);
  star.position.set(0.12 * S, h.hipY + 0.42 * S, 0.135 * S * 1.38);
  h.rig.add(star);
  const crack = box(0.012, 0.09 * S, 0.025, 0x2a1a0a);
  crack.position.copy(star.position); crack.position.z += 0.005;
  crack.rotation.z = 0.5;
  h.rig.add(crack);
  // duty belt
  const belt = box(0.62 * S * 0.9, 0.07 * S, 0.3 * S * 1.38, 0x1a1410);
  belt.position.y = h.hipY + 0.04 * S;
  h.rig.add(belt);

  // the left arm: swollen upper arm, a thick fungal forearm, three claws
  const growth = 0xc8c8a0, growthDark = 0x8a8a5a;
  const upper = box(0.34, 0.5, 0.36, growthDark);
  upper.position.set(0, -0.25, 0);
  upper.scale.set(1.4, 1.1, 1.3);
  h.armL.add(upper);
  const fore = h.armL.userData.fore;
  const club = box(0.38, 0.62, 0.4, growth);
  club.position.set(0, -0.34, 0);
  fore.add(club);
  for (let i = 0; i < 5; i++) {
    const nod = box(0.12, 0.12, 0.12, i % 2 ? growth : 0xe0dcb0);
    nod.position.set((i % 3 - 1) * 0.16, -0.1 - i * 0.11, (i % 2 ? 0.2 : -0.18));
    fore.add(nod);
  }
  for (const cx of [-0.12, 0, 0.12]) {
    const claw = box(0.05, 0.34, 0.05, 0x4a4434);
    claw.position.set(cx, -0.78, 0.06);
    claw.rotation.x = 0.35;
    fore.add(claw);
  }

  // the spore sac on the left shoulder: the weak point, glowing
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xe8b030 });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.2 * S * 0.8, 8, 6), coreMat);
  core.position.set(-0.26 * S, h.hipY + 0.62 * S, -0.04);
  h.rig.add(core);
  for (let i = 0; i < 4; i++) {
    const n = box(0.1, 0.1, 0.1, growth);
    n.position.set(-0.2 * S + (i - 1.5) * 0.08, h.hipY + 0.5 * S + (i % 2) * 0.1, 0.1 - i * 0.05);
    h.rig.add(n);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    color: 0xffc040, transparent: true, opacity: 0.6,
    blending: THREE.AdditiveBlending, depthWrite: false, map: glowTexture(),
  }));
  glow.scale.setScalar(1.1);
  glow.position.copy(core.position);
  h.rig.add(glow);

  h.core = core;
  h.coreMat = coreMat;
  h.glow = glow;
  h.isBoss = true;
  h.height = 2.75;
  h.kind = 'sheriff';
  h.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  return h;
}

export function makeBoss(kind = 'tyrant') {
  if (kind === 'sheriff') return makeSheriffBoss();
  const isTyrant = kind === 'tyrant';
  const h = makeHumanoid({
    skin: isTyrant ? 0x9a9a8a : 0x7a8a6a,
    torso: isTyrant ? 0x2a2a30 : 0x3a4a32,
    legs: isTyrant ? 0x1e1e24 : 0x2a3826,
    hair: 0x141416,
    scale: isTyrant ? 1.75 : 1.62,
    bulk: isTyrant ? 1.7 : 1.5,
    coat: isTyrant,
    torn: true,
  });

  // asymmetric mass — one arm swollen
  const bigArm = box(0.36, 0.66, 0.36, isTyrant ? 0x8a8a7a : 0x6a7a5a);
  bigArm.position.set(0, -0.33, 0);
  bigArm.scale.set(1.5, 1.1, 1.4);
  h.armR.userData.fore.add(bigArm);

  // exposed heart / core
  const coreMat = new THREE.MeshBasicMaterial({ color: isTyrant ? 0xff5522 : 0x88ff44 });
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.1), coreMat);
  core.position.set(0, h.hipY + 0.3, h.chest.geometry.parameters.depth / 2 + 0.02);
  h.rig.add(core);

  // pulsing glow
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    color: isTyrant ? 0xff5533 : 0x99ff55, transparent: true, opacity: 0.6,
    blending: THREE.AdditiveBlending, depthWrite: false, map: glowTexture(),
  }));
  glow.scale.setScalar(isTyrant ? 1.4 : 1.2);
  glow.position.copy(core.position);
  h.rig.add(glow);

  // face: no features but a maw
  const maw = box(0.22, 0.1, 0.26, 0x3a1010);
  maw.position.set(0, h.head.position.y - 0.06, 0.14);
  h.rig.add(maw);

  // spikes / growths
  for (let i = 0; i < 4; i++) {
    const spike = box(0.08, 0.3, 0.08, isTyrant ? 0xd8d0c0 : 0x9ab082);
    spike.position.set((i - 1.5) * 0.16, h.hipY + 0.72, -0.18);
    spike.rotation.x = -0.5;
    h.rig.add(spike);
  }

  h.core = core;
  h.coreMat = coreMat;
  h.glow = glow;
  h.isBoss = true;
  h.height = isTyrant ? 2.9 : 2.6;
  h.kind = kind;
  h.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  return h;
}

/* ------------------------------------------------------------------ */
/* ITEM PICKUP — floating glowing shard, PS1 wayfinding                */
/* ------------------------------------------------------------------ */
export function makePickupMesh(color = 0xffd070) {
  const g = new THREE.Group();
  const geo = new THREE.OctahedronGeometry(0.10, 0);
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = 0.32;
  g.add(m);

  /* A glint, not a beacon.
     This used to be a 0.72-unit additive halo plus a ground ring — a glowing
     arrow pointing at the loot from across the room. That is hand-holding, and
     it is the opposite of what a survival horror game wants. What is left is
     just enough specular catch that you notice it once you are already close
     and looking the right way; from across the room it is a dull shape on the
     floor. */
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    color, transparent: true, opacity: 0.22, depthWrite: false,
    blending: THREE.AdditiveBlending, map: glowTexture(),
  }));
  halo.scale.setScalar(0.34);
  halo.position.y = 0.32;
  g.add(halo);

  // faint contact shadow so it does not look pasted on
  const ringGeo = new THREE.RingGeometry(0.16, 0.21, 12);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
  }));
  ring.position.y = 0.02;
  g.add(ring);

  g.userData.spin = m;
  g.userData.halo = halo;
  g.userData.ring = ring;
  return g;
}

export function disposeObject(obj) {
  obj.traverse?.((o) => {
    if (o.isMesh || o.isPoints || o.isSprite) {
      o.geometry?.dispose?.();
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
      else o.material?.dispose?.();
    }
  });
}

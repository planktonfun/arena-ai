// ============================================================
// vehicles.js — low-poly vehicles for the Hollow Creek prologue.
//
// Every builder returns { group, length, width, update(t), dispose() }.
// Local +Z is the front of the vehicle; the group origin sits on the
// ground at the vehicle's centre so `rotation.y` spins it in place.
// ============================================================
import * as THREE from 'three';

function kit(renderer) {
  const geos = [], mats = [];
  const surf = (color, emissive = 0x000000) => {
    const m = renderer.surface({ color, emissive });
    mats.push(m);
    return m;
  };
  const glow = (color, opacity = 1) => {
    const m = renderer.glow({ color, opacity });
    mats.push(m);
    return m;
  };
  const box = (w, h, d, mat) => {
    const g = new THREE.BoxGeometry(w, h, d);
    geos.push(g);
    return new THREE.Mesh(g, mat);
  };
  const wheel = (r, w, mat) => {
    const g = new THREE.CylinderGeometry(r, r, w, 8);
    g.rotateZ(Math.PI / 2);
    geos.push(g);
    return new THREE.Mesh(g, mat);
  };
  const dispose = () => { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); };
  return { surf, glow, box, wheel, dispose };
}

function addWheels(k, group, positions, r = 0.34) {
  const tire = k.surf(0x141416);
  for (const [x, z] of positions) {
    const w = k.wheel(r, 0.26, tire);
    w.position.set(x, r, z);
    group.add(w);
  }
}

function headlights(k, group, halfW, y, z) {
  const lamp = k.glow(0xfff2c8);
  for (const sx of [-1, 1]) {
    const l = k.box(0.32, 0.14, 0.04, lamp);
    l.position.set(sx * (halfW - 0.25), y, z);
    group.add(l);
  }
  // a pale beam on the road so a moving vehicle reads at night
  const beamGeo = new THREE.PlaneGeometry(2.2, 6);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff0c0, transparent: true, opacity: 0.09, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 0.05, z + 3.1);
  group.add(beam);
  return () => { beamGeo.dispose(); beamMat.dispose(); };
}

/** County patrol car: black-and-white, roof light bar that can strobe. */
export function makeCruiser(renderer, { lightsOn = false } = {}) {
  const k = kit(renderer);
  const g = new THREE.Group();
  const black = k.surf(0x17181c);
  const white = k.surf(0xd9d6cc);
  const glass = k.surf(0x1c262e);

  const body = k.box(1.9, 0.66, 4.5, black);
  body.position.y = 0.62;
  g.add(body);
  // white front doors — the classic two-tone read from a fixed camera
  const doorMat = k.surf(0xd9d6cc);
  doorMat.polygonOffset = true; doorMat.polygonOffsetFactor = -2; doorMat.polygonOffsetUnits = -4;
  for (const sx of [-1, 1]) {
    const door = k.box(0.05, 0.5, 1.9, doorMat);
    door.position.set(sx * 0.97, 0.66, 0.1);
    g.add(door);
  }
  const hood = k.box(1.86, 0.08, 1.2, white);
  hood.position.set(0, 0.98, 1.6);
  g.add(hood);
  const cabin = k.box(1.62, 0.56, 2.1, glass);
  cabin.position.set(0, 1.23, -0.2);
  g.add(cabin);
  const roof = k.box(1.64, 0.05, 1.9, white);
  roof.position.set(0, 1.53, -0.2);
  g.add(roof);
  // push bar
  const bar = k.box(1.4, 0.36, 0.1, k.surf(0x0c0c0e));
  bar.position.set(0, 0.62, 2.32);
  g.add(bar);

  // light bar: red driver side, blue passenger side
  const redOn = k.glow(0xff2a20), redOff = k.surf(0x4a1210);
  const blueOn = k.glow(0x2a5cff), blueOff = k.surf(0x10183a);
  const red = k.box(0.55, 0.14, 0.28, redOff);
  red.position.set(-0.32, 1.63, -0.1);
  const blue = k.box(0.55, 0.14, 0.28, blueOff);
  blue.position.set(0.32, 1.63, -0.1);
  g.add(red, blue);
  const redLight = new THREE.PointLight(0xff3020, 0, 9, 2);
  redLight.position.set(-0.6, 2.0, -0.1);
  const blueLight = new THREE.PointLight(0x3060ff, 0, 9, 2);
  blueLight.position.set(0.6, 2.0, -0.1);
  g.add(redLight, blueLight);

  addWheels(k, g, [[-0.9, 1.45], [0.9, 1.45], [-0.9, -1.45], [0.9, -1.45]]);
  const disposeBeam = headlights(k, g, 0.95, 0.68, 2.27);

  const tail = k.glow(0x8a1010);
  for (const sx of [-1, 1]) {
    const t = k.box(0.34, 0.12, 0.04, tail);
    t.position.set(sx * 0.7, 0.72, -2.27);
    g.add(t);
  }

  const state = { lightsOn };
  return {
    group: g, length: 4.6, width: 1.95, state,
    update(t) {
      if (!state.lightsOn) {
        red.material = redOff; blue.material = blueOff;
        redLight.intensity = 0; blueLight.intensity = 0;
        return;
      }
      const phase = Math.floor(t * 5) % 2 === 0;
      red.material = phase ? redOn : redOff;
      blue.material = phase ? blueOff : blueOn;
      redLight.intensity = phase ? 3.2 : 0;
      blueLight.intensity = phase ? 0 : 3.2;
    },
    dispose() { k.dispose(); disposeBeam(); redLight.dispose(); blueLight.dispose(); },
  };
}

/** Cab-over semi with a box trailer. ~11.8 m long. */
export function makeSemi(renderer) {
  const k = kit(renderer);
  const g = new THREE.Group();
  const cabMat = k.surf(0x35506a);
  const chrome = k.surf(0x9aa0a4);
  const glass = k.surf(0x1a242a);
  const trailerMat = k.surf(0xbcb6a6);

  // cab (front at +z)
  const cab = k.box(2.4, 2.4, 2.4, cabMat);
  cab.position.set(0, 1.75, 4.6);
  g.add(cab);
  const wind = k.box(2.2, 0.8, 0.04, glass);
  wind.position.set(0, 2.35, 5.81);
  g.add(wind);
  const grille = k.box(1.4, 0.8, 0.05, chrome);
  grille.position.set(0, 1.0, 5.82);
  g.add(grille);
  for (const sx of [-1, 1]) {
    const stack = k.box(0.14, 2.0, 0.14, chrome);
    stack.position.set(sx * 1.28, 2.6, 3.45);
    g.add(stack);
  }
  // chassis rail
  const rail = k.box(1.2, 0.3, 11.2, k.surf(0x1c1c1e));
  rail.position.set(0, 0.6, 0);
  g.add(rail);
  // trailer
  const trailer = k.box(2.5, 2.9, 8.6, trailerMat);
  trailer.position.set(0, 2.25, -1.6);
  g.add(trailer);
  const stripe = k.box(2.52, 0.18, 8.62, k.surf(0x7a2a22));
  stripe.position.set(0, 1.0, -1.6);
  g.add(stripe);

  addWheels(k, g, [
    [-1.05, 4.6], [1.05, 4.6],
    [-1.05, 1.4], [1.05, 1.4],
    [-1.05, -4.0], [1.05, -4.0], [-1.05, -5.0], [1.05, -5.0],
  ], 0.5);
  const disposeBeam = headlights(k, g, 1.2, 0.9, 5.84);
  // amber cab markers
  const amber = k.glow(0xffa030);
  for (const sx of [-0.6, 0, 0.6]) {
    const m = k.box(0.14, 0.08, 0.06, amber);
    m.position.set(sx, 3.0, 5.81);
    g.add(m);
  }
  return { group: g, length: 11.8, width: 2.5, update() {}, dispose() { k.dispose(); disposeBeam(); } };
}

/** Fuel tanker: cab and a long silver tank. The thing you do not want to meet on a bridge. */
export function makeTanker(renderer) {
  const k = kit(renderer);
  const g = new THREE.Group();
  const cabMat = k.surf(0x7a2620);
  const glass = k.surf(0x1a242a);
  const steel = k.surf(0xb6bcc0);

  const cab = k.box(2.3, 2.2, 2.6, cabMat);
  cab.position.set(0, 1.6, 4.4);
  g.add(cab);
  const hood = k.box(2.2, 1.0, 1.2, cabMat);
  hood.position.set(0, 1.0, 6.2);
  g.add(hood);
  const wind = k.box(2.1, 0.7, 0.04, glass);
  wind.position.set(0, 2.2, 5.71);
  g.add(wind);
  const rail = k.box(1.2, 0.3, 11.6, k.surf(0x1c1c1e));
  rail.position.set(0, 0.6, 0.6);
  g.add(rail);

  const tankGeo = new THREE.CylinderGeometry(1.15, 1.15, 8.4, 10);
  tankGeo.rotateX(Math.PI / 2);
  const tank = new THREE.Mesh(tankGeo, steel);
  tank.position.set(0, 2.0, -1.4);
  g.add(tank);
  for (const z of [-5.2, 2.4]) {
    const capGeo = new THREE.CircleGeometry(1.15, 10);
    const cap = new THREE.Mesh(capGeo, steel);
    cap.position.set(0, 2.0, z + (z > 0 ? 0.42 : -0.42));
    if (z < 0) cap.rotation.y = Math.PI;
    g.add(cap);
    tank.userData.caps = (tank.userData.caps || []).concat(capGeo);
  }
  // hazard band
  const band = k.box(2.36, 0.4, 0.5, k.surf(0xc8902a));
  band.position.set(0, 2.0, -1.4);
  g.add(band);

  addWheels(k, g, [
    [-1.05, 5.6], [1.05, 5.6],
    [-1.05, 2.0], [1.05, 2.0],
    [-1.05, -4.2], [1.05, -4.2], [-1.05, -5.2], [1.05, -5.2],
  ], 0.5);
  const disposeBeam = headlights(k, g, 1.15, 1.0, 6.82);
  return {
    group: g, length: 12.4, width: 2.4, tank,
    update() {},
    dispose() {
      k.dispose(); disposeBeam(); tankGeo.dispose();
      (tank.userData.caps || []).forEach((c) => c.dispose());
    },
  };
}

export const VEHICLE_BUILDERS = { cruiser: makeCruiser, semi: makeSemi, tanker: makeTanker };

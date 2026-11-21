import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerController } from '../src/entities/playerController.js';
import { WEAPONS } from '../src/systems/items.js';

assert.equal(WEAPONS.handgun.clip, 8);
let reserve = 16, animations = 0;
const p = Object.create(PlayerController.prototype);
Object.assign(p, {
  weaponId: 'handgun', clip: 8, fireCooldown: 0, reloadState: 0, reloadAnimT: 0,
  ammoType: 'handgun', yaw: 0, x: 0, z: 0, state: 'aim', hp: 100, maxHp: 100,
  stamina: 100, maxStamina: 100, breath: 0, stateTime: 0, recoil: 0,
  rig: { gun: { visible: false }, muzzle: new THREE.Object3D() },
  game: {
    inventory: { count: kind => kind === 'handgun_ammo' ? reserve : 0, remove: (kind, n) => { reserve -= n; } },
    audio: { gunshot() {}, reload() {}, dryFire() {}, hitFlesh() {} },
    camera: { addShake() {} }, fx: { sparks() {} }, noise() {}, emitNoise() {}, refreshHUD() {}, toast() {},
  },
  _raycastShot: () => ({ none: true }),
  animateReload() { animations++; },
});
p.tryFire();
assert.equal(p.fireCooldown, WEAPONS.handgun.rate * 2);
p.tryFire();
assert.equal(p.clip, 7, 'holding fire during cooldown must not fire another shot');
for (let i = 0; i < 6; i++) { p.fireCooldown = 0; p.tryFire(); assert.equal(p.reloadState, 0); }
p.fireCooldown = 0; p.tryFire();
assert.equal(p.clip, 0); assert.equal(p.reloadState, 1);
// A held aim/fire cannot overwrite the reload animation or fire another shot.
p.update(0.1, { isDown: () => true, take: () => true, wasPressed: () => true }, {});
assert.equal(animations, 1); assert.equal(p.reloadState, 1); assert.equal(p.clip, 0);
p._finishReload();
assert.equal(p.clip, 8); assert.equal(reserve, 8);
// Holding an empty trigger produces one click; releasing and pressing again
// produces another, without changing loaded continuous-fire behaviour.
let clicks = 0, toasts = 0;
reserve = 0; p.clip = 0; p.fireCooldown = 0; p.aiming = true; p.state = 'aim';
p.game.audio.dryFire = () => { clicks++; };
p.game.toast = () => { toasts++; };
p.game.uiBlocking = () => false;
p.rig.spot = { intensity: 0 };
p.updateAimTarget = () => {};
p.animate = () => {};
p.applyTransform = () => {};
const input = { pressed: true, held: true,
  isDown: action => action === 'aim' || (action === 'fire' && input.held),
  wasPressed: action => action === 'fire' && input.pressed,
  take: () => false, tankAxis: () => ({ f: 0, t: 0 }) };
p.update(0.016, input, {});
input.pressed = false;
for (let i = 0; i < 30; i++) p.update(0.016, input, {});
assert.equal(clicks, 1); assert.equal(toasts, 1);
input.held = false; p.update(0.016, input, {});
input.held = true; input.pressed = true; p.update(0.016, input, {});
assert.equal(clicks, 2); assert.equal(toasts, 2);
console.log('Reload regression tests passed');

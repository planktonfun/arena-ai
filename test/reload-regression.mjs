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
console.log('Reload regression tests passed');

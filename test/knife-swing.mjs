import assert from 'node:assert/strict';
import { PlayerController } from '../src/entities/playerController.js';
import { WEAPONS } from '../src/systems/items.js';
let hits = 0, swishes = 0;
const game = {
  scenario: { character: 'leon', char: { hp: 100 } },
  enemies: [{ alive: true, x: 0, z: 1, damage() { hits++; } }],
  audio: { gunshot() { swishes++; }, hitFlesh() {} },
  camera: { addShake() {} }, fx: { sparks() {} }, refreshHUD() {},
};
const p = new PlayerController(game);
p.aiming = true;
p.tryFire();
assert.equal(swishes, 1); assert.equal(hits, 0);
assert.ok(p.rig.knife.visible); assert.equal(p.rig.gun.visible, false);
p.animate(0.01);
const before = p.rig.armR.rotation.y;
p.updateKnifeSwing(WEAPONS.knife.rate * 0.2);
p.animate(0.01);
assert.notEqual(p.rig.armR.rotation.y, before);
assert.equal(hits, 0);
p.updateKnifeSwing(WEAPONS.knife.rate * 0.25);
assert.equal(hits, 1);
p.updateKnifeSwing(WEAPONS.knife.rate * 0.2);
assert.equal(hits, 1);
p.updateKnifeSwing(WEAPONS.knife.rate * 0.5);
assert.equal(p.knifeSwing, null);
p.fireCooldown = 0; p.tryFire();
p.equipWeapon('handgun');
assert.equal(p.knifeSwing, null); assert.equal(p.rig.knife.visible, false);
p.updateKnifeSwing(1); assert.equal(hits, 1);
console.log('Knife swing tests passed');

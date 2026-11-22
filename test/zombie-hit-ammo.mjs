import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Game } from '../src/game.js';
import { Enemy } from '../src/entities/enemyAI.js';
import { WEAPONS } from '../src/systems/items.js';

// A fresh run gives both survivors exactly 30 rounds, irrespective of difficulty.
for (const character of ['leon', 'claire']) for (const difficulty of ['assisted', 'standard', 'hardcore']) {
  const game = Object.create(Game.prototype);
  Object.assign(game, { disposeRoom() {}, blood: { resetRooms() {} }, inventoryUI: {},
    scene: new THREE.Scene(), ui: { showTitle() {}, showHUD() {}, refresh() {} } });
  game.startRun({ character, difficulty, carryover: false });
  assert.equal(game.player.clip, 8);
  assert.equal(game.inventory.count('handgun_ammo'), 22);
  assert.equal(game.player.clip + game.inventory.count('handgun_ammo'), 30);
  assert.equal(WEAPONS.handgun.clip, 8);
  game.player.dispose();
}

let sprays = [], smoke = 0;
const game = { scenario: { scen: {} }, player: { x: 0, z: 0 },
  blood: { spray: (...args) => sprays.push(args) },
  fx: { smoke: { spawn() { smoke++; } } },
  walk: { move: (x,z) => ({ x,z }) }, audio: {} };
const zombie = new Enemy(game, 'zombie', 0, 2, 0, { variant: 6, feast: false });
zombie.damage(10, { type: 'bullet', point: { x: 0.1, y: 1.15, z: 1.8 } });
assert.equal(sprays.length, 1);
assert.deepEqual(sprays[0].slice(0, 3), [0.1, 1.15, 1.8]);
assert.ok(sprays[0][3].count >= 16 && sprays[0][3].dirZ > 0);
assert.equal(sprays[0][3].impact, true);
assert.equal(zombie.hitFlash, 0);
assert.equal(smoke, 0);
zombie.damage(0.1, { type: 'fire', silent: true });
assert.equal(sprays.length, 1, 'damage-over-time does not spam sprays');
zombie.damage(5, { type: 'melee' });
assert.equal(sprays.length, 2, 'knife hits spray too');
console.log('Zombie hit and starting ammo tests passed');

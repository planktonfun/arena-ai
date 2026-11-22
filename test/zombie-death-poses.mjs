import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/entities/enemyAI.js';
import { ZoneInstance } from '../src/world/zoneBuilder.js';

const game = {
  scenario: { scen: {} }, player: { x: 0, z: 2 }, enemies: [], noiseLevelAt() { return 0; },
  audio: { creatureFall() {}, zombieDeath() {}, riseMoan() {}, zombieGroan() {} },
  fx: { smoke: { spawn() {} } }, blood: null,
  onEnemyKilled() {}, emitNoise() {}, ui: { subtitle() {} },
  walk: { move: (x, z) => ({ x, z }), segmentBlocked: () => false, isWalkable: () => true },
};
const zombie = new Enemy(game, 'zombie', 0, 0, 0, { feast: true });
zombie.enterDowned(5, { alive: true });
// Test through the real update, not updateDowned in isolation. The normal
// standing gait and feeding must never override a prone or rising pose.
for (let i = 0; i < 12; i++) zombie.update(0.1, game.player, game.walk);
assert.equal(zombie.state, 'corpse');
assert.ok(Math.abs(zombie.model.rig.rotation.x + Math.PI / 2) < 1e-6);
assert.ok(Math.abs(zombie.model.rig.position.y - 0.2) < 1e-6);
assert.equal(zombie.feedingOn, null);
// A knocked-down living zombie killed on the floor must actually finish dying.
zombie.damage(1000, { type: 'bullet', source: 'player' });
assert.equal(zombie.alive, false);
assert.equal(zombie.downed, false);
for (let i = 0; i < 12; i++) zombie.update(0.1, game.player, game.walk);
assert.equal(zombie.state, 'dead');
assert.ok(Math.abs(zombie.model.rig.rotation.x + Math.PI / 2) < 1e-6);

// A corpse that is scripted to rise stays prone, then rises without walking
// animation interfering until the transition has finished.
const riser = new Enemy(game, 'zombie', 0, 0, 0, { feast: true });
riser.alive = false; riser.enterDowned(1, { alive: false, restoring: true });
for (let i = 0; i < 8; i++) riser.update(0.1, game.player, game.walk);
assert.ok(riser.model.rig.rotation.x < -1.5);
for (let i = 0; i < 4; i++) riser.update(0.1, game.player, game.walk);
assert.equal(riser.state, 'reviving');
riser.update(0.5, game.player, game.walk);
assert.ok(riser.model.rig.rotation.x < -0.5);
for (let i = 0; i < 12; i++) riser.update(0.1, game.player, game.walk);
assert.equal(riser.alive, true); assert.equal(riser.downed, false);

// Lethal burning during the update should not start a feeding or standing pose.
const burned = new Enemy(game, 'zombie', 0, 0, 0, { feast: true });
burned.hp = 0.01; burned.burn = 1;
burned.update(0.2, game.player, game.walk);
assert.equal(burned.state, 'dead'); assert.equal(burned.feedingOn, null);
for (let i = 0; i < 8; i++) burned.update(0.1, game.player, game.walk);
assert.ok(Math.abs(burned.model.rig.rotation.x + Math.PI / 2) < 1e-6);

// Build only the guide prop, so this checks its actual geometry and position.
const zone = Object.create(ZoneInstance.prototype);
Object.assign(zone, { group: new THREE.Group(), _disposables: [], guideNpcs: [],
  walk: { addBlockerCircle() { return {}; } }, flames: [], lamps: [] });
zone.pGuideNpc({ id: 'officer_morgan', x: 1.3, z: 2.2, yaw: 0 });
const npc = zone.guideNpcs[0];
assert.equal(npc.figure.rig.rotation.x, -Math.PI / 2);
assert.equal(npc.figure.rig.position.y, 0.2);
assert.ok(zone.group.children.some(o => o.material?.color?.getHex() === 0x94100d), 'blood pool exists');
zone.update(0.1, null, 3);
assert.ok(npc.figure.rig.rotation.x < -1.5, 'breathing does not stand the officer up');
console.log('Zombie death and injured officer pose tests passed');

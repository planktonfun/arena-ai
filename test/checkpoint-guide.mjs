import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Game } from '../src/game.js';
import { UI } from '../src/ui/ui.js';
import { ROOMS, resolveSpawn } from '../src/world/cameraZones.js';

const room = ROOMS.checkpoint;
assert.equal(room.enemies.length, 0);
const officer = room.props.find(p => p.type === 'guide_npc');
assert.ok(officer);
assert.ok(Math.hypot(room.spawn.x - officer.x, room.spawn.z - officer.z) < 2.2);
const exit = room.props.find(p => p.type === 'door' && p.to.room === 'main_hall');
const back = ROOMS.main_hall.props.find(p => p.type === 'door' && p.to.room === room.id);
assert.ok(exit && back);
assert.equal(resolveSpawn(ROOMS.main_hall, exit.to.spawn).z, 13.4);
assert.equal(resolveSpawn(room, back.to.spawn).z, -3.8);
// Both the player and officer appear in the first fixed camera shot.
const c = room.cameras[0], camera = new THREE.PerspectiveCamera(c.fov, 4 / 3, 0.1, 100);
camera.position.fromArray(c.pos); camera.lookAt(...c.look); camera.updateMatrixWorld();
for (const point of [room.spawn, officer]) {
  const v = new THREE.Vector3(point.x, 1, point.z).project(camera);
  assert.ok(Math.abs(v.x) < 0.9 && Math.abs(v.y) < 0.9, 'briefing subject in frame');
}
const g = Object.create(Game.prototype);
const messages = [], flags = {};
const npc = { ...officer, figure: { root: { visible: true }, rig: { rotation: {}, position: {} }, armL: { rotation: {} } }, marker: { visible: true }, blocker: {} };
g.walkZone = { guideNpcs: [npc], walk: { removeBlocker() {} } };
g.medallionsPlaced = new Set();
g.scenario = { flags, scen: {}, setFlag: name => { flags[name] = true; } };
g.ui = { dialogue: (...args) => { messages.push(args); return Promise.resolve('ok'); }, subtitle() {}, refresh() {} };
g.setObjective = text => { g.objective = text; };
g.scene = new THREE.Scene(); g.enemies = []; g.roster = new Map();
g.objective = 'Speak to Officer Morgan, then enter the Main Hall.';
await g.talkToGuide();
assert.equal(flags.guide_briefed, true);
assert.equal(flags.morgan_turned, true);
assert.match(messages[0][1], /bitten/);
assert.match(messages[0][1], /medallions/);
assert.match(g.objective, /Main Hall/);
assert.equal(g.enemies.length, 1);
const zombie = g.enemies[0];
assert.equal(zombie.alive, false);
assert.equal(zombie.downed, true);
assert.equal(zombie.model.root.visible, false);
g.updateMorganCollapse(1.5);
assert.equal(npc.figure.root.visible, false);
assert.equal(zombie.model.root.visible, true);
assert.equal(zombie.morganCollapsing, false);
g.audio = { creatureFall() {}, riseMoan() {}, zombieGroan() {} };
g.player = { x: 0 };
zombie.updateDowned(4.1);
assert.equal(zombie.state, 'reviving');
zombie.stateTime = zombie.riseDuration;
zombie.updateRising(0, g.walkZone.walk);
assert.equal(zombie.alive, true, 'Morgan rises as a living zombie');
await g.talkToGuide();
assert.equal(g.enemies.length, 1, 'briefing cannot duplicate Morgan');
assert.equal(g._doorPassable(back), false, 'other zombies cannot enter the checkpoint');

// A fresh game begins in the checkpoint, not inside the dangerous hall.
const ui = Object.create(UI.prototype);
ui.closeModal = () => {}; ui.toast = () => {}; ui.showTitle = () => {};
let loaded;
const game = { audio: { prepare: async () => {} }, startRun() {},
  async loadRoom(roomId) { loaded = roomId; },
  ui: { fadeIn() {}, subtitle() {} }, scenario: { char: { name: 'Leon' } },
  setObjective() {}, refreshHUD() {} };
await ui.beginRun(game, 'leon', 'a', 'standard');
assert.equal(loaded, 'checkpoint');
console.log('Checkpoint and guide tests passed');

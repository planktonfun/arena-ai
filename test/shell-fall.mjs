import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ShellSystem } from '../src/world/effects.js';
import { PlayerController } from '../src/entities/playerController.js';
import { Enemy } from '../src/entities/enemyAI.js';
import { AudioEngine } from '../src/core/audio.js';

let landings = 0, falls = 0;
const scene = new THREE.Scene();
const game = { scene, player: { x: 0 }, audio: { shellLand() { landings++; }, creatureFall() { falls++; } } };
const shells = new ShellSystem(game);
shells.eject(new THREE.Vector3(0, 1, 0), 0);
for (let i = 0; i < 100; i++) shells.update(0.02);
assert.equal(landings, 1); assert.equal(shells.items.length, 1);
for (let i = 0; i < 50; i++) shells.eject(new THREE.Vector3(0, 1, 0), 0);
assert.equal(shells.items.length, 40);
shells.clear(); assert.equal(scene.children.length, 0);

const rig = () => ({ rig: new THREE.Group(), armL: new THREE.Group(), armR: new THREE.Group(),
  legL: new THREE.Group(), legR: new THREE.Group(), head: new THREE.Group() });
const p = Object.create(PlayerController.prototype);
Object.assign(p, { state: 'dead', deadTimer: 0, turning: false, rig: rig(), game, updateDeathPause() {} });
p.animate(0.69); assert.equal(falls, 0);
p.animate(0.02); p.animate(0.01); assert.equal(falls, 1);
p.deadTimer = 1.5; p._deadClamped = true; game.enemies = [];
p.animate(0); const restingArm = p.rig.armL.rotation.x;
game.enemies = [{ alive: true, feedingPlayer: true }];
p.animate(0); assert.ok(p.rig.armL.rotation.x < restingArm, 'feeding makes the prone body twitch');

const e = Object.create(Enemy.prototype);
const model = rig(); model.legL.userData.shin = new THREE.Group(); model.legR.userData.shin = new THREE.Group();
Object.assign(e, { game, model, x: 1, z: 0, deadTime: 0, riseTimer: 5, _fallSoundPlayed: false });
e.updateDowned(0.46); e.updateDowned(0.1); assert.equal(falls, 2);
e.enterDowned(5, { alive: true, restoring: true }); e.updateDowned(1); assert.equal(falls, 2);

const a = new AudioEngine(); a.ready = true;
let names = [];
a._playSample = name => { names.push(name); return true; };
a.creatureFall(); a.shellLand(); a.reload(0); a.reload(1); a.dryFire();
assert.deepEqual(names, ['bodyFall', 'shellLand', 'reloadBegin', 'reloadEnd', 'dryFire']);
console.log('Shell and fall tests passed');

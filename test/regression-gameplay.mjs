import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerController } from '../src/entities/playerController.js';
import { BloodSystem } from '../src/world/effects.js';

// Aim snaps to the nearest visible zombie, even behind the player.
const aim = Object.create(PlayerController.prototype);
aim.x = 0; aim.z = 0; aim.yaw = 0; aim.weaponId = 'handgun';
aim.mesh = new THREE.Group();
aim.game = { walk: { segmentBlocked: (x, z, ex) => ex === 1 }, enemies: [
  { alive: true, type: 'zombie', x: 1, z: 0 },
  { alive: true, type: 'zombie', x: 0, z: -2 },
  { alive: true, type: 'zombie', x: 0, z: 4 },
] };
aim.acquireAimTarget();
assert.equal(aim.aimTarget, aim.game.enemies[1]);
assert.ok(Math.abs(Math.abs(aim.yaw) - Math.PI) < 1e-6);

// A feeder prevents turning regardless of time spent dead, then a quiet delay.
const corpse = Object.create(PlayerController.prototype);
Object.assign(corpse, { state: 'dead', turning: false, turnDelay: 3, deadTimer: 50, x: 0, z: 0 });
const feeder = { alive: true, type: 'zombie', feedingPlayer: true, x: 1, z: 0 };
corpse.game = { enemies: [feeder] };
corpse.beginTurning = () => { corpse.turning = true; };
corpse.updateDeathPause(20);
assert.equal(corpse.turning, false);
feeder.feedingPlayer = false; feeder.corpseDone = true;
corpse.updateDeathPause(2);
assert.equal(corpse.turning, false);
corpse.updateDeathPause(1);
assert.equal(corpse.turning, true);

// Decals and airborne droplets are isolated per room and restored unchanged.
const blood = Object.create(BloodSystem.prototype);
const scene = new THREE.Scene();
Object.assign(blood, { game: { scene }, roomCache: new Map(), pools: [], trail: [], drops: [], beads: [], trailPool: [] });
const pool = { mesh: new THREE.Mesh(), geo: new THREE.BufferGeometry(), mat: new THREE.MeshBasicMaterial() };
const trail = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
const drop = { mesh: new THREE.Mesh(), geo: new THREE.BufferGeometry(), mat: new THREE.MeshBasicMaterial() };
blood.pools.push(pool); blood.trail.push(trail); blood.drops.push(drop);
scene.add(pool.mesh, trail, drop.mesh);
blood.leaveRoom('hall'); blood.enterRoom('office');
assert.equal(scene.children.length, 0);
blood.leaveRoom('office'); blood.enterRoom('hall');
assert.deepEqual(blood.pools, [pool]); assert.deepEqual(blood.trail, [trail]); assert.deepEqual(blood.drops, [drop]);
assert.equal(scene.children.length, 3);
blood.resetRooms();
assert.equal(scene.children.length, 0);
console.log('Gameplay regression tests passed');

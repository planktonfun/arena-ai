import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BloodSystem } from '../src/world/effects.js';

const colors = [];
globalThis.document = { createElement: () => ({ getContext: () => ({
  clearRect() {}, beginPath() {}, ellipse() {}, fill() { colors.push(this.fillStyle); },
}) }) };
const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 3, 8); camera.lookAt(0, 1, 0); camera.updateMatrixWorld();
const scene = new THREE.Scene();
const blood = Object.create(BloodSystem.prototype);
Object.assign(blood, { game: { scene, camera: { camera }, renderer: { textureFromCanvas: () => new THREE.Texture() } },
  drops: [], pools: [], trail: [], beads: [], trailPool: [], roomCache: new Map(), maxDrops: 40 });
blood.spray(0, 1, 0, { count: 20, impact: true, power: 1.2 });
assert.equal(blood.drops.length, 20);
assert.ok(colors.includes('#f12c23'), 'fresh spray has bright red pigment');
for (const d of blood.drops) {
  assert.ok(d.size >= 0.14 && d.size <= 0.27);
  assert.equal(d.mat.fog, false);
  assert.ok(d.mesh.position.z > 0, 'particles start toward the camera, outside the body');
  assert.ok(d.mesh.quaternion.equals(camera.quaternion));
}
blood.spray(0, 1, 0, { count: 30, impact: true });
assert.equal(blood.drops.length, 40, 'particle budget stays bounded');
blood.leaveRoom('hall');
assert.equal(scene.children.length, 0);
blood.enterRoom('hall');
assert.equal(scene.children.length, 40, 'in-flight blood persists between rooms');
blood.resetRooms();
assert.equal(scene.children.length, 0);
console.log('Visible blood impact tests passed');

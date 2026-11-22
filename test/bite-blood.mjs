import assert from 'node:assert/strict';
import { PlayerController } from '../src/entities/playerController.js';
import { Enemy } from '../src/entities/enemyAI.js';

const sprays = [], pools = [], beads = [];
const game = {
  scenario: { character: 'leon', char: { hp: 100 }, scen: {} },
  blood: { spray: (...args) => sprays.push(args), addPuddle: (...a) => pools.push(a), bleed: (...a) => pools.push(a), beadsOn: n => beads.push(n) },
  audio: { ouch() {}, bite() {}, feeding() {}, squelch() {} },
  camera: { addShake() {} }, ui: { setGrabPrompt() {}, hurtFlash() {}, subtitle() {} },
  fx: { smoke: { spawn() {} } }, hurtFlash() {}, stats: { damageTaken: 0 }, voiceWho: 'leon',
};
const player = new PlayerController(game);
const enemy = new Enemy(game, 'zombie', 0, 0.8, Math.PI, { feast: false });
game.player = player;
assert.ok(player.beGrabbed(enemy));
const hp = player.hp;
const input = { take: () => false };
// Player bite damage produces the same visible blood impact as shots.
player.updateGrab(0.56, input);
assert.ok(player.hp < hp);
assert.equal(sprays.at(-1)[3].impact, true);
assert.ok(sprays.at(-1)[3].count >= 16);
assert.ok(pools.length > 0 && beads.length > 0);
const previous = sprays.length;
player.updateGrab(0.2, input);
assert.equal(sprays.length, previous, 'no extra burst between bites');
player.updateGrab(0.91, input);
assert.equal(sprays.length, previous + 1, 'another bite creates another burst');
// The visible zombie bite animation also splatters on contact, not each frame.
enemy.bitePhase = 0.9; enemy._bitThisCycle = false;
enemy.updateGrabbing(0.4, player);
assert.equal(sprays.at(-1)[3].impact, true);
const afterSnap = sprays.length;
enemy.updateGrabbing(0.05, player);
assert.equal(sprays.length, afterSnap);
console.log('Bite blood splatter tests passed');

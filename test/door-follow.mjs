import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { ROOMS, resolveSpawn } from '../src/world/cameraZones.js';

const g = Object.create(Game.prototype);
g.rooms = ROOMS; g.roster = new Map(); g.inventory = { has: () => false };
g.scenario = { flags: {} }; g.enemies = []; g.state = { roomId: 'main_hall' };
g.player = { x: 7.8, z: 0 }; g.walk = { isWalkable: () => true };
const door = ROOMS.main_hall.props.find(d => d.id === 'to_west');
const zombie = { type: 'zombie', alive: true, aware: true, state: 'chase', x: door.x, z: door.z,
  yaw: 0, hp: 31, maxHp: 62, deathKey: 'z1', opts: { variant: 1 } };
g.enemies = [zombie];
assert.equal(g.followPlayerThroughDoor('main_hall', 'west_corridor', 'from_hall', door), 1);
const entry = g.roster.get('z1');
assert.equal(entry.hp, 31); assert.equal(entry.lastRoom, 'west_corridor');
assert.deepEqual(entry.arrival, resolveSpawn(ROOMS.west_corridor, 'from_hall'));
assert.equal(g._shouldSpawnHere(entry, 'main_hall'), false);
assert.equal(g._shouldSpawnHere(entry, 'west_corridor'), true);
const arrival = g._arrivalPosition(entry.arrival, g.walk, g.player);
assert.ok(Math.hypot(arrival.x - g.player.x, arrival.z - g.player.z) >= 1.1);
assert.equal(g._doorPassable({ lock: { key: 'club_key' } }), false);
g.inventory.has = () => true;
assert.equal(g._doorPassable({ lock: { key: 'club_key' } }), true);

// A zombie entering the active room must materialize, not just change a roster entry.
g.inventory.has = () => false;
g.enemies = []; g.state.roomId = 'main_hall';
g.roster = new Map([['z2', { type: 'zombie', alive: true, lastRoom: 'dark_room', hp: 20,
  offscreenClock: 50, wanderAt: 1 }]]);
g.audio = { doorCreak() {}, creatureFall() {} }; g.toast = () => {};
let spawned = 0;
g._spawnRosterEnemy = (key, e) => { spawned++; g.enemies.push({ deathKey: key }); };
// Dark room leads only to west corridor; make that the active room.
g.state.roomId = 'west_corridor';
g.tickOffscreenRoster(1);
assert.equal(spawned, 1); assert.equal(g.roster.get('z2').lastRoom, 'west_corridor');
g.tickOffscreenRoster(1); assert.equal(spawned, 1);
console.log('Door following tests passed');

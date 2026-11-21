import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AudioEngine } from '../src/core/audio.js';

const engine = new AudioEngine();
const fetched = [];
const oldFetch = globalThis.fetch;
globalThis.fetch = async url => {
  fetched.push(url);
  const data = fs.readFileSync(decodeURIComponent(url));
  return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
};
let started = 0, stopped = 0, fallback = 0;
const node = () => ({ gain: {}, pan: {}, connect() { return this; }, disconnect() {}, start() { started++; }, stop() { stopped++; } });
engine.ctx = { decodeAudioData: async data => ({ size: data.byteLength }), createBufferSource: node, createGain: node, createStereoPanner: node };
engine.bus = { ui: node(), sfx: node(), world: node(), music: node() };
engine.ready = true;
engine._tone = () => fallback++;
await engine._loadSamples();
assert.ok(fetched.length > 20);
assert.ok(fetched.every(url => url.endsWith('.mp3')));
engine.uiMove(); engine.uiSelect(); engine.uiBack();
engine.gunshot('handgun'); engine.gunshot('knife'); engine.reload(0);
engine.doorCreak(); engine.doorSlam(); engine.zombieGroan(); engine.bite(); engine.ouch('death', 'claire');
assert.equal(started, 11);
engine.samples.delete('uiMove');
engine.uiMove();
assert.equal(fallback, 1);

// Loading the old room's track must not start it after the room changes.
let resolveTrack;
engine._loadSample = () => new Promise(resolve => { resolveTrack = resolve; });
engine.ambienceOn = true;
const pending = engine._startRoomSample('hall');
engine.stopAmbience();
resolveTrack({});
await pending;
assert.equal(started, 11);
engine._loadSample = async () => ({});
engine.ambienceOn = true;
await engine._startRoomSample('interior');
assert.equal(started, 12);
assert.ok(engine._roomSample.source.loop);
engine.stopAmbience();
assert.equal(stopped, 1);
assert.equal(engine._roomSample, null);
globalThis.fetch = oldFetch;
console.log('Audio sample tests passed');

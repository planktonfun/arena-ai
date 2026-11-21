import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AudioEngine } from '../src/core/audio.js';

const engine = new AudioEngine();
const fetched = [];
const oldFetch = globalThis.fetch;
globalThis.fetch = async url => {
  fetched.push(url);
  const path = decodeURIComponent(url);
  const data = fs.readFileSync(path);
  return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
};
let started = 0, fallback = 0;
const node = () => ({ gain: {}, pan: {}, connect() { return node(); }, start() { started++; } });
engine.ctx = { decodeAudioData: async data => ({ size: data.byteLength }), createBufferSource: node, createGain: node, createStereoPanner: node };
engine.bus = { ui: node(), sfx: node() };
engine.ready = true;
engine._tone = () => fallback++;
await engine._loadSamples();
assert.equal(fetched.length, 3);
engine.uiMove(); engine.uiSelect(); engine.uiBack();
assert.equal(started, 3);
engine.samples.delete('uiMove');
engine.uiMove();
assert.equal(fallback, 1);
globalThis.fetch = oldFetch;
console.log('Audio sample tests passed');

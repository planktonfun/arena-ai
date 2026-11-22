import assert from 'node:assert/strict';
import { InventoryUI } from '../src/systems/inventory.js';

function element() {
  const classes = new Set(['hidden']);
  const listeners = {};
  return { listeners, classList: {
    add: c => classes.add(c),
    toggle(c, state) { if (state) classes.add(c); else classes.delete(c); },
    contains: c => classes.has(c),
  }, addEventListener(event, fn) { listeners[event] = fn; }, click() { listeners.click?.({}); } };
}
const ids = ['inventory', 'itembox', 'invClose', 'boxClose', 'invGrid', 'itemPreview', 'itemDesc', 'invActions', 'invCount', 'invMode', 'boxPlayer', 'boxStorage', 'boxCount'];
const elements = Object.fromEntries(ids.map(id => [id, element()]));
globalThis.document = { getElementById: id => elements[id] };
let backSounds = 0;
const game = { inventory: { selected: 0 }, audio: { uiBack() { backSounds++; } }, ui: { modalOpen: false } };
const ui = new InventoryUI(game);
ui.render = () => {}; ui.renderBox = () => {};
ui.show();
assert.equal(ui.open, true);
elements.invClose.click();
assert.equal(ui.open, false);
assert.equal(elements.inventory.classList.contains('hidden'), true);
assert.equal(backSounds, 1);
ui.show('box');
elements.boxClose.click();
assert.equal(ui.open, false);
assert.equal(elements.itembox.classList.contains('hidden'), true);
assert.equal(backSounds, 2);
ui.show(); game.ui.modalOpen = true; elements.invClose.click();
assert.equal(ui.open, true, 'open dialogue cannot leave an orphaned panel');
game.ui.modalOpen = false;
ui.handleKey({ take: key => key === 'cancel' });
assert.equal(ui.open, false, 'keyboard close continues to work');
assert.equal(backSounds, 3);
console.log('Inventory close button tests passed');

import assert from 'node:assert/strict';
import { UI } from '../src/ui/ui.js';

function element() {
  const classes = new Set(['hidden']);
  return { textContent: '', classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
}
globalThis.document = { createElement() {
  return { set innerHTML(value) { this.textContent = value.replace(/<[^>]*>/g, ''); } };
} };
const ui = Object.create(UI.prototype);
ui.el = { dialogue: element(), dialogueSpeaker: element(), dialogueText: element(), dialogueNext: element(), modal: element() };
ui.game = { audio: { uiBack() {} } };
ui.setPrompt = () => {};
const p = ui.dialogue('MORGAN', '<p>First words.</p><p>Second words.</p>', [{ value: 'ok' }]);
assert.equal(ui.dialogueOpen, true);
assert.equal(ui.modalOpen, true);
assert.equal(ui.el.dialogueSpeaker.textContent, 'MORGAN');
assert.deepEqual(ui._dialoguePages, ['First words.', 'Second words.']);
assert.equal(ui.el.dialogueText.textContent, '');
ui.advanceDialogue();
assert.equal(ui.el.dialogueText.textContent, 'First words.');
ui.advanceDialogue();
assert.equal(ui._dialogueIndex, 1);
ui.advanceDialogue(); ui.advanceDialogue();
assert.equal(await p, 'ok');
assert.equal(ui.modalOpen, false);
assert.equal(ui.el.dialogue.classList.contains('hidden'), true);
const long = ui.dialogue('', 'A '.repeat(150));
assert.ok(ui._dialoguePages.length > 1);
assert.ok(ui._dialoguePages.every(page => page.length <= 135));
ui.closeModal(null);
assert.equal(await long, null);
assert.equal(ui.dialogueOpen, false);
console.log('Dialogue tests passed');

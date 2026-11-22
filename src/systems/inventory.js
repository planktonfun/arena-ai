// ============================================================
// inventory.js — classic slot-driven inventory + item box.
// Data model is deliberately dumb (array of {kind,qty}) so it can
// be inspected and serialised cheaply.
// ============================================================
import { ITEMS, WEAPONS, findRecipe, itemDef, ammoPoolFor } from './items.js';

// 12 slots: keys leave the bag once used and files are never carried, so this
// covers the critical path with room for herbs and ammo
export const MAX_SLOTS = 12;
export const BOX_CAPACITY = 50;

let _uid = 1;

export class Inventory {
  constructor(slots = MAX_SLOTS) {
    this.maxSlots = slots;
    this.items = [];          // {uid, kind, qty}
    this.equipped = null;     // uid of equipped weapon item
    this.selected = 0;
  }

  /* ------------ queries ------------ */
  get used() { return this.items.length; }
  get free() { return this.maxSlots - this.items.length; }

  count(kind) {
    return this.items.reduce((n, i) => n + (i.kind === kind ? i.qty : 0), 0);
  }
  has(kind, qty = 1) { return this.count(kind) >= qty; }

  find(kind) { return this.items.find((i) => i.kind === kind); }

  get equippedItem() {
    return this.items.find((i) => i.uid === this.equipped) || null;
  }
  get equippedWeapon() {
    const it = this.equippedItem;
    return it ? WEAPONS[itemDef(it.kind).weapon] || null : null;
  }

  /* ------------ mutation ------------ */
  /**
   * Add an item kind with a quantity, stacking where allowed.
   * @returns {number} amount that did NOT fit
   */
  add(kind, qty = 1) {
    const def = itemDef(kind);
    if (!def) return qty;
    let left = qty;
    // fill existing stacks
    if (def.stack > 1) {
      for (const it of this.items) {
        if (it.kind !== kind) continue;
        const room = def.stack - it.qty;
        if (room <= 0) continue;
        const take = Math.min(room, left);
        it.qty += take;
        left -= take;
        if (left <= 0) return 0;
      }
    }
    // new slots
    while (left > 0 && this.items.length < this.maxSlots) {
      const take = Math.min(def.stack, left);
      this.items.push({ uid: _uid++, kind, qty: take });
      left -= take;
    }
    return left;
  }

  remove(kind, qty = 1) {
    let left = qty;
    for (let i = this.items.length - 1; i >= 0 && left > 0; i--) {
      const it = this.items[i];
      if (it.kind !== kind) continue;
      const take = Math.min(it.qty, left);
      it.qty -= take;
      left -= take;
      if (it.qty <= 0) {
        if (this.equipped === it.uid) this.equipped = null;
        this.items.splice(i, 1);
      }
    }
    return qty - left;
  }

  removeUid(uid, qty = 1) {
    const it = this.items.find((i) => i.uid === uid);
    if (!it) return 0;
    const take = Math.min(it.qty, qty);
    it.qty -= take;
    if (it.qty <= 0) {
      if (this.equipped === it.uid) this.equipped = null;
      this.items.splice(this.items.indexOf(it), 1);
    }
    return take;
  }

  /** add-or-fail: returns false if the slot was needed and there was none */
  canFit(kind, qty = 1) {
    const def = itemDef(kind);
    if (!def) return false;
    if (def.stack > 1) {
      const stackRoom = this.items.filter((i) => i.kind === kind).reduce((n, i) => n + (def.stack - i.qty), 0);
      if (stackRoom >= qty) return true;
      qty -= stackRoom;
    }
    return this.items.length + Math.ceil(qty / Math.max(1, def.stack)) <= this.maxSlots;
  }

  equip(uid) {
    const it = this.items.find((i) => i.uid === uid);
    if (!it) return false;
    const def = itemDef(it.kind);
    if (def.category !== 'weapon') return false;
    this.equipped = uid;
    return true;
  }

  unequip() { this.equipped = null; }

  /** which ammo kinds are usable by the equipped weapon */
  usableAmmo() { return this.equippedWeapon ? ammoPoolFor(this.equippedWeapon.id) : []; }

  /** combine two item uids; returns recipe info on success */
  combine(uidA, uidB) {
    const a = this.items.find((i) => i.uid === uidA);
    const b = this.items.find((i) => i.uid === uidB);
    if (!a || !b) return null;
    // A stack can be combined with itself as long as it holds 2+ units
    if (a.uid === b.uid && a.qty < 2) return null;
    const recipe = findRecipe([a.kind, b.kind]);
    if (!recipe) return null;
    // three-input recipe needs the whole multiset present — handled by literal match only
    this.removeUid(a.uid, 1);
    this.removeUid(b.uid, 1);
    const added = [];
    for (const out of recipe.out) {
      const leftover = this.add(out.kind, out.count);
      if (leftover > 0) added.push({ ...out, leftover });
      else added.push(out);
    }
    return { recipe, added };
  }

  serialize() {
    return {
      items: this.items.map((i) => ({ ...i })),
      equipped: this.equipped,
      maxSlots: this.maxSlots,
    };
  }
  static deserialize(data) {
    const inv = new Inventory(data.maxSlots || MAX_SLOTS);
    inv.items = (data.items || []).map((i) => ({ ...i, uid: _uid++ }));
    // re-map equipped by index (uids change)
    if (typeof data.equipped === 'number') {
      const idx = (data.items || []).findIndex((i) => i.uid === data.equipped);
      inv.equipped = idx >= 0 ? inv.items[idx].uid : null;
    }
    return inv;
  }
}

/* ============================================================
   ItemBox — shared storage, also used for the Mercenaries mode
   ============================================================ */
export class ItemBox {
  constructor(capacity = BOX_CAPACITY) {
    this.capacity = capacity;
    this.items = [];
  }
  add(kind, qty = 1) {
    const def = itemDef(kind);
    if (!def) return qty;
    let left = qty;
    if (def.stack > 1) {
      for (const it of this.items) {
        if (it.kind !== kind) continue;
        const room = def.stack - it.qty;
        if (room <= 0) continue;
        const take = Math.min(room, left);
        it.qty += take; left -= take;
        if (left <= 0) return 0;
      }
    }
    while (left > 0 && this.items.length < this.capacity) {
      const take = Math.min(def.stack, left);
      this.items.push({ uid: _uid++, kind, qty: take });
      left -= take;
    }
    return left;
  }
  serialize() { return this.items.map((i) => ({ kind: i.kind, qty: i.qty })); }
  deserialize(arr) {
    this.items = [];
    for (const i of arr || []) this.add(i.kind, i.qty);
  }
}

/* ============================================================
   UI Controller — drives the DOM grid for inventory + item box
   ============================================================ */
export class InventoryUI {
  constructor(game) {
    this.game = game;
    this.mode = 'inventory';     // inventory | box | combine
    this.cursor = 0;
    this.combineFrom = null;
    this.boxCursor = 0;
    this.boxSide = 'player';     // player | storage
    this.el = {
      root: document.getElementById('inventory'),
      close: document.getElementById('invClose'),
      boxClose: document.getElementById('boxClose'),
      box: document.getElementById('itembox'),
      grid: document.getElementById('invGrid'),
      preview: document.getElementById('itemPreview'),
      desc: document.getElementById('itemDesc'),
      actions: document.getElementById('invActions'),
      count: document.getElementById('invCount'),
      mode: document.getElementById('invMode'),
      boxPlayer: document.getElementById('boxPlayer'),
      boxStorage: document.getElementById('boxStorage'),
      boxCount: document.getElementById('boxCount'),
    };
    const closePanel = () => {
      if (!this.open || this.game.ui?.modalOpen) return;
      this.game.audio.uiBack();
      this.hide();
    };
    this.el.close.addEventListener('click', closePanel);
    this.el.boxClose.addEventListener('click', closePanel);
    this.el.grid.addEventListener('click', (e) => this._onGridClick(e));
    this.el.actions.addEventListener('click', (e) => this._onActionClick(e));
    this.el.boxPlayer.addEventListener('click', (e) => this._onBoxClick(e, 'player'));
    this.el.boxStorage.addEventListener('click', (e) => this._onBoxClick(e, 'storage'));
    this.open = false;
  }

  show(mode = 'inventory') {
    this.mode = mode;
    this.open = true;
    this.cursor = this.game.inventory.selected || 0;
    this.combineFrom = null;
    this.boxSide = 'player';
    this.el.root.classList.toggle('hidden', mode !== 'inventory');
    this.el.box.classList.toggle('hidden', mode !== 'box');
    if (mode === 'box') this.renderBox(); else this.render();
  }

  hide() {
    this.open = false;
    this.el.root.classList.add('hidden');
    this.el.box.classList.add('hidden');
  }

  /* ---------------- inventory ---------------- */
  render() {
    const inv = this.game.inventory;
    this.el.count.textContent = `${inv.used}/${inv.maxSlots}`;
    this.el.mode.textContent = this.combineFrom != null ? 'SELECT SECOND ITEM TO COMBINE' : '';
    this.el.grid.innerHTML = '';
    this.el.grid.style.gridTemplateColumns = `repeat(${Math.min(5, inv.maxSlots)},72px)`;

    for (let i = 0; i < inv.maxSlots; i++) {
      const slot = document.createElement('div');
      const it = inv.items[i];
      slot.className = 'slot' + (it ? '' : ' empty') + (i === this.cursor ? ' sel' : '');
      slot.dataset.idx = i;
      if (it) {
        const def = itemDef(it.kind);
        slot.innerHTML = `<img class="ic" src="${def.icon}" width="34" height="34" style="image-rendering:pixelated" alt="">
          <span class="lb">${def.name}</span>
          ${it.qty > 1 ? `<span class="qty">${it.qty}</span>` : ''}
          ${inv.equipped === it.uid ? '<span class="tag-eq">EQ</span>' : ''}`;
      }
      this.el.grid.appendChild(slot);
    }

    const sel = inv.items[this.cursor];
    if (sel) {
      const def = itemDef(sel.kind);
      this.el.preview.innerHTML = `<img src="${def.icon}" width="64" height="64" style="image-rendering:pixelated" alt="">`;
      this.el.desc.innerHTML = `<b style="color:#d8d0bd">${def.name}</b>${sel.qty > 1 ? ` <span style="color:#e0a32a">x${sel.qty}</span>` : ''}<br><span style="color:#8d8779">${def.desc}</span>`;
    } else {
      this.el.preview.innerHTML = '';
      this.el.desc.textContent = 'Empty slot.';
    }
    this._renderActions(sel);
  }

  _renderActions(sel) {
    const inv = this.game.inventory;
    const acts = [];
    if (sel) {
      const def = itemDef(sel.kind);
      acts.push(`<button data-act="examine">EXAMINE</button>`);
      if (def.category === 'weapon') acts.push(`<button data-act="equip">${inv.equipped === sel.uid ? 'UNEQUIP' : 'EQUIP'}</button>`);
      if (def.category === 'herb' || def.category === 'file') acts.push(`<button data-act="use">${def.category === 'file' ? 'READ' : 'USE'}</button>`);
      if (def.category === 'save') acts.push(`<button data-act="use">USE</button>`);
      if (['herb', 'powder', 'part', 'ammo'].includes(def.category)) acts.push(`<button data-act="combine">COMBINE</button>`);
      if (this.mode === 'inventory' && this.game.atItemBox) acts.push(`<button data-act="store">TO BOX</button>`);
      acts.push(`<button data-act="discard">DISCARD</button>`);
    }
    if (this.mode === 'inventory' && this.game.atItemBox) acts.push(`<button data-act="openbox">ITEM BOX</button>`);
    this.el.actions.innerHTML = acts.join('');
  }

  _onGridClick(e) {
    const cell = e.target.closest('.slot');
    if (!cell) return;
    const idx = +cell.dataset.idx;
    this.cursor = idx;
    this.game.audio.uiMove();
    this.render();
  }

  _onActionClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    this.doAction(btn.dataset.act);
  }

  doAction(act) {
    const inv = this.game.inventory;
    const sel = inv.items[this.cursor];
    const game = this.game;
    switch (act) {
      case 'examine': {
        if (!sel) return;
        const def = itemDef(sel.kind);
        game.audio.uiSelect();
        game.modal('EXAMINE', `<b>${def.name}</b><br><br>${def.desc}`, [{ label: 'CLOSE' }]);
        break;
      }
      case 'equip': {
        if (!sel) return;
        if (inv.equipped === sel.uid) { inv.unequip(); game.audio.uiBack(); }
        else { inv.equip(sel.uid); game.audio.uiSelect(); }
        game.refreshHUD();
        this.render();
        break;
      }
      case 'use': {
        if (!sel) return;
        const res = game.useItem(sel.uid);
        if (!res.ok) { game.audio.uiError(); game.toast(res.msg || 'Nothing happens.'); }
        this.render();
        break;
      }
      case 'combine': {
        if (!sel) return;
        if (this.combineFrom == null) {
          this.combineFrom = sel.uid;
          game.audio.uiSelect();
          this.render();
        } else {
          if (this.combineFrom === sel.uid) { this.combineFrom = null; this.render(); return; }
          const r = inv.combine(this.combineFrom, sel.uid);
          this.combineFrom = null;
          if (r) {
            game.audio.itemUse();
            game.audio.heal();
            game.toast(r.recipe.label);
            game.flashMessage('COMBINED — ' + r.recipe.label);
            game.refreshHUD();
          } else {
            game.audio.uiError();
            game.toast('These items cannot be combined.');
          }
          this.render();
        }
        break;
      }
      case 'store': {
        if (!sel) return;
        const def = itemDef(sel.kind);
        const left = game.itemBox.add(sel.kind, sel.qty);
        if (left === sel.qty) { game.audio.uiError(); game.toast('Item box is full.'); return; }
        inv.removeUid(sel.uid, sel.qty - left);
        game.audio.uiSelect();
        this.render();
        break;
      }
      case 'openbox': {
        game.audio.uiSelect();
        this.show('box');
        break;
      }
      case 'discard': {
        if (!sel) return;
        const q = sel.qty;
        inv.removeUid(sel.uid, q);
        game.audio.uiBack();
        game.toast('Discarded.');
        this.render();
        break;
      }
    }
  }

  /* ---------------- item box ---------------- */
  renderBox() {
    const inv = this.game.inventory;
    const box = this.game.itemBox;
    this.el.boxCount.textContent = `${box.items.length}/${box.capacity}`;
    const build = (container, list, side) => {
      container.innerHTML = '';
      const total = side === 'player' ? inv.maxSlots : box.capacity;
      const shown = Math.min(total, Math.max(list.length + 2, 20));
      for (let i = 0; i < shown; i++) {
        const it = list[i];
        const slot = document.createElement('div');
        const isCursor = side === this.boxSide && i === this.boxCursor;
        slot.className = 'slot' + (it ? '' : ' empty') + (isCursor ? ' sel' : '');
        slot.dataset.idx = i;
        if (it) {
          const def = itemDef(it.kind);
          slot.innerHTML = `<img class="ic" src="${def.icon}" width="26" height="26" style="image-rendering:pixelated" alt="">
            ${it.qty > 1 ? `<span class="qty">${it.qty}</span>` : ''}
            <span class="lb">${def.name}</span>`;
        }
        container.appendChild(slot);
      }
    };
    build(this.el.boxPlayer, inv.items, 'player');
    build(this.el.boxStorage, box.items, 'storage');
  }

  _onBoxClick(e, side) {
    const cell = e.target.closest('.slot');
    if (!cell) return;
    if (this.boxSide === side && this.boxCursor === +cell.dataset.idx) this.transferBox(side, +cell.dataset.idx);
    else { this.boxSide = side; this.boxCursor = +cell.dataset.idx; this.game.audio.uiMove(); this.renderBox(); }
  }

  transferBox(side, idx) {
    const inv = this.game.inventory;
    const box = this.game.itemBox;
    if (side === 'player') {
      const it = inv.items[idx];
      if (!it) return;
      const left = box.add(it.kind, it.qty);
      if (left === it.qty) { this.game.audio.uiError(); this.game.toast('Item box is full.'); return; }
      inv.removeUid(it.uid, it.qty - left);
      this.game.audio.uiSelect();
      this.game.refreshHUD();
    } else {
      const it = box.items[idx];
      if (!it) return;
      if (!inv.canFit(it.kind, it.qty)) { this.game.audio.uiError(); this.game.toast('Not enough inventory space.'); return; }
      const left = inv.add(it.kind, it.qty);
      it.qty = left;
      if (it.qty <= 0) box.items.splice(idx, 1);
      this.game.audio.uiSelect();
      this.game.refreshHUD();
    }
    this.renderBox();
  }

  /* ---------------- keyboard ---------------- */
  handleKey(input) {
    const cols = 5;
    if (this.mode === 'box') {
      if (input.take('cancel') || input.take('itembox')) { this.game.audio.uiBack(); this.hide(); return true; }
      if (input.take('left')) { this.boxCursor = Math.max(0, this.boxCursor - 1); this.game.audio.uiMove(); this.renderBox(); }
      if (input.take('right')) { this.boxCursor++; this.game.audio.uiMove(); this.renderBox(); }
      if (input.take('up')) { this.boxCursor = Math.max(0, this.boxCursor - cols); this.game.audio.uiMove(); this.renderBox(); }
      if (input.take('down')) { this.boxCursor += cols; this.game.audio.uiMove(); this.renderBox(); }
      if (input.take('confirm')) this.transferBox(this.boxSide, this.boxCursor);
      if (input.take('interact')) { this.boxSide = this.boxSide === 'player' ? 'storage' : 'player'; this.boxCursor = 0; this.game.audio.uiMove(); this.renderBox(); }
      return true;
    }

    if (input.take('cancel') || input.take('inventory')) { this.game.audio.uiBack(); this.hide(); return true; }
    const inv = this.game.inventory;
    if (input.take('left')) { this.cursor = Math.max(0, this.cursor - 1); this.game.audio.uiMove(); this.render(); }
    if (input.take('right')) { this.cursor = Math.min(inv.maxSlots - 1, this.cursor + 1); this.game.audio.uiMove(); this.render(); }
    if (input.take('up')) { this.cursor = Math.max(0, this.cursor - cols); this.game.audio.uiMove(); this.render(); }
    if (input.take('down')) { this.cursor = Math.min(inv.maxSlots - 1, this.cursor + cols); this.game.audio.uiMove(); this.render(); }
    if (input.take('confirm')) {
      inv.selected = this.cursor;
      const sel = inv.items[this.cursor];
      if (sel) {
        const def = itemDef(sel.kind);
        if (this.combineFrom != null) this.doAction('combine');
        else if (def.category === 'weapon') this.doAction('equip');
        else if (def.category === 'herb' || def.category === 'file' || def.category === 'save') this.doAction('use');
        else this.doAction('examine');
      }
    }
    // quick keys
    if (input.take('interact')) this.doAction('combine');
    if (input.take('itembox') && this.game.atItemBox) this.show('box');
    return true;
  }
}

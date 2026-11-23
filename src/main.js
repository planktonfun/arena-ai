// ============================================================
// main.js — the local page's entry: boot with deep links and the sandbox.
// (The Astrocade build boots through src/astrocade/entry.js instead.)
// ============================================================
import { bootGame } from './boot.js';

bootGame().catch((err) => {
  console.error('BOOT FAILURE', err);
  const hint = document.getElementById('bootHint');
  if (hint) { hint.style.color = '#d2312c'; hint.textContent = 'BOOT ERROR: ' + err.message; }
});

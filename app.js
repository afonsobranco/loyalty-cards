import * as B from './barcode.js';
import * as C from './core.js';
import * as DB from './db.js';

/* ---------- Small settings in localStorage (keys prefixed: the origin is shared with other tools) ---------- */
const K = { cards: 'loyalty-cards-cards', theme: 'loyalty-cards-theme', ui: 'loyalty-cards-ui', backup: 'loyalty-cards-backup' };
const QR_URL = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
const QR_SRI = 'sha384-mZT2gIty7ZDdOGkxfP6joZcYdMW1Jvj9dRlfpTmaJAKKXTqzygtB22k7FLe+KZC1';
const PHOTO_MAX = 1200, PHOTO_Q = 0.82;
const PALETTE = ['#7e22ce', '#e30613', '#f26a1b', '#e1a925', '#3a8f3c', '#0f766e', '#0082c3', '#0050aa', '#e5007e', '#111827'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
function lsJSON(k, fallback) { try { const v = JSON.parse(lsGet(k) || 'null'); return v && typeof v === 'object' ? v : fallback; } catch (e) { return fallback; } }

/* ---------- State ---------- */
let cards = [];
let ui = { sort: 'used' };
let q = '';
let backupInfo = { last: null, snooze: null };
let detector = null, canCamera = false;

function load() {
  const raw = lsJSON(K.cards, []);
  cards = (Array.isArray(raw) ? raw : []).map(C.normalizeCard).filter(Boolean);
  ui = { ...ui, ...lsJSON(K.ui, {}) };
  if (!['used', 'az'].includes(ui.sort)) ui.sort = 'used';
  backupInfo = { last: null, snooze: null, ...lsJSON(K.backup, {}) };
}
/* Tells Tuna Sync (Google Drive) that the synced data changed. Pulls from Drive save with sync = false. */
function syncChanged() { try { window.TunaSync?.changed('loyalty-cards'); } catch (e) {} }
function saveCards(sync = true) {
  const ok = lsSet(K.cards, JSON.stringify(cards));
  if (sync) syncChanged();
  if (!ok) {
    $('#storage-banner-text').textContent = "This browser isn't letting the app save (private mode or storage full). Changes may be lost: export a backup in Settings.";
    $('#storage-banner').hidden = false;
  }
  return ok;
}
const saveUI = () => lsSet(K.ui, JSON.stringify({ sort: ui.sort }));
const saveBackupInfo = () => lsSet(K.backup, JSON.stringify(backupInfo));
const byId = id => cards.find(c => c.id === id);

/* ---------- Formatting (pt-PT dates, English words) ---------- */
const dateFmt = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
function ago(iso) {
  const d = Math.floor((Date.now() - Date.parse(iso)) / C.DAY);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

/* ---------- Dialogs with the back button ----------
   Each open dialog adds a history entry, so Android's back gesture closes it. Closing goes through
   history (one history.go(-n) for several, since several back() calls in one tick are not all performed). */
const stack = [];
function openDialog(d) {
  if (d.open) return;
  hideToast(); // a new view: the old message no longer belongs to it
  d.showModal();
  stack.push(d);
  history.pushState({ depth: stack.length }, '');
}
function closeDialogs(n = 1) { n = Math.min(n, stack.length); if (n > 0) history.go(-n); }
addEventListener('popstate', () => {
  const depth = history.state?.depth || 0;
  while (stack.length > depth) stack.pop().close();
  const t = $('#toast');
  if (!t.hidden && t.parentElement !== (stack.at(-1) || document.body)) (stack.at(-1) || document.body).appendChild(t);
});
for (const d of $$('dialog')) {
  d.addEventListener('cancel', e => { e.preventDefault(); if (stack.at(-1) === d) closeDialogs(1); });
  d.addEventListener('click', e => { if (e.target.closest('[data-close]') && stack.at(-1) === d) closeDialogs(1); });
}

/* ---------- Toast (moved into the top dialog, which sits in the top layer) ---------- */
let toastTimer = null, toastUndo = null;
function toast(text, { undo } = {}) {
  const t = $('#toast');
  const host = stack.at(-1) || document.body;
  if (t.parentElement !== host) host.appendChild(t);
  $('#toast-text').textContent = text;
  $('#toast-btn').hidden = !undo;
  toastUndo = undo || null;
  t.hidden = false;
  clearTimeout(toastTimer);
  t.title = text;
  toastTimer = setTimeout(hideToast, undo ? 5000 : 4000);
}
function hideToast() { clearTimeout(toastTimer); $('#toast').hidden = true; toastUndo = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hideToast(); });
$('#toast-btn').onclick = () => { const f = toastUndo; hideToast(); if (f) f(); };

/* ---------- Confirm ---------- */
function confirmBox(title, text, go, destructive = false) {
  return new Promise(resolve => {
    const d = $('#confirm-dlg');
    $('#confirm-title').textContent = title; $('#confirm-text').textContent = text; $('#confirm-go').textContent = go;
    $('#confirm-go').className = destructive ? 'btn destructive' : 'btn primary';
    let answered = false;
    $('#confirm-go').onclick = () => { answered = true; closeDialogs(1); };
    d.addEventListener('close', () => resolve(answered), { once: true });
    openDialog(d);
  });
}

/* ---------- QR library (pinned, loaded once, cached by the service worker) ---------- */
let qrPromise = null;
function loadQR() {
  if (B.hasQR()) return Promise.resolve();
  if (qrPromise) return qrPromise;
  qrPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = QR_URL; s.integrity = QR_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
    s.onload = () => { if (window.qrcode) { B.setQRLib(window.qrcode); resolve(); } else reject(new Error('QR encoder missing')); };
    s.onerror = () => { s.remove(); qrPromise = null; reject(new Error('The QR encoder needs to download once while online.')); };
    document.head.appendChild(s);
  });
  return qrPromise;
}

/* ---------- Main list ---------- */
function tileHTML(c) {
  const ink = C.inkOn(c.color);
  const tail = c.number.length > 6 ? '•••• ' + c.number.slice(-4) : c.number;
  return `<li><button type="button" class="tile" data-open="${esc(c.id)}" style="--c:${c.color};--ink:${ink}" aria-label="${esc(c.store)}${c.holder ? ', ' + esc(c.holder) : ''}${c.pinned ? ', pinned' : ''}. Show barcode">
    <span class="t-head"><span class="t-top"><span class="t-name">${esc(c.store)}</span>${c.pinned ? '<svg class="i t-pin" aria-hidden="true"><use href="#i-pin-fill"/></svg>' : ''}</span>${c.holder ? `<span class="t-holder">${esc(c.holder)}</span>` : ''}</span>
    <span class="t-bottom"><span class="t-num">${esc(tail)}</span><span class="t-fmt">${esc(C.visibleFormat(c))}</span></span>
  </button></li>`;
}
function render() {
  const has = cards.length > 0;
  $('#empty').hidden = has;
  $('#toolbar').hidden = !has;
  $('.fab').hidden = !has;
  const { pinned, rest } = C.arrange(cards, { sort: ui.sort, q });
  $('#pinned-sect').hidden = !pinned.length;
  $('#pinned').innerHTML = pinned.map(tileHTML).join('');
  $('#reorder-btn').hidden = cards.filter(c => c.pinned).length < 2;
  $('#rest-sect').hidden = !rest.length;
  $('#h-rest').textContent = pinned.length ? 'Other cards' : 'Cards';
  $('#rest').innerHTML = rest.map(tileHTML).join('');
  const shown = pinned.length + rest.length;
  $('#no-results').hidden = !(has && q && !shown);
  $('#no-results').textContent = `No cards match “${q}”.`;
  $('#count-line').hidden = !(has && q && shown);
  $('#count-line').textContent = `${shown} of ${plural(cards.length, 'card')}`;
  $$('#sort-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sort === ui.sort)));
  $('#q-clear').hidden = !q;
  const due = C.backupDue(backupInfo, cards);
  $('#backup-banner').hidden = due === null;
  if (due !== null) $('#backup-banner-text').textContent = due === -1 ? "You haven't backed up your cards yet. A backup file lets you restore them on a new phone." : `Your last backup was ${due} days ago.`;
}
$('#q').addEventListener('input', e => { q = e.target.value.trim(); render(); });
$('#q-clear').onclick = () => { $('#q').value = ''; q = ''; render(); $('#q').focus(); };
$$('#sort-seg button').forEach(b => b.onclick = () => { ui.sort = b.dataset.sort; saveUI(); render(); });
document.addEventListener('click', e => {
  const tile = e.target.closest('[data-open]');
  if (tile) { const c = byId(tile.dataset.open); if (c) openShow(c); return; }
  const a = e.target.closest('[data-action]');
  if (!a) return;
  switch (a.dataset.action) {
    case 'add': return openEditor();
    case 'settings': return openSettings();
    case 'export': return exportBackup();
    case 'import': return $('#import-file').click();
    case 'snooze': backupInfo.snooze = new Date().toISOString(); saveBackupInfo(); return render();
    case 'reorder': return openPins();
    case 'wipe': return wipeAll();
  }
});

/* ---------- Till view ---------- */
let showing = null, showPhotoMode = false, showPhotoURL = null, wake = null;
async function openShow(card) {
  showing = card;
  card.uses += 1;
  card.lastUsed = new Date().toISOString();
  saveCards(false); // open counts stay on this device (not synced), so a till scan never needs Drive
  showPhotoMode = false;
  $('#show-stripe').style.background = card.color;
  $('#show-title').textContent = card.store;
  $('#show-sub').textContent = card.holder || C.visibleFormat(card);
  $('#show-photo-btn').hidden = !card.hasPhoto;
  syncPinBtn();
  if (showPhotoURL) { URL.revokeObjectURL(showPhotoURL); showPhotoURL = null; }
  $('#show-photo').hidden = true;
  $('#show-photo').removeAttribute('src');
  openDialog($('#show-dlg'));
  drawCode();
  lockWake();
  render();
  if (card.hasPhoto) {
    DB.getPhoto(card.id).then(blob => { if (blob && showing === card) { showPhotoURL = URL.createObjectURL(blob); $('#show-photo').src = showPhotoURL; } }).catch(() => {});
  }
}
async function drawCode() {
  const card = showing;
  if (!card) return;
  const box = $('#show-code'), digits = $('#show-digits'), stage = $('#stage');
  const photo = showPhotoMode && showPhotoURL;
  box.hidden = digits.hidden = !!photo;
  $('#show-photo').hidden = !photo;
  $('#show-photo-btn').setAttribute('aria-pressed', String(!!photo));
  if (photo) return;
  const text = B.groupNumber(card.number, card.format);
  digits.textContent = text;
  digits.style.fontSize = text.length > 28 ? 'clamp(14px, 3.6vw, 20px)' : text.length > 18 ? 'clamp(18px, 5.4vw, 32px)' : '';
  let enc;
  try {
    if (card.format === 'qr') await loadQR();
    enc = B.encode(card.number, card.format);
  } catch (e) {
    box.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    return;
  }
  if (showing !== card) return;
  const cs = getComputedStyle(stage);
  const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - digits.offsetHeight - parseFloat(cs.rowGap || 14);
  const dpr = window.devicePixelRatio || 1;
  // The till view is a white page, so the quiet zone around a 1D code is already there: draw only 2 modules of it
  // and give the width to the bars. (QR keeps its standard 4-module border.)
  const quiet = enc.kind === '2d' ? undefined : [2, 2];
  const total = B.totalModules(enc, quiet);
  // Whole device pixels per module keep the bars crisp; fall back to fractional on very narrow screens.
  const fit = (avail) => { const m = Math.floor((avail * dpr) / total) / dpr; return m > 0 ? m : avail / total; };
  let w, h;
  if (enc.kind === '2d') {
    const mod = fit(Math.max(120, Math.min(availW, availH, 520)));
    w = h = mod * total;
  } else {
    // The bars take about 93% of the stage width at most (capped on big screens); the white page around them is the quiet zone.
    const bars = enc.modules.length;
    let mod = Math.floor((Math.min(stage.clientWidth * 0.93, 800) * dpr) / bars) / dpr;
    if (mod * total > availW) mod = Math.floor((availW * dpr) / total) / dpr;
    if (!(mod > 0)) mod = availW / total;
    w = mod * total;
    h = Math.max(70, Math.min(availH, Math.max(w * 0.62, 110), 320));
  }
  box.innerHTML = B.toSVG(enc, { quiet, height: enc.kind === '2d' ? undefined : Math.max(10, Math.round(h / (w / total))), label: `${B.FORMATS[card.format].label} barcode for ${card.number}` });
  const svg = box.firstElementChild;
  svg.setAttribute('width', w.toFixed(2));
  svg.setAttribute('height', Math.round(h));
}
new ResizeObserver(() => { if ($('#show-dlg').open) drawCode(); }).observe($('#stage'));
function syncPinBtn() {
  const b = $('#show-pin'), p = !!showing?.pinned;
  b.setAttribute('aria-pressed', String(p));
  b.querySelector('use').setAttribute('href', p ? '#i-pin-fill' : '#i-pin');
  b.querySelector('span').textContent = p ? 'Pinned' : 'Pin';
}
function togglePin(card) {
  if (card.pinned) { card.pinned = false; C.setPinOrder(cards.filter(c => c.pinned).sort((a, b) => a.pinOrder - b.pinOrder)); }
  else { card.pinOrder = C.nextPinOrder(cards); card.pinned = true; }
  card.updated = new Date().toISOString();
  saveCards();
  render();
}
$('#show-pin').onclick = () => { if (!showing) return; togglePin(showing); syncPinBtn(); toast(showing.pinned ? 'Pinned to the top' : 'Unpinned'); };
$('#show-photo-btn').onclick = () => { showPhotoMode = !showPhotoMode; drawCode(); };
$('#show-edit').onclick = () => { if (showing) openEditor(showing); };
$('#show-link').onclick = async () => {
  const url = `${location.origin}${location.pathname}?card=${encodeURIComponent(showing.id)}`;
  try { await navigator.clipboard.writeText(url); toast('Link copied'); }
  catch (e) { toast(url); }
};
$('#show-dlg').addEventListener('close', () => {
  showing = null;
  if (wake) { wake.release().catch(() => {}); wake = null; }
  if (showPhotoURL) { URL.revokeObjectURL(showPhotoURL); showPhotoURL = null; }
});

/* Screen Wake Lock: keeps the display on while the barcode is up; quietly does nothing where unsupported. */
async function lockWake() {
  const st = $('#wake-status');
  if (!('wakeLock' in navigator)) { st.innerHTML = ''; return; }
  try {
    if (wake) return;
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => { wake = null; if ($('#show-dlg').open && document.visibilityState === 'hidden') st.innerHTML = ''; });
    if (!$('#show-dlg').open) { wake.release().catch(() => {}); wake = null; return; }
    st.innerHTML = `${icon('lock')}Screen stays on`;
  } catch (e) { st.innerHTML = ''; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('#show-dlg').open && !wake) lockWake(); });

/* ---------- Editor ---------- */
let ed = null;
function fillFormatSelect() {
  $('#ed-format').innerHTML = `<option value="auto">Automatic</option>` + B.FORMAT_IDS.map(f => `<option value="${f}">${B.FORMATS[f].label}</option>`).join('');
  $('#store-list').innerHTML = C.KNOWN_STORES.map(s => `<option value="${esc(s.name)}"></option>`).join('');
}
async function openEditor(card) {
  ed = { tried: false, id: card?.id || null, color: card?.color || C.DEFAULT_COLOR, colorTouched: !!card, photoBlob: null, photoRemoved: false, hadPhoto: !!card?.hasPhoto, photoURL: null };
  $('#edit-title').textContent = card ? 'Edit card' : 'Add card';
  $('#ed-store').value = card?.store || '';
  $('#ed-number').value = card?.number || '';
  $('#ed-format').value = card && !card.formatAuto ? card.format : 'auto';
  $('#ed-holder').value = card?.holder || '';
  $('#ed-notes').value = card?.notes || '';
  $('#ed-delete').hidden = !card;
  $('#ed-store-err').textContent = '';
  $('#ed-store').removeAttribute('aria-invalid');
  setEdPhoto(null);
  openDialog($('#edit-dlg'));
  updateEditor();
  if (!card) setTimeout(() => $('#ed-store').focus(), 60);
  if (card?.hasPhoto) {
    const blob = await DB.getPhoto(card.id).catch(() => null);
    if (blob && ed?.id === card.id && !ed.photoBlob) setEdPhoto(blob);
  }
}
function setEdPhoto(blob) {
  if (ed.photoURL) URL.revokeObjectURL(ed.photoURL);
  ed.photoURL = blob ? URL.createObjectURL(blob) : null;
  const img = $('#ed-photo');
  img.hidden = !blob;
  if (blob) img.src = ed.photoURL; else img.removeAttribute('src');
  $('#ed-photo-rm').hidden = !blob;
}
function edFormat() {
  const hint = C.findStore($('#ed-store').value)?.format;
  const det = B.detect($('#ed-number').value, hint);
  const choice = $('#ed-format').value;
  return { det, choice, format: choice === 'auto' ? det.format : choice };
}
let edSeq = 0;
async function updateEditor() {
  if (!ed) return;
  const seq = ++edSeq;
  const { det, choice, format } = edFormat();
  const num = $('#ed-number').value.trim();
  $('#ed-format').options[0].textContent = num ? `Automatic (${B.FORMATS[det.format].label})` : 'Automatic';
  const v = B.validate(num, format);
  const msg = $('#ed-msg');
  let html = '';
  if (num) {
    if (!v.ok) html = `<div class="msg err" id="ed-num-err">${esc(v.error)}${v.fix ? ` <button type="button" class="link-btn" data-fix="${esc(v.fix)}">Use ${esc(v.fix)}</button>` : ''}</div>`;
    else if (v.warning) html = `<div class="msg warn">${esc(v.warning)}</div>`;
    else if (choice === 'auto' && det.warning) html = `<div class="msg warn">${esc(det.warning)}</div>`;
    else if (choice === 'auto') html = `<div class="msg note">${esc(B.FORMATS[format].label)}: ${esc(det.reason)}.</div>`;
  }
  else if (ed.tried && !v.ok) html = `<div class="ferr">${esc(v.error)}</div>`; // submitted with the field empty
  msg.innerHTML = html;
  const bad = !v.ok && (!!num || ed.tried);
  if (bad) $('#ed-number').setAttribute('aria-invalid', 'true'); else $('#ed-number').removeAttribute('aria-invalid');
  // Swatches: the store's colour first, then the palette.
  const store = C.findStore($('#ed-store').value);
  const sw = [...new Set([store?.color, ed.color, ...PALETTE].filter(Boolean).map(c => c.toLowerCase()))].slice(0, 11);
  $('#ed-swatches').innerHTML = sw.map(c => `<button type="button" class="sw" data-color="${c}" style="--sw:${c}" aria-pressed="${c === ed.color}" aria-label="Colour ${c}${c === store?.color ? ` (${esc(store.name)})` : ''}"></button>`).join('') +
    `<label class="sw-pick" title="Pick any colour"><input type="color" id="ed-color" value="${ed.color}" aria-label="Pick any colour"></label>`;
  const pv = $('#ed-preview');
  pv.classList.toggle('qr', format === 'qr');
  if (!num || !v.ok) { pv.innerHTML = `<span class="none">${num ? 'No preview until the number fits this type.' : 'The barcode preview appears here.'}</span>`; return; }
  try {
    if (format === 'qr') await loadQR();
    if (seq !== edSeq) return;
    pv.innerHTML = B.toSVG(B.encode(num, format), { label: 'Barcode preview' });
  } catch (e) { if (seq === edSeq) pv.innerHTML = `<span class="none">${esc(e.message)}</span>`; }
}
$('#ed-store').addEventListener('input', () => {
  const s = C.findStore($('#ed-store').value);
  if (s && !ed.colorTouched) ed.color = s.color;
  $('#ed-store').removeAttribute('aria-invalid');
  $('#ed-store-err').textContent = '';
  updateEditor();
});
$('#ed-number').addEventListener('input', updateEditor);
$('#ed-format').addEventListener('change', updateEditor);
$('#ed-msg').addEventListener('click', e => { const b = e.target.closest('[data-fix]'); if (b) { $('#ed-number').value = b.dataset.fix; updateEditor(); } });
$('#ed-swatches').addEventListener('click', e => { const b = e.target.closest('[data-color]'); if (b) { ed.color = b.dataset.color; ed.colorTouched = true; updateEditor(); } });
$('#ed-swatches').addEventListener('change', e => { if (e.target.id === 'ed-color' && C.isHex(e.target.value)) { ed.color = e.target.value.toLowerCase(); ed.colorTouched = true; updateEditor(); } });

async function compressPhoto(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Can't read that image.")); i.src = URL.createObjectURL(file); }); }
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const s = Math.min(1, PHOTO_MAX / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * s); c.height = Math.round(h0 * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', PHOTO_Q));
  if (!blob) throw new Error("Couldn't process that photo.");
  return blob;
}
async function onPhotoPicked(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !ed) return;
  try {
    const blob = await compressPhoto(file);
    ed.photoBlob = blob; ed.photoRemoved = false;
    setEdPhoto(blob);
    // Bonus: read the number from the photo when the field is still empty.
    if (detector && !$('#ed-number').value.trim()) {
      const found = await detectIn(file);
      if (found) { applyDetected(found); toast('Number read. Check it matches.'); }
    }
  } catch (err) { toast(err.message || "Couldn't use that photo."); }
}
$('#ed-photo-cam').addEventListener('change', onPhotoPicked);
$('#ed-photo-file').addEventListener('change', onPhotoPicked);
$('#ed-photo-rm').onclick = () => { ed.photoBlob = null; ed.photoRemoved = true; setEdPhoto(null); };
$('#edit-dlg').addEventListener('close', () => { if (ed?.photoURL) URL.revokeObjectURL(ed.photoURL); ed = null; });

$('#edit-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!ed) return;
  const store = $('#ed-store').value.trim();
  const num = $('#ed-number').value.trim();
  const { choice, format } = edFormat();
  // Every problem at once, each under its own field.
  const chk = C.checkCard({ store, number: num, format });
  ed.tried = true;
  const sErr = $('#ed-store-err');
  sErr.textContent = chk.errors.store || '';
  if (chk.errors.store) $('#ed-store').setAttribute('aria-invalid', 'true'); else $('#ed-store').removeAttribute('aria-invalid');
  updateEditor();
  if (!chk.ok) { $(chk.errors.store ? '#ed-store' : '#ed-number').focus(); return; }
  const v = B.validate(num, format);
  const now = new Date().toISOString();
  const old = ed.id ? byId(ed.id) : null;
  const hasPhoto = ed.photoBlob ? true : ed.photoRemoved ? false : !!old?.hasPhoto;
  const card = C.normalizeCard({
    ...(old || { uses: 0, pinned: false, created: now }),
    id: ed.id || C.uid(), store, number: v.value, format, formatAuto: choice === 'auto', color: ed.color,
    holder: $('#ed-holder').value, notes: $('#ed-notes').value, hasPhoto, updated: now,
  });
  try {
    if (ed.photoBlob) await DB.putPhoto(card.id, ed.photoBlob);
    else if (ed.photoRemoved && old?.hasPhoto) await DB.delPhoto(card.id);
  } catch (err) { card.hasPhoto = false; toast("Photo couldn't be stored; card saved without it."); }
  if (old) Object.assign(old, card); else cards.push(card);
  saveCards();
  closeDialogs(1);
  render();
  if (showing && old && showing === old) { $('#show-title').textContent = old.store; $('#show-sub').textContent = old.holder || C.visibleFormat(old); $('#show-stripe').style.background = old.color; $('#show-photo-btn').hidden = !old.hasPhoto; showPhotoMode = false; drawCode(); }
  if (!old) toast(`Added ${card.store}`);
  else if (!$('#show-dlg').open) toast('Saved');
});

$('#ed-delete').onclick = async () => {
  const card = byId(ed?.id);
  if (!card) return;
  const blob = card.hasPhoto ? await DB.getPhoto(card.id).catch(() => null) : null;
  cards = cards.filter(c => c !== card);
  if (card.pinned) C.setPinOrder(cards.filter(c => c.pinned).sort((a, b) => a.pinOrder - b.pinOrder));
  saveCards();
  if (blob) DB.delPhoto(card.id).then(syncChanged, () => {});
  closeDialogs(stack.length);
  render();
  toast(`Deleted ${card.store}`, {
    undo: async () => {
      if (byId(card.id)) return;
      if (card.pinned) card.pinOrder = C.nextPinOrder(cards);
      cards.push(card);
      saveCards();
      if (blob) await DB.putPhoto(card.id, blob).catch(() => { card.hasPhoto = false; saveCards(); });
      syncChanged();
      render();
      toast(`Restored ${card.store}`);
    },
  });
};

/* ---------- Scanning (BarcodeDetector; hidden where unsupported, e.g. iOS Safari) ---------- */
const WANT = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code', 'code_93', 'codabar', 'pdf417', 'data_matrix', 'aztec'];
async function initScanning() {
  if (!('BarcodeDetector' in window)) return;
  try {
    const have = await BarcodeDetector.getSupportedFormats();
    const formats = WANT.filter(f => have.includes(f));
    if (!formats.length) return;
    detector = new BarcodeDetector({ formats });
  } catch (e) { return; }
  canCamera = !!navigator.mediaDevices?.getUserMedia;
  $$('.scan-only').forEach(el => { el.hidden = el.id === 'ed-scan' ? !canCamera : false; });
  $('#scan-note').textContent = canCamera ? 'Scan a card with the camera button next to the number, or read it from a photo.' : 'Read a barcode from a photo with the picture button next to the number.';
}
function pickBest(list) {
  if (!list?.length) return null;
  const rank = f => (['ean_13', 'ean_8', 'upc_a', 'code_128', 'itf', 'code_39', 'qr_code', 'upc_e'].indexOf(f) + 1) || 99;
  return [...list].sort((a, b) => rank(a.format) - rank(b.format))[0];
}
async function detectIn(file) {
  try {
    const bmp = await createImageBitmap(file);
    return pickBest(await detector.detect(bmp));
  } catch (e) { return null; }
}
function applyDetected(found) {
  const r = B.fromDetected(found.rawValue, found.format);
  $('#ed-number').value = r.value;
  const hint = C.findStore($('#ed-store').value)?.format;
  $('#ed-format').value = B.detect(r.value, hint).format === r.format ? 'auto' : r.format;
  updateEditor();
  if (r.note) toast(r.note);
  if (navigator.vibrate) navigator.vibrate(40);
}
$('#ed-detect-file').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !detector) return;
  const found = await detectIn(file);
  if (found) { applyDetected(found); toast('Barcode read from the photo'); }
  else $('#ed-msg').innerHTML = '<div class="msg err">No barcode found in that photo. Try a sharper photo taken closer, or type the number.</div>';
});

let stream = null, scanTimer = null;
$('#ed-scan').onclick = async () => {
  if (!detector || !canCamera) return;
  const msg = $('#scan-msg'), video = $('#scan-video');
  msg.textContent = 'Starting the camera…';
  openDialog($('#scan-dlg'));
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (!$('#scan-dlg').open) { stopCamera(); return; }
    video.srcObject = stream;
    await video.play();
    msg.textContent = 'Point the camera at the barcode on the card.';
    const tick = async () => {
      if (!stream) return;
      let found = null;
      try { if (video.readyState >= 2) found = pickBest(await detector.detect(video)); } catch (e) {}
      if (found && stream) { applyDetected(found); closeDialogs(1); toast('Scanned. Check the number matches.'); return; }
      scanTimer = setTimeout(tick, 180);
    };
    tick();
  } catch (e) {
    stopCamera();
    msg.textContent = e?.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in the browser settings, or close this and type the number.' : "The camera couldn't start. Close this and type the number instead.";
  }
};
function stopCamera() {
  clearTimeout(scanTimer); scanTimer = null;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('#scan-video').srcObject = null;
}
$('#scan-dlg').addEventListener('close', stopCamera);

/* ---------- Pinned order ---------- */
function pinsList() { return C.arrange(cards).pinned; }
function openPins() { renderPins(); openDialog($('#pins-dlg')); }
function renderPins() {
  const pins = pinsList();
  $('#pins-list').innerHTML = pins.map((c, i) => `<li data-id="${esc(c.id)}">
    <button type="button" class="handle" aria-label="Move ${esc(c.store)}: drag, or use the up and down arrow keys">${icon('grip')}</button>
    <span class="sw-dot" style="background:${c.color}"></span>
    <span class="nm">${esc(c.store)}${c.holder ? `<small>${esc(c.holder)}</small>` : ''}</span>
    <button type="button" class="icon-btn" data-move="-1" aria-label="Move ${esc(c.store)} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
    <button type="button" class="icon-btn" data-move="1" aria-label="Move ${esc(c.store)} down" ${i === pins.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
  </li>`).join('');
}
function movePinned(id, d, focusSel) {
  if (!C.movePin(cards, id, d).length) return;
  saveCards(); render(); renderPins();
  $(`#pins-list li[data-id="${CSS.escape(id)}"] ${focusSel}`)?.focus();
}
$('#pins-list').addEventListener('click', e => {
  const b = e.target.closest('[data-move]');
  if (!b) return;
  const id = b.closest('li').dataset.id, d = +b.dataset.move;
  movePinned(id, d, `[data-move="${d}"]:not(:disabled)`);
});
$('#pins-list').addEventListener('keydown', e => {
  if (!e.target.classList.contains('handle') || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  movePinned(e.target.closest('li').dataset.id, e.key === 'ArrowUp' ? -1 : 1, '.handle');
});
// Pointer drag on the handle: the row follows the finger and swaps past each neighbour's midpoint.
$('#pins-list').addEventListener('pointerdown', e => {
  const h = e.target.closest('.handle');
  if (!h) return;
  e.preventDefault();
  const li = h.closest('li'), list = li.parentElement;
  let startY = e.clientY;
  li.classList.add('dragging');
  h.setPointerCapture(e.pointerId);
  const move = ev => {
    const prev = li.previousElementSibling, next = li.nextElementSibling;
    if (next) { const r = next.getBoundingClientRect(); if (ev.clientY > r.top + r.height / 2) { list.insertBefore(next, li); startY += r.height; } }
    if (prev) { const r = prev.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { list.insertBefore(li, prev); startY -= r.height; } }
    li.style.transform = `translateY(${ev.clientY - startY}px)`;
  };
  const up = () => {
    h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    li.style.transform = ''; li.classList.remove('dragging');
    const order = $$('li', list).map(x => byId(x.dataset.id)).filter(Boolean);
    if (C.setPinOrder(order).length) { saveCards(); render(); }
    renderPins();
  };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
});

/* ---------- Settings, theme ---------- */
async function openSettings() {
  $('#st-count').textContent = String(cards.length);
  $('#st-backup').textContent = backupInfo.last ? `${dateFmt.format(new Date(backupInfo.last))} (${ago(backupInfo.last)})` : 'Never';
  $('#st-photos').textContent = String(cards.filter(c => c.hasPhoto).length);
  syncTheme();
  openDialog($('#settings-dlg'));
}
function effectiveDark() { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
function applyTheme(choice) {
  if (choice === 'light' || choice === 'dark') { document.documentElement.dataset.theme = choice; lsSet(K.theme, choice); }
  else { delete document.documentElement.dataset.theme; lsDel(K.theme); }
  syncTheme();
}
function syncTheme() {
  const dark = effectiveDark(), b = $('#theme-btn');
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  b.setAttribute('aria-label', label); b.title = label;
  b.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  const explicit = document.documentElement.dataset.theme;
  for (const m of $$('meta[name="theme-color"]')) m.content = explicit ? (explicit === 'dark' ? '#121016' : '#f7f5fb') : (m.media.includes('dark') ? '#121016' : '#f7f5fb');
  const pref = lsGet(K.theme) || 'system';
  $$('#theme-seg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.themeChoice === pref)));
}
$('#theme-btn').onclick = () => applyTheme(effectiveDark() ? 'light' : 'dark');
$$('#theme-seg button').forEach(b => b.onclick = () => applyTheme(b.dataset.themeChoice));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTheme);

/* ---------- Backup ---------- */
const blobToDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
function dataURLToBlob(url) {
  const [head, b64] = url.split(',');
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
}
async function exportBackup() {
  if (!cards.length) { toast('No cards to back up yet.'); return; }
  const photos = {};
  try {
    for (const p of await DB.allPhotos()) if (byId(p.id)?.hasPhoto && p.blob) photos[p.id] = await blobToDataURL(p.blob);
  } catch (e) {}
  const data = C.makeBackup(cards, photos);
  const day = new Date().toLocaleDateString('sv-SE');
  const name = `loyalty-cards-backup-${day}.json`;
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  // On phones the share sheet ("Save to Files", Drive…) is friendlier than a download.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Loyalty Cards backup' }); }
    catch (e) { if (e.name === 'AbortError') return; download(blob, name); }
  } else download(blob, name);
  backupInfo.last = new Date().toISOString(); backupInfo.snooze = null;
  saveBackupInfo();
  render();
  if ($('#settings-dlg').open) $('#st-backup').textContent = `${dateFmt.format(new Date())} (today)`;
  toast(`Backup saved: ${plural(cards.length, 'card')}${Object.keys(photos).length ? `, ${plural(Object.keys(photos).length, 'photo')}` : ''}.`);
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

let pendingImport = null;
$('#import-file').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 60 * 1024 * 1024) throw new Error('That file is too big for a backup.');
    let obj;
    try { obj = JSON.parse(await file.text()); } catch (err) { throw new Error("Not a backup file (invalid JSON)."); }
    pendingImport = C.readBackup(obj);
    if (!pendingImport.cards.length) throw new Error('That backup has no cards.');
    $('input[name="import-mode"][value="merge"]').checked = true;
    renderImport();
    openDialog($('#import-dlg'));
  } catch (err) { toast(err.message); }
});
const importMode = () => $('input[name="import-mode"]:checked').value;
function renderImport() {
  if (!pendingImport) return;
  const mode = importMode();
  const plan = C.planImport(cards, pendingImport.cards, mode);
  const n = s => plan.rows.filter(r => r.status === s).length;
  const photos = Object.keys(pendingImport.photos).length;
  $('#import-summary').textContent = mode === 'replace'
    ? `The file has ${plural(pendingImport.cards.length, 'card')}${photos ? ` and ${plural(photos, 'photo')}` : ''}. ${cards.length ? `The ${plural(cards.length, 'card')} on this device will be deleted.` : ''}`
    : `The file has ${plural(pendingImport.cards.length, 'card')}${photos ? ` and ${plural(photos, 'photo')}` : ''}: ${n('new')} new, ${n('updated')} updated, ${n('same')} already here.`;
  $('#import-list').innerHTML = plan.rows.slice(0, 200).map(r => `<li><span>${esc(r.card.store)}${r.card.holder ? ` · ${esc(r.card.holder)}` : ''}</span><span class="st ${r.status === 'updated' ? 'upd' : r.status === 'same' ? 'same' : ''}">${r.status === 'same' ? 'Same' : r.status === 'updated' ? 'Update' : 'New'}</span></li>`).join('');
  const errs = pendingImport.errors;
  $('#import-errs').hidden = !errs.length;
  $('#import-errs').innerHTML = errs.slice(0, 10).map(x => `<li>${esc(x)}</li>`).join('');
  $('#replace-note').textContent = cards.length ? `Delete the ${plural(cards.length, 'card')} on this device and use only the ones in the file.` : 'Use only the cards in the file.';
  $('#import-go').textContent = mode === 'replace' ? 'Replace' : n('new') + n('updated') ? `Import ${n('new') + n('updated')}` : 'Nothing new';
  $('#import-go').disabled = mode === 'merge' && !(n('new') + n('updated'));
}
$$('input[name="import-mode"]').forEach(r => r.addEventListener('change', renderImport));
$('#import-go').onclick = async () => {
  if (!pendingImport) return;
  const mode = importMode();
  if (mode === 'replace' && cards.length && !(await confirmBox('Replace all cards?', `This deletes the ${plural(cards.length, 'card')} on this device and keeps only the ${plural(pendingImport.cards.length, 'card')} from the file.`, 'Replace', true))) return;
  const plan = C.planImport(cards, pendingImport.cards, mode);
  const photos = pendingImport.photos;
  try {
    if (mode === 'replace') await DB.clearPhotos();
    for (const r of plan.rows) {
      if (r.status === 'same') continue;
      if (photos[r.card.id]) await DB.putPhoto(r.card.id, dataURLToBlob(photos[r.card.id]));
      else if (mode === 'merge') await DB.delPhoto(r.card.id);
    }
  } catch (e) { plan.result.forEach(c => { if (photos[c.id]) c.hasPhoto = false; }); toast("Photos couldn't be stored; imported without them."); }
  cards = plan.result.map(C.normalizeCard).filter(Boolean);
  saveCards();
  const changed = plan.rows.filter(r => r.status !== 'same').length;
  pendingImport = null;
  closeDialogs(stack.length);
  render();
  toast(mode === 'replace' ? `Restored ${plural(cards.length, 'card')}.` : `Imported ${plural(changed, 'card')}.`);
};

async function wipeAll() {
  if (!cards.length) { toast('There are no cards to delete.'); return; }
  const synced = !!window.TunaSync?.status?.('loyalty-cards')?.connected;
  if (!(await confirmBox('Delete all cards?', `This removes all ${plural(cards.length, 'card')} and their photos from this device${synced ? ' and from the Google Drive copy (sync is on)' : ''}. You can undo it for 5 seconds; after that only a backup file can bring them back.`, 'Delete all', true))) return;
  const snapshot = cards, photos = await DB.allPhotos().catch(() => []);
  cards = [];
  saveCards();
  await DB.clearPhotos().catch(() => {});
  syncChanged();
  closeDialogs(stack.length);
  render();
  toast('All cards deleted', {
    undo: async () => {
      cards = snapshot; saveCards();
      for (const p of photos) await DB.putPhoto(p.id, p.blob).catch(() => {});
      syncChanged();
      render(); toast('Cards restored');
    },
  });
}

/* ---------- Drive sync (Tuna Sync) ----------
   Synced: the cards (as in the backup file, pins and order included) and each card photo as a Blob.
   Tuna Sync stores every Blob once in Drive, keyed by its SHA-256, so editing a card uploads only the
   small JSON. Open counts (uses, lastUsed) stay on each device. */
async function syncExport() {
  const photos = {};
  for (const p of await DB.allPhotos()) if (p.blob && byId(p.id)?.hasPhoto) photos[p.id] = p.blob;
  return { app: C.BACKUP_APP, version: 1, cards: cards.map(({ uses, lastUsed, ...c }) => ({ ...c, hasPhoto: !!photos[c.id] })), photos };
}
async function syncImport(d) {
  const src = d && typeof d === 'object' ? d : { app: C.BACKUP_APP, cards: [] };
  const read = C.readBackup({ ...src, cards: Array.isArray(src.cards) ? src.cards.map(({ photo, ...c }) => c) : src.cards }); // throws on a foreign file: local data stays
  const blobs = src.photos && typeof src.photos === 'object' ? src.photos : {};
  const mine = new Map(cards.map(c => [c.id, c]));
  const next = read.cards.map(c => ({ ...c, hasPhoto: blobs[c.id] instanceof Blob, uses: mine.get(c.id)?.uses || 0, lastUsed: mine.get(c.id)?.lastUsed || null }));
  for (const p of await DB.allPhotos()) if (!(blobs[p.id] instanceof Blob)) await DB.delPhoto(p.id);
  for (const c of next) if (c.hasPhoto) await DB.putPhoto(c.id, blobs[c.id]);
  cards = next;
  saveCards(false);
  // Dialogs showing the old copy close; the till view stays open on the same card when it still exists.
  pendingImport = null;
  const keep = $('#show-dlg').open && showing ? byId(showing.id) : null;
  const above = keep ? stack.length - stack.indexOf($('#show-dlg')) - 1 : stack.length;
  if (above > 0) closeDialogs(above);
  if (keep) {
    showing = keep; showPhotoMode = false;
    $('#show-title').textContent = keep.store; $('#show-sub').textContent = keep.holder || C.visibleFormat(keep);
    $('#show-stripe').style.background = keep.color; $('#show-photo-btn').hidden = !keep.hasPhoto; syncPinBtn(); drawCode();
  }
  render();
  if (cards.some(c => c.format === 'qr')) loadQR().catch(() => {});
}
function registerSync() {
  const ts = window.TunaSync;
  if (!ts || !ts.register) return; // the shared script didn't load (offline first visit, blocked): the app works as before
  ts.register({
    app: 'loyalty-cards', title: 'Loyalty Cards', schemaVersion: 1,
    exportData: syncExport,
    importData: syncImport,
    isEmpty: d => !d || !Array.isArray(d.cards) || d.cards.length === 0,
    summarize: d => {
      const n = Array.isArray(d.cards) ? d.cards.length : 0, ph = d.photos ? Object.keys(d.photos).length : 0;
      return `${plural(n, 'card')}${ph ? ` · ${plural(ph, 'photo')}` : ''}`;
    },
  });
}

/* ---------- Start ---------- */
function init() {
  fillFormatSelect();
  load();
  syncTheme();
  try { localStorage.setItem('loyalty-cards-probe', '1'); localStorage.removeItem('loyalty-cards-probe'); }
  catch (e) { $('#storage-banner-text').textContent = "This browser isn't letting the app save (private mode?). Cards added here won't be kept."; $('#storage-banner').hidden = false; }
  if (!('wakeLock' in navigator)) $('#wake-note').textContent = ' where the browser allows it (keep the screen on yourself otherwise)';
  $('#scan-note').textContent = 'On iPhone, type the number from the card: camera scanning needs a browser with barcode detection, such as Chrome on Android.';
  render();
  initScanning();
  const params = new URLSearchParams(location.search);
  const cardParam = params.get('card'), add = params.has('add');
  history.replaceState({ depth: 0 }, '', cardParam || add ? location.pathname : location.href);
  if (cardParam) {
    const c = cardParam === 'top' ? C.topCard(cards) : byId(cardParam);
    if (c) openShow(c); else toast(cards.length ? "That card isn't on this device." : 'Add a card first.');
  } else if (add) openEditor();
  if (cards.some(c => c.format === 'qr')) loadQR().catch(() => {});
  else setTimeout(() => loadQR().catch(() => {}), 1500);
  registerSync();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
init();

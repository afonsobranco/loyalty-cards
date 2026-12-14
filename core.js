/* Loyalty Cards: pure logic (no DOM), shared by the app and the Node tests. */
import { FORMATS, validate, detect } from './barcode.js';

/* Common Portuguese stores: names and suggested colours only (no logos). Formats are the usual ones;
   the number itself decides when it is a valid EAN/UPC, and every value can be changed. */
export const KNOWN_STORES = [
  { name: 'Continente', color: '#e30613', format: 'ean13' },
  { name: 'Pingo Doce', color: '#3a8f3c', format: 'ean13' },
  { name: 'Lidl', color: '#0050aa', format: 'qr' },
  { name: 'Auchan', color: '#e2001a', format: 'ean13' },
  { name: 'Intermarché', color: '#d71920', format: 'ean13' },
  { name: 'Mercadona', color: '#00843d', format: 'ean13' },
  { name: 'Minipreço', color: '#e3001b', format: 'ean13' },
  { name: 'El Corte Inglés', color: '#00833e', format: 'ean13' },
  { name: 'Decathlon', color: '#0082c3', format: 'ean13' },
  { name: 'IKEA Family', color: '#0058a3', format: 'code128' },
  { name: 'Leroy Merlin', color: '#78be20', format: 'ean13' },
  { name: 'Worten', color: '#e30613', format: 'ean13' },
  { name: 'FNAC', color: '#e1a925', format: 'ean13' },
  { name: 'Radio Popular', color: '#e2231a', format: 'ean13' },
  { name: 'Galp', color: '#f26a1b', format: 'ean13' },
  { name: 'Repsol', color: '#ff8200', format: 'ean13' },
  { name: 'BP', color: '#007f00', format: 'ean13' },
  { name: 'Prozis', color: '#111827', format: 'code128' },
  { name: 'Sephora', color: '#1a1a1a', format: 'ean13' },
  { name: 'Douglas', color: '#2f9d95', format: 'ean13' },
  { name: 'Wells', color: '#e5007e', format: 'ean13' },
  { name: 'Primor', color: '#c8a2c8', format: 'ean13' },
  { name: 'Celeiro', color: '#5c8f2f', format: 'ean13' },
  { name: 'Sport Zone', color: '#ffd100', format: 'ean13' },
  { name: 'Staples', color: '#cc0000', format: 'ean13' },
];
export const DEFAULT_COLOR = '#7e22ce';
const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export function findStore(name) {
  const f = fold(name);
  if (!f) return null;
  return KNOWN_STORES.find(s => fold(s.name) === f) || KNOWN_STORES.find(s => f.length >= 4 && fold(s.name).startsWith(f)) || null;
}

/* ---------- Colours ---------- */
export const isHex = c => /^#[0-9a-f]{6}$/i.test(String(c || ''));
function lum(hex) {
  const ch = i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}
/* White or near-black text, whichever contrasts more with the card colour. */
export function inkOn(hex) {
  if (!isHex(hex)) return '#ffffff';
  const L = lum(hex), onWhite = 1.05 / (L + 0.05), onDark = (L + 0.05) / 0.0556;
  return onWhite >= 3.2 || onWhite >= onDark ? '#ffffff' : '#111111';
}
export function initials(name) {
  const w = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[1][0]).toUpperCase();
}

/* ---------- Cards ---------- */
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const isoOrNull = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/* Cleans a card from storage or a backup. Returns null when it can't be used. */
export function normalizeCard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const store = str(raw.store, 60);
  const number = str(raw.number, 1200);
  if (!store || !number) return null;
  let format = FORMATS[raw.format] ? raw.format : detect(number).format;
  if (!validate(number, format).ok) format = detect(number).format;
  if (!validate(number, format).ok) format = 'qr';
  const now = new Date().toISOString();
  return {
    id: str(raw.id, 40) || uid(),
    store,
    number: validate(number, format).value,
    format,
    formatAuto: raw.formatAuto !== false,
    color: isHex(raw.color) ? raw.color.toLowerCase() : DEFAULT_COLOR,
    holder: str(raw.holder, 60),
    notes: str(raw.notes, 1000),
    pinned: !!raw.pinned,
    pinOrder: Number.isFinite(+raw.pinOrder) ? +raw.pinOrder : 0,
    uses: Number.isInteger(+raw.uses) && +raw.uses >= 0 ? +raw.uses : 0,
    lastUsed: isoOrNull(raw.lastUsed),
    created: isoOrNull(raw.created) || now,
    updated: isoOrNull(raw.updated) || isoOrNull(raw.created) || now,
    hasPhoto: !!raw.hasPhoto,
  };
}

/* ---------- Ordering and search ---------- */
const coll = new Intl.Collator('pt-PT', { sensitivity: 'base', numeric: true });
const byName = (a, b) => coll.compare(a.store, b.store) || coll.compare(a.holder, b.holder);
const byUse = (a, b) => b.uses - a.uses || (b.lastUsed || '').localeCompare(a.lastUsed || '') || byName(a, b);
export function matches(card, q) {
  const f = fold(q);
  if (!f) return true;
  const digits = f.replace(/\s/g, '');
  const hay = fold([card.store, card.holder, card.notes, FORMATS[card.format]?.label].join(' '));
  return f.split(/\s+/).every(t => hay.includes(t)) || (/^\d{2,}$/.test(digits) && card.number.replace(/\s/g, '').includes(digits));
}
/* Pinned cards first in their own order, then the rest by use (or A–Z). */
export function arrange(cards, { sort = 'used', q = '' } = {}) {
  const list = cards.filter(c => matches(c, q));
  const pinned = list.filter(c => c.pinned).sort((a, b) => a.pinOrder - b.pinOrder || byName(a, b));
  const rest = list.filter(c => !c.pinned).sort(sort === 'az' ? byName : byUse);
  return { pinned, rest };
}
export const nextPinOrder = cards => cards.reduce((m, c) => (c.pinned ? Math.max(m, c.pinOrder) : m), -1) + 1;
/* Moves a pinned card up (-1) or down (+1), renumbering pins 0..n-1. Returns the cards it changed. */
export function movePin(cards, id, delta) {
  const pins = cards.filter(c => c.pinned).sort((a, b) => a.pinOrder - b.pinOrder || byName(a, b));
  const i = pins.findIndex(c => c.id === id), j = i + delta;
  if (i < 0 || j < 0 || j >= pins.length) return [];
  [pins[i], pins[j]] = [pins[j], pins[i]];
  return setPinOrder(pins);
}
export function setPinOrder(orderedPins) {
  const changed = [];
  orderedPins.forEach((c, k) => { if (c.pinOrder !== k) { c.pinOrder = k; changed.push(c); } });
  return changed;
}
/* "top" deep link: the first card in the default order. */
export const topCard = cards => { const { pinned, rest } = arrange(cards); return pinned[0] || rest[0] || null; };

/* ---------- Backup ---------- */
export const BACKUP_APP = 'loyalty-cards';
export function makeBackup(cards, photos /* {id: dataURL} */) {
  return {
    app: BACKUP_APP, version: 1, exported: new Date().toISOString(),
    cards: cards.map(c => ({ ...c, photo: photos[c.id] || undefined })),
  };
}
/* Reads a backup object. Returns { cards, photos, errors } or throws with a friendly message. */
export function readBackup(obj) {
  if (!obj || typeof obj !== 'object' || obj.app !== BACKUP_APP || !Array.isArray(obj.cards)) throw new Error("This isn't a Loyalty Cards backup file.");
  const cards = [], photos = {}, errors = [];
  const seen = new Set();
  obj.cards.forEach((raw, i) => {
    const c = normalizeCard(raw);
    if (!c) { errors.push(`Card ${i + 1} has no store or number and was skipped.`); return; }
    if (seen.has(c.id)) c.id = uid();
    seen.add(c.id);
    const p = raw.photo;
    if (typeof p === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p)) { photos[c.id] = p; c.hasPhoto = true; }
    else c.hasPhoto = false;
    cards.push(c);
  });
  return { cards, photos, errors };
}
/* Plans an import. merge: incoming cards are added, or replace the same card when they were edited
   more recently (open counts are kept at the higher value). replace: the file becomes the whole list. */
export function planImport(existing, incoming, mode) {
  if (mode === 'replace') return { result: incoming.map(c => ({ ...c })), rows: incoming.map(c => ({ card: c, status: 'new' })), removed: existing.length };
  const byId = new Map(existing.map(c => [c.id, c]));
  const result = existing.map(c => ({ ...c }));
  const idx = new Map(result.map((c, i) => [c.id, i]));
  const rows = [];
  let pinBase = nextPinOrder(existing);
  for (const inc of incoming) {
    const cur = byId.get(inc.id);
    if (!cur) {
      const c = { ...inc };
      if (c.pinned) c.pinOrder = pinBase++;
      result.push(c); rows.push({ card: c, status: 'new' });
    } else if (inc.updated > cur.updated) {
      const c = { ...inc, uses: Math.max(cur.uses, inc.uses), pinOrder: cur.pinned && inc.pinned ? cur.pinOrder : inc.pinned ? pinBase++ : inc.pinOrder };
      result[idx.get(inc.id)] = c; rows.push({ card: c, status: 'updated' });
    } else rows.push({ card: cur, status: 'same' });
  }
  return { result, rows, removed: 0 };
}

/* ---------- Backup reminder ---------- */
export const DAY = 864e5;
/* Days since the last backup when a reminder is due (30+ days, or never backed up with 3+ cards
   and the first one added a week ago). Snoozing hides it for 14 days. Returns null when not due. */
export function backupDue({ last, snooze }, cards, now = Date.now()) {
  if (!cards.length) return null;
  if (snooze && now - Date.parse(snooze) < 14 * DAY) return null;
  if (last) { const d = Math.floor((now - Date.parse(last)) / DAY); return d >= 30 ? d : null; }
  const oldest = Math.min(...cards.map(c => Date.parse(c.created)));
  return cards.length >= 3 && now - oldest >= 7 * DAY ? -1 : null;
}

/* ---------- Add / edit form ---------- */
/* Checks the whole form at once, so every problem can be shown under its own field on submit.
   Returns { ok, errors: { store?, number? }, value } where value is the cleaned-up number. */
export function checkCard({ store, number, format }) {
  const errors = {};
  if (!String(store ?? '').trim()) errors.store = 'Enter the store name.';
  const v = validate(String(number ?? '').trim(), format);
  if (!v.ok) errors.number = v.error;
  return { ok: !Object.keys(errors).length, errors, value: v.value };
}
/* The barcode type is only worth showing when the person picked it: a type detected from the number
   (the default) is noise, "Code 128" on every card. */
export function visibleFormat(card) {
  return card && card.formatAuto === false && FORMATS[card.format] ? FORMATS[card.format].label : '';
}

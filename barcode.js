/* Barcode encoders, format detection, check-digit validation and SVG rendering.
   Pure functions, no DOM: shared by the app and the Node tests.
   1D encoders (EAN-13, EAN-8, UPC-A, Code 128, Code 39, ITF) are written here.
   QR uses the pinned qrcode-generator library; the app passes it in with setQRLib(). */

export const FORMATS = {
  ean13: { label: 'EAN-13', kind: '1d', hint: '13 digits (supermarkets, most store cards)' },
  ean8: { label: 'EAN-8', kind: '1d', hint: '8 digits' },
  upca: { label: 'UPC-A', kind: '1d', hint: '12 digits' },
  code128: { label: 'Code 128', kind: '1d', hint: 'Letters and digits, any length' },
  code39: { label: 'Code 39', kind: '1d', hint: 'Capital letters, digits and - . $ / + % space' },
  itf: { label: 'ITF', kind: '1d', hint: 'Interleaved 2 of 5: an even number of digits' },
  qr: { label: 'QR code', kind: '2d', hint: 'Square code, any text' },
};
export const FORMAT_IDS = Object.keys(FORMATS);

/* ---------- GTIN check digit (EAN-8, UPC-A, EAN-13, ITF-14) ---------- */
export function gtinCheckDigit(body) {
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += Number(body[i]) * w;
  return (10 - (sum % 10)) % 10;
}
export const gtinValid = s => /^\d{8,14}$/.test(s) && gtinCheckDigit(s.slice(0, -1)) === Number(s.at(-1));

/* ---------- Normalisation ---------- */
const NUMERIC = new Set(['ean13', 'ean8', 'upca', 'itf']);
const C39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
const isDigitsSpaced = s => /^[\d\s]+$/.test(s) && /\d/.test(s);

/* What gets stored and encoded for a format: numeric formats lose spaces and dashes,
   Code 39 is upper-cased, a spaced-out all-digit number loses its spaces everywhere. */
export function normalize(value, format) {
  let s = String(value ?? '').trim();
  if (NUMERIC.has(format)) return s.replace(/[\s-]/g, '');
  if (isDigitsSpaced(s)) s = s.replace(/\s/g, '');
  if (format === 'code39') s = s.toUpperCase();
  return s;
}

/* ---------- Validation ----------
   Returns { ok, value, error?, warning?, fix? }. ok=false means it cannot be rendered in that format.
   A warning means it renders, but something looks wrong (usually a check digit). fix is a suggested value. */
export function validate(value, format) {
  const v = normalize(value, format);
  const res = { ok: true, value: v };
  if (!v) return { ok: false, value: v, error: 'Enter the card number.' };
  const gtin = (len, name) => {
    if (!/^\d+$/.test(v)) return { ok: false, value: v, error: `${name} uses digits only.` };
    if (v.length === len - 1) {
      const c = gtinCheckDigit(v);
      return { ok: false, value: v, error: `${name} needs ${len} digits. With its check digit this would be ${v}${c}.`, fix: v + c };
    }
    if (v.length !== len) return { ok: false, value: v, error: `${name} needs exactly ${len} digits (this has ${v.length}).` };
    const c = gtinCheckDigit(v.slice(0, -1));
    if (c !== Number(v.at(-1))) return { ...res, warning: `The last digit should be ${c} for a valid ${name}. Check the number on the card.`, expected: c };
    return res;
  };
  switch (format) {
    case 'ean13': return gtin(13, 'EAN-13');
    case 'ean8': return gtin(8, 'EAN-8');
    case 'upca': return gtin(12, 'UPC-A');
    case 'itf': {
      if (!/^\d+$/.test(v)) return { ok: false, value: v, error: 'ITF uses digits only.' };
      if (v.length % 2) return { ok: false, value: v, error: 'ITF needs an even number of digits.', fix: '0' + v };
      if (v.length === 14 && !gtinValid(v)) return { ...res, warning: `The last digit should be ${gtinCheckDigit(v.slice(0, -1))} for a valid ITF-14. Check the number.` };
      return res;
    }
    case 'code39': {
      const bad = [...v].filter(ch => !C39_CHARS.includes(ch));
      if (bad.length) return { ok: false, value: v, error: `Code 39 can't hold ${[...new Set(bad)].map(c => `"${c}"`).join(', ')}.` };
      if (v.length > 60) return { ok: false, value: v, error: 'Too long for Code 39.' };
      return res;
    }
    case 'code128': {
      if ([...v].some(ch => ch.charCodeAt(0) > 127)) return { ok: false, value: v, error: 'Code 128 holds plain ASCII only. Use QR for accents or symbols.' };
      if (v.length > 80) return { ok: false, value: v, error: 'Too long for Code 128. Use QR.' };
      return res;
    }
    case 'qr': {
      if (new TextEncoder().encode(v).length > 1200) return { ok: false, value: v, error: 'Too long for a QR code here.' };
      return res;
    }
  }
  return { ok: false, value: v, error: 'Unknown format.' };
}

/* ---------- Auto-detection ----------
   Valid GTIN lengths win (strong signal). Otherwise the store's typical format if the number fits it,
   then Code 128 for short plain text, QR for anything else. A 13/8/12-digit number with a wrong
   check digit falls back to Code 128 and carries a warning. */
export function detect(value, hint) {
  const raw = String(value ?? '').trim();
  if (!raw) return { format: hint && FORMATS[hint] ? hint : 'ean13', reason: 'empty' };
  const fits = f => { const r = validate(raw, f); return r.ok && !r.warning; };
  if (isDigitsSpaced(raw)) {
    const d = raw.replace(/\s/g, '');
    if (d.length === 13 && gtinValid(d)) return { format: 'ean13', reason: 'check digit matches' };
    if (d.length === 8 && gtinValid(d)) return { format: 'ean8', reason: 'check digit matches' };
    if (d.length === 12 && gtinValid(d)) return { format: 'upca', reason: 'check digit matches' };
    if (d.length === 14 && gtinValid(d)) return { format: 'itf', reason: 'check digit matches' };
    if (hint && hint !== 'ean13' && hint !== 'ean8' && hint !== 'upca' && fits(hint)) return { format: hint, reason: 'usual format for this store' };
    const named = { 13: ['EAN-13', 'ean13'], 8: ['EAN-8', 'ean8'], 12: ['UPC-A', 'upca'] }[d.length];
    if (named) {
      const c = gtinCheckDigit(d.slice(0, -1));
      return { format: 'code128', reason: `${d.length} digits but not a valid ${named[0]}`,
        warning: `This looks like an ${named[0]} number, but its last digit should be ${c}. Check the number, or keep it as Code 128.`, suspect: named[1] };
    }
    return { format: 'code128', reason: `${d.length} digits` };
  }
  if (hint && fits(hint)) return { format: hint, reason: 'usual format for this store' };
  if (fits('code128') && raw.length <= 40) return { format: 'code128', reason: 'letters and digits' };
  return { format: 'qr', reason: 'long or special text' };
}

/* ---------- EAN / UPC ---------- */
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_R = EAN_L.map(s => s.replace(/./g, c => (c === '0' ? '1' : '0')));
const EAN_G = EAN_R.map(s => [...s].reverse().join(''));
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
export const EAN_TABLES = { L: EAN_L, R: EAN_R, G: EAN_G, PARITY: EAN_PARITY };

export function encodeEAN13(d) {
  const par = EAN_PARITY[+d[0]];
  let m = '101';
  for (let i = 1; i <= 6; i++) m += (par[i - 1] === 'L' ? EAN_L : EAN_G)[+d[i]];
  m += '01010';
  for (let i = 7; i <= 12; i++) m += EAN_R[+d[i]];
  return m + '101';
}
export function encodeEAN8(d) {
  let m = '101';
  for (let i = 0; i < 4; i++) m += EAN_L[+d[i]];
  m += '01010';
  for (let i = 4; i < 8; i++) m += EAN_R[+d[i]];
  return m + '101';
}

/* ---------- Code 128 ---------- */
// Bar/space widths for values 0-106 (103-105 are Start A/B/C, 106 is Stop).
export const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ');
const widthsToModules = w => [...w].map((n, i) => (i % 2 ? '0' : '1').repeat(+n)).join('');

/* Picks code sets A/B/C to keep the symbol short: C for runs of digits (4+ at the ends, 6+ in the middle),
   B for printable text, A only for control characters. Returns the symbol values without the check value. */
export function code128Values(s) {
  const digitRun = i => { let n = 0; while (i + n < s.length && s[i + n] >= '0' && s[i + n] <= '9') n++; return n; };
  const isCtl = ch => ch.charCodeAt(0) < 32;
  const isLower = ch => ch.charCodeAt(0) >= 96;
  const vals = [];
  let set, i = 0;
  const first = digitRun(0);
  if (first === s.length && first >= 2 && first % 2 === 0) set = 'C';
  else if (first >= 4) set = 'C';
  else {
    const ctl = [...s].findIndex(isCtl), low = [...s].findIndex(isLower);
    set = ctl >= 0 && (low < 0 || ctl < low) ? 'A' : 'B';
  }
  vals.push({ A: 103, B: 104, C: 105 }[set]);
  const charVal = (ch, st) => { const c = ch.charCodeAt(0); return st === 'A' ? (c < 32 ? c + 64 : c - 32) : c - 32; };
  while (i < s.length) {
    if (set === 'C') {
      if (digitRun(i) >= 2) { vals.push(+s.slice(i, i + 2)); i += 2; continue; }
      const ch = s[i];
      set = isCtl(ch) ? 'A' : 'B';
      vals.push(set === 'A' ? 101 : 100);
      continue;
    }
    const run = digitRun(i);
    if ((run >= 4 && i + run === s.length) || run >= 6) {
      if (run % 2) { vals.push(charVal(s[i], set)); i++; }
      vals.push(99); set = 'C';
      continue;
    }
    const ch = s[i];
    if (set === 'B' && isCtl(ch)) { vals.push(101); set = 'A'; continue; }
    if (set === 'A' && isLower(ch)) { vals.push(100); set = 'B'; continue; }
    vals.push(charVal(ch, set)); i++;
  }
  return vals;
}
export const code128Check = vals => vals.reduce((sum, v, i) => sum + v * (i || 1), 0) % 103;
export function encodeCode128(s) {
  const vals = code128Values(s);
  vals.push(code128Check(vals), 106);
  return vals.map(v => widthsToModules(C128[v])).join('');
}

/* ---------- Code 39 (wide:narrow = 3:1, narrow gap between characters, no check character) ---------- */
export const C39 = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
  G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww',
  O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw',
  W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn',
  '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn',
};
export function encodeCode39(s) {
  return ['*', ...s, '*'].map(ch => [...C39[ch]].map((e, i) => (i % 2 ? '0' : '1').repeat(e === 'w' ? 3 : 1)).join('')).join('0');
}

/* ---------- ITF, Interleaved 2 of 5 (wide:narrow = 3:1) ---------- */
export const ITF = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn'];
export function encodeITF(d) {
  const w = e => (e === 'w' ? 3 : 1);
  let m = '1010';
  for (let i = 0; i < d.length; i += 2) {
    const a = ITF[+d[i]], b = ITF[+d[i + 1]];
    for (let k = 0; k < 5; k++) m += '1'.repeat(w(a[k])) + '0'.repeat(w(b[k]));
  }
  return m + '111' + '0' + '1';
}

/* ---------- QR (via the pinned library) ---------- */
let qrLib = null;
export function setQRLib(lib) {
  qrLib = lib;
  if (lib && lib.stringToBytesFuncs && lib.stringToBytesFuncs['UTF-8']) lib.stringToBytes = lib.stringToBytesFuncs['UTF-8'];
}
export const hasQR = () => !!qrLib;

/* ---------- Encode ----------
   1D: { kind: '1d', modules: '1011…', quiet: [left, right] } in module units.
   2D: { kind: '2d', size, dark: Uint8Array(size*size) }. Throws when invalid. */
export function encode(value, format) {
  const r = validate(value, format);
  if (!r.ok) throw new Error(r.error);
  const v = r.value;
  switch (format) {
    case 'ean13': return { kind: '1d', modules: encodeEAN13(v), quiet: [11, 7] };
    case 'upca': return { kind: '1d', modules: encodeEAN13('0' + v), quiet: [9, 9] };
    case 'ean8': return { kind: '1d', modules: encodeEAN8(v), quiet: [7, 7] };
    case 'code128': return { kind: '1d', modules: encodeCode128(v), quiet: [10, 10] };
    case 'code39': return { kind: '1d', modules: encodeCode39(v), quiet: [10, 10] };
    case 'itf': return { kind: '1d', modules: encodeITF(v), quiet: [10, 10] };
    case 'qr': {
      if (!qrLib) throw new Error('The QR encoder is still loading.');
      const q = qrLib(0, 'M');
      q.addData(v, 'Byte');
      q.make();
      const n = q.getModuleCount();
      const dark = new Uint8Array(n * n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) dark[y * n + x] = q.isDark(y, x) ? 1 : 0;
      return { kind: '2d', size: n, dark };
    }
  }
  throw new Error('Unknown format');
}

/* ---------- SVG ----------
   Black modules on white, crispEdges, quiet zones included. viewBox is in module units, so the caller
   sizes it (the till view picks a whole number of device pixels per module). */
export function toSVG(enc, { height, label = 'Barcode', quiet } = {}) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  if (enc.kind === '2d') {
    const q = 4, n = enc.size, W = n + 2 * q;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n;) {
        if (!enc.dark[y * n + x]) { x++; continue; }
        let w = 1; while (x + w < n && enc.dark[y * n + x + w]) w++;
        d += `M${x + q} ${y + q}h${w}v1h-${w}z`;
        x += w;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}"><rect width="${W}" height="${W}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
  }
  const [ql, qr] = Array.isArray(quiet) ? quiet : enc.quiet, m = enc.modules, W = ql + m.length + qr;
  const H = height || Math.max(24, Math.round(W * 0.32));
  let d = '';
  for (let i = 0; i < m.length;) {
    if (m[i] !== '1') { i++; continue; }
    let w = 1; while (m[i + w] === '1') w++;
    d += `M${i + ql} 0h${w}v${H}h-${w}z`;
    i += w;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}"><rect width="${W}" height="${H}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}
export const totalModules = (enc, quiet) => (enc.kind === '2d' ? enc.size + 8 : (Array.isArray(quiet) ? quiet[0] + quiet[1] : enc.quiet[0] + enc.quiet[1]) + enc.modules.length);

/* ---------- Human-readable number ---------- */
export function groupNumber(v, format) {
  if (format === 'ean13' && /^\d{13}$/.test(v)) return `${v[0]} ${v.slice(1, 7)} ${v.slice(7)}`;
  if (format === 'ean8' && /^\d{8}$/.test(v)) return `${v.slice(0, 4)} ${v.slice(4)}`;
  if (format === 'upca' && /^\d{12}$/.test(v)) return `${v[0]} ${v.slice(1, 6)} ${v.slice(6, 11)} ${v[11]}`;
  if (/^\d{9,}$/.test(v)) return v.replace(/(\d{4})(?=\d)/g, '$1 ');
  return v;
}

/* ---------- Scanner results (BarcodeDetector format names) ---------- */
// UPC-E (8 digits, number system 0/1) expands to UPC-A, which every till reads.
export function upceToUpca(e) {
  if (!/^[01]\d{7}$/.test(e)) return null;
  const ns = e[0], d = e.slice(1, 7), chk = e[7];
  const last = +d[5];
  let body;
  if (last <= 2) body = d[0] + d[1] + d[5] + '0000' + d[2] + d[3] + d[4];
  else if (last === 3) body = d[0] + d[1] + d[2] + '00000' + d[3] + d[4];
  else if (last === 4) body = d[0] + d[1] + d[2] + d[3] + '00000' + d[4];
  else body = d.slice(0, 5) + '0000' + d[5];
  return ns + body + chk;
}
export function fromDetected(rawValue, detFormat) {
  const v = String(rawValue ?? '').trim();
  const map = { ean_13: 'ean13', ean_8: 'ean8', upc_a: 'upca', code_128: 'code128', code_39: 'code39', itf: 'itf', qr_code: 'qr' };
  if (map[detFormat]) {
    const f = map[detFormat];
    if (validate(v, f).ok) return { value: v, format: f };
  }
  if (detFormat === 'upc_e') { const a = upceToUpca(v); if (a) return { value: a, format: 'upca', note: 'UPC-E expanded to UPC-A.' }; }
  const f = detect(v).format;
  const name = String(detFormat || 'unknown').replace(/_/g, ' ').toUpperCase();
  return { value: v, format: f, note: map[detFormat] ? '' : `Scanned as ${name}; shown as ${FORMATS[f].label}.` };
}

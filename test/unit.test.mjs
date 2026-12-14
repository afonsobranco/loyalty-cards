// Unit tests for barcode.js and core.js. Run: node test/unit.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as B from '../barcode.js';
import * as C from '../core.js';

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; } catch (e) { fail++; console.error('✗', name, '\n ', e.message); }
}

/* ---------- Check digits ---------- */
t('GTIN check digits for published numbers', () => {
  for (const n of ['5901234123457', '4006381333931', '9780306406157', '5601234567892', '96385074', '036000291452', '15400141288763']) {
    assert.ok(B.gtinValid(n), n);
  }
  assert.equal(B.gtinCheckDigit('590123412345'), 7);
  assert.equal(B.gtinCheckDigit('9638507'), 4);
  assert.equal(B.gtinCheckDigit('03600029145'), 2);
  assert.ok(!B.gtinValid('5901234123458'));
});

/* ---------- EAN tables against the published GS1 encodation sets ---------- */
t('EAN L/G/R tables match GS1', () => {
  assert.deepEqual(B.EAN_TABLES.L, ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']);
  assert.deepEqual(B.EAN_TABLES.G, ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']);
  assert.deepEqual(B.EAN_TABLES.R, ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']);
});
t('EAN-13 5901234123457 bar pattern', () => {
  const m = B.encodeEAN13('5901234123457');
  assert.equal(m.length, 95);
  // Leading 5 → parity LGGLLG: 9(L) 0(G) 1(G) 2(L) 3(L) 4(G); right half 123457 in R.
  const expected = '101' + '0001011' + '0100111' + '0110011' + '0010011' + '0111101' + '0011101' + '01010' +
    '1100110' + '1101100' + '1000010' + '1011100' + '1001110' + '1000100' + '101';
  assert.equal(m, expected);
});
t('EAN-8 96385074 bar pattern', () => {
  const m = B.encodeEAN8('96385074');
  assert.equal(m, '101' + '0001011' + '0101111' + '0111101' + '0110111' + '01010' + '1001110' + '1110010' + '1000100' + '1011100' + '101');
});
t('UPC-A 036000291452 equals EAN-13 with a leading 0', () => {
  const e = B.encode('036000291452', 'upca');
  assert.equal(e.modules, B.encodeEAN13('0036000291452'));
  assert.equal(e.modules.slice(3, 10), '0001101'); // 0 in L
});

/* ---------- Code 128 ---------- */
t('Code 128 table: 107 symbols of 11 modules (stop 13), all distinct', () => {
  assert.equal(B.C128.length, 107);
  B.C128.slice(0, 106).forEach((w, i) => assert.equal([...w].reduce((a, b) => a + +b, 0), 11, `value ${i}`));
  assert.equal([...B.C128[106]].reduce((a, b) => a + +b, 0), 13);
  assert.equal(new Set(B.C128).size, 107);
});
t('Code 128 reference symbols (Start B, Start C, value 0, Stop)', () => {
  const mod = w => [...w].map((n, i) => (i % 2 ? '0' : '1').repeat(+n)).join('');
  assert.equal(mod(B.C128[104]), '11010010000');
  assert.equal(mod(B.C128[105]), '11010011100');
  assert.equal(mod(B.C128[103]), '11010000100');
  assert.equal(mod(B.C128[0]), '11011001100');
  assert.equal(mod(B.C128[106]), '1100011101011');
});
t('Code 128 set selection and check value', () => {
  // PJJ123C: all set B; check = (104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7) mod 103 = 55
  const v = B.code128Values('PJJ123C');
  assert.deepEqual(v, [104, 48, 42, 42, 17, 18, 19, 35]);
  assert.equal(B.code128Check(v), 55);
  // All digits, even length → Start C pairs
  assert.deepEqual(B.code128Values('123456'), [105, 12, 34, 56]);
  // Odd digit run at the start: C then switch to B for the last digit
  assert.deepEqual(B.code128Values('12345'), [105, 12, 34, 100, 21]);
  // Letters then 6 digits at the end → switch to C
  assert.deepEqual(B.code128Values('AB123456'), [104, 33, 34, 99, 12, 34, 56]);
  // Odd run at the end: one digit in B first
  assert.deepEqual(B.code128Values('AB12345'), [104, 33, 34, 17, 99, 23, 45]);
  // Lower case stays in B
  assert.deepEqual(B.code128Values('ab'), [104, 65, 66]);
  const m = B.encodeCode128('123456');
  assert.equal(m.length, 11 * 5 + 13);
  assert.ok(m.startsWith('11010011100') && m.endsWith('1100011101011'));
});

/* ---------- Code 39 ---------- */
t('Code 39 table: 44 characters, 3 wide of 9, distinct', () => {
  const entries = Object.entries(B.C39);
  assert.equal(entries.length, 44);
  for (const [ch, p] of entries) {
    assert.equal(p.length, 9, ch);
    assert.equal([...p].filter(e => e === 'w').length, 3, ch);
    const wideBars = [0, 2, 4, 6, 8].filter(i => p[i] === 'w').length;
    assert.equal(wideBars, '$/+%'.includes(ch) ? 0 : 2, `bars ${ch}`);
  }
  assert.equal(new Set(Object.values(B.C39)).size, 44);
});
t('Code 39 "*" and "A" modules', () => {
  const m = B.encodeCode39('A');
  const star = '1000101110111010', a = '1110101000101110'; // n w n n w n w n n / w n n n n w n n w at 3:1
  assert.equal(m, star.slice(0, 15) + '0' + a.slice(0, 15) + '0' + star.slice(0, 15));
});

/* ---------- ITF ---------- */
t('ITF table: 2 wide of 5, distinct', () => {
  for (const p of B.ITF) assert.equal([...p].filter(e => e === 'w').length, 2);
  assert.equal(new Set(B.ITF).size, 10);
});
t('ITF "12" modules', () => {
  // 1 = wnnnw (bars), 2 = nwnnw (spaces), interleaved
  assert.equal(B.encodeITF('12'), '1010' + '1110' + '1000' + '10' + '10' + '111000' + '111' + '0' + '1');
});

/* ---------- QR via the pinned library ---------- */
t('QR via qrcode-generator 1.4.4 (UTF-8)', () => {
  const path = process.env.QR_LIB;
  if (!path) { console.log('  (QR_LIB not set: QR unit test skipped; covered in the browser round trip)'); return; }
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(readFileSync(path, 'utf8'), ctx);
  B.setQRLib(ctx.qrcode);
  const e = B.encode('LIDL-1234-ÁÉ', 'qr');
  assert.equal(e.kind, '2d');
  assert.equal(e.size, 21 + 4 * Math.round((e.size - 21) / 4));
  // finder pattern top-left: 7x7 ring
  for (let i = 0; i < 7; i++) { assert.equal(e.dark[i], 1); assert.equal(e.dark[i * e.size], 1); }
  assert.equal(e.dark[1 * e.size + 1], 0);
  assert.match(B.toSVG(e), /^<svg[^>]+viewBox="0 0 \d+ \d+"/);
});

/* ---------- Validation and detection ---------- */
t('validate: check-digit warnings, fixes and errors', () => {
  const w = B.validate('5601234567890', 'ean13');
  assert.ok(w.ok && /should be 2/.test(w.warning));
  const f = B.validate('560123456789', 'ean13');
  assert.ok(!f.ok); assert.equal(f.fix, '5601234567892');
  assert.ok(!B.validate('56012345', 'ean13').ok);
  assert.ok(B.validate('5601 2345 6789 2', 'ean13').ok);
  assert.equal(B.validate(' 5601 2345 6789 2 ', 'ean13').value, '5601234567892');
  assert.ok(!B.validate('12345', 'itf').ok);
  assert.ok(B.validate('1234', 'itf').ok && !B.validate('1234', 'itf').warning);
  assert.ok(B.validate('15400141288760', 'itf').warning);
  assert.ok(!B.validate('abc_1', 'code39').ok);
  assert.equal(B.validate('abc-1', 'code39').value, 'ABC-1');
  assert.ok(!B.validate('Café', 'code128').ok);
  assert.ok(B.validate('Café', 'qr').ok);
  assert.ok(!B.validate('', 'qr').ok);
});
t('detect: formats from the number', () => {
  assert.equal(B.detect('5601234567892').format, 'ean13');
  assert.equal(B.detect('5601 2345 6789 2').format, 'ean13');
  assert.equal(B.detect('96385074').format, 'ean8');
  assert.equal(B.detect('036000291452').format, 'upca');
  assert.equal(B.detect('15400141288763').format, 'itf');
  const bad = B.detect('5601234567890');
  assert.equal(bad.format, 'code128'); assert.equal(bad.suspect, 'ean13'); assert.match(bad.warning, /should be 2/);
  assert.equal(B.detect('1234567890').format, 'code128');
  assert.equal(B.detect('ABC-123', 'code39').format, 'code39');
  assert.equal(B.detect('ABC-123').format, 'code128');
  assert.equal(B.detect('https://example.com/card?id=ÁÉ').format, 'qr');
  assert.equal(B.detect('X'.repeat(50)).format, 'qr');
  assert.equal(B.detect('1234567890', 'qr').format, 'qr');            // store usually QR
  assert.equal(B.detect('5601234567892', 'code128').format, 'ean13'); // valid EAN wins
});
t('fromDetected maps scanner results', () => {
  assert.deepEqual(B.fromDetected('5601234567892', 'ean_13'), { value: '5601234567892', format: 'ean13' });
  assert.equal(B.fromDetected('01234565', 'upc_e').value, '012345000065');
  assert.ok(B.gtinValid(B.fromDetected('01234565', 'upc_e').value));
  const pdf = B.fromDetected('HELLO 123', 'pdf417');
  assert.equal(pdf.format, 'code128'); assert.match(pdf.note, /PDF417/);
});
t('groupNumber', () => {
  assert.equal(B.groupNumber('5601234567892', 'ean13'), '5 601234 567892');
  assert.equal(B.groupNumber('1234567890', 'code128'), '1234 5678 90');
  assert.equal(B.groupNumber('AB-12', 'code128'), 'AB-12');
});
t('toSVG: 1D runs and quiet zones', () => {
  const e = B.encode('5601234567892', 'ean13');
  const svg = B.toSVG(e, { height: 50 });
  assert.match(svg, /viewBox="0 0 113 50"/); // 11 + 95 + 7
  assert.match(svg, /^<svg[^>]*shape-rendering="crispEdges"/);
  assert.match(svg, /M11 0h1v50h-1z/);       // first guard bar right after the left quiet zone
  assert.equal(B.totalModules(e), 113);
});

/* ---------- core.js ---------- */
const mk = (o) => C.normalizeCard({ store: 'Shop', number: '5601234567892', ...o });
t('normalizeCard cleans input', () => {
  assert.equal(C.normalizeCard({ store: '', number: '1' }), null);
  const c = mk({ format: 'bogus', color: 'red', uses: -3 });
  assert.equal(c.format, 'ean13'); assert.equal(c.color, C.DEFAULT_COLOR); assert.equal(c.uses, 0);
  assert.equal(mk({ format: 'ean8' }).format, 'ean13'); // invalid for EAN-8 → detected again
  assert.equal(mk({ number: 'abc', format: 'code39' }).number, 'ABC');
});
t('known stores and colours', () => {
  assert.equal(C.findStore('continente').color, '#e30613');
  assert.equal(C.findStore('INTERMARCHE').name, 'Intermarché');
  assert.equal(C.findStore('ikea').name, 'IKEA Family');
  assert.equal(C.findStore('xyz'), null);
  assert.equal(C.inkOn('#e30613'), '#ffffff');
  assert.equal(C.inkOn('#ffd100'), '#111111');
  assert.equal(C.inkOn('#111827'), '#ffffff');
  assert.equal(C.initials('Pingo Doce'), 'PD');
  assert.equal(C.initials('Lidl'), 'LI');
});
t('arrange: pins first in order, then most used, A–Z option, search', () => {
  const cards = [
    mk({ id: 'a', store: 'Auchan', uses: 2 }), mk({ id: 'b', store: 'Bp', uses: 9 }),
    mk({ id: 'c', store: 'Continente', uses: 5, pinned: true, pinOrder: 1 }), mk({ id: 'd', store: 'Decathlon', uses: 0, pinned: true, pinOrder: 0, holder: "Mum's card" }),
    mk({ id: 'e', store: 'Éclair', uses: 2, lastUsed: '2026-12-01T10:00:00Z' }),
  ];
  let r = C.arrange(cards);
  assert.deepEqual(r.pinned.map(c => c.id), ['d', 'c']);
  assert.deepEqual(r.rest.map(c => c.id), ['b', 'e', 'a']);
  r = C.arrange(cards, { sort: 'az' });
  assert.deepEqual(r.rest.map(c => c.id), ['a', 'b', 'e']);
  assert.deepEqual(C.arrange(cards, { q: 'mum' }).pinned.map(c => c.id), ['d']);
  assert.deepEqual(C.arrange(cards, { q: 'eclair' }).rest.map(c => c.id), ['e']);
  assert.equal(C.arrange(cards, { q: '4567' }).rest.length, 3);
  assert.equal(C.topCard(cards).id, 'd');
  const changed = C.movePin(cards, 'c', -1);
  assert.equal(changed.length, 2);
  assert.deepEqual(C.arrange(cards).pinned.map(c => c.id), ['c', 'd']);
  assert.deepEqual(C.movePin(cards, 'c', -1), []);
  assert.equal(C.nextPinOrder(cards), 2);
});
t('backup round trip, merge and replace', () => {
  const a = mk({ id: 'a', store: 'A', updated: '2026-01-01T00:00:00Z', uses: 4 });
  const b = mk({ id: 'b', store: 'B', updated: '2026-01-01T00:00:00Z', hasPhoto: true });
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const json = JSON.parse(JSON.stringify(C.makeBackup([a, b], { b: photo })));
  const read = C.readBackup(json);
  assert.equal(read.cards.length, 2); assert.equal(read.photos.b, photo); assert.ok(read.cards[1].hasPhoto); assert.ok(!read.cards[0].hasPhoto);
  assert.throws(() => C.readBackup({ app: 'other', cards: [] }), /isn't a Loyalty Cards backup/);
  const newer = { ...read.cards[0], store: 'A2', updated: '2026-02-01T00:00:00Z', uses: 1 };
  const plan = C.planImport([a], [newer, read.cards[1]], 'merge');
  assert.deepEqual(plan.rows.map(r => r.status), ['updated', 'new']);
  assert.equal(plan.result.find(c => c.id === 'a').store, 'A2');
  assert.equal(plan.result.find(c => c.id === 'a').uses, 4);
  const same = C.planImport([a], [read.cards[0]], 'merge');
  assert.deepEqual(same.rows.map(r => r.status), ['same']);
  const rep = C.planImport([a, b], [read.cards[1]], 'replace');
  assert.equal(rep.result.length, 1); assert.equal(rep.removed, 2);
});
t('backup reminder', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  const cards = [mk({ created: '2026-11-01T00:00:00Z' }), mk({}), mk({})];
  assert.equal(C.backupDue({}, [], now), null);
  assert.equal(C.backupDue({ last: '2026-11-20T00:00:00Z' }, cards, now), null);
  assert.equal(C.backupDue({ last: '2026-10-01T00:00:00Z' }, cards, now), 64);
  assert.equal(C.backupDue({}, cards, now), -1);
  assert.equal(C.backupDue({}, cards.slice(0, 2), now), null);
  assert.equal(C.backupDue({ last: '2026-10-01T00:00:00Z', snooze: '2026-12-01T00:00:00Z' }, cards, now), null);
});

/* ---------- Form check (inline errors) ---------- */
t('checkCard reports every problem at once, each under its own field', () => {
  const both = C.checkCard({ store: '  ', number: '', format: 'ean13' });
  assert.equal(both.ok, false);
  assert.equal(both.errors.store, 'Enter the store name.');
  assert.equal(both.errors.number, 'Enter the card number.');
  const onlyNum = C.checkCard({ store: 'Lidl', number: '12345', format: 'ean13' });
  assert.ok(!onlyNum.errors.store && /13 digits/.test(onlyNum.errors.number));
  const onlyStore = C.checkCard({ store: '', number: '5601234567892', format: 'ean13' });
  assert.ok(onlyStore.errors.store && !onlyStore.errors.number);
  const good = C.checkCard({ store: 'Lidl', number: ' 5601 2345 6789 2 ', format: 'ean13' });
  assert.ok(good.ok && good.value === '5601234567892' && !Object.keys(good.errors).length);
  assert.ok(!C.checkCard({ store: 'X', number: 'Café', format: 'code128' }).ok);
});
t('visibleFormat only names a barcode type the person chose', () => {
  assert.equal(C.visibleFormat({ format: 'code128', formatAuto: true }), '');
  assert.equal(C.visibleFormat({ format: 'code128', formatAuto: false }), 'Code 128');
  assert.equal(C.visibleFormat({ format: 'qr', formatAuto: false }), B.FORMATS.qr.label);
  assert.equal(C.visibleFormat(null), '');
});

/* ---------- Till view sizing: a custom quiet zone ---------- */
t('toSVG and totalModules honour a custom quiet zone', () => {
  const enc = B.encode('5601234567892', 'ean13');
  assert.equal(B.totalModules(enc), 95 + enc.quiet[0] + enc.quiet[1]);
  assert.equal(B.totalModules(enc, [2, 2]), 99);
  assert.match(B.toSVG(enc, { quiet: [2, 2], height: 50 }), /viewBox="0 0 99 50"/);
  assert.match(B.toSVG(enc, { height: 50 }), new RegExp('viewBox="0 0 ' + (95 + enc.quiet[0] + enc.quiet[1]) + ' 50"'));
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// Text files, read and written by the module that ships, and opened by the real core.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Core } from './engine/core.mjs';

const made = await build({ stdin: { contents: "export * from './csv'; export { look } from './index';", resolveDir: fileURLToPath(new URL('../src/files', import.meta.url)), loader: 'ts' }, bundle: true, write: false, format: 'esm', target: 'es2022' });
const F = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
const read = async (text, region = 'en-US', given, name = '') => { const found = F.detect(F.clean(text), region, given), r = await F.toBook(F.clean(text), found.csv, region, name); return { ...r, ...found, core: await Core.open(r.book), names: r.book.sheets[0].columns.map(c => c.name ?? null) }; };
const all = core => core.ask({ ask: 'read', at: { sheet: 's1', row: 0, col: 0, rows: null, cols: null } }).values;
const values = core => all(core).map(r => r.map(v => v.t === 'date' ? F.dateText(v.v) : v.v ?? null));
const cell = (text, how = {}) => { const { content: c, format } = F.reader({ decimal: '.', dates: 'dmy', ...how })(text); return c.t === 'blank' ? null : c.t === 'date' ? [F.dateText(c.v)] : format ? [c.v, format] : c.v; };

const blank = await Core.open(); let tx = 0;
const takes = to => blank.say({ ask: 'apply', tx: { id: `n${++tx}`, by: 'api', label: '', ops: [{ op: 'name', target: { target: 'column', sheet: 's1', column: 0 }, to }], now: 46000, seed: 1 } }).say === 'done';

test('quotes, separators and line breaks inside cells', () => {
  const s = (t, by = ',') => [...F.split(t, by)];
  assert.deepEqual(s('a,"b, c","say ""hi"""\r\n1,"two\nlines",\n'), [['a', 'b, c', 'say "hi"'], ['1', 'two\nlines', '']]);
  assert.deepEqual(s('a\rb\n\nc'), [['a'], ['b'], [''], ['c']]);
  assert.deepEqual(s('5" pipe,"5" pipe,x'), [['5" pipe', '5 pipe', 'x']]);
  assert.deepEqual(s('a,"never closed\nb,c'), [['a', '"never closed'], ['b', 'c']]);
  assert.deepEqual(s(''), []); assert.deepEqual(s(','), [['', '']]);
});
test('the bytes of a file become text', () => {
  const d = (...b) => F.clean(F.decode(new Uint8Array(b)));
  assert.equal(d(0xef, 0xbb, 0xbf, 0xc3, 0xa9), 'é'); assert.equal(d(0xe9), 'é'); assert.equal(d(0xff, 0xfe, 0xe9, 0), 'é'); assert.equal(d(0xfe, 0xff, 0, 0xe9), 'é');
});
test('codes, long numbers, versions and formulas stay as they are written', () => {
  for (const t of ['007', '4111111111111111', '+45 1234', '1.2.3', '10.2.12', '12E5', 'MAR1', '3/4', '1-2', '12-01-03', 'yes', '=1+1', '- milk', '1.', '31/02/2026', '25:00', '1,23,456', '020 7946 0958', '12 345', '(5)', '1,2', '$', '-', '.', 'e5', '2026-04-03Z'])
    assert.equal(cell(t), t, t);
  assert.equal(cell('="007"'), '007'); assert.equal(cell("'=1+1"), '=1+1'); assert.equal(cell("'tis"), "'tis"); assert.equal(cell('  '), null);
});
test('numbers, money, percentages, dates and yes or no', () => {
  for (const [t, want, how] of [['1,234.50', 1234.5], ['-0.5', -0.5], ['.5', 0.5], ['1.5E+3', 1500], ['1E-7', 1e-7], ['0', 0], ['-0', 0], ['1,234,567', 1234567], ['12.5%', [0.125, '0.0%']], ['7%', [0.07, '0%']], ['$1,234.50', [1234.5, '$#,##0.00']], ['-$5', [-5, '$#,##0']], ['$-5', [-5, '$#,##0']], ['3 €', [3, '#,##0 €']], ['TRUE', true], ['false', false],
    ['1.234,5', 1234.5, { decimal: ',' }], ['1 234,5', 1234.5, { decimal: ',' }], ['1\u202f234', 1234, { decimal: ',' }], ['1.234', 1234, { decimal: ',' }], ['1.5', '1.5', { decimal: ',' }],
    ['2026-04-03', ['2026-04-03']], ['2026/4/3', ['2026-04-03']], ['3/4/2026', ['2026-04-03']], ['4/3/2026', ['2026-04-03'], { dates: 'mdy' }], ['3.4.2026', ['2026-04-03']], ['3.4.26', ['2026-04-03'], { decimal: ',' }], ['3/4/99', ['1999-04-03']], ['2026-04-03T10:30:05.123', ['2026-04-03 10:30:05']], ['4/3/2026 1:05 PM', ['2026-04-03 13:05'], { dates: 'mdy' }], ['10:30', ['10:30']], ['12:00 am', ['00:00']]])
    assert.deepEqual(cell(t, how), want, t);
});
test('how a file is written is found out from what is in it', () => {
  const how = (t, region = 'en-US') => { const { csv, unsure } = F.detect(t, region); return [csv.separator, csv.decimal, csv.dates, csv.names, ...Object.values(unsure)]; };
  assert.deepEqual(how('item,price\nTea,1.5\nCake,2\n'), [',', '.', 'mdy', true]);
  assert.deepEqual(how('Artikel;Preis;Tag\nTee;1,5;31.12.2026\nKuchen;1.234,00;1.2.2026\n'), [';', ',', 'dmy', true]);
  assert.deepEqual(how('a;b\n1,5;2,5\n3,5;4,5\n'), [';', ',', 'mdy', true]);
  assert.deepEqual(how('x\ty\n1,5\t2\n'), ['\t', ',', 'mdy', true]);
  assert.deepEqual(how('1|2\n3|4\n')[0], '|'); assert.deepEqual(how('sep=;\na,b;c,d\n')[0], ';');
  assert.deepEqual(how('day,n\n03/04/2026,1\n05/04/2026,2\n'), [',', '.', 'mdy', true, '03/04/2026']); assert.equal(how('day,n\n03/04/2026,1\n', 'en-GB')[2], 'dmy');
  assert.deepEqual(how('day,n\n03/04/2026,1\n25/04/2026,2\n'), [',', '.', 'dmy', true]); assert.deepEqual(how('day,n\n04/04/2026,1\n'), [',', '.', 'mdy', true]);
  assert.deepEqual(how('a;b\n1.234;x\n', 'de-DE'), [';', ',', 'dmy', true, '1.234']); assert.deepEqual(how('a;b\n1.234;x\n'), [';', '.', 'mdy', true, '1.234']);
  assert.equal(how('Ann\nBob\n')[3], false); assert.equal(how('Ann,Bob\nCid,Ann\n')[3], true); assert.equal(how('Tea,Tea\n1,2\n')[3], false); assert.equal(how('1,2\n3,4\n')[3], false); assert.equal(how('Tea,2\nCake,3\n')[3], false); assert.equal(how('price\n1\n2\n')[3], true);
});
test('a file becomes a book that the core takes', async () => {
  const a = await read('Item,Unit price,When,Code\nTea,1.50,2026-04-03,007\n"Cake, big",12.25,2026-04-04,=1+1\n\n', 'en-US', undefined, 'My stall.csv');
  assert.deepEqual(a.names, ['Item', 'Unit price', 'When', 'Code']); assert.deepEqual(values(a.core), [['Tea', 1.5, '2026-04-03', '007'], ['Cake, big', 12.25, '2026-04-04', '=1+1']]);
  assert.deepEqual([a.rows, a.cols, a.formulas, a.book.name, a.book.sheets[0].name], [2, 4, 1, 'My stall', 'My stall']);
  assert.equal(a.book.sheets[0].columns[1].style.format, '0.00');
  const b = await read('Item,2025,2026\nTea,1,2\n', 'en-US', { names: true }); assert.equal(b.headingRow, true); assert.deepEqual([b.book.sheets[0].headings, b.rows], [1, 1]);
  const c = await read('Item,,item,Pri"ce!\nTea,1,2,3\n', 'en-US', { names: true }); assert.deepEqual(c.names, ['Item', 'item (2)', 'Pri ce']);
  await assert.rejects(read('\n\n'), /nothing in this file/);
});
test('every name that is taken for a column, the core takes too', async () => {
  const pieces = ['a1', 'a', ':', 'b', '1', '$', 'XFD1048576', 'tax2026', ' ', '\u00a0', '\ufeff', '\u0085', 'is', 'Price', '-', '.', '٣', 'é', '?', '_', '²', '\u200b', '\t', "'", 'ı', 'K']; let s = 7, taken = 0; const r = n => (s = s * 1103515245 + 12345 & 0x7fffffff) % n;
  for (let i = 0; i < 1500; i++) {
    const head = Array.from({ length: 1 + r(3) }, () => Array.from({ length: 1 + r(4) }, () => pieces[r(pieces.length)]).join(''));
    const { book, headingRow } = await F.toBook(head.map(h => `"${h.replace(/"/g, '""')}"`).join(',') + '\n1,2,3\n', { separator: ',', decimal: '.', dates: 'dmy', names: true }, 'en-US');
    if (!headingRow) { taken++; assert.equal(book.sheets[0].columns.every(c => !c.name || takes(c.name)), true, JSON.stringify(head)); }
  }
  assert.ok(taken > 300, String(taken));
  assert.equal(takes('a1'), false); assert.equal(takes('Price'), true);
});
test('what is written comes back the same', async () => {
  const text = 'Name,Amount,Day,Note\r\nÅse,1234.5,2026-04-03,"a ""b"", c"\r\nBo,-0.001,2026-04-03 10:30,"two\nlines"\r\n007,0.1,1899-12-30,  \r\n', a = await read(text);
  const w = F.write(a.names, all(a.core)); assert.ok(w.text.startsWith('\ufeff')); const b = await read(w.text); assert.deepEqual(values(b.core), values(a.core)); assert.deepEqual(b.names, a.names); assert.equal(w.risky, 0);
  const T = v => ({ t: 'text', v }), rows = [[T('=cmd()'), T('+1'), T('@x'), T('-y'), { t: 'number', v: -5 }, { t: 'problem', code: 'div0' }, { t: 'bool', v: true }]];
  const plain = F.write(null, rows), safe = F.write(null, rows, true); assert.equal(plain.risky, 4); assert.equal(plain.text, '=cmd(),+1,@x,-y,-5,#DIV/0!,TRUE\r\n'); assert.equal(safe.text, "'=cmd(),'+1,'@x,'-y,-5,#DIV/0!,TRUE\r\n");
  assert.deepEqual(values((await read(safe.text)).core)[0].slice(0, 5), ['=cmd()', '+1', '@x', '-y', -5]);
  assert.deepEqual(values((await read(F.write(null, [[T('a')], [{ t: 'blank' }], [T('b')]]).text)).core), [['a'], [null], ['b']]);
});
test('a big file is read quickly', async () => {
  const text = 'id,item,price,day\n' + Array.from({ length: 200000 }, (_, i) => `${i},Item ${i % 97},${(i % 500) / 4},2026-04-${String(1 + i % 28).padStart(2, '0')}\n`).join(''), t = performance.now();
  const { book } = await F.toBook(text, F.detect(text, 'en-US').csv, 'en-US'); assert.equal(book.sheets[0].cells.length, 800000); console.log(`800,000 cells in ${Math.round(performance.now() - t)} ms`); assert.ok(performance.now() - t < 15000);
});

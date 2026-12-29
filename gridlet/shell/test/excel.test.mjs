// Excel files, read and written by the module that ships, on the real core. The files come from excel/make.py.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Core, book, cell, area, formula, sheet } from './engine/core.mjs';

const here = f => fileURLToPath(new URL(f, import.meta.url)), { functions } = JSON.parse(await readFile(here('../../contracts/c4-functions.json')));
const made = await build({ stdin: { contents: "export { answer } from './worker'; export { toExcel, shift } from './formula'; export { zip } from './zip'; export { format } from './look';", resolveDir: here('../src/excel'), loader: 'ts' }, define: { FUNCTIONS: JSON.stringify(Object.fromEntries(functions.map(f => [f.name, f.takes ?? '']))) }, bundle: true, write: false, format: 'esm', target: 'es2022' });
const X = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
const file = async f => new Uint8Array(await readFile(here('excel/' + f)));
/** Opens a file as the bridge does, and gives the core with the book in it. */
async function open(bytes) {
  let told = await X.answer({ do: 'read', bytes, name: 'My file.xlsx', region: 'en-US' }), core, loads = 0;
  for (;;) {
    if (told.refused) return { refused: told.refused };
    if (told.report) return { core, report: told.report, loads, book: await saved(core) };
    core = await Core.open(told.again ?? told.book); loads++;
    told = await X.answer({ do: 'check', book: saved(core) });
  }
}
const saved = core => { const r = core.ask({ ask: 'save' }); return r.book ?? r; };
const save = async (book, answers = { rules: [], lists: [] }) => { const r = await X.answer({ do: 'write', book, answers }); assert.ok(r.bytes, r.refused); return r; };
const values = (core, a, b, s) => core.ask({ ask: 'read', at: area(a, b, s) }).values.map(r => r.map(v => v.t === 'problem' ? '!' + v.code : typeof v.v === 'number' ? Number(v.v.toPrecision(12)) : v.v ?? null));
const at = (book, s, row, col) => book.sheets[s].cells.find(c => c.row === row && c.col === col);

test('a file from LibreOffice opens with its values, formulas, looks and names', async () => {
  const { core, report, book } = await open(await file('office.xlsx'));
  assert.deepEqual(book.sheets.map(s => s.name), ['Orders', 'Bob s sums', 'Quiet']); assert.equal(book.name, 'My file');
  assert.deepEqual(values(core, 'A2', 'F5'), [['Tea & "milk"', 2.5, 3, 7.5, 46384, true], ['Jam <big>', 5, 2, 10, 46053.5208333, false], ['Café ☕', 1, 4, 4, 16, true], ['  two spaces\nand a line', 0.1, 0.2, 0.02, null, null]]);
  assert.deepEqual(values(core, 'A1', 'A18', 's2').flat(), [21.52, 3.5, 'yes', 5, 'none', '2026-12-28', 20, '-3|4', 22, 23, '!div0', 21.52, 'Jam <big>', 5, 46385, 0.1, 3, 0.5]);
  assert.match(report.summary, /^3 sheets, \d+ filled cells and 25 formulas\.$/);
  // What the core can't work out keeps Excel's answer, and nothing disagrees with the file.
  assert.deepEqual(book.ext.excel.stuck.map(s => [s.text, s.v.v]), [['NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,31))', 22], ['SUMPRODUCT(Orders!B2:B5,Orders!C2:C5)', 21.52], ['Rate*2', 0.5]]);
  assert.match(report.changed[0], /^3 formulas use something/); assert.ok(!report.changed.some(c => /different from the one/.test(c)));
  for (const what of ['separated', 'Hidden sheets', 'now called']) assert.ok(report.changed.some(c => c.includes(what)), what);
  for (const what of ['named cell', 'Colours', 'typed']) assert.ok(report.left.some(c => c.includes(what)), what);
  const [orders] = book.sheets; assert.deepEqual([orders.headings, orders.frozenRows, orders.columns, orders.rows], [1, 1, [{ id: 0, px: 210 }], [{ id: 2, px: 40 }]]);
  const { font, ...top } = at(book, 0, 0, 0).style; assert.deepEqual(top, { bold: true, ink: '#ffffff', fill: '#2f74d0', align: 'centre' });
  assert.deepEqual([at(book, 0, 1, 0).style, at(book, 0, 2, 2).style.fill, at(book, 0, 1, 3).style.format, at(book, 0, 1, 0).content.v], [{ bottom: { width: 'thick', colour: '#ff0000' } }, '#dce6f2', '#,##0.00;(#,##0.00)', 'Tea & "milk"']);
  assert.deepEqual(book.names, [{ name: 'Tax', at: { sheet: 's1', row: 4, col: 2, rows: 1, cols: 1 } }]);
});

test('a file without answers in it is worked out here', async () => {
  const { core, report, book } = await open(await file('plain.xlsx'));
  assert.deepEqual(values(core, 'D2', 'D5').flat(), [7.5, 10, 4, 0.02]); assert.match(report.left[0], /^3 formulas .* no answer for them/); assert.equal(at(book, 1, 8, 0).content.v, '=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,31))');
});

test('saving and opening again gives the same book, with the formulas that only Excel knows', async () => {
  const first = await open(await file('office.xlsx')), { bytes } = await save(first.book), again = await open(bytes);
  if (process.env.EXCEL_OUT) await writeFile(process.env.EXCEL_OUT + '/again.xlsx', bytes);
  for (const s of ['s1', 's2', 's3']) assert.deepEqual(values(again.core, 'A1', 'I18', s), values(first.core, 'A1', 'I18', s));
  const bare = b => ({ ...b, sheets: b.sheets.map(s => ({ ...s, columns: s.columns.map(({ id, px }) => ({ id, px })), cells: s.cells.map(({ last, ...c }) => c) })) });
  // The name of a formula's own sheet isn't written.
  const same = JSON.parse(JSON.stringify(bare(first.book)).replace("LEN('Bob s sums'!A3)", 'LEN(A3)')); assert.deepEqual(bare(again.book), same);
});

const FACTS = { names: new Map([['tax', 'Tax']]), sheets: [
  { name: 'Shop', as: 'Shop', columns: new Map([['item', 0], ['price', 1], ['quantity', 2], ['total', 3], ['paid', 4]]), first: 0, last: 9, lower: 1 },
  { name: 'My list', as: 'My list', columns: new Map([['name', 0], ['city', 1]]), first: 1, last: 4, lower: 0 }] };
test('our formulas in Excel\'s words', () => {
  const cases = { // written in D3, which is D4 in the file, as column names take a row there
    'price * quantity': '$B4*$C4', 'sum(price)': 'SUM(B$2:B$11)', 'sum(total)': 'SUM(D$2:D$3,D$5:D$11)', 'if quantity > 10 then "big" else "small"': 'IF($C4>10,"big","small")',
    'price / quantity otherwise 0': 'IFERROR($B4/$C4,0)', 'b2 + $b$2 + SUM(B2:B9)': 'B3+$B$3+SUM(B3:B10)', 'SUM(A:A)': 'SUM(A$2:A$1048576)', 'sum(price * quantity)': 'SUMPRODUCT(B$2:B$11*C$2:C$11)',
    'sum(price, where quantity > 5 and item is "Tea")': 'SUMIFS(B$2:B$11,C$2:C$11,">5",A$2:A$11,"Tea")', 'howmany([item])': 'COUNTA(A$2:A$11)', "'My list'!B2 & [My list].b3": "'My list'!B2&'My list'!B3",
    'seek(item, in [My list].name, give [My list].city)': "_xlfn.XLOOKUP($A4,'My list'!A$2:A$5,'My list'!B$2:B$5)", 'paid is yes': 'OR($E4=TRUE,$E4="yes")', 'item contains "a*"': 'ISNUMBER(SEARCH("a~*",$A4))',
    '(1 + 2) * 3 - (4 - 5)': '(1+2)*3-(4-5)', '-2 ^ 2': '-2^2', '-(2 ^ 2)': '-(2^2)', '2 ^ (3 ^ 2)': '2^(3^2)', '10% * tax': '10%*Tax', 'not (price = 2)': 'NOT($B4=2)', 'price > 1 and quantity < 2 or price = 0': 'OR(AND($B4>1,$C4<2),$B4=0)',
    'IF(A1="",,2)': 'IF(A2="",,2)', 'join(item, "-")': '_xlfn.TEXTJOIN("-",TRUE,A$2:A$11)', '"say ""hi"""': '"say ""hi"""', 'VLOOKUP(1, A1:B5, 2, )': 'VLOOKUP(1,A2:B6,2,)', 'ifs(price>1, 2)': '_xlfn.IFS($B4>1,2)',
    // Nothing in Excel means the same.
    'unique(item)': null, 'nobody(1)': null, 'sum(nothing)': null, 'item contains price': null, 'A1:A3': null, '1 +': null, 'constructor(1)': null, 'row.price': null,
  };
  for (const [ours, theirs] of Object.entries(cases)) assert.equal(X.toExcel(ours, FACTS, 0, 2, 3), theirs, ours);
  assert.equal(X.shift('A1+$A1+A$1+SUM(B1:$C$2)+Tab1!C3+LOG10(A1)+"A1"+\'A1\'!A1+A:A+$1:2+Tax2', 2, 1), 'B3+$A3+B$1+SUM(C3:$C$2)+Tab1!D5+LOG10(B3)+"A1"+\'A1\'!B3+B:B+$1:4+TAY4');
  assert.equal(X.shift('A1', -1, 0), '#REF!');
});
test('ways of showing numbers', () => {
  for (const [code, want] of Object.entries({ '_-* #,##0.00\\ [$€-407]_-;-* #,##0.00\\ [$€-407]_-;_-* "-"??\\ [$€-407]_-;_-@_-': '#,##0.00 €;- #,##0.00 €;"-" €', '[Red]0.00': '0.00', '0.00E+00': null, '[h]:mm': null, '# ?/?': null, General: null, 'd/m/yy': 'd"/"m"/"yy', '[$-409]mmmm d, yyyy': 'mmmm d, yyyy', '[>100]0;0.0': null, '0 "kg"': '0 "kg"' }))
    assert.equal(X.format(code).code?.replace(/^- /, '-').replace(/;-\s*#/, ';- #') ?? null, want, code);
});

test('a book of ours: column names, a rule, a total, a list and looks', async () => {
  const x = v => ({ t: 'text', v }), n = v => ({ t: 'number', v });
  const ours = book(sheet({ frozenCols: 1, columns: [{ id: 0, name: 'item', px: 140 }, { id: 1, name: 'price', style: { format: '0.00' } }, { id: 2, name: 'many', total: { text: 'sum(many)', dialect: 'patter' } }, { id: 3, name: 'cost', rule: { text: 'price * many', dialect: 'patter' } }], buttons: [{ id: 'b', label: 'Go' }],
    cells: [[x('Tea'), n(2.5), n(3)], [x('Jam'), n(5), n(2)], [x('Tea'), n(1), n(4)]].flatMap((r, row) => r.map((content, col) => ({ row, col, content }))).concat([{ row: 0, col: 5, content: formula('unique(item)') }, { row: 0, col: 6, content: formula('today()'), style: { bold: true } }, { row: 1, col: 6, content: formula('sum(price * many)') }]) }));
  const core = await Core.open(ours), b = saved(core), read = (a, z) => core.ask({ ask: 'read', at: area(a, z) }).values.map(r => r[0]);
  const { bytes, report } = await save(b, { rules: [{ sheet: 's1', col: 3, values: read('D1', 'D3') }], lists: [{ sheet: 's1', row: 0, col: 5, value: read('F1', 'F1')[0] }] });
  if (process.env.EXCEL_OUT) await writeFile(process.env.EXCEL_OUT + '/ours.xlsx', bytes);
  const again = await open(bytes);
  assert.deepEqual(values(again.core, 'A1', 'F5'), [['item', 'price', 'many', 'cost', null, null], ['Tea', 2.5, 3, 7.5, null, 'Tea'], ['Jam', 5, 2, 10, null, 'Jam'], ['Tea', 1, 4, 4, null, null], [null, null, 9, null, null, null]]);
  assert.equal(at(again.book, 0, 1, 3).content.src.text, '$B2*$C2'); assert.equal(at(again.book, 0, 4, 2).content.src.text, 'SUM(C$2:C$4)');
  assert.deepEqual([again.book.sheets[0].frozenRows, again.book.sheets[0].frozenCols, again.book.sheets[0].headings], [1, 1, 1]);
  assert.equal(report.changed.length, 3); assert.deepEqual(report.left, ['Buttons and scripts were left out.']);
});

test('files that are damaged, hostile or something else', async () => {
  const say = async b => (await open(b)).refused ?? 'opened', good = await file('office.xlsx');
  assert.match(await say(new TextEncoder().encode('a,b\n1,2')), /not an Excel file/); assert.match(await say(new Uint8Array(0)), /not an Excel file/);
  assert.match(await say(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0)])), /older kind/);
  // Whatever is broken, the answer is a book or a sentence.
  let seed = 7; const random = n => (seed = seed * 48271 % 2147483647) % n;
  for (let i = 0; i < 150; i++) { const b = good.slice(); for (let k = 0; k < 1 + i % 8; k++) b[random(b.length)] = random(256); const r = await X.answer({ do: 'read', bytes: i % 5 ? b : b.slice(0, random(b.length)), name: '', region: 'en-US' }); assert.ok(r.book || /^This/.test(r.refused)); }
  const sheetOf = xml => X.zip([['xl/workbook.xml', '<workbook><sheets><sheet name="A" r:id="r1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="s.xml"/></Relationships>'], ['xl/s.xml', xml]]);
  const wrap = x => `<worksheet><sheetData>${x}</sheetData></worksheet>`;
  // A few kilobytes that unpack to half a gigabyte.
  assert.match(await say(await sheetOf(wrap(' '.repeat(45e7)))), /too big/);
  // Things that a file declares aren't put in, and text is only text.
  const odd = await open(await sheetOf('<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY f SYSTEM "file:///etc/passwd">]>' + wrap('<row r="1"><c r="A1" t="inlineStr"><is><t>&a;&f;&#x41;&lt;b></t></is></c><c r="ZZZZ9"><v>1</v></c><c r="B1" t="str"><v><![CDATA[=1+1 & <x>]]></v></c></row><row r="99999999"><c><v>1</v></c></row>')));
  assert.deepEqual(values(odd.core, 'A1', 'B1'), [['&a;&f;A<b>', '=1+1 & <x>']]);
});

// The core as it ships: built for the browser, loaded by the real loader. Every formula here runs as compiled WebAssembly.
// GRIDLET_CORE=path tests a core that is built already. GRIDLET_SEEDS=n makes more random books.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { area, at, book, cell, Core, fetched, Flag, formula, sheet, short } from './engine/core.mjs';

const read = f => JSON.parse(readFileSync(new URL(`../../contracts/${f}`, import.meta.url)));
const named = names => Object.entries(names).map(([c, name]) => ({ id: at(`${c}1`).col, name }));
const near = (a, b) => a === b || Math.abs(a - b) <= 1e-14 * Math.max(Math.abs(a), Math.abs(b));
const content = text => text === '' ? { t: 'blank' } : text[0] === '=' ? formula(text.slice(1)) : text.trim() !== '' && isFinite(text) ? { t: 'number', v: +text } : { t: 'text', v: text };

test('every formula of values.json', async () => {
  const f = read('fixtures/values.json'), wrong = [];
  const columns = named(f.sheet.columns).map((c, i) => { const r = f.sheet.rules[String.fromCharCode(65 + i)]; return r ? { ...c, rule: { text: r, dialect: 'patter' } } : c; });
  const c = await Core.open(book(sheet({ columns })));
  for (const [a, text] of Object.entries(f.sheet.cells)) c.type(a, text);
  c.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 10, cols: 8 });
  for (const k of f.cases) {
    c.type(k.at, '=' + k.formula);
    const got = c.value(k.at), want = k.gives, { row, col } = at(k.at);
    const ok = got.t === want.t && (want.t === 'problem' ? got.code === want.code : typeof want.v === 'number' ? near(got.v, want.v) : want.t === 'list' ? JSON.stringify(got) === JSON.stringify(want) : got.v === want.v);
    if (!ok || k.says && c.view.text(8 * row + col) !== k.says) wrong.push([k.formula, got, c.view.text(8 * row + col)]);
    c.type(k.at, '');
  }
  assert.deepEqual(wrong, []);
});

test('every example of C4', async () => {
  const f = read('c4-functions.json'), wrong = []; let count = 0;
  const c = await Core.open(book(sheet({ columns: named(f.exampleSheet.columns) })));
  f.exampleSheet.rows.forEach((r, i) => r.forEach((text, j) => c.type('ABCD'[j] + (i + 1), text)));
  for (const { name, examples } of f.functions) for (const [text, want] of examples ?? []) {
    count++;
    c.type('J20', '=' + text);
    const got = c.value('J20');
    const items = l => l.flat().map(v => typeof v === 'object' && v ? Object.values(v)[0] : v);
    const ok = Array.isArray(want) ? got.t === 'list' && got.v.every((v, i) => { const w = items(want)[i]; return typeof w === 'number' ? near(v.v, w) : (v.v ?? null) === w || v.t === 'date'; })
      : typeof want === 'object' ? ('problem' in want ? got.code === want.problem : 'bool' in want ? got.t === 'bool' && got.v === want.bool : 'date' in want ? got.t === 'date' && (typeof want.date === 'number' ? got.v === want.date : got.v === Date.parse(want.date + 'Z') / 864e5 + 25569) : got.v === Object.values(want)[0])
        : typeof want === 'number' ? got.t === 'number' && near(got.v, want) : got.v === want;
    if (!ok) wrong.push([name, text, got, want]);
  }
  assert.deepEqual(wrong, []);
  assert.ok(count >= 77);
});

/** A sketch from operations.json as a book. */
function sketched(s) {
  const cells = new Map(), columns = new Map();
  const put = (a, more) => { const { row, col } = at(a), k = row * 16384 + col; cells.set(k, { ...(cells.get(k) ?? { row, col }), ...more }); };
  const column = (l, more) => { const id = at(`${l}1`).col; columns.set(id, { ...(columns.get(id) ?? { id }), ...more }); };
  for (const [a, t] of Object.entries(s.cells ?? {})) put(a, { content: content(t) });
  for (const a of s.blanks ?? []) put(a, { content: { t: 'blank' } });
  for (const [a, style] of Object.entries(s.styles ?? {})) put(a, { style });
  for (const [l, name] of Object.entries(s.columns ?? {})) column(l, { name });
  for (const [l, text] of Object.entries(s.rules ?? {})) column(l, { rule: { text, dialect: 'patter' } });
  for (const [l, style] of Object.entries(s.colStyles ?? {})) column(l, { style });
  for (const [l, keep] of Object.entries(s.keep ?? {})) column(l, { keep });
  const order = m => [...m].sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const b = book(sheet({
    cells: order(cells), columns: order(columns), headings: s.headings ?? 0, hidden: (s.hidden ?? []).map(from => ({ from, count: 1 })), ...(s.sheetStyle ? { style: s.sheetStyle } : {}),
    rows: Object.entries(s.rowStyles ?? {}).map(([r, style]) => ({ id: r - 1, style })),
  }));
  b.names = Object.entries(s.names ?? {}).map(([name, a]) => ({ name, at: area(a) }));
  return b;
}
/** A book without what C1 section 1 leaves out of comparing. */
const same = b => JSON.stringify({ ...b, sheets: b.sheets.map(({ nextRow, nextCol, ...s }) => ({ ...s, cells: s.cells.map(({ last, ...c }) => c) })) });
/** Every value of a book: the first rows, and the last ones that some fixtures use. */
const values = c => c.ask({ ask: 'outline' }).outline.sheets.map(s => [
  c.ask({ ask: 'read', at: { sheet: s.id, row: 0, col: 0, rows: 40, cols: 16 } }).values, c.ask({ ask: 'read', at: { sheet: s.id, row: 1048570, col: 0, rows: 6, cols: 8 } }).values]);

test('operations.json, with undo, redo and what a fresh start gives', async () => {
  const c = await Core.open(), other = await Core.open(); let accepted = 0;
  const fresh = b => { other.ask({ ask: 'load', book: b, journal: [], trusted: true }); return values(other); };
  for (const k of read('fixtures/operations.json').cases) {
    const what = `${k.name}:`;
    c.ask({ ask: 'load', book: sketched(k.start), journal: [], trusted: true });
    const start = c.save(), before = values(c), tx = c.tx(k.ops);
    c.news.length = 0;
    const r = c.say({ ask: 'apply', tx });
    if (k.refused) {
      assert.deepEqual([r.say, r.why, r.op], ['refused', k.refused, k.op ?? 0], what);
      assert.equal(same(c.save()), same(start), what); assert.deepEqual(values(c), before, what);
      continue;
    }
    accepted++;
    assert.equal(r.say, 'done', `${what} ${JSON.stringify(r)}`);
    assert.equal(c.news[0].say, 'journal', `${what} journalled first`);
    const end = c.save(), after = values(c);
    assert.deepEqual(after, fresh(end), what);
    if (k.end) { const e = sketched(k.end); if (!k.rowIds) assert.deepEqual(after, fresh(e), what); }
    c.ask({ ask: 'undo' });
    assert.equal(same(c.save()), same(start), `${what} undo`); assert.deepEqual(values(c), before, `${what} undo`);
    c.ask({ ask: 'redo' });
    assert.equal(same(c.save()), same(end), `${what} redo`); assert.deepEqual(values(c), after, `${what} redo`);
    // The journal alone gives the same, history included.
    const journal = [{ j: 'do', tx }, { j: 'undo', tx: tx.id }, { j: 'redo', tx: tx.id }];
    other.ask({ ask: 'load', book: start, journal, trusted: true });
    assert.equal(same(other.save()), same(end), `${what} journal`); assert.deepEqual(values(other), after, `${what} journal`);
    assert.equal(other.ask({ ask: 'undo' }).tx, tx.id);
    assert.deepEqual(values(other), before, `${what} journal, undo`);
  }
  assert.ok(accepted > 10);
});

function dice(seed) {
  let s = seed * 2654435761 >>> 0 || 1;
  const roll = n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
  const of = list => list[roll(list.length)], place = () => of('ABCDE') + (roll(9) + 1);
  const some = deep => {
    const a = place(), b = place(), n = of(['a', 'b', 'c']);
    return [
      () => a, () => n, () => String(roll(5)), () => `Two.${place()}`, () => 'spot', () => `"${of(['x', 'yes', '7', ''])}"`,
      () => `sum(${a}:${b})`, () => `sum(${n})`, () => `sum(${n} * ${of(['a', 'b', 'c'])}, where ${of(['a', 'b', 'c'])} > 1)`, () => `(${some(deep + 1)}) ${of(['+', '-', '*', '/', '&', '<', 'is', 'and', 'or', 'contains', 'otherwise'])} (${some(deep + 1)})`,
      () => `if ${a} > 1 then (${some(deep + 1)}) else (${some(deep + 1)})`, () => `sum(${of('ABCD')}:${of('ABCD')})`, () => `max(${a}:${b}, ${n})`, () => `sum(Two.t) + Two!${a}`, () => `countif(${a}:${b}, ">1")`, () => `IFERROR(${some(deep + 1)}, ${a})`,
      () => deep ? a : `${a}:${b}`, () => deep ? n : `${of(['sorted', 'unique'])}(${a}:${b})`, () => `SWITCH(${a}, 1, ${some(deep + 1)}, ${some(deep + 1)})`,
    ][deep > 2 ? roll(6) : roll(19)]();
  };
  return { roll, of, place, formula: () => some(0) };
}
test('random editing gives what working everything out from the start gives', async () => {
  const c = await Core.open(), other = await Core.open(), seeds = +(process.env.GRIDLET_SEEDS ?? 60), from = +(process.env.GRIDLET_SEED ?? 1);
  for (let seed = from; seed < from + seeds; seed++) {
    const d = dice(seed), log = [];
    const b = book(sheet({ columns: named({ A: 'a', B: 'b', C: 'c' }), headings: d.roll(2) }), sheet({ id: 's2', name: 'Two', columns: named({ A: 't' }) }));
    b.names = [{ name: 'spot', at: area('D3') }];
    c.ask({ ask: 'load', book: b, journal: [], trusted: true });
    c.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 30, cols: 16 });
    const next = { s1: [1048576, 16384], s2: [1048576, 16384] };
    for (let step = 0; step < 40; step++) {
      const s = d.roll(4) ? 's1' : 's2', p = cell(d.place(), s), src = text => ({ text, dialect: 'patter' });
      const grow = (op, column) => { const count = d.roll(2) + 1, from = next[s][+column]; next[s][+column] += count; return [{ op, sheet: s, axis: column ? 'column' : 'row', at: column ? p.col : p.row, count, ids: [{ from, count }] }]; };
      const some = [
        () => ({ ask: 'type', at: p, text: d.of(['1', '2', '3', 'x', '', '0', '50%', '2026-01-02', 'yes', '=', '=)(', "'5"]) }), () => ({ ask: 'type', at: p, text: '=' + d.formula() }), () => ({ ask: 'type', at: p, text: '=' + d.formula() }), () => ({ ask: 'type', at: p, text: '=' + d.formula() }),
        () => [{ op: 'rule', sheet: s, column: d.roll(5), src: d.roll(3) ? src(d.formula()) : null }], () => grow(d.of(['insert', 'delete']), d.roll(4) === 0), () => ({ ask: 'sort_by', sheet: s, by: [{ column: d.roll(3), down: !d.roll(2) }] }),
        () => ({ ask: d.of(['undo', 'undo', 'redo']) }), () => [{ op: 'clear', at: { ...p, rows: 3, cols: 2 }, what: 'content' }], () => [{ op: 'headings', sheet: s, rows: d.roll(3) }],
        () => ({ ask: 'fill', from: { ...p, rows: 1, cols: 1 }, to: { ...p, rows: 4, cols: 1 } }), () => ({ ask: 'copy', from: { ...p, rows: 2, cols: 2 }, to: cell(d.place(), 's1'), what: 'all' }),
        () => [{ op: 'move', from: { ...p, rows: 2, cols: 2 }, to: cell(d.place(), 's1') }], () => ({ ask: 'filter_by', sheet: s, column: d.roll(3), keep: d.roll(2) ? { is: 'more', than: { t: 'number', v: 1 } } : null }),
        () => [{ op: 'name', target: { target: 'column', sheet: 's1', column: 1 }, to: d.of(['b', 'bee', null]) }], () => ({ ask: 'paste', at: p, cells: [['1', '=' + d.formula()], ['', 'x']] }),
      ];
      const r = d.of(some)(), request = Array.isArray(r) ? { ask: 'apply', tx: c.tx(r) } : r;
      log.push(JSON.stringify(Array.isArray(r) ? r : request));
      // Sometimes the next one comes before the values are ready.
      if (d.roll(5) === 0) c.send(request); else c.say(request);
      if (step % 5 !== 4) continue;
      const saved = c.save();
      other.ask({ ask: 'load', book: saved, journal: [], trusted: true });
      const here = values(c), there = values(other);
      try { assert.deepEqual(here, there); } catch (e) { e.message = `seed ${seed}, step ${step}\n${log.join('\n')}\n${e.message}\n${JSON.stringify(saved.sheets.map(s => [s.headings, s.columns, s.cells]))}`; throw e; }
      // The screen shows the same.
      const v = c.view, kinds = { blank: 0, number: 1, bool: 2, date: 3, text: 4, problem: 6 };
      for (let i = 0; i < v.rows * v.cols; i++) {
        const [r, k] = [v.rowAt[Math.floor(i / v.cols)], i % v.cols], x = here[0][0][r]?.[k];
        if (x && x.t !== 'list') assert.equal(v.kind[i], kinds[x.t], `seed ${seed}: ${r},${k}`);
        assert.equal(v.flags[i] & Flag.stale, 0);
      }
    }
  }
});

test('views', async () => {
  const c = await Core.open({ ...book(sheet({ headings: 1, columns: [{ id: 0, name: 'price', style: { format: '$0.00' } }, { id: 1, name: 'twice', rule: { text: 'price * 2', dialect: 'patter' }, checks: [{ check: 'number', max: 20 }] }],
    whens: [{ id: 'w', at: { sheet: 's1', row: 1, col: 0, rows: 100, cols: 2 }, test: { is: 'more', than: formula('A2 + 3') }, style: { look: 'loud' } }, { id: 'x', at: area('A2', 'A9'), test: { is: 'formula', src: { text: 'A2 = 7', dialect: 'patter' } }, style: { italic: true } }] })), looks: [{ name: 'loud', style: { bold: true } }] });
  const view = (r, k) => { const i = r * c.view.cols + k; return [c.view.text(i), c.view.kind[i], c.view.flags[i], c.view.styles[c.view.style[i]]]; };
  ['Price', '2.5', '7', '12'].forEach((t, i) => c.type(`A${i + 1}`, t));
  c.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 6, cols: 6 });
  assert.deepEqual(view(1, 0), ['$2.50', 1, 0, { format: '$0.00' }]);
  assert.deepEqual(view(1, 1), ['5', 1, 4, {}]);
  assert.deepEqual(view(2, 0), ['$7.00', 1, 0, { italic: true, format: '$0.00' }]);
  assert.deepEqual(view(2, 1), ['14', 1, 4, {}]);
  c.type('B3', '30');
  assert.deepEqual(view(2, 1), ['30', 1, 1 | 16, {}]);
  c.apply({ op: 'when', id: 'w', test: { is: 'more', than: { t: 'number', v: 10 } }, style: { look: 'loud' } });
  assert.deepEqual(view(3, 0), ['$12.00', 1, 0, { look: 'loud', bold: true, format: '$0.00' }]);
  c.type('D1', '=A2:A4');
  assert.deepEqual([view(0, 3)[2], view(1, 3).slice(0, 3), view(3, 3)[2]], [4, ['7', 1, 8], 0]);
  c.type('F1', '=1/0');
  assert.deepEqual(view(0, 5).slice(0, 3), ["Can't divide by zero.", 6, 4]);
  // Rows of a window are counted without hidden ones.
  c.ask({ ask: 'filter_by', sheet: 's1', column: 0, keep: { is: 'more', than: { t: 'number', v: 5 } } });
  assert.deepEqual([...c.view.rowAt], [0, 2, 3, 4, 5, 6]);
  assert.equal(view(1, 0)[0], '$7.00');
  const n = c.news.length;
  c.type('K3', '1');
  assert.ok(!c.news.slice(n).some(x => x.say === 'view'), 'nothing to see, nothing sent');
  c.ask({ ask: 'window', sheet: 's1', row: 1048570, col: 16380, rows: 20, cols: 20 });
  assert.equal(c.view.cols, 4);
  assert.equal(c.say({ ask: 'window', sheet: 'nope', row: 0, col: 0, rows: 1, cols: 1 }).why, 'unknown');
});

test('source gives back what was typed', async () => {
  const c = await Core.open();
  const source = a => c.ask({ ask: 'source', at: cell(a) }).text;
  for (const text of ['=A2 + 1', "'5", "'=x", "''", 'hello', ' spaced ', '12.5', '-3', '1E+30', '1/2/2026', '2026-01-02 12:30', '12:30:15', 'true', '1234567890123456', '0.000000000001', "'1/2"]) {
    c.type('A1', text);
    const before = c.value('A1'), shown = source('A1'), saved = same(c.save());
    c.type('A1', shown);
    assert.equal(same(c.save()), saved, `${text} came back as ${shown}`); assert.deepEqual(c.value('A1'), before);
  }
  assert.equal((c.type('A1', '=SUM(B1, 2)'), source('A1')), '=SUM(B1, 2)');
  assert.equal(source('Z9'), '');
  c.apply({ op: 'setting', key: 'region', value: 'de-DE' });
  c.type('A1', '1,5'); assert.equal(c.value('A1').v, 1.5); assert.equal(source('A1'), '1,5');
  c.type('A1', '=SUM(1,5; 2)'); assert.equal(c.value('A1').v, 3.5); assert.equal(source('A1'), '=SUM(1,5; 2)');
  assert.equal(c.say({ ask: 'source', at: cell('A1', 'nope') }).why, 'unknown');
  c.apply({ op: 'rule', sheet: 's1', column: 1, src: { text: 'A1 * 2', dialect: 'patter' } });
  c.type('A3', '1');
  assert.equal(source('B3'), '=A3 * 2');
});

test('summary', async () => {
  const c = await Core.open();
  ['1', '2', 'x', '=1/0', '4.5'].forEach((t, i) => c.type(`A${i + 1}`, t));
  const summary = (...at) => c.ask({ ask: 'summary', at }).summary;
  assert.deepEqual(summary(area('A1', 'B9')), { count: 5, numbers: 3, sum: '7.5', average: '2.5' });
  assert.deepEqual(summary(area('A1', 'A3'), area('A2', 'C5')), { count: 5, numbers: 3, sum: '7.5', average: '2.5' }, 'each once');
  assert.deepEqual(summary(area('A3')), { count: 1, numbers: 0 });
  assert.deepEqual(summary({ sheet: 's1', row: 0, col: 0, rows: null, cols: null }).count, 5);
  c.ask({ ask: 'filter_by', sheet: 's1', column: 0, keep: { is: 'not_equal', to: { t: 'number', v: 2 } } });
  assert.deepEqual(summary(area('A1', 'A9')), { count: 3, numbers: 2, sum: '5.5', average: '2.75' }, 'the hidden 2 and the problem are left out');
  c.type('C1', '0.1'); c.type('C2', '0.2');
  assert.equal(c.say({ ask: 'summary', at: [area('A1', 'A2', 'nope')] }).why, 'unknown');
});

test('edge', async () => {
  const c = await Core.open();
  for (const a of ['A1', 'A2', 'A3', 'A6', 'A7', 'C1', 'D1', 'E1', 'H1']) c.type(a, '1');
  const edge = (a, down, right) => { const { cell: x } = c.ask({ ask: 'edge', from: cell(a), down, right }); return String.fromCharCode(65 + x.col) + (x.row + 1); };
  assert.deepEqual([edge('A1', 1, 0), edge('A3', 1, 0), edge('A4', 1, 0), edge('A6', 1, 0), edge('A7', 1, 0)], ['A3', 'A6', 'A6', 'A7', 'A1048576']);
  assert.deepEqual([edge('A9', -1, 0), edge('A7', -1, 0), edge('A6', -1, 0), edge('A3', -1, 0), edge('A1', -1, 0), edge('B9', -1, 0)], ['A7', 'A6', 'A3', 'A1', 'A1', 'B1']);
  assert.deepEqual([edge('A1', 0, 1), edge('C1', 0, 1), edge('E1', 0, 1), edge('H1', 0, -1), edge('E1', 0, -1), edge('B2', 0, -1), edge('C5', 0, -1)], ['C1', 'E1', 'H1', 'E1', 'C1', 'A2', 'A5']);
  assert.equal(c.ask({ ask: 'edge', from: cell('H1'), down: 0, right: 1 }).cell.col, 16383);
  assert.equal(c.say({ ask: 'edge', from: cell('H1'), down: 1, right: 1 }).say, 'refused');
  c.apply({ op: 'filter', sheet: 's1', column: 0, keep: null, hidden: [{ from: 2, count: 4 }] });
  assert.deepEqual([edge('A1', 1, 0), edge('A7', -1, 0)], ['A7', 'A1'], 'hidden rows are stepped over');
});

test('text_of and paste', async () => {
  const c = await Core.open();
  c.ask({ ask: 'paste', at: cell('B2'), cells: [['1', '50%', 'a\tb'], ['', '=B2+1', 'say "hi"'], ['x']] });
  assert.deepEqual(c.read('B2', 'D4').map(r => r.map(short)), [[1, 0.5, 'a\tb'], ['', 2, 'say "hi"'], ['x', '', '']]);
  const text = (a, b) => c.ask({ ask: 'text_of', at: area(a, b) }).text;
  assert.equal(text('B2', 'D4'), '1\t50%\t"a\tb"\n\t2\t"say ""hi"""\nx\t\t');
  assert.equal(text('A1', 'B2'), '\t\n\t1');
  c.ask({ ask: 'undo' });
  assert.equal(text('B2', 'C3'), '\t\n\t', 'one step');
  c.ask({ ask: 'redo' });
  c.apply({ op: 'filter', sheet: 's1', column: 0, keep: null, hidden: [{ from: 2, count: 1 }] });
  c.ask({ ask: 'paste', at: cell('B2'), cells: [['7'], ['8']] });
  assert.deepEqual(['B2', 'B3', 'B4', 'C3'].map(a => c.show(a)), [7, '', 8, 8], 'a hidden row is left alone');
  assert.equal(text('B2', 'B4'), '7\n8');
  c.ask({ ask: 'paste', at: cell('B2'), cells: [['']] });
  assert.equal(c.show('B2'), '');
  assert.equal(c.say({ ask: 'paste', at: cell('B1048576'), cells: [['1'], ['2']] }).why, 'bad_range');
});

test('the outline, and requests for later', async () => {
  const c = await Core.open(book(sheet({ headings: 1, columns: [{ id: 0, name: 'n', px: 90 }], rows: [{ id: 3, px: 40 }] })));
  const outline = () => c.ask({ ask: 'outline' }).outline;
  ['N', '1', '2', '1'].forEach((t, i) => c.type(`A${i + 1}`, t));
  c.type('C2', 'x');
  c.ask({ ask: 'filter_by', sheet: 's1', column: 0, keep: { is: 'equal', to: { t: 'number', v: 1 } } });
  const o = outline(), s = o.sheets[0];
  assert.deepEqual([s.dataRows, s.shownRows, s.hidden, s.heights, s.usedRows, s.usedCols, s.columns[0].at, s.columns[0].px, o.canUndo, o.canRedo], [4, 1048575, [{ from: 2, count: 1 }], [{ at: 3, px: 40 }], 4, 3, 0, 90, true, false]);
  c.type('C2', ''); assert.equal(outline().sheets[0].usedCols, 1);
  assert.equal(c.say({ ask: 'run', script: 'a', handler: 'b' }).why, 'unknown'); assert.equal(c.say({ ask: 'answer', pause: 'a', value: { t: 'blank' } }).why, 'unknown'); assert.equal(c.say({ ask: 'stop' }).say, 'done');
  assert.equal(c.say({ ask: 'nonsense' }).say, 'refused');
});

test('new input is handled between slices, and undone the same', async () => {
  const n = 100_000, cells = [{ row: 0, col: 0, content: { t: 'number', v: 1 } }];
  for (let r = 1; r < n; r++) cells.push({ row: r, col: 0, content: formula(`A${r} + 1`) });
  const c = await Core.open(book(sheet({ cells })));
  assert.equal(c.show(`A${n}`), n);
  c.ask({ ask: 'window', sheet: 's1', row: n - 5, col: 0, rows: 5, cols: 1 });
  const first = c.send({ ask: 'type', at: cell('A1'), text: '5' });
  assert.equal(first(), null, 'not finished in one slice');
  assert.equal(c.view.flags[4] & Flag.stale, Flag.stale);
  const second = c.send({ ask: 'type', at: cell('A2'), text: '1' });
  while (c.more());
  assert.equal(first().say, 'done'); assert.equal(second().say, 'done');
  assert.equal(c.show(`A${n}`), n - 1); assert.equal(c.view.text(4), String(n - 1));
  c.ask({ ask: 'undo' }); c.ask({ ask: 'undo' });
  assert.equal(c.show(`A${n}`), n);
});

const fill = (n, f) => { const cells = []; for (let row = 0; row < n; row++) cells.push({ row, col: 0, content: f(row) }); return cells; };
test('big books are quick', async t => {
  const M = 1_000_000, times = {}, time = (what, f) => { const a = performance.now(), v = f(); times[what] = Math.round((performance.now() - a) * 10) / 10; return v; };
  const c = await Core.open(book(sheet({ cells: fill(100_000, r => r ? formula(`A${r} + 1`) : { t: 'number', v: 0 }) })));
  for (let i = 0; i < 9; i++) c.type('A1', String(i));
  time('one cell above a chain of 100,000', () => c.type('A1', '100')); assert.equal(c.show('A100000'), 100_099);
  const big = book(sheet({ cells: fill(M, r => ({ t: 'number', v: r % 100 })), columns: [{ id: 0, name: 'n' }] }));
  time('opening 1,000,000 numbers', () => c.ask({ ask: 'load', book: big, journal: [], trusted: true }));
  time('typing a sum of a column', () => c.type('C1', '=sum(n)')); assert.equal(c.show('C1'), 49_500_000);
  for (let i = 0; i < 5; i++) c.type('A9', String(i));
  time('one cell under a sum of 1,000,000', () => c.type('A9', '1000')); assert.equal(c.show('C1'), 49_500_992);
  c.type('C1', '');
  time('a rule over 1,000,000 rows', () => c.apply({ op: 'rule', sheet: 's1', column: 1, src: { text: 'n * 2 + 1', dialect: 'patter' } }));
  assert.equal(c.show('B1000000'), 199);
  time('one cell beside that rule', () => c.type('A9', '3')); assert.equal(c.show('B9'), 7);
  assert.equal(time('summary of 2,000,000 cells', () => c.ask({ ask: 'summary', at: [{ sheet: 's1', row: 0, col: 0, rows: null, cols: null }] })).summary.count, 2 * M);
  assert.equal(time('edge over 1,000,000 rows', () => c.ask({ ask: 'edge', from: cell('A1'), down: 1, right: 0 })).cell.row, M - 1);
  time('inserting a row at the top', () => c.apply({ op: 'insert', sheet: 's1', axis: 'row', at: 0, count: 1, ids: [{ from: 1048576, count: 1 }] })); assert.equal(c.show('B1000001'), 199);
  t.diagnostic(JSON.stringify(times, null, 1));
  // Far above the budgets, as other work may be going on here. They catch only work that grows with the wrong thing.
  assert.ok(times['one cell above a chain of 100,000'] < 1000); assert.ok(times['one cell beside that rule'] < 100); assert.ok(times['edge over 1,000,000 rows'] < 200); assert.ok(times['summary of 2,000,000 cells'] < 500);
});

test('checks: which cells fail, and on which check', async () => {
  const columns = [{ id: 0, name: 'item', checks: [{ check: 'needed' }, { check: 'list', values: ['Tea', 'Juice'] }] }, { id: 1, name: 'quantity', checks: [{ check: 'needed' }, { check: 'number', min: 1, whole: true }] },
    { id: 2, name: 'code', checks: [{ check: 'pattern', regex: '[A-Z]{2}\\d+' }] }, { id: 3, name: 'twice', rule: { text: 'quantity * 2', dialect: 'patter' }, checks: [{ check: 'number', max: 10 }] }];
  const c = await Core.open(book(sheet({ headings: 1, columns })));
  for (const [a, t] of [['A2', 'tea'], ['B2', '3'], ['C2', 'AB12'], ['A3', 'Milk'], ['B3', '2.5'], ['C3', 'AB12x'], ['B4', '6']]) c.type(a, t);
  const failed = (row, rows, col = 0, cols = 4) => c.ask({ ask: 'check', at: { sheet: 's1', row, col, rows, cols } }).failed.map(f => `${'ABCD'[f.col]}${f.row + 1} ${f.check.check}`);
  assert.deepEqual(failed(0, null), ['A3 list', 'B3 number', 'C3 pattern', 'A4 needed', 'D4 number']);
  assert.deepEqual(failed(1, 1), []); assert.deepEqual(failed(9, 1), ['A10 needed', 'B10 needed']); // a row nobody has begun
  assert.deepEqual(failed(0, null, 1, 1), ['B3 number']);
  c.apply({ op: 'insert', sheet: 's1', axis: 'row', at: 2, count: 1, ids: [{ from: 1048576, count: 1 }] });
  assert.deepEqual(c.ask({ ask: 'check', at: { sheet: 's1', row: 1, col: 0, rows: 3, cols: 1 } }).rows, [{ from: 1, count: 1 }, { from: 1048576, count: 1 }, { from: 2, count: 1 }]);
  assert.deepEqual(c.ask({ ask: 'find_rows', sheet: 's1', ids: [2, 1048576, 1048575, 1] }).places, [3, 2, -1, 1]);
  assert.equal(c.say({ ask: 'check', at: { sheet: 's9', row: 0, col: 0, rows: 1, cols: 1 } }).why, 'unknown');
  assert.deepEqual(c.ask({ ask: 'outline' }).outline.sheets[0].columns[2].checks, columns[2].checks);
});

test('text patterns are in the second part, and names in any language are not', async () => {
  const was = fetched.scripts, c = await Core.open(book(sheet({ columns: named({ A: 'größe', B: 'ราคาที่ดี' }) })));
  c.type('A2', '2'); c.type('B2', '3'); c.type('C2', '=größe*ราคาที่ดี'); assert.equal(c.show('C2'), 6); c.type('D2', '=match("t*", d5:d6)'); assert.equal(fetched.scripts, was);
  c.apply({ op: 'check', sheet: 's1', column: 0, checks: [{ check: 'pattern', regex: '\\p{Lu}\\d+' }] }); assert.equal(fetched.scripts, was + 1);
  c.type('A2', 'É12'); c.type('A3', 'é12'); assert.deepEqual(c.ask({ ask: 'check', at: { sheet: 's1', row: 1, col: 0, rows: 2, cols: 1 } }).failed.map(f => f.row), [2]);
});

test('the part that only scripts need is fetched when the first script is there, and not before', async () => {
  let was = fetched.scripts; const more = () => { const n = fetched.scripts - was; was += n; return n; }, c = await Core.open(book(sheet({ columns: named({ A: 'price' }) })));
  c.type('A1', '2'); c.type('B1', '=price*2'); c.type('C1', '=if(b1>3,"many","few")'); c.ask({ ask: 'undo' }); c.ask({ ask: 'redo' }); c.ask({ ask: 'stop' }); c.ask({ ask: 'outline' });
  c.apply({ op: 'button', sheet: 's1', id: 'go', label: 'Go' }); assert.equal(more(), 0);
  c.apply({ op: 'script', id: 'go', source: 'on click of [Go]\n  set a1 to 5\nend' }); assert.deepEqual(c.ask({ ask: 'outline' }).outline.listens ?? [], []); assert.equal(more(), 1);
  c.ask({ ask: 'run', script: 'go', handler: 'click of [Go]' }); assert.equal(c.show('B1'), 10); assert.equal(more(), 0);
});

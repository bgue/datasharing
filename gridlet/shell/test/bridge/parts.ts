// Checks that need no browser.
import type { JournalEntry } from '../../src/c1';
import { blankBook, nearestRegion } from '../../src/bridge/books';
import { foldable } from '../../src/bridge/journal';
import { findPlace, letters, positionOf } from '../../src/bridge/places';
import { fromLocalDays, localDays } from '../../src/bridge/values';

export function run(assert: { equal(a: unknown, b: unknown, m?: string): void; deepEqual(a: unknown, b: unknown, m?: string): void; throws(f: () => unknown, e?: object): void }) {
  const book = blankBook('en-US'), one = book.sheets[0]!;
  one.columns = [{ at: 0, id: 5, name: 'price' }, { at: 2, id: 1, name: 'unit cost' }]; one.colOrder = [{ from: 5, count: 1 }, { from: 0, count: 5 }, { from: 6, count: 16378 }];
  book.sheets.push({ ...structuredClone(one), id: 's2', name: 'My Orders', headings: 1 }, { ...structuredClone(one), id: 's3', name: 'B2' });
  book.names = [{ name: 'Rates', at: { sheet: 's2', row: 1, col: 1, rows: 2, cols: 2 } }];
  const cells = (t: string) => { const p = findPlace(book, t); return p.is === 'cells' ? [p.at.sheet, p.at.row, p.at.col, p.at.rows, p.at.cols, p.one] : [p.sheet.id, p.col]; };
  for (const [t, want] of Object.entries({
    b2: ['s1', 1, 1, 1, 1, true], ' $B$2 ': ['s1', 1, 1, 1, 1, true], 'c9:B2': ['s1', 1, 1, 8, 2, false], "'My Orders'!b2": ['s2', 1, 1, 1, 1, true], 'my orders.xfd1048576': ['s2', 1048575, 16383, 1, 1, true],
    'a:c': ['s1', 0, 0, null, 3, false], '[My Orders].2:3': ['s2', 1, 0, 2, null, false], price: ['s1', 0], 'My Orders.[unit cost]': ['s2', 2], 'unit cost': ['s1', 2], rates: ['s2', 1, 1, 2, 2, false], 'b2.price': ['s3', 0], 'b2!b2': ['s3', 1, 1, 1, 1, true],
  })) assert.deepEqual(cells(t), want, t);
  for (const [t, code] of Object.entries({ '': 'bad_place', 'a.b.c': 'bad_place', '[b2]': 'unknown', b0: 'unknown', xfe1: 'unknown', a1048577: 'unknown', 'Nope!a1': 'unknown', 'b2.rates': 'unknown' })) assert.throws(() => findPlace(book, t), { code });
  assert.deepEqual([0, 25, 26, 701, 702, 16383].map(letters), ['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
  assert.equal(positionOf(one.colOrder, 6), 6); assert.equal(positionOf(one.colOrder, 99999), -1);
  assert.deepEqual(['de-AT', 'JA', 'sv-SE', 'zz', 'en'].map(nearestRegion), ['de-DE', 'ja-JP', 'sv-SE', 'en-US', 'en-US']);

  assert.equal(localDays(new Date(2026, 11, 28, 12)), 46384.5); // 2026-12-28 is 46384 in Excel
  assert.equal(localDays(new Date(2000, 1, 29)), 36585);
  for (const d of [new Date(2026, 6, 1, 23, 59, 59, 999), new Date(1899, 11, 30), new Date(1850, 0, 1, 6)]) assert.equal(fromLocalDays(localDays(d)).getTime(), d.getTime());

  // Folding, against a plain model: a history with 200 steps, started afresh after the fold, must end the same.
  type Step = string;
  const play = (es: JournalEntry[]) => {
    const undo: Step[] = [], redo: Step[] = []; let ok = true;
    for (const e of es) {
      if (e.j === 'do') { undo.push(e.tx.id); redo.length = 0; if (undo.length > 200) undo.shift(); continue; }
      const s = (e.j === 'undo' ? undo : redo).pop();
      if (s !== e.tx) ok = false; else (e.j === 'undo' ? redo : undo).push(s);
    }
    return { undo, redo, ok };
  };
  let seed = 7; const rnd = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  for (let round = 0; round < 60; round++) {
    const es: JournalEntry[] = [], bias = 2 + rnd(8);
    for (let i = 0, n = rnd(700); i < n; i++) {
      const { undo, redo } = play(es), k = rnd(bias);
      if (k === 0 && undo.length) es.push({ j: 'undo', tx: undo.at(-1)! });
      else if (k === 1 && redo.length) es.push({ j: 'redo', tx: redo.at(-1)! });
      else es.push({ j: 'do', tx: { id: 't' + i, by: 'user', label: '', ops: [], now: 0, seed: 0 } });
      if (i % 50 === 0 && rnd(4) === 0) break;
    }
    const all = play(es), good = (k: number) => { const r = play(es.slice(k)); return r.ok && r.undo.join() === all.undo.join() && r.redo.join() === all.redo.join(); };
    let best = 0; for (let k = 0; k <= es.length; k++) if (good(k)) best = k;
    assert.equal(foldable(es), best, `round ${round}, ${es.length} entries`);
  }
}

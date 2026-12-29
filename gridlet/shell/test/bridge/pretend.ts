// A pretend core for the tests of the bridge and of the joined parts: C1 messages as bytes, but only sums and products, one region,
// and only the operations below. References aren't rewritten, except when a formula is copied.
import type { Answer, Book, Cell, CellRef, Change, Content, JournalEntry, Message, Op, Outline, Range, Refusal, Reply, Run, Sheet, Style, Transaction, Value } from '../../src/c1';
import type { Core, CoreOut } from '../../src/bridge/core';
import { localDays } from '../../src/bridge/values';

const ids = (runs: Run[]) => (at: number) => { for (const r of runs) { if (at < r.count) return r.from + at; at -= r.count; } return -1; };
const at = (runs: Run[], id: number) => { let n = 0; for (const r of runs) { if (id >= r.from && id < r.from + r.count) return n + id - r.from; n += r.count; } return -1; };
class No extends Error { constructor(readonly why: Refusal, m: string) { super(m); } }

const ROWS = 1048576, COLS = 16384, DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const letter = (c: number) => String.fromCharCode(65 + c), place = (l: string) => l.toUpperCase().charCodeAt(0) - 65;
const shifted = (c: Content, down: number, right: number): Content => c.t !== 'formula' ? c : { t: 'formula', src: { ...c.src, text: c.src.text.replace(/(\$?)([a-z])(\$?)(\d+)(?![\w(])/gi, (_, a, l, b, n) => {
  const row = b ? +n : +n + down, col = place(l) + (a ? 0 : right);
  return row < 1 || col < 0 || col > 25 ? '#REF!' : a + letter(col) + b + row;
}) } };
const runs = (list: number[]) => { const out: Run[] = []; for (const id of list) { const l = out.at(-1); if (l && l.from + l.count === id) l.count++; else out.push({ from: id, count: 1 }); } return out; };

/** With `paint`, all text is bold and blue, so that a test sees styles without setting any. */
export function pretend(out: CoreOut, paint = false): Core {
  const enc = new TextEncoder();
  let book!: Book, undo: { tx: string; before: string }[] = [], redo: typeof undo = [], win: Extract<Message['request'], { ask: 'window' }> | null = null, made = 0;
  const say = (n: number | null, reply: Reply, view?: Uint8Array) => out.answer(enc.encode(JSON.stringify({ n, reply } satisfies Answer)), view);
  const sheet = (id: string): Sheet => { const s = book.sheets.find(s => s.id === id); if (!s) throw new No('unknown', 'No such sheet.'); return s; };
  const index = new WeakMap<Cell[], { size: number; at: Map<number, Cell> }>();
  const find = (s: Sheet, row: number, col: number) => {
    let i = index.get(s.cells);
    if (!i || i.size !== s.cells.length) index.set(s.cells, i = { size: s.cells.length, at: new Map(s.cells.map(c => [c.row * COLS + c.col, c])) });
    return i.at.get(row * COLS + col);
  };
  const cell = (s: Sheet, r: number, c: number) => find(s, ids(s.rowOrder)(r), ids(s.colOrder)(c));
  const used = (s: Sheet) => s.cells.reduce((m, c) => c.content ? Math.max(m, at(s.rowOrder, c.row) + 1) : m, 0);
  const wide = (s: Sheet) => s.cells.reduce((m, c) => c.content ? Math.max(m, at(s.colOrder, c.col) + 1) : m, 0);
  const hiddenAt = (s: Sheet) => new Set(s.hidden.flatMap(h => Array.from({ length: h.count }, (_, i) => at(s.rowOrder, h.from + i))));
  /** The first `n` positions from `from` on that aren't hidden. */
  const seen = (s: Sheet, from: number, n: number, end = ROWS) => { const no = hiddenAt(s), out: number[] = []; for (let r = from; out.length < n && r < end; r++) if (!no.has(r)) out.push(r); return out; };
  /** The rows and columns of a range that can hold anything, hidden rows left out. */
  const area = (a: Range) => { const s = sheet(a.sheet); return { s, rows: seen(s, a.row, ROWS, Math.min(a.row + (a.rows ?? ROWS), used(s))), cols: Array.from({ length: Math.max(0, Math.min(a.col + (a.cols ?? COLS), wide(s)) - a.col) }, (_, i) => a.col + i) }; };

  function value(s: Sheet, r: number, c: number, deep = 0): Value {
    const x = cell(s, r, c)?.content;
    if (!x) return { t: 'blank' };
    if (x.t !== 'formula') return x;
    if (deep > 20) return { t: 'problem', code: 'loop' };
    let sum = 0;
    for (const part of x.src.text.replace(/^sum\((.*)\)$/i, '$1').split('+')) {
      if (part.includes('*')) {
        let product = 1;
        for (const f of part.split('*')) {
          const m = /^\s*\$?([a-z])\$?(\d+)\s*$/i.exec(f), v = m && value(s, +m[2]! - 1, place(m[1]!), deep + 1);
          if (v?.t === 'problem') return v;
          if (v?.t === 'text') return { t: 'problem', code: 'not_number', parts: [v.v] };
          product *= m ? v?.t === 'number' ? v.v : 0 : +f;
        }
        sum += product; continue;
      }
      const m = /^\s*\$?([a-z])\$?(\d+)(?::\$?([a-z])\$?(\d+))?\s*$/i.exec(part);
      if (!m) { sum += +part; continue; }
      const col = (l: string) => l.toLowerCase().charCodeAt(0) - 97;
      for (let i = +m[2]! - 1; i < +(m[4] ?? m[2]!); i++) for (let j = col(m[1]!); j <= col(m[3] ?? m[1]!); j++) { const v = value(s, i, j, deep + 1); if (v.t === 'number') sum += v.v; }
    }
    return Number.isFinite(sum) ? { t: 'number', v: sum } : { t: 'problem', code: 'not_number' };
  }
  const read = (text: string): Content => /^=./.test(text) ? { t: 'formula', src: { text: text.slice(1), dialect: 'patter' } } : text.trim() === '' ? { t: 'blank' } : text[0] === "'" ? { t: 'text', v: text.slice(1) } : Number.isFinite(+text) ? { t: 'number', v: +text } : { t: 'text', v: text };
  const source = (c: Content | undefined) => !c || c.t === 'blank' ? '' : c.t === 'formula' ? '=' + c.src.text : c.t === 'text' && read(c.v).t !== 'text' ? "'" + c.v : String(c.v);
  const nice = (v: number, format?: string | null) => format?.includes('.00') ? (format.startsWith('$') ? '$' : '') + v.toFixed(2) : String(+v.toPrecision(12));
  const shows = (v: Value, style?: Style) => v.t === 'blank' ? '' : v.t === 'number' ? nice(v.v, style?.format) : v.t !== 'problem' ? String((v as { v: unknown }).v)
    : v.parts ? `Can't multiply "${v.parts[0]}", because it isn't a number. Try a number.` : 'Can\'t do that.';
  const styled = (s: Sheet, r: number, c: number): Style => { const own = { ...s.columns.find(x => x.id === ids(s.colOrder)(c))?.style, ...cell(s, r, c)?.style }; return { ...book.looks.find(l => l.name === own.look)?.style, ...own }; };
  const values = () => new Map(book.sheets.flatMap(s => s.cells.map(c => [`${s.id},${c.row},${c.col}`, value(s, at(s.rowOrder, c.row), at(s.colOrder, c.col))] as const)));

  function op(o: Op) {
    if (o.op === 'set' || o.op === 'clear' || o.op === 'style') {
      const s = sheet(o.at.sheet), { row, col } = o.at, rows = o.at.rows ?? used(s), cols = o.at.cols ?? wide(s);
      if (row + rows > ROWS) throw new No('bad_range', 'Off the sheet.');
      if (o.op === 'set' && (o.cells.length !== rows || o.cells.some(r => r.length !== cols))) throw new No('shape', 'The wrong shape.');
      const now = new Map(s.cells.map(c => [c.row * COLS + c.col, c])), R = ids(s.rowOrder), C = ids(s.colOrder);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const id = { row: R(row + r), col: C(col + c) }, key = id.row * COLS + id.col, old = now.get(key);
        let { content, style } = old ?? {};
        if (o.op === 'set') content = o.cells[r]![c]!;
        else if (o.op === 'style') style = Object.fromEntries(Object.entries({ ...style, ...o.style }).filter(x => x[1] !== null));
        else { if (o.what !== 'style') content = undefined; if (o.what !== 'content') style = undefined; }
        if (content?.t === 'blank') content = undefined;
        now.delete(key); // so that a changed cell comes last, as a new one does
        if (content || style && Object.keys(style).length) now.set(key, { ...id, ...(content && { content }), ...(style && { style }) });
      }
      s.cells = [...now.values()];
    } else if (o.op === 'move') {
      const s = sheet(o.from.sheet), t = sheet(o.to.sheet), rows = o.from.rows!, cols = o.from.cols!;
      const got = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => ({ ...cell(s, o.from.row + r, o.from.col + c) })));
      op({ op: 'clear', at: o.from, what: 'all' });
      op({ op: 'clear', at: { ...o.to, rows, cols }, what: 'all' });
      got.forEach((line, r) => line.forEach((x, c) => { const id = { row: ids(t.rowOrder)(o.to.row + r), col: ids(t.colOrder)(o.to.col + c) }; if (x.content || x.style) t.cells = [...t.cells, { ...x, ...id } as Cell]; }));
    } else if (o.op === 'size') {
      const s = sheet(o.sheet);
      for (let i = o.at; i < o.at + o.count; i++) {
        const list: { id: number; px?: number }[] = o.axis === 'row' ? s.rows : s.columns, id = ids(o.axis === 'row' ? s.rowOrder : s.colOrder)(i);
        let x = list.find(x => x.id === id); if (!x) list.push(x = { id });
        if (o.px === null) delete x.px; else x.px = o.px;
      }
    } else if (o.op === 'looks') {
      book.looks = [...book.looks.filter(l => l.name !== o.name), ...(o.style ? [{ name: o.name, style: o.style }] : [])];
    } else if (o.op === 'filter') {
      const s = sheet(o.sheet); s.hidden = o.hidden;
      let c = s.columns.find(c => c.id === o.column); if (!c) s.columns.push(c = { id: o.column });
      if (o.keep) c.keep = o.keep; else delete c.keep;
    } else if (o.op === 'name' && o.target.target === 'column') {
      const s = sheet(o.target.sheet), id = o.target.column;
      const { name, ...old } = s.columns.find(c => c.id === id) ?? { id };
      s.columns = [...s.columns.filter(c => c.id !== id), { ...old, ...(o.to === null ? {} : { name: o.to }) }];
    } else if (o.op === 'sheet' && o.do === 'add') {
      book.sheets.push({ ...structuredClone(book.sheets[0]!), id: o.id, name: o.name!, cells: [], columns: [] });
    } else if (o.op === 'sort') {
      // Either every row, or the data rows as C1 says.
      const s = sheet(o.sheet), n = o.order.reduce((n, r) => n + r.count, 0), id = ids(s.rowOrder);
      if (n === ROWS) s.rowOrder = o.order;
      else {
        const rest: Run[] = []; let p = 0;
        for (const r of s.rowOrder) { const skip = Math.max(0, s.headings + n - p); if (skip < r.count) rest.push({ from: r.from + skip, count: r.count - skip }); p += r.count; }
        s.rowOrder = [...runs(Array.from({ length: s.headings }, (_, i) => id(i))), ...o.order, ...rest];
      }
    }
    else throw new No('unknown', `The pretend core can't ${o.op}.`);
  }
  function apply(tx: Transaction) {
    const before = JSON.stringify(book);
    try { tx.ops.forEach(op); } catch (e) { book = JSON.parse(before); throw e; }
    undo.push({ tx: tx.id, before }); if (undo.length > 200) undo.shift();
    redo = [];
  }
  function back(from: typeof undo, to: typeof undo): string | undefined {
    const step = from.pop();
    if (!step) return undefined;
    to.push({ tx: step.tx, before: JSON.stringify(book) });
    book = JSON.parse(step.before);
    return step.tx;
  }
  /** Some texts are traps, so that tests can choose when it goes wrong. */
  const trap = (word: string) => { if (book.sheets.some(s => s.cells.some(c => c.content?.t === 'text' && c.content.v === word))) { if (word === 'hang!') for (;;); throw Error('trap'); } };

  function view() {
    if (!win) return;
    const { row, col, rows: R, cols: C } = win, s = sheet(win.sheet), n = R * C, texts: Uint8Array[] = [], ends: number[] = [], kinds: number[] = [], flags: number[] = [], tag = { blank: 0, number: 1, bool: 2, date: 3, text: 4, problem: 6, waiting: 7, list: 8 };
    const at = seen(s, row + [...hiddenAt(s)].sort((a, b) => a - b).reduce((n, h) => h <= row + n ? n + 1 : n, 0), R), list: string[] = ['{}'], looks: number[] = [];
    let end = 0;
    for (const r of at) for (let c = 0; c < C; c++) {
      const v = value(s, r, col + c), style = paint ? v.t === 'text' ? { bold: true, ink: '#123456' } : {} : styled(s, r, col + c), t = enc.encode(shows(v, style)), key = JSON.stringify(style);
      if (!list.includes(key)) list.push(key);
      looks.push(list.indexOf(key));
      texts.push(t); ends.push(end += t.length); kinds.push(tag[v.t]); flags.push(cell(s, r, col + c)?.content?.t === 'formula' ? 4 : 0);
    }
    const styles = enc.encode(`[${list.join()}]`);
    const fixed = 8 * R + 8 * n, pad = (4 - fixed % 4) % 4, b = new Uint8Array(fixed + pad + 4 + styles.length + end), d = new DataView(b.buffer);
    at.forEach((p, r) => { d.setUint32(4 * r, p, true); d.setUint32(4 * (R + r), ids(s.rowOrder)(p), true); });
    ends.forEach((e, i) => d.setUint32(8 * R + 4 * i, e, true));
    kinds.forEach((k, i) => { d.setUint16(8 * R + 4 * n + 2 * i, looks[i]!, true); b[8 * R + 6 * n + i] = k; b[8 * R + 7 * n + i] = flags[i]!; });
    d.setUint32(fixed + pad, styles.length, true); b.set(styles, fixed + pad + 4);
    let p = fixed + pad + 4 + styles.length;
    for (const t of texts) { b.set(t, p); p += t.length; }
    say(null, { say: 'view', sheet: s.id, row, col, rows: R, cols: C }, b);
  }

  function change(n: number, f: () => JournalEntry | undefined) {
    const before = values(), entry = f();
    if (!entry) return say(n, { say: 'done' });
    trap('crash early!');
    say(n, { say: 'journal', entry });
    trap('crash!'); trap('hang!');
    const after = values(), changes: Change[] = [];
    for (const k of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(k) ?? { t: 'blank' }, b = after.get(k) ?? { t: 'blank' }, [s, r, c] = k.split(',');
      if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ sheet: s!, row: +r!, col: +c!, before: a, after: b });
    }
    view();
    say(n, { say: 'done', tx: entry.j === 'do' ? entry.tx.id : entry.tx, changes });
  }
  const make = (n: number, label: string, ops: Op[]) => change(n, () => {
    const tx: Transaction = { id: `c${Date.now()}-${++made}-${Math.random()}`, by: 'user', label, ops, now: localDays(new Date()), seed: 1 };
    apply(tx); return { j: 'do', tx };
  });
  /** Puts what a cell holds, changed by `f`, and how it looks, somewhere else. */
  const put = (from: Cell | undefined, to: CellRef, down: number, right: number, content = from?.content): Op[] => [
    { op: 'clear', at: { ...to, rows: 1, cols: 1 }, what: 'all' },
    ...(content ? [{ op: 'set', at: { ...to, rows: 1, cols: 1 }, cells: [[shifted(content, down, right)]] } as Op] : []), ...(from?.style ? [{ op: 'style', at: { ...to, rows: 1, cols: 1 }, style: from.style } as Op] : [])];
  function copied(from: Range, to: CellRef): Op[] {
    const s = sheet(from.sheet);
    return seen(s, from.row, from.rows!, from.row + from.rows!).flatMap((r, i) => Array.from({ length: from.cols! }, (_, c) => put(cell(s, r, from.col + c), { ...to, row: to.row + i, col: to.col + c }, to.row + i - r, to.col - from.col)).flat());
  }
  function filled(from: Range, to: Range): Op[] {
    const s = sheet(from.sheet), down = to.rows !== from.rows, n = down ? from.rows! : from.cols!, first = down ? to.row - from.row : to.col - from.col, count = down ? to.rows! : to.cols!, ops: Op[] = [];
    for (let line = 0; line < (down ? from.cols! : from.rows!); line++) {
      const where = (i: number) => down ? { sheet: from.sheet, row: from.row + i, col: from.col + line } : { sheet: from.sheet, row: from.row + line, col: from.col + i };
      const got = Array.from({ length: n }, (_, i) => cell(s, where(i).row, where(i).col)), v = got.map(c => c?.content), a = v[0], b = v[1];
      const by = n > 1 && a?.t === 'number' && b?.t === 'number' && v.every((x, i) => x?.t === 'number' && Math.abs(x.v - a.v - i * (b.v - a.v)) < 1e-9) ? b.v - a.v : null;
      for (let i = first; i < first + count; i++) {
        if (i >= 0 && i < n) continue;
        const j = ((i % n) + n) % n, end = a?.t === 'text' && n === 1 ? /^(.*?)(\d+)$/.exec(a.v) : null, day = a?.t === 'text' && n === 1 ? DAYS.indexOf(a.v) : -1;
        const next: Content | undefined = by !== null ? { t: 'number', v: +((a as { v: number }).v + by * i).toPrecision(12) } : end ? { t: 'text', v: end[1]! + (+end[2]! + i) } : day >= 0 ? { t: 'text', v: DAYS[(((day + i) % 7) + 7) % 7]! } : v[j];
        ops.push(...put(got[j], where(i), down ? i - j : 0, down ? 0 : i - j, next));
      }
    }
    return ops;
  }
  const step = (j: 'undo' | 'redo') => { const tx = j === 'undo' ? back(undo, redo) : back(redo, undo); return tx === undefined ? undefined : { j, tx }; };

  function answer({ n, request: q }: Message) {
    switch (q.ask) {
      case 'load':
        if (q.book.gridlet !== '0.1' || q.book.name === 'refuse me') throw new No('bad_value', 'Not a book.');
        book = q.book; undo = []; redo = []; win = null;
        for (const e of q.journal) {
          if (e.j === 'do') apply(e.tx);
          else if (step(e.j)?.tx !== e.tx) throw new No('bad_value', 'The journal does not fit.');
          trap('crash!'); trap('hang!');
        }
        return say(n, { say: 'done' });
      case 'apply': return change(n, () => { apply(q.tx); return { j: 'do', tx: q.tx }; });
      case 'type': return make(n, `Typed ${q.text}`, [{ op: 'set', at: { ...q.at, rows: 1, cols: 1 }, cells: [[read(q.text)]] }]);
      case 'type_all': return make(n, `Typed ${q.text}`, q.at.flatMap(a => {
        if (a.rows === null || a.cols === null) throw new No('limit', 'That is too many cells.');
        return seen(sheet(a.sheet), a.row, a.rows, a.row + a.rows).map((r): Op => ({ op: 'set', at: { ...a, row: r, rows: 1 }, cells: [Array.from({ length: a.cols! }, (_, c) => shifted(read(q.text), r - q.from.row, a.col + c - q.from.col))] }));
      }));
      case 'paste': { const s = sheet(q.at.sheet), rows = seen(s, q.at.row, q.cells.length); return make(n, 'Paste', q.cells.map((line, i): Op => ({ op: 'set', at: { ...q.at, row: rows[i]!, rows: 1, cols: line.length }, cells: [line.map(read)] }))); }
      case 'copy': case 'fill': return make(n, q.ask === 'copy' ? 'Copy' : 'Fill', q.ask === 'copy' ? copied(q.from, q.to) : filled(q.from, q.to));
      case 'sort_by': {
        const s = sheet(q.sheet), id = ids(s.rowOrder), rank = { number: 0, date: 0, text: 1, bool: 2, list: 3, problem: 4, waiting: 5, blank: 6 }, cols = q.by.map(k => at(s.colOrder, k.column));
        const list = Array.from({ length: Math.max(0, used(s) - s.headings) }, (_, i) => ({ id: id(s.headings + i), keys: cols.map(c => value(s, s.headings + i, c)) }));
        if (!list.length) return say(n, { say: 'done' });
        list.sort((x, y) => { for (const [i, k] of q.by.entries()) {
          const a = x.keys[i]!, b = y.keys[i]!, by = rank[a.t] - rank[b.t], last = rank[a.t] > 3 || rank[b.t] > 3, v = by || (a.t === 'number' && b.t === 'number' ? a.v - b.v : a.t === 'text' && b.t === 'text' ? a.v.localeCompare(b.v) : 0);
          if (v) return k.down && !last ? -v : v;
        } return 0; });
        return make(n, 'Sort', [{ op: 'sort', sheet: q.sheet, by: q.by, order: runs(list.map(x => x.id)) }]);
      }
      case 'outline': {
        const sheets = book.sheets.map(s => ({ id: s.id, name: s.name, headings: s.headings, frozenRows: s.frozenRows, frozenCols: s.frozenCols, dataRows: Math.max(s.headings, used(s)), shownRows: ROWS - s.hidden.reduce((n, h) => n + h.count, 0), nextRow: s.nextRow, nextCol: s.nextCol, buttons: s.buttons, usedRows: used(s), usedCols: wide(s),
          hidden: runs([...hiddenAt(s)].sort((a, b) => a - b)), heights: s.rows.filter(r => r.px !== undefined).map(r => ({ at: at(s.rowOrder, r.id), px: r.px! })).sort((a, b) => a.at - b.at),
          columns: s.columns.map(({ id, name, px, rule, total, keep }) => ({ at: at(s.colOrder, id), id, name, px, rule, total, keep })).sort((a, b) => a.at - b.at) }));
        return say(n, { say: 'done', outline: { name: book.name, region: book.region, sheets, names: book.names, looks: book.looks.map(l => l.name), canUndo: undo.length > 0, canRedo: redo.length > 0 } satisfies Outline });
      }
      case 'source': return say(n, { say: 'done', text: source(cell(sheet(q.at.sheet), q.at.row, q.at.col)?.content) });
      case 'summary': {
        const met = new Map(q.at.flatMap(a => { const { s, rows, cols } = area(a); return rows.flatMap(r => cols.map(c => [`${s.id},${r},${c}`, value(s, r, c)] as const)); }));
        const all = [...met.values()], numbers = all.flatMap(v => v.t === 'number' ? [v.v] : []), sum = numbers.reduce((a, b) => a + b, 0);
        return say(n, { say: 'done', summary: { count: all.filter(v => v.t !== 'blank').length, numbers: numbers.length, ...(numbers.length ? { sum: nice(+sum.toFixed(2)), average: nice(+(sum / numbers.length).toFixed(2)) } : {}) } });
      }
      case 'edge': {
        const s = sheet(q.from.sheet), by = q.down || q.right, no = hiddenAt(s), end = by < 0 ? 0 : (q.down ? ROWS : COLS) - 1, from = q.down ? q.from.row : q.from.col;
        const full = (i: number) => value(s, q.down ? i : q.from.row, q.down ? q.from.col : i).t !== 'blank', step = (i: number) => { do i += by; while (q.down && no.has(i)); return i; }, far = (q.down ? used(s) : wide(s)) + 1;
        let i = from;
        if (i !== end) {
          const run = full(i) && full(step(i));
          i = step(i);
          if (run) while (i !== end && full(step(i))) i = step(i);
          else while (i !== end && !full(i)) i = by > 0 && i > far ? end : step(i);
        }
        return say(n, { say: 'done', cell: { ...q.from, ...(q.down ? { row: i } : { col: i }) } });
      }
      case 'text_of': {
        const { s, rows, cols } = area(q.at), quoted = (t: string) => /[\t\r\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
        return say(n, { say: 'done', text: rows.map(r => cols.map(c => quoted(shows(value(s, r, c), styled(s, r, c)))).join('\t')).join('\n') });
      }
      case 'undo': case 'redo': return change(n, () => step(q.ask as 'undo' | 'redo'));
      case 'window': sheet(q.sheet); win = q; say(n, { say: 'done' }); return view();
      case 'read': {
        const s = sheet(q.at.sheet), rows = q.at.rows ?? used(s), cols = q.at.cols ?? 5;
        return say(n, { say: 'done', values: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => value(s, q.at.row + r, q.at.col + c))) });
      }
      case 'save': return say(n, { say: 'done', book: { ...book, sheets: book.sheets.map(s => ({ ...s, cells: [...s.cells].sort((a: Cell, b: Cell) => at(s.rowOrder, a.row) - at(s.rowOrder, b.row) || a.col - b.col) })) } });
      case 'stop': return say(n, { say: 'done' });
      default: throw new No('unknown', `The pretend core can't ${q.ask}.`);
    }
  }
  return {
    ask(bytes) {
      const m = JSON.parse(new TextDecoder().decode(bytes)) as Message;
      try { answer(m); } catch (e) { if (!(e instanceof No)) throw e; say(m.n, { say: 'refused', why: e.why, message: e.message }); }
    },
  };
}

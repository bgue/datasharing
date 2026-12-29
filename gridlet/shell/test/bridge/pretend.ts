// A pretend core for the bridge's tests: C1 messages as bytes, but only simple sums, and only the operations below.
import type { Answer, Book, Cell, Change, Content, JournalEntry, Message, Op, Refusal, Reply, Run, Sheet, Transaction, Value } from '../../src/c1';
import type { Core, CoreOut } from '../../src/bridge/core';
import { localDays } from '../../src/bridge/values';

const ids = (runs: Run[]) => (at: number) => { for (const r of runs) { if (at < r.count) return r.from + at; at -= r.count; } return -1; };
const at = (runs: Run[], id: number) => { let n = 0; for (const r of runs) { if (id >= r.from && id < r.from + r.count) return n + id - r.from; n += r.count; } return -1; };
class No extends Error { constructor(readonly why: Refusal, m: string) { super(m); } }

export function pretend(out: CoreOut): Core {
  const enc = new TextEncoder();
  let book!: Book, undo: { tx: string; before: string }[] = [], redo: typeof undo = [], win: Extract<Message['request'], { ask: 'window' }> | null = null, made = 0;
  const say = (n: number | null, reply: Reply, view?: Uint8Array) => out.answer(enc.encode(JSON.stringify({ n, reply } satisfies Answer)), view);
  const sheet = (id: string): Sheet => { const s = book.sheets.find(s => s.id === id); if (!s) throw new No('unknown', 'No such sheet.'); return s; };
  const cell = (s: Sheet, r: number, c: number) => { const row = ids(s.rowOrder)(r), col = ids(s.colOrder)(c); return s.cells.find(x => x.row === row && x.col === col); };
  const used = (s: Sheet) => s.cells.reduce((m, c) => Math.max(m, at(s.rowOrder, c.row) + 1), 0);

  function value(s: Sheet, r: number, c: number, deep = 0): Value {
    const x = cell(s, r, c)?.content;
    if (!x) return { t: 'blank' };
    if (x.t !== 'formula') return x;
    if (deep > 20) return { t: 'problem', code: 'loop' };
    let sum = 0;
    for (const part of x.src.text.replace(/^sum\((.*)\)$/i, '$1').split('+')) {
      const m = /^\s*([a-z])(\d+)(?::([a-z])(\d+))?\s*$/i.exec(part);
      if (!m) { sum += +part; continue; }
      const col = (l: string) => l.toLowerCase().charCodeAt(0) - 97;
      for (let i = +m[2]! - 1; i < +(m[4] ?? m[2]!); i++) for (let j = col(m[1]!); j <= col(m[3] ?? m[1]!); j++) { const v = value(s, i, j, deep + 1); if (v.t === 'number') sum += v.v; }
    }
    return Number.isFinite(sum) ? { t: 'number', v: sum } : { t: 'problem', code: 'not_number' };
  }
  const values = () => new Map(book.sheets.flatMap(s => s.cells.map(c => [`${s.id},${c.row},${c.col}`, value(s, at(s.rowOrder, c.row), at(s.colOrder, c.col))] as const)));

  function op(o: Op) {
    if (o.op === 'set' || o.op === 'clear') {
      const s = sheet(o.at.sheet), { row, col, rows, cols } = o.at as { row: number; col: number; rows: number; cols: number };
      if (row + rows > 1048576) throw new No('bad_range', 'Off the sheet.');
      if (o.op === 'set' && (o.cells.length !== rows || o.cells.some(r => r.length !== cols))) throw new No('shape', 'The wrong shape.');
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const R = ids(s.rowOrder)(row + r), C = ids(s.colOrder)(col + c);
        s.cells = s.cells.filter(x => x.row !== R || x.col !== C);
        const content: Content = o.op === 'set' ? o.cells[r]![c]! : { t: 'blank' };
        if (content.t !== 'blank') s.cells.push({ row: R, col: C, content });
      }
    } else if (o.op === 'name' && o.target.target === 'column') {
      const s = sheet(o.target.sheet), id = o.target.column;
      s.columns = [...s.columns.filter(c => c.id !== id), ...(o.to === null ? [] : [{ id, name: o.to }])];
    } else if (o.op === 'sheet' && o.do === 'add') {
      book.sheets.push({ ...structuredClone(book.sheets[0]!), id: o.id, name: o.name!, cells: [], columns: [] });
    } else if (o.op === 'sort') sheet(o.sheet).rowOrder = o.order; // here `order` must cover every row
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
    let end = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const v = value(s, row + r, col + c), t = enc.encode(v.t === 'blank' ? '' : v.t === 'problem' ? 'Can\'t do that.' : String((v as { v: unknown }).v));
      texts.push(t); ends.push(end += t.length); kinds.push(tag[v.t]); flags.push(cell(s, row + r, col + c)?.content?.t === 'formula' ? 4 : 0);
    }
    const styles = enc.encode(JSON.stringify([{}, { bold: true, ink: '#123456' }]));
    const fixed = 8 * R + 8 * n, pad = (4 - fixed % 4) % 4, b = new Uint8Array(fixed + pad + 4 + styles.length + end), d = new DataView(b.buffer);
    for (let r = 0; r < R; r++) { d.setUint32(4 * r, row + r, true); d.setUint32(4 * (R + r), ids(s.rowOrder)(row + r), true); }
    ends.forEach((e, i) => d.setUint32(8 * R + 4 * i, e, true));
    kinds.forEach((k, i) => { d.setUint16(8 * R + 4 * n + 2 * i, k === 4 ? 1 : 0, true); b[8 * R + 6 * n + i] = k; b[8 * R + 7 * n + i] = flags[i]!; });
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
      case 'type': return change(n, () => {
        const text = q.text, content: Content = /^=./.test(text) ? { t: 'formula', src: { text: text.slice(1), dialect: 'patter' } } : text.trim() === '' ? { t: 'blank' } : Number.isFinite(+text) ? { t: 'number', v: +text } : { t: 'text', v: text };
        const tx: Transaction = { id: `c${Date.now()}-${++made}-${Math.random()}`, by: 'user', label: `Typed ${text}`, ops: [{ op: 'set', at: { ...q.at, rows: 1, cols: 1 }, cells: [[content]] }], now: localDays(new Date()), seed: 1 };
        apply(tx); return { j: 'do', tx };
      });
      case 'undo': case 'redo': return change(n, () => step(q.ask as 'undo' | 'redo'));
      case 'window': win = q; sheet(q.sheet); say(n, { say: 'done' }); return view();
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

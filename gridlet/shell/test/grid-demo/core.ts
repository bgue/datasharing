// A pretend core for the grid's tests and demo page. It holds formulas as text and works them out when looked at,
// which is fine for a screenful of cells and nothing else. Not the start of the product.
import type { CellRef, Range, Request, Style } from '../../src/c1';
import { letters } from '../../src/grid/address';
import { type ColumnInfo, COLS, FLAG, KIND, type Layout, type News, type Port, type Result, ROWS, type View } from '../../src/grid/port';

type V = { k: number; v: string | number };
const BLANK: V = { k: KIND.blank, v: '' };
const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export interface Setup {
  rows?: number; delay?: number;
  /** What an untouched cell holds, as typed text. */
  given?: (row: number, col: number) => string;
  columns?: ColumnInfo[]; rules?: Record<number, string>; hidden?: { from: number; count: number }[]; styles?: Record<number, Style>; marks?: Record<string, number>;
}

export function pretendCore(o: Setup) {
  const N = o.rows ?? 1e6, given = o.given ?? ((r: number, c: number) => ['Item ' + (r + 1), ((r * 7919) % 2000 / 100).toFixed(2), String(r % 40 + 1), '', `${2020 + r % 7}-0${r % 9 + 1}-1${r % 10}`][c] ?? '');
  const rules = o.rules ?? { 3: '=B{r}*C{r}' };
  let typed = new Map<number, string>(), styles = new Map<number, Style>();
  let columns = o.columns ?? [{ col: 0, name: 'item', px: 170 }, { col: 1, name: 'price' }, { col: 2, name: 'quantity' }, { col: 3, name: 'total' }, { col: 4, name: 'date', px: 130 }];
  let window: Extract<Request, { ask: 'window' }> | null = null;
  const undo: [Map<number, string>, Map<number, Style>, ColumnInfo[]][] = [], redo: typeof undo = [], hear = new Set<(n: News) => void>();
  const log: Request[] = [];
  const hidden = o.hidden ?? [], key = (r: number, c: number) => r * COLS + c;
  const rowAt = (place: number) => { let r = place; for (const h of hidden) if (h.from <= r) r += h.count; return r; };
  const later = <T>(f: () => T): Promise<T> => new Promise(done => {
    const go = () => done(f());
    if (port.delay) setTimeout(go, port.delay); else { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); go(); }; c.port2.postMessage(0); }
  });

  const text = (r: number, c: number): string => typed.get(key(r, c)) ?? (r < N ? rules[c]?.replaceAll('{r}', String(r + 1)) ?? given(r, c) : '');
  const read = (s: string): V => {
    if (!s.trim()) return BLANK;
    if (s[0] === "'") return { k: KIND.text, v: s.slice(1) };
    if (/^-?[$€£]?(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?%?$/.test(s) && /\d/.test(s)) return { k: KIND.number, v: Number(s.replace(/[$€£,%]/g, '')) / (s.endsWith('%') ? 100 : 1) };
    const d = /^(\d{4})-(\d\d?)-(\d\d?)$/.exec(s); if (d) return { k: KIND.date, v: (Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!) - EPOCH) / DAY };
    return { k: KIND.text, v: s };
  };
  const place = (a: string): [number, number] => { const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(a)!; let c = 0; for (const x of m[1]!.toUpperCase()) c = c * 26 + x.charCodeAt(0) - 64; return [+m[2]! - 1, c - 1]; };
  const value = (r: number, c: number, deep = 0): V => {
    const s = text(r, c);
    if (s[0] !== '=' || s.length < 2) return read(s);
    if (deep > 20) return { k: KIND.problem, v: 'This goes round in a circle. Take out one of the cells it needs.' };
    const bad = (v: string): V => ({ k: KIND.problem, v });
    let wrong: V | null = null;
    const get = (a: string) => { const v = value(...place(a), deep + 1); if (v.k === KIND.problem) wrong ??= v; else if (v.k === KIND.text) wrong ??= bad(`Can't use "${v.v}" here, because it isn't a number. Try a number.`); return +v.v || 0; };
    let e = s.slice(1).replace(/sum\((\$?[a-z]+\$?\d+):(\$?[a-z]+\$?\d+)\)/gi, (_, a, b) => { const [r1, c1] = place(a), [r2, c2] = place(b); let t = 0; for (let i = r1; i <= Math.min(r2, r1 + 5000); i++) for (let j = c1; j <= c2; j++) { const v = value(i, j, deep + 1); if (v.k === KIND.number) t += +v.v; } return String(t); });
    e = e.replace(/\$?[a-z]{1,3}\$?\d+/gi, a => `(${get(a)})`);
    if (wrong) return wrong;
    if (!/^[\d.+\-*/() ]+$/.test(e)) return bad("I don't understand this formula. Check the spelling.");
    try { const v = Function(`return ${e}`)(); return Number.isFinite(v) ? { k: KIND.number, v } : bad("Can't divide by zero or by a blank cell. Check the cell after the /."); } catch { return bad('Something is missing in this formula. Check the end.'); }
  };
  const show = (v: V, c: number): string => {
    if (v.k === KIND.number) return (o.styles?.[c]?.format ?? (c === 1 || c === 3 ? '0.00' : '')) ? (+v.v).toFixed(2) : String(+(+v.v).toPrecision(12));
    if (v.k === KIND.date) return new Date(EPOCH + +v.v * DAY).toISOString().replace(/^(\d+)-(\d+)-(\d+).*/, '$3/$2/$1');
    return String(v.v);
  };

  const used = () => { let rows = N, cols = 5; for (const k of typed.keys()) if (typed.get(k)) { rows = Math.max(rows, Math.floor(k / COLS) + 1); cols = Math.max(cols, k % COLS + 1); } return { rows, cols }; };
  let layout: Layout;
  const relayout = () => { layout = { sheet: 's1', name: 'Stall', columns, rows: [], hidden, used: used() }; };
  relayout();
  const tell = (n: News) => { for (const f of hear) f(n); };
  const view = () => {
    if (!window) return;
    const { row, col, rows, cols } = window, n = rows * cols, vals: V[] = [], list: Style[] = [{}], at = new Map<Style, number>();
    const v: View = { sheet: 's1', row, col, rows, cols, positions: new Uint32Array(rows), style: new Uint16Array(n), kind: new Uint8Array(n), flags: new Uint8Array(n), styles: list, text: i => show(vals[i]!, col + i % cols) };
    for (let r = 0, i = 0; r < rows; r++) {
      const pos = v.positions[r] = rowAt(row + r);
      for (let c = 0; c < cols; c++, i++) {
        const val = vals[i] = value(pos, col + c), st = styles.get(key(pos, col + c)) ?? o.styles?.[col + c];
        v.kind[i] = val.k;
        v.flags[i] = (text(pos, col + c)[0] === '=' ? FLAG.formula : 0) | (rules[col + c] && typed.has(key(pos, col + c)) ? FLAG.exception : 0) | (o.marks?.[`${pos},${col + c}`] ?? 0);
        if (st) { let k = at.get(st); if (k === undefined) { at.set(st, k = list.length); list.push(st); } v.style[i] = k; }
      }
    }
    tell({ news: 'view', view: v });
  };

  const cells = function* (at: Range) { for (let r = at.row; r < Math.min(at.row + (at.rows ?? ROWS), used().rows + (at.rows ?? 0)); r++) for (let c = at.col; c < at.col + (at.cols ?? used().cols); c++) yield [r, c] as const; };
  const shift = (s: string, dr: number, dc: number) => s[0] !== '=' ? s : s.replace(/(\$?)([a-z]{1,3})(\$?)(\d+)(?![\w(])/gi, (_, a, b, c, d) => { const [r0, c0] = place(b + d), r = c ? r0 : r0 + dr, k = a ? c0 : c0 + dc; return r < 0 || k < 0 ? '#REF!' : a + letters(k) + c + (r + 1); });
  const step = () => { undo.push([new Map(typed), new Map(styles), columns]); redo.length = 0; };
  const swap = (a: typeof undo, b: typeof undo) => { const p = a.pop(); if (!p) return; b.push([typed, styles, columns]); [typed, styles, columns] = p; };
  const no = (message: string): Result => ({ say: 'refused', why: 'read_only', message });

  const act = (q: Request): Result => {
    if (q.ask === 'window') { window = q; view(); return { say: 'done' }; }
    if (port.locked) return no('Nothing in this book may change now.');
    if (q.ask === 'undo') swap(undo, redo); else if (q.ask === 'redo') swap(redo, undo); else step();
    if (q.ask === 'type') typed.set(key(q.at.row, q.at.col), q.text);
    if (q.ask === 'type_all') for (const at of q.at) for (const [r, c] of cells(at)) if (!hidden.some(h => r >= h.from && r < h.from + h.count)) typed.set(key(r, c), shift(q.text, r - q.from.row, c - q.from.col));
    if (q.ask === 'copy') { const got = [...cells(q.from)].map(([r, c]) => [r, c, text(r, c)] as const); for (const [r, c, s] of got) { const r2 = q.to.row + r - q.from.row, c2 = q.to.col + c - q.from.col; typed.set(key(r2, c2), shift(s, r2 - r, c2 - c)); } }
    if (q.ask === 'fill') {
      const f = q.from, down = (q.to.rows ?? 0) !== (f.rows ?? 0), lines = down ? f.cols! : f.rows!, n = down ? f.rows! : f.cols!, all = down ? q.to.rows! : q.to.cols!, from = down ? q.to.row - f.row : q.to.col - f.col;
      for (let l = 0; l < lines; l++) {
        const at = (i: number) => down ? [f.row + i, f.col + l] as const : [f.row + l, f.col + i] as const, src = Array.from({ length: n }, (_, i) => text(...at(i))), nums = src.map(read), by = n > 1 && nums.every(v => v.k === KIND.number) ? +nums[1]!.v - +nums[0]!.v : null;
        for (let i = from; i < from + all; i++) {
          if (i >= 0 && i < n) continue;
          const j = ((i % n) + n) % n, s = src[j]!, count = /^(.*\D)(\d+)$/.exec(s), day = DAYS.indexOf(s), [r, c] = at(i), [r0, c0] = at(j);
          typed.set(key(r, c), by !== null ? String(+(+nums[0]!.v + by * i).toPrecision(12)) : day >= 0 && n === 1 ? DAYS[(((day + i) % 7) + 7) % 7]! : count && n === 1 && s[0] !== '=' ? count[1]! + (+count[2]! + i) : shift(s, r - r0, c - c0));
        }
      }
    }
    if (q.ask === 'apply') for (const op of q.tx.ops) {
      if (op.op === 'clear') for (const [r, c] of cells(op.at)) rules[c] ? typed.delete(key(r, c)) : typed.set(key(r, c), '');
      if (op.op === 'style') for (const [r, c] of cells(op.at)) styles.set(key(r, c), { ...styles.get(key(r, c)), ...op.style });
      if (op.op === 'size') columns = [...columns.filter(c => c.col !== op.at), { ...columns.find(c => c.col === op.at), col: op.at, px: op.px ?? undefined }].sort((a, b) => a.col - b.col);
      if (op.op === 'move') { const got = [...cells(op.from)].map(([r, c]) => [r, c, text(r, c)] as const); for (const [r, c] of got) typed.set(key(r, c), ''); for (const [r, c, s] of got) typed.set(key(op.to.row + r - op.from.row, op.to.col + c - op.from.col), s); }
    }
    relayout(); tell({ news: 'layout', layout }); view();
    return { say: 'done' };
  };

  const port: Port & { delay: number; locked: boolean; log: Request[]; text: typeof text } = {
    delay: o.delay ?? 0, locked: false, log, text,
    layout: () => layout,
    ask: q => { log.push(q); return later(() => act(q)); },
    listen: f => { hear.add(f); return () => hear.delete(f); },
    source: at => later(() => text(at.row, at.col)),
    summary: areas => later(() => {
      const seen = new Set<number>(); let sum = 0, n = 0, count = 0;
      for (const a of areas) for (const [r, c] of cells({ ...a, rows: Math.min(a.rows ?? 2000, 2000) })) { if (seen.has(key(r, c))) continue; seen.add(key(r, c)); const v = value(r, c); if (v.k && v.k !== KIND.problem) count++; if (v.k === KIND.number) { n++; sum += +v.v; } }
      const nice = (x: number) => (+x.toFixed(2)).toLocaleString('en-GB');
      return n ? { sum: nice(sum), average: nice(sum / n), count: String(count) } : null;
    }),
    edge: (from: CellRef, dr, dc) => later(() => {
      const full = (r: number, c: number) => value(r, c).k !== KIND.blank, inside = (r: number, c: number) => r >= 0 && c >= 0 && r < ROWS && c < COLS;
      let r = from.row, c = from.col; if (!inside(r + dr, c + dc)) return from;
      const run = full(r, c) && full(r + dr, c + dc);
      if (run && dr > 0 && ![...typed.keys()].some(k => k % COLS === c && !typed.get(k))) return { ...from, row: Math.max(r, N - 1) };
      do { r += dr; c += dc; } while (inside(r + dr, c + dc) && (run ? full(r + dr, c + dc) : !full(r, c)));
      return { ...from, row: r, col: c };
    }),
    textOf: at => later(() => { const rows: string[] = []; for (let r = at.row; r < Math.min(at.row + (at.rows ?? N), used().rows); r++) rows.push(Array.from({ length: at.cols ?? used().cols }, (_, i) => show(value(r, at.col + i), at.col + i)).join('\t')); return rows.join('\n'); }),
    paste: (at, rows) => later(() => { if (port.locked) return no('Nothing in this book may change now.'); step(); rows.forEach((x, i) => x.forEach((s, j) => typed.set(key(at.row + i, at.col + j), s))); relayout(); tell({ news: 'layout', layout }); view(); return { say: 'done' }; }),
  };
  return port;
}

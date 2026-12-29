import type { Book, Range, Run, Sheet } from '../c1';
import { GridletError } from './errors';
import { words } from './words';

/** Turns what a host writes, such as `b2`, `Orders!b2:c9` or `Orders.price`, into places. Without a sheet it means the first. */
export type Place =
  /** `row` is 0 when `rows` is null, and the same for columns. */
  | { is: 'cells'; at: Range; one: boolean }
  /** A named column: its data rows, from the first row under the headings. */
  | { is: 'column'; sheet: Sheet; col: number };

const ROWS = 1048576, COLS = 16384;

export function letters(col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
const column = (s: string) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** The position of an id in an order given as runs, or -1. */
export function positionOf(order: readonly Run[], id: number): number {
  let at = 0;
  for (const r of order) { if (id >= r.from && id < r.from + r.count) return at + id - r.from; at += r.count; }
  return -1;
}

type Shape = Omit<Range, 'sheet'> & { one: boolean };
/** An address without a sheet, or null if it would be a name. */
function address(text: string): Shape | null {
  const cells = /^\$?([a-z]{1,3})\$?([1-9]\d{0,6})(?::\$?([a-z]{1,3})\$?([1-9]\d{0,6}))?$/i.exec(text);
  const span = (a: number, b: number, limit: number) => a < limit && b < limit ? { from: Math.min(a, b), count: Math.abs(a - b) + 1 } : null;
  if (cells) {
    const c = span(column(cells[1]!), column(cells[3] ?? cells[1]!), COLS), r = span(+cells[2]! - 1, +(cells[4] ?? cells[2]!) - 1, ROWS);
    return c && r && { row: r.from, col: c.from, rows: r.count, cols: c.count, one: !cells[3] };
  }
  const cols = /^\$?([a-z]{1,3}):\$?([a-z]{1,3})$/i.exec(text);
  if (cols) { const c = span(column(cols[1]!), column(cols[2]!), COLS); return c && { row: 0, col: c.from, rows: null, cols: c.count, one: false }; }
  const rows = /^\$?([1-9]\d{0,6}):\$?([1-9]\d{0,6})$/.exec(text);
  if (rows) { const r = span(+rows[1]! - 1, +rows[2]! - 1, ROWS); return r && { row: r.from, col: 0, rows: r.count, cols: null, one: false }; }
  return null;
}

const same = (a: string | undefined, b: string) => a !== undefined && a.toLowerCase() === b.toLowerCase();
export const findSheet = (book: Book, name: string): Sheet => {
  const s = book.sheets.find(s => same(s.name, name));
  if (!s) throw new GridletError('unknown', words.noSheet(name));
  return s;
};
/** The position of a named column, or -1. */
export function findColumn(sheet: Sheet, name: string): number {
  const c = sheet.columns.find(c => same(c.name, name));
  return c ? positionOf(sheet.colOrder, c.id) : -1;
}

/** One or two parts, joined by `.` or `!`. `[ ]` or `' '` around a part means that it is a name. */
const PART = String.raw`\[([^\]]+)\]|'([^']+)'|([^.!\[\]']+)`;
const WHOLE = new RegExp(`^(?:${PART})(?:[.!](?:${PART}))?$`);

export function findPlace(book: Book, text: string): Place {
  const m = WHOLE.exec(text.trim());
  if (!m) throw new GridletError('bad_place', words.badPlace(text));
  const first = m[1] ?? m[2] ?? m[3]!, second = m[4] ?? m[5] ?? m[6];
  const sheet = second === undefined ? book.sheets[0]! : findSheet(book, first);
  const name = second ?? first, bare = second === undefined ? m[3] : m[6];
  const a = bare === undefined ? null : address(bare);
  if (a) { const { one, ...at } = a; return { is: 'cells', at: { sheet: sheet.id, ...at }, one }; }
  const col = findColumn(sheet, name);
  if (col >= 0) return { is: 'column', sheet, col };
  const range = second === undefined ? book.names.find(n => same(n.name, name)) : undefined;
  if (range) return { is: 'cells', at: range.at, one: range.at.rows === 1 && range.at.cols === 1 };
  throw new GridletError('unknown', words.noColumn(name));
}

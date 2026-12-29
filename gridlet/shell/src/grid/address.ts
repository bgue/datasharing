import type { CellRef, Id, Range, Run } from '../c1';
import { COLS, ROWS } from './port';

export interface Pos { row: number; col: number }
/** Both corners included. A whole column runs from row 0 to the last one. */
export interface Rect { top: number; left: number; bottom: number; right: number }

export function letters(col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
export const cellName = (p: Pos) => letters(p.col) + (p.row + 1);
export const rectOf = (a: Pos, b: Pos): Rect => ({
  top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col),
});
export const wholeCols = (r: Rect) => r.top === 0 && r.bottom === ROWS - 1;
export const wholeRows = (r: Rect) => r.left === 0 && r.right === COLS - 1;
export function rectName(r: Rect): string {
  if (wholeCols(r)) return `${letters(r.left)}:${letters(r.right)}`;
  if (wholeRows(r)) return `${r.top + 1}:${r.bottom + 1}`;
  const a = cellName({ row: r.top, col: r.left }), b = cellName({ row: r.bottom, col: r.right });
  return a === b ? a : `${a}:${b}`;
}
export function toRange(sheet: Id, r: Rect): Range {
  const allRows = wholeCols(r), allCols = wholeRows(r);
  return { sheet, row: r.top, col: r.left, rows: allRows ? null : r.bottom - r.top + 1, cols: allCols ? null : r.right - r.left + 1 };
}
export const toRef = (sheet: Id, p: Pos): CellRef => ({ sheet, row: p.row, col: p.col });

/** Turns positions on the sheet into places among the rows you can see, and back. */
export class Shown {
  readonly count: number;
  constructor(readonly hidden: Run[]) { this.count = ROWS - hidden.reduce((n, h) => n + h.count, 0); }
  /** The place of a row; for a hidden one, the place of the next row you can see. */
  place(row: number): number {
    let before = 0;
    for (const h of this.hidden) { if (h.from >= row) break; before += Math.min(h.count, row - h.from); }
    return row - before;
  }
  row(place: number): number {
    let row = place;
    for (const h of this.hidden) { if (h.from > row) break; row += h.count; }
    return row;
  }
  isHidden(row: number) { return this.hidden.some(h => row >= h.from && row < h.from + h.count); }
  /** The parts of a rectangle you can see. Whole columns stay whole when nothing is hidden. */
  blocks(r: Rect): Rect[] {
    const out: Rect[] = [];
    let top = r.top;
    for (const h of this.hidden) {
      if (h.from + h.count <= top) continue;
      if (h.from > r.bottom) break;
      if (h.from > top) out.push({ ...r, top, bottom: h.from - 1 });
      top = h.from + h.count;
    }
    if (top <= r.bottom) out.push({ ...r, top });
    return out;
  }
}

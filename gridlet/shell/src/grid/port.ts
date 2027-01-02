// The one door between the screen and everything behind it. The bridge implements `Port`; tests use a pretend core.
// The screen never works out a value: whatever it can't read from the view in hand, it asks for here.
import type { CellRef, Id, Range, Reply, Request, Run, Style } from '../c1';

export const ROWS = 1048576;
export const COLS = 16384;

/** C3 tag numbers, as sent in a view's `kind`. */
export const KIND = { blank: 0, number: 1, bool: 2, date: 3, text: 4, loose: 5, problem: 6, waiting: 7, list: 8 } as const;
/** C1 section 10, a view's `flags`. */
export const FLAG = { exception: 1, stale: 2, formula: 4, spilled: 8, failed: 16 } as const;

/**
 * A decoded view (C1 section 10): the buffer's own arrays, so that nothing is copied per cell.
 * `row` counts without hidden rows, as in the `window` request; `positions` are places on the sheet.
 * Cell (r, c) of the window is at index `r * cols + c`, after the rows `above` and the columns `before`.
 */
export interface View {
  sheet: Id; row: number; col: number; rows: number; cols: number;
  /** How many of the first rows and columns come before those at `row` and `col`, counted in `rows` and `cols`. */
  above?: number; before?: number;
  positions: Uint32Array;
  style: Uint16Array;
  kind: Uint8Array;
  flags: Uint8Array;
  styles: Style[];
  /** What cell `i` displays. Called at most once per cell drawn, so it may decode on demand. */
  text(i: number): string;
}

export interface ColumnInfo { col: number; name?: string; px?: number; total?: { text: string; kind: number }; /** It has a condition that hides rows. */ filtered?: boolean; /** Shown as text beside the sheet, and `folded` if it is left out of the grid. */ beside?: 'folded' | 'open' }

/** What the screen must know about the sheet that isn't in a view. All rows and columns are positions. */
export interface Layout {
  sheet: Id;
  name: string;
  /** Only scripts and the host change it. */
  locked?: boolean;
  /** It is locked, but some of its cells may be filled in. */
  open?: boolean;
  /** Only columns that have something to say, in order of position. */
  columns: ColumnInfo[];
  /** Rows with a height of their own, in order of position. */
  rows: { row: number; px: number }[];
  /** How many of the first rows and columns stay in view. */
  pins?: { rows: number; cols: number };
  /** How many of the first rows are titles. */
  headings?: number;
  /** Hidden rows as runs of positions, in order. */
  hidden: Run[];
  /** One past the last row and column that hold anything. With `more`, columns further right may too: nobody has looked. */
  used: { rows: number; cols: number; more?: boolean };
  /** Only this part is shown, both corners included. */
  part?: { top: number; left: number; bottom: number; right: number };
}

export type Result = Extract<Reply, { say: 'done' }> | { say: 'refused'; why: string; message: string };
export type News =
  | { news: 'view'; view: View }
  | { news: 'layout'; layout: Layout }
  /** Something to tell the person, for example that a worker had to be restarted. */
  | { news: 'note'; message: string; /** Until the person closes it. */ stays?: boolean }
  /** Whether anything may be typed, and what to show above the cells for as long as it is so. */
  | { news: 'state'; editable: boolean; banner: { message: string; action?: { label: string; run: () => void } } | null };

export interface Port {
  layout(): Layout;
  /** Sends one request. Settles when the core has answered it. Never rejects. */
  ask(request: Request): Promise<Result>;
  /** Views, layout changes and notes, until the returned function is called. */
  listen(hear: (news: News) => void): () => void;

  /** The text to edit: a formula with its `=`, or the value, in the book's region. */
  source(at: CellRef): Promise<string>;
  /** Sum, average and count of what is selected, ready to show; `null` when it holds no numbers. Overlaps count once. */
  summary(areas: Range[]): Promise<{ sum: string; average: string; count: string } | null>;
  /** Where Ctrl+arrow lands: the edge of the filled block, or the next filled cell, or the edge of the sheet. */
  edge(from: CellRef, down: -1 | 0 | 1, right: -1 | 0 | 1): Promise<CellRef>;
  /** What a range displays, as lines of tab-separated text, for the clipboard. Hidden rows are left out. */
  textOf(range: Range): Promise<string>;
  /** Reads a block of typed text from elsewhere into cells, as one undo step. */
  paste(at: CellRef, cells: string[][]): Promise<Result>;
}

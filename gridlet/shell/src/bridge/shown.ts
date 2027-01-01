import type { Reply, Style } from '../c1';

/** Bits of `flags`. */
export const Flag = { exception: 1, stale: 2, formula: 4, spilled: 8, failed: 16 } as const;

/**
 * A view, read straight from its buffer (C1 section 10). Without `above` and `before`, a cell is at `(row - this.row) * cols + (col - this.col)` in
 * `style`, `kind` and `flags`. **Only good until the next `show` returns**: then the buffer goes back to the worker.
 */
export class Shown {
  readonly sheet: string;
  /** First row, counted without hidden rows, and first column. */
  readonly row: number; readonly col: number;
  readonly rows: number; readonly cols: number;
  /** How many of the sheet's first rows and columns come before the one at `row` and `col`. `rows` and `cols` count them too. */
  readonly above: number; readonly before: number;
  /** For each row shown: its position on the sheet, and its id. */
  readonly rowAt: Uint32Array; readonly rowId: Uint32Array;
  get positions() { return this.rowAt; }
  /** For each cell: an index into `styles`, a C3 tag, and `Flag` bits. */
  readonly style: Uint16Array; readonly kind: Uint8Array; readonly flags: Uint8Array;
  readonly styles: Style[];
  #ends: Uint32Array; #text: Uint8Array;

  constructor(say: Extract<Reply, { say: 'view' }>, readonly buffer: ArrayBuffer) {
    const { rows: R, cols: C } = say, n = R * C;
    this.sheet = say.sheet; this.row = say.row; this.col = say.col; this.rows = R; this.cols = C; this.above = say.above ?? 0; this.before = say.before ?? 0;
    // Typed arrays use the machine's byte order; every machine that runs a browser today is little-endian.
    this.rowAt = new Uint32Array(buffer, 0, R);
    this.rowId = new Uint32Array(buffer, 4 * R, R);
    this.#ends = new Uint32Array(buffer, 8 * R, n);
    let at = 8 * R + 4 * n;
    this.style = new Uint16Array(buffer, at, n); at += 2 * n;
    this.kind = new Uint8Array(buffer, at, n); at += n;
    this.flags = new Uint8Array(buffer, at, n); at += n;
    at = (at + 3) & ~3;
    const length = new Uint32Array(buffer, at, 1)[0]!; at += 4;
    this.styles = JSON.parse(decoder.decode(new Uint8Array(buffer, at, length))) as Style[]; at += length;
    this.#text = new Uint8Array(buffer, at, n ? this.#ends[n - 1]! : 0);
  }
  /** What cell `i` displays. Decoded when asked for, so ask only for cells on screen. */
  text(i: number): string {
    const from = i ? this.#ends[i - 1]! : 0, to = this.#ends[i]!;
    return from === to ? '' : decoder.decode(this.#text.subarray(from, to));
  }
}
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

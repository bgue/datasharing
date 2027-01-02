/** Where rows or columns start, in pixels, when nearly all have the same size. Work grows only with the exceptions. */
export class Axis {
  private at: number[] = [];
  private end: number[] = []; // pixels added or taken by exceptions up to and including at[i]
  private px: number[] = [];
  /** Only those from `first` to `last` take any room. */
  constructor(count: number, readonly normal: number, sizes: { at: number; px: number }[], readonly first = 0, readonly last = count - 1) {
    let extra = 0;
    for (const s of sizes) { this.at.push(s.at); this.px.push(s.px); this.end.push(extra += s.px - normal); }
  }
  /** How many exceptions come before `i`. */
  private before(i: number): number {
    let lo = 0, hi = this.at.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.at[m]! < i) lo = m + 1; else hi = m; }
    return lo;
  }
  start(i: number): number { return this.from(Math.max(this.first, Math.min(this.last + 1, i))) - this.from(this.first); }
  private from(i: number): number { const k = this.before(i); return i * this.normal + (k ? this.end[k - 1]! : 0); }
  size(i: number): number { const k = this.before(i); return this.at[k] === i ? this.px[k]! : this.normal; }
  get total() { return this.start(this.last + 1); }
  /** The last one that starts at or before `y`. */
  find(y: number): number {
    let lo = this.first, hi = this.last;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.start(m) <= y) lo = m; else hi = m - 1; }
    return lo;
  }
}

/**
 * A sheet of a million rows is taller than browsers allow an element to be, and far from the top graphics hardware
 * loses pixels. So the scrolled box is at most `LIMIT` tall. Near both ends a pixel of scrollbar is a pixel of sheet;
 * between them it stands for many. That only matters for jumps: small scrolls always move the sheet by as much as the box.
 */
const LIMIT = 4_000_000, EXACT = 1_000_000;
export class Scroll {
  readonly height: number;
  private readonly far: number;    // furthest the box can scroll
  private readonly farTrue: number; // furthest the sheet can
  constructor(readonly sheet: number, readonly page: number) {
    this.height = Math.min(sheet, LIMIT);
    this.far = Math.max(0, this.height - page);
    this.farTrue = Math.max(0, sheet - page);
  }
  get scaled() { return this.sheet > LIMIT; }
  private get rate() { return (this.farTrue - 2 * EXACT) / (this.far - 2 * EXACT); }
  toSheet(top: number): number {
    if (!this.scaled || top <= EXACT) return top;
    if (top >= this.far - EXACT) return this.farTrue - (this.far - top);
    return EXACT + (top - EXACT) * this.rate;
  }
  toBox(y: number): number {
    if (!this.scaled || y <= EXACT) return y;
    if (y >= this.farTrue - EXACT) return this.far - (this.farTrue - y);
    return EXACT + (y - EXACT) / this.rate;
  }
  clamp(y: number) { return Math.max(0, Math.min(this.farTrue, y)); }
  /** Whether the box has run into an end before the sheet has. */
  stuck(top: number, y: number) { return this.scaled && ((top <= 0 && y > 1) || (top >= this.far - 1 && y < this.farTrue - 1)); }
}

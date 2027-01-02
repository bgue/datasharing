import { type Pos, type Rect, rectOf, type Shown } from './address';
import { COLS, ROWS } from './port';

/** One stretch of selected cells. `from` stays put while `to` is dragged; `whole` makes it run across the sheet. */
interface Area { from: Pos; to: Pos; whole: 'rows' | 'columns' | null }
/** All there is to select. */
export const ALL: Rect = { top: 0, left: 0, bottom: ROWS - 1, right: COLS - 1 };

/** What is selected. Knows nothing of the screen. */
export class Selection {
  /** Nothing outside of this is ever selected. */
  private bounds = ALL;
  private kept: Area[] = [];
  private now: Area = { from: { row: 0, col: 0 }, to: { row: 0, col: 0 }, whole: null };
  /** After Shift+F8, or "Select several cells" on touch: moving starts another area instead of a new selection. */
  adding = false;
  private fresh = false; // adding, but not moved yet
  active: Pos = { row: 0, col: 0 };

  /** The end being moved by Shift+arrows. */
  get end(): Pos { return this.now.to; }
  get whole() { return this.now.whole; }
  get last(): Rect { return this.rect(this.now); }
  get rects(): Rect[] { return [...this.kept, this.now].map(a => this.rect(a)); }
  private rect(a: Area): Rect {
    const { top, left, bottom, right } = this.bounds, r = rectOf(a.from, a.to);
    return a.whole === 'columns' ? { ...r, top, bottom } : a.whole === 'rows' ? { ...r, left, right } : r;
  }
  inside(p: Pos) { const q = this.near(p); return q.row === p.row && q.col === p.col; }
  /** The nearest cell that can be selected. */
  private near({ row, col }: Pos): Pos { const b = this.bounds; return { row: Math.max(b.top, Math.min(b.bottom, row)), col: Math.max(b.left, Math.min(b.right, col)) }; }
  bound(r: Rect) { this.bounds = r; for (const a of [...this.kept, this.now]) { a.from = this.near(a.from); a.to = this.near(a.to); } this.active = this.near(this.active); }
  get single() { return !this.kept.length; }
  get many() { const r = this.last; return !!this.kept.length || r.top !== r.bottom || r.left !== r.right; }

  to(p: Pos, whole: Area['whole'] = null) {
    p = this.near(p);
    if (!this.adding) this.kept = [];
    else if (this.fresh) { this.kept.push(this.now); this.fresh = false; }
    this.now = { from: p, to: p, whole };
    this.active = p;
  }
  /** Ctrl+click: another area beside those there are. */
  add(p: Pos, whole: Area['whole'] = null) { p = this.near(p); this.kept.push(this.now); this.now = { from: p, to: p, whole }; this.active = p; }
  extend(p: Pos, whole: Area['whole'] = this.now.whole) { this.now = { from: this.active, to: this.near(p), whole }; }
  set(r: Rect, active: Pos = { row: r.top, col: r.left }) {
    this.kept = []; this.active = this.near(active);
    this.now = { from: this.near({ row: r.top, col: r.left }), to: this.near({ row: r.bottom, col: r.right }), whole: r.top === 0 && r.bottom === ROWS - 1 ? 'columns' : r.left === 0 && r.right === COLS - 1 ? 'rows' : null };
  }
  startAdding() { if (this.adding && this.fresh) return; this.adding = this.fresh = true; }
  stopAdding() { this.adding = this.fresh = false; }
  collapse() { this.to(this.active); }

  has(row: number, col: number) { return this.rects.some(r => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right); }

  /** Selected cells you can see, each counted once. */
  count(shown: Shown): number {
    const rs = this.rects.map(r => ({ top: shown.place(r.top), bottom: shown.place(r.bottom + 1) - 1, left: r.left, right: r.right }));
    const cuts = [...new Set(rs.flatMap(r => [r.left, r.right + 1]))].sort((a, b) => a - b);
    let n = 0;
    for (let i = 0; i + 1 < cuts.length; i++) {
      const spans = rs.filter(r => r.left <= cuts[i]! && r.right >= cuts[i]!).sort((a, b) => a.top - b.top);
      let tall = 0, below = 0;
      for (const s of spans) { const top = Math.max(s.top, below); if (s.bottom >= top) { tall += s.bottom - top + 1; below = s.bottom + 1; } }
      n += tall * (cuts[i + 1]! - cuts[i]!);
    }
    return n;
  }
}

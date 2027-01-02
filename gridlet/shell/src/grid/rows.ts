import type { Style } from '../c1';
import { letters, type Pos, type Rect, type Shown } from './address';
import type { Axis } from './axis';
import { cssOf, partOf } from './look';
import { COLS, type ColumnInfo, FLAG, KIND, type Layout, type View } from './port';
import type { Selection } from './select';
import { words } from './words';

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k in attrs) e.setAttribute(k, attrs[k]!);
  e.append(...kids);
  return e;
}

/** What is on the page now is remembered here, because reading it back from the page is slow. */
interface Cell { el: HTMLElement; row: number; col: number; text: string; cls: string; mark: '' | ' in' | ' on'; css: string; part: string; label: string; bad: boolean }
interface Row { el: HTMLElement; pinned: boolean; num: HTMLElement; cells: Cell[]; row: number; place: number; top: number; height: number; in: boolean }
interface Heading { el: HTMLElement; text: string; cls: string; css: string; selected: boolean }

export interface Scene {
  layout: Layout; shown: Shown; rows: Axis; cols: Axis; sel: Selection; view: View | null;
  /** Typed text shown until the core answers, by `row,col`, with what was there before. */
  echoes: Map<string, { text: string; before: string; of: object }>;
  /** Added to a row's place on the sheet to get its place in the scrolled box. */
  shift: number; head: number; foot: number; side: number; locked: boolean;
  /** How many of the first rows and columns stay in view, how much room they take, and how far the box has gone to the right. */
  pins: { rows: number; cols: number; h: number; w: number; left: number };
  titles: boolean; addresses: boolean;
}
const PLAIN: Style = {};
const NUMBER = /^\s*[-+]?[$€£¥]?\s?\d[\d.,\u00a0 ]*%?\s*$/;
let ids = 0;

/** The rows and cells on the page. A row's element keeps its row until it leaves the page, and the active row never leaves. */
export class Rows {
  readonly body = make('div', 'body', { role: 'rowgroup' });
  /** The first rows, when they stay in view. */
  readonly pins = make('div', 'pins', { role: 'rowgroup' });
  readonly heads = make('div', 'heads', { role: 'row', 'aria-rowindex': '1' });
  readonly tots = make('div', 'tots', { role: 'row', 'aria-rowindex': '1048578' });
  private corner = make('div', 'number', { role: 'columnheader', 'aria-colindex': '1', part: 'heading' }, make('span', 'sr', {}, words.row));
  private rows = new Map<number, Row>();
  private spare: Row[] = [];
  private headings: Heading[] = [];
  private totals: HTMLElement[] = [];
  private cols: number[] = [];
  private names = new Map<number, ColumnInfo>();
  private numeric = new Set<number>();
  private active: Cell | null = null;
  private side = 40;

  constructor(private s: Scene) { this.heads.append(this.corner); this.tots.append(make('div', 'number', { role: 'rowheader', 'aria-colindex': '1' }, make('span', 'sr', {}, words.total))); this.setSide(s.side); }

  get hasTotals() { return this.s.layout.columns.some(c => c.total); }
  get drawn() { return { rows: this.rows.size, cols: this.cols.length }; }
  column(col: number) { return this.names.get(col); }
  folded(col: number) { return this.names.get(col)?.beside === 'folded'; }
  /** This column, or the next one that isn't folded away. At the edge of the sheet, the next one the other way. */
  unfolded(col: number, by: number, back = false): number {
    let c = col; while (this.folded(c)) c += by;
    const { first, last } = this.s.cols; return c >= first && c <= last ? c : back ? col : this.unfolded(col, -by, true);
  }

  /** Shows these places and columns; both lists are in order. `all` redraws rows that are already there. */
  show(places: number[], cols: number[], all: boolean) {
    const plan = this.cols.length !== cols.length || cols.some((c, i) => c !== this.cols[i]) ? this.plan(cols) : null;
    const s = this.s, want = new Map(places.map(p => [s.shown.row(p), p]));
    for (const [r, row] of this.rows) if (!want.has(r)) { this.rows.delete(r); this.spare.push(row); }
    if (plan) { this.cols = cols; for (const row of this.rows.values()) this.recast(row, plan); this.drawHeadings(); }
    // From the bottom up, putting each new row before the one that follows it. Rows that stay are never moved, because
    // a screen reader would lose its place.
    const rects = s.sel.rects;
    let next: Element | null = null;
    for (const [r, place] of [...want].reverse()) {
      let row = this.rows.get(r), fresh = all || !!plan;
      const pinned = place < s.pins.rows, home = pinned ? this.pins : this.body;
      if (next && next.parentNode !== home) next = null;
      if (!row) { row = this.spare.pop() ?? this.newRow(); this.fit(row); this.rows.set(r, row); home.insertBefore(row.el, next ?? this.end(pinned)); fresh = true; }
      else if (row.el.parentNode !== home) { home.insertBefore(row.el, next ?? this.end(pinned)); row.top = NaN; }
      row.pinned = pinned;
      next = row.el;
      if (row.row !== r || row.place !== place) this.number(row, r, place);
      this.put(row);
      if (fresh) this.draw(row, rects);
    }
    for (const row of this.spare) row.el.remove();
    if (this.spare.length > 60) this.spare.length = 60;
    this.mark();
  }

  /** The frame may be among the first rows, after them. */
  private end(pinned: boolean) { return pinned ? this.pins.querySelector(':scope>:not(.row)') : null; }
  private newRow(): Row {
    const num = make('div', 'number', { role: 'rowheader', 'aria-colindex': '1', part: 'row-number' });
    num.style.width = this.side + 'px';
    return { el: make('div', 'row', { role: 'row' }, num), pinned: false, num, cells: [], row: -1, place: -1, top: NaN, height: NaN, in: false };
  }
  private newCell(): Cell {
    return { el: make('div', 'cell', { role: 'gridcell', part: 'cell', 'aria-selected': 'false' }, ''), row: -1, col: -1, text: '', cls: '', mark: '', css: '', part: '', label: '', bad: false };
  }
  /** For each wanted column, which of the present cells to keep, or -1. */
  private plan(cols: number[]) {
    const at = new Map(this.cols.map((c, i) => [c, i]));
    return cols.map(c => at.get(c) ?? -1);
  }
  private recast(row: Row, plan: number[]) {
    const old = row.cells, kept = new Set(plan), free = old.filter((_, i) => !kept.has(i));
    row.cells = plan.map(i => i >= 0 ? old[i]! : free.pop() ?? this.newCell());
    for (const c of free) c.el.remove();
    this.order(row);
  }
  /** A row from the spare list may have been made for other columns. */
  private fit(row: Row) {
    if (row.cells.length === this.cols.length) return;
    while (row.cells.length > this.cols.length) row.cells.pop()!.el.remove();
    while (row.cells.length < this.cols.length) { const c = this.newCell(); row.cells.push(c); row.el.append(c.el); }
  }
  /** Screen readers go by the order on the page, so cells stay in column order. */
  private order(row: Row) {
    let next: Element | null = null;
    for (let i = row.cells.length - 1; i >= 0; i--) { const e = row.cells[i]!.el; if (e.parentNode !== row.el || e.nextElementSibling !== next) row.el.insertBefore(e, next); next = e; }
  }
  private number(row: Row, r: number, place: number) {
    row.row = r; row.place = place;
    row.el.setAttribute('aria-rowindex', String(r + 2));
    row.num.textContent = String(r + 1); row.el.classList.toggle('top', r < (this.s.layout.headings ?? 0));
  }
  private put(row: Row) {
    const { rows, shift, head } = this.s, top = rows.start(row.place) + (row.pinned ? 0 : head + shift), h = rows.size(row.place);
    if (row.top !== top) row.el.style.top = (row.top = top) + 'px';
    if (row.height !== h) { row.height = h; row.el.style.height = h + 'px'; row.el.style.lineHeight = h - 1 + 'px'; }
  }

  private index(place: number, col: number): number {
    const v = this.s.view; if (!v) return -1;
    const above = v.above ?? 0, before = v.before ?? 0, r = place < above ? place : above + place - v.row, c = col < before ? col : before + col - v.col;
    return place >= above && place < v.row || col >= before && col < v.col || r >= v.rows || c >= v.cols ? -1 : r * v.cols + c;
  }
  /** What is in a cell, as far as the screen knows; `null` when the view doesn't reach it. */
  peek(p: Pos): { text: string; kind: number; flags: number; style: Style } | null {
    const v = this.s.view, i = this.index(this.s.shown.place(p.row), p.col);
    return !v || i < 0 ? null : { text: v.text(i), kind: v.kind[i]!, flags: v.flags[i]!, style: v.styles[v.style[i]!] ?? PLAIN };
  }

  private draw(row: Row, rects: Rect[]) {
    const { view: v, layout, echoes, cols: axis, side, locked, pins } = this.s, { cols } = this;
    let under = -1; // up to which place in `cols` the text of an earlier cell flows
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]!, cell = row.cells[i]!, at = this.index(row.place, col);
      const echo = echoes.size ? echoes.get(row.row + ',' + col) : undefined;
      let text = '', cls = col < pins.cols ? col === pins.cols - 1 ? 'cell pin last' : 'cell pin' : 'cell', part = 'cell', css = '', label = '';
      if (this.folded(col)) { cls += ' folded'; if (!axis.size(col)) cls += ' none'; }
      // Out of the view's reach: what was drawn here stays until the next view, so that the active cell keeps its text
      // while it is scrolled away and nothing flickers.
      if (at < 0 && cell.row === row.row && cell.col === col && cell.text) {
        const geometry = `left:${side + axis.start(col)}px;width:${axis.size(col)}px;`;
        if (!cell.css.startsWith(geometry)) cell.el.style.cssText = cell.css = geometry + cell.css.replace(/^left:[^;]*;width:[^;]*;/, '');
        continue;
      }
      if (cls.endsWith(' folded') || cls.endsWith(' none')) { /* only the mark is drawn */ }
      else if (at < 0) { if (row.row < layout.used.rows && col < layout.used.cols) cls += ' wait'; }
      else {
        const kind = v!.kind[at]!, flags = v!.flags[at]!, style = v!.styles[v!.style[at]!] ?? PLAIN;
        if (kind) text = v!.text(at);
        if (!locked) css = cssOf(style);
        if (style.locked ?? (layout.locked && layout.open)) cls += ' shut';
        if (style.look) part += ' ' + partOf(style.look);
        if (kind === KIND.number || kind === KIND.date) cls += ' num';
        else if (kind === KIND.problem && !echo) { cls += ' num bad'; part += ' problem'; css += 'color:var(--bad)!important;'; label = words.problemIs(text); text = words.problem; }
        // A title sits over its numbers.
        if (row.row < (layout.headings ?? 0) && !style.align && this.numeric.has(col)) cls = cls.replace(/ num|$/, ' num');
        if (flags & FLAG.exception) cls += ' own';
        if (flags & FLAG.stale && !echo) cls += ' stale';
        if (flags & FLAG.failed) { cls += ' fail'; if (kind !== KIND.problem) part += ' problem'; }
        if (kind === KIND.text || kind === KIND.loose || echo) {
          if (echo) { text = echo.text; if (NUMBER.test(text)) cls = cls.replace(/ num|$/, ' num'); else cls = cls.replace(' num', ''); }
          // Text runs over the blank cells to its right. Its width is a guess: it only decides which lines to hide.
          const guess = text.length * axis.normal * .0633 + 18, room = axis.size(col);
          if (guess > room && !cls.includes(' num') && !style.wrap && (!style.align || style.align === 'left')) {
            let free = 0, last = i;
            while (last + 1 < cols.length && cols[last + 1] === cols[last]! + 1 && !this.folded(cols[last + 1]!) && this.blank(row, cols[last + 1]!)) {
              free += axis.size(cols[++last]!);
              if (room + free > guess * 1.5) break;
            }
            if (free) { cls += ' flow'; css += `clip-path:inset(0 ${-free}px 0 0);`; under = i; for (let w = room; under < last && w < guess; w += axis.size(cols[under]!)) under++; }
          }
        }
      }
      if (i < under) cls += ' under';
      css = `left:${side + axis.start(col)}px;width:${axis.size(col)}px;${css}`;
      if (cell.text !== text) (cell.el.firstChild as Text).data = cell.text = text;
      const mark = this.markOf(rects, row.row, col);
      if (mark !== cell.mark) this.select(cell, mark);
      if (cell.cls !== cls) cell.el.className = (cell.cls = cls) + mark;
      if (cell.css !== css) cell.el.style.cssText = cell.css = css;
      if (cell.part !== part) cell.el.setAttribute('part', cell.part = part);
      if (cell.label !== label) { if (cell.label = label) { cell.el.setAttribute('aria-label', label); cell.el.title = label; } else { cell.el.removeAttribute('aria-label'); cell.el.removeAttribute('title'); } }
      const bad = cls.includes(' bad') || cls.includes(' fail');
      if (bad !== cell.bad) { if (cell.bad = bad) cell.el.setAttribute('aria-invalid', 'true'); else cell.el.removeAttribute('aria-invalid'); }
      cell.row = row.row;
      if (cell.col !== col) cell.el.setAttribute('aria-colindex', String((cell.col = col) + 2));
    }
  }
  private blank(row: Row, col: number) {
    const i = this.index(row.place, col);
    return i >= 0 && !this.s.view!.kind[i] && !this.s.echoes.has(row.row + ',' + col);
  }
  private markOf(rects: Rect[], row: number, col: number): Cell['mark'] {
    const { active } = this.s.sel;
    if (row === active.row && col === active.col) return ' on';
    return rects.some(r => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right) ? ' in' : '';
  }
  private select(cell: Cell, mark: Cell['mark']) {
    if (!cell.mark !== !mark) cell.el.setAttribute('aria-selected', String(!!mark));
    cell.el.className = cell.cls + (cell.mark = mark);
  }

  /** Brings every selection mark up to date. Cheap enough to run on each arrow key. */
  mark() {
    const { sel } = this.s, rects = sel.rects, { cols } = this, at = cols.indexOf(sel.active.col);
    for (const row of this.rows.values()) {
      const across = rects.filter(r => row.row >= r.top && row.row <= r.bottom);
      const whole = across.some(r => r.left === 0 && r.right === COLS - 1);
      if (row.in !== whole) row.num.classList.toggle('in', row.in = whole);
      for (let i = 0; i < cols.length; i++) {
        const cell = row.cells[i]!, mark = across.length ? this.markOf(across, row.row, cols[i]!) : '';
        if (cell.mark !== mark) this.select(cell, mark);
      }
    }
    this.active = this.rows.get(sel.active.row)?.cells[at] ?? null;
    for (let i = 0; i < cols.length; i++) {
      const h = this.headings[i]!, selected = rects.some(r => cols[i]! >= r.left && cols[i]! <= r.right);
      if (h.selected !== selected) h.el.classList.toggle('in', h.selected = selected);
    }
  }
  /** The active cell's element, with an id no earlier active cell had, so that screen readers notice the change. */
  name(changed: boolean): string {
    if (!this.active) return '';
    if (changed || !this.active.el.id) this.active.el.id = 'cell-' + ++ids;
    return this.active.el.id;
  }

  /** Column names, widths, totals and which columns hold numbers. */
  learn() {
    this.names = new Map(this.s.layout.columns.map(c => [c.col, c]));
    this.tots.hidden = !this.hasTotals;
    this.drawHeadings();
  }
  /** Headings sit over their numbers. Decided once per column, so that they don't jump about while scrolling. */
  weigh() {
    const v = this.s.view; if (!v) return;
    let changed = false;
    for (let c = 0; c < v.cols; c++) {
      const before = v.before ?? 0, col = c < before ? c : v.col + c - before;
      if (this.numeric.has(col)) { if (v.row > (v.above ?? 0) || this.any(v, c)) continue; this.numeric.delete(col); changed = true; }
      else if (this.any(v, c)) { this.numeric.add(col); changed = true; }
    }
    if (changed) this.drawHeadings();
  }
  private any(v: View, c: number) { for (let i = c; i < v.kind.length; i += v.cols) if (v.kind[i] === KIND.number || v.kind[i] === KIND.date) return true; return false; }

  private drawHeadings() {
    const { cols } = this, { cols: axis, side, pins, titles, addresses } = this.s, totals = this.hasTotals;
    while (this.headings.length > cols.length) { this.headings.pop()!.el.remove(); this.totals.pop()!.remove(); }
    while (this.headings.length < cols.length) {
      const el = make('div', 'heading', { role: 'columnheader', part: 'heading' }), t = make('div', 'tot', { role: 'gridcell', part: 'total' });
      this.heads.append(el); this.tots.append(t);
      this.headings.push({ el, text: '', cls: '', css: '', selected: false }); this.totals.push(t);
    }
    cols.forEach((col, i) => {
      const h = this.headings[i]!, info = this.names.get(col), fold = info?.beside === 'folded', name = (titles || fold) && info?.name || '', letter = addresses || !name ? letters(col) : '', text = (fold ? '›' : '') + letter + ' ' + name, pin = col < pins.cols ? col === pins.cols - 1 ? ' pin last' : ' pin' : '';
      const css = `left:${side + axis.start(col)}px;width:${axis.size(col)}px;`, cls = 'heading' + pin + (name ? '' : ' only') + (this.numeric.has(col) ? ' num' : '') + (info?.filtered ? ' kept' : '') + (fold ? axis.size(col) ? ' folded' : ' folded none' : '');
      if (h.text !== text) { h.text = text; if (fold) h.el.replaceChildren(make('span', 'sr', {}, text.slice(1)), '›'); else h.el.replaceChildren(...letter ? [make('small', addresses ? '' : 'sr', {}, letter), ' '] : [], make('b', '', {}, name), make('span', 'more'), make('span', 'grip')); if (name) h.el.title = name; else h.el.removeAttribute('title'); }
      if (h.cls !== cls) { h.el.className = h.cls = cls; h.el.classList.toggle('in', h.selected); }
      if (h.css !== css) h.el.style.cssText = h.css = css;
      h.el.setAttribute('aria-colindex', String(col + 2));
      if (totals) {
        const t = this.totals[i]!;
        t.textContent = !fold && info?.total?.text || ''; t.style.cssText = css; t.setAttribute('aria-colindex', String(col + 2));
        t.className = 'tot' + pin + (fold ? axis.size(col) ? ' folded' : ' none' : '') + (info?.total && info.total.kind !== KIND.text ? ' num' : '');
      }
    });
  }
  setSide(px: number) { this.corner.style.width = px + 'px'; (this.tots.firstChild as HTMLElement).style.width = px + 'px'; for (const r of [...this.rows.values(), ...this.spare]) r.num.style.width = px + 'px'; this.side = px; }

  /** The width that fits what is drawn in a column. */
  fitting(col: number): number | null {
    const i = this.cols.indexOf(col); if (i < 0) return null;
    const probe = make('div', 'cell');
    this.body.append(probe);
    const measure = (text: string, css: string) => {
      probe.style.cssText = css + 'left:0;clip-path:none;visibility:hidden;contain:none;width:auto;height:auto'; probe.textContent = text;
      return probe.getBoundingClientRect().width;
    };
    let wide = measure(this.headings[i]!.el.textContent!, 'font-weight:600;');
    for (const row of this.rows.values()) { const c = row.cells[i]!; if (c.text) wide = Math.max(wide, measure(c.text, c.css)); }
    probe.remove();
    return Math.ceil(wide) + 6;
  }
}

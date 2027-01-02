import type { Op, Request, Transaction } from '../c1';
import { type Clip, copyPaste } from '../edit/clipboard';
import { Editor } from '../edit/editor';
import { Keys } from '../edit/keys';
import { Line } from '../edit/line';
import { Notes } from '../edit/note';
import { cellName, type Pos, type Rect, rectName, rectOf, Shown, toRange, toRef } from './address';
import { Axis, Scroll } from './axis';
import { contrast, css, professional } from './look';
import { pointer } from './pointer';
import { COLS, KIND, type Layout, type News, type Port, type Result, ROWS } from './port';
import { make, Rows, type Scene } from './rows';
import { ALL, Selection } from './select';
import { words } from './words';

export type TextSize = 'normal' | 'large' | 'largest';
/** Times what the page says. Rows of 28, 36 and 44 pixels stay whole numbers, so lines meet. */
const TIMES = { normal: 1, large: 1.25, largest: 1.5 }, SIZES = Object.keys(TIMES) as TextSize[], KEPT = 'gridlet-text-size';
export interface GridOptions {
  /** Hides the line above the grid. */
  line?: boolean;
  /** `false` leaves out the columns' names. */
  titles?: boolean;
  /** `false` leaves out the letters and the row numbers. */
  addresses?: boolean;
  /** How big letters, rows and columns are until the person chooses. `false`: they can't choose. */
  textSize?: TextSize | false;
  /** For work: smaller, quieter, and with a blue that means something. */
  style?: 'friendly' | 'professional';
  /** Leaves out the book's own styles, so that only the page's CSS counts (SPEC 7.3). */
  lockStyles?: boolean;
  /** Do… was pressed, or Ctrl/Cmd+K. Without it there is no Do… button. */
  onDo?: () => void;
  /** Right-click or long press, at a place on the screen. The cell pressed is selected first. */
  onMenu?: (at: { x: number; y: number }) => void;
  onSelect?: (areas: Rect[], active: Pos) => void;
  /** The mark of folded columns was pressed. */
  onUnfold?: () => void;
}

const FOLD = 14, FOLD_TOUCH = 28; // px, the mark where columns are folded away
const MARGIN = 3;            // rows drawn beyond each edge
const MIN_ROW = 44;          // SPEC 3.7, on touch screens
const MOST_CELLS = 1000000;  // C1 section 4, `set`

/** The sheet on the page: the line, the cells in view, the selection and the editor. */
export class Grid {
  readonly root: ShadowRoot;
  readonly app = make('div', 'app');
  readonly box = make('div', 'box', { tabindex: '-1' });
  /** The cells, and room beside or below them. */
  readonly middle = make('div', 'middle', {}, this.box);
  readonly space = make('div', 'space');
  readonly table = make('div', 'grid', { role: 'grid', id: 'grid', 'aria-multiselectable': 'true', 'aria-rowcount': String(ROWS + 1), 'aria-colcount': String(COLS + 1) });
  readonly frame = make('div', 'frame', { part: 'selection' });
  readonly trace = make('div', 'trace');
  readonly handle = make('div', 'handle');
  /** What is true for a while, such as that another tab is editing. */
  private banner = make('div', 'banner', { role: 'status', part: 'banner' });
  private live = make('div', 'sr', { 'aria-live': 'polite' });
  private probe = make('div', 'probe');

  readonly sel = new Selection();
  readonly scene: Scene;
  readonly rows: Rows;
  readonly line: Line;
  readonly editor: Editor;
  readonly notes: Notes;
  readonly keys: Keys;
  readonly clip: Clip;
  /** The text to edit in the active cell, once it is known. */
  source: string | undefined;

  private scroll!: Scroll;
  private normal = 36;
  private page = { w: 0, h: 0, left: 0 };  // the part of the box that shows cells
  private boxTop = 0;                      // the box's own scroll position, as last seen
  private top = 0;                         // how far down the sheet we are, in pixels
  private asked = { row: -1, col: -1, rows: 0, cols: 0, above: 0, before: 0 };
  private asking = false;
  private askAgain = false;
  private coarse = matchMedia('(pointer: coarse)');
  private stop: (() => void)[] = [];
  private frameNo = 0;
  /** What the host's side last said may be done, and what that came to. */
  private told: Extract<News, { news: 'state' }> = { news: 'state', editable: true, banner: null };
  private allowed = '';
  private widest: number;
  /** The size of the text. Each person's own, so it is kept on the device and never in the book. */
  private text: TextSize = 'normal';
  times = 1;

  constructor(readonly host: HTMLElement, readonly port: Port, readonly options: GridOptions = {}) {
    this.root = host.shadowRoot ?? host.attachShadow({ mode: 'open' }); // the bridge has made one already
    const wish = options.textSize; let kept: string | null = null;
    if (wish !== false) { try { kept = localStorage.getItem(KEPT); } catch { /* not allowed here */ } this.sized(SIZES.find(s => s === kept) ?? wish ?? 'normal'); }
    this.widest = options.addresses === false ? 0 : 40 * this.times;
    const layout = port.layout(), shown = new Shown(layout.hidden);
    this.scene = { layout, shown, rows: new Axis(1, 36, []), cols: new Axis(1, 120, []), sel: this.sel, view: null, echoes: new Map(), shift: 0, head: 36, foot: 0, side: this.widest, pins: { rows: 0, cols: 0, h: 0, w: 0, left: 0 }, titles: options.titles !== false, addresses: options.addresses !== false, locked: !!options.lockStyles };
    this.rows = new Rows(this.scene);
    this.notes = new Notes(this);
    this.line = new Line(this);
    this.editor = new Editor(this);
    this.keys = new Keys(this);
    this.style();
    this.trace.hidden = true; this.app.classList.toggle('bare', !this.scene.addresses); this.rows.setSide(this.widest);
    this.table.append(this.rows.heads, this.rows.pins, this.rows.body, this.rows.tots);
    this.space.append(this.table, this.frame, this.trace, this.handle, this.editor.box);
    this.box.append(this.space);
    this.line.el.hidden = options.line === false;
    this.banner.hidden = true;
    this.app.append(this.line.el, this.banner, this.middle, this.notes.el, this.live, this.probe, make('div', 'sr', { id: 'leave' }, words.leave));
    this.root.append(this.app);

    this.on(this.box, 'scroll', () => this.scrolled());
    this.on(this.coarse, 'change', () => this.learn());
    pointer(this); this.clip = copyPaste(this);
    // In the next frame: measuring changes the layout, and a browser reports that as an error while it is still telling sizes.
    // Only another row height can't wait, or a finger's rows would be seen small first.
    let frame = 0; const sizes = new ResizeObserver(() => {
      cancelAnimationFrame(frame); const h = this.tall();
      if (h && h !== this.normal) this.measure(); else frame = requestAnimationFrame(() => this.measure());
    });
    sizes.observe(this.box); sizes.observe(this.probe);
    this.stop.push(() => { sizes.disconnect(); cancelAnimationFrame(frame); }, port.listen(n => {
      if (n.news === 'note') this.notes.show(n.message, n.stays ? { label: words.hide, run: () => {} } : undefined, n.stays);
      else if (n.news === 'state') this.state(n);
      else if (n.news === 'layout') this.relayout(n.layout);
      else if (n.view.sheet === this.scene.layout.sheet) { this.scene.view = n.view; this.settleEchoes(); this.rows.weigh(); this.render(true); this.allow(); if (JSON.stringify(this.rows.peek(this.sel.active)) !== this.known) this.know(); }
      else this.scene.view = null; // the old view's buffer has gone back
    }));
    this.normal = this.tall() || this.normal; this.learn();
    this.look();
    this.warn();
    this.on(matchMedia('(prefers-color-scheme: dark)'), 'change', () => this.warn());
  }

  destroy() { this.editor.commit(); for (const f of this.stop) f(); cancelAnimationFrame(this.frameNo); this.notes.hide(); this.root.replaceChildren(); this.root.adoptedStyleSheets = []; }
  on<T extends EventTarget>(target: T, type: string, f: (e: any) => void, options?: AddEventListenerOptions) {
    target.addEventListener(type, f, options); this.stop.push(() => target.removeEventListener(type, f, options));
  }
  focus() { this.editor.focus(); }
  private sized(text: TextSize) { this.text = text; this.times = TIMES[text] ?? 1; this.host.style.setProperty('--times', String(this.times)); }
  /** What makes the text larger (1) or smaller (-1), if there is such a size. */
  grow(by: 1 | -1): (() => void) | null {
    const to = SIZES[SIZES.indexOf(this.text) + by]; if (!to || this.options.textSize === false) return null;
    return () => {
      this.sized(to); try { localStorage.setItem(KEPT, to); } catch { /* then only until the page is left */ }
      this.normal = this.tall() || this.normal; this.put({}); this.reveal(this.sel.active);
    };
  }
  announce(text: string) { this.live.textContent = text; }

  private style() {
    const pro = this.options.style === 'professional', all = pro ? css + professional : css; this.app.classList.toggle('pro', pro);
    // A style sheet object works even where the page's security policy forbids <style>.
    try { const s = new CSSStyleSheet(); s.replaceSync(all); this.root.adoptedStyleSheets = [s]; }
    catch { this.root.append(make('style', '', {}, all)); }
  }
  private warn() {
    const s = getComputedStyle(this.app), ratio = contrast(s.color, s.backgroundColor);
    if (ratio !== null && ratio < 4.5) console.warn(words.lowContrast(ratio.toFixed(1)));
  }

  // ---- sizes and scrolling ----

  /** How tall a row is by the styles, or 0 while nothing is shown. */
  private tall() { return this.probe.getBoundingClientRect().height; }
  private measure() {
    const h = this.tall();
    if (h && h !== this.normal) { this.normal = h; return this.learn(); }
    this.app.classList.toggle('narrow', this.app.clientWidth < 600 * this.times);
    const w = this.box.clientWidth - this.widest, tall = this.box.clientHeight - this.scene.head - this.scene.foot;
    if (w === this.page.w && tall === this.page.h) return;
    this.page = { ...this.page, w, h: tall };
    this.pin(); this.resize(); this.render();
  }
  private relayout(layout: Layout) {
    const other = layout.sheet !== this.scene.layout.sheet, { active } = this.sel, was = this.rows.folded(active.col);
    this.scene.layout = layout; this.allow();
    if (!other) {
      this.learn();
      // The cell that they were at has been folded away.
      if (!was && this.rows.folded(active.col)) this.go({ row: active.row, col: this.rows.unfolded(active.col, 1) });
      return;
    }
    // Another sheet, because the one shown has gone. Nothing on the screen belongs to it.
    this.scene.view = null; this.editor.cancel(); this.scene.echoes.clear(); this.source = undefined; this.wasActive = '';
    this.asked.rows = 0;
    this.sel.stopAdding(); this.sel.to({ row: 0, col: 0 });
    this.learn(); this.look(this.sel.active);
  }
  /** Goes back to what the core knows, for example after a width was refused. */
  settle() { this.scene.layout = this.port.layout(); this.learn(); }
  private state(news: Extract<News, { news: 'state' }>) { this.told = news; this.allow(); }
  /** People may not do more here than fill in, if that. */
  get fixed() { return !this.told.editable || !!this.scene.layout.locked; }
  /** Whether a cell is locked, as far as the screen knows. */
  shut(p: Pos) { const { locked, open } = this.scene.layout, mark = this.rows.peek(p)?.style.locked; return mark ?? (!!locked && !!open && !!this.rows.peek(p)); }
  /** Says why nothing happens. */
  tellShut() { if (this.editor.box.readOnly && this.told.editable && !this.told.banner) this.notes.show(this.shut(this.sel.active) ? words.lockedCell : words.locked); }
  /** What may be done on the sheet that is shown, and what is said above it. */
  private allow() {
    const { locked: all, open } = this.scene.layout, locked = all && !open, editable = this.told.editable && !locked, cell = editable && !this.shut(this.sel.active), banner = this.told.banner ?? (locked && this.told.editable ? { message: words.locked, action: undefined } : null);
    const now = JSON.stringify([editable, cell, banner]); if (now === this.allowed && !banner?.action) return; this.allowed = now;
    for (const input of [this.editor.box, this.line.input]) input.readOnly = !cell;
    this.table.setAttribute('aria-readonly', String(!editable));
    this.handle.classList.toggle('off', !editable); this.line.undo.hidden = !editable;
    this.banner.replaceChildren();
    if (banner) {
      this.banner.append(make('span', '', {}, banner.message));
      if (banner.action) {
        const b = make('button', '', { type: 'button', part: 'button' }, banner.action.label), { run } = banner.action;
        b.addEventListener('click', () => { run(); this.focus(); });
        this.banner.append(b);
      }
    }
    this.banner.hidden = !banner;
  }
  /** Takes in a new layout. */
  private learn() {
    const s = this.scene, { layout } = s, least = this.coarse.matches ? MIN_ROW : 4;
    s.shown = new Shown(layout.hidden); const part = layout.part ?? ALL; this.sel.bound(part);
    s.rows = new Axis(s.shown.count, this.normal, layout.rows.filter(r => !s.shown.isHidden(r.row)).map(r => ({ at: s.shown.place(r.row), px: Math.max(least, r.px * this.times) })), s.shown.place(part.top), s.shown.place(part.bottom + 1) - 1);
    this.table.setAttribute('aria-label', words.sheet(layout.name));
    this.setColumns(layout);
    this.rows.learn();
    // Without letters the strip on top is there for names only.
    s.head = s.addresses || s.titles && layout.columns.some(c => c.name) ? this.normal : 0; s.foot = this.rows.hasTotals ? this.normal : 0;
    this.rows.heads.hidden = !s.head;
    this.page.h = this.box.clientHeight - s.head - s.foot;
    this.page.w = this.box.clientWidth - this.widest;
    this.app.classList.toggle('narrow', this.app.clientWidth < 600 * this.times);
    this.pin(); this.resize();
    this.render(true);
  }
  /** How many of the first rows and columns stay in view. There must be room for the others too. */
  private pin() {
    const { rows, cols, shown, layout: { pins: want }, pins } = this.scene, fit = (axis: Axis, n: number, room: number) => { n = axis.first ? 0 : Math.min(n, axis.last + 1); while (n && axis.start(n) > room * .6) n--; return n; };
    pins.rows = fit(rows, shown.place(want?.rows ?? 0), this.page.h); pins.cols = fit(cols, want?.cols ?? 0, this.page.w);
    pins.h = rows.start(pins.rows); pins.w = cols.start(pins.cols);
    this.rows.pins.hidden = !pins.rows; this.rows.pins.style.height = pins.h + 'px'; this.rows.pins.style.top = this.scene.head + 'px';
  }
  /** Shows or leaves out the columns' names, or the letters and numbers. */
  put(what: { titles?: boolean; addresses?: boolean }) {
    const s = this.scene; Object.assign(s, what);
    this.widest = s.side = s.addresses ? 40 * this.times : 0; this.app.classList.toggle('bare', !s.addresses); this.rows.setSide(s.side); this.learn();
  }
  private setColumns(layout: Layout) {
    // Of folded columns that are next to each other, the first is the mark and the others take no room.
    let fold = -2; const mark = this.coarse.matches ? FOLD_TOUCH : FOLD;
    this.scene.cols = new Axis(COLS, 120 * this.times, layout.columns.flatMap(c => {
      if (c.beside === 'folded') { const px = fold === c.col - 1 ? 0 : mark; fold = c.col; return [{ at: c.col, px }]; }
      return c.px === undefined ? [] : [{ at: c.col, px: c.px * this.times }];
    }), layout.part?.left, layout.part?.right);
  }
  /** A width on the screen, as the book has it. */
  plain(px: number) { return Math.max(24, Math.min(2000, Math.round(px / this.times))); }
  /** Shows a width while it is being dragged, before the core has heard of it. */
  tryWidth(col: number, px: number) {
    const columns = this.scene.layout.columns.filter(c => c.col !== col);
    columns.push({ ...this.rows.column(col), col, px: px / this.times }); columns.sort((a, b) => a.col - b.col);
    this.scene.layout = { ...this.scene.layout, columns };
    this.setColumns(this.scene.layout); this.rows.learn(); this.pin(); this.resize(); this.render(true);
  }
  private resize() {
    const s = this.scene;
    this.scroll = new Scroll(s.rows.total, Math.max(0, this.page.h));
    this.space.style.height = this.scroll.height + s.head + s.foot + 'px';
    this.space.style.width = this.widest + s.cols.total + 'px';
    this.scrollTo(this.top);
  }
  /** Moves the sheet so that `y` is at the top. */
  scrollTo(y: number) {
    y = Math.round(this.scroll.clamp(y));
    let t = this.scroll.scaled ? this.boxTop + (y - this.top) : y;
    if (this.scroll.scaled && (Math.abs(y - this.top) > this.page.h || t < 0 || t > this.scroll.height - this.page.h || this.scroll.stuck(t, y))) t = Math.round(this.scroll.toBox(y));
    if (this.box.scrollTop !== t) this.box.scrollTop = t;
    this.boxTop = this.box.scrollTop;
    this.top = this.scroll.scaled ? y : this.boxTop;
  }
  private scrolled() {
    const t = this.box.scrollTop, by = t - this.boxTop;
    this.page.left = this.box.scrollLeft;
    if (by) {
      // A step longer than the page is a jump, such as dragging the scrollbar. Anything less moves the sheet by as much.
      this.top = !this.scroll.scaled ? t : this.scroll.clamp(Math.abs(by) > this.page.h ? this.scroll.toSheet(t) : this.top + by);
      this.boxTop = t;
      if (this.scroll.stuck(t, this.top)) { this.box.scrollTop = Math.round(this.scroll.toBox(this.top)); this.boxTop = this.box.scrollTop; }
    }
    this.render();
  }
  scrollBy(x: number, y: number) { if (y) this.scrollTo(this.top + y); if (x) { this.box.scrollLeft += x; this.page.left = this.box.scrollLeft; } this.render(); }

  /** Scrolls as little as possible to show a cell. */
  reveal(p: Pos, how: { rows?: boolean; cols?: boolean } = { rows: true, cols: true }) {
    const { rows, cols, shown, pins } = this.scene, place = shown.place(p.row);
    if (how.rows && place >= pins.rows) {
      const y = rows.start(place), h = rows.size(place);
      if (y < this.top + pins.h || h > this.page.h - pins.h) this.scrollTo(y - pins.h); else if (y + h > this.top + this.page.h) this.scrollTo(y + h - this.page.h);
    }
    if (how.cols && p.col >= pins.cols) {
      const x = cols.start(p.col), w = cols.size(p.col), { left } = this.page;
      const to = x < left + pins.w || w > this.page.w - pins.w ? x - pins.w : x + w > left + this.page.w ? x + w - this.page.w : left;
      if (to !== left) { this.box.scrollLeft = to; this.page.left = this.box.scrollLeft; }
    }
  }

  // ---- drawing ----

  /** What can be seen, as places and columns. */
  private seen() {
    const { rows, cols, pins } = this.scene, y = this.top, x = this.page.left;
    return { top: rows.find(y + pins.h), bottom: rows.find(y + Math.max(1, this.page.h) - 1), left: cols.find(x + pins.w), right: cols.find(x + Math.max(1, this.page.w) - 1) };
  }
  get pageRows() { const s = this.seen(); return Math.max(1, s.bottom - s.top - 1); }

  render(all = false) {
    if (this.page.h <= 0 || this.page.w <= 0) return;
    const s = this.scene, see = this.seen(), { last } = s.rows, active = this.sel.active;
    s.shift = this.boxTop - this.top; s.pins.left = this.page.left;
    // Wide row numbers need a wider strip. It never narrows again, so that the sheet doesn't shift back and forth.
    const digits = String(s.shown.row(see.bottom)).length, side = s.addresses ? Math.max(this.widest, digits < 5 ? 40 : 12 + digits * 8) : 0;
    if (side !== this.widest) { this.page.w -= side - this.widest; this.widest = side; this.space.style.width = side + s.cols.total + 'px'; all = true; }
    if (s.side !== side) { s.side = side; this.rows.setSide(side); this.rows.learn(); }

    const places: number[] = [], cols: number[] = [], here = s.shown.place(active.row), { pins } = s;
    for (let p = Math.max(pins.rows, s.rows.first, see.top - MARGIN); p <= Math.min(last, see.bottom + MARGIN); p++) places.push(p);
    for (let c = Math.max(pins.cols, s.cols.first, see.left - 1); c <= Math.min(s.cols.last, see.right + 1); c++) cols.push(c);
    // The active cell stays on the page wherever we are, because focus names it.
    if (!s.shown.isHidden(active.row) && here >= pins.rows) { if (here < places[0]!) places.unshift(here); else if (here > places.at(-1)!) places.push(here); }
    if (active.col >= pins.cols) { if (active.col < cols[0]!) cols.unshift(active.col); else if (active.col > cols.at(-1)!) cols.push(active.col); }
    for (let p = pins.rows; p--;) places.unshift(p);
    for (let c = pins.cols; c--;) cols.unshift(c);
    this.rows.show(places, cols, all);
    this.place();
    this.ask(see);
  }

  /** Asks for a view a page larger on each side than what is seen, one at a time: while it is busy only the last wish counts. */
  private ask(see: { top: number; bottom: number; left: number; right: number }) {
    const a = this.asked, { rows, cols } = this.scene, { last } = rows, { rows: above, cols: before } = this.scene.pins;
    const top = Math.max(above, rows.first, see.top - MARGIN), bottom = Math.min(last, see.bottom + MARGIN), left = Math.max(before, cols.first, see.left - 1), right = Math.min(cols.last, see.right + 1);
    if (above === a.above && before === a.before && top >= a.row && bottom < a.row + a.rows && left >= a.col && right < a.col + a.cols) return;
    if (this.asking) { this.askAgain = true; return; }
    const tall = bottom - top + 1, wide = right - left + 1;
    const row = Math.max(above, rows.first, top - tall), col = Math.max(before, cols.first, left - wide);
    this.asked = { row, col, rows: Math.min(last, bottom + tall) - row + 1, cols: Math.min(cols.last, right + wide) - col + 1, above, before };
    this.asking = true;
    this.port.ask({ ask: 'window', sheet: this.scene.layout.sheet, ...this.asked }).then(r => {
      this.asking = false;
      if (r.say === 'refused') { this.asked.rows = 0; this.askAgain = false; return this.notes.show(r.message); }
      if (this.askAgain) { this.askAgain = false; this.ask(this.seen()); }
    });
  }

  /** Where a rectangle is inside the scrolled box, cut off just outside what is drawn. */
  pixels(r: Rect) {
    const s = this.scene, { rows, cols, pins } = s, see = this.seen();
    // What stays in view moves with the box, and the rest with the sheet.
    const across = (c: number) => s.side + cols.start(c) + (c < pins.cols ? this.page.left : 0), begin = s.shown.place(r.top), end = s.shown.place(r.bottom + 1) - 1, x = across(r.left), w = across(r.right) + cols.size(r.right) - x;
    if (begin < pins.rows) {
      const y = s.head + this.boxTop + rows.start(begin), low = Math.min(end, see.bottom + 3);
      return { x, y, w, h: Math.max(rows.normal, s.head + (low < pins.rows ? this.boxTop : s.shift) + rows.start(low + 1) - y), far: false };
    }
    const first = Math.max(s.shown.place(r.top), Math.max(0, see.top - 3)), last = Math.min(s.shown.place(r.bottom + 1) - 1, see.bottom + 3);
    const far = s.shown.place(r.top) > see.bottom + 3 ? 1 : last < first ? -1 : 0; // wholly below or above: park it just outside
    const top = far > 0 ? this.top + this.page.h + 8 : far < 0 ? this.top - s.rows.normal - 60 : rows.start(first);
    const y = Math.max(0, s.head + top + s.shift);
    return { x, y, w, h: far ? rows.normal : rows.start(last + 1) - rows.start(first), far: !!far };
  }
  private set(el: HTMLElement, b: { x: number; y: number; w: number; h: number }) {
    el.style.transform = `translate(${b.x}px,${b.y}px)`; el.style.width = b.w + 'px'; el.style.height = b.h + 'px';
  }
  /** Puts the frame, the handle and the editor where the selection is now. */
  place() {
    const { active } = this.sel, at = this.pixels(rectOf(active, active));
    this.home(this.frame, active, at);
    this.frame.hidden = this.editor.inCell || at.far;
    this.editor.place(at); this.editor.box.classList.toggle('above', this.scene.shown.place(active.row) < this.scene.pins.rows || active.col < this.scene.pins.cols);
    const last = this.sel.last, whole = last.top === 0 && last.bottom === ROWS - 1 || last.left === 0 && last.right === COLS - 1;
    const shows = this.sel.single && !whole && !this.editor.open && !this.scene.shown.isHidden(last.bottom);
    const c = shows ? this.pixels({ top: last.bottom, bottom: last.bottom, left: last.right, right: last.right }) : null;
    this.handle.hidden = !c || c.far;
    if (c) { const up = this.within(this.handle, { row: last.bottom, col: last.right }); this.handle.style.transform = `translate(${c.x + c.w - 8}px,${c.y + c.h - 8 - up}px)`; }
  }
  private home(el: HTMLElement, p: Pos, b: { x: number; y: number; w: number; h: number }) { this.set(el, { x: b.x, y: b.y - this.within(el, p), w: b.w - 1, h: b.h - 1 }); }
  /** Puts an element among the rows that stay in view if its cell is there, so that it moves with them. Gives how far down that begins. */
  private within(el: HTMLElement, p: Pos): number {
    const { pins, shown, head } = this.scene, up = shown.place(p.row) < pins.rows, to = up ? this.rows.pins : this.space;
    if (el.parentNode !== to) { if (up) to.append(el); else to.insertBefore(el, this.trace); }
    el.classList.toggle('aside', p.col < pins.cols);
    return up ? head + this.boxTop : 0;
  }
  /** A dashed box: where a fill will reach, or the cells going into a formula. */
  outline(r: Rect | null) { this.trace.hidden = !r; if (r) { const b = this.pixels(r); this.set(this.trace, { ...b, w: b.w - 1, h: b.h - 1 }); } }

  // ---- selection ----

  /** After any change to `sel`: shows it, scrolls to it, and tells the line, screen readers and the host. */
  look(show: Pos | null = null, how?: { rows?: boolean; cols?: boolean }) {
    const { sel } = this;
    if (show) this.reveal(show, how);
    if (this.page.h > 0) this.render(); this.allow();
    this.editor.name(this.rows.name(this.wasActive !== cellName(sel.active)));
    if (this.wasActive !== cellName(sel.active)) { this.wasActive = cellName(sel.active); this.source = undefined; this.notes.leave(); this.know(); }
    const n = sel.many ? sel.count(this.scene.shown) : 1;
    this.line.address(sel.single ? rectName(sel.last) : words.cells(n));
    this.announce(sel.many ? words.selected(sel.rects.length, n, rectName(sel.last)) : '');
    this.sumUp();
    this.options.onSelect?.(sel.rects, sel.active);
  }
  private wasActive = '';
  go(p: Pos) { this.sel.to(p); this.look(this.sel.active); }

  private knowing = false;
  private known = '';
  /** Fetches the text behind the active cell, one question at a time. */
  private know() {
    const seen = this.rows.peek(this.sel.active);
    this.known = JSON.stringify(seen);
    if (!this.editor.open) this.line.content(this.source ?? (seen && !(seen.flags & 4) && seen.kind !== KIND.problem ? seen.text : ''));
    if (seen?.kind === KIND.problem && !this.editor.open) this.notes.problem(seen.text); else this.notes.noProblem();
    if (this.knowing) { this.source = undefined; this.askSource = true; return; }
    this.knowing = true; this.askSource = false;
    const at = this.sel.active;
    this.port.source(toRef(this.scene.layout.sheet, at)).then(text => {
      this.knowing = false;
      if (this.askSource) return this.know();
      if (at.row !== this.sel.active.row || at.col !== this.sel.active.col) return;
      this.source = text;
      if (!this.editor.open) this.line.content(text);
    });
  }
  private askSource = false;

  private summing = false;
  private sumAgain = false;
  private sumUp() {
    if (!this.sel.many) { this.line.sum(null); this.sumAgain = false; return; }
    if (this.summing) { this.sumAgain = true; return; }
    this.summing = true; this.sumAgain = false;
    this.port.summary(this.sel.rects.map(r => toRange(this.scene.layout.sheet, r))).then(s => {
      this.summing = false;
      if (this.sumAgain) return this.sumUp();
      if (this.sel.many) this.line.sum(s);
    });
  }

  // ---- changing things ----

  /** Sends a request. A refusal is shown, with a way back to what was typed. */
  async send(request: Request, again?: () => void): Promise<Result> {
    const r = await this.port.ask(request);
    if (r.say === 'refused') this.notes.show(r.message, again && { label: words.tryAgain, run: again });
    else { this.know(); if (this.sel.many) this.sumUp(); }
    return r;
  }
  apply(label: string, ops: Op[]) { return ops.length ? this.send({ ask: 'apply', tx: transaction(label, ops) }) : null; }
  /** The same, but the caller says what went wrong. */
  async attempt(label: string, ops: Op[]) { const r = await this.port.ask({ ask: 'apply', tx: transaction(label, ops) }); if (r.say === 'done') this.know(); return r; }
  /** Every selected block you can see: hidden rows are left alone (SPEC 3.2). */
  ranges() { const { shown, layout } = this.scene; return this.sel.rects.flatMap(r => shown.blocks(r)).map(r => toRange(layout.sheet, r)); }

  /** Shows typed text at once, until the core's answer replaces it. */
  private echo(cells: Pos[], text: string) {
    const shown = text.startsWith("'") ? text.slice(1) : text.trim() ? text : '';
    const mine = {};
    for (const p of cells) this.scene.echoes.set(p.row + ',' + p.col, { text: shown, before: JSON.stringify(this.rows.peek(p)), of: mine });
    this.render(true);
    return (say: boolean) => {
      let left = false;
      for (const p of cells) { const k = p.row + ',' + p.col; if (this.scene.echoes.get(k)?.of === mine) { this.scene.echoes.delete(k); left = true; } }
      if (left) this.render(true);
      if (say && cells.length === 1) { const now = this.rows.peek(cells[0]!); this.announce(words.nowIs(cellName(cells[0]!), now ? now.kind === KIND.problem ? words.problemIs(now.text) : now.text : shown)); }
    };
  }
  /** Drops echoes whose cell has changed in the new view. The rest go shortly after the core has answered. */
  private settleEchoes() {
    for (const [k, e] of this.scene.echoes) {
      const [row, col] = k.split(',').map(Number), now = this.rows.peek({ row: row!, col: col! });
      if (now && JSON.stringify(now) !== e.before) this.scene.echoes.delete(k);
    }
  }
  private sent(request: Request, cells: Pos[], text: string, again: () => void) {
    const end = this.echo(cells, text);
    // C1 doesn't say whether the new view comes before or after `done`, so the echo waits a moment for it.
    return this.send(request, again).then(r => { if (r.say === 'refused') end(false); else setTimeout(() => end(true), 60); return r; });
  }

  /** Puts typed text in one cell, and offers it for the rest of the selection. */
  type(at: Pos, text: string) {
    const { sheet } = this.scene.layout, areas = this.sel.rects.map(r => toRange(sheet, r));
    const n = this.sel.many && this.sel.has(at.row, at.col) ? this.sel.count(this.scene.shown) : 1;
    const again = () => { this.go(at); this.editor.start('cell', text); };
    this.sent({ ask: 'type', at: toRef(sheet, at), text }, [at], text, again);
    if (n > 1 && n <= MOST_CELLS) this.notes.show(words.changed(cellName(at)), { label: words.changeAll(n), run: () => this.typeAll(areas, at, text, n) });
  }
  typeAll(areas: ReturnType<typeof toRange>[], from: Pos, text: string, n: number) {
    const seen = this.seen(), cells: Pos[] = [];
    if (text[0] !== '=') for (let p = seen.top; p <= seen.bottom; p++) for (let col = seen.left; col <= seen.right; col++) {
      const row = this.scene.shown.row(p);
      if (areas.some(a => row >= a.row && row < a.row + (a.rows ?? ROWS) && col >= a.col && col < a.col + (a.cols ?? COLS))) cells.push({ row, col });
    }
    const ask = this.sent({ ask: 'type_all', at: areas, from: toRef(this.scene.layout.sheet, from), text }, cells, text, () => { this.sel.to(from); this.look(from); this.editor.start('cell', text); });
    ask.then(r => { if (r.say === 'done') this.notes.show(words.changedAll(n), { label: words.undo, run: () => this.send({ ask: 'undo' }) }); });
  }
  /** Ctrl+Enter. */
  typeEverywhere(at: Pos, text: string) {
    const n = this.sel.count(this.scene.shown);
    if (n > 1) this.typeAll(this.sel.rects.map(r => toRange(this.scene.layout.sheet, r)), at, text, n); else this.type(at, text);
  }

  /** On touch, where there is no Ctrl key: each tap adds a cell, until Done (SPEC 3.2). */
  selectSeveral() {
    this.sel.startAdding();
    this.notes.show(words.tapSeveral, { label: words.done, run: () => { this.sel.stopAdding(); this.focus(); } }, true);
  }
}
function transaction(label: string, ops: Op[]): Transaction {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-'), d = new Date();
  const now = (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 864e5;
  return { id, by: 'user', label, ops, now, seed: crypto.getRandomValues(new Uint32Array(1))[0]! };
}

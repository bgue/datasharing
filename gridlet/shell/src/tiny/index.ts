/**
 * The file `gridlet-tiny.js`, for a page that wants a few cells among its own things: `<tiny-grid src="quote.gridlet">`.
 * A cell with a name can be filled in. A cell with a name and a formula is an answer. All grids on a page share one engine, which is
 * fetched when one of them has to work something out: what was kept with its answers is shown without it.
 */
import type { Book, Outline, Range, Style } from '../c1';
import type { Gridlet, Plain, Stage, View, Writable } from '../index';
import { part } from '../bridge/parts';
import { findPlace } from '../bridge/places';
import { Flag, type Shown } from '../bridge/shown';
import { toPlain } from '../bridge/values';
import { cssOf } from '../grid/look';
import { KIND } from '../grid/port';
import { css } from './look';
import { words } from './words';

/** What goes in and comes out, by the names of the cells. Dates are `2027-01-31`. Fit to be kept as JSON. */
export type Values = Record<string, null | number | string | boolean>;
export interface Calculated { values: Values; /** Why some can't be worked out. Those are null in `values`. */ problems: Record<string, string> }
interface Cell { /** What it shows. */ t?: string; k?: number; s?: number; /** Its name, if it has one. */ n?: string; /** It can be filled in, and this is what to type: as `t`, if that is the same. */ in?: string | true; /** It is locked. */ l?: true }
/** As a tiny grid looked, so that it can be shown again at once. */
export interface Drawn extends Calculated { rows: Cell[][]; titles?: string[]; styles: Style[]; /** The part it is, if that was asked for. */ show?: string; /** Cells that can be filled in, but aren't among these. */ more?: string[] }
/** What `save()` gives: one piece of JSON to keep with your record. */
export interface Kept { tiny: '0.1'; book: Book; drawn: Drawn }
export interface TinyOptions {
  /** A saved book, or what `save()` gave. */
  book?: Book | Kept;
  /** The address of one of these, in place of `book`. */
  src?: string;
  /** Which sheet to show. The first, if left out. */
  sheet?: string;
  /** Shows only these cells: `A1:C8`, `Orders!A1:C8` or a name. If left out, the cells that are named `shown`, or else all. */
  show?: string;
  values?: Partial<Record<string, Writable>>;
  readOnly?: boolean;
  /** These stay as they are, though they have a name. */
  fixed?: readonly string[];
  /** The folder with Gridlet's files. Where this file is, if left out. */
  assetBase?: string;
  /** Work it out again at once, also if its answers were kept. */
  fresh?: boolean;
}
const ROWS = 200, COLS = 30, EPOCH = Date.UTC(1899, 11, 30), DATE = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?$/, same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const two = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}${d.getHours() || d.getMinutes() || d.getSeconds() ? `T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` : ''}`;
const give = (v: Plain): Values[string] => v instanceof Date ? isoOf(v) : v !== null && typeof v === 'object' ? null : v;
const isKept = (b: Book | Kept): b is Kept => (b as Kept)?.tiny === '0.1';
const folder = (base?: string) => { const u = new URL(base ?? new URL('.', import.meta.url).href, document.baseURI).href; return u.endsWith('/') ? u : u + '/'; };

// ---- working things out

interface Place { name: string; row: number; col: number; sheet: string; /** It can be filled in. */ open: boolean; was: Plain }
/** One engine for the whole page, used by one after the other. */
class Engine {
  #grid!: Gridlet; #stage!: Stage; #shown: Drawn | null = null; #take: ((s: Shown) => void) | null = null;
  #book: Book | null = null; #outline!: Outline; #places: Place[] = []; #line: Promise<unknown> = Promise.resolve(); #starting: Promise<void> | null = null;
  constructor(private files: string) {}
  #start() {
    return this.#starting ??= (async () => {
      const { createGridlet } = await part<typeof import('../index')>(this.files, 'gridlet.js'), view: View = { mount: (_, stage) => { this.#stage = stage; }, show: s => this.#take?.(s), destroy() {} };
      // Never put in the page. It needs a view, because only what is shown has its looks.
      this.#grid = await createGridlet(document.createElement('div'), { assetBase: this.files, view: () => view, trusted: false });
      this.#grid.on('problem', ({ code }) => { if (code === 'crashed') { this.#starting = null; this.#book = null; void this.#grid.destroy(); } });
    })().catch(e => { this.#starting = null; throw e; });
  }
  #turn<T>(f: () => Promise<T>): Promise<T> { const t = this.#line.then(f); this.#line = t.catch(() => {}); return t; }
  async #open(book: Book) {
    await this.#start(); if (this.#book === book) return;
    this.#book = null; await this.#grid.load(book, { trusted: false }); this.#outline = await this.#stage.outline(); this.#places = [];
    for (const { name, at } of this.#outline.names) {
      if (at.rows !== 1 || at.cols !== 1) continue; const s = this.#outline.sheets.find(s => s.id === at.sheet)!, one = { sheet: at.sheet, row: at.row, col: at.col, rows: 1, cols: 1 }, { text = '' } = await this.#stage.ask({ ask: 'source', at: one }), was = await this.#read(one);
      // Text that only looks like a formula comes with a mark in front of it.
      this.#places.push({ name, sheet: at.sheet, row: at.row, col: at.col, open: !text.startsWith('=') && !(s.columns.find(c => c.at === at.col)?.rule && at.row >= s.headings), was });
    }
    this.#book = book;
  }
  async #read(at: { sheet: string; row: number; col: number; rows: number; cols: number }): Promise<Plain> { return toPlain((await this.#stage.ask({ ask: 'read', at })).values![0]![0]!); }
  /** What was given, as the cell needs it: an address or an attribute holds only text. */
  #fit(p: Place, v: Writable): Writable {
    if (typeof v !== 'string' || v === '') return v === '' ? null : v;
    if (typeof p.was === 'number') { const n = Number(v); if (v.trim() && Number.isFinite(n)) return n; throw new TypeError(words.bad(p.name)); }
    if (typeof p.was === 'boolean') { if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true'; throw new TypeError(words.bad(p.name)); }
    const d = DATE.exec(v); if (d && (p.was instanceof Date || p.was === null)) { const t = new Date(0); t.setFullYear(+d[1]!, +d[2]! - 1, +d[3]!); t.setHours(+(d[4] ?? 0), +(d[5] ?? 0), +(d[6] ?? 0), 0); if (t.getDate() === +d[3]!) return t; }
    if (p.was instanceof Date) throw new TypeError(words.bad(p.name)); return v;
  }
  async #put(values: Partial<Record<string, Writable>>) {
    for (const n in values) if (!this.#places.some(p => p.open && same(p.name, n))) throw new TypeError(words.noName(n));
    const given = (p: Place) => { const n = Object.keys(values).find(n => same(n, p.name)); return n === undefined || values[n] === undefined ? p.was as Writable : this.#fit(p, values[n]); };
    const cells = this.#places.filter(p => p.open).map(p => ({ p, v: given(p) })); // all of them, or those of the one before would stay
    await this.#grid.apply({ ops: cells.map(({ p, v }) => ({ op: 'set', at: { sheet: p.sheet, row: p.row, col: p.col, rows: 1, cols: 1 }, cells: [[contentOf(v)]] })) });
  }
  async #get(): Promise<Calculated> {
    const values: Values = {}, problems: Record<string, string> = {}; const all = await Promise.all(this.#places.map(p => this.#read({ ...p, rows: 1, cols: 1 })));
    for (const [i, p] of this.#places.entries()) { const v = all[i]!; values[p.name] = give(v); if (v !== null && typeof v === 'object' && !(v instanceof Date)) problems[p.name] = (await this.#stage.ask({ ask: 'text_of', at: { sheet: p.sheet, row: p.row, col: p.col, rows: 1, cols: 1 } }).catch(() => ({ text: '' }))).text || words.unknown; }
    return { values, problems };
  }
  calc(book: Book, all: Partial<Record<string, Writable>>[]): Promise<Calculated[]> {
    return this.#turn(async () => { await this.#open(book); const out: Calculated[] = []; for (const values of all) { await this.#put(values); out.push(await this.#get()); } return out; });
  }
  /** `typed`: what a person wrote in one of them, read as they would expect. */
  draw(book: Book, values: Partial<Record<string, Writable>>, sheet: string | undefined, show: string | undefined, typed?: { name: string; text: string }): Promise<Drawn> {
    return this.#turn(async () => {
      await this.#open(book); const { sheets, names } = this.#outline; let s = sheet === undefined ? sheets[0]! : sheets.find(s => same(s.name, sheet)), part: Range | undefined; if (!s) throw new RangeError(words.noSheet(sheet!));
      if (show) { const p = findPlace(this.#outline, show); part = p.is === 'cells' ? p.at : { sheet: p.sheet.id, row: 0, col: p.col, rows: null, cols: 1 }; } else part = names.find(n => same(n.name, 'shown') && (sheet === undefined || n.at.sheet === s!.id))?.at;
      if (part) s = sheets.find(s => s.id === part.sheet)!; const top = part?.row ?? 0, left = part?.col ?? 0;
      await this.#put(values); const t = typed && this.#places.find(p => p.open && p.name === typed.name); if (t) await this.#grid.type(`${quoted(this.#outline.sheets.find(s => s.id === t.sheet)!.name)}!${cellName(t)}`, typed.text);
      const titles = s.columns.some(c => c.name), rows = part?.rows ?? Math.max(0, s.usedRows - top), cols = part?.cols ?? Math.max(s.usedCols, ...s.columns.filter(c => c.name).map(c => c.at + 1), left) - left; if (rows > ROWS || cols > COLS) throw new RangeError(words.big(ROWS, COLS));
      const now = await this.#get(), here = this.#places.filter(p => p.sheet === s.id && p.row >= top && p.row < top + rows && p.col >= left && p.col < left + cols), more = this.#places.filter(p => p.open && !here.includes(p)).map(p => p.name), sources = new Map(await Promise.all(here.filter(p => p.open).map(async p => [p, (await this.#stage.ask({ ask: 'source', at: { sheet: p.sheet, row: p.row, col: p.col } })).text ?? ''] as const)));
      this.#shown = { ...now, rows: [], styles: [], ...(show ? { show } : {}), ...(more.length ? { more } : {}), ...(titles ? { titles: Array.from({ length: cols }, (_, c) => s.columns.find(x => x.at === left + c)?.name ?? '') } : {}) };
      const seen = new Promise<void>(done => { this.#take = v => {
        const d = this.#shown!; d.styles = v.styles.map(({ format, ...x }) => x as Style); // the text has its format already
        const shut = (i: number) => v.styles[v.style[i]!]?.locked ?? !!s.locked;
        for (let r = 0; r < v.rows; r++) if (v.rowAt[r]! >= top && v.rowAt[r]! < top + rows) d.rows.push(Array.from({ length: Math.min(cols, v.cols) }, (_, c) => {
          const i = r * v.cols + c, p = here.find(p => p.row === v.rowAt[r] && p.col === left + c), t = v.text(i), source = p && sources.get(p);
          return { ...(t ? { t } : {}), ...(v.kind[i] ? { k: v.kind[i]! } : {}), ...(v.style[i] ? { s: v.style[i]! } : {}), ...(p ? { n: p.name } : {}), ...(source !== undefined && !(v.flags[i]! & Flag.formula) ? { in: source === t ? true as const : source, ...(shut(i) ? { l: true as const } : {}) } : {}) };
        }));
        this.#take = null; done();
      }; });
      await this.#stage.ask({ ask: 'window', sheet: s.id, row: top - s.hidden.reduce((n, h) => n + Math.max(0, Math.min(h.count, top - h.from)), 0), col: left, rows: Math.max(1, rows), cols: Math.max(1, cols) }); await seen; return this.#shown!;
    });
  }
  /** The book with these values in it. */
  save(book: Book, values: Partial<Record<string, Writable>>): Promise<Book> { return this.#turn(async () => { await this.#open(book); await this.#put(values); return this.#grid.save(); }); }
}
const contentOf = (v: Writable) => v === null || v === undefined ? { t: 'blank' as const } : typeof v === 'number' ? { t: 'number' as const, v } : typeof v === 'boolean' ? { t: 'bool' as const, v } : v instanceof Date ? { t: 'date' as const, v: (Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds()) - EPOCH) / 864e5 } : { t: 'text' as const, v };
const quoted = (name: string) => `'${name}'`, cellName = ({ row, col }: Place) => { let s = ''; for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s + (row + 1); };
const engines = new Map<string, Engine>();
const engine = (base?: string) => { const f = folder(base); let e = engines.get(f); if (!e) engines.set(f, e = new Engine(f)); return e; };

/** Works a sheet out without showing it: what goes in, by the names of its cells, and all that comes out. For a list, one answer for each. */
export function calc(book: Book | Kept, values?: Partial<Record<string, Writable>>, options?: { assetBase?: string }): Promise<Calculated>;
export function calc(book: Book | Kept, values: readonly Partial<Record<string, Writable>>[], options?: { assetBase?: string }): Promise<Calculated[]>;
export async function calc(book: Book | Kept, values: Partial<Record<string, Writable>> | readonly Partial<Record<string, Writable>>[] = {}, { assetBase }: { assetBase?: string } = {}) {
  const b = isKept(book) ? book.book : book, out = await engine(assetBase).calc(b, Array.isArray(values) ? values : [values as Partial<Record<string, Writable>>]); return Array.isArray(values) ? out : out[0]!;
}

// ---- showing it

/** `<tiny-grid src="…" values='{"hours":3}' sheet="…" show="A1:C8" fixed="rate" name="quote" read-only>`. Sends `change` after a person changed something, and `problem` if it can't be shown. */
export class TinyGrid extends HTMLElement {
  static formAssociated = true;
  #in: ElementInternals | null = null; #given: TinyOptions = {}; #book: Book | null = null; #drawn: Drawn | null = null; #values: Values = {}; #ready: Promise<this> | null = null;
  /** As it was kept. */
  #part: string | undefined;
  #root = this.attachShadow({ mode: 'open' }); #table = document.createElement('table'); #why = document.createElement('p'); #cells = new Map<string, HTMLElement>(); #shape = ''; #wrong = new Map<string, string>(); #turn = 0; #timer: ReturnType<typeof setTimeout> | undefined; #busy: Promise<unknown> = Promise.resolve();
  constructor() {
    super(); try { this.#in = this.attachInternals(); } catch { /* an older browser: it works, outside of forms */ }
    try { const s = new CSSStyleSheet(); s.replaceSync(css); this.#root.adoptedStyleSheets = [s]; } catch { const s = document.createElement('style'); s.textContent = css; this.#root.append(s); }
    const all = document.createElement('div'); all.className = 'all'; all.append(this.#table); this.#why.className = 'why'; this.#why.setAttribute('role', 'alert'); this.#why.hidden = true; this.#root.append(all, this.#why);
  }
  connectedCallback() { if (!this.#ready && (this.hasAttribute('src') || this.#given.book || this.#given.src)) this.start().catch(() => {}); }
  /** Settles when it shows something. */
  get ready(): Promise<this> { return this.#ready ?? Promise.reject(new TypeError(words.none)); }
  start(options: TinyOptions = this.#given): Promise<this> {
    this.#given = options; return this.#ready = this.#start().then(() => this, (e: Error) => { this.#say(e.message); this.dispatchEvent(new CustomEvent('problem', { detail: e })); throw e; });
  }
  get #options(): TinyOptions {
    const a = (n: string) => this.getAttribute(n) ?? undefined, values = a('values'); let given: TinyOptions['values']; if (values) { try { given = JSON.parse(values); } catch { /* below */ } if (!given || typeof given !== 'object' || Array.isArray(given)) throw new TypeError(words.badValues); }
    return { src: a('src'), sheet: a('sheet'), show: a('show') ?? this.#part, assetBase: a('asset-base'), readOnly: this.hasAttribute('read-only'), fixed: a('fixed')?.split(/\s*,\s*/), values: given, ...this.#given };
  }
  async #start() {
    const o = this.#options; let from = o.book;
    if (!from) { if (!o.src) throw new TypeError(words.none); const r = await fetch(new URL(o.src, document.baseURI)).catch(() => null); if (!r?.ok) throw Error(words.fetch); from = await r.json() as Book | Kept; }
    const kept = isKept(from) ? from : null, show = o.show ?? (kept && typeof kept.drawn?.show === 'string' ? this.#part = kept.drawn.show : undefined); this.#book = kept ? kept.book : from as Book;
    if (kept && !o.fresh && !o.values && show === kept.drawn?.show && drawable(kept.drawn)) { this.#show(kept.drawn); return; }
    this.#table.setAttribute('aria-busy', 'true'); await this.#work(() => engine(o.assetBase).draw(this.#book!, { ...(kept ? this.#typedIn(kept.drawn) : {}), ...o.values }, o.sheet, show));
  }
  /** Of all that a grid gave, what people filled in. */
  #typedIn(d: Drawn): Values { const open = new Set([...d.rows.flat().filter(c => c.in !== undefined).map(c => c.n!), ...(d.more ?? [])]); return Object.fromEntries(Object.entries(d.values).filter(([n]) => open.has(n))); }
  /** One after the other, and only the last of them is shown. */
  #work(f: () => Promise<Drawn>, shown = () => {}): Promise<void> { const mine = ++this.#turn, w = this.#busy.catch(() => {}).then(f).then(d => { if (mine !== this.#turn) return; this.#show(d); shown(); }).finally(() => { if (mine === this.#turn) this.#table.removeAttribute('aria-busy'); }); this.#busy = w; return w; }

  /** What is in it now, and what comes out, by name. A cell that can't be worked out is null. */
  get values(): Values { return { ...this.#values }; }
  /** Why some of them can't be worked out. */
  get problems(): Record<string, string> { return { ...this.#drawn?.problems }; }
  /** Fills in some. The others stay. */
  async set(values: Partial<Record<string, Writable>>): Promise<void> { await this.ready; const o = this.#options; for (const n in values) this.#wrong.delete(n); await this.#work(() => engine(o.assetBase).draw(this.#book!, { ...this.#typedIn(this.#drawn!), ...values }, o.sheet, o.show)); }
  /** All of it as one piece of JSON, to keep with your record and to give back as `book` or at `src`. */
  async save(): Promise<Kept> { await this.ready; await this.#flush(); const o = this.#options, now = this.#drawn!; return { tiny: '0.1', book: await engine(o.assetBase).save(this.#book!, this.#typedIn(now)), drawn: now }; }
  /** What was typed just now and isn't worked out yet. */
  async #flush() { const el = this.#root.activeElement; if (this.#timer !== undefined && el instanceof HTMLInputElement) this.#typed(el); await this.#busy.catch(() => {}); }

  #typed(el: HTMLInputElement) {
    clearTimeout(this.#timer); this.#timer = undefined; const name = el.dataset.n!, old = this.#drawn!, was = old.rows.flat().find(c => c.n === name)!, text = el.type === 'checkbox' ? String(el.checked) : el.value, o = this.#options;
    if (text === (was.in === true ? was.t ?? '' : was.in) && !this.#wrong.has(name)) return;
    if (/^\s*=/.test(text)) return this.#refuse(el, words.formula(name));
    const others = this.#typedIn(old); delete others[name]; let taken = false;
    void this.#work(async () => {
      const d = await engine(o.assetBase).draw(this.#book!, others, o.sheet, o.show, { name, text }), now = d.rows.flat().find(c => c.n === name)!, want = this.#kinds.get(name);
      const wrong = text.trim() && (want === KIND.number && now.k !== KIND.number ? words.number(name) : want === KIND.date && now.k !== KIND.date ? words.date(name) : ''); if (wrong) { this.#refuse(el, wrong); return this.#drawn!; }
      this.#wrong.delete(name); taken = true; return d;
    }, () => { if (taken) this.dispatchEvent(new CustomEvent('change', { detail: { values: this.values, problems: this.problems }, bubbles: true })); }).catch((e: Error) => this.#say(e.message));
  }
  /** What kind each was at first: someone who clears a number must write a number again. */
  #kinds = new Map<string, number>();
  #refuse(el: HTMLInputElement, why: string) { this.#wrong.set(el.dataset.n!, why); el.setAttribute('aria-invalid', 'true'); this.#tell(); }
  #say(text: string) { this.#why.textContent = text; this.#why.hidden = !text; }
  #tell() {
    const [wrong] = this.#wrong.values(), [bad] = Object.entries(this.#drawn?.problems ?? {}); this.#say(wrong ?? (bad ? words.problem(...bad) : ''));
    // In a form it is one field, and its value is this JSON.
    try { this.#in?.setFormValue(JSON.stringify(this.#values)); const at = wrong === undefined ? undefined : this.#cells.get([...this.#wrong.keys()][0]!); this.#in?.setValidity(at ? { badInput: true } : {}, wrong, at); } catch { /* not in a form */ }
  }
  #show(d: Drawn) {
    this.#drawn = d; this.#values = d.values; const o = this.#options, may = (c: Cell) => c.in !== undefined && !c.l && !o.readOnly && !o.fixed?.some(f => same(f, c.n!));
    const shape = JSON.stringify([d.titles, d.rows.map(r => r.map(c => [may(c) && c.k === KIND.bool, may(c), c.n]))]);
    // The same elements again, or whoever is typing would lose their place.
    if (shape !== this.#shape) { this.#shape = shape; this.#build(d, may); }
    d.rows.forEach((r, i) => r.forEach((c, j) => {
      const td = this.#table.tBodies[0]!.rows[i]!.cells[j]!, field = td.querySelector('input'), text = c.t ?? '', bad = c.k === KIND.problem; td.style.cssText = c.s ? cssOf(d.styles[c.s]!) : '';
      td.classList.toggle('num', c.k === KIND.number || c.k === KIND.date);
      if (!field) { const to = td.querySelector('output') ?? td, now = bad ? '–' : text; if (to.textContent !== now) to.textContent = now; td.title = bad ? text : ''; return; }
      if (this.#wrong.has(c.n!)) return; field.removeAttribute('aria-invalid'); field.style.textAlign = c.k === KIND.number || c.k === KIND.date ? 'right' : '';
      if (c.k && !this.#kinds.has(c.n!)) this.#kinds.set(c.n!, c.k); if (field.type === 'checkbox') { field.checked = (c.in === true ? text : c.in)?.toLowerCase() === 'true'; return; }
      field.inputMode = this.#kinds.get(c.n!) === KIND.number ? 'decimal' : 'text'; const el = this.#root.activeElement; if (el !== field) field.value = text;
    })); this.#tell();
  }
  #build(d: Drawn, may: (c: Cell) => boolean) {
    this.#cells.clear(); const t = this.#table, body = document.createElement('tbody'), put = (to: HTMLElement, tag: string, cls = '', attrs: Record<string, string> = {}) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k in attrs) e.setAttribute(k, attrs[k]!); to.append(e); return e; };
    t.replaceChildren(); if (d.titles) { const h = put(put(t, 'thead'), 'tr'); for (const x of d.titles) put(h, 'th', '', { scope: 'col', part: 'heading' }).textContent = x; }
    for (const r of d.rows) {
      const tr = put(body, 'tr');
      for (const c of r) {
        const open = may(c), td = put(tr, 'td', open ? 'in' : c.n && c.in === undefined ? 'out' : '', { part: open ? 'input' : c.n && c.in === undefined ? 'cell answer' : 'cell' });
        if (!open) { if (c.n) this.#cells.set(c.n, put(td, 'output', '', { 'aria-label': c.n })); continue; }
        const f = put(td, 'input', '', { type: c.k === KIND.bool ? 'checkbox' : 'text', 'aria-label': c.n!, autocomplete: 'off', part: 'field', 'data-n': c.n!, enterkeyhint: 'done' }) as HTMLInputElement; this.#cells.set(c.n!, f);
        const source = () => { const c = this.#drawn!.rows.flat().find(x => x.n === f.dataset.n)!; return (c.in === true ? c.t : c.in) ?? ''; };
        f.addEventListener('focus', () => { if (f.type !== 'checkbox' && !this.#wrong.has(f.dataset.n!)) { f.value = source(); f.select(); } });
        f.addEventListener('blur', () => { if (this.#timer !== undefined) this.#typed(f); void this.#busy.catch(() => {}).then(() => { if (!this.#wrong.has(f.dataset.n!) && this.#root.activeElement !== f && f.type !== 'checkbox') f.value = this.#drawn!.rows.flat().find(x => x.n === f.dataset.n)!.t ?? ''; }); });
        f.addEventListener('input', e => { e.stopPropagation(); clearTimeout(this.#timer); if (f.type === 'checkbox') return this.#typed(f); this.#timer = setTimeout(() => this.#typed(f), 300); });
        f.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); this.#typed(f); } });
      }
    }
    t.append(body);
  }
}
/** What was kept may have been made by anyone. Only what fits is drawn without asking the engine. */
function drawable(d: Drawn): boolean {
  return Array.isArray(d?.rows) && d.rows.length <= ROWS && Array.isArray(d.styles) && !!d.values && typeof d.values === 'object' && !!d.problems && typeof d.problems === 'object'
    && (d.more === undefined || Array.isArray(d.more)) && d.rows.every(r => Array.isArray(r) && r.length <= COLS && r.every(c => !!c && typeof c === 'object' && ['string', 'undefined'].includes(typeof c.t) && (c.in === undefined || c.in === true || typeof c.in === 'string') && (c.in === undefined || typeof c.n === 'string') && (c.n === undefined || typeof c.n === 'string') && (!c.s || !!d.styles[c.s])));
}
if (!customElements.get('tiny-grid')) customElements.define('tiny-grid', TinyGrid);

/** Puts a tiny grid in an element of yours, and settles when it shows something. */
export function createTiny(element: Element, options: TinyOptions): Promise<TinyGrid> { const t = new TinyGrid(), ready = t.start(options); element.append(t); return ready; }

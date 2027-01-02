import { trace } from './trace';
import type { Book, CellRef, Change, Content, JournalEntry, Op, Outline, Range, Request, Transaction } from '../c1';
import { nearestRegion, toBook, type Rows } from './books';
import type { Engine } from './core';
import { GridletError } from './errors';
import { type Files, loadFiles, refuse } from './files';
import type { Host, More, Opening, Saving } from '../files/index';
import { loadForms, passing } from './forms';
import { part } from './parts';
import type { HostActs, HostDialog } from '../script/turns';
import type { Counts, Entry, FormOptions, Kit, Service, Submitted } from '../forms/index';
import { Journal, storageWords } from './journal';
import { COLS, findColumn, findPlace, findSheet, letters, placer, positionOf } from './places';
import { Session, keyOf, reads, tuning, type Result, type Tuning } from './session';
import { localDays, newSeed, toContent, toPlain, type Plain, type Writable } from './values';
import type { Answered, Finished, News, Report, Stage, Status, View } from './view';
import { words } from './words';

export interface Options {
  /** A saved book, rows, or CSV text. Ignored if `keep` finds one on this device. Blank if left out. */
  book?: Book | Rows | string;
  /** False for a book from someone else: its scripts stay off until allowed. */
  trusted?: boolean;
  readOnly?: boolean;
  /** Shows only these cells: `A1:C8`, `Orders!A1:C8`, or the name of a cell, of several, or of a column. The rest is still in the book, so this keeps nothing secret. */
  show?: string;
  /** For a new book. The browser's if left out. A saved book keeps its own. */
  region?: string;
  /** The name of the column holding your own id for each row. */
  rowKey?: string;
  /** The folder where you host gridlet-worker.js, gridlet_core.wasm and gridlet_core.js, on your own site. */
  assetBase?: string;
  /** `js` runs the core as JavaScript even where WebAssembly works, for testing. Needs gridlet_core.js in `assetBase`. */
  engine?: 'js';
  /** Cancels loading. */
  signal?: AbortSignal;
  /** Keep the book on this device under this name, and pick it up from there next time. Nothing is kept if left out. */
  keep?: string;
  /** People may write scripts: there is a Do… button. Buttons that run them work without this. */
  scripts?: boolean;
  /** `professional`: for work. Smaller and quieter; answers, files and what people can do stay the same. Your CSS still wins. */
  style?: 'friendly' | 'professional';
  /** `false` leaves out the line above the sheet, with what is in the cell and the Do… button. */
  line?: boolean;
  /** `false` leaves out the columns' names above them. */
  titles?: boolean;
  /** `false` leaves out the letters above the columns and the numbers beside the rows. */
  addresses?: boolean;
  /** How big the text is, until the person chooses in Do…. Their choice is kept on their device. `false` takes the choice away. */
  textSize?: 'normal' | 'large' | 'largest' | false;
  /** `false` leaves out the window for searching. `search()` works all the same. */
  search?: boolean;
  /** Columns by name that are shown as text beside the sheet, and not in it. People choose others in **Do…**; those are kept in the book. `false` shows none there. */
  beside?: readonly string[] | false;
  /** What else it can do. Each is a file of its own beside the others, fetched when it is first used. */
  extensions?: readonly ('files' | 'excel' | 'forms' | 'questions' | 'survey' | 'starters')[];
  /** Your services, by name: scripts can call them, and forms can send entries to them. */
  services?: Record<string, Service>;
  /** Other sites that scripts may call, as `https://api.example.com`. `ask` asks the person about each. None if left out. */
  sites?: readonly string[] | 'ask';
  /** The form of a sheet, by the sheet's name. Its service, if nothing else needs saying. */
  forms?: Record<string, FormOptions | string>;
  /** Who is signed in. Each person's entries wait apart, and scripts know it as `user()`. */
  user?: string;
  /** Hands a finished file to the person. If left out, the browser downloads it. */
  onFile?: (file: File) => void | Promise<void>;
  /** Makes what people see: the grid, if left out. With `null` there is nothing to see, only the calls below. */
  view?: (() => View) | null;
}
export interface CellChange { sheet: string; /** The row's key, with `rowKey`. */ key?: string; /** Its name, or its letters. */ column: string; before: Plain; after: Plain }
export interface ChangeEvent {
  tx: string; label: string;
  by: Transaction['by'] | 'undo';
  /** Left out for more than 10,000 cells, or after a crash: read what you need. */
  cells?: CellChange[];
}
/** A script opens a dialog. */
export interface DialogEvent extends HostDialog {
  /** Call this before your handler returns to show the dialog yourself. `show` gets it again after every change, and null when it is over. */
  take(show: (d: HostDialog | null) => void): HostActs;
}
export interface Events {
  ready: void;
  change: ChangeEvent;
  select: Range;
  /** At most once a second. The function gives the book. Never where a form only collects. */
  save: () => Promise<Book>;
  /** How many entries are waiting to be sent, or need someone. */
  outbox: Counts;
  dialog: DialogEvent;
  /** Storage or editing changed. */
  status: Status;
  /** Something was left out, or Gridlet has stopped. The message is for the person. */
  problem: { code: 'set_aside' | 'crashed'; message: string };
}
export type RowPlace = { key: string | number; column: string; sheet?: string };
type At<T> = T extends { at: Range } ? Omit<T, 'at'> & { at: Range | string } : T extends { from: Range; to: CellRef } ? Omit<T, 'from' | 'to'> & { from: Range | string; to: CellRef | string } : T;
/** C1's operations, where `at`, and `move`'s `from` and `to`, may also be written like `b2:c9`. */
export type HostOp = At<Op>;

export interface Gridlet {
  /** One cell's value; for a range or a column, the same as `read`. */
  get(place: string): Promise<Plain>;
  /** Rows of values. For a named column, one list of its data rows. */
  read(place: string): Promise<Plain[]>;
  /** Stores values, never read as typed text. A list of rows fills a range of the same shape. */
  set(place: string | RowPlace, value: Writable | readonly (readonly Writable[])[]): Promise<Finished>;
  /** The same as a person typing it. */
  type(place: string, text: string): Promise<Finished>;
  apply(change: { label?: string; ops: readonly HostOp[] }): Promise<Finished>;
  /**
   * Runs a few lines of script once, without keeping them, as one step to undo. Rejects with what is wrong, having changed nothing.
   * With no view (`view: null`) what it tells comes back as `said`, and it may not ask, call or wait.
   */
  run(script: string, options?: { /** The sheet it is about. What is shown if left out. */ sheet?: string; label?: string }): Promise<Finished & { said?: string[] }>;
  /** Adds a ready-made sheet, such as `stock`, as one step to undo, and shows it. An empty book gets it on the sheet it has. `gridlet-starters.js` lists them as `starters`. */
  addStarter(id: string): Promise<Finished & { sheet: string }>;
  undo(): Promise<Finished>;
  redo(): Promise<Finished>;
  /** Shows only the rows for which a formula such as `price > 5 and item contains "tea"` is yes; all again with null. Without `sheet`, in the first one. */
  search(where: string | null, sheet?: string): Promise<Finished>;
  /** Selects cells, such as `b3` or `Orders!a2:c2`, and brings them into view. */
  select(place: string): Promise<void>;
  on<K extends keyof Events>(event: K, f: (e: Events[K]) => void): () => void;
  /** The same kinds of book as the `book` option. */
  load(book: Book | Rows | string, options?: { trusted?: boolean }): Promise<Finished>;
  save(): Promise<Book>;
  /** Replaces the book with a Gridlet, CSV or Excel file, and says what couldn't come along. Excel files need the `excel` extension. */
  openFile(file: Blob, options?: Opening): Promise<Report & More>;
  /** The book as a file: `excel`, if `as` is left out, which needs that extension. `csv` holds one sheet. */
  saveFile(options?: Saving): Promise<Report & More & { file: File }>;
  /** Shows a sheet's form at a row, counting from 1, or at a new one. Needs the `forms` extension, as do the next two. */
  openForm(sheet: string, row?: number): Promise<void>;
  /** Checks whole rows, such as `Orders!2:4`, and saves them to be sent as one entry. If something is wrong, says what, and saves nothing. Rows count from 1. */
  submit(rows: string): Promise<Submitted>;
  readonly outbox: OutboxCalls;
  /** Moves editing here from another tab. */
  takeOver(): Promise<void>;
  readonly status: Status;
  /** How formulas are worked out: `js` where the browser or the page forbids WebAssembly. The answers are the same, but come later. */
  readonly engine: Engine;
  /** Finishes pending changes, then frees everything. Safe at any time, and more than once. */
  destroy(): Promise<void>;
}
/** What was handed in and hasn't gone yet, and lately has. */
export interface OutboxCalls {
  list(): Promise<Pick<Entry, 'id' | 'form' | 'service' | 'state' | 'savedAt' | 'tries' | 'problems' | 'message'>[]>;
  /** Tries everything now. Call it when someone has signed in again. */
  send(): Promise<void>;
  /** Says that there is no connection, or that there is one again, where the browser can't know. */
  hold(on: boolean): Promise<void>;
  /** Takes an entry back. False once an attempt has been made to send it: the service may have it. */
  remove(id: string): Promise<boolean>;
  /** Forgets this person's entries. Gives how many haven't been sent; then nothing is forgotten, unless `anyway`. */
  signOut(options?: { anyway?: boolean }): Promise<number>;
}
/** `destroy` works before the grid is ready too; the promise then rejects with `destroyed`. */
export type Starting = Promise<Gridlet> & { destroy(): Promise<void> };

/** The view used when the host names none. The package's entry sets it, so that the bridge doesn't depend on the grid. */
export const defaults: { view?: (options: Options) => View } = {};

/** `grid-let` elements made here, which mustn't start themselves. */
export const managed = new WeakSet<Element>();
const inUse = new WeakSet<Element>();

export function createGridlet(element: Element, options: Options = {}, tune: Partial<Tuning> = {}): Starting {
  const grid = new Grid(element, options, { ...tuning, ...tune });
  const starting = grid.start() as Starting;
  starting.destroy = () => { starting.catch(() => {}); return grid.destroy(); }; // the caller knows; not an unhandled error
  return starting;
}

class Grid implements Gridlet {
  #session: Session | null = null;
  #journal: Journal | null = null;
  #view: View | null = null;
  #host: HTMLElement | null = null;
  #ends = new AbortController();
  #gone: Promise<void> | null = null;
  #ready = false;
  #listeners = new Map<keyof Events, Set<(e: never) => void>>();
  #events: Promise<void> = Promise.resolve();
  #kit: Promise<Kit> | null = null;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #lastSave = -Infinity;
  #txs = 0;
  readonly #mark = newSeed().toString(36);

  constructor(private element: Element, private options: Options, private tune: Tuning) {}

  async start(): Promise<Gridlet> {
    const { options } = this, { signal } = options;
    const cancelled = () => new GridletError('cancelled', words.cancelled, { cause: signal!.reason });
    const check = () => {
      if (signal?.aborted) throw cancelled();
      if (this.#gone) throw new GridletError('destroyed', words.destroyed);
    };
    const onabort = () => this.#ends.abort(cancelled());
    signal?.addEventListener('abort', onabort);
    try {
      check();
      const ended = new Promise<never>((_, no) => this.#ends.signal.addEventListener('abort', () => no(this.#ends.signal.reason as Error)));
      ended.catch(() => {});
      const csv = typeof options.book === 'string' ? options.book : null; let book = toBook(csv === null ? options.book as Book | Rows | undefined : undefined, this.#region());
      const journal = this.#journal = new Journal(this.#collects ? null : options.keep ?? null);
      await Promise.race([journal.open(), ended]);
      check();
      if (!journal.base) {
        if (csv !== null) { book = await Promise.race([this.#csv(csv), ended]); check(); }
        if (journal.editing) void journal.replace(book, options.trusted ?? true);
        else { journal.base = book; journal.trusted = options.trusted ?? true; }
      }
      const session = this.#session = new Session(this.#files(), journal, {
        shown: v => this.#view?.show(v),
        changed: (...a) => this.#changed(...a),
        outline: () => this.#tell({ news: 'outline' }),
        restarted: () => this.#tell({ news: 'restarted', message: words.restarted }),
        problem: (code, message) => { this.#emit('problem', { code, message }); this.#tell({ news: 'problem', code, message }); },
        pause: (pause, wants) => { if (this.#alone) this.#alone(pause, wants as { want: string; text?: string }); else this.#tell({ news: 'pause', pause, wants }); },
      }, options.rowKey, { ...this.tune, only: options.engine, scripts: options.scripts, user: options.user, questions: this.#has('questions') });
      const status = () => { this.#emit('status', this.status); this.#tell({ news: 'status', status: this.status }); };
      journal.onstatus = status;
      journal.onlost = () => { status(); void session.reopen(() => journal.reread()); };
      await Promise.race([session.started, ended]);
      check();
      await Promise.race([this.#mount(), ended]);
      check();
      this.#ready = true;
      this.#emit('ready', undefined);
      if (this.#has('forms')) this.#forms().catch(reportError); // entries from last time may be waiting
      return this;
    } catch (e) {
      if (!this.#gone) await this.destroy();
      throw e;
    } finally { signal?.removeEventListener('abort', onabort); }
  }
  #files(): string {
    const base = new URL(this.options.assetBase ?? new URL('.', import.meta.url).href, document.baseURI).href;
    return base.endsWith('/') ? base : base + '/';
  }
  async #mount() {
    const make = this.options.view === undefined ? defaults.view : this.options.view;
    if (!make) return;
    let el = this.element as HTMLElement;
    if (el.localName !== 'grid-let' || inUse.has(el)) { // so that a host's `grid-let { … }` CSS works in any element
      el = document.createElement('grid-let'); managed.add(el);
      this.element.append(el);
      this.#host = el;
    }
    inUse.add(el);
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    root.replaceChildren();
    const session = this.#session!;
    const stage: Stage = {
      ask: async r => this.#answered(await (r.ask === 'load' ? this.#load(r.book, r.trusted) : this.#send(r, 'user'))),
      select: at => this.#emit('select', at),
      outline: () => session.outline(),
      rows: sheet => session.rows(sheet),
      status: () => this.status,
      ...(this.#has('forms') ? { forms: () => this.#forms() } : {}),
      dialog: (d, acts) => { let show: ((d: HostDialog | null) => void) | undefined; this.#emit('dialog', { ...d, take: f => { show = f; return acts; } }); return show; },
      takeOver: () => this.takeOver(),
      reach: { services: this.options.services ?? {}, sites: this.options.sites ?? [] },
      windows: () => part<typeof import('../script/windows')>(this.#files(), 'gridlet-windows.js'),
      ...(this.#has('starters') ? { starters: () => this.#starters(), addStarter: id => this.addStarter(id) } : {}),
      ...(this.options.search !== false ? { search: () => part<typeof import('../menu/search')>(this.#files(), 'gridlet-search.js') } : {}),
      ...(this.options.beside !== false ? { beside: { load: () => part<typeof import('../beside/index')>(this.#files(), 'gridlet-beside.js'), ...(this.options.beside ? { columns: this.options.beside } : {}) } } : {}),
      ...(this.options.scripts ? { writer: () => part<typeof import('../script/writer')>(this.#files(), 'gridlet-writer.js') } : {}),
      ...(this.#has('files') || this.#has('excel') || this.#has('survey') ? { files: {
        own: this.#has('files'), host: this.#filing(), load: () => this.#fileKit(),
        give: async (file: File) => { if (this.options.onFile) await this.options.onFile(file); else (await this.#fileKit()).download(file); },
      } } : {}),
    };
    this.#view = make(this.options);
    await this.#view.mount(root, stage);
  }

  // ---- asking

  #send(r: Request, by: 'user' | 'api', pass = false): Promise<Result> {
    if (this.#gone && !pass) return Promise.reject(new GridletError('destroyed', words.destroyed));
    // Choosing what to look at changes nothing that was written.
    if (this.options.readOnly && !reads.has(r.ask) && r.ask !== 'filter_by' && r.ask !== 'find_by') return Promise.reject(new GridletError('read_only', words.hostReadOnly));
    const answer = this.#session!.ask(r, by, pass);
    // An empty handler only looks for mistakes, and whoever asked is told of them.
    if (r.ask === 'run' && r.handler && r.source === undefined) answer.catch(async e => {
      if (!(e instanceof GridletError) || !/^Line \d/m.test(e.message)) return;
      const book = await this.#session!.ask({ ask: 'save' }, 'api').then(x => x.done.book, () => null), text = trace(e, book?.scripts ?? [], r.script, r.handler);
      if (text) console.error(text);
    });
    return answer;
  }
  #finished = ({ done, saved }: Result): Finished => ({ ...(done.tx === undefined ? {} : { tx: done.tx }), saved });

  #answered = ({ done, saved }: Result): Answered => { const { say, ...rest } = done; return { ...rest, saved }; };

  /** Finds a place and sends what `f` makes of it, with nothing in between. */
  async #placed(f: (book: Outline) => Request | Promise<Request>): Promise<Result> {
    if (this.#gone) throw new GridletError('destroyed', words.destroyed);
    const { answer } = await this.#session!.exclusive(async () => {
      const request = await f(await this.#session!.known());
      const answer = this.#send(request, 'api', true);
      answer.catch(() => {}); // reported below
      return { answer }; // wrapped, so that `exclusive` doesn't wait for it
    });
    return answer;
  }
  #tx(ops: Op[], label = '', by: 'user' | 'api' = 'api'): Request {
    // The mark keeps ids apart after a reload and between tabs.
    return { ask: 'apply', tx: { id: `h${this.#mark}-${++this.#txs}`, by, label, ops, now: localDays(new Date()), seed: newSeed() } };
  }

  /** Answers a script when there is nobody to ask. */
  #alone: ((pause: string, wants: { want: string; text?: string }) => void) | null = null;
  async run(script: string, { sheet, label = words.script }: { sheet?: string; label?: string } = {}): Promise<Finished & { said?: string[] }> {
    const outline = await this.#session!.known(), on = sheet === undefined ? null : outline.sheets.find(s => s.name.toLowerCase() === sheet.toLowerCase());
    if (on === undefined) throw new GridletError('unknown', words.noSheet(sheet!));
    const request: Request = { ask: 'run', script: '', handler: 'click of [ ]', source: `on click of [ ]\n${script}\nend`, ...(on ? { at: { sheet: on.id, row: 0, col: 0 } } : {}) };
    const go = () => this.#send(request, 'user').then(this.#answered);
    // The line that we put above it isn't theirs.
    const theirs = (e: unknown) => { throw e instanceof GridletError ? new GridletError(e.code, e.message.replace(/^Line (\d+)/gm, (_, n: string) => `Line ${Math.max(1, +n - 1)}`), { cause: e }) : e; };
    if (this.#view?.run) return this.#view.run(go, label).then(({ tx, saved }) => ({ ...(tx === undefined ? {} : { tx }), saved }), theirs);
    const done = this.#turn.catch(() => {}).then(async () => {
      const said: string[] = []; let asked = '';
      this.#alone = (pause, w) => {
        if (w.want === 'note' || w.want === 'tell') said.push(w.text ?? '');
        if (w.want === 'tell') void this.#send({ ask: 'answer', pause, value: { t: 'blank' } }, 'user', true).catch(() => {});
        else if (['ask', 'dialog', 'call', 'submit', 'wait'].includes(w.want)) { asked = w.want; void this.#send({ ask: 'stop' }, 'user', true).catch(() => {}); }
      };
      try { const { tx, saved } = await go(); return { ...(tx === undefined ? {} : { tx }), saved, said }; }
      catch (e) { if (asked) throw new GridletError('needs_view', words.needsView(asked)); return theirs(e); }
      finally { this.#alone = null; }
    });
    this.#turn = done; return done;
  }
  #turn: Promise<unknown> = Promise.resolve();

  async get(place: string): Promise<Plain> {
    let one = false;
    const values = await this.#values(place, p => { one = p; });
    return one ? (values[0] as Plain[])[0]! : values as Plain;
  }
  read(place: string): Promise<Plain[]> { return this.#values(place); }
  async #values(text: string, note?: (one: boolean) => void): Promise<Plain[]> {
    let column = false, skip = 0;
    const { done } = await this.#placed(book => {
      const p = findPlace(book, text);
      if (p.is === 'cells') { note?.(p.one); return { ask: 'read', at: p.at }; }
      column = true; skip = p.sheet.headings;
      return { ask: 'read', at: { sheet: p.sheet.id, row: 0, col: p.col, rows: null, cols: 1 } };
    });
    const rows = done.values ?? [];
    return column ? rows.slice(skip).map(r => toPlain(r[0]!)) : rows.map(r => r.map(toPlain));
  }

  async set(place: string | RowPlace, value: Writable | readonly (readonly Writable[])[]): Promise<Finished> {
    const cells: Content[][] = Array.isArray(value) ? value.map((r: readonly Writable[]) => r.map(toContent)) : [[toContent(value as Writable)]];
    return this.#finished(await this.#placed(async book => {
      if (typeof place !== 'string') return this.#tx([{ op: 'set', at: await this.#row(book, place), cells }]);
      const p = findPlace(book, place);
      if (p.is === 'column' || p.at.rows === null || p.at.cols === null) throw new GridletError('bad_range', words.limited);
      if (!p.one && !Array.isArray(value)) throw new GridletError('bad_range', words.oneCell);
      return this.#tx([{ op: 'set', at: p.at, cells }]);
    }));
  }
  /** Reads the key column as it is now, because rows may have moved or been typed over. */
  async #row(book: Outline, { key, column, sheet: name }: RowPlace): Promise<Range> {
    const rowKey = this.options.rowKey, none = () => new GridletError('no_key', words.noKeyColumn);
    if (rowKey === undefined) throw none();
    const sheet = name === undefined ? book.sheets.find(s => findColumn(s, rowKey) >= 0) : findSheet(book, name);
    const keys = sheet ? findColumn(sheet, rowKey) : -1;
    if (!sheet || keys < 0) throw none();
    const col = findColumn(sheet, column);
    if (col < 0) throw new GridletError('unknown', words.noColumn(column));
    const { done } = await this.#send({ ask: 'read', at: { sheet: sheet.id, row: 0, col: keys, rows: null, cols: 1 } }, 'api', true);
    const want = String(key), values = done.values ?? [];
    let row = -1;
    for (let i = sheet.headings; i < values.length; i++) if (keyOf(values[i]![0]) === want) {
      if (row >= 0) throw new GridletError('bad_value', words.twoKeys(want)); // better than changing the wrong record
      row = i;
    }
    if (row < 0) throw new GridletError('unknown', words.noKey(want));
    return { sheet: sheet.id, row, col, rows: 1, cols: 1 };
  }

  async type(place: string, text: string): Promise<Finished> {
    return this.#finished(await this.#placed(book => ({ ask: 'type', at: this.#cell(book, place), text })));
  }
  #cell(book: Outline, place: string): CellRef {
    const p = findPlace(book, place);
    if (p.is !== 'cells' || !p.one) throw new GridletError('bad_range', words.oneCell);
    return { sheet: p.at.sheet, row: p.at.row, col: p.at.col };
  }
  async apply({ label, ops }: { label?: string; ops: readonly HostOp[] }): Promise<Finished> {
    return this.#finished(await this.#placed(book => {
      const range = (text: string): Range => {
        const p = findPlace(book, text);
        return p.is === 'cells' ? p.at : { sheet: p.sheet.id, row: 0, col: p.col, rows: null, cols: 1 };
      };
      return this.#tx(ops.map(op => {
        const o: Record<string, unknown> = { ...op };
        if (typeof o.at === 'string') o.at = range(o.at);
        if (op.op === 'move') {
          if (typeof o.from === 'string') o.from = range(o.from);
          if (typeof o.to === 'string') o.to = this.#cell(book, o.to);
        }
        return o as Op;
      }), label);
    }));
  }
  async search(where: string | null, sheet?: string): Promise<Finished> {
    const { sheets } = (await this.#send({ ask: 'outline' }, 'api')).done.outline!, s = sheet === undefined ? sheets[0]! : sheets.find(s => s.name.toLowerCase() === sheet.toLowerCase()); if (!s) throw new GridletError('unknown', `There is no sheet called "${sheet}".`);
    return this.#finished(await this.#send({ ask: 'find_by', sheet: s.id, src: where?.trim() ? { text: where.trim().replace(/^=/, ''), dialect: 'patter' } : null }, 'api'));
  }
  #starters() { return part<typeof import('../starters/index')>(this.#files(), 'gridlet-starters.js'); }
  async addStarter(id: string): Promise<Finished & { sheet: string }> {
    const { plan } = await this.#starters(), p = plan(await this.save(), id, Math.floor(localDays(new Date()))); if (!p) throw new GridletError('unknown', words.noStarter(id));
    const done = await this.apply(p); await this.#view?.go?.(p.sheet); return { ...done, sheet: p.name };
  }
  async select(place: string) {
    const p = findPlace(await this.#session!.outline(), place);
    await this.#view?.point?.(p.is === 'cells' ? p.at : { sheet: p.sheet.id, row: 0, col: p.col, rows: null, cols: 1 });
  }
  async undo(): Promise<Finished> { return this.#finished(await this.#send({ ask: 'undo' }, 'api')); }
  async redo(): Promise<Finished> { return this.#finished(await this.#send({ ask: 'redo' }, 'api')); }

  async load(book: Book | Rows | string, { trusted = true }: { trusted?: boolean } = {}): Promise<Finished> {
    return this.#finished(await this.#load(typeof book === 'string' ? await this.#csv(book) : toBook(book, this.#region()), trusted));
  }
  /** Allowed with `readOnly`: that is about people, and this is the host. */
  #load(book: Book, trusted: boolean): Promise<Result> {
    if (this.#gone) return Promise.reject(new GridletError('destroyed', words.destroyed));
    return this.#session!.replace(book, trusted).then(r => { if (this.#clean) { this.#clean = book; this.#since = []; } return r; });
  }
  async openFile(file: Blob, options: Opening = {}): Promise<Report & More> { this.#alive(); return (await this.#fileKit()).open(this.#filing(), file, { name: file instanceof File ? file.name : '', ...options }); }
  async saveFile(options?: Saving): Promise<Report & More & { file: File }> { this.#alive(); return (await this.#fileKit()).save(this.#filing(), options); }
  #alive() { if (this.#gone) throw new GridletError('destroyed', words.destroyed); }
  /** Questions are part of forms, so they bring those too, and SurveyJS forms bring both. */
  #has(e: NonNullable<Options['extensions']>[number]) { const all = this.options.extensions; return !!all?.includes(e) || e === 'forms' && !!all?.includes('questions') || (e === 'forms' || e === 'questions') && !!all?.includes('survey'); }
  /** A form that only collects: people share the device, so nothing they type into the book may stay on it. */
  get #collects() { return this.#has('forms') && Object.values(this.options.forms ?? {}).some(f => typeof f !== 'string' && f.mode === 'collect'); }
  /** The book without anyone's entry, and what the host has changed in it since. */
  #clean: Book | null = null;
  #since: Op[][] = [];
  async #fresh() {
    if (this.#clean) {
      await this.#session!.replace(this.#clean, this.#journal!.trusted);
      const all = this.#since; this.#since = []; if (!all.length) return;
      for (const ops of all) await this.#send(this.#tx(ops), 'api').catch((e: Error) => { console.warn(`Gridlet: a change made while someone filled in a form couldn't be kept. ${e.message}`); });
    }
    this.#clean = await this.save(); this.#since = [];
  }
  #region() { return nearestRegion(this.options.region ?? navigator.language); }
  #fileKit(): Promise<Files> { return loadFiles(this.#files()); }
  async #csv(text: string): Promise<Book> { return (await this.#fileKit()).book(text, this.#region(), refuse); }
  #filing(): Host {
    const places = new WeakMap<object, ReturnType<typeof placer>>();
    return {
      files: this.#files(), region: this.#region(), excel: this.#has('excel'), refuse,
      ...(this.#has('survey') ? { survey: () => part<typeof import('../survey/index')>(this.#files(), 'gridlet-survey.js') } : {}),
      load: (book, trusted) => this.#load(book, trusted), save: () => this.save(),
      read: async at => (await this.#send({ ask: 'read', at }, 'api')).done.values ?? [],
      at: (book, sheet, axis, id) => { const s = book.sheets.find(s => s.id === sheet)!, order = axis === 'row' ? s.rowOrder : s.colOrder; let p = places.get(order); if (!p) places.set(order, p = placer(order)); return p.one(id); },
    };
  }
  #forms(): Promise<Kit> {
    if (this.#gone) return Promise.reject(new GridletError('destroyed', words.destroyed));
    if (!this.#has('forms')) return Promise.reject(new GridletError('not_on', words.formsOff));
    const { keep, user = '', services = {}, forms = {} } = this.options, session = this.#session!;
    return this.#kit ??= loadForms(this.#files(), {
      home: keep === undefined ? this.#collects ? 'c:' + location.pathname : passing() : 'k:' + keep, user, services, forms: Object.fromEntries(Object.entries(forms).map(([n, f]) => [n, typeof f === 'string' ? { service: f } : f])),
      ask: async r => this.#answered(await this.#send(r, 'user', r.ask === 'run')),
      still: f => session.exclusive(f),
      change: async (label, f, by = 'api') => {
        await this.#placed(async book => { const ops = await f(book); return ops ? this.#tx(ops, label, by) : { ask: 'outline' }; }); // that changes nothing
      },
      ...(this.#has('questions') ? { questions: () => part<typeof import('../questions/index')>(this.#files(), 'gridlet-questions.js') } : {}),
      fresh: () => this.#fresh(),
      editing: () => this.status.editing,
      counts: c => this.#emit('outbox', c),
      refuse: (code, message) => new GridletError(code, message),
    });
  }
  async openForm(sheet: string, row?: number): Promise<void> { await (await this.#forms()).open(sheet, row === undefined ? undefined : row - 1); }
  async submit(rows: string): Promise<Submitted> {
    const kit = await this.#forms(), p = findPlace(await this.#session!.known(), rows);
    if (p.is !== 'cells' || p.at.cols !== null || p.at.rows === null) throw new GridletError('bad_range', words.someRows);
    const r = await kit.submit(p.at.sheet, p.at.row, p.at.rows);
    return 'problems' in r ? { problems: r.problems.map(x => ({ ...x, row: x.row + 1 })) } : r;
  }
  readonly outbox: OutboxCalls = {
    list: async () => (await (await this.#forms()).outbox.list()).map(({ id, form, service, state, savedAt, tries, problems, message }) => ({ id, form, service, state, savedAt, tries, ...(problems ? { problems } : {}), ...(message ? { message } : {}) })),
    send: async () => (await this.#forms()).outbox.send(),
    hold: async on => (await this.#forms()).outbox.hold(on),
    remove: async id => (await this.#forms()).outbox.remove(id),
    signOut: async ({ anyway } = {}) => (await this.#forms()).outbox.signOut(anyway),
  };
  async save(): Promise<Book> { return (await this.#send({ ask: 'save' }, 'api')).done.book!; }

  // ---- telling

  get engine(): Engine { return this.#session?.engine ?? 'wasm'; }

  get status(): Status {
    const j = this.#journal, storage = j?.storage ?? 'off';
    if (j && !j.editing) return { storage, editing: false, why: 'other_tab', message: words.otherTab };
    if (this.options.readOnly) return { storage, editing: false, why: 'host', message: words.hostReadOnly };
    return { storage, editing: true, message: storageWords[storage] };
  }
  async takeOver(): Promise<void> {
    if (this.#gone) throw new GridletError('destroyed', words.destroyed);
    const j = this.#journal!;
    if (j.editing) return;
    await this.#session!.reopen(() => j.takeOver());
    this.#emit('status', this.status); this.#tell({ news: 'status', status: this.status });
  }
  on<K extends keyof Events>(event: K, f: (e: Events[K]) => void): () => void {
    let set = this.#listeners.get(event);
    if (!set) this.#listeners.set(event, set = new Set());
    const one = (e: Events[K]) => f(e); // the same function may be added twice
    set.add(one);
    if (event === 'ready' && this.#ready) queueMicrotask(() => { if (set.has(one)) one(undefined as Events[K]); });
    return () => { set.delete(one); };
  }
  #emit<K extends keyof Events>(event: K, e: Events[K]) {
    for (const f of [...this.#listeners.get(event) ?? []]) try { (f as (e: Events[K]) => void)(e); } catch (x) { reportError(x); }
  }
  #tell(news: News) { try { this.#view?.tell?.(news); } catch (x) { reportError(x); } }

  #changed(entry: JournalEntry, source: Transaction | undefined, changes: Change[] | undefined, asked: 'user' | 'api') {
    // All but what a form puts in for someone.
    if (this.#clean && asked === 'api' && entry.j === 'do' && !(entry.tx.by === 'user' && entry.tx.id.startsWith('h' + this.#mark))) this.#since.push(entry.tx.ops);
    if (this.#listeners.get('change')?.size) {
      const undo = entry.j !== 'do', by = undo ? 'undo' as const : asked === 'api' ? 'api' as const : entry.tx.by;
      const event: ChangeEvent = { tx: undo ? entry.tx : entry.tx.id, label: source?.label ?? '', by };
      // Names may need a round trip. In a line, so that events keep the order of the changes.
      this.#events = this.#events.then(async () => {
        const session = this.#session!, known = changes?.length ? await session.known().catch(() => null) : null;
        const sheetOf = (c: Change) => known?.sheets.find(s => s.id === c.sheet);
        /** Where a column is. The outline only lists columns with something to say; the rest have moved only if some were added. */
        const place = (c: Change) => { const s = sheetOf(c); return s?.columns.find(x => x.id === c.col)?.at ?? (s?.nextCol === COLS ? c.col : -1); };
        const more = known && (this.options.rowKey !== undefined || changes!.some(c => place(c) < 0)) ? await session.details().catch(() => null) : null;
        if (changes && (known || !changes.length)) event.cells = changes.map(c => {
          const sheet = sheetOf(c), key = more?.keys.get(c.sheet)?.get(c.row), at = place(c);
          const column = sheet?.columns.find(x => x.id === c.col)?.name ?? (sheet ? letters(at < 0 ? positionOf(more?.colOrder.get(c.sheet) ?? [], c.col) : at) : '');
          return { sheet: sheet?.name ?? '', ...(key === undefined ? {} : { key }), column, before: toPlain(c.before), after: toPlain(c.after) };
        });
        this.#emit('change', event);
      });
    }
    if (this.#gone || this.#collects) return; // `destroy` sends the last one
    this.#saveTimer ??= setTimeout(() => {
      this.#saveTimer = undefined; this.#lastSave = performance.now();
      this.#emit('save', () => this.save());
    }, Math.max(0, this.#lastSave + 1000 - performance.now()));
  }

  // ---- the end

  destroy(): Promise<void> {
    if (!this.#gone && this.#ready) try { this.#view?.finish?.(); } catch (x) { reportError(x); }
    return this.#gone ??= (async () => {
      await null; // so that `#gone` is set before anything looks at it
      this.#ends.abort(new GridletError('destroyed', words.destroyed));
      await this.#kit?.then(k => k.destroy(), () => {});
      const waiting = this.#ready;
      let changed = this.#saveTimer !== undefined;
      clearTimeout(this.#saveTimer);
      const stop = this.on('change', () => { changed = true; });
      await this.#session?.close(waiting ? async () => {
        await this.#events;
        if (!changed || this.#collects || !this.#listeners.get('save')?.size) return;
        const { book } = (await this.#session!.ask({ ask: 'save' }, 'api')).done;
        this.#emit('save', async () => book!); // the last chance to keep it
      } : undefined);
      stop();
      if (!this.#session) await this.#journal?.close();
      try { this.#view?.destroy(); } catch (x) { reportError(x); }
      this.#view = null;
      this.#host?.remove();
      if (!this.#host) inUse.delete(this.element);
      this.#listeners.clear();
    })();
  }
}

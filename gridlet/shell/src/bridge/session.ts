import type { Answer, Book, Change, JournalEntry, Op, Outline, Reply, Request, Run, Transaction, Value } from '../c1';
import { GridletError } from './errors';
import { foldable, type Journal, type Numbered, type Outcome } from './journal';
import { bringsScripts, type Engine } from './core';
import { Link } from './link';
import { Shown } from './shown';
import type { RowFacts } from './view';
import { words } from './words';

type Done = Extract<Reply, { say: 'done' }>;
export interface Result { done: Done; saved: boolean }
/** What only the whole book tells, by sheet. With `rowKey`, `keys` holds each row id's key. */
export interface Details { keys: Map<string, Map<number, string>>; colOrder: Map<string, Run[]> }
export interface Hooks {
  shown(v: Shown): void;
  changed(entry: JournalEntry, source: Transaction | undefined, changes: Change[] | undefined, asked: 'user' | 'api'): void;
  outline(): void;
  restarted(): void;
  problem(code: 'set_aside' | 'crashed', message: string): void;
  pause(pause: string, wants: unknown): void;
}
export interface Tuning { /** Move the base forward when this many entries can go. */ foldAt: number; /** This many ms after a change. */ foldWait: number; /** A core that ignores `stop` this long is ended. */ stopWait: number; /** The `engine` option. */ only?: 'js'; /** People may write scripts. */ scripts?: boolean; /** Who is signed in. */ user?: string; /** Checks that depend on other cells count. */ questions?: boolean }
export const tuning: Tuning = { foldAt: 200, foldWait: 1000, stopWait: 2000 };

interface Waiting {
  request: Request; by: 'user' | 'api';
  /** Goes ahead even while `exclusive` holds others back. */
  pass: boolean;
  /** How often it was the first unanswered request when the core crashed. */
  tries: number;
  row?: Numbered; outcome?: Promise<Outcome>;
  ok(r: Result): void; no(e: Error): void;
  /** The core has answered, though the answer may still wait for the device. */
  settled: Promise<void>; settle(): void;
}
type Loaded = { link: Link } | { refused: string } | { crashed: string } | { error: GridletError };

/** Requests that change nothing in the book. */
export const reads: ReadonlySet<Request['ask']> = new Set(['window', 'read', 'save', 'stop', 'outline', 'source', 'summary', 'edge', 'text_of', 'check', 'find_rows']);
const onceOnly = new Set<Request['ask']>(['run', 'answer', 'load']); // may already have done something outside the book
const MOST_FALLS = 8;

/** True if the operation can't change an outline. */
const small = (op: Op) => op.op === 'set' || ((op.op === 'clear' || op.op === 'style') && op.at.rows !== null && op.at.cols !== null);
/** True if the request can change what a name or an address means. */
const moves = (r: Request) => r.ask === 'apply' ? !r.tx.ops.every(small) : ['undo', 'redo', 'run', 'answer', 'load', 'sort_by'].includes(r.ask);

/**
 * One book, through as many workers as it takes. Sends requests in order, writes the journal before passing on a `done`,
 * and after a crash starts another worker from the journal and asks again for whatever had not been journalled.
 */
export class Session {
  engine: Engine = 'wasm';
  #link: Link | null = null;
  /** Workers that aren't the live one: starting, testing or folding. */
  #side = new Set<Link>();
  #n = 0;
  #waiting = new Map<number, Waiting>();
  #queue: Waiting[] = [];
  /** Journalled when the core crashed, so done once the journal has been read back. */
  #recovered: Waiting[] = [];
  #held = false;
  #turn: Promise<unknown> = Promise.resolve();
  #open = new Set<Promise<unknown>>();
  #window: { request: Request; tries: number } | null = null;
  #shown: Shown | null = null;
  #known: Promise<Outline> | null = null;
  #details: Promise<Details> | null = null;
  /** The core crashed, and nobody has been told anything about it yet. */
  #fell = false;
  #falls = 0;
  #run = 0;
  #stopping: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  #foldTimer: ReturnType<typeof setTimeout> | undefined;
  #folding = false;
  #closing = false;
  #dead: GridletError | null = null;
  #up!: { ok(): void; no(e: Error): void };
  readonly started: Promise<void>;

  constructor(private files: string, readonly journal: Journal, private hooks: Hooks, private rowKey: string | undefined, private tune: Tuning) {
    this.started = new Promise((ok, no) => { this.#up = { ok, no }; });
    this.started.catch(() => {});
    void this.#start();
  }

  // ---- asking

  ask(request: Request, by: 'user' | 'api' = 'user', pass = false): Promise<Result> {
    const no = this.#closing ? new GridletError('destroyed', words.destroyed) : this.#dead
      ?? (!this.journal.editing && !reads.has(request.ask) ? new GridletError('read_only', words.otherTab) : null);
    if (no) return Promise.reject(no);
    if (request.ask === 'window') this.#window = { request, tries: 0 };
    if (request.ask === 'stop') this.#stop();
    const [w, answer] = this.#make(request, by, pass || reads.has(request.ask) || request.ask === 'answer'); // a script that others wait for waits for it
    this.#queue.push(w);
    this.#drain();
    return answer;
  }
  #make(request: Request, by: 'user' | 'api', pass: boolean): [Waiting, Promise<Result>] {
    let ok!: Waiting['ok'], no!: Waiting['no'], settle!: () => void;
    const answer = new Promise<Result>((a, b) => { ok = a; no = b; }), settled = new Promise<void>(r => { settle = r; });
    this.#open.add(answer);
    const over = () => { this.#open.delete(answer); settle(); };
    answer.then(over, over);
    return [{ request, by, pass, tries: 0, ok, no, settled, settle }, answer];
  }
  #drain() {
    if (!this.#link) return;
    const later: Waiting[] = [];
    for (const w of this.#queue) {
      if (this.#held && !w.pass) { later.push(w); continue; }
      this.#waiting.set(++this.#n, w);
      this.#link.send({ n: this.#n, request: w.request });
    }
    this.#queue = later;
  }

  /**
   * Holds back other changes while `f` finds a place and sends something to it, so the place can't move in between. `f` must
   * pass `true` as the third input of `ask`, and shouldn't wait for the answer to its change.
   */
  exclusive<T>(f: () => Promise<T>): Promise<T> {
    const run = this.#turn.then(async () => {
      for (const w of this.#queue) w.pass = true; // they were first
      this.#held = true;
      try {
        for (const w of [...this.#waiting.values(), ...this.#queue, ...this.#recovered]) if (moves(w.request)) await w.settled;
        return await f();
      } finally { this.#held = false; this.#drain(); }
    });
    this.#turn = run.catch(() => {});
    return run;
  }

  #opening(book: Book, journal: JournalEntry[], trusted: boolean): Request {
    const { user, questions } = this.tune;
    return { ask: 'load', book, journal, trusted, ...(user ? { user } : {}), ...(questions ? { questions } : {}) };
  }
  /** Replaces the book. If it can't be opened, the old one stays. */
  replace(book: Book, trusted: boolean): Promise<Result> {
    return this.exclusive(async () => {
      for (const w of this.#waiting.values()) await w.settled;
      return this.ask(this.#opening(book, [], trusted), 'api', true);
    });
  }

  /** Asks for the outline as it is now. */
  outline(): Promise<Outline> {
    const k = this.#known = this.ask({ ask: 'outline' }, 'api').then(r => r.done.outline!);
    k.catch(() => { if (this.#known === k) this.#known = null; });
    return k;
  }
  /** An outline whose names and addresses are right. How far the data goes may be out of date. */
  known(): Promise<Outline> { return this.#known ?? this.outline(); }
  /** What only `rowKey` needs. There is no lighter request than `save`, so they are asked for only when needed, and kept until they change. */
  details(): Promise<Details> {
    if (this.#details) return this.#details;
    const k = this.#details = this.ask({ ask: 'save' }, 'api').then(r => this.#learn(r.done.book!));
    k.catch(() => { if (this.#details === k) this.#details = null; });
    return k;
  }
  async rows(sheet: string): Promise<RowFacts> {
    const s = (await this.known()).sheets.find(s => s.id === sheet);
    return { hidden: s?.hidden ?? [], heights: s?.heights.map(({ at, px }) => ({ row: at, px })) ?? [] };
  }
  #learn(book: Book): Details {
    const keys: Details['keys'] = new Map(), want = this.rowKey?.toLowerCase();
    if (want !== undefined) for (const s of book.sheets) {
      const col = s.columns.find(c => c.name?.toLowerCase() === want)?.id;
      if (col === undefined) continue;
      const m = new Map<number, string>();
      for (const c of s.cells) if (c.col === col) {
        const key = keyOf(c.content?.t === 'formula' ? c.last : c.content);
        if (key !== null) m.set(c.row, key);
      }
      keys.set(s.id, m);
    }
    return { keys, colOrder: new Map(book.sheets.map(s => [s.id, s.colOrder])) };
  }
  #remember(changes: Change[] | undefined) {
    if (this.rowKey === undefined || !this.#details) return;
    if (!changes) { this.#details = null; return; }
    const want = this.rowKey.toLowerCase();
    void Promise.all([this.known(), this.#details]).then(([outline, { keys }]) => {
      for (const s of outline.sheets) {
        const col = s.columns.find(c => c.name?.toLowerCase() === want)?.id, m = keys.get(s.id);
        if (m) for (const c of changes) if (c.sheet === s.id && c.col === col) {
          const key = keyOf(c.after);
          if (key === null) m.delete(c.row); else m.set(c.row, key);
        }
      }
    }, () => {});
  }

  // ---- answers

  #receive({ n, reply }: Answer, buffer?: ArrayBuffer) {
    // C1 doesn't say whether a journal message carries the `n` it belongs to, so both ways work.
    const w = n !== null ? this.#waiting.get(n) : undefined;
    switch (reply.say) {
      case 'view': {
        const before = this.#shown;
        this.#shown = new Shown(reply, buffer!);
        quietly(() => this.hooks.shown(this.#shown!));
        if (before) this.#link?.used(before.buffer);
        return;
      }
      case 'journal': {
        const { row, outcome } = this.journal.add(reply.entry), owner = w ?? [...this.#waiting.values()].find(x => !reads.has(x.request.ask) && !x.row);
        if (owner) { owner.row = row; owner.outcome = outcome; }
        const tx = this.#source(reply.entry);
        if (!tx?.ops.every(small)) this.#forget();
        return quietly(() => this.hooks.outline());
      }
      case 'pause': return this.hooks.pause(reply.pause, reply.wants);
      case 'refused':
        if (!w) return;
        this.#waiting.delete(n!);
        return w.no(new GridletError(reply.why, reply.message));
      case 'done':
        if (!w) return;
        this.#waiting.delete(n!);
        if (w.request.ask !== 'window') this.#falls = 0;
        if (w.request.ask === 'load') {
          w.outcome = this.journal.replace(w.request.book, w.request.trusted);
          this.#renewed();
          // The new book has no window yet. If the sheet has gone, the screen will ask for another.
          if (this.#window) this.ask(this.#window.request).catch(() => {});
        }
        this.#calm();
        return void this.#finish(w, reply);
    }
  }
  #forget() { this.#known = this.#details = null; }
  /** The journal is another one now, or has lost something. */
  #renewed() {
    this.#forget();
    quietly(() => this.hooks.outline());
  }
  #problem(code: 'set_aside' | 'crashed', message: string) { this.#fell = false; this.hooks.problem(code, message); }
  #source(e: JournalEntry): Transaction | undefined {
    if (e.j === 'do') return e.tx;
    const made = this.journal.entries.findLast(r => r.entry.j === 'do' && r.entry.tx.id === e.tx)?.entry;
    return made?.j === 'do' ? made.tx : undefined;
  }
  async #finish(w: Waiting, done: Done) {
    if (w.row) this.#remember(done.changes);
    w.settle();
    const source = w.row && this.#source(w.row.entry); // before waiting: the base may move
    const outcome = await w.outcome;
    if (outcome === 'taken') return w.no(new GridletError('read_only', words.tookOver));
    w.ok({ done, saved: outcome ? outcome === 'saved' : this.journal.storage === 'kept' });
    if (!w.row) return;
    this.hooks.changed(w.row.entry, source, done.changes, w.by);
    this.#foldSoon();
  }

  // ---- starting, and starting again

  #stop() {
    if (!this.#link) { this.#stopped = true; for (const l of this.#side) l.die(words.stopped); return; }
    this.#stopping ??= setTimeout(() => { this.#stopping = undefined; this.#stopped = true; this.#link?.die(words.stopped); }, this.tune.stopWait);
  }
  #calm() { clearTimeout(this.#stopping); this.#stopping = undefined; }

  #crashed() {
    this.#link = null;
    this.#fell = !this.#stopped;
    this.#calm();
    const waiting = [...this.#waiting.values()], again: Waiting[] = [];
    this.#waiting.clear();
    if (++this.#falls > MOST_FALLS) { this.#queue.unshift(...waiting); return this.#die(new GridletError('crashed', words.gone)); }
    // A core works in order, so the first unanswered request is the one it was busy with.
    let suspect: Numbered | undefined;
    waiting.forEach((w, i) => {
      if (w.row) { if (i === 0) suspect = w.row; this.#recovered.push(w); }
      // A script may have been running while others were asked for, and must not start again by itself.
      else if ((i > 0 && !onceOnly.has(w.request.ask)) || !this.#blame(w)) { w.pass = true; again.push(w); }
    });
    this.#stopped = false;
    this.#queue.unshift(...again);
    void this.#start(suspect);
  }
  /** Counts a crash against a request. True if it won't be asked again. */
  #blame(w: Waiting): boolean {
    const { ask } = w.request;
    w.tries++;
    if (ask === 'window' && this.#window?.request === w.request) this.#window.tries = w.tries;
    if (this.#stopped && ask !== 'window') { w.no(new GridletError('stopped', words.stopped)); return true; }
    if (onceOnly.has(ask)) { w.no(new GridletError('crashed', words.notRepeated)); return true; }
    if (w.tries < 2) return false;
    if (this.#window?.request === w.request) this.#window = null;
    w.no(new GridletError('crashed', words.requestDropped));
    this.#problem('set_aside', words.requestDropped);
    return true;
  }

  /** Loads the journal into a new worker. `suspect` was in hand at the last crash, so one more is its second. */
  async #start(suspect?: Numbered) {
    const run = ++this.#run, over = () => run !== this.#run || this.#closing;
    let crashes = 0, lost = 0, aside = 0;
    for (;;) {
      const { base, trusted, entries } = this.journal;
      const got = await this.#load(base!, trusted, entries);
      if (over()) { if ('link' in got) got.link.kill(); return; }
      if ('link' in got) { this.#side.delete(got.link); return this.#adopt(got.link); }
      if ('error' in got) {
        // While someone is working, the network may be away for a moment.
        if (got.error.code !== 'no_files' || !this.#starts || ++lost > 5) return this.#die(got.error);
        await new Promise(r => setTimeout(r, 1000));
        if (over()) return;
        continue;
      }
      let bad: Numbered[];
      if (suspect) { bad = [suspect]; suspect = undefined; }
      else {
        if ('crashed' in got && ++crashes === 1) continue;
        const at = await this.#probe();
        if (over()) return;
        if (at === 'base') return this.#die(new GridletError('bad_book', 'refused' in got ? got.refused : words.badBook));
        if (at === 'none') { if (crashes > 4) return this.#die(new GridletError('crashed', words.gone)); crashes++; continue; }
        // Each one left out can make later ones impossible. Don't test a long journal over and over.
        const now = this.journal.entries, i = now.indexOf(at); // the base may have moved meanwhile
        bad = ++aside > 8 && i >= 0 ? now.slice(i) : [at];
      }
      crashes = 0;
      const tx = this.#source(bad[0]!.entry);
      void this.journal.setAside(bad);
      this.#renewed();
      this.#problem('set_aside', bad.length > 1 ? words.setAsideRest(bad.length) : words.setAside(tx?.label ?? ''));
    }
  }
  #starts = 0;
  #adopt(link: Link) {
    this.#link = link; this.engine = link.engine;
    if (!this.#starts++) this.#renewed();
    link.onanswer = (a, b) => this.#receive(a, b);
    link.oncrash = () => this.#crashed();
    if (this.#window && !this.#queue.some(w => w.request === this.#window!.request)) {
      const [w, answer] = this.#make(this.#window.request, 'user', true);
      w.tries = this.#window.tries;
      answer.catch(() => {});
      this.#queue.unshift(w);
    }
    const recovered = this.#recovered; this.#recovered = [];
    for (const w of recovered) {
      if (this.journal.entries.includes(w.row!)) void this.#finish(w, { say: 'done', tx: idOf(w.row!.entry) });
      else w.no(new GridletError('crashed', words.requestDropped));
    }
    this.#drain();
    this.#up.ok();
    if (this.#fell) { this.#fell = false; quietly(() => this.hooks.restarted()); }
  }
  async #load(base: Book, trusted: boolean, rows: readonly Numbered[]): Promise<Loaded> {
    let link: Link;
    try { link = new Link(this.files, this.tune.only, bringsScripts(this.#opening(base, rows.map(r => r.entry), trusted)) ? 'now' : this.tune.scripts ? 'soon' : undefined); } catch (e) { return { error: e as GridletError }; }
    this.#side.add(link);
    const got = await new Promise<Loaded>(r => {
      link.oncrash = m => r({ crashed: m });
      link.onanswer = ({ reply }) => {
        if (reply.say === 'done') r({ link });
        if (reply.say === 'refused') r({ refused: reply.message });
      };
      link.ready.then(
        () => link.send({ n: ++this.#n, request: this.#opening(base, rows.map(x => x.entry), trusted) }),
        (e: GridletError) => r(e.code === 'crashed' ? { crashed: e.message } : { error: e }));
    });
    if (!('link' in got)) { this.#side.delete(link); link.kill(); }
    return got;
  }
  /**
   * The first entry that can't be read back, or whether it is the base, or nothing after all. A worker can also end for reasons
   * of its own, such as a tablet short of memory. So one crash proves nothing, and whatever is found has to be found twice:
   * otherwise a change that was saved, and is fine, would be taken out. And a worker that can't even be had, because the network
   * is away or the page is closing, says nothing about the book: then nothing is found.
   */
  async #probe(): Promise<Numbered | 'base' | 'none'> {
    const { base, trusted, entries } = this.journal, run = this.#run; let stopped = false, lost = false;
    const good = async (k: number) => {
      for (let n = 0; ; n++) {
        const got = await this.#load(base!, trusted, entries.slice(0, k));
        if ('link' in got) { this.#side.delete(got.link); got.link.kill(); return true; }
        if ('error' in got) { lost = true; return false; }
        if ('crashed' in got && got.crashed === words.stopped) stopped = true; // the person waits no longer: don't make them stop it again
        if (!('crashed' in got) || stopped || n || run !== this.#run || this.#closing) return false;
        await new Promise(r => setTimeout(r, 300)); // such ends come in bursts
        if (this.#stopped) { stopped = true; return false; }
      }
    };
    if (!await good(0)) return lost ? 'none' : stopped || !await good(0) && !lost ? 'base' : 'none';
    if (await good(entries.length) || lost) return 'none';
    let lo = 0, hi = entries.length;
    while (hi - lo > 1 && run === this.#run && !this.#closing) { const mid = (lo + hi) >> 1; if (await good(mid)) lo = mid; else hi = mid; if (lost) return 'none'; }
    return stopped || !await good(hi) && !lost ? entries[hi - 1]! : 'none';
  }

  // ---- moving the base forward

  #foldSoon() {
    if (this.#foldTimer || this.#closing || this.journal.entries.length < this.tune.foldAt) return;
    this.#foldTimer = setTimeout(() => { this.#foldTimer = undefined; void this.#fold(); }, this.tune.foldWait);
  }
  /** Done in a second worker, because the live core only knows the newest book. */
  async #fold() {
    const { base, trusted, entries, epoch, editing } = this.journal, k = foldable(entries.map(r => r.entry));
    if (k < this.tune.foldAt || this.#folding || !editing) return;
    this.#folding = true;
    const last = entries[k - 1]!.seq, got = await this.#load(base!, trusted, entries.slice(0, k));
    if ('link' in got) {
      const { link } = got, book = await new Promise<Book | undefined>(r => {
        link.oncrash = () => r(undefined);
        link.onanswer = ({ reply }) => { if (reply.say === 'done') r(reply.book); if (reply.say === 'refused') r(undefined); };
        link.send({ n: ++this.#n, request: { ask: 'save' } });
      });
      this.#side.delete(link); link.kill();
      if (book) await this.journal.fold(book, last, epoch);
    }
    this.#folding = false;
  }

  // ---- one tab

  /** Reads the book again after `change` has won or lost editing. */
  async reopen(change: () => Promise<void>) {
    const run = ++this.#run;
    this.#link?.kill(); this.#link = null;
    for (const l of this.#side) l.die(words.stopped);
    const all = [...this.#recovered, ...this.#waiting.values(), ...this.#queue];
    this.#recovered = []; this.#waiting.clear(); this.#queue = [];
    for (const w of all) {
      if (w.row) void this.#finish(w, { say: 'done', tx: idOf(w.row.entry) }); // it may have been kept just in time
      else if (reads.has(w.request.ask)) this.#queue.push(w);
      else w.no(new GridletError('read_only', words.tookOver));
    }
    await change();
    if (run !== this.#run || this.#closing) return;
    this.#renewed();
    this.#dead = null; this.#fell = false;
    await this.#start();
  }

  // ---- the end

  #die(e: GridletError) {
    this.#dead = e; this.#link = null; this.#run++;
    for (const l of this.#side) l.die(e.message);
    for (const w of [...this.#recovered, ...this.#waiting.values(), ...this.#queue]) w.no(e);
    this.#recovered = []; this.#waiting.clear(); this.#queue = [];
    this.#up.no(e);
    if (this.#starts) this.#problem('crashed', e.message);
  }
  /** Waits for changes already asked for, but not for a calculation that never ends. */
  async close(last?: () => Promise<void>) {
    if (this.#closing) return;
    const limit = new Promise(r => setTimeout(r, 5000));
    if (!this.#dead) {
      if ([...this.#waiting.values()].some(w => w.request.ask === 'run')) this.ask({ ask: 'stop' }).catch(() => {}); // nobody is left to answer it
      // Again while there is more: something waiting for its place sends its change only now.
      while (await Promise.race([Promise.all([this.#turn, Promise.allSettled([...this.#open])]), limit]) && this.#open.size);
      if (last && this.#link) await Promise.race([last().catch(() => {}), limit]);
    }
    this.#closing = true; this.#run++;
    clearTimeout(this.#foldTimer); this.#calm();
    this.#up.no(new GridletError('destroyed', words.destroyed));
    this.#link?.kill(); this.#link = null;
    for (const l of this.#side) l.die(words.destroyed);
    for (const w of [...this.#recovered, ...this.#waiting.values(), ...this.#queue]) w.no(new GridletError('destroyed', words.destroyed));
    await Promise.race([this.journal.close(), limit]);
  }
}

const idOf = (e: JournalEntry) => e.j === 'do' ? e.tx.id : e.tx;
export const keyOf = (v: Value | { t: 'formula' } | undefined): string | null =>
  v && (v.t === 'text' || v.t === 'number' || v.t === 'date') ? String(v.v) : null;
function quietly(f: () => void) { try { f(); } catch (e) { reportError(e); } }

import type { Book, JournalEntry } from '../c1';
import type { Status } from './view';
import { words } from './words';

/**
 * The journal: a base book and every entry since, always in memory, so that a crashed worker can be replaced. With a name it
 * is also kept in IndexedDB. An entry counts as saved only when its database transaction has completed with strict durability;
 * `spikes/outbox-crash.mjs` showed that saying so any earlier loses entries.
 */
export interface Numbered { seq: number; entry: JournalEntry }
/** `taken`: another tab edits now, and this was not kept. */
export type Outcome = 'saved' | 'unsaved' | 'taken';
type Job = { put: Numbered } | { base: Book; trusted: boolean } | { aside: Numbered[] };
type Failure = Exclude<Status['storage'], 'kept' | 'off'>;

/** How many steps can be undone; C1 section 2. */
const STEPS = 200;
const RETRY = 5000;
const STORES = ['bases', 'entries', 'holders', 'aside'];

/**
 * How many of the oldest entries can go into the base. Afterwards the rest must still replay to the same book *and* the same
 * undo history, so no later undo or redo, and no step still in the history, may belong to an entry that has gone.
 */
export function foldable(entries: readonly JournalEntry[]): number {
  const made = new Map<string, number>(), lastUse: number[] = [], undo: number[] = [], redo: number[] = [];
  entries.forEach((e, i) => {
    if (e.j === 'do') {
      made.set(e.tx.id, i); lastUse[i] = i;
      undo.push(i); redo.length = 0;
      if (undo.length > STEPS) undo.shift();
      return;
    }
    const at = made.get(e.tx), [from, to] = e.j === 'undo' ? [undo, redo] : [redo, undo];
    if (at !== undefined) lastUse[at] = i;
    const top = from.pop();
    if (top !== undefined) to.push(top);
  });
  for (const i of [...undo, ...redo]) lastUse[i] = entries.length;
  let reach = -1, best = 0;
  for (let k = 1; k <= entries.length; k++) {
    reach = Math.max(reach, lastUse[k - 1] ?? -1);
    if (reach < k) best = k;
  }
  return best;
}

export class Journal {
  base: Book | null = null;
  trusted = true;
  entries: Numbered[] = [];
  /** Changes whenever entries are replaced or removed, so that a slow fold can see that it is out of date. */
  epoch = 0;
  editing = true;
  storage: Status['storage'] = 'off';
  onstatus: () => void = () => {};
  onlost: () => void = () => {};

  #db: IDBDatabase | null = null;
  #token = '';
  #seq = 0;
  #jobs: Job[] = [];
  #running: Promise<Outcome> = Promise.resolve('saved');
  #next: Promise<Outcome> | null = null;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #release: () => void = () => {};
  #closed = false;

  constructor(private readonly name: string | null) {}

  /** Finds what is on the device, if anything, and whether this tab may edit it. */
  async open(): Promise<void> {
    if (this.name === null) return;
    this.editing = await this.#lock(false);
    await this.#read();
  }

  /** Takes editing from whichever tab has it, and reads what that tab had saved. */
  async takeOver(): Promise<void> {
    if (this.editing || this.name === null) return;
    await this.#lock(true);
    this.editing = true;
    await this.#read();
  }
  /** After losing editing: forget what wasn't kept. */
  async reread(): Promise<void> { await this.#running; await this.#read(); }

  add(entry: JournalEntry): { row: Numbered; outcome: Promise<Outcome> } {
    const row = { seq: ++this.#seq, entry };
    this.entries.push(row);
    return { row, outcome: this.#later({ put: row }) };
  }
  replace(base: Book, trusted: boolean): Promise<Outcome> {
    this.base = base; this.trusted = trusted; this.entries = []; this.epoch++;
    return this.#later({ base, trusted });
  }
  /** Removes a step with every undo and redo of it. They stay on the device, apart, in case someone can rescue them. */
  setAside(rows: readonly Numbered[]): Promise<Outcome> {
    const steps = new Set(rows.map(r => r.entry.j === 'do' ? r.entry.tx.id : r.entry.tx)), seqs = new Set(rows.map(r => r.seq));
    const out = this.entries.filter(r => seqs.has(r.seq) || (r.entry.j !== 'do' && steps.has(r.entry.tx)));
    this.entries = this.entries.filter(r => !out.includes(r));
    this.epoch++;
    return this.#later({ aside: out });
  }

  /** Moves the base forward over entries up to `seq`. Memory changes only once the device has. */
  fold(base: Book, seq: number, epoch: number): Promise<boolean> {
    const run = this.#running.then(async () => {
      const current = () => !this.#closed && this.editing && this.epoch === epoch;
      if (!current()) return false;
      if (this.name !== null) {
        // With unsaved work waiting, what is on the device is behind, and this could make a gap in it.
        if (this.#jobs.length && this.storage !== 'kept' || !this.#db) return false;
        try {
          await this.#transact((s, held) => {
            if (!held) return;
            s('bases').put({ base, trusted: this.trusted }, this.name!);
            s('entries').delete(this.#upTo(seq));
          });
        } catch { return false; } // full, perhaps: the longer journal is still good
        if (this.epoch !== epoch) return true;
      }
      this.base = base;
      this.entries = this.entries.filter(r => r.seq > seq);
      return true;
    });
    this.#running = run.then(() => 'saved');
    return run;
  }

  async close(): Promise<void> {
    if (this.#jobs.length && this.editing) await this.#flush(); else await this.#running;
    this.#closed = true;
    clearTimeout(this.#retry);
    this.#release();
    this.#db?.close();
    this.#db = null;
  }

  // ---- editing in one tab

  #lock(steal: boolean): Promise<boolean> {
    // Without Web Locks (a page on plain http) the token in `holders` still stops two tabs from both writing.
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise(got => {
      let held = false;
      navigator.locks.request('gridlet:' + this.name, steal ? { steal } : { ifAvailable: true }, lock => {
        if (!lock || this.#closed) return got(false);
        held = true; got(true);
        return new Promise<void>(r => { this.#release = r; });
      }).catch(() => { if (held) this.#lose(); else got(true); });
    });
  }
  #lose() {
    if (this.#closed || !this.editing) return;
    this.editing = false;
    this.#jobs = [];
    clearTimeout(this.#retry);
    this.onlost();
  }

  // ---- the device

  #upTo = (seq: number) => IDBKeyRange.bound([this.name!, 0], [this.name!, seq]);

  async #read(): Promise<void> {
    this.#jobs = [];
    this.#token = crypto.getRandomValues(new Uint32Array(4)).join('-');
    try {
      this.#db ??= await this.#openDb();
      const tx = this.#db.transaction(STORES, this.editing ? 'readwrite' : 'readonly', { durability: 'strict' });
      // The token is written in the same transaction as the reading, so a tab that has lost can't add anything after it.
      if (this.editing) tx.objectStore('holders').put(this.#token, this.name!);
      const base = tx.objectStore('bases').get(this.name!), rows = tx.objectStore('entries').getAll(this.#upTo(Infinity));
      await finished(tx);
      if (base.result) {
        const found = base.result as { base: Book; trusted: boolean };
        this.base = found.base; this.trusted = found.trusted;
        this.entries = rows.result as Numbered[];
        this.#seq = Math.max(this.#seq, this.entries.at(-1)?.seq ?? 0);
        this.epoch++;
      }
      this.#set('kept');
    } catch (e) { this.#set(failure(e)); }
  }

  #openDb(): Promise<IDBDatabase> {
    return new Promise((ok, no) => {
      const blocked = () => no(new DOMException('blocked', 'SecurityError'));
      const timer = setTimeout(blocked, 3000); // some browsers never answer when storage is off
      let r: IDBOpenDBRequest;
      try { r = indexedDB.open('gridlet', 1); } catch { clearTimeout(timer); return blocked(); }
      r.onupgradeneeded = () => {
        r.result.createObjectStore('entries', { keyPath: ['book', 'seq'] });
        for (const s of ['bases', 'holders']) r.result.createObjectStore(s);
        r.result.createObjectStore('aside', { autoIncrement: true });
      };
      r.onsuccess = () => {
        clearTimeout(timer);
        const db = r.result, drop = () => { if (this.#db === db) this.#db = null; };
        db.onversionchange = () => { db.close(); drop(); };
        db.onclose = drop; // the person cleared this site's data
        ok(db);
      };
      r.onerror = () => { clearTimeout(timer); blocked(); };
    });
  }

  /** Runs `write` if this tab may still write. `held` is false if the device has been wiped since. */
  async #transact(write: (store: (name: string) => IDBObjectStore, held: boolean) => void): Promise<void> {
    const tx = this.#db!.transaction(STORES, 'readwrite', { durability: 'strict' }), holder = tx.objectStore('holders').get(this.name!);
    let taken = false;
    holder.onsuccess = () => {
      taken = holder.result !== undefined && holder.result !== this.#token;
      if (taken) return tx.abort();
      write(n => tx.objectStore(n), holder.result !== undefined);
    };
    try { await finished(tx); } catch (e) {
      if (taken) this.#lose();
      throw e;
    }
  }

  #later(job: Job): Promise<Outcome> {
    if (this.name === null) return Promise.resolve('unsaved');
    if (!this.editing) return Promise.resolve('taken');
    this.#jobs.push(job);
    return this.#flush();
  }
  /** One transaction at a time; whatever arrives meanwhile goes together in the next, in order. */
  #flush(): Promise<Outcome> {
    if (!this.#next) this.#next = this.#running = this.#running.then(() => { this.#next = null; return this.#write(); });
    return this.#next;
  }
  async #write(): Promise<Outcome> {
    if (!this.editing) return 'taken';
    clearTimeout(this.#retry);
    let n = 0;
    try {
      this.#db ??= await this.#openDb();
      const jobs = this.#jobs.slice(); n = jobs.length;
      const put = (s: (name: string) => IDBObjectStore, r: Numbered) => s('entries').put({ book: this.name, ...r });
      await this.#transact((s, held) => {
        if (!held) {
          s('holders').put(this.#token, this.name!);
          if (this.base) s('bases').put({ base: this.base, trusted: this.trusted }, this.name!);
          for (const r of this.entries) put(s, r);
          return;
        }
        for (const j of jobs) {
          if ('put' in j) put(s, j.put);
          else if ('base' in j) { s('entries').delete(this.#upTo(Infinity)); s('bases').put({ base: j.base, trusted: j.trusted }, this.name!); }
          else { for (const r of j.aside) s('entries').delete([this.name!, r.seq]); if (j.aside.length) s('aside').add({ book: this.name, when: Date.now(), rows: j.aside }); }
        }
      });
    } catch (e) {
      if (!this.editing) return 'taken';
      // Everything stays in line, so a later success leaves no gap.
      this.#set(failure(e));
      if (!this.#closed) this.#retry = setTimeout(() => this.#flush(), RETRY);
      return 'unsaved';
    }
    this.#jobs.splice(0, n);
    this.#set('kept');
    return 'saved';
  }
  #set(storage: Status['storage']) {
    if (storage === this.storage) return;
    this.storage = storage;
    this.onstatus();
  }
}

const finished = (tx: IDBTransaction) => new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = () => no(tx.error); });
const failure = (e: unknown): Failure => {
  const name = (e as DOMException | null)?.name;
  return name === 'QuotaExceededError' ? 'full' : name === 'SecurityError' ? 'blocked' : 'failed';
};
export const storageWords: Record<Status['storage'], string> = {
  kept: words.kept, off: words.storageOff, blocked: words.storageBlocked, full: words.storageFull, failed: words.storageFailed,
};

import type { Id, RowId } from '../c1';
import { below, type Json, key, type Service } from './plain';
export { key, safe, type Json, type Service } from './plain';

/**
 * The outbox: entries saved on the device and sent when they can be. SPEC 8.3. An entry is saved with its key before anything is
 * sent, and every attempt uses that key, so a service that remembers keys records it once however often it arrives.
 */
export type State = 'waiting' | 'sending' | /** The service has it; its answer isn't in the sheet yet. */ 'accepted' | 'sent' | 'fix' | 'clash' | 'help';
export interface Problem { row?: string; field?: string; message: string }
export interface RowValues { id: string; values: Record<string, Json> }
export interface Entry {
  seq: number;
  /** Also the `Idempotency-Key`. */
  id: string;
  /** The book on this device that it came from. One that isn't kept begins with `~`. */
  home: string;
  user: string; service: string; /** Below the service's address, as `/new`. */ path?: string; form: string; sheet: Id; rows: RowId[];
  /** Exactly what is sent. Gone once it has arrived. */
  body: string;
  state: State; tries: number; savedAt: string;
  /** Not before this time, ms. `told`: the service asked for that. */
  after?: number; told?: boolean;
  problems?: Problem[]; reply?: RowValues[]; message?: string;
  /** All that the service said, for `on reply from …`. Gone once that has run. */
  data?: string;
  /** From a form that only collects: once the service has it, nothing of it stays here. */
  collect?: boolean;
}
export interface Counts { waiting: number; /** Need a person. */ attention: number; /** Waiting until someone signs in again. */ signIn: boolean }
export interface Hooks {
  services: Record<string, Service>;
  home: string; user: string;
  /** Puts a service's answer in the sheet. False: not now. */
  write(e: Entry): Promise<boolean>;
  /** Once for each entry that has arrived. */
  replied(e: Entry): void;
  changed(): void;
}

/** Longer for photos: at least 20 KB a second. */
const TIMEOUT = 30_000, FIRST = 2000, LONGEST = 300_000, DAY = 864e5, KEEP_SENT = 500, OUTSIDE = 1e15, MOST_DATA = 1e6;
const UNSENT: State[] = ['waiting', 'sending'], ATTENTION: State[] = ['fix', 'clash', 'help'];
const unsent = (e: Entry) => UNSENT.includes(e.state);

// ---- where entries are kept

const done = (tx: IDBTransaction) => new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = () => no(tx.error); });
const got = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

const place = (e: Omit<Entry, 'seq'>) => [e.home, e.user, e.service, e.sheet, e.rows];
/** IndexedDB, and beside it a list in memory for what the device won't take. After a day offline there may be thousands of entries, so what happens for each entry must never read them all. */
class Store {
  #db: Promise<IDBDatabase> | null = null;
  readonly loose = new Map<string, Entry>();
  #n = 0;
  #open(): Promise<IDBDatabase> {
    return this.#db ??= new Promise<IDBDatabase>((ok, no) => {
      const timer = setTimeout(() => no(Error('blocked')), 3000); // some browsers never answer when storage is off
      const r = indexedDB.open('gridlet-outbox', 2);
      r.onupgradeneeded = e => {
        if (!e.oldVersion) { r.result.createObjectStore('entries', { keyPath: 'seq', autoIncrement: true }).createIndex('id', 'id', { unique: true }); r.result.createObjectStore('facts'); }
        const s = r.transaction!.objectStore('entries'); s.createIndex('state', 'state'); s.createIndex('mine', ['user', 'state']); s.createIndex('place', ['home', 'user', 'service', 'sheet', 'rows']);
      };
      r.onsuccess = () => { clearTimeout(timer); const drop = () => { this.#db = null; }; r.result.onversionchange = () => { r.result.close(); drop(); }; r.result.onclose = drop; ok(r.result); };
      r.onerror = () => { clearTimeout(timer); no(r.error); };
    }).catch(e => { this.#db = null; throw e; });
  }
  async #write(f: (s: IDBObjectStore, tx: IDBTransaction) => void) {
    const tx = (await this.#open()).transaction(['entries', 'facts'], 'readwrite', { durability: 'strict' }); f(tx.objectStore('entries'), tx); await done(tx);
  }
  /** Adds an entry and drops those for the same rows that are `spent`, together. False if it is only in memory. */
  async add(e: Omit<Entry, 'seq'>, spent: (old: Entry) => boolean): Promise<boolean> {
    let kept = true;
    // True only once the device says that it is written: saying so earlier can lose it. See spikes/outbox-crash.mjs.
    try { await this.#write(s => { const c = s.index('place').openCursor(IDBKeyRange.only(place(e))); c.onsuccess = () => { const at = c.result; if (!at) { s.add(e); return; } if (spent(at.value as Entry)) at.delete(); at.continue(); }; }); }
    catch { this.loose.set(e.id, { ...e, seq: OUTSIDE + ++this.#n }); kept = false; }
    for (const [id, old] of this.loose) if (id !== e.id && String(place(old)) === String(place(e)) && spent(old)) this.loose.delete(id);
    return kept;
  }
  /** Changes one entry in one step, so that two tabs can't both. `f` gives what it becomes, null to delete it, or undefined to leave it. */
  async change(id: string, f: (e: Entry) => Entry | null | undefined): Promise<Entry | null | undefined> {
    const loose = this.loose.get(id); let to: Entry | null | undefined;
    if (loose) { to = f(loose); if (to === null) this.loose.delete(id); else if (to) this.loose.set(id, to); return to; }
    await this.#write(s => { const r = s.index('id').get(id); r.onsuccess = () => { if (!r.result) return; to = f(r.result as Entry); if (to === null) s.delete((r.result as Entry).seq); else if (to) s.put(to); }; });
    return to;
  }
  async all(): Promise<Entry[]> {
    let kept: Entry[] = [];
    try { kept = await got((await this.#open()).transaction('entries').objectStore('entries').getAll()) as Entry[]; } catch { /* only what is in memory */ }
    return [...kept, ...this.loose.values()];
  }
  /** The next entry after `seq` in one of these states that `f` wants, in the order they were made. */
  async next(seq: number, states: State[], f: (e: Entry) => boolean): Promise<Entry | undefined> {
    if (seq < OUTSIDE) try {
      const index = (await this.#open()).transaction('entries').objectStore('entries').index('state');
      // Entries in the same state come in the order they were made.
      const found = await Promise.all(states.map(state => new Promise<Entry | undefined>((ok, no) => {
        const r = index.openCursor(IDBKeyRange.only(state)); r.onerror = () => no(r.error);
        r.onsuccess = () => { const c = r.result; if (!c) ok(undefined); else if (c.primaryKey as number <= seq) c.continuePrimaryKey(state, seq + 1); else if (f(c.value as Entry)) ok(c.value as Entry); else c.continue(); };
      })));
      const first = found.reduce((a, b) => !a || b && b.seq < a.seq ? b : a, undefined); if (first) return first;
    } catch { /* the same */ }
    return [...this.loose.values()].find(e => e.seq > seq && states.includes(e.state) && f(e));
  }
  /** How many this person has in these states. */
  async count(user: string, states: State[]): Promise<number> {
    let n = [...this.loose.values()].filter(e => e.user === user && states.includes(e.state)).length;
    try { const index = (await this.#open()).transaction('entries').objectStore('entries').index('mine'); for (const c of await Promise.all(states.map(state => got(index.count([user, state]))))) n += c; } catch { /* only what is in memory */ }
    return n;
  }
  /** Forgets all but the last `keep` that were sent. */
  async prune(keep: number) {
    await this.#write(s => { const r = s.index('state').getAllKeys('sent'); r.onsuccess = () => { for (const k of r.result.slice(0, -keep)) s.delete(k); }; });
    const loose = [...this.loose.values()].filter(e => e.state === 'sent'); for (const e of loose.slice(0, -keep)) this.loose.delete(e.id);
  }
  /** A random name for a book, the same every time it is opened here. */
  async named(home: string): Promise<string> {
    let name: string = crypto.randomUUID?.() ?? key();
    try { await this.#write((_, tx) => { const s = tx.objectStore('facts'), r = s.get(home); r.onsuccess = () => { if (r.result) name = r.result as string; else s.put(name, home); }; }); } catch { /* new each time */ }
    return name;
  }
  async close() { await this.#db?.then(d => d.close(), () => {}); this.#db = null; }
}

// ---- what services say

type Told = { to: 'accepted'; reply: RowValues[]; data?: string } | { to: 'fix'; problems: Problem[]; message?: string } | { to: 'clash'; reply: RowValues[]; message?: string }
  | { to: 'help'; message: string } | { to: 'signIn' } | { to: 'again'; after?: number };
const plain = (v: unknown): v is Json => v === null || ['string', 'number', 'boolean'].includes(typeof v) || Array.isArray(v) && v.every(x => ['string', 'number', 'boolean'].includes(typeof x));
const text = (v: unknown) => typeof v === 'string' ? v.slice(0, 500) : undefined;
function rowsOf(v: unknown): RowValues[] {
  if (!Array.isArray(v)) return [];
  return v.filter(r => r && typeof r === 'object' && typeof r.id === 'string' && r.values && typeof r.values === 'object')
    .map(r => ({ id: r.id, values: Object.fromEntries(Object.entries(r.values as object).filter(([, x]) => plain(x))) }));
}
/** SPEC 8.3's table. */
export function understood(status: number, body = '', retryAfter?: number, any = false): Told {
  let said: Record<string, unknown> | null = null;
  try { const v: unknown = JSON.parse(body); if (v && typeof v === 'object' && !Array.isArray(v)) said = v as Record<string, unknown>; } catch { /* not ours */ }
  const message = text(said?.message);
  if (status >= 200 && status < 300) {
    // A sign-in page or a hotel's Wi-Fi page also says 200. Asking again is safe, because the key is the same.
    if (body.trim() && !said) return any ? { to: 'accepted', reply: [] } : { to: 'help', message: 'unreadable' };
    return { to: 'accepted', reply: rowsOf(said?.rows), ...(said && body.length <= MOST_DATA ? { data: body } : {}) };
  }
  if (status === 401 || status === 403) return { to: 'signIn' };
  if (status === 408 || status === 429 || status >= 500) return { to: 'again', ...(retryAfter === undefined ? {} : { after: retryAfter }) };
  if (status === 409) return { to: 'clash', reply: rowsOf(said?.rows), ...(message ? { message } : {}) };
  if (status === 422) {
    const problems = (Array.isArray(said?.problems) ? said.problems as Record<string, unknown>[] : []).flatMap(p => { const m = text(p?.message); return m ? [{ message: m, ...(text(p.row) ? { row: text(p.row)! } : {}), ...(text(p.field) ? { field: text(p.field)! } : {}) }] : []; });
    return { to: 'fix', problems, ...(message ? { message } : {}) };
  }
  return { to: 'help', message: message ?? String(status) };
}
/** `Retry-After`: seconds, or a date. */
export function waitFor(header: string | null): number | undefined {
  if (!header) return undefined;
  const ms = /^\d+$/.test(header.trim()) ? +header * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(DAY, Math.max(0, ms)) : undefined;
}

// ---- sending

export class Outbox {
  #store = new Store();
  #closed = false;
  #held = false;
  #busy = false;
  #again = false;
  #eager = false;
  #asked = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Services that want someone to sign in. */
  #out = new Set<string>();
  #settling: Promise<void> | null = null;
  #news = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('gridlet-outbox');
  #stop = new AbortController();

  constructor(private hooks: Hooks) {
    const { signal } = this.#stop;
    if (this.#news) this.#news.onmessage = () => { this.hooks.changed(); void this.settle(); void this.#wake(); };
    addEventListener('online', () => { void this.send(); }, { signal });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.#flush(); }, { signal });
    void this.settle(); void this.#flush();
  }
  /** The host says that there is no connection, or that there is one again. For this tab. */
  hold(on: boolean) { this.#held = on; if (!on) void this.send(); else this.hooks.changed(); }
  get offline() { return this.#held || navigator.onLine === false; }

  named() { return this.#store.named(this.hooks.home); }
  /** Whether it is on this device. Entries for the same rows that are of no use any more go at the same time. */
  async add(e: Pick<Entry, 'id' | 'service' | 'path' | 'form' | 'sheet' | 'rows' | 'body' | 'savedAt' | 'collect'>): Promise<boolean> {
    const { home, user } = this.hooks;
    const kept = await this.#store.add({ ...e, home, user, state: 'waiting', tries: 0 }, old => old.path === e.path && !(old.state === 'sending' || old.state === 'accepted' || old.state === 'waiting' && old.tries > 0));
    // Browsers clear what isn't persistent when they need room. Some ask the person, so once is enough.
    if (!this.#asked) { this.#asked = true; void navigator.storage?.persist?.().catch(() => {}); }
    this.#tell(); void this.#flush();
    return kept;
  }
  /** Only on this page, not on the device. */
  loose(id: string) { return this.#store.loose.has(id); }
  /** This person's entries, the oldest first. */
  async list(): Promise<Entry[]> { return (await this.#store.all()).filter(e => e.user === this.hooks.user); }
  needsSignIn(service: string) { return this.#out.has(service); }
  async counts(): Promise<Counts> {
    const { user } = this.hooks, [waiting, attention] = await Promise.all([this.#store.count(user, UNSENT), this.#store.count(user, ATTENTION)]);
    return { waiting, attention, signIn: this.#out.size > 0 && !!await this.#store.next(0, UNSENT, e => e.user === user && this.#out.has(e.service)) };
  }
  /** Takes an entry back. Not once an attempt has been made: the service may have it, even if no answer came. */
  async remove(id: string): Promise<boolean> {
    const gone = await this.#store.change(id, e => e.state === 'waiting' && !e.tries || e.state === 'fix' || e.state === 'clash' || e.state === 'help' ? null : undefined) === null;
    if (gone) this.#tell();
    return gone;
  }
  /** Tries one again that needed help. It hasn't changed, so neither has its key. */
  async retry(id: string) {
    await this.#store.change(id, ({ message, problems, reply, ...e }) => e.state === 'help' ? { ...e, state: 'waiting' } : undefined);
    this.#tell(); await this.send();
  }
  /** Tries everything now, also what waits for a sign-in. */
  async send() { this.#out.clear(); await this.#flush(true); }
  /** Forgets this person's entries. How many are still waiting; then nothing is forgotten, unless `anyway`. */
  async signOut(anyway = false): Promise<number> {
    const all = await this.list(), left = all.filter(e => e.state !== 'sent' && e.state !== 'accepted').length;
    if (left && !anyway) return left;
    for (const e of all) await this.#store.change(e.id, () => null);
    this.#tell(); return 0;
  }

  /** Puts the answers that came for this book into it. */
  settle(): Promise<void> {
    return this.#settling ??= (async () => {
      let at = 0;
      for (;;) {
        const e = await this.#store.next(at, ['accepted'], e => e.home === this.hooks.home); if (!e || this.#closed) return;
        at = e.seq;
        // Doing it twice after a crash changes nothing.
        if (e.reply?.length && !await this.hooks.write(e)) { setTimeout(() => { if (!this.#closed) void this.settle(); }, 1000); return; }
        // Of several tabs, the one that makes this step tells the scripts.
        const mine = await this.#store.change(e.id, ({ reply, data, ...e }) => e.state === 'accepted' ? { ...e, state: 'sent' } : undefined);
        this.#tell(); if (mine) this.hooks.replied(e);
      }
    })().catch(() => {}).finally(() => { this.#settling = null; });
  }

  #tell() { this.#news?.postMessage(0); this.hooks.changed(); }
  /** One tab at a time. The others wait in line, so that if this one is closed the next goes on. */
  async #flush(eager = false): Promise<void> {
    if (this.#closed || this.offline) return this.hooks.changed();
    if (eager) this.#eager = true;
    if (this.#busy) { this.#again = true; return; }
    this.#busy = true;
    try { do { this.#again = false; const drain = () => { const now = this.#eager; this.#eager = false; return this.#drain(now); }; if (navigator.locks) await navigator.locks.request('gridlet-outbox', { signal: this.#stop.signal }, drain); else await drain(); } while (this.#again && !this.#closed); }
    catch { /* closed, or the device failed: the timer tries again */ }
    this.#busy = false;
    await this.#wake();
  }
  /** Sets the clock for the next attempt. */
  async #wake() {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    // Only the first entry of each service counts: the others are behind it.
    const { services, user } = this.hooks, seen = new Set<string>(); let next = Infinity, at = 0;
    while (Object.keys(services).some(s => !seen.has(s) && !this.#out.has(s))) {
      const e = await this.#store.next(at, UNSENT, e => e.user === user && !!services[e.service] && !this.#out.has(e.service) && !seen.has(e.service)); if (!e) break;
      at = e.seq; seen.add(e.service); next = Math.min(next, e.after ?? 0);
    }
    if (next < Infinity && !this.#closed) { clearTimeout(this.#timer); this.#timer = setTimeout(() => { void this.#flush(); }, Math.max(250, next - Date.now())); }
  }

  async #drain(eager: boolean) {
    const { services, user } = this.hooks, stopped = new Set<string>();
    let at = 0;
    while (!this.#closed && !this.offline) {
      const e = await this.#store.next(at, UNSENT, e => e.user === user && !!services[e.service] && !this.#out.has(e.service) && !stopped.has(e.service)); if (!e) return;
      at = e.seq;
      // Entries leave in order, so while one waits for its time those behind it do too.
      if ((e.after ?? 0) > Date.now() && (!eager || e.told)) { stopped.add(e.service); continue; }
      const mine = await this.#store.change(e.id, e => unsent(e) ? { ...e, state: 'sending', tries: e.tries + 1 } : undefined); if (!mine) continue;
      this.#tell();
      const told = await this.#post(mine); if (this.#closed) return;
      if (told.to === 'signIn') { this.#out.add(e.service); stopped.add(e.service); } else if (told.to === 'again') stopped.add(e.service);
      await this.#store.change(e.id, ({ after, told: _, ...e }): Entry | null => {
        if (told.to === 'signIn') return { ...e, state: 'waiting' };
        if (told.to === 'again') return { ...e, state: 'waiting', after: Date.now() + (told.after ?? Math.min(LONGEST, FIRST * 2 ** (e.tries - 1)) * (.8 + Math.random() * .4)), ...(told.after === undefined ? {} : { told: true }) };
        // Nothing here to compare with, so someone has to look.
        if (e.collect && told.to === 'accepted') return null;
        if (e.collect && told.to === 'clash') return { ...e, state: 'help', message: told.message ?? '409' };
        const { to, ...rest } = told; return { ...e, state: to, ...rest, ...(to === 'accepted' ? { body: '' } : {}) };
      });
      this.#tell();
      if (told.to === 'accepted') { void this.settle(); await this.#prune(); }
    }
  }
  /** The last few that were sent stay, so that their rows can say so. */
  async #prune() {
    if (Math.random() > .05) return;
    await this.#store.prune(KEEP_SENT);
    // Answers for books that weren't kept have nowhere to go.
    const lost = (e: Entry) => e.home[0] === '~' && e.home !== this.hooks.home && Date.parse(e.savedAt) < Date.now() - DAY;
    for (let e = await this.#store.next(0, ['accepted'], lost); e; e = await this.#store.next(e.seq, ['accepted'], lost)) await this.#store.change(e.id, () => null);
  }
  async #post(e: Entry): Promise<Told> {
    const s = this.hooks.services[e.service]!, url = below(s.url, e.path);
    let headers: Record<string, string>;
    try { headers = { ...await s.headers?.(), 'Content-Type': 'application/json', 'Idempotency-Key': e.id }; } catch { return { to: 'signIn' }; }
    const end = new AbortController(), timer = setTimeout(() => end.abort(), TIMEOUT + e.body.length / 20), stop = () => end.abort(); this.#stop.signal.addEventListener('abort', stop);
    try {
      if (s.send) { const r = await Promise.race([s.send({ url, id: e.id, method: 'POST', headers, body: e.body, signal: end.signal }), new Promise<never>((_, no) => { end.signal.addEventListener('abort', () => no(Error('late'))); })]); return understood(r.status, r.body, r.retryAfter === undefined ? undefined : r.retryAfter * 1000, s.accept === 'any'); }
      // Following a redirect could turn this into a GET of some sign-in page, which would then look like success.
      const r = await fetch(url, { method: 'POST', headers, body: e.body, credentials: s.credentials ?? 'same-origin', redirect: 'manual', cache: 'no-store', signal: end.signal });
      if (r.type === 'opaqueredirect') return { to: 'help', message: 'redirect' };
      return understood(r.status, await r.text(), waitFor(r.headers.get('Retry-After')), s.accept === 'any');
    } catch { return { to: 'again' }; } finally { clearTimeout(timer); this.#stop.signal.removeEventListener('abort', stop); }
  }
  async close() { this.#closed = true; clearTimeout(this.#timer); this.#stop.abort(); this.#news?.close(); await this.#store.close(); }
}

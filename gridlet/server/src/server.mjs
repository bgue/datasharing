// A small server for Gridlet: shares a form by link and keeps what people hand in. See README.md.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { brotliCompressSync, constants } from 'node:zlib';
import { Checker } from './checker.mjs';
import { csv } from './csv.mjs';
import { Store } from './store.mjs';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', wasm: 'application/wasm' };
const FILES = ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.wasm', 'gridlet_scripts.wasm', 'gridlet_core.js', 'gridlet-fallback.js', 'gridlet-windows.js', 'gridlet-forms.js', 'gridlet-questions.js', 'gridlet-files.js'], APP = ['form.html', 'form.js', 'owner.html', 'owner.js', 'app.css'];
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; worker-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
/** Entries made before a form ended still count if they come soon after: a tablet may have been offline. */
const LATE = 14 * 864e5;
export const LIMITS = { entry: 256 * 1024, book: 4 * 1024 * 1024, rows: 50, entries: 100_000, held: 200 * 1024 * 1024, connections: 1000, idle: 60_000, life: 30 * 60_000, waiting: 200, perMinute: 120, tries: 10 };

class Say extends Error { constructor(status, body, headers = {}) { super(String(status)); Object.assign(this, { status, body: typeof body === 'string' ? { message: body } : body, headers }); } }
/** So many a minute for each address, and as many at once. */
class Pace {
  #seen = new Map(); constructor(most) { this.most = most; }
  /** Seconds to wait, or 0. */
  take(who, now = Date.now()) {
    if (this.#seen.size > 10_000) for (const [k, x] of this.#seen) if (now - x.at > 60_000) this.#seen.delete(k);
    const x = this.#seen.get(who) ?? { left: this.most, at: now }; x.left = Math.min(this.most, x.left + (now - x.at) / 60_000 * this.most); x.at = now; this.#seen.set(who, x);
    if (x.left < 1) return Math.ceil((1 - x.left) / this.most * 60); x.left--; return 0;
  }
}
/** One home is one address: a home with IPv6 has a whole range of them. Some proxies add a port. */
export function home(address) {
  let a = address.trim().replace(/^\[(.*)\](:\d+)?$/, '$1').replace(/%.*$/, ''); if (/^[\d.]+:\d+$/.test(a)) a = a.replace(/:\d+$/, '');
  if (/^::ffff:[\d.]+$/i.test(a)) a = a.slice(7); if (isIP(a) !== 6) return a;
  const [left, right] = a.replace(/[\d.]+\.\d+$/, '0:0').split('::').map(p => p ? p.split(':') : []), all = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return all.slice(0, 4).map(p => parseInt(p, 16).toString(16)).join(':');
}
const EPOCH = Date.UTC(1899, 11, 30), TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)$/;
/** When it was saved, and what the clock on the wall said there, in days. A clock that is ahead by more than a day isn't believed. */
function moment(text) {
  const [, wall, zone] = typeof text === 'string' && TIME.exec(text) || [], now = Date.now(), at = Date.parse(wall + zone), local = Date.parse(wall + 'Z');
  return Number.isNaN(at) || at > now + 864e5 ? { at: now, day: (now - EPOCH) / 864e5 } : { at, day: (local - EPOCH) / 864e5 };
}
const plain = v => v === null || ['string', 'boolean'].includes(typeof v) || typeof v === 'number' && Number.isFinite(v), json = v => plain(v) || Array.isArray(v) && v.length <= 1000 && v.every(x => plain(x) && x !== null);
const thing = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** `proxy`: it stands behind one, whose last `X-Forwarded-For` is the visitor. `limits` is for tests. */
export async function start({ data, port = 8080, host = '127.0.0.1', proxy = false, limits = {}, here = new URL('.', import.meta.url), say = console.log }) {
  const most = { ...LIMITS, ...limits }; mkdirSync(data, { recursive: true, mode: 0o700 });
  const store = new Store(join(data, 'gridlet.db')), checker = new Checker(new URL('engine.mjs', here), new URL('files/', here), limits.thinking);
  if (!store.hasKey()) say(`Your key, shown only now. Keep it safe:\n\n    ${store.newKey()}\n`);
  const served = new Map();
  for (const [folder, names] of [['files/', FILES], ['app/', APP]]) for (const n of names) { const bytes = await readFile(new URL(folder + n, here)); served.set(folder + n, { bytes, small: null, type: TYPES[n.split('.').pop()], tag: `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 22)}"` }); }
  const pace = new Pace(most.perMinute), opening = new Pace(most.perMinute), books = new Map(), tries = new Pace(most.tries), taking = new Map();

  const who = q => home(proxy && q.headers['x-forwarded-for'] ? String(q.headers['x-forwarded-for']).split(',').at(-1) : q.socket.remoteAddress ?? '');
  /** What the page of a form fetches. The same bytes for everyone, so that many who ask at once take no more memory. */
  const book = f => {
    let b = books.get(f.id); if (b) books.delete(f.id); else { b = { plain: Buffer.from(`{"title":${JSON.stringify(f.title)},"sheet":${JSON.stringify(f.sheet)},"book":${f.book}}`) }; b.small = brotliCompressSync(b.plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }); }
    books.set(f.id, b); if (books.size > 20) books.delete(books.keys().next().value); return b;
  };
  const send = (q, a, status, body, headers = {}) => { a.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); a.end(q.method === 'HEAD' ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const file = (q, a, name, status = 200) => {
    const f = served.get(name), worker = name === 'files/gridlet-worker.js', headers = { 'Content-Type': f.type, 'Cache-Control': 'no-cache', ETag: f.tag, Vary: 'Accept-Encoding', ...(name.endsWith('.html') || worker ? {} : { 'Cross-Origin-Resource-Policy': 'same-origin' }) };
    if (worker) a.removeHeader('Content-Security-Policy'); // the page's doesn't reach it, and this one would forbid WebAssembly
    if (status === 200 && q.headers['if-none-match'] === f.tag) { a.writeHead(304, headers); return a.end(); }
    if (/\bbr\b/.test(q.headers['accept-encoding'] ?? '')) { f.small ??= brotliCompressSync(f.bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 7, [constants.BROTLI_PARAM_SIZE_HINT]: f.bytes.length } }); return send(q, a, status, f.small, { ...headers, 'Content-Encoding': 'br' }); }
    send(q, a, status, f.bytes, headers);
  };
  const body = async (q, limit) => {
    // Another site's page can't send this type without asking first, and it is never told yes.
    if (!/^application\/json\b/i.test(q.headers['content-type'] ?? '')) throw new Say(415, 'Send JSON.');
    const parts = []; let n = 0; for await (const c of q) { if ((n += c.length) > limit) throw new Say(413, 'This is too big.', { Connection: 'close' }); parts.push(c); }
    try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); if (thing(v)) return v; } catch { /* below */ } throw new Say(400, 'That isn\'t JSON.');
  };
  const slow = wait => new Say(429, 'Too many at once. Wait a little.', { 'Retry-After': String(wait) });
  const over = f => f.closed || f.ends !== null && f.ends < Date.now();

  /** SPEC 8.3. The key and the entry go in together, so the same entry is recorded once however often it comes. */
  async function entry(q, a, f) {
    const wait = pace.take(who(q)); if (wait) throw slow(wait);
    const e = await body(q, most.entry), key = q.headers['idempotency-key'];
    if (typeof key !== 'string' || !/^[\w-]{16,100}$/.test(key) || e.id !== key) throw new Say(400, 'An entry needs an Idempotency-Key, the same as its id.');
    const rows = e.rows; if (!Array.isArray(rows) || !rows.length || rows.length > most.rows || !rows.every(r => thing(r) && typeof r.id === 'string' && /^r\d{1,16}$/.test(r.id) && thing(r.values) && Object.keys(r.values).length <= 2000 && Object.values(r.values).every(json)) || new Set(rows.map(r => r.id)).size < rows.length) throw new Say(400, 'These aren\'t rows of a form.');
    const { at: saved, day: now } = moment(e.savedAt), taken = ids => send(q, a, 200, { rows: ids.map(id => ({ id, values: {} })) });
    const before = store.has(f.id, key); if (before) return taken(before);
    // It may be on its way in at this moment, sent again by someone who couldn't wait.
    const name = `${f.id} ${key}`, same = taking.get(name); if (same) { await same; const done = store.has(f.id, key); if (done) return taken(done); }
    if (f.closed || f.ends !== null && f.ends < Date.now() && (saved > f.ends || Date.now() > f.ends + LATE)) throw new Say(410, 'This form is closed.');
    const held = store.held(f.id); if (held.n >= most.entries || held.bytes >= most.held) throw new Say(410, 'This form is full.');
    if (checker.busy >= most.waiting) throw new Say(503, 'Busy.', { 'Retry-After': '5' });
    const work = checker.ask({ ask: 'check', book: JSON.parse(f.book), sheet: f.sheet, rows: rows.map(({ id, values }) => ({ id, values })), now }); taking.set(name, work);
    const got = await work; if (taking.get(name) === work) taking.delete(name);
    if (!got.done) { if (got.bad) throw new Say(422, { problems: [], message: got.message }); throw Error(got.message); }
    if (got.done.problems) throw new Say(422, { problems: got.done.problems });
    if (!store.form(f.id)) throw new Say(404, 'There is no such form.'); // withdrawn meanwhile
    store.add(f.id, key, new Date(saved).toISOString(), got.done.rows); taken(rows.map(r => r.id));
  }

  /** Everything that only the owner may do. */
  async function owner(q, a, path, url) {
    const ip = who(q), key = /^Bearer (\S{1,200})$/.exec(q.headers.authorization ?? '')?.[1];
    if (!key || !store.isKey(key)) { const wait = tries.take(ip); throw wait ? slow(wait) : new Say(401, 'That isn\'t the key.'); }
    const [, id, what] = /^forms(?:\/([\w-]{22})(?:\/(entries|csv)(?:\/\d+)?)?)?$/.exec(path) ?? [], f = id && store.form(id); if (!path.startsWith('forms') || path !== 'forms' && !f) throw new Say(404, 'There is no such form.');
    const when = v => { if (v === undefined || v === null) return null; if (!Number.isSafeInteger(v) || v < 0) throw new Say(400, 'That isn\'t a time.'); return v; };
    if (!id) {
      if (q.method === 'GET') return send(q, a, 200, { forms: store.forms() });
      if (q.method !== 'POST') throw new Say(405, 'Not that.');
      const b = await body(q, most.book); if (typeof b.sheet !== 'string') throw new Say(400, 'Say which sheet.');
      const ends = when(b.ends), got = await checker.ask({ ask: 'share', book: b.book, sheet: b.sheet }); if (!got.done) throw new Say(got.bad ? 422 : 500, got.message);
      const { book, sheet, notes, questions } = got.done, title = (typeof b.title === 'string' && b.title.trim() || book.name).slice(0, 200);
      // `look`: what would go out, without sharing anything yet.
      if (b.look) return send(q, a, 200, { title, notes, questions });
      return send(q, a, 201, { id: store.share({ title, sheet, book, questions, notes, ends }), title, notes, questions });
    }
    if (what === 'csv' && q.method === 'GET') { a.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="entries.csv"' }); return pipeline(Readable.from(csv(f.questions, store.all(id))), a).catch(() => a.destroy()); }
    if (what === 'entries') {
      const n = Number(path.split('/')[3] ?? NaN); if (q.method === 'DELETE' && n) { if (!store.forget(id, n)) throw new Say(404, 'It isn\'t there.'); return send(q, a, 200, {}); }
      if (q.method !== 'GET') throw new Say(405, 'Not that.'); return send(q, a, 200, { questions: f.questions, entries: store.entries(id, Math.max(0, Math.trunc(Number(url.searchParams.get('after'))) || 0)) });
    }
    if (q.method === 'DELETE') { store.drop(id); return send(q, a, 200, {}); }
    if (q.method === 'POST') { const b = await body(q, 1000); store.set(id, b.closed === undefined ? f.closed : b.closed === true, b.ends === undefined ? f.ends : when(b.ends)); return send(q, a, 200, {}); }
    throw new Say(405, 'Not that.');
  }

  async function route(q, a) {
    let url; try { url = new URL(q.url, 'http://x'); } catch { throw new Say(400, 'That isn\'t an address.'); }
    const path = url.pathname, get = q.method === 'GET' || q.method === 'HEAD';
    for (const [k, v] of Object.entries({ 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' })) a.setHeader(k, v);
    if (get && served.has(path.slice(1)) && !path.endsWith('.html')) return file(q, a, path.slice(1));
    if (get && (path === '/' || path === '/owner')) return file(q, a, 'app/owner.html');
    if (path.startsWith('/api/')) return owner(q, a, path.slice(5), url);
    const [, id, what] = /^\/f\/([\w-]{22})(?:\/(book|entries))?$/.exec(path) ?? [], f = id && store.form(id);
    if (get && id && !what) return file(q, a, 'app/form.html', f ? 200 : 404);
    if (!f) throw new Say(404, 'There is no such form.');
    if (what === 'book' && get) { if (over(f)) throw new Say(410, 'This form is closed.'); const wait = opening.take(who(q)); if (wait) throw slow(wait); const b = book(f), br = /\bbr\b/.test(q.headers['accept-encoding'] ?? ''); return send(q, a, 200, br ? b.small : b.plain, { Vary: 'Accept-Encoding', ...(br ? { 'Content-Encoding': 'br' } : {}) }); }
    if (what === 'entries' && q.method === 'POST') return entry(q, a, f);
    throw new Say(405, 'Not that.');
  }
  const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, (q, a) => {
    route(q, a).catch(e => {
      if (!(e instanceof Say)) { console.error(e); e = new Say(500, 'Something went wrong here.'); }
      if (a.headersSent) return a.destroy(); if (!q.complete) e.headers = { ...e.headers, Connection: 'close' }; send(q, a, e.status, e.body, e.headers);
    });
  });
  server.maxConnections = most.connections; server.maxRequestsPerSocket = 200; server.setTimeout(most.idle); // also ends those who never read what they asked for
  // Reading a little now and then isn't idle, so there is an end to every connection.
  server.on('connection', c => { const end = setTimeout(() => c.destroy(), most.life); c.once('close', () => clearTimeout(end)); });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { port: server.address().port, store, connections: () => new Promise(ok => server.getConnections((_, n) => ok(n))), close: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await checker.close(); store.close(); } };
}

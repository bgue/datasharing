// A small server for Gridlet: shares a form by link and keeps what people hand in. See README.md.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { brotliCompressSync, constants, createBrotliDecompress, createGzip } from 'node:zlib';
import { Checker } from './checker.mjs';
import { csv } from './csv.mjs';
import { briefing, json as jsonOf, table } from './data.mjs';
import { sheetId, Trouble } from './google.mjs';
import { address, EVERY, Passing } from './passing.mjs';
import { Store } from './store.mjs';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', wasm: 'application/wasm' };
const FILES = ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.wasm', 'gridlet_scripts.wasm', 'gridlet_core.js', 'gridlet-fallback.js', 'gridlet-windows.js', 'gridlet-search.js', 'gridlet-forms.js', 'gridlet-questions.js', 'gridlet-files.js', 'gridlet-excel.js', 'gridlet-beside.js', 'gridlet-tiny.js'], APP = ['g.html', 'g.js', 'tiny.html', 'tiny.js', 'sheet.html', 'sheet.js', 'form.html', 'form.js', 'owner.html', 'owner.js', 'app.css'];
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data: blob:; worker-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
/** Entries made before a form ended still count if they come soon after: a tablet may have been offline. */
const LATE = 14 * 864e5;
const MB = 1024 * 1024;
/** `answers`: an entry without its photos. `held`: all entries of one form. `coming`, `each`: what is on its way in at one time, from everyone and from one address. `sent`: photos from one address in an hour. */
export const LIMITS = { entry: 30 * MB, answers: 256 * 1024, photo: 2 * MB, book: 30 * MB, tiny: MB / 2, tinyRows: 200, tinyCols: 30, coming: 300 * MB, each: 120 * MB, sent: 300 * MB, rows: 50, adding: 1000, entries: 100_000, held: 2048 * MB, connections: 1000, idle: 60_000, life: 30 * 60_000, waiting: 200, perMinute: 120, tries: 10 };

class Say extends Error { constructor(status, body, headers = {}) { super(String(status)); Object.assign(this, { status, body: typeof body === 'string' ? { message: body } : body, headers }); } }
/** So many a minute (or another span) for each address, and as many at once. */
class Pace {
  #seen = new Map(); constructor(most, span = 60_000) { this.most = most; this.span = span; }
  /** Seconds to wait, or 0. */
  take(who, much = 1, now = Date.now()) {
    if (this.#seen.size > 10_000) for (const [k, x] of this.#seen) if (now - x.at > this.span) this.#seen.delete(k);
    const x = this.#seen.get(who) ?? { left: this.most, at: now }; x.left = Math.min(this.most, x.left + (now - x.at) / this.span * this.most); x.at = now; this.#seen.set(who, x);
    if (x.left < much) return Math.ceil((much - x.left) / this.most * this.span / 1000); x.left -= much; return 0;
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
/** Whether what isn't a photo, or something as plain, stays within this. Looked at before it is taken apart: 30 MB of tiny things would take seconds and a gigabyte. */
function lean(b, most) {
  let rest = 0, at = 0; for (let q; rest <= most && (q = b.indexOf(34, at)) >= 0; at = q + 1) if (q - at < 1000 || !/^[\w+/=\\-]*$/.test(b.latin1Slice(at, q))) rest += q + 1 - at;
  return rest + (rest > most ? 0 : b.length - at) <= most;
}
/** Whether it is a JPEG, and not one that would open to something enormous. */
function jpeg(b) {
  if (b.length < 100 || b.readUInt16BE(0) !== 0xffd8) return false;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) { const m = b[i + 1]; if (m === 0xff) { i++; continue; } if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 5), b.readUInt16BE(i + 7)].every(n => n > 0 && n <= 8192); i += 2 + b.readUInt16BE(i + 2); } return false;
}
const PHOTO = /^photo-[0-9a-f]{32}\.jpg$/;
const plain = v => v === null || ['string', 'boolean'].includes(typeof v) || typeof v === 'number' && Number.isFinite(v), json = v => plain(v) || Array.isArray(v) && v.length <= 1000 && v.every(x => plain(x) && x !== null);
const thing = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** `proxy`: it stands behind one, whose last `X-Forwarded-For` is the visitor. `google`, `mail`: ways to pass entries on, if there are any. `limits` and `passing` are for tests. */
export async function start({ data, port = 8080, host = '127.0.0.1', proxy = false, google = null, mail = null, limits = {}, passing = {}, here = new URL('.', import.meta.url), say = console.log }) {
  const most = { ...LIMITS, ...limits }; mkdirSync(data, { recursive: true, mode: 0o700 });
  const store = new Store(join(data, 'gridlet.db')), checker = new Checker(new URL('engine.mjs', here), new URL('files/', here), limits.thinking);
  // By itself, so that a big sheet of the owner's keeps nobody waiting.
  const sharer = new Checker(new URL('engine.mjs', here), new URL('files/', here), limits.thinking ?? 30_000, 1024);
  const pass = new Passing({ store, google, mail, ...passing });
  if (!store.hasKey()) say(`Your key, shown only now. Keep it safe:\n\n    ${store.newKey()}\n`);
  const served = new Map();
  for (const [folder, names] of [['files/', FILES], ['app/', APP]]) for (const n of names) { const bytes = await readFile(new URL(folder + n, here)); served.set(folder + n, { bytes, small: null, type: TYPES[n.split('.').pop()], tag: `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 22)}"` }); }
  const pace = new Pace(most.perMinute), opening = new Pace(most.perMinute), sent = new Pace(most.sent, 3600_000), books = new Map(), tries = new Pace(most.tries), taking = new Map();

  const who = q => home(proxy && q.headers['x-forwarded-for'] ? String(q.headers['x-forwarded-for']).split(',').at(-1) : q.socket.remoteAddress ?? '');
  /** What the page of a form fetches. The same bytes for everyone, so that many who ask at once take no more memory. */
  const book = f => {
    let b = books.get(f.id); if (b) books.delete(f.id); else { b = { plain: Buffer.from(`{"title":${JSON.stringify(f.title)},"sheet":${JSON.stringify(f.sheet)},"browse":${f.browse},"book":${f.book}}`) }; b.small = brotliCompressSync(b.plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }); }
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
  /** What came with big requests that aren't answered yet, by address. Small ones don't count, nor do the owner's: those always get through. */
  let coming = 0; const from = new Map(), release = q => { if (!q.held) return; const h = from.get(q.ip); coming -= q.held; h.bytes -= q.held; h.all.delete(q); q.held = 0; if (!h.all.size) from.delete(q.ip); };
  /** When there is no room, whoever takes the most of it makes way, not whoever came last. */
  const room = q => {
    const busy = () => { throw new Say(503, 'Busy.', { 'Retry-After': '10', Connection: 'close' }); }; if (from.get(q.ip).bytes > most.each) busy();
    while (coming > most.coming) { const [h] = [...from.values()].sort((a, b) => b.bytes - a.bytes), v = [...h.all].filter(x => x.reading).sort((a, b) => b.held - a.held)[0]; if (!v || v === q || h === from.get(q.ip)) busy(); v.cut = true; release(v); v.destroy(); }
  };
  const read = async (q, limit, owner) => {
    // Copied into one piece: kept apart, tiny ones would take hundreds of times the room they are counted for.
    let all = Buffer.alloc(16 * 1024), n = 0, times = 0; q.reading = true;
    try {
      for await (const c of q) {
        if (q.cut) break; if ((n += c.length) > limit) throw new Say(413, `This is too big. ${limit >= MB ? `${limit / MB} MB` : `${Math.ceil(limit / 1024)} KB`} is the most.`, { Connection: 'close' }); if (++times > 5000 + n / 100) throw new Say(400, 'This comes in too many pieces.', { Connection: 'close' });
        if (n > all.length) { const more = Buffer.alloc(Math.min(limit, Math.max(n, 2 * all.length))); all.copy(more); all = more; } c.copy(all, n - c.length);
        if (!owner && n > most.answers) { q.ip ??= who(q); let h = from.get(q.ip); if (!h) from.set(q.ip, h = { bytes: 0, all: new Set() }); const more = n - (q.held ?? 0); h.all.add(q); h.bytes += more; coming += more; q.held = n; room(q); }
      }
    } catch (e) { if (e instanceof Say) throw e; q.cut = true; } finally { q.reading = false; }
    if (q.cut) throw new Say(400, 'It stopped on the way.'); return all.subarray(0, n);
  };
  const typed = q => { if (!/^application\/json\b/i.test(q.headers['content-type'] ?? '')) throw new Say(415, 'Send JSON.'); }; // Another site's page can't send this type without asking first, and it is never told yes.
  const body = async (q, limit, owner = true) => {
    typed(q); const bytes = await read(q, limit, owner); if (!owner && !lean(bytes, most.answers + 64 * 1024)) throw new Say(413, `The answers are too long. ${most.answers / 1024} KB is the most.`);
    try { const v = JSON.parse(bytes.toString('utf8')); if (thing(v)) return v; } catch { /* below */ } throw new Say(400, 'That isn\'t JSON.');
  };
  /** Takes the rest and keeps none of it. A browser that is answered while it still sends may never see the answer. */
  const skip = async q => { let n = 0; try { for await (const c of q) if ((n += c.length) > most.entry) break; } catch { /* it left */ } };
  /** Too slow is this computer's fault and not the sheet's, so it may be tried again. */
  const unshared = got => got.slow ? new Say(503, 'This took too long, so nothing was shared. Try again, or share a smaller sheet.', { 'Retry-After': '60' }) : new Say(got.bad ? 422 : 500, got.message);
  const slow = wait => new Say(429, 'Too many at once. Wait a little.', { 'Retry-After': String(wait) });
  const over = f => f.closed || f.ends !== null && f.ends < Date.now();

  /** SPEC 8.3. The key and the entry go in together, so the same entry is recorded once however often it comes. */
  async function entry(q, a, f) {
    const wait = pace.take(who(q)); if (wait) throw slow(wait);
    typed(q); const key = q.headers['idempotency-key'], taken = ids => send(q, a, 200, { rows: ids.map(id => ({ id, values: {} })) }), before = typeof key === 'string' && store.has(f.id, key);
    // What can be said without reading it is said without reading it. There may be room again once the owner has made some, so nothing is lost.
    if (before) { await skip(q); return taken(before); } const closed = () => new Say(410, 'This form is closed.'), full = () => { const held = store.held(f.id); return (held.n >= most.entries || held.bytes >= most.held) && new Say(503, 'This form is full.', { 'Retry-After': '3600' }); };
    if (f.closed || f.ends !== null && Date.now() > f.ends + LATE) { await skip(q); throw closed(); } if (full()) { await skip(q); throw full(); }
    const { files = {}, ...e } = await body(q, most.entry, false);
    if (typeof key !== 'string' || !/^[\w-]{16,100}$/.test(key) || e.id !== key) throw new Say(400, 'An entry needs an Idempotency-Key, the same as its id.');
    const rows = e.rows; if (!Array.isArray(rows) || !rows.length || rows.length > most.rows || !rows.every(r => thing(r) && typeof r.id === 'string' && /^r\d{1,16}$/.test(r.id) && thing(r.values) && Object.keys(r.values).length <= 2000 && Object.values(r.values).every(json)) || new Set(rows.map(r => r.id)).size < rows.length) throw new Say(400, 'These aren\'t rows of a form.');
    if (!thing(files) || !Object.entries(files).every(([k, v]) => PHOTO.test(k) && typeof v === 'string')) throw new Say(400, 'These aren\'t photos.'); if (JSON.stringify(rows).length > most.answers) throw new Say(413, `The answers are too long. ${most.answers / 1024} KB is the most.`);
    const { at: saved, day: now } = moment(e.savedAt);
    // It may be on its way in at this moment, sent again by someone who couldn't wait.
    const name = `${f.id} ${key}`, same = taking.get(name); if (same) { await same; const done = store.has(f.id, key); if (done) return taken(done); }
    const since = store.has(f.id, key); if (since) return taken(since); // taken while this one was read
    if (f.ends !== null && f.ends < Date.now() && saved > f.ends) throw closed(); if (full()) throw full();
    if (checker.busy >= most.waiting) throw new Say(503, 'Busy.', { 'Retry-After': '5' });
    const work = checker.ask({ ask: 'check', book: JSON.parse(f.book), sheet: f.sheet, rows: rows.map(({ id, values }) => ({ id, values })), now }); taking.set(name, work);
    const got = await work; if (taking.get(name) === work) taking.delete(name);
    if (got.slow) throw new Say(503, 'Busy.', { 'Retry-After': '60' }); if (!got.done) { if (got.bad) throw new Say(422, { problems: [], message: got.message }); throw Error(got.message); }
    if (got.done.problems) throw new Say(422, { problems: got.done.problems });
    // Only those that a question asked for, and that really are pictures.
    const photos = new Map(), wrong = [];
    for (const { row, field, name } of got.done.photos) {
      if (photos.has(name)) continue; const text = Object.hasOwn(files, name) ? files[name] : '', bytes = text.length * .75 <= most.photo + 3 ? Buffer.from(text, 'base64') : null;
      if (!text) wrong.push({ row, field, message: 'The photo didn\'t come along. Add it again.' }); else if (!bytes) wrong.push({ row, field, message: `This photo is too big. ${most.photo / MB} MB is the most.` });
      else if (!jpeg(bytes)) wrong.push({ row, field, message: 'This isn\'t a photo.' }); else photos.set(name, bytes);
    }
    if (wrong.length) throw new Say(422, { problems: wrong });
    if (!store.form(f.id)) throw new Say(404, 'There is no such form.'); // withdrawn meanwhile
    if (photos.size) { let much = 0; for (const p of photos.values()) much += p.length; const wait = sent.take(who(q), much); if (wait) throw slow(wait); }
    store.add(f.id, key, new Date(saved).toISOString(), got.done.rows, photos); pass.came(f.id); taken(rows.map(r => r.id));
  }

  const when = v => { if (v === undefined || v === null) return null; if (!Number.isSafeInteger(v) || v < 0) throw new Say(400, 'That isn\'t a time.'); return v; };
  /** Sheets that anyone with the link can read. */
  async function ownSheets(q, a, path) {
    const [, id, what, tid] = /^sheets\/([\w-]{22}|[\w-]{12})(?:\/(tokens|added|edit)(?:\/([\w-]{22}))?)?$/.exec(path) ?? [], s = id && store.sheet(id); if (path !== 'sheets' && !s) throw new Say(404, 'There is no such sheet.');
    if (what === 'edit') { if (q.method !== 'POST' || tid || !s.small) throw new Say(405, 'Not that.'); return send(q, a, 200, { edit: store.newEdit(id) }); }
    if (what === 'added') { if (q.method !== 'GET' || tid) throw new Say(405, 'Not that.'); return send(q, a, 200, { columns: store.version(id)?.about?.columns.map(c => c.name) ?? [], added: store.added(id) }); }
    if (what === 'tokens') {
      if (q.method === 'DELETE' && tid) { if (!store.dropToken(id, tid)) throw new Say(404, 'It isn\'t there.'); return send(q, a, 200, {}); } if (q.method === 'GET' && !tid) return send(q, a, 200, { tokens: store.tokens(id) }); if (q.method !== 'POST' || tid) throw new Say(405, 'Not that.');
      const b = await body(q, 4000), name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) : ''; if (!name) throw new Say(400, 'Say what it is for.'); if (!store.version(id)?.about) throw new Say(409, 'Rows can only be added to a link for one sheet. Share that sheet by itself.'); if (store.tokens(id).length >= 20) throw new Say(409, '20 are the most for one sheet. Take one away first.');
      return send(q, a, 201, store.newToken(id, name, when(b.ends)));
    }
    if (id) { if (q.method === 'DELETE') { store.dropSheet(id); laid.delete(id); return send(q, a, 200, {}); } if (q.method !== 'POST') throw new Say(405, 'Not that.'); const b = await body(q, most.book);
      if (b.book !== undefined) {
        if (s.small) throw new Say(409, 'Change a tiny sheet at its own address.'); if (s.part === null) throw new Say(409, 'This link is from an older server. Make a new link for the new file.');
        return oneByOne(id, async () => {
          // Rows that apps added aren't in the owner's file, or only if they took them over. Only the owner knows.
          const added = store.howMany(id); if (added && !b.look && b.added !== 'keep' && b.added !== 'drop') throw new Say(409, { message: `Apps have added ${added === 1 ? '1 row' : `${added} rows`}. Say whether to keep them: "added" is "keep" or "drop".`, added });
          const rows = b.added === 'keep' ? store.added(id).flatMap(x => x.rows) : [], got = await sharer.ask({ ask: 'copy', book: b.book, sheet: JSON.parse(s.part), look: !!b.look, rows, now: today() }); if (!got.done) throw unshared(got);
          if (got.done.problems) { const [p] = got.done.problems; throw new Say(422, `The rows that apps added don't fit in this file${p.field ? ` ("${p.field}")` : ''}: ${p.message}`); }
          const { notes, size, about } = got.done; if (b.look) return send(q, a, 200, { notes, size, rows: about?.rows, added });
          if (!store.sheet(id)) throw new Say(404, 'There is no such sheet.'); const version = store.renew(id, got.done, { letGo: b.added === 'drop' }); laid.delete(id); return send(q, a, 200, { version, notes, size });
        });
      }
      store.setSheet(id, b.closed === undefined ? s.closed : b.closed === true, b.ends === undefined ? s.ends : when(b.ends)); return send(q, a, 200, {}); }
    if (q.method === 'GET') return send(q, a, 200, { sheets: store.sheets() }); if (q.method !== 'POST') throw new Say(405, 'Not that.');
    const b = await body(q, most.book); if (b.tiny) return makeTiny(q, a, b); if (b.sheet !== null && typeof b.sheet !== 'string') throw new Say(400, 'Say which sheet, or null for all.');
    const ends = when(b.ends), got = await sharer.ask({ ask: 'copy', book: b.book, sheet: b.sheet, look: !!b.look }); if (!got.done) throw unshared(got);
    const { notes, size } = got.done, title = (typeof b.title === 'string' && b.title.trim() || got.done.title || 'Sheet').slice(0, 200); if (b.look) return send(q, a, 200, { title, notes, size });
    return send(q, a, 201, { id: store.lay({ ...got.done, title, sheet: b.sheet, ends }), title, notes, size });
  }
  /** Whether a sheet is small enough to stand at a short address and be saved again and again. */
  const fits = got => {
    if (!got.done) throw unshared(got); const { size, used, sheets } = got.done; if (sheets !== 1) throw new Say(422, 'A tiny sheet is one sheet. Choose which.');
    if (!used || used.rows > most.tinyRows || used.cols > most.tinyCols || size > most.tiny) throw new Say(413, `This is too big for a tiny sheet. ${most.tinyRows} rows, ${most.tinyCols} columns and ${most.tiny / 1024} KB are the most.`); return got.done;
  };
  const EMPTY = title => ({ gridlet: '0.1', name: title, region: '', looks: [], names: [], scripts: [], sheets: [{ id: 's1', name: 'Sheet 1', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 0, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns: [], cells: [] }] });
  /** A small spreadsheet at a short address, `/g/<12 letters>`. It answers with the key for changing it, which is only said now. */
  async function makeTiny(q, a, b) {
    if (b.sheet !== undefined && b.sheet !== null && typeof b.sheet !== 'string') throw new Say(400, 'Say which sheet, or null if there is only one.'); const ends = when(b.ends), name = typeof b.title === 'string' ? b.title.trim().slice(0, 200) : '';
    const done = fits(await sharer.ask({ ask: 'copy', book: b.book ?? { ...EMPTY(name || 'Sheet'), region: typeof b.region === 'string' ? b.region.slice(0, 20) : 'en-US' }, sheet: b.sheet ?? null, look: !!b.look })), title = name || (done.title || 'Sheet').slice(0, 200), { notes, size } = done; if (b.look) return send(q, a, 200, { title, notes, size });
    const edit = randomBytes(18).toString('base64url'); return send(q, a, 201, { id: store.lay({ ...done, title, sheet: null, ends, edit }), edit, title, notes, size });
  }
  /** Saved back to its address by someone with the key, if nobody saved a newer one meanwhile. */
  async function saveTiny(q, a, id, s) {
    const ip = who(q), wait = pace.take(ip); if (wait) throw slow(wait); const maker = !!q.headers.authorization || !s.fill, others = q.headers['x-others']; if (maker) editor(q, id); if (others !== undefined && (!maker || !['read', 'change'].includes(others))) throw new Say(400, 'X-Others is "read" or "change", and only whoever has the key can say so.'); const match = q.headers['if-match']; if (!match) throw new Say(428, 'Send If-Match with the ETag you got, or nobody would notice that somebody else has saved a newer one.');
    const book = await body(q, most.tiny + 64 * 1024, maker); if (waitingToAdd >= 20) throw new Say(503, 'Busy.', { 'Retry-After': '5' }); waitingToAdd++;
    try {
      await oneByOne(id, async () => {
        const stale = () => { const now = store.sheet(id); if (!now || over(now)) throw new Say(410, 'This sheet isn\'t shared any more.'); if (!maker && !now.fill) throw new Say(403, 'This sheet is only for reading now.'); if (match !== '*' && match.replace(/^W\//, '') !== tagOf(id)) throw new Say(412, 'Somebody else has saved a newer one. Get it first, or send its ETag to replace it.', { ETag: tagOf(id) }); }; stale();
        const done = fits(await sharer.ask(maker ? { ask: 'copy', book, sheet: null } : { ask: 'fill', data: store.sheetData(id), book, now: today() })); stale();
        // The rows that apps added are in the one it was made from, so they aren't kept apart any longer.
        const version = store.renew(id, done, { letGo: store.howMany(id) > 0, ...(others ? { fill: others === 'change' } : {}) }); laid.delete(id); send(q, a, 200, { version, notes: done.notes, size: done.size }, { ETag: tagOf(id) });
      });
    } finally { waitingToAdd--; }
  }
  const tagOf = id => `"${store.version(id)?.n ?? 0}-${store.sheet(id).made}-gridlet"`;
  const editor = (q, id) => { const key = /^Bearer (\S{1,200})$/.exec(q.headers.authorization ?? '')?.[1]; if (!key || !store.mayEdit(id, key)) { const wait = tries.take(who(q)); throw wait ? slow(wait) : new Say(401, 'Changing this sheet needs its key, sent as "Authorization: Bearer <key>".', { 'WWW-Authenticate': 'Bearer' }); } };
  /** The last few that were asked for, compressed. Everyone gets the same bytes. */
  const laid = new Map(), LAID = 64 * MB;
  const lie = id => { let b = laid.get(id); laid.delete(id); laid.set(id, b ??= store.sheetData(id)); let all = 0; for (const x of laid.values()) all += x.length; for (const [k, x] of laid) { if (all <= LAID || k === id) break; laid.delete(k); all -= x.length; } return b; };

  /** Everything that only the owner may do. */
  async function owner(q, a, path, url) {
    const ip = who(q), key = /^Bearer (\S{1,200})$/.exec(q.headers.authorization ?? '')?.[1];
    if (!key || !store.isKey(key)) { const wait = tries.take(ip); throw wait ? slow(wait) : new Say(401, 'That isn\'t the key.'); }
    if (/^sheets(\/|$)/.test(path)) return ownSheets(q, a, path);
    const [, id, what] = /^forms(?:\/([\w-]{22})(?:\/(entries|csv|google|mail)(?:\/\d+(?:\/photo-[0-9a-f]{32}\.jpg)?)?)?)?$/.exec(path) ?? [], f = id && store.form(id); if (!path.startsWith('forms') || path !== 'forms' && !f) throw new Say(404, 'There is no such form.');
    if (!id) {
      if (q.method === 'GET') return send(q, a, 200, { forms: store.forms().map(f => ({ ...f, passes: pass.about(f.id) })), can: { google: google?.email ?? null, mail: mail?.from ?? null } });
      if (q.method !== 'POST') throw new Say(405, 'Not that.');
      const b = await body(q, most.book); if (typeof b.sheet !== 'string') throw new Say(400, 'Say which sheet.');
      const ends = when(b.ends), got = await sharer.ask({ ask: 'share', book: b.book, sheet: b.sheet }); if (!got.done) throw unshared(got);
      const { book, sheet, notes, questions } = got.done, title = (typeof b.title === 'string' && b.title.trim() || book.name).slice(0, 200);
      // `look`: what would go out, without sharing anything yet.
      if (b.look) return send(q, a, 200, { title, notes, questions });
      return send(q, a, 201, { id: store.share({ title, sheet, book, questions, notes, ends }), title, notes, questions });
    }
    if (what === 'google' || what === 'mail') {
      if (q.method === 'DELETE') { pass.drop(id, what); return send(q, a, 200, {}); } if (q.method !== 'POST') throw new Say(405, 'Not that.'); const b = await body(q, 4000);
      if (b.again) { if (!pass.again(id, what)) throw new Say(404, 'It isn\'t passed on.'); return send(q, a, 200, {}); } if (what === 'google' ? !google : !mail) throw new Say(409, `The server wasn't started with --${what}. Its guide says how.`);
      try {
        if (what === 'google') { const to = sheetId(b.sheet); if (!to) throw new Say(400, 'Copy the address of the Google sheet from your browser. It starts with https://docs.google.com/spreadsheets/'); await pass.toGoogle(id, to); }
        else {
          const to = String(b.to ?? '').split(/[\s,;]+/).filter(Boolean); if (!to.length || to.length > 5 || !to.every(address)) throw new Say(400, 'Write one mail address, or up to five.'); if (!Object.hasOwn(EVERY, b.every)) throw new Say(400, 'Say how often: soon, hour or day.');
          let page; try { page = new URL(b.page); } catch { /* below */ } if (!page || !/^https?:$/.test(page.protocol)) throw new Say(400, 'Say the address of this page.'); await pass.toMail(id, to, b.every, page.origin + '/');
        }
      } catch (e) { if (e instanceof Trouble) throw new Say(422, e.message); throw e; } return send(q, a, 200, pass.about(id));
    }
    if (what === 'csv' && q.method === 'GET') { a.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="entries.csv"' }); return pipeline(Readable.from(csv(f.questions, store.all(id))), a).catch(() => a.destroy()); }
    const pic = /\/(\d+)\/(photo-[0-9a-f]{32}\.jpg)$/.exec(path); if (pic) { const p = q.method === 'GET' && what === 'entries' && store.photo(id, +pic[1], pic[2]); if (!p) throw new Say(404, 'It isn\'t there.'); return send(q, a, 200, p, { 'Content-Type': 'image/jpeg' }); }
    if (what === 'entries' && q.method === 'DELETE' && path.endsWith('entries')) {
      const [first, last] = ['from', 'to'].map(k => Number(url.searchParams.get(k) || NaN)); if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) throw new Say(400, 'Say from when and to when.'); return send(q, a, 200, { gone: store.forgetMany(id, first, last) });
    }
    if (what === 'entries') {
      const n = Number(path.split('/')[3] ?? NaN); if (q.method === 'DELETE' && n) { if (!store.forget(id, n)) throw new Say(404, 'It isn\'t there.'); return send(q, a, 200, {}); }
      if (q.method !== 'GET') throw new Say(405, 'Not that.'); return send(q, a, 200, { questions: f.questions, entries: store.entries(id, Math.max(0, Math.trunc(Number(url.searchParams.get('after'))) || 0)) });
    }
    if (q.method === 'DELETE') { pass.gone(id); store.drop(id); return send(q, a, 200, {}); }
    if (q.method === 'POST') { const b = await body(q, 1000); store.set(id, b.closed === undefined ? f.closed : b.closed === true, b.ends === undefined ? f.ends : when(b.ends), b.browse === undefined ? f.browse : b.browse === true); books.delete(id); return send(q, a, 200, {}); }
    throw new Say(405, 'Not that.');
  }

  const today = () => (Date.now() - EPOCH) / 864e5;
  /** What changes a sheet waits for what changed it before, or one would undo the other. */
  const turns = new Map(), oneByOne = (id, f) => { const t = (turns.get(id) ?? Promise.resolve()).then(f), end = t.catch(() => {}).then(() => { if (turns.get(id) === end) turns.delete(id); }); turns.set(id, end); return t; };
  /** Rows from an app, with a token that the owner made for it. They go in together or not at all, and once however often they come. */
  async function addRows(q, a, id, s) {
    const ip = who(q), token = /^Bearer (\S{1,200})$/.exec(q.headers.authorization ?? '')?.[1], wait = pace.take(ip); if (wait) throw slow(wait);
    const t = token && store.token(id, token); if (!t || t.ends !== null && t.ends < Date.now()) { const wait = tries.take(ip); throw wait ? slow(wait) : new Say(401, t ? 'This token has ended. Ask the owner of the sheet for a new one.' : 'Adding rows needs a token from the owner of the sheet, sent as "Authorization: Bearer <token>".', { 'WWW-Authenticate': 'Bearer' }); }
    const key = q.headers['idempotency-key']; if (typeof key !== 'string' || !/^[\w-]{16,100}$/.test(key)) throw new Say(400, 'Send an Idempotency-Key with 16 to 100 letters, digits, - or _. Use a new one for new rows, and the same one when you send the same rows again.');
    const { rows } = await body(q, most.answers, false); if (!Array.isArray(rows) || !rows.length || rows.length > most.adding || !rows.every(r => thing(r) && Object.keys(r).length <= 2000 && Object.values(r).every(json))) throw new Say(400, `Send { "rows": [ { "<column>": <value> } ] }, with 1 to ${most.adding.toLocaleString('en')} rows.`);
    if (waitingToAdd >= 20) throw new Say(503, 'Busy.', { 'Retry-After': '5' }); waitingToAdd++;
    try {
      await oneByOne(id, async () => {
        const before = store.wasAdded(id, key); if (before) return send(q, a, 200, { added: before.count, version: before.version });
        const now = store.sheet(id); if (!now || over(now) || !store.token(id, token)) throw new Say(410, 'This sheet isn\'t shared any more.');
        const got = await sharer.ask({ ask: 'append', data: store.sheetData(id), rows, now: today() }); if (got.slow) throw new Say(503, 'This took too long, so nothing was added. Try again later.', { 'Retry-After': '60' }); if (!got.done) { if (got.bad) throw new Say(422, { problems: [], message: got.message }); throw Error(got.message); }
        if (got.done.problems) throw new Say(422, { message: 'Nothing was added. Put these right and send all the rows again.', problems: got.done.problems });
        if (!store.sheet(id)) throw new Say(410, 'This sheet isn\'t shared any more.'); const version = store.renew(id, { ...got.done, notes: null }, { came: { key, token: t, rows } }); laid.delete(id); send(q, a, 201, { added: rows.length, version });
      });
    } finally { waitingToAdd--; }
  }
  let waitingToAdd = 0;
  /** `/s/<sheet>.md`, `.json` and `.csv`, `.gridlet` for the sheet itself, and with `@3` in front one that never changes. Anyone with the address may read it, from any page. */
  async function forApps(q, a, url, id, fixed, kind) {
    a.setHeader('Access-Control-Allow-Origin', '*'); a.setHeader('Access-Control-Expose-Headers', 'ETag, Retry-After, X-Title, X-Others');
    if (q.method === 'OPTIONS') { a.writeHead(204, { 'Access-Control-Allow-Methods': fixed ? 'GET, HEAD' : id.length === 12 ? 'GET, HEAD, POST, PUT' : 'GET, HEAD, POST', 'Access-Control-Allow-Headers': 'Authorization, If-Match, X-Others, Content-Type, Idempotency-Key, If-None-Match, Cache-Control', 'Access-Control-Max-Age': '86400' }); return a.end(); }
    // An address ends up in lists of what was opened, and is passed on. A token must not.
    if (['token', 'key', 'access_token', 'auth'].some(k => url.searchParams.has(k))) throw new Say(400, 'Never put a token in an address. Send it as "Authorization: Bearer <token>", and ask the owner for a new one, as this one may have been seen.');
    const adds = q.method === 'POST' && !fixed && kind === 'json', puts = q.method === 'PUT' && !fixed && kind === 'gridlet' && id.length === 12; if (!adds && !puts && q.method !== 'GET' && q.method !== 'HEAD') throw new Say(405, 'Rows can be read here, and added with a token. Nothing else.', { Allow: fixed || kind !== 'json' ? 'GET, HEAD' : 'GET, HEAD, POST' });
    const s = store.sheet(id); if (!s) throw new Say(404, 'There is no such sheet.'); if (over(s)) throw new Say(410, 'This sheet isn\'t shared any more.'); if (adds) return addRows(q, a, id, s); if (puts) return saveTiny(q, a, id, s); const wait = opening.take(who(q)); if (wait) throw slow(wait);
    if (kind === 'gridlet') {
      // Said on opening, not only when somebody wants to save.
      if (q.headers.authorization && s.small) editor(q, id);
      if (fixed) throw new Say(404, 'Of earlier versions only the data is kept.'); const headers = { 'Cache-Control': 'private, no-cache', ETag: tagOf(id), 'X-Title': encodeURIComponent(s.title), ...(s.small ? { 'X-Others': s.fill ? 'change' : 'read' } : {}), 'Cross-Origin-Resource-Policy': 'cross-origin', Vary: 'Accept-Encoding', 'Content-Type': 'application/json; charset=utf-8' };
      if ((q.headers['if-none-match'] ?? '').replace(/^W\//, '') === headers.ETag) { a.writeHead(304, headers); return a.end(); } return whole(q, a, lie(id), headers);
    }
    const v = store.version(id, fixed && +fixed); if (!v) throw fixed ? new Say(404, 'There is no such version, or not any more.') : new Say(409, 'This link is from an older server. Its owner can share the sheet again.');
    if (!v.about) throw new Say(409, 'This link has no data for apps, as it is for several sheets, or for one that is very long. Its owner can share one sheet by itself.');
    const number = (k, none) => { const t = url.searchParams.get(k); if (t === null) return none; if (!/^\d{1,9}$/.test(t)) throw new Say(400, `${k} must be a whole number, 0 or more.`); return +t; };
    const takes = !fixed && store.tokens(id).some(t => t.ends === null || t.ends > Date.now()), from = Math.min(number('from', 0), v.about.rows), count = Math.min(number('count', v.about.rows), v.about.rows - from), headers = { 'Cache-Control': fixed ? 'private, max-age=31536000, immutable' : 'private, no-cache', ETag: `"${v.n}-${kind}-${from}-${count}${kind === 'md' && takes ? '-adds' : ''}"`, 'Cross-Origin-Resource-Policy': 'cross-origin', Vary: 'Accept-Encoding' };
    if ((q.headers['if-none-match'] ?? '').split(/\s*,\s*/).some(t => t.replace(/^W\//, '') === headers.ETag)) { a.writeHead(304, headers); return a.end(); }
    if (kind === 'md') { const host = /^[\w.:[\]-]{1,253}$/.test(q.headers.host ?? '') ? q.headers.host : 'localhost', scheme = proxy && /^https?$/.test(q.headers['x-forwarded-proto'] ?? '') ? q.headers['x-forwarded-proto'] : proxy ? 'https' : 'http'; return send(q, a, 200, briefing(v, `${scheme}://${host}/${s.small ? 'g' : 's'}/${id}`, takes), { ...headers, 'Content-Type': 'text/markdown; charset=utf-8' }); }
    const small = /\bgzip\b/.test(q.headers['accept-encoding'] ?? ''), rows = store.rows(id, v.n, from, count), text = kind === 'csv' ? table(v, rows) : jsonOf(v, rows, { from, count });
    a.writeHead(200, { ...headers, 'Content-Type': kind === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8', ...(small ? { 'Content-Encoding': 'gzip' } : {}) }); if (q.method === 'HEAD') return a.end();
    return pipeline(Readable.from(text), ...(small ? [createGzip({ level: 4 })] : []), a).catch(() => a.destroy());
  }
  /** A sheet as it lies here, compressed or not. */
  const whole = (q, a, data, headers) => {
    if (/\bbr\b/.test(q.headers['accept-encoding'] ?? '')) return send(q, a, 200, data, { ...headers, 'Content-Encoding': 'br' });
    a.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); if (q.method === 'HEAD') return a.end(); return pipeline(Readable.from([data]), createBrotliDecompress(), a).catch(() => a.destroy());
  };
  /** The page of a sheet names the address for assistants, for one that was given this address. */
  const page = (q, a, id) => { const v = store.version(id); return send(q, a, 200, served.get('app/sheet.html').bytes.toString().replace(/<!--apps-->/g, () => v?.about ? `<link rel="alternate" type="text/markdown" href="/s/${id}.md">` : '').replace(/<!--for-->/g, () => v?.about ? `<p class="apps"><a href="/s/${id}.md">For apps and assistants</a></p>` : ''), { 'Content-Type': TYPES.html, 'Cache-Control': 'no-cache' }); };

  /** A tiny sheet asks for nothing secret, and only changes with a key that the other site would have to know. So any site may show it in a frame. */
  const framed = a => a.setHeader('Content-Security-Policy', POLICY.replace("frame-ancestors 'none'", 'frame-ancestors *'));

  async function route(q, a) {
    let url; try { url = new URL(q.url, 'http://x'); } catch { throw new Say(400, 'That isn\'t an address.'); }
    const path = url.pathname, get = q.method === 'GET' || q.method === 'HEAD';
    for (const [k, v] of Object.entries({ 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' })) a.setHeader(k, v);
    if (get && served.has(path.slice(1)) && !path.endsWith('.html')) return file(q, a, path.slice(1));
    if (get && (path === '/' || path === '/owner')) return file(q, a, 'app/owner.html');
    if (path.startsWith('/api/')) return owner(q, a, path.slice(5), url);
    const [, did, fixed, kind] = /^\/(?:s(?=\/[\w-]{22}[@.])|g(?=\/[\w-]{12}[@.]))\/([\w-]+)(?:@([1-9]\d{0,8}))?\.(md|json|csv|gridlet)$/.exec(path) ?? []; if (did) return forApps(q, a, url, did, fixed, kind);
    const g = /^\/g\/([\w-]{12})$/.exec(path)?.[1];
    if (g) { if (!get) throw new Say(405, 'Not that.'); framed(a); return file(q, a, 'app/g.html', store.sheet(g)?.small ? 200 : 404); }
    const tiny = /^\/t\/([\w-]{22}|[\w-]{12})$/.exec(path)?.[1];
    if (tiny) { if (!get) throw new Say(405, 'Not that.'); framed(a); return file(q, a, 'app/tiny.html', store.sheet(tiny) ? 200 : 404); }
    const [, sid, sbook] = /^\/s\/([\w-]{22})(\/book)?$/.exec(path) ?? [];
    if (sid) {
      const s = store.sheet(sid); if (!get) throw new Say(405, 'Not that.'); if (!sbook) return s ? page(q, a, sid) : file(q, a, 'app/sheet.html', 404); if (!s) throw new Say(404, 'There is no such sheet.'); if (over(s)) throw new Say(410, 'This sheet isn\'t shared any more.');
      const wait = opening.take(who(q)); if (wait) throw slow(wait); return whole(q, a, lie(sid), { 'X-Title': encodeURIComponent(s.title), 'X-Made': String(s.made), Vary: 'Accept-Encoding' });
    }
    const [, id, what] = /^\/f\/([\w-]{22})(?:\/(book|entries))?$/.exec(path) ?? [], f = id && store.form(id);
    if (get && id && !what) return file(q, a, 'app/form.html', f ? 200 : 404);
    if (!f) throw new Say(404, 'There is no such form.');
    if (what === 'book' && get) { if (over(f)) throw new Say(410, 'This form is closed.'); const wait = opening.take(who(q)); if (wait) throw slow(wait); const b = book(f), br = /\bbr\b/.test(q.headers['accept-encoding'] ?? ''); return send(q, a, 200, br ? b.small : b.plain, { Vary: 'Accept-Encoding', ...(br ? { 'Content-Encoding': 'br' } : {}) }); }
    if (what === 'entries' && q.method === 'POST') return entry(q, a, f);
    if (what === 'entries' && q.method === 'GET') {
      // Only where the owner has said so. A closed form shows nothing.
      if (!f.browse) throw new Say(403, 'Earlier entries can\'t be looked at here.'); if (over(f)) throw new Say(410, 'This form is closed.'); const wait = opening.take(who(q)); if (wait) throw slow(wait);
      const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER); if (!Number.isSafeInteger(before) || before < 0) throw new Say(400, 'That isn\'t a place to go on from.');
      return send(q, a, 200, store.browse(id, (url.searchParams.get('find') ?? '').slice(0, 200), before));
    }
    throw new Say(405, 'Not that.');
  }
  const server = http.createServer({ requestTimeout: 5 * 60_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, (q, a) => {
    route(q, a).catch(e => {
      if (!(e instanceof Say)) { console.error(e); e = new Say(500, 'Something went wrong here.'); }
      if (a.headersSent) return a.destroy(); if (!q.complete) e.headers = { ...e.headers, Connection: 'close' }; send(q, a, e.status, e.body, e.headers);
    }).finally(() => release(q));
  });
  server.maxConnections = most.connections; server.maxRequestsPerSocket = 200; server.setTimeout(most.idle); // also ends those who never read what they asked for
  // Reading a little now and then isn't idle, so there is an end to every connection.
  server.on('connection', c => { const end = setTimeout(() => c.destroy(), most.life); c.once('close', () => clearTimeout(end)); });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { port: server.address().port, store, connections: () => new Promise(ok => server.getConnections((_, n) => ok(n))), close: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await pass.close(); await checker.close(); await sharer.close(); store.close(); } };
}

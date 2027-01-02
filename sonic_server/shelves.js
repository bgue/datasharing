'use strict';
/* The server's copy of each phone's My tapes list, so a phone that forgets gets them back.

   DATA/shelves/lists/<id>/shelf.json    { v, made, seen, phones: [hash], tapes: { id: rev }, gone: { id: when } }
   DATA/shelves/lists/<id>/t-<tape>.json one tape, as sonic-shelf.js keeps it
   DATA/shelves/phones/<hash>.json       { s: list id }   whose cookie opens which list
   DATA/shelves/moves/<hash>.json        { s, at }        a code for one more phone: works once, for 10 minutes

   A phone holds a random cookie that page scripts can't read, and only its hash is stored here. No names, no logins.
   A list goes KEEP_DAYS (372, a year and a week) after its last visit. Lists are never removed to make room.
   Every change to a tape gives it a new rev. A phone says which rev it started from, so two phones changing the same
   tape both keep their work: the second one is told, and makes its own a second tape. */
const fsp = require('fs').promises, path = require('path'), crypto = require('crypto');
const COOKIE = 'sonic_tapes', DAY = 86400e3, MOVE_MS = 10 * 60e3, MAX_TAPES = 120, MAX_TAPE = 256 * 1024, MAX_LIST = 8 * 1024 * 1024, REPLY = 1024 * 1024, MAX_PHONES = 12;
const ID = /^[A-Za-z0-9]{1,40}$/, TOKEN = /^[A-Za-z0-9_-]{32}$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

module.exports = function createShelves({ dataDir, keepDays, writeJsonAtomic, badTape, tapeName, roomFor }) {
  const root = path.join(dataDir, 'shelves'), LISTS = path.join(root, 'lists'), PHONES = path.join(root, 'phones'), MOVES = path.join(root, 'moves');
  const ready = Promise.all([LISTS, PHONES, MOVES].map(d => fsp.mkdir(d, { recursive: true })));
  const readJson = async (f) => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return null; throw e; } };
  const listFile = (s) => path.join(LISTS, s, 'shelf.json'), tapeFile = (s, id) => path.join(LISTS, s, 't-' + id + '.json');
  const lines = new Map();   // one change at a time for each list
  function inLine(s, fn) { const go = (lines.get(s) || Promise.resolve()).then(fn), end = go.catch(() => {}); lines.set(s, end); end.then(() => { if (lines.get(s) === end) lines.delete(s); }); return go; }
  const old = (L) => Date.now() - L.seen > keepDays * DAY;

  function token(req) { const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(req.headers.cookie || ''); return m && TOKEN.test(m[1]) ? m[1] : ''; }
  function cookie(tok, https) { return `${COOKIE}=${tok}; Path=/api/shelf; Max-Age=${keepDays * 86400}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`; }
  async function find(tok) { if (!tok) return ''; await ready; const p = await readJson(path.join(PHONES, sha(tok) + '.json')); if (!p) return ''; const L = await readJson(listFile(p.s)); return L && !old(L) ? p.s : ''; }
  async function addPhone(s, L) {
    const tok = crypto.randomBytes(24).toString('base64url'), h = sha(tok); await writeJsonAtomic(path.join(PHONES, h + '.json'), { s });
    L.phones.push(h); while (L.phones.length > MAX_PHONES) await fsp.rm(path.join(PHONES, L.phones.shift() + '.json'), { force: true });
    return tok;
  }
  async function make() {   // -> { s, tok }
    await ready; const s = crypto.randomBytes(12).toString('hex'), now = Date.now(), L = { v: 1, made: now, seen: now, phones: [], tapes: {}, gone: {} };
    await fsp.mkdir(path.join(LISTS, s)); const tok = await addPhone(s, L); await writeJsonAtomic(listFile(s), L); return { s, tok };
  }

  const time = (n) => Number.isFinite(n) && n > 0 && n < 1e14 ? Math.round(n) : 0;
  function tidy(r) {   // only the parts we know. null: not a tape.
    if (!r || typeof r !== 'object' || !ID.test(r.id) || typeof r.rev !== 'string' || !ID.test(r.rev) || badTape(r.tape)) return null;
    const t = Object.assign({}, r.tape), n = tapeName(t.name); if (n) t.name = n; else delete t.name;
    const o = { id: r.id, rev: r.rev, made: time(r.made) || Date.now(), at: time(r.at) || Date.now(), from: /^[\w-]{10,40}$/.test(r.from) ? r.from : '', by: /^[A-Z]{1,3}$/.test(r.by) ? r.by : '', tape: t };
    if (time(r.sent)) o.sent = time(r.sent); if (r.chg) o.chg = 1;
    if (Array.isArray(r.links)) { const l = r.links.filter(x => typeof x === 'string' && /^[\w-]{10,40}$/.test(x)).slice(-10); if (l.length) o.links = l; }
    return o;
  }
  const revs = (b) => Array.isArray(b) ? b.filter(x => typeof x === 'string').slice(0, 10) : [];

  /* What a phone sends: have { id: rev, or null when it has changes of its own }, put [{ base: [revs it may have started from], r: tape }],
     gone { id: [revs] }. What it gets: saved, removed, no (won't be kept) and want (send it again): ids. clash and tapes: whole tapes.
     gone: ids deleted on another phone. more: ask again, there wasn't room for everything. */
  function sync(s, b) {
    return inLine(s, async () => {
      const L = await readJson(listFile(s)); if (!L) return null;
      const out = { saved: [], removed: [], no: [], want: [], clash: [], tapes: [], gone: [] }, have = b.have && typeof b.have === 'object' ? b.have : {}, told = new Set(), trash = []; let size = 0, dirty = false;
      const give = async (id, to) => { const r = await readJson(tapeFile(s, id)); told.add(id); if (!r) { delete L.tapes[id]; dirty = true; return; } size += JSON.stringify(r).length; to.push(r); };
      const total = async () => { let n = 0; for (const id of Object.keys(L.tapes)) n += (await fsp.stat(tapeFile(s, id)).catch(() => ({ size: 0 }))).size; return n; };
      const puts = (Array.isArray(b.put) ? b.put : []).slice(0, MAX_TAPES); let used = puts.length ? await total() : 0;
      for (const p of puts) {
        const r = tidy(p && p.r), id = r ? r.id : p && p.r && typeof p.r.id === 'string' && ID.test(p.r.id) ? p.r.id : ''; if (!id) continue; told.add(id);
        const now = own(L.tapes, id) ? L.tapes[id] : '', bytes = r ? Buffer.byteLength(JSON.stringify(r)) : 0;
        if (!r || bytes > MAX_TAPE) { out.no.push(id); continue; }
        if (now === r.rev) { out.saved.push(id); continue; }
        if (now && !revs(p.base).includes(now)) { await give(id, out.clash); continue; }
        if ((!now && Object.keys(L.tapes).length >= MAX_TAPES) || used + bytes > MAX_LIST) { out.no.push(id); continue; }
        if (!(await roomFor(bytes))) { out.full = true; continue; }
        await writeJsonAtomic(tapeFile(s, id), r); used += bytes; L.tapes[id] = r.rev; delete L.gone[id]; dirty = true; out.saved.push(id);
      }
      for (const id of Object.keys(b.gone && typeof b.gone === 'object' ? b.gone : {}).slice(0, 500)) {
        if (!ID.test(id) || told.has(id)) continue;
        if (own(L.tapes, id) && !revs(b.gone[id]).includes(L.tapes[id])) { if (size < REPLY) await give(id, out.tapes); else { told.add(id); out.more = true; } continue; }   // changed on another phone since: it stays
        if (own(L.tapes, id)) { delete L.tapes[id]; L.gone[id] = Date.now(); trash.push(id); dirty = true; } told.add(id); out.removed.push(id);
      }
      for (const id of Object.keys(L.tapes)) if (!told.has(id) && (!own(have, id) || (have[id] !== null && have[id] !== L.tapes[id]))) { if (size >= REPLY) { out.more = true; break; } await give(id, out.tapes); }
      for (const id of Object.keys(have)) if (ID.test(id) && !told.has(id) && have[id] !== null && !own(L.tapes, id)) (own(L.gone, id) ? out.gone : out.want).push(id);
      const g = Object.keys(L.gone); if (g.length > 1000) g.sort((x, y) => L.gone[x] - L.gone[y]).slice(0, g.length - 1000).forEach(id => { delete L.gone[id]; });
      if (Date.now() - L.seen > 3600e3) { L.seen = Date.now(); dirty = true; }
      if (dirty) await writeJsonAtomic(listFile(s), L);
      for (const id of trash) await fsp.rm(tapeFile(s, id), { force: true });
      out.phones = L.phones.length; return out;
    });
  }

  async function code(s) { await ready; const c = crypto.randomBytes(18).toString('base64url'); await writeJsonAtomic(path.join(MOVES, sha(c) + '.json'), { s, at: Date.now() }); return { code: c, minutes: MOVE_MS / 60e3 }; }
  async function join(c, tok) {   // -> a cookie for this phone, or ''
    if (typeof c !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(c)) return ''; await ready;
    const f = path.join(MOVES, sha(c) + '.json'), took = f + '.' + crypto.randomBytes(4).toString('hex');
    try { await fsp.rename(f, took); } catch (e) { return ''; }   // only one phone can win this
    const m = await readJson(took); await fsp.rm(took, { force: true }); if (!m || Date.now() - m.at > MOVE_MS) return '';
    if (await find(tok) === m.s) return tok;   // it was this list already
    const got = await inLine(m.s, async () => { const L = await readJson(listFile(m.s)); if (!L || old(L)) return ''; const t = await addPhone(m.s, L); L.seen = Date.now(); await writeJsonAtomic(listFile(m.s), L); return t; });
    if (got && tok) await leave(tok);
    return got;
  }
  async function leave(tok) {   // this phone's old list stays for the other phones on it, and runs out by itself
    const h = sha(tok), p = await readJson(path.join(PHONES, h + '.json')); if (!p) return; await fsp.rm(path.join(PHONES, h + '.json'), { force: true });
    await inLine(p.s, async () => { const L = await readJson(listFile(p.s)); if (!L) return; L.phones = L.phones.filter(x => x !== h); await writeJsonAtomic(listFile(p.s), L); });
  }
  async function sweep() {
    await ready; let lists = 0;
    for (const s of await fsp.readdir(LISTS)) {
      const L = await readJson(listFile(s)).catch(() => undefined); if (L === undefined) continue;
      if (!L) { const st = await fsp.stat(path.join(LISTS, s)).catch(() => null); if (st && Date.now() - st.mtimeMs > DAY) console.error('[shelves] unreadable list left alone:', s); continue; }
      if (old(L)) await inLine(s, async () => { const x = await readJson(listFile(s)); if (!x || !old(x)) return; await fsp.rm(path.join(LISTS, s), { recursive: true, force: true }); for (const h of x.phones) await fsp.rm(path.join(PHONES, h + '.json'), { force: true }); }); else lists++;
    }
    for (const f of await fsp.readdir(MOVES)) { const st = await fsp.stat(path.join(MOVES, f)).catch(() => null); if (st && Date.now() - st.mtimeMs > MOVE_MS) await fsp.rm(path.join(MOVES, f), { force: true }); }
    return lists;
  }
  return { token, cookie, find, make, sync, code, join, sweep, BODY: 1536 * 1024 };
};

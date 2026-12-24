'use strict';
/* Pass the Loop: a loop written one bar at a time, each bar by a different person.
   While it is unfinished the server only shows how many bars are in, who wrote them, and the last
   four steps of the newest bar. All the bars come out together when the last one is in.

   DATA_DIR/chains/<id>.json = { v, len, bpm, key, scale, created, touched, bars: [{ name, voice, ev, device }] }
   ev = [step 0-15, note 0-15, step, note, …]                                                              */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^[A-Za-z0-9_-]{16}$/;
const MAX_NOTES = 40, VOICES = 6, TAIL_FROM = 12, MAX_CHAINS = 5000;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

function createChains({ dataDir, ttlMs, writeJsonAtomic, okName }) {
  const dir = path.join(dataDir, 'chains');
  const file = (id) => path.join(dir, id + '.json');
  let queue = Promise.resolve();   // one change at a time, so two people can't both write bar 3
  const locked = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  async function read(id) {
    if (!ID_RE.test(id)) return null;
    let c; try { c = JSON.parse(await fsp.readFile(file(id), 'utf8')); } catch (e) { return null; }
    if (Date.now() - c.touched > ttlMs) { await fsp.rm(file(id), { force: true }); return null; }
    return c;
  }
  async function write(id, c) { await fsp.mkdir(dir, { recursive: true }); await writeJsonAtomic(file(id), c); }

  function cleanBar(b, device) {
    if (!b || typeof b !== 'object' || !okName(b.name) || !int(b.voice, 0, VOICES - 1) || !Array.isArray(b.ev) || b.ev.length < 2 || b.ev.length % 2 || b.ev.length > MAX_NOTES * 2) return null;
    if (!b.ev.every(x => int(x, 0, 15))) return null;
    return { name: b.name, voice: b.voice, ev: b.ev.slice(), device };
  }
  // What a visitor may see. device: theirs, or null.
  function view(id, c, device) {
    const done = c.bars.length >= c.len, last = c.bars[c.bars.length - 1];
    const out = { id, len: c.len, bpm: c.bpm, key: c.key, scale: c.scale, count: c.bars.length, who: c.bars.map(b => b.name), done, yours: !!device && last.device === device };
    if (done) out.bars = c.bars.map(b => ({ name: b.name, voice: b.voice, ev: b.ev }));
    else {
      const ev = [];
      for (let i = 0; i < last.ev.length; i += 2) if (last.ev[i] >= TAIL_FROM) ev.push(last.ev[i], last.ev[i + 1]);
      out.tail = { voice: last.voice, ev };
    }
    return out;
  }

  return {
    async get(id, device) {
      const c = await read(id); if (!c) return null;
      if (Date.now() - c.touched > 3600e3) await locked(async () => { const x = await read(id); if (x) { x.touched = Date.now(); await write(id, x); } });
      return view(id, c, device);
    },
    async create(b, device) {
      const bar = cleanBar(b && b.bar, device);
      if (!bar || !(b.len === 4 || b.len === 8) || !int(b.bpm, 60, 160) || !int(b.key, 0, 11) || typeof b.scale !== 'string' || !/^[a-z0-9]{2,8}$/.test(b.scale)) return { error: 'bad_bar' };
      let n = 0; try { n = (await fsp.readdir(dir)).length; } catch (e) {}
      if (n >= MAX_CHAINS) return { error: 'full' };
      const id = crypto.randomBytes(12).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), now = Date.now();
      const c = { v: 1, len: b.len, bpm: b.bpm, key: b.key, scale: b.scale, created: now, touched: now, bars: [bar] };
      await write(id, c);
      return { chain: view(id, c, device) };
    },
    // n: how many bars were in when this person started writing
    add(id, b, device) {
      return locked(async () => {
        const c = await read(id); if (!c) return { error: 'not_found' };
        const bar = cleanBar(b && b.bar, device); if (!bar) return { error: 'bad_bar' };
        if (c.bars.length >= c.len) return { error: 'done', chain: view(id, c, device) };
        if (b.n !== c.bars.length) return { error: 'moved_on', chain: view(id, c, device) };
        if (device && c.bars[c.bars.length - 1].device === device) return { error: 'your_turn_is_over', chain: view(id, c, device) };
        c.bars.push(bar); c.touched = Date.now();
        await write(id, c);
        return { chain: view(id, c, device), writers: c.bars.length >= c.len ? c.bars.map(x => ({ device: x.device, name: x.name })) : null };
      });
    },
    async sweep() {
      let names = []; try { names = await fsp.readdir(dir); } catch (e) { return 0; }
      let gone = 0;
      for (const f of names) {
        const p = path.join(dir, f), st = await fsp.stat(p).catch(() => null); if (!st) continue;
        if (Date.now() - st.mtimeMs > (f.endsWith('.json') ? ttlMs : 3600e3)) { await fsp.rm(p, { force: true }); gone++; }
      }
      return gone;
    },
    async dump() {
      const out = {}; let names = []; try { names = await fsp.readdir(dir); } catch (e) {}
      for (const f of names) if (f.endsWith('.json')) { const c = await read(f.slice(0, -5)); if (c) out[f.slice(0, -5)] = c; }
      return out;
    },
    async load(all) { for (const id of Object.keys(all || {})) if (ID_RE.test(id)) await write(id, all[id]); }
  };
}
module.exports = { createChains };

'use strict';
/* clips.js: the short recordings that go with a tape or a link (sonic-clips.js makes them on the phone).
     PUT  /api/clips/<id>   keep one. The id is worked out from the sound itself, so the same recording is only kept once
     HEAD /api/clips/<id>   is it here already?
     GET  /api/clips/<id>   the sound, as long as a tape that uses it is here
   A tape or link says which ones it uses by having *<id> in it. When the last tape that uses a recording goes, the recording goes too.
   One that no tape ever used goes after an hour. */
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto');
const ID = /^[A-Za-z0-9_-]{22}$/, REF = /\*([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/g, RATE = 32000, HEAD = 44, MAX_SECS = 12.5, MOST = 64;
const MAX = HEAD + RATE * MAX_SECS;

// Only what the page makes: a plain .wav header, one channel, 8-bit mu-law at 32 kHz, and nothing after the sound
function badClip(b) {
  return b.length <= HEAD || b.length > MAX || b.toString('latin1', 0, 4) !== 'RIFF' || b.readUInt32LE(4) !== b.length - 8 || b.toString('latin1', 8, 16) !== 'WAVEfmt ' || b.readUInt32LE(16) !== 16 ||
    b.readUInt16LE(20) !== 7 || b.readUInt16LE(22) !== 1 || b.readUInt32LE(24) !== RATE || b.readUInt32LE(28) !== RATE || b.readUInt16LE(32) !== 1 || b.readUInt16LE(34) !== 8 || b.toString('latin1', 36, 40) !== 'data' || b.readUInt32LE(40) !== b.length - HEAD;
}
const idOf = (b) => crypto.createHash('sha256').update(b).digest().subarray(0, 16).toString('base64url');

module.exports = function createClips({ dataDir, readTape, roomFor, maxBytes }) {
  const DIR = path.join(dataDir, 'clips'), file = (id) => path.join(DIR, id + '.wav'), used = new Map();   // clip -> the tapes that use it
  let bytes = 0, first, recent = [];   // recent: tapes from the last few minutes, which a sweep that was already going may have missed
  const ready = new Promise((r) => { first = r; });
  fs.mkdirSync(DIR, { recursive: true });
  const has = (id) => fsp.stat(file(id)).catch(() => null);
  const idsIn = (text) => Array.from(new Set(Array.from(String(text).matchAll(REF), (m) => m[1]))).slice(0, MOST);
  async function drop(id) { const st = await has(id); if (!st) return; await fsp.rm(file(id), { force: true }); bytes = Math.max(0, bytes - st.size); }
  function hold(tape, ids, again) { if (!again && ids.length) recent.push([tape, ids, Date.now()]); ids.forEach((id) => { if (!used.has(id)) used.set(id, new Set()); used.get(id).add(tape); }); }
  async function letGo(tape, ids) {   // that tape is gone
    recent = recent.filter((x) => x[0] !== tape);
    for (const id of ids || []) { const s = used.get(id); if (!s) continue; s.delete(tape); if (!s.size) { used.delete(id); await drop(id); } }
  }
  async function open(id) {   // -> its size, if a tape that anyone may open uses it
    await ready; for (const t of used.get(id) || []) if (await readTape(t)) { const st = await has(id); return st ? st.size : 0; } return 0;
  }
  async function keep(id, b) {   // -> [status, code, words], or null when it's kept
    if (badClip(b)) return [400, 'bad_clip', 'That is not a recording from the suite.'];
    if (idOf(b) !== id) return [400, 'bad_clip', 'That recording got damaged on the way. Try again.'];
    const now = new Date(); if (await has(id)) { await fsp.utimes(file(id), now, now).catch(() => {}); return null; }
    if (bytes + b.length > maxBytes || !(await roomFor(b.length))) return [507, 'full', 'There’s no room for more recordings right now. Try again later.'];
    const tmp = path.join(DIR, id + '.' + crypto.randomBytes(4).toString('hex') + '.tmp'); await fsp.writeFile(tmp, b); await fsp.rename(tmp, file(id)); bytes += b.length; return null;
  }
  async function touch(id) { const st = await has(id); if (st) { const now = new Date(); await fsp.utimes(file(id), now, now).catch(() => {}); } return !!st; }   // about to be used: don't sweep it
  async function sweep(tapes) {   // tapes: every live one, as [id, its clips]
    used.clear(); recent = recent.filter((x) => Date.now() - x[2] < 15 * 60e3); tapes.concat(recent).forEach(([t, ids]) => { if (ids) hold(t, ids, true); }); let total = 0;
    for (const f of await fsp.readdir(DIR).catch(() => [])) { const st = await fsp.stat(path.join(DIR, f)).catch(() => null); if (!st) continue; if (!used.has(f.replace(/\.wav$/, '')) && Date.now() - st.mtimeMs > 3600e3) await fsp.rm(path.join(DIR, f), { force: true }); else total += st.size; }
    bytes = total; first();
  }
  return { ID, MAX, idsIn, hold, letGo, open, keep, touch, sweep, file, stats: () => ({ clips: used.size, clipsMB: +(bytes / 1048576).toFixed(1) }) };
};
module.exports.idOf = idOf;

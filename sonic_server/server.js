'use strict';
/* Sonic Suite server: static hosting for the suite + tape storage.
   Zero dependencies (Node 20+). One process, one disk (a Fly volume at /data).

   Routes
     GET    /healthz
     GET    /t/<id>                         landing page for a shared tape (opens the right synth)
     POST   /api/tapes                      store a loop link or a note tape (JSON; sound files only with AUDIO_UPLOADS=1)
     GET    /api/tapes/<id>                 the tape's manifest (JSON)
     GET    /api/tapes/<id>/layers/<n>      one layer's audio, as uploaded
     POST   /api/shelf  /move  /join        a phone's own list of tapes, kept a year and a week (shelves.js)
     GET    /api/tapes/<id>/travels         who made it, who changed it and who sent it on
     DELETE /api/tapes/<id>                 needs "Authorization: Bearer <deleteToken>"
     POST   /api/tapes/<id>/report          anyone who has the link can report a tape
     POST   /api/redeem                     a trading card's code -> a device token
     POST   /api/pass                       a device token without a code, only when REQUIRE_CARD=0
     GET    /api/fixes                      the fix list on the main page; POST adds to it
     GET    /api/me                         is this device token still good?
     GET    /c/<slug>[?k=<code>]            card QR codes: activate the card, then open its synth
     GET    /p/<id>                         a Pass the Loop link: opens the page on that loop
     POST   /api/chains                     start a loop with bar 1; needs a card
     GET    /api/chains/<id>                how far it got (every bar once it is finished)
     POST   /api/chains/<id>/bars           add the next bar; needs a card
     *      /api/band...                    Band Room, up to four phones (band.js); nothing is kept
     *      /api/duo...                     two phones playing together (duo.js); nothing is kept
     *      /api/scores                     the leaderboard
     POST   /api/events                     the pages say what happened (register.js); prizes come back
     GET    /api/today                      which synths show their liner notes, and this morning's news (morning.js)
     GET    /api/notes?who=ABC              locked liner notes these initials may read
     *      /api/admin/...                  takedowns and card codes; needs ADMIN_TOKEN (see README)
     GET    /*                              the suite's static files

   Rules (from the architecture review)
     - uploads need a device token from a card code (REQUIRE_CARD=0 turns that off)
     - uploads over MAX_UPLOAD_BYTES (256 KB) are refused; uploads are rate-limited per device token and per IP
     - ids are 128-bit random, base64url; there is no list or search
     - POST / DELETE only from ALLOWED_ORIGINS (the suite's own address by default)
     - tapes expire TTL_DAYS (90) after they were last opened
*/
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { createKeys } = require('./keys.js');
const { createChains } = require('./chains.js');
const { createDuo } = require('./duo.js');
const { createBand } = require('./band.js');
const { createRegister, PRIZES } = require('./register.js');
const { createTraffic } = require('./traffic.js');
let traffic = null;
const { createMorning } = require('./morning.js');
const createShelves = require('./shelves.js');
const createClips = require('./clips.js');
const vm = require('vm');

const ENV = process.env;
const PORT = +(ENV.PORT || 8080);
const PUBLIC_DIR = path.resolve(ENV.PUBLIC_DIR || path.join(__dirname, '..', 'sonic_suite'));
const DATA_DIR = path.resolve(ENV.DATA_DIR || path.join(__dirname, 'data'));
const TAPES_DIR = path.join(DATA_DIR, 'tapes');
// Tapes are notes and settings, a few KB each. Recorded sound would fill the disk, so it is refused unless you turn it on.
const AUDIO_UPLOADS = ENV.AUDIO_UPLOADS === '1';
const MAX_UPLOAD_BYTES = +(ENV.MAX_UPLOAD_BYTES || (AUDIO_UPLOADS ? 3 * 1024 * 1024 : 256 * 1024));
const MAX_LAYERS = 16;
const TTL_DAYS = +(ENV.TTL_DAYS || 90);
const TTL_MS = TTL_DAYS * 86400e3;
// Disk: the server looks after itself. When free space on the volume drops below MIN_FREE_MB it
// removes the tapes nobody has opened for longest (Fly also grows the volume, see fly.toml).
// MAX_TOTAL_MB optionally caps tape storage too (0 = no cap beyond the disk).
const MAX_TOTAL_BYTES = +(ENV.MAX_TOTAL_MB || 0) * 1024 * 1024;
const MIN_FREE_BYTES = +(ENV.MIN_FREE_MB || 400) * 1024 * 1024;
// Comma-separated list. Empty = same host as the request (works on *.fly.dev and later on your domain).
const ALLOWED_ORIGINS = (ENV.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
// Fly's proxy sets Fly-Client-IP; trust it only on Fly (FLY_APP_NAME is set there), where clients can't forge it.
const TRUST_FLY_IP = ENV.TRUST_FLY_IP ? ENV.TRUST_FLY_IP !== '0' : !!ENV.FLY_APP_NAME;
const SWEEP_MS = +(ENV.SWEEP_MINUTES || 60) * 60e3;
// Card codes: uploads need a device token, which a card's code gives (on by default).
const REQUIRE_CARD = ENV.REQUIRE_CARD !== '0';
// Admin API (takedowns, card codes). Set it with: fly secrets set ADMIN_TOKEN=$(openssl rand -base64 32)
const ADMIN_TOKEN = ENV.ADMIN_TOKEN && ENV.ADMIN_TOKEN.length >= 24 ? ENV.ADMIN_TOKEN : '';
const AUTO_HIDE_REPORTS = +(ENV.AUTO_HIDE_REPORTS || 3);   // reports from this many networks hide a tape until you look
const LIMITS = {   // [max requests, per window ms]
  upload: [[10, 10 * 60e3], [60, 86400e3]],        // per device token
  uploadIp: [[60, 10 * 60e3], [300, 86400e3]],      // per IP: a whole school on one Wi-Fi still fits
  del: [[30, 10 * 60e3]],
  read: [[300, 10 * 60e3]],
  clip: [[200, 10 * 60e3], [1000, 86400e3]],       // recordings that go with a tape, per IP
  redeem: [[10, 10 * 60e3], [40, 86400e3]],         // per IP
  pass: [[30, 10 * 60e3], [150, 86400e3]],          // tokens without a code (REQUIRE_CARD=0), per IP
  redeemFail: [[300, 3600e3]],                      // wrong codes from everyone together
  report: [[10, 3600e3]],
  fix: [[8, 3600e3], [30, 86400e3]],                // "Get a fix from Brian", per IP
  bar: [[12, 10 * 60e3], [100, 86400e3]],           // Pass the Loop bars, per device token
  shelf: [[600, 10 * 60e3], [15000, 86400e3]],     // My tapes: one or two for every page opened or tape changed
  shelfNew: [[60, 86400e3]],                       // phones starting a list
  move: [[30, 10 * 60e3]],                         // moving tapes to another phone
  event: [[200, 10 * 60e3], [3000, 86400e3]],       // the register, per IP: a houseful of cousins
  score: [[40, 10 * 60e3], [600, 86400e3]],         // leaderboard posts, per device token
  band: [[30, 10 * 60e3], [300, 86400e3]],         // Band Room: new rooms, per IP
  bandcode: [[20, 10 * 60e3], [200, 86400e3]],     // and tries at a room's five letters
  duo: [[30, 10 * 60e3], [300, 86400e3]],          // rooms for two phones, per IP
  adminFail: [[10, 10 * 60e3]]
};

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
// Trading-card QR codes point at /c/<slug>; each card opens its synth.
let CARDS = {};
try { CARDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'cards.json'), 'utf8')); } catch (e) {}
const SYNTH_RE = /^[a-z0-9_]+\.html$/;
const AUDIO_TYPES = new Set(['audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/webm', 'audio/ogg']);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const tapeDir = (id) => path.join(TAPES_DIR, id.slice(0, 2), id);
let usedBytes = 0;
let register = null;
let morning = null;   // morning.js   // what happens in the suite, and locked liner notes, opened in start()
let clips = null;    // recordings that go with tapes, opened in start()
let shelves = null;  // the copy of each phone's tapes, opened in start()
let chains = null;   // Pass the Loop, opened in start()
let keys = null;   // card codes + device tokens, opened in start()
const bearer = (req) => { const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || ''); return m ? m[1] : null; };
function sameSecret(a, b) {
  const x = Buffer.from(sha256(String(a))), y = Buffer.from(sha256(String(b)));
  return crypto.timingSafeEqual(x, y);
}

function send(res, status, body, headers) {
  const req = res.req;
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf ? body : typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({
    'Content-Type': isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  }, securityHeaders(req), headers || {}));
  res.end(data);
}
const err = (res, status, code, message, headers) => send(res, status, { error: code, message }, headers);

function securityHeaders(req) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
    // camera, mic and motion are used by the synths on this origin only
    'Permissions-Policy': 'camera=(self), microphone=(self), accelerometer=(self), gyroscope=(self), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin'
  };
  // Browsers only honour HSTS over HTTPS; Fly's proxy tells us the original scheme.
  if (req && (req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted)) h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}
// Pages this server writes itself (landing, card activation) allow only their own inline script.
function pageCsp(nonce) {
  return { 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` };
}

function clientIp(req) {
  let ip = (TRUST_FLY_IP && req.headers['fly-client-ip']) ? String(req.headers['fly-client-ip']) : (req.socket.remoteAddress || 'unknown');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  // One IPv6 home or phone gets a whole /64, so count the /64, not the address.
  if (ip.includes(':')) {
    const full = ip.split('::').length === 2
      ? (([a, b]) => { const A = a ? a.split(':') : [], B = b ? b.split(':') : []; return [...A, ...Array(8 - A.length - B.length).fill('0'), ...B]; })(ip.split('::'))
      : ip.split(':');
    ip = full.slice(0, 4).map(x => (x || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
  }
  return ip;
}

// Sliding-window rate limiter kept in memory (one machine, so that is enough).
const hits = new Map();   // key -> array of timestamps
const MAX_TRACKED = 200000;   // a flood of new addresses can't grow memory without bound
function limited(kind, ip) {
  const now = Date.now(), key = kind + '|' + ip, rules = LIMITS[kind];
  const longest = Math.max(...rules.map(r => r[1]));
  const arr = (hits.get(key) || []).filter(t => now - t < longest);
  for (const [max, win] of rules) {
    const inWin = arr.filter(t => now - t < win);
    if (inWin.length >= max) { hits.set(key, arr); return Math.ceil((win - (now - inWin[0])) / 1000); }
  }
  arr.push(now); hits.set(key, arr);
  if (hits.size > MAX_TRACKED) for (const k of hits.keys()) { hits.delete(k); if (hits.size <= MAX_TRACKED * 0.9) break; }   // oldest first
  return 0;
}
setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 86400e3) hits.delete(k); }, 10 * 60e3).unref();

function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return false;   // browsers always send Origin on POST/DELETE fetches
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  try { return new URL(origin).host === req.headers.host; } catch (e) { return false; }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const len = +(req.headers['content-length'] || 0);
    if (len > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.resume(); return; }
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Minimal multipart/form-data parser: returns [{ name, filename, type, data }]
function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) throw Object.assign(new Error('no boundary'), { status: 400 });
  const boundary = Buffer.from('--' + (m[1] || m[2]).trim());
  const parts = [];
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    let start = pos + boundary.length;
    if (buf.slice(start, start + 2).toString() === '--') break;   // closing boundary
    start += 2;   // CRLF
    const headEnd = buf.indexOf('\r\n\r\n', start);
    if (headEnd === -1) break;
    const head = buf.slice(start, headEnd).toString('utf8');
    const next = buf.indexOf(boundary, headEnd + 4);
    if (next === -1) break;
    const data = buf.slice(headEnd + 4, next - 2);   // strip CRLF before boundary
    const disp = /content-disposition:[^\r\n]*/i.exec(head);
    const name = disp && /name="([^"]*)"/i.exec(disp[0]);
    const filename = disp && /filename="([^"]*)"/i.exec(disp[0]);
    const type = /content-type:\s*([^\r\n;]+)/i.exec(head);
    parts.push({ name: name ? name[1] : '', filename: filename ? filename[1] : null, type: type ? type[1].trim().toLowerCase() : 'text/plain', data });
    pos = next;
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Tape storage
// ---------------------------------------------------------------------------
async function readMeta(id) {
  try { return JSON.parse(await fsp.readFile(path.join(tapeDir(id), 'meta.json'), 'utf8')); }
  catch (e) { return null; }
}
// One change at a time, so an opening and a remix at the same moment can't undo each other
let metaLine = Promise.resolve();
function changeMeta(id, fn) {
  const go = metaLine.then(async () => { const m = await readMeta(id); if (!m || fn(m) === false) return; await writeJsonAtomic(path.join(tapeDir(id), 'meta.json'), m); });
  metaLine = go.catch(() => {}); return metaLine;
}
async function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(obj));
  await fsp.rename(tmp, file);
}
function expired(meta) { return Date.now() - meta.lastOpened > TTL_MS; }

// What somebody called their tape: one short line of plain text
const tapeName = (n) => typeof n === 'string' ? n.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim() : '';
// A layer's place in the mix, or the settings for the whole mix: a few numbers. sonic-tape.js checks what each one means.
function badMix(x, most) {
  if (x === undefined) return false; if (!x || typeof x !== 'object' || Array.isArray(x)) return true;
  const num = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 9999, nums = (a, n) => Array.isArray(a) && a.length <= n && a.every(num), keys = Object.keys(x);
  return keys.length > most || keys.some(k => k === 'k' ? !Array.isArray(x.k) || x.k.length > 8 || !x.k.every(a => nums(a, 5)) : k === 'p' ? !nums(x.p, 2) : k === 'mv' ? !x.mv || typeof x.mv !== 'object' || Object.keys(x.mv).length > 4 || Object.keys(x.mv).some(j => j === 'q' ? !nums(x.mv.q, 64) : !num(x.mv[j])) : !num(x[k]));
}
const mixOf = (t) => JSON.stringify([t.layers.map(L => L.x || 0), t.mix || 0]);
function badTape(t) {
  if (!t || typeof t !== 'object' || t.v !== 2 || !(t.bpm >= 20 && t.bpm <= 300) || !Array.isArray(t.layers) || !t.layers.length || t.layers.length > MAX_LAYERS) return 'That is not a note tape.';
  for (const L of t.layers) if (!L || typeof L.y !== 'string' || !SYNTH_RE.test(L.y + '.html') || !Array.isArray(L.e) || !Array.isArray(L.n) || badMix(L.x, 14)) return 'A layer in that tape is broken.';
  if (badMix(t.mix, 6)) return 'The mix on that tape is broken.';
  return '';
}
function validateManifest(man) {
  if (!man || typeof man !== 'object' || Array.isArray(man)) return 'The tape must be a JSON object.';
  if (man.synth != null && !(typeof man.synth === 'string' && SYNTH_RE.test(man.synth) && fs.existsSync(path.join(PUBLIC_DIR, man.synth)))) return 'Unknown synth.';
  if (man.kind === 'link') {
    if (!man.synth) return 'A link tape needs its synth.';
    if (typeof man.hash !== 'string' || !man.hash.length || man.hash.length > 64 * 1024 || !/^(v=\d|patch=[\w+/=%-]+$)/.test(man.hash)) return 'A link tape needs the loop hash.';
  } else if (man.kind === 'notes') {   // sonic-tape.js checks the rest when it opens one
    const t = man.tape;
    if (!man.synth) return 'A note tape needs its synth.';
    const bad = badTape(t); if (bad) return bad;
  } else if (!AUDIO_UPLOADS) return 'Only loop links and note tapes are stored here.';
  return null;
}

async function createTape(req, res) {
  const ip = clientIp(req);
  if (!originOk(req)) return err(res, 403, 'origin', 'Uploads are only accepted from the suite itself.');
  const device = keys.check(bearer(req));
  if (REQUIRE_CARD) {
    if (!device) return err(res, 401, 'card_needed', 'Enter the code from your Sonic card to make short links.', { 'WWW-Authenticate': 'Bearer' });
  }
  const wait = limited('uploadIp', ip) || (device && limited('upload', device.id));   // no token: a family on one Wi-Fi shares the bigger limit
  if (wait) return err(res, 429, 'rate_limited', 'Too many tapes from this device. Try again later.', { 'Retry-After': String(wait) });
  if (!(await roomFor(MAX_UPLOAD_BYTES))) return err(res, 507, 'full', 'Tape storage is full right now. Try again later.');

  let body;
  try { body = await readBody(req, MAX_UPLOAD_BYTES); }
  catch (e) { return err(res, e.status || 400, e.status === 413 ? 'too_big' : 'bad_body', e.status === 413 ? 'Tapes can be at most ' + (MAX_UPLOAD_BYTES >= 1048576 ? Math.round(MAX_UPLOAD_BYTES / 1048576) + ' MB.' : Math.round(MAX_UPLOAD_BYTES / 1024) + ' KB.') : 'Could not read the upload.'); }

  const ct = String(req.headers['content-type'] || '').toLowerCase();
  let manifest, layers = [];
  try {
    if (ct.startsWith('application/json')) {
      manifest = JSON.parse(body.toString('utf8'));
    } else if (ct.startsWith('multipart/form-data')) {
      if (!AUDIO_UPLOADS) return err(res, 415, 'no_audio', 'Sound files are not stored here. Send the tape as notes.');
      const parts = parseMultipart(body, req.headers['content-type']);
      const mp = parts.find(p => p.name === 'manifest');
      if (!mp) return err(res, 400, 'no_manifest', 'The upload needs a "manifest" part.');
      manifest = JSON.parse(mp.data.toString('utf8'));
      layers = parts.filter(p => /^layer\d+$/.test(p.name)).sort((a, b) => +a.name.slice(5) - +b.name.slice(5));
      if (layers.length > MAX_LAYERS) return err(res, 400, 'too_many_layers', 'At most ' + MAX_LAYERS + ' layers.');
      for (const L of layers) if (!AUDIO_TYPES.has(L.type)) return err(res, 415, 'bad_audio', 'Layers must be audio files.');
    } else {
      return err(res, 415, 'bad_type', 'Send JSON or multipart/form-data.');
    }
  } catch (e) { return err(res, 400, 'bad_json', 'The manifest is not valid JSON.'); }
  const bad = validateManifest(manifest);
  if (bad) return err(res, 400, 'bad_manifest', bad);
  if (manifest.by != null && manifest.by !== '' && (!isInitials(manifest.by) || RUDE.has(manifest.by))) return err(res, 400, 'bad_name', 'Pick different letters.');
  if (!manifest.by) delete manifest.by;
  if (manifest.kind === 'notes') { const t = tapeName(manifest.tape.name); if (t) manifest.tape.name = t; else delete manifest.tape.name; }
  const heard = clips.idsIn(JSON.stringify(manifest)), clipIds = []; for (const c of heard) if (await clips.touch(c)) clipIds.push(c);   // its recordings, sent just before it
  const from = manifest.from; delete manifest.from;   // the tape this one was built on

  const id = b64url(crypto.randomBytes(16));
  const deleteToken = b64url(crypto.randomBytes(24));
  const dir = tapeDir(id), now = Date.now();
  await fsp.mkdir(path.join(dir, 'layers'), { recursive: true });
  const layerMeta = [];
  for (let i = 0; i < layers.length; i++) {
    await fsp.writeFile(path.join(dir, 'layers', String(i)), layers[i].data);
    layerMeta.push({ type: layers[i].type, bytes: layers[i].data.length });
  }
  const manBuf = Buffer.from(JSON.stringify(manifest));
  await fsp.writeFile(path.join(dir, 'manifest.json'), manBuf);
  const bytes = manBuf.length + layerMeta.reduce((a, l) => a + l.bytes, 0);
  const meta = { v: 1, created: now, lastOpened: now, deleteHash: sha256(deleteToken), bytes, layers: layerMeta, kind: manifest.kind || 'tape', synth: manifest.synth || null, by: manifest.by || null, name: manifest.kind === 'notes' && manifest.tape.name || null, owner: device ? device.id : null };
  if (clipIds.length) meta.clips = clipIds;
  if (meta.kind === 'notes') await addStep(id, meta, manifest, from).catch(e => console.error('travels', e.message));
  await writeJsonAtomic(path.join(dir, 'meta.json'), meta); clips.hold(id, clipIds);
  usedBytes += bytes;
  let prizes = null;
  if (manifest.kind === 'notes') {
    register.write('tape', { synth: manifest.synth, who: manifest.by, device: device && device.id, phone: phoneOf(req.headers['user-agent']), name: manifest.tape.name });
    if (device && manifest.by) {
      const remix = await isRemix(from, manifest).catch(() => false);
      // the name and the mix don't count: a tape with a new name or a new mix is the same tape
      prizes = await creditTape(device.id, manifest.by, sha256(JSON.stringify([manifest.tape.bpm, manifest.tape.layers.map(L => ({ ...L, x: undefined }))])), remix ? ['share', 'remix'] : ['share']).catch(e => { console.error('tape credit', e.message); return null; });
    }
  }

  const base = publicBase(req);
  send(res, 201, { id, url: base + '/t/' + id, deleteToken, expiresAt: new Date(now + TTL_MS).toISOString(), layers: layerMeta.length, prizes: prizes || undefined });
}

function publicBase(req) {
  if (ENV.PUBLIC_URL) return ENV.PUBLIC_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? 'https' : 'http';
  return proto + '://' + req.headers.host;
}

async function openTape(id) {   // -> meta, and refresh "last opened" (at most once an hour)
  if (!ID_RE.test(id)) return null;
  const meta = await readMeta(id);
  if (!meta) return null;
  if (expired(meta)) { await removeTape(id, meta); return null; }
  if (meta.hidden) return null;   // reported: hidden until an admin looks
  if (Date.now() - meta.lastOpened > 3600e3) { meta.lastOpened = Date.now(); await changeMeta(id, (m) => { m.lastOpened = meta.lastOpened; }); }
  return meta;
}
async function removeTape(id, meta) {
  await fsp.rm(tapeDir(id), { recursive: true, force: true });
  if (meta && meta.bytes) usedBytes = Math.max(0, usedBytes - meta.bytes);
  if (meta && meta.clips) await clips.letGo(id, meta.clips);
}

async function getManifest(req, res, id) {
  const wait = limited('read', clientIp(req));
  if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  const meta = await openTape(id);
  if (!meta) return err(res, 404, 'not_found', 'This tape does not exist or has expired.');
  const man = await fsp.readFile(path.join(tapeDir(id), 'manifest.json'));
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': man.length, 'Cache-Control': 'private, max-age=60', 'X-Tape-Expires': new Date(meta.lastOpened + TTL_MS).toISOString(), 'X-Tape-Layers': String(meta.layers.length) }, securityHeaders(req)));
  res.end(man);
}

async function getLayer(req, res, id, n) {
  const wait = limited('read', clientIp(req));
  if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  const meta = await openTape(id);
  const L = meta && meta.layers[n];
  if (!L) return err(res, 404, 'not_found', 'No such layer.');
  const file = path.join(tapeDir(id), 'layers', String(n));
  const size = L.bytes, range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  const head = Object.assign({ 'Content-Type': L.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' }, securityHeaders(req));
  if (range) {   // Safari's audio element asks for byte ranges
    let start = range[1] === '' ? Math.max(0, size - +range[2]) : +range[1];
    let end = range[1] !== '' && range[2] !== '' ? Math.min(+range[2], size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, Object.assign({ 'Content-Range': 'bytes */' + size }, head)); return res.end(); }
    res.writeHead(206, Object.assign({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 }, head));
    return pipeFile(file, res, { start, end });
  }
  res.writeHead(200, Object.assign({ 'Content-Length': size }, head));
  pipeFile(file, res);
}

async function clipApi(req, res, id) {
  if (req.method === 'GET') {
    const wait = limited('read', clientIp(req)); if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
    const size = await clips.open(id); if (!size) return err(res, 404, 'not_found', 'That recording isn’t here any more.');
    res.writeHead(200, Object.assign({ 'Content-Type': 'audio/wav', 'Content-Length': size, 'Cache-Control': 'private, max-age=86400' }, securityHeaders(req))); return pipeFile(clips.file(id), res);
  }
  if (req.method !== 'PUT' && req.method !== 'HEAD') return err(res, 405, 'method', 'Use GET, HEAD or PUT.', { Allow: 'GET, HEAD, PUT' });
  const wait = limited('clip', clientIp(req)); if (wait) return err(res, 429, 'rate_limited', 'Too many recordings from here. Try again later.', { 'Retry-After': String(wait) });
  if (req.method === 'HEAD') { res.writeHead(await clips.touch(id) ? 200 : 404, securityHeaders(req)); return res.end(); }
  if (!originOk(req)) return err(res, 403, 'origin', 'Recordings are only accepted from the suite itself.');
  if (REQUIRE_CARD && !keys.check(bearer(req))) return err(res, 401, 'card_needed', 'Enter the code from your Sonic card to send recordings.', { 'WWW-Authenticate': 'Bearer' });
  let b; try { b = await readBody(req, clips.MAX); } catch (e) { return err(res, e.status || 400, e.status === 413 ? 'too_big' : 'bad_body', e.status === 413 ? 'Recordings can be at most 12 seconds.' : 'Could not read the upload.'); }
  const bad = await clips.keep(id, b); if (bad) return err(res, ...bad);
  res.writeHead(204, securityHeaders(req)); res.end();
}

async function deleteTape(req, res, id) {
  if (!originOk(req)) return err(res, 403, 'origin', 'Deletes are only accepted from the suite itself.');
  const wait = limited('del', clientIp(req));
  if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  if (!ID_RE.test(id)) return err(res, 404, 'not_found', 'No such tape.');
  const meta = await readMeta(id);
  const tok = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  if (!meta) return err(res, 404, 'not_found', 'No such tape.');
  const given = Buffer.from(tok ? sha256(tok[1]) : '0'.repeat(64)), want = Buffer.from(meta.deleteHash);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return err(res, 403, 'bad_token', 'Wrong delete token.');
  await removeTape(id, meta);
  res.writeHead(204, securityHeaders(req)); res.end();
}

// ---------------------------------------------------------------------------
// Reports: anyone with a link can flag a tape. Reports from AUTO_HIDE_REPORTS different
// networks hide it until an admin restores or deletes it.
// ---------------------------------------------------------------------------
const REPORTS_FILE = () => path.join(DATA_DIR, 'reports.jsonl');
async function reportTape(req, res, id) {
  if (!originOk(req)) return err(res, 403, 'origin', 'Reports are only accepted from the suite itself.');
  const ip = clientIp(req);
  const wait = limited('report', ip);
  if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  if (!ID_RE.test(id)) return err(res, 404, 'not_found', 'No such tape.');
  const meta = await readMeta(id);
  if (!meta || expired(meta)) return err(res, 404, 'not_found', 'No such tape.');
  let reason = '';
  try { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}'); reason = String(b.reason || '').slice(0, 300); } catch (e) {}
  const who = sha256(id + '|' + ip).slice(0, 16);   // tells reporters apart without keeping their IPs
  meta.reporters = meta.reporters || [];
  if (!meta.reporters.includes(who)) meta.reporters.push(who);
  meta.reporters = meta.reporters.slice(-20);
  const hide = meta.reporters.length >= AUTO_HIDE_REPORTS && !meta.cleared;
  if (hide) meta.hidden = true;
  await writeJsonAtomic(path.join(tapeDir(id), 'meta.json'), meta);
  const line = JSON.stringify({ at: new Date().toISOString(), id, synth: meta.synth, reason, owner: meta.owner || null, reports: meta.reporters.length, hidden: !!meta.hidden }) + '\n';
  try {
    const st = await fsp.stat(REPORTS_FILE()).catch(() => null);
    if (st && st.size > 5 * 1048576) {   // keep the newest half
      const all = (await fsp.readFile(REPORTS_FILE(), 'utf8')).split('\n');
      await fsp.writeFile(REPORTS_FILE(), all.slice(Math.floor(all.length / 2)).join('\n'));
    }
    await fsp.appendFile(REPORTS_FILE(), line);
  } catch (e) { console.error('[report]', e.message); }
  console.log(`[report] tape ${id} (${meta.reporters.length} reports${hide ? ', hidden' : ''})`);
  send(res, 202, { ok: true });
}

// ---------------------------------------------------------------------------
// "Get a fix from Brian": what people asked for, shown on the main page
// fixes.json: { next, list: [{ n, at, synth, text, who, tape, phone, done }] }   tape and phone are only shown to the admin
// ---------------------------------------------------------------------------
const FIXES_FILE = () => path.join(DATA_DIR, 'fixes.json'), MAX_FIXES = 500;
let fixes = null, fixSave = Promise.resolve();
function loadFixes() {
  if (fixes) return fixes;
  let raw = null;
  try { raw = fs.readFileSync(FIXES_FILE(), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return (fixes = raw == null ? { next: 1, list: [] } : JSON.parse(raw));
}
function saveFixes() { fixSave = fixSave.catch(() => {}).then(() => writeJsonAtomic(FIXES_FILE(), fixes)); return fixSave; }
// "iPhone, iOS 17.2": enough to look for the bug
function phoneOf(ua) {
  const s = String(ua || ''), m = /(iPhone|iPad)[^)]*? OS (\d+[_\d]*)/.exec(s) || /(Android) ([\d.]+)/.exec(s);
  return m ? m[1] + ' ' + m[2].replace(/_/g, '.').slice(0, 10) : (/(Windows|Macintosh|CrOS|Linux)/.exec(s) || ['', ''])[1];
}
async function fixesApi(req, res) {
  if (req.method === 'GET') {
    if (REQUIRE_CARD && !keys.check(bearer(req))) return err(res, 401, 'card_needed', 'The fix list needs a Sonic card.');
    const w = limited('read', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
    const list = loadFixes().list.slice().sort((a, b) => (!!a.done - !!b.done) || b.n - a.n).slice(0, 100);
    // tape: 'notes' or 'link' when one came with it and is still here. open: where to see it.
    const kinds = await Promise.all(list.map(x => x.tape ? readMeta(x.tape).then(m => m && !m.hidden && !expired(m) ? m.kind : null, () => null) : null));
    return send(res, 200, { fixes: list.map((x, i) => ({ n: x.n, at: x.at, name: x.synth === 'index.html' ? 'Main page' : synthTitle(x.synth), text: x.text, who: x.who, done: !!x.done, tape: kinds[i], open: kinds[i] ? '/t/' + x.tape : x.synth === 'index.html' ? null : '/' + x.synth })) }, { 'Cache-Control': 'no-store' });
  }
  if (req.method !== 'POST') return err(res, 405, 'method', 'Use GET or POST.', { Allow: 'GET, POST' });
  if (!originOk(req)) return err(res, 403, 'origin', 'Fixes can only be asked for from the suite itself.');
  const w = limited('fix', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'That is a lot of fixes. Try again in an hour.', { 'Retry-After': String(w) });
  let b = null; try { b = JSON.parse((await readBody(req, 4096)).toString('utf8')); } catch (e) {}
  if (!b || typeof b !== 'object') return err(res, 400, 'bad_json', 'Send JSON.');
  const text = typeof b.text === 'string' ? b.text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 400) : '';
  if (!text) return err(res, 400, 'empty', 'Write a few words first.');
  if (typeof b.synth !== 'string' || !SYNTH_RE.test(b.synth) || !fs.existsSync(path.join(PUBLIC_DIR, b.synth))) return err(res, 400, 'bad_synth', 'Unknown page.');
  const db = loadFixes(), x = { n: db.next++, at: Date.now(), synth: b.synth, text, who: isInitials(b.who) && !RUDE.has(b.who) ? b.who : '', tape: ID_RE.test(b.tape) ? b.tape : null, phone: phoneOf(req.headers['user-agent']), done: false };
  db.list.push(x);
  while (db.list.length > MAX_FIXES) { const i = db.list.findIndex(y => y.done); db.list.splice(i < 0 ? 0 : i, 1); }   // finished ones go first
  await saveFixes(); console.log(`[fix] #${x.n} ${x.synth}`); register.write('fix', { synth: x.synth, who: x.who, phone: x.phone, name: text.slice(0, 80) });
  send(res, 201, { n: x.n });
}

// ---------------------------------------------------------------------------
// Card codes
// ---------------------------------------------------------------------------
async function redeem(req, res) {
  if (!originOk(req)) return err(res, 403, 'origin', 'Cards can only be activated from the suite itself.');
  const ip = clientIp(req);
  const wait = limited('redeem', ip);
  if (wait) return err(res, 429, 'rate_limited', 'Too many tries. Wait a bit, then check the code on your card.', { 'Retry-After': String(wait) });
  let code = '';
  try { code = JSON.parse((await readBody(req, 1024)).toString('utf8')).code; } catch (e) {}
  const r = keys.redeem(code);
  if (r.error === 'bad_code') {
    const w = limited('redeemFail', 'all');
    if (w) return err(res, 429, 'rate_limited', 'Too many tries right now. Try again later.', { 'Retry-After': String(w) });
    return err(res, 404, 'bad_code', 'That code was not found. Check the letters on your card.');
  }
  if (r.error === 'revoked') return err(res, 403, 'revoked', 'This card has been switched off.');
  if (r.error === 'full') return err(res, 409, 'full', 'This card is already in use on the most phones it allows.');
  console.log(`[card] ${r.serial} activated a device`);
  send(res, 200, r);
}
// Codes switched off: any phone gets a token by asking, so names, turns and limits still belong to a phone.
function openPass(req, res) {
  if (REQUIRE_CARD) return err(res, 403, 'card_needed', 'This needs the code from a Sonic card.');
  if (!originOk(req)) return err(res, 403, 'origin', 'Only the suite itself can ask for this.');
  const wait = limited('pass', clientIp(req));
  if (wait) return err(res, 429, 'rate_limited', 'Too many tries. Wait a bit.', { 'Retry-After': String(wait) });
  send(res, 200, keys.openPass());
}
function me(req, res) {
  const d = keys.check(bearer(req));
  if (!REQUIRE_CARD) return send(res, 200, { open: true });
  if (!d) return err(res, 401, 'card_needed', 'No card on this device.');
  send(res, 200, { card: d.card, serial: d.serial });
}

// /c/<slug>?k=<code>: a small page that activates the card on this phone, then opens its synth.
function cardPage(req, res, file, code) {
  const nonce = b64url(crypto.randomBytes(12));
  const target = '/' + file + (/_synth\.html$/.test(file) ? '?from=card' : '');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Sonic card</title></head>
<body style="font-family:system-ui;background:#0b0b10;color:#eee;padding:40px;text-align:center">
<h1 style="font-size:1.3rem">Activating your Sonic card…</h1><p id="msg"></p>
<p><a id="go" style="color:#a78bfa" href="${esc(target)}">Open the synth</a></p>
<script nonce="${nonce}">
(function () {
  var code = ${JSON.stringify(code).replace(/</g, '\\u003c')}, go = document.getElementById('go'), msg = document.getElementById('msg');
  history.replaceState(null, '', location.pathname);   // keep the code out of history and screenshots
  function open() { location.replace(go.getAttribute('href')); }
  var have = null; try { have = JSON.parse(localStorage.getItem('sonic-card') || 'null'); } catch (e) {}
  if (have && have.token) { open(); return; }
  fetch('/api/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code }) })
    .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (x) {
      if (x.ok) { localStorage.setItem('sonic-card', JSON.stringify({ token: x.j.token, card: x.j.card, serial: x.j.serial, at: Date.now() })); msg.textContent = 'Card activated! You can send short links now.'; setTimeout(open, 900); }
      else msg.textContent = x.j.message || 'Could not activate the card.';
    }).catch(function () { msg.textContent = 'No connection. You can still play.'; });
})();
</script></body></html>`;
  send(res, 200, html, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, pageCsp(nonce)));
}

// ---------------------------------------------------------------------------
// Ear Gym leaderboard: questions answered per level. Needs a card to post or to look.
// scores.json: { entries: [{ id, device, name, at, levels: { 1: [answered, right], … } }],
//                phones: { device: { at, credit, day, today } } }   how many more questions a phone may send
// ---------------------------------------------------------------------------
const SCORES_FILE = () => path.join(DATA_DIR, 'scores.json');
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.'’-]{0,13}$/u;
const SCORE = { levels: 4, perPost: 200, perDay: 1000, secondsEach: 1.5, namesPerDevice: 4, maxEntries: 2000, show: 25 };
let scores = null, scoreSave = Promise.resolve();
function loadScores() {
  if (scores) return scores;
  let raw = null;
  try { raw = fs.readFileSync(SCORES_FILE(), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  scores = raw == null ? { entries: [], phones: {} } : JSON.parse(raw);   // a broken file is an error, never an empty board that gets saved over it
  return scores;
}
function saveScores() { scoreSave = scoreSave.catch(() => {}).then(() => writeJsonAtomic(SCORES_FILE(), scores)); return scoreSave; }
const cleanName = (n) => { const s = typeof n === 'string' ? n.normalize('NFC').trim().replace(/\s+/g, ' ') : ''; return NAME_RE.test(s) ? s : null; };
// Initials (1 to 3 capitals), like an arcade machine. Each phone keeps its own row in scores.json, and people() adds up
// the rows with the same initials, because one person plays on more than one machine.
const isInitials = (n) => /^[A-Z]{1,3}$/.test(n);
const RUDE = new Set('ASS CUM FAG FAP FUC FUK FUQ FUX FCK COK COC DIK DIC DIX KKK KYS JIZ JAP NIG NGR PIS POO SEX SHT SLT TIT TWT VAG WTF CNT CUN'.split(' '));
const foldName = (n) => n.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// Who has this name? A name whose phone was switched off or reset is free to take over, scores included.
function nameOwner(name, device) {
  const all = loadScores().entries;
  if (isInitials(name)) {
    const same = all.filter(x => x.name === name), e = same.find(x => x.device === device) || same.find(x => !keys.serialOfDevice(x.device));
    return e ? { e, free: e.device !== device } : null;
  }
  const e = all.find(x => !isInitials(x.name) && foldName(x.name) === foldName(name));
  return e ? { e, free: !keys.serialOfDevice(e.device) } : null;
}
const rowsOf = (name) => loadScores().entries.filter(x => x.name === name);   // everything one person has, on every machine
// One line a person: { name, at, you, rows }
function people(device) {
  const by = new Map();
  for (const e of loadScores().entries) { const p = by.get(e.name) || { name: e.name, at: e.at, you: false, rows: [] }; p.rows.push(e); p.at = Math.min(p.at, e.at); if (device && e.device === device) p.you = true; by.set(e.name, p); }
  return [...by.values()];
}
const total = (rows, f) => rows.reduce((n, e) => n + (f(e) || 0), 0), at0 = (a, i) => a ? a[i] : 0;
const ranked = (list, make) => list.map((p, i) => Object.assign({ rank: i + 1, name: p.name }, make(p), p.you ? { you: true } : {})).filter((x, i) => i < SCORE.show || x.you);
function boardsFor(device) {
  const out = {};
  for (let L = 1; L <= SCORE.levels; L++) {
    const n = (p, i) => total(p.rows, e => at0(e.levels[L], i));
    out[L] = ranked(people(device).filter(p => n(p, 0) > 0).sort((a, b) => n(b, 0) - n(a, 0) || n(b, 1) - n(a, 1) || a.at - b.at), p => ({ fielded: n(p, 0), right: n(p, 1) }));
  }
  return out;
}
// Pass the Loop, by bars written in loops that got finished. The server counts these itself.
function loopBoard(device) {
  const n = (p, i) => total(p.rows, e => at0(e.loops, i));
  return ranked(people(device).filter(p => n(p, 0) > 0).sort((a, b) => n(b, 0) - n(a, 0) || a.at - b.at), p => ({ bars: n(p, 0), loops: n(p, 1) }));
}
// The row for these initials on this phone, made if need be. null: the phone has its four names, or the board is full.
function rowFor(device, name) {
  const db = loadScores(), mine = db.entries.filter(x => x.device === device); let e = mine.find(x => x.name === name);
  if (!e) {
    if (mine.length >= SCORE.namesPerDevice || db.entries.length >= SCORE.maxEntries) return null;
    e = { id: b64url(crypto.randomBytes(6)), device, name, at: Date.now(), levels: {} }; db.entries.push(e);
  }
  return e;
}
// Tapes sent, by the initials put on them. Sending the same tape twice in a row counts once.
function tapeBoard(device) {
  const n = (p) => total(p.rows, e => e.tapes);
  return ranked(people(device).filter(p => n(p) > 0).sort((a, b) => n(b) - n(a) || a.at - b.at), p => ({ tapes: n(p) }));
}
async function creditTape(device, name, hash, prizes) {
  const e = rowFor(device, name); if (!e) return null;
  if (!rowsOf(name).some(x => x.lastTape === hash)) { e.tapes = (e.tapes || 0) + 1; e.lastTape = hash; }
  const got = award(e, prizes); await saveScores(); return got;
}
// Prizes: once each for every set of initials, whichever machine they're on. -> { points, got: [the new ones] }
const SAVE = { points: 10, words: 'Tape saved', aDay: 20 };
const prizesOf = (name) => Object.assign({}, ...rowsOf(name).map(e => e.prizes || {}));
const savedOf = (name) => total(rowsOf(name), e => e.saved);
const pointsOf = (name) => Object.keys(prizesOf(name)).reduce((n, k) => n + (PRIZES[k] ? PRIZES[k].points : 0), 0) + savedOf(name) * SAVE.points;
// A new tape in My tapes. The page's word for it, so only a few count in a day, and the same tape counts once.
function creditSave(e, key) {
  const day = Math.floor(Date.now() / 86400e3), s = e.saves && e.saves.day === day ? e.saves : { day, n: 0, ids: (e.saves && e.saves.ids) || [] };
  const all = rowsOf(e.name).map(x => x === e ? s : x.saves).filter(Boolean);   // so many a day for the person, not for each machine
  if (total(all, x => x.day === day ? x.n : 0) >= SAVE.aDay || all.some(x => (x.ids || []).includes(key))) return false;
  s.n++; s.ids = s.ids.concat(key).slice(-60); e.saves = s; e.saved = (e.saved || 0) + 1; e.at = e.at || Date.now(); return true;
}
function award(e, ids) {
  const had = prizesOf(e.name), got = ids.filter(k => PRIZES[k] && !had[k]);
  got.forEach(k => { e.prizes = e.prizes || {}; e.prizes[k] = Date.now(); register.write('prize', { who: e.name, device: e.device, name: PRIZES[k].words }); });
  return { points: pointsOf(e.name), got: got.map(k => PRIZES[k]) };
}
function pointsBoard(device) {
  const last = (p) => Math.max(0, ...Object.values(p.prizes));
  const list = people(device).map(p => Object.assign(p, { points: pointsOf(p.name), prizes: prizesOf(p.name), saved: savedOf(p.name) })).filter(p => p.points > 0).sort((a, b) => b.points - a.points || last(a) - last(b));
  return ranked(list, p => ({ points: p.points, prizes: Object.keys(p.prizes).filter(k => PRIZES[k]).map(k => PRIZES[k].words).concat(p.saved ? p.saved + (p.saved === 1 ? ' tape saved' : ' tapes saved') : []) }));
}
const layerKey = (L) => JSON.stringify([L.y, L.e, L.n]);
// Somebody else's tape with at least one of their layers still on it and at least one new one
async function isRemix(from, man) {
  if (typeof from !== 'string' || !ID_RE.test(from)) return false;
  const meta = await readMeta(from); if (!meta || meta.kind !== 'notes' || meta.hidden || meta.by === man.by) return false;
  const old = JSON.parse(await fsp.readFile(path.join(tapeDir(from), 'manifest.json'), 'utf8')).tape.layers.map(layerKey), now = man.tape.layers.map(layerKey);
  return now.some(k => old.includes(k)) && (now.length > old.length || now.some(k => !old.includes(k)));
}
// ---------- where a tape has been ----------
// Each sending is a step: who, when, which synths they added, and whether they changed anything. Nobody is noted for only opening it. A tape carries the steps before it (trail), so they outlive the
// older links, and knows the tapes built on it (kids). Ids never leave the server this way: they are what lets people open a tape.
const MAX_STEPS = 30;
async function addStep(id, meta, man, from) {
  const old = typeof from === 'string' && ID_RE.test(from) ? await readMeta(from) : null, known = old && old.kind === 'notes' && !old.hidden;
  const was = known ? JSON.parse(await fsp.readFile(path.join(tapeDir(from), 'manifest.json'), 'utf8')).tape : null, had = was ? was.layers.map(layerKey) : [];
  meta.step = { by: man.by || '', name: man.tape.name || '', at: meta.created, layers: man.tape.layers.length, add: man.tape.layers.filter(L => { const i = had.indexOf(layerKey(L)); if (i >= 0) had.splice(i, 1); return i < 0; }).map(L => L.y) };
  if (!known) return;
  if (JSON.stringify([was.bpm, was.name || '', was.layers]) !== JSON.stringify([man.tape.bpm, man.tape.name || '', man.tape.layers])) meta.step.chg = 1;   // not the same tape that came in
  if (mixOf(was) !== mixOf(man.tape)) meta.step.mix = meta.step.chg = 1;
  meta.trail = (old.trail || []).concat(Object.assign({ id: from }, old.step)).slice(-MAX_STEPS);
  await changeMeta(from, (m) => { m.kids = (m.kids || []).concat(id).slice(-MAX_STEPS); });
}
async function travels(req, res, id) {
  const wait = limited('read', clientIp(req)); if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  const meta = ID_RE.test(id) ? await readMeta(id) : null;
  if (!meta || meta.hidden || meta.kind !== 'notes' || expired(meta)) return err(res, 404, 'not_found', 'This tape does not exist or has expired.');
  const steps = [], seen = new Set(), tell = (s) => { if (s && s.at) steps.push({ by: s.by, name: s.name, at: s.at, layers: s.layers, add: s.add, chg: s.chg, mix: s.mix }); };
  for (const s of meta.trail || []) { seen.add(s.id); tell(s); }
  const line = [id];
  while (line.length && seen.size < 100) { const k = line.shift(); if (seen.has(k)) continue; seen.add(k); const m = k === id ? meta : await readMeta(k); if (!m || m.hidden) continue; tell(m.step); line.push(...(m.kids || [])); }
  return send(res, 200, { steps: steps.sort((a, b) => a.at - b.at) });
}
// ---------- My tapes: the copy kept here (shelves.js) ----------
async function shelfApi(req, res, what) {
  if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
  if (!originOk(req)) return err(res, 403, 'origin', 'Only the suite itself can ask for this.');
  const ip = clientIp(req), w = limited(what === 'sync' ? 'shelf' : 'move', ip); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
  const https = publicBase(req).startsWith('https:'), tok = shelves.token(req), set = (t) => ({ 'Set-Cookie': shelves.cookie(t, https) });
  let b = null; try { b = JSON.parse((await readBody(req, what === 'sync' ? shelves.BODY : 4096)).toString('utf8')); } catch (e) { if (e.status) return err(res, e.status, 'too_big', 'That is too much at once.'); }
  if (!b || typeof b !== 'object') return err(res, 400, 'bad_json', 'Send JSON.');
  if (what === 'join') { const t = await shelves.join(b.code, tok); return t ? send(res, 200, {}, set(t)) : err(res, 404, 'not_found', 'That code has run out.'); }
  let s = await shelves.find(tok), mine = tok, fresh = false;
  if (what === 'move') return s ? send(res, 200, await shelves.code(s)) : err(res, 404, 'not_found', 'No tapes are kept here for this phone.');
  if (!s) {   // a phone nobody knows. It gets a list once it has something to put on it.
    if (!Array.isArray(b.put) || !b.put.length) return send(res, 200, { none: true });
    const n = limited('shelfNew', ip); if (n) return err(res, 429, 'rate_limited', 'Too many new phones at once.', { 'Retry-After': String(n) });
    ({ s, tok: mine } = await shelves.make()); fresh = true;
  }
  const out = await shelves.sync(s, b); if (!out) return err(res, 503, 'again', 'Try again.');
  if (fresh) out.fresh = true;
  return send(res, 200, out, set(mine));
}
// What the pages say happened. Someone's own word is good enough for how many synths they opened: it is worth 100 points once.
async function eventsApi(req, res) {
  if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
  if (!originOk(req)) return err(res, 403, 'origin', 'Only the suite itself can add to this.');
  const w = limited('event', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
  let b = null; try { b = JSON.parse((await readBody(req, 8192)).toString('utf8')); } catch (e) {}
  if (!b || typeof b !== 'object') return err(res, 400, 'bad_json', 'Send JSON.');
  const page = (f) => typeof f === 'string' && SYNTH_RE.test(f) && fs.existsSync(path.join(PUBLIC_DIR, f));
  if (!register.FROM_PAGES.has(b.what) || !page(b.synth)) return err(res, 400, 'bad_event', 'Unknown event.');
  const d = keys.check(bearer(req)), who = typeof b.who === 'string' && isInitials(b.who) && !RUDE.has(b.who) ? b.who : '';
  register.write(b.what, { synth: b.synth, who, device: d && d.id, phone: phoneOf(req.headers['user-agent']), name: tapeName(b.name) });
  if (!d || !who) return send(res, 200, {});
  const due = [], mine = Array.isArray(b.opened) ? new Set(b.opened.slice(0, 100).filter(f => /_synth\.html$/.test(f) && page(f))) : new Set();
  if (b.sent > 0) due.push('share'); if (mine.size >= 10) due.push('ten');
  const had = prizesOf(who);
  const key = b.what === 'save' && typeof b.key === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(b.key) ? b.key : '';
  if (!key && !due.some(k => !had[k])) return send(res, 200, { points: pointsOf(who), got: [] });
  const e = rowFor(d.id, who); if (!e) return send(res, 200, {});
  const plus = key && creditSave(e, key), out = award(e, due); if (plus) out.got.push({ points: SAVE.points, words: SAVE.words }); await saveScores(); send(res, 200, out);
}
// ---------- liner notes, some of them locked (register.js) ----------
let LINER = null;
function liner() {
  if (!LINER) { try { LINER = JSON.parse(vm.runInNewContext(fs.readFileSync(path.join(PUBLIC_DIR, 'liner-notes.js'), 'utf8') + '\n;JSON.stringify(LINER)', {}, { timeout: 2000 })); } catch (e) { console.error('[notes]', e.message); LINER = []; } }
  return LINER;
}
// The page's own file, with the words taken out of the locked ones
function linerFile(req, res) {
  const js = 'const LINER = ' + JSON.stringify(liner().map(d => register.canRead(d.n) ? d : { n: d.n, name: d.name, locked: true })) + ';\n';
  return send(res, 200, req.method === 'HEAD' ? '' : js, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
}
function notesApi(req, res, url) {
  if (req.method !== 'GET') return err(res, 405, 'method', 'Use GET.', { Allow: 'GET' });
  const w = limited('read', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
  const who = String(url.searchParams.get('who') || '');
  return send(res, 200, { notes: isInitials(who) ? liner().filter(d => !register.canRead(d.n) && register.canRead(d.n, who)) : [] });
}
// The cards on the main page: [{ n, name, file }]
let SYNTHS = null;
function synthList() {
  if (!SYNTHS) { try { SYNTHS = JSON.parse(/const ITEMS = (\[.*?\]);/s.exec(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'))[1]).map(x => ({ n: +x.num.slice(1), name: x.name, file: x.file })).filter(x => liner().some(d => d.n === x.n)); } catch (e) { console.error('[morning]', e.message); SYNTHS = []; } }
  return SYNTHS;
}
function whatsNew() { try { return JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'whats-new.json'), 'utf8')); } catch (e) { console.error('[morning]', e.message); return []; } }
async function todayApi(req, res) {
  if (req.method !== 'GET') return err(res, 405, 'method', 'Use GET.', { Allow: 'GET' });
  return send(res, 200, await morning.today(!REQUIRE_CARD || !!keys.check(bearer(req))));
}
async function creditLoop(writers) {
  const once = new Set(); let any = false;
  for (const w of writers) {
    if (!w.device) continue;
    const e = rowFor(w.device, w.name); if (!e) continue;
    e.loops = e.loops || [0, 0]; e.loops[0]++; any = true;
    if (!once.has(e.name)) { once.add(e.name); e.loops[1]++; }
  }
  if (any) await saveScores();
}

// ---------------------------------------------------------------------------
// Pass the Loop (chains.js)
// ---------------------------------------------------------------------------
const CHAIN_ERRORS = {
  bad_bar: [400, 'That bar did not make sense to the server.'], not_found: [404, 'This loop does not exist, or nobody opened it for a long time.'], full: [507, 'There are too many loops going around. Try again later.'],
  done: [409, 'This loop is already finished.'], moved_on: [409, 'Somebody else got to this bar first.'], your_turn_is_over: [409, 'You wrote the last bar. Send it to somebody else.']
};
async function chainsApi(req, res, id, bars) {
  const d = keys.check(bearer(req));
  if (req.method === 'GET' && id && !bars) {
    const w = limited('read', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
    const c = await chains.get(id, d && d.id);
    return c ? send(res, 200, c) : err(res, 404, 'not_found', CHAIN_ERRORS.not_found[1]);
  }
  if (req.method !== 'POST' || (id && !bars)) return err(res, 405, 'method', id && !bars ? 'Use GET.' : 'Use POST.', { Allow: id && !bars ? 'GET' : 'POST' });
  if (!originOk(req)) return err(res, 403, 'origin', 'Bars can only be sent from the suite itself.');
  if (REQUIRE_CARD && !d) return err(res, 401, 'card_needed', 'Adding a bar needs a Sonic card.', { 'WWW-Authenticate': 'Bearer' });
  const w = limited('uploadIp', clientIp(req)) || (d && limited('bar', d.id));
  if (w) return err(res, 429, 'rate_limited', 'That is a lot of bars. Try again in a few minutes.', { 'Retry-After': String(w) });
  let b = null; try { b = JSON.parse((await readBody(req, 4096)).toString('utf8')); } catch (e) {}
  if (!b || typeof b !== 'object') return err(res, 400, 'bad_json', 'Send JSON.');
  if (b.bar && RUDE.has(b.bar.name)) return err(res, 400, 'bad_name', 'Pick different letters.');
  const r = id ? await chains.add(id, b, d ? d.id : null) : await chains.create(b, d ? d.id : null);
  if (r.error) return send(res, CHAIN_ERRORS[r.error][0], Object.assign({ error: r.error, message: CHAIN_ERRORS[r.error][1] }, r.chain ? { chain: r.chain } : {}));
  if (r.writers) await creditLoop(r.writers);
  if (!id || r.writers) register.write(id ? 'loop' : 'loopstart', { synth: 'pass_the_loop_synth.html', who: b.bar && isInitials(b.bar.name) ? b.bar.name : '', device: d && d.id, phone: phoneOf(req.headers['user-agent']) });
  return send(res, id ? 200 : 201, Object.assign({ url: publicBase(req) + '/p/' + r.chain.id }, r.chain));
}
// Everything that can't be made again: card codes, scores and loops being passed around. Not the tapes.
const pepperTag = () => keys.pepperTag();
async function backup() { return { sonicBackup: 1, at: new Date().toISOString(), pepper: pepperTag(), keys: keys.dump(), scores: loadScores(), fixes: loadFixes(), chains: await chains.dump(), notes: register.locks(), mornings: morning.dump() }; }
async function restoreBackup(b) {
  if (!b || b.sonicBackup !== 1 || !b.keys || !b.keys.codes || !b.scores || !Array.isArray(b.scores.entries)) return [400, 'bad_backup', 'That is not a backup file.'];
  if (b.pepper !== pepperTag()) return [409, 'pepper', 'This server has a different CODE_PEPPER, so the printed codes would not work. Set the old one first.'];
  if (keys.stats().codes || loadScores().entries.length) return [409, 'not_empty', 'This server already has codes or scores. A backup only goes onto an empty one.'];
  keys.load(b.keys); scores = b.scores; await saveScores(); if (b.fixes && Array.isArray(b.fixes.list)) { fixes = b.fixes; await saveFixes(); } await chains.load(b.chains); if (b.notes && typeof b.notes === 'object') await register.setLocks(b.notes); if (b.mornings && Array.isArray(b.mornings.days)) await morning.load(b.mornings);
  return null;
}

async function scoresApi(req, res, p) {
  if (req.method !== 'GET' && !originOk(req)) return err(res, 403, 'origin', 'Scores can only be sent from the suite itself.');
  const d = keys.check(bearer(req));
  if (!d && (REQUIRE_CARD || req.method !== 'GET')) return err(res, 401, 'card_needed', 'The leaderboard needs a Sonic card.');
  if (req.method === 'GET') {
    const w = limited('read', d ? d.id : clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': String(w) });
    return send(res, 200, { levels: boardsFor(d && d.id), loops: loopBoard(d && d.id), tapes: tapeBoard(d && d.id), points: pointsBoard(d && d.id) }, { 'Cache-Control': 'no-store' });
  }
  const w = limited('score', d.id); if (w) return err(res, 429, 'rate_limited', 'Too many updates. Try again in a few minutes.', { 'Retry-After': String(w) });
  let b = null; try { b = JSON.parse((await readBody(req, 2048)).toString('utf8')); } catch (e) {}
  if (!b || typeof b !== 'object') return err(res, 400, 'bad_json', 'Send JSON.');
  const db = loadScores(), badName = 'Use letters and numbers, up to 14 of them.';

  if (p === '/api/scores/rename') {
    if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
    const to = cleanName(b.to), from = cleanName(b.from); if (!to || !from) return err(res, 400, 'bad_name', badName);
    const mine = db.entries.find(x => x.device === d.id && x.name === from), other = nameOwner(to, d.id);
    if (RUDE.has(to)) return err(res, 400, 'bad_name', 'Pick different letters.');
    if (other && other.e !== mine && !(isInitials(to) && other.free)) return err(res, 409, 'taken', isInitials(to) ? 'This phone already has those initials on the board.' : 'Someone already has that name.');
    if (mine) { mine.name = to; await saveScores(); }
    return send(res, 200, { name: to });
  }
  if (req.method === 'DELETE') {
    const i = db.entries.findIndex(x => x.device === d.id && x.name === cleanName(b.name));
    if (i < 0) return err(res, 404, 'not_found', 'That name is not on the board.');
    db.entries.splice(i, 1); await saveScores();
    return send(res, 200, { removed: true });
  }
  if (req.method !== 'POST') return err(res, 405, 'method', 'Use GET, POST or DELETE.', { Allow: 'GET, POST, DELETE' });
  const name = cleanName(b.name); if (!name) return err(res, 400, 'bad_name', badName);
  if (RUDE.has(name)) return err(res, 400, 'bad_name', 'Pick different letters.');
  const L = b.level, n = b.fielded, r = b.right;
  if (![L, n, r].every(Number.isInteger) || L < 1 || L > SCORE.levels || n < 0 || n > SCORE.perPost || r < 0 || r > n) return err(res, 400, 'bad_score', 'Those numbers do not add up.');
  const now = Date.now(), day = Math.floor(now / 86400e3), found = nameOwner(name, d.id);
  let e = found && found.e;
  if (e && e.device !== d.id) {
    if (!found.free) return err(res, 409, 'taken', 'Someone already has that name.');
    if (db.entries.filter(x => x.device === d.id).length >= SCORE.namesPerDevice) return err(res, 409, 'names', 'This phone already has its four names.');
    e.device = d.id;
  }
  if (!e) {
    if (db.entries.filter(x => x.device === d.id).length >= SCORE.namesPerDevice) return err(res, 409, 'names', 'This phone already has its four names.');
    if (db.entries.length >= SCORE.maxEntries) return err(res, 507, 'full', 'The board is full.');
    e = { id: b64url(crypto.randomBytes(6)), device: d.id, name, at: now, levels: {} };
    db.entries.push(e);
  }
  // Nobody reads and answers a question in under a second and a half, so a phone earns room for one more every
  // 1.5 s, up to 200 saved up. A script posting big numbers gets no further than a fast kid.
  const ph = db.phones[d.id] || (db.phones[d.id] = { at: now, credit: SCORE.perPost, day, today: 0 });
  ph.credit = Math.min(SCORE.perPost, ph.credit + Math.max(0, now - ph.at) / 1000 / SCORE.secondsEach); ph.at = now;
  if (ph.day !== day) { ph.day = day; ph.today = 0; for (const k of Object.keys(db.phones)) if (day - db.phones[k].day > 2) delete db.phones[k]; }
  const take = Math.max(0, Math.min(n, Math.floor(ph.credit), SCORE.perDay - ph.today));
  const lv = e.levels[L] || (e.levels[L] = [0, 0]);
  lv[0] += take; lv[1] += n ? Math.min(take, Math.round(r * take / n)) : 0; ph.credit -= take; ph.today += take;
  if (take) e.at = now;
  await saveScores();
  send(res, 200, { name: e.name, accepted: take, fielded: lv[0], right: lv[1] });
}

// ---------------------------------------------------------------------------
// Admin API: Authorization: Bearer <ADMIN_TOKEN>. Off (404) when ADMIN_TOKEN is not set.
// ---------------------------------------------------------------------------
// GET /api/admin/disk?dir=tapes: what's on the data volume: how full it is, and one folder at a time. Names, sizes and dates only, never what's inside a file
async function weigh(dir) {
  let bytes = 0, files = 0; const L = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (let i = 0; i < L.length; i += 50) await Promise.all(L.slice(i, i + 50).map(async e => {
    const f = path.join(dir, e.name); if (e.isDirectory()) { const w = await weigh(f); bytes += w.bytes; files += w.files; } else if (e.isFile()) { const s = await fsp.stat(f).catch(() => null); if (s) { bytes += s.size; files++; } }
  }));
  return { bytes, files };
}
async function diskApi(req, res) {
  const parts = (new URL(req.url, 'http://x').searchParams.get('dir') || '').split('/').filter(Boolean), here = path.join(DATA_DIR, ...parts);
  if (parts.length > 6 || !parts.every(x => /^[A-Za-z0-9_-][A-Za-z0-9_.+-]{0,120}$/.test(x))) return err(res, 400, 'bad_dir', 'No folder like that.');
  let L; try { const s = await fsp.lstat(here); if (!s.isDirectory() && parts.length) throw 0; L = await fsp.readdir(here, { withFileTypes: true }); } catch (e) { return err(res, 404, 'not_found', 'That folder isn’t there.'); }
  const folders = [], files = [];
  for (const e of L) if (e.isDirectory()) folders.push(Object.assign({ name: e.name }, await weigh(path.join(here, e.name)))); else if (e.isFile()) { const s = await fsp.stat(path.join(here, e.name)).catch(() => null); if (s) files.push({ name: e.name, bytes: s.size, at: Math.round(s.mtimeMs) }); }
  folders.sort((a, b) => b.bytes - a.bytes); files.sort((a, b) => b.at - a.at);
  let free = null, total = null; try { const s = await fsp.statfs(DATA_DIR); free = s.bavail * s.bsize; total = s.blocks * s.bsize; } catch (e) {}
  return send(res, 200, { dir: parts.join('/'), free, total, folders: folders.slice(0, 300), moreFolders: Math.max(0, folders.length - 300), files: files.slice(0, 300), moreFiles: Math.max(0, files.length - 300), upSince: Math.round(Date.now() - process.uptime() * 1000), memory: process.memoryUsage().rss, node: process.version }, { 'Cache-Control': 'no-store' });
}
async function admin(req, res, p) {
  if (!ADMIN_TOKEN) return err(res, 404, 'not_found', 'Not found.');
  const ip = clientIp(req);
  const tok = bearer(req);
  if (!tok || !sameSecret(tok, ADMIN_TOKEN)) {
    const w = limited('adminFail', ip);
    console.log('[admin] refused a request from ' + ip);
    return err(res, w ? 429 : 401, 'admin', 'Admin token needed.', w ? { 'Retry-After': String(w) } : undefined);
  }
  let body = {};
  if (req.method === 'POST') { try { body = JSON.parse((await readBody(req, p === '/api/admin/backup' ? 32 * 1024 * 1024 : 64 * 1024)).toString('utf8') || '{}'); } catch (e) { return err(res, 400, 'bad_json', 'Send JSON.'); } }
  let m;
  if (p === '/api/admin/backup' && req.method === 'GET') return send(res, 200, await backup());
  if (p === '/api/admin/backup' && req.method === 'POST') { const bad = await restoreBackup(body); return bad ? err(res, ...bad) : send(res, 200, { restored: keys.stats() }); }
  if (p === '/api/admin/traffic' && req.method === 'GET') return send(res, 200, await traffic.read(Math.min(90, Math.max(1, Math.round(+new URL(req.url, 'http://x').searchParams.get('days')) || 14))), { 'Cache-Control': 'no-store' });
  if (p === '/api/admin/disk' && req.method === 'GET') return diskApi(req, res);
  if (p === '/api/admin/stats' && req.method === 'GET') return send(res, 200, Object.assign({ usedMB: +(usedBytes / 1048576).toFixed(1) }, clips.stats(), keys.stats()));
  if (p === '/api/admin/codes' && req.method === 'POST') {
    const card = String(body.card || ''), count = Math.floor(+body.count || 0);
    if (!Object.prototype.hasOwnProperty.call(CARDS, card) && card !== 'any') return err(res, 400, 'bad_card', 'Unknown card slug (see cards.json), or use "any".');
    if (!(count >= 1 && count <= 2000)) return err(res, 400, 'bad_count', 'count must be 1 to 2000.');
    const base = publicBase(req);
    const codes = keys.mint(card, count, String(body.note || '').slice(0, 200)).map(c => Object.assign(c, { url: base + '/c/' + (card === 'any' ? 'start' : card) + '?k=' + c.code }));
    console.log(`[admin] minted ${count} codes for ${card}`);
    if (/csv/.test(req.headers.accept || '')) {
      const csv = 'serial,card,code,url\n' + codes.map(c => [c.serial, c.card, c.code, c.url].join(',')).join('\n') + '\n';
      return send(res, 200, csv, { 'Content-Type': 'text/csv; charset=utf-8' });
    }
    return send(res, 200, { codes });
  }
  if (p === '/api/admin/revoke' && req.method === 'POST') {
    let done = null;
    if (body.tape) {   // switch off whoever uploaded this tape (their phone, or with card:true their whole card)
      const meta = ID_RE.test(body.tape) && await readMeta(body.tape);
      if (!meta || !meta.owner) return err(res, 404, 'not_found', 'No such tape, or it has no owner.');
      done = body.card ? keys.revokeCode(keys.serialOfDevice(meta.owner) || '') : keys.revokeDevice(meta.owner);
    } else if (body.device) done = keys.revokeDevice(String(body.device));
    else if (body.code || body.serial) done = keys.revokeCode(String(body.code || body.serial));
    if (!done) return err(res, 404, 'not_found', 'Nothing matched.');
    console.log('[admin] revoked ' + done);
    return send(res, 200, { revoked: done });
  }
  if (p === '/api/admin/reset' && req.method === 'POST') {
    const done = keys.resetCode(String(body.code || body.serial || ''));
    if (!done) return err(res, 404, 'not_found', 'Nothing matched.');
    return send(res, 200, { reset: done });
  }
  if (p === '/api/admin/reports' && req.method === 'GET') {
    let lines = [];
    try { lines = (await fsp.readFile(REPORTS_FILE(), 'utf8')).trim().split('\n').filter(Boolean).slice(-200).map(l => JSON.parse(l)); } catch (e) {}
    return send(res, 200, { reports: lines.reverse() });
  }
  if (p === '/api/admin/events' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    return send(res, 200, await register.read({ limit: Math.min(2000, Math.max(1, +q.get('limit') || 200)), days: Math.min(3650, Math.max(1, +q.get('days') || 30)), what: q.get('what') || '', who: q.get('who') || '' }));
  }
  if (p === '/api/admin/feed' && req.method === 'GET') return send(res, 200, await morning.feed());
  if (p === '/api/admin/notes' && req.method === 'GET') return send(res, 200, { cards: liner().map(d => ({ n: d.n, name: d.name })), locks: register.locks() });
  if (p === '/api/admin/notes' && req.method === 'POST') {   // { cards: [1, 2] or 'all', locked: true, who: ['ABC'] }
    const all = liner().map(d => d.n), cards = body.cards === 'all' ? all : Array.isArray(body.cards) ? body.cards.map(Number).filter(n => all.includes(n)) : [];
    if (!cards.length) return err(res, 400, 'bad_card', 'Pick a card by its number, 1 to ' + all.length + ', or "all".');
    const who = Array.isArray(body.who) ? [...new Set(body.who.map(x => String(x).trim().toUpperCase()).filter(Boolean))] : [];
    if (!who.every(isInitials)) return err(res, 400, 'bad_name', 'Initials are one to three letters.');
    const next = Object.assign({}, register.locks());
    for (const n of cards) if (body.locked === false) delete next[n]; else if (body.cards !== 'all' || who.length || !next[n]) next[n] = who.slice(0, 100);   // locking them all keeps the initials already typed
    await register.setLocks(next); return send(res, 200, { locks: next });
  }
  if (p === '/api/admin/fixes' && req.method === 'GET') return send(res, 200, { fixes: loadFixes().list.slice().reverse() });
  if ((m = /^\/api\/admin\/fixes\/(\d{1,7})$/.exec(p)) && (req.method === 'POST' || req.method === 'DELETE')) {
    const db = loadFixes(), i = db.list.findIndex(x => x.n === +m[1]);
    if (i < 0) return err(res, 404, 'not_found', 'No fix with that number.');
    if (req.method === 'DELETE') db.list.splice(i, 1); else db.list[i].done = body.done !== false;
    await saveFixes();
    return send(res, 200, { fix: +m[1], is: req.method === 'DELETE' ? 'deleted' : body.done !== false ? 'fixed' : 'open' });
  }
  if (p === '/api/admin/scores' && req.method === 'GET') return send(res, 200, { entries: loadScores().entries.map(e => ({ id: e.id, name: e.name, serial: keys.serialOfDevice(e.device), levels: e.levels, tapes: e.tapes, loops: e.loops, points: pointsOf(e.name), prizes: e.prizes })) });
  if ((m = /^\/api\/admin\/scores\/([A-Za-z0-9_-]{8})$/.exec(p)) && req.method === 'DELETE') {
    const db = loadScores(), i = db.entries.findIndex(e => e.id === m[1]);
    if (i < 0) return err(res, 404, 'not_found', 'No such entry.');
    const [gone] = db.entries.splice(i, 1); await saveScores();
    return send(res, 200, { removed: gone.name });
  }
  if ((m = /^\/api\/admin\/tapes\/([A-Za-z0-9_-]{22})(\/restore)?$/.exec(p))) {
    const id = m[1], meta = await readMeta(id);
    if (!meta) return err(res, 404, 'not_found', 'No such tape.');
    if (m[2] && req.method === 'POST') { meta.hidden = false; meta.cleared = true; await writeJsonAtomic(path.join(tapeDir(id), 'meta.json'), meta); return send(res, 200, { restored: id }); }
    if (!m[2] && req.method === 'DELETE') { await removeTape(id, meta); console.log('[admin] deleted tape ' + id); res.writeHead(204, securityHeaders(req)); return res.end(); }
    if (!m[2] && req.method === 'GET') {
      const out = Object.assign({}, meta, { serial: meta.owner ? keys.serialOfDevice(meta.owner) : null });
      delete out.deleteHash;
      try { out.manifest = JSON.parse(await fsp.readFile(path.join(tapeDir(id), 'manifest.json'), 'utf8')); } catch (e) {}
      return send(res, 200, out);
    }
  }
  return err(res, 404, 'not_found', 'Not found.');
}

// ---------------------------------------------------------------------------
// Landing page for /t/<id>: opens the tape's synth (link tapes), with preview tags
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function synthTitle(file) {
  if (!file) return 'Sonic Suite';
  try { const m = /<title>([^<]*)<\/title>/i.exec(fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8').slice(0, 4000)); if (m) return m[1].split(/[—-]/)[0].trim(); } catch (e) {}
  return file.replace(/_synth\.html$|\.html$/, '').replace(/_/g, ' ');
}
async function landing(req, res, id) {
  const meta = await openTape(id);
  if (!meta) {
    return send(res, 404, `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tape not found</title><body style="font-family:system-ui;background:#0b0b10;color:#eee;padding:40px;text-align:center"><h1>This tape has expired</h1><p>Tapes last ${TTL_DAYS} days after they were last opened.</p><p><a style="color:#a78bfa" href="/">Open Sonic Suite</a></p>`, { 'Content-Type': 'text/html; charset=utf-8' });
  }
  let target = '/' + (meta.synth || 'index.html');
  if (meta.kind === 'link') {
    const man = JSON.parse(await fsp.readFile(path.join(tapeDir(id), 'manifest.json'), 'utf8'));
    target += '#' + man.hash;
  } else {
    target += '?tape=' + id;
  }
  const title = synthTitle(meta.synth), what = meta.name ? esc(meta.name) + (meta.by ? ', a tape by ' + esc(meta.by) : ', a tape from ' + esc(title)) : (meta.kind === 'notes' ? 'A tape from ' : 'A sound from ') + esc(title);
  const nonce = b64url(crypto.randomBytes(12));
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${what} · Sonic Suite</title>
<meta property="og:title" content="${what}">
<meta property="og:description" content="Tap to play it and add your own layer.">
<meta property="og:site_name" content="Sonic Suite">
<meta name="robots" content="noindex">
</head><body style="font-family:system-ui;background:#0b0b10;color:#eee;padding:40px;text-align:center">
<p>Opening ${esc(title)}…</p><p><a id="go" style="color:#a78bfa" href="${esc(target)}">Tap here if nothing happens</a></p>
<script nonce="${nonce}">try { sessionStorage.setItem('sonic-tape', ${JSON.stringify(id)}); sessionStorage.setItem('sonic-gift', ${JSON.stringify(meta.synth || '')}); } catch (e) {}
location.replace(document.getElementById('go').getAttribute('href'));</script>
</body></html>`;
  send(res, 200, html, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, pageCsp(nonce)));
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------
// A file that vanishes mid-read (a tape deleted while it plays) must not crash the process.
function pipeFile(file, res, opts) {
  const st = fs.createReadStream(file, opts);
  st.on('error', () => res.destroy());
  res.on('close', () => st.destroy());
  st.pipe(res);
}
// The synth pages: scripts, styles, fonts and models only from this site (vendor/), and data
// (recordings, camera frames) can only be sent back here. Inline scripts stay allowed: every synth
// is one HTML file. Pages with MediaPipe also get 'unsafe-eval', because iOS 15 Safari has no
// 'wasm-unsafe-eval' and refuses WebAssembly without it.
const PAGE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'%EVAL%; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; " +
  "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";
const WASM_PAGES = new Set();
function scanPages() {
  try { for (const f of fs.readdirSync(PUBLIC_DIR)) if (f.endsWith('.html') && fs.readFileSync(path.join(PUBLIC_DIR, f), 'utf8').includes('vendor/mediapipe/')) WASM_PAGES.add(f); } catch (e) {}
}
const pageCspFor = (file) => PAGE_CSP.replace('%EVAL%', WASM_PAGES.has(path.basename(file)) ? " 'unsafe-eval'" : '');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webp': 'image/webp', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const HIDDEN = /(^|\/)(\.|synth_collab_relay\.py$|synth_suite_architecture\.md$)/;   // dotfiles and the old relay script stay private
async function serveStatic(req, res, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch (e) { return err(res, 400, 'bad_path', 'Bad path.'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep) || HIDDEN.test(rel.slice(1))) return err(res, 404, 'not_found', 'Not found.');
  let st;
  try { st = await fsp.stat(file); } catch (e) { return err(res, 404, 'not_found', 'Not found.'); }
  if (!st.isFile()) return err(res, 404, 'not_found', 'Not found.');
  const ext = path.extname(file).toLowerCase();
  const etag = '"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
  const head = Object.assign({}, securityHeaders(req), {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : rel.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache',   // pages and their scripts must never be from two different deploys
    'ETag': etag,
    'Cross-Origin-Resource-Policy': 'cross-origin'
  });
  if (ext === '.html') head['Content-Security-Policy'] = pageCspFor(file);
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
  head['Content-Length'] = st.size;
  res.writeHead(200, head);
  if (req.method === 'HEAD') return res.end();
  pipeFile(file, res);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const band = createBand({ send, err, limited, originOk, clientIp, readBody, securityHeaders });
const duo = createDuo({ send, err, limited, originOk, clientIp, readBody, securityHeaders });
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  let m;
  if (p === '/healthz') return send(res, 200, { ok: true, usedMB: +(usedBytes / 1048576).toFixed(1), freeMB: Math.round((await freeBytes()) / 1048576) });
  if ((m = /^\/t\/([A-Za-z0-9_-]+)$/.exec(p)) && req.method === 'GET') return landing(req, res, m[1]);
  if ((m = /^\/c\/([a-z0-9-]+)\/?$/.exec(p)) && req.method === 'GET') {
    const file = Object.prototype.hasOwnProperty.call(CARDS, m[1]) ? CARDS[m[1]] : 'index.html';
    const k = url.searchParams.get('k');
    if (k && keys.normalizeCode(k)) return cardPage(req, res, file, keys.normalizeCode(k));
    res.writeHead(302, Object.assign({ Location: '/' + file + (/_synth\.html$/.test(file) ? '?from=card' : ''), 'Cache-Control': 'public, max-age=3600' }, securityHeaders(req))); return res.end();
  }
  if ((m = /^\/p\/([A-Za-z0-9_-]{16})$/.exec(p)) && req.method === 'GET') { res.writeHead(302, Object.assign({ Location: '/pass_the_loop_synth.html?loop=' + m[1], 'Cache-Control': 'no-store' }, securityHeaders(req))); return res.end(); }
  if (p === '/api/chains') return chainsApi(req, res, null, false);
  if ((m = /^\/api\/chains\/([A-Za-z0-9_-]{16})(\/bars)?$/.exec(p))) return chainsApi(req, res, m[1], !!m[2]);
  if (p === '/api/tapes') {
    if (req.method === 'POST') return createTape(req, res);
    return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
  }
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)$/.exec(p))) {
    if (req.method === 'GET') return getManifest(req, res, m[1]);
    if (req.method === 'DELETE') return deleteTape(req, res, m[1]);
    return err(res, 405, 'method', 'Use GET or DELETE.', { Allow: 'GET, DELETE' });
  }
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)\/report$/.exec(p)) && req.method === 'POST') return reportTape(req, res, m[1]);
  if ((m = /^\/api\/clips\/([A-Za-z0-9_-]{22})$/.exec(p))) return clipApi(req, res, m[1]);
  if (p === '/api/redeem' && req.method === 'POST') return redeem(req, res);
  if (p === '/api/scores' || p === '/api/scores/rename') return scoresApi(req, res, p);
  if (p === '/api/fixes') return fixesApi(req, res);
  if ((m = /^\/api\/shelf(?:\/(move|join))?$/.exec(p))) return shelfApi(req, res, m[1] || 'sync');
  if ((m = /^\/api\/band(?:\/code\/([A-Za-z]{5})|\/([A-Za-z0-9_-]{16})(\/live)?)?$/.exec(p))) return band(req, res, { code: m[1], id: m[2], live: !!m[3], url });
  if ((m = /^\/api\/duo(?:\/([A-Za-z0-9_-]{16})(\/live)?)?$/.exec(p))) return duo(req, res, m[1], !!m[2], url);
  if (p === '/api/events') return eventsApi(req, res);
  if (p === '/api/notes') return notesApi(req, res, url);
  if (p === '/api/today') return todayApi(req, res);
  if (p === '/liner-notes.js' && (req.method === 'GET' || req.method === 'HEAD')) return linerFile(req, res);
  if (p === '/api/pass' && req.method === 'POST') return openPass(req, res);
  if (p === '/api/me' && req.method === 'GET') return me(req, res);
  if (p.startsWith('/api/admin/')) return admin(req, res, p);
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)\/travels$/.exec(p)) && req.method === 'GET') return travels(req, res, m[1]);
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)\/layers\/(\d{1,2})(?:\.\w+)?$/.exec(p)) && req.method === 'GET') return getLayer(req, res, m[1], +m[2]);
  if (p.startsWith('/api/')) return err(res, 404, 'not_found', 'Not found.');
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, p);
  return err(res, 405, 'method', 'Method not allowed.');
}

// ---------------------------------------------------------------------------
// Expiry sweep + disk accounting
// ---------------------------------------------------------------------------
// Free bytes on the data volume (fs.statfs); tests replace it.
let freeBytes = async () => { try { const st = await fsp.statfs(DATA_DIR); return st.bavail * st.bsize; } catch (e) { return Infinity; } };
const overCap = () => MAX_TOTAL_BYTES > 0 && usedBytes > MAX_TOTAL_BYTES;
let making = null;
async function roomFor(bytes) {
  if ((await freeBytes()) - bytes >= MIN_FREE_BYTES && !overCap()) return true;
  making = making || sweep().finally(() => { making = null; });   // one sweep at a time
  await making;
  return (await freeBytes()) - bytes >= MIN_FREE_BYTES && !overCap();
}

async function sweep() {
  if (chains) await chains.sweep();
  if (shelves) await shelves.sweep().catch(e => console.error('shelves', e.message));
  let total = 0, removed = 0, evicted = 0;
  const live = [];
  let shards = [];
  try { shards = await fsp.readdir(TAPES_DIR); } catch (e) { return; }
  for (const s of shards) {
    let ids = [];
    try { ids = await fsp.readdir(path.join(TAPES_DIR, s)); } catch (e) { continue; }
    for (const id of ids) {
      const meta = await readMeta(id);
      if (!meta) {   // a half-written tape (crash mid-upload): remove if older than an hour
        const st = await fsp.stat(path.join(TAPES_DIR, s, id)).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 3600e3) { await fsp.rm(path.join(TAPES_DIR, s, id), { recursive: true, force: true }); removed++; }
        continue;
      }
      if (expired(meta)) { await removeTape(id, meta.clips ? { clips: meta.clips } : null); removed++; } else { total += meta.bytes || 0; live.push({ id, at: meta.lastOpened, bytes: meta.bytes || 0, clips: meta.clips }); }
    }
  }
  usedBytes = total;
  if (clips) await clips.sweep(live.map(t => [t.id, t.clips]));
  // Low on disk (or over the cap): remove the least recently opened tapes until there is
  // twice the minimum free (and 10% under the cap), so uploads never stay blocked.
  let free = await freeBytes();
  const target = () => free >= 2 * MIN_FREE_BYTES && (!MAX_TOTAL_BYTES || usedBytes <= MAX_TOTAL_BYTES * 0.9);
  if (!target()) {
    live.sort((a, b) => a.at - b.at);
    for (const t of live) {
      if (target()) break;
      await removeTape(t.id, { bytes: t.bytes, clips: t.clips });
      evicted++;
      free = await freeBytes();
    }
  }
  if (removed || evicted) console.log(`[sweep] removed ${removed} expired and ${evicted} least-recently-opened tapes; ${(usedBytes / 1048576).toFixed(1)} MB in use, ${(free / 1048576).toFixed(0)} MB free`);
}

// In the container we start as root (the Fly volume mounts root-owned), give the data
// folder to RUN_AS (the image's "node" user), then drop root before taking any requests.
function dropPrivileges() {
  if (!ENV.RUN_AS || typeof process.getuid !== 'function' || process.getuid() !== 0) return;
  const { execFileSync } = require('child_process');
  const uid = +execFileSync('id', ['-u', ENV.RUN_AS]).toString().trim();
  if (fs.statSync(DATA_DIR).uid !== uid) execFileSync('chown', ['-R', ENV.RUN_AS + ':' + ENV.RUN_AS, DATA_DIR]);
  process.setgid(ENV.RUN_AS); process.setuid(ENV.RUN_AS);
  console.log('Running as ' + ENV.RUN_AS);
}

function start() {
  fs.mkdirSync(TAPES_DIR, { recursive: true });
  dropPrivileges();
  scanPages();
  keys = createKeys({ dataDir: DATA_DIR, pepper: ENV.CODE_PEPPER, maxDevices: +(ENV.MAX_DEVICES_PER_CARD || 3), evictIdleDays: +(ENV.EVICT_IDLE_DAYS || 14), openPasses: !REQUIRE_CARD });
  register = createRegister({ dataDir: DATA_DIR, writeJsonAtomic });
  traffic = createTraffic({ dataDir: DATA_DIR, writeJsonAtomic, register });
  morning = createMorning({ dataDir: DATA_DIR, writeJsonAtomic, register, synths: synthList, news: whatsNew, board: () => pointsBoard(null).slice(0, 5).map(x => ({ rank: x.rank, name: x.name, points: x.points })) });
  chains = createChains({ dataDir: DATA_DIR, ttlMs: TTL_MS, writeJsonAtomic, okName: (n) => typeof n === 'string' && isInitials(n) && !RUDE.has(n) });
  clips = createClips({ dataDir: DATA_DIR, roomFor, maxBytes: +(ENV.MAX_CLIPS_MB || 1000) * 1048576, readTape: async (id) => { const m = await readMeta(id); return m && !m.hidden && !expired(m); } });
  shelves = createShelves({ dataDir: DATA_DIR, keepDays: +(ENV.SHELF_DAYS || 372), writeJsonAtomic, badTape, tapeName, roomFor });
  if (!ADMIN_TOKEN) console.log('ADMIN_TOKEN is not set (or shorter than 24 characters): the admin API is off.');
  if (!REQUIRE_CARD) console.log('REQUIRE_CARD=0: anyone can upload.');
  const server = http.createServer((req, res) => {
    traffic.count(req, res);
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) err(res, 500, 'server', 'Something went wrong.'); else res.destroy(); });
  });
  server.requestTimeout = 60e3;
  server.headersTimeout = 20e3;
  sweep().then(() => setInterval(sweep, SWEEP_MS).unref());
  server.listen(PORT, () => console.log(`Sonic Suite on :${PORT} serving ${PUBLIC_DIR}, tapes in ${TAPES_DIR}`));
  const shutdown = () => {
    keys.flush(); const counted = traffic.save();
    server.close(() => counted.then(() => process.exit(0)));
    server.closeIdleConnections();
    setTimeout(() => { server.closeAllConnections(); process.exit(0); }, 5000).unref();
  };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
  return server;
}

if (require.main === module) start();
module.exports = { start, sweep, parseMultipart, keys: () => keys, _setFreeBytes: (fn) => { freeBytes = fn; } };

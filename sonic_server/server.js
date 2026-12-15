'use strict';
/* Sonic Suite server: static hosting for the suite + tape storage.
   Zero dependencies (Node 20+). One process, one disk (a Fly volume at /data).

   Routes
     GET    /healthz
     GET    /t/<id>                         landing page for a shared tape (opens the right synth)
     POST   /api/tapes                      store a tape (JSON, or multipart: manifest + layer files)
     GET    /api/tapes/<id>                 the tape's manifest (JSON)
     GET    /api/tapes/<id>/layers/<n>      one layer's audio, as uploaded
     DELETE /api/tapes/<id>                 needs "Authorization: Bearer <deleteToken>"
     GET    /*                              the suite's static files

   Rules (from the architecture review)
     - uploads over MAX_UPLOAD_BYTES (3 MB) are refused; uploads are rate-limited per device (IP)
     - ids are 128-bit random, base64url; there is no list or search
     - POST / DELETE only from ALLOWED_ORIGINS (the suite's own address by default)
     - tapes expire TTL_DAYS (30) after they were last opened
*/
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const ENV = process.env;
const PORT = +(ENV.PORT || 8080);
const PUBLIC_DIR = path.resolve(ENV.PUBLIC_DIR || path.join(__dirname, '..', 'sonic_suite'));
const DATA_DIR = path.resolve(ENV.DATA_DIR || path.join(__dirname, 'data'));
const TAPES_DIR = path.join(DATA_DIR, 'tapes');
const MAX_UPLOAD_BYTES = +(ENV.MAX_UPLOAD_BYTES || 3 * 1024 * 1024);
const MAX_LAYERS = 16;
const TTL_MS = +(ENV.TTL_DAYS || 30) * 86400e3;
const MAX_TOTAL_BYTES = +(ENV.MAX_TOTAL_MB || 2500) * 1024 * 1024;   // leave room on a 3 GB volume
// Comma-separated list. Empty = same host as the request (works on *.fly.dev and later on your domain).
const ALLOWED_ORIGINS = (ENV.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
// Fly's proxy sets Fly-Client-IP; trust it only on Fly (FLY_APP_NAME is set there), where clients can't forge it.
const TRUST_FLY_IP = ENV.TRUST_FLY_IP ? ENV.TRUST_FLY_IP !== '0' : !!ENV.FLY_APP_NAME;
const SWEEP_MS = +(ENV.SWEEP_MINUTES || 60) * 60e3;
const LIMITS = {   // [max requests, per window ms]
  upload: [[10, 10 * 60e3], [60, 86400e3]],
  del: [[30, 10 * 60e3]],
  read: [[300, 10 * 60e3]]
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

function send(res, status, body, headers) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf ? body : typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({
    'Content-Type': isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  }, securityHeaders(), headers || {}));
  res.end(data);
}
const err = (res, status, code, message, headers) => send(res, status, { error: code, message }, headers);

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
    // camera, mic and motion are used by the synths on this origin only
    'Permissions-Policy': 'camera=(self), microphone=(self), accelerometer=(self), gyroscope=(self), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin'
  };
}

function clientIp(req) {
  if (TRUST_FLY_IP && req.headers['fly-client-ip']) return String(req.headers['fly-client-ip']);
  return req.socket.remoteAddress || 'unknown';
}

// Sliding-window rate limiter kept in memory (one machine, so that is enough).
const hits = new Map();   // key -> array of timestamps
function limited(kind, ip) {
  const now = Date.now(), key = kind + '|' + ip, rules = LIMITS[kind];
  const longest = Math.max(...rules.map(r => r[1]));
  const arr = (hits.get(key) || []).filter(t => now - t < longest);
  for (const [max, win] of rules) {
    const inWin = arr.filter(t => now - t < win);
    if (inWin.length >= max) { hits.set(key, arr); return Math.ceil((win - (now - inWin[0])) / 1000); }
  }
  arr.push(now); hits.set(key, arr);
  return 0;
}
setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 86400e3) hits.delete(k); }, 10 * 60e3).unref();

function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return false;   // browsers always send Origin on POST/DELETE fetches
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  try { return new URL(origin).host === host; } catch (e) { return false; }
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
async function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(obj));
  await fsp.rename(tmp, file);
}
function expired(meta) { return Date.now() - meta.lastOpened > TTL_MS; }

function validateManifest(man) {
  if (!man || typeof man !== 'object' || Array.isArray(man)) return 'The tape must be a JSON object.';
  if (man.synth != null && !(typeof man.synth === 'string' && SYNTH_RE.test(man.synth) && fs.existsSync(path.join(PUBLIC_DIR, man.synth)))) return 'Unknown synth.';
  if (man.kind === 'link') {
    if (!man.synth) return 'A link tape needs its synth.';
    if (typeof man.hash !== 'string' || !man.hash.length || man.hash.length > 64 * 1024 || !/^v=\d/.test(man.hash)) return 'A link tape needs the loop hash.';
  }
  return null;
}

async function createTape(req, res) {
  const ip = clientIp(req);
  if (!originOk(req)) return err(res, 403, 'origin', 'Uploads are only accepted from the suite itself.');
  const wait = limited('upload', ip);
  if (wait) return err(res, 429, 'rate_limited', 'Too many tapes from this device. Try again later.', { 'Retry-After': String(wait) });
  if (usedBytes > MAX_TOTAL_BYTES) return err(res, 507, 'full', 'Tape storage is full right now.');

  let body;
  try { body = await readBody(req, MAX_UPLOAD_BYTES); }
  catch (e) { return err(res, e.status || 400, e.status === 413 ? 'too_big' : 'bad_body', e.status === 413 ? 'Tapes can be at most 3 MB.' : 'Could not read the upload.'); }

  const ct = String(req.headers['content-type'] || '').toLowerCase();
  let manifest, layers = [];
  try {
    if (ct.startsWith('application/json')) {
      manifest = JSON.parse(body.toString('utf8'));
    } else if (ct.startsWith('multipart/form-data')) {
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
  const meta = { v: 1, created: now, lastOpened: now, deleteHash: sha256(deleteToken), bytes, layers: layerMeta, kind: manifest.kind || 'tape', synth: manifest.synth || null };
  await writeJsonAtomic(path.join(dir, 'meta.json'), meta);
  usedBytes += bytes;

  const base = publicBase(req);
  send(res, 201, { id, url: base + '/t/' + id, deleteToken, expiresAt: new Date(now + TTL_MS).toISOString(), layers: layerMeta.length });
}

function publicBase(req) {
  if (ENV.PUBLIC_URL) return ENV.PUBLIC_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  return proto + '://' + host;
}

async function openTape(id) {   // -> meta, and refresh "last opened" (at most once an hour)
  if (!ID_RE.test(id)) return null;
  const meta = await readMeta(id);
  if (!meta) return null;
  if (expired(meta)) { await removeTape(id, meta); return null; }
  if (Date.now() - meta.lastOpened > 3600e3) { meta.lastOpened = Date.now(); await writeJsonAtomic(path.join(tapeDir(id), 'meta.json'), meta).catch(() => {}); }
  return meta;
}
async function removeTape(id, meta) {
  await fsp.rm(tapeDir(id), { recursive: true, force: true });
  if (meta && meta.bytes) usedBytes = Math.max(0, usedBytes - meta.bytes);
}

async function getManifest(req, res, id) {
  const wait = limited('read', clientIp(req));
  if (wait) return err(res, 429, 'rate_limited', 'Slow down.', { 'Retry-After': String(wait) });
  const meta = await openTape(id);
  if (!meta) return err(res, 404, 'not_found', 'This tape does not exist or has expired.');
  const man = await fsp.readFile(path.join(tapeDir(id), 'manifest.json'));
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': man.length, 'Cache-Control': 'private, max-age=60', 'X-Tape-Expires': new Date(meta.lastOpened + TTL_MS).toISOString(), 'X-Tape-Layers': String(meta.layers.length) }, securityHeaders()));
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
  const head = Object.assign({ 'Content-Type': L.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' }, securityHeaders());
  if (range) {   // Safari's audio element asks for byte ranges
    let start = range[1] === '' ? Math.max(0, size - +range[2]) : +range[1];
    let end = range[1] !== '' && range[2] !== '' ? Math.min(+range[2], size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, Object.assign({ 'Content-Range': 'bytes */' + size }, head)); return res.end(); }
    res.writeHead(206, Object.assign({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 }, head));
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, Object.assign({ 'Content-Length': size }, head));
  fs.createReadStream(file).pipe(res);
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
  res.writeHead(204, securityHeaders()); res.end();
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
    return send(res, 404, `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tape not found</title><body style="font-family:system-ui;background:#0b0b10;color:#eee;padding:40px;text-align:center"><h1>This tape has expired</h1><p>Tapes last 30 days after they were last opened.</p><p><a style="color:#a78bfa" href="/">Open Sonic Suite</a></p>`, { 'Content-Type': 'text/html; charset=utf-8' });
  }
  let target = '/' + (meta.synth || 'index.html');
  if (meta.kind === 'link') {
    const man = JSON.parse(await fsp.readFile(path.join(tapeDir(id), 'manifest.json'), 'utf8'));
    target += '#' + man.hash;
  } else {
    target += '?tape=' + id;
  }
  const title = synthTitle(meta.synth);
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>A loop from ${esc(title)} · Sonic Suite</title>
<meta property="og:title" content="A loop from ${esc(title)}">
<meta property="og:description" content="Tap to play it and add your own layer.">
<meta property="og:site_name" content="Sonic Suite">
<meta name="robots" content="noindex">
</head><body style="font-family:system-ui;background:#0b0b10;color:#eee;padding:40px;text-align:center">
<p>Opening ${esc(title)}…</p><p><a id="go" style="color:#a78bfa" href="${esc(target)}">Tap here if nothing happens</a></p>
<script>location.replace(document.getElementById('go').getAttribute('href'));</script>
</body></html>`;
  send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webp': 'image/webp', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const HIDDEN = /(^|\/)(\.|synth_collab_relay\.py$)/;   // dotfiles and the old relay script stay private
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
  const head = Object.assign({}, securityHeaders(), {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'ETag': etag,
    'Cross-Origin-Resource-Policy': 'cross-origin'
  });
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
  head['Content-Length'] = st.size;
  res.writeHead(200, head);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  let m;
  if (p === '/healthz') return send(res, 200, { ok: true, usedMB: +(usedBytes / 1048576).toFixed(1) });
  if ((m = /^\/t\/([A-Za-z0-9_-]+)$/.exec(p)) && req.method === 'GET') return landing(req, res, m[1]);
  if ((m = /^\/c\/([a-z0-9-]+)\/?$/.exec(p)) && req.method === 'GET') {
    const file = Object.prototype.hasOwnProperty.call(CARDS, m[1]) ? CARDS[m[1]] : 'index.html';
    res.writeHead(302, Object.assign({ Location: '/' + file, 'Cache-Control': 'public, max-age=3600' }, securityHeaders())); return res.end();
  }
  if (p === '/api/tapes') {
    if (req.method === 'POST') return createTape(req, res);
    return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
  }
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)$/.exec(p))) {
    if (req.method === 'GET') return getManifest(req, res, m[1]);
    if (req.method === 'DELETE') return deleteTape(req, res, m[1]);
    return err(res, 405, 'method', 'Use GET or DELETE.', { Allow: 'GET, DELETE' });
  }
  if ((m = /^\/api\/tapes\/([A-Za-z0-9_-]+)\/layers\/(\d{1,2})(?:\.\w+)?$/.exec(p)) && req.method === 'GET') return getLayer(req, res, m[1], +m[2]);
  if (p.startsWith('/api/')) return err(res, 404, 'not_found', 'Not found.');
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, p);
  return err(res, 405, 'method', 'Method not allowed.');
}

// ---------------------------------------------------------------------------
// Expiry sweep + disk accounting
// ---------------------------------------------------------------------------
async function sweep() {
  let total = 0, removed = 0;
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
      if (expired(meta)) { await removeTape(id, null); removed++; } else total += meta.bytes || 0;
    }
  }
  usedBytes = total;
  if (removed) console.log(`[sweep] removed ${removed} expired tapes, ${(total / 1048576).toFixed(1)} MB in use`);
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
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) err(res, 500, 'server', 'Something went wrong.'); else res.destroy(); });
  });
  server.requestTimeout = 60e3;
  server.headersTimeout = 20e3;
  sweep().then(() => setInterval(sweep, SWEEP_MS).unref());
  server.listen(PORT, () => console.log(`Sonic Suite on :${PORT} serving ${PUBLIC_DIR}, tapes in ${TAPES_DIR}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
  return server;
}

if (require.main === module) start();
module.exports = { start, sweep, parseMultipart };

'use strict';
/* Band Room: up to four phones in one room. Kept in memory only. A room is gone an hour after its last message, or on a restart, and then the phones open it again under the same id.
     POST /api/band { id?, code? }        -> { id, code }   a new room, or the same one again after a restart
     GET  /api/band/code/<CODE>           -> { id }         the five letters somebody reads out
     GET  /api/band/<id>/live?me=<key>&n=<initials>&s=<the seat it had>         an open line (Server-Sent Events). First { seat, code, set, last: [each seat's part of the music] }, and { here: [[seat, initials, 1 if connected]] } to everybody whenever it changes
     POST /api/band/<id> { me, ... }      -> { t } the server's clock in ms. With nothing else it only asks the time
          m: anything       passed to the others as { m, seat }
          last: anything    the same as { last, seat }, and kept for whoever comes in later
          set: anything     speed, key and so on. Only from the leader, who is the lowest seat connected
          out: seat         the leader takes somebody out. After that nobody new can come in
          bye: true         leaving
          talk: anything    a few seconds of somebody's voice, sent as ?talk, passed straight on as { talk, seat } and kept nowhere. Twelve a minute at most
   A phone picks its own key and gets its seat back when the line drops and returns. The server never looks inside m, last or set, so the phones check what they get. */
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const KEY = /^[A-Za-z0-9_-]{16,32}$/, ID = /^[A-Za-z0-9_-]{16}$/, CODE = /^[A-HJ-NP-Z]{5}$/, LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ', SEATS = 4, MAX_ROOMS = 100, IDLE = 3600e3, AWAY = 90e3, PER_MIN = 400, BODY = 40000, TALK = 170000, TALKS = 12;

function createBand({ send, err, limited, originOk, clientIp, readBody, securityHeaders }) {
  const rooms = new Map(), codes = new Map(), now = () => performance.timeOrigin + performance.now();
  const say = (s, x) => { if (s && s.res) s.res.write('data: ' + (typeof x === 'string' ? x : JSON.stringify(x)) + '\n\n'); };
  const all = (R, x, but) => { const j = JSON.stringify(x); R.seats.forEach((s, i) => { if (i !== but) say(s, j); }); };
  const here = (R) => all(R, { here: R.seats.map((s, i) => s && [i, s.name, s.res ? 1 : 0]).filter(Boolean) });
  const leader = (R) => R.seats.findIndex(s => s && s.res);
  const close = (id, R) => { R.seats.forEach(s => s && s.res && s.res.end()); rooms.delete(id); codes.delete(R.code); };
  function drop(R, n) { const s = R.seats[n]; R.seats[n] = null; if (s && s.res) { const r = s.res; s.res = null; r.end(); } all(R, { gone: n }); here(R); }
  setInterval(() => { for (const [id, R] of rooms) if (Date.now() - R.at > IDLE) close(id, R); else R.seats.forEach(s => { if (s && s.res) s.res.write(':\n\n'); }); }, 15e3).unref();
  async function body(req, most) { try { const b = JSON.parse((await readBody(req, most || BODY)).toString('utf8')); return b && typeof b === 'object' ? b : null; } catch (e) { return null; } }

  return async function band(req, res, { id, live, code, url }) {
    if (code !== undefined) {
      if (req.method !== 'GET') return err(res, 405, 'method', 'Use GET.', { Allow: 'GET' });
      const w = limited('bandcode', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Too many tries. Wait a few minutes.', { 'Retry-After': String(w) });
      const k = codes.get(code.toUpperCase()); return k ? send(res, 200, { id: k }) : err(res, 404, 'not_found', 'No room has that code. Check the letters.');
    }
    if (!id) {
      if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
      if (!originOk(req)) return err(res, 403, 'origin', 'Rooms can only be opened from the suite itself.');
      const b = await body(req) || {}, again = ID.test(b.id) ? b.id : ''; if (again && rooms.has(again)) return send(res, 200, { id: again, code: rooms.get(again).code });
      const w = limited('band', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Too many rooms. Try again in a few minutes.', { 'Retry-After': String(w) });
      if (rooms.size >= MAX_ROOMS) return err(res, 503, 'full', 'Too many rooms are open. Try again later.');
      const key = again || crypto.randomBytes(12).toString('base64url'); let c = again && CODE.test(b.code) && !codes.has(b.code) ? b.code : ''; while (!c || codes.has(c) && codes.get(c) !== key) c = Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
      rooms.set(key, { at: Date.now(), code: c, set: null, shut: false, out: new Set(), seats: new Array(SEATS).fill(null) }); codes.set(c, key); return send(res, 200, { id: key, code: c });
    }
    const R = rooms.get(id); if (!R) return err(res, 404, 'not_found', 'That room has closed.');
    if (live) {
      if (req.method !== 'GET') return err(res, 405, 'method', 'Use GET.', { Allow: 'GET' });
      const me = url.searchParams.get('me') || '', name = (url.searchParams.get('n') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); if (!KEY.test(me)) return err(res, 400, 'bad_key', 'Send a key.');
      if (R.out.has(me)) return err(res, 403, 'out', 'You were taken out of this room.');
      let n = R.seats.findIndex(s => s && s.me === me); if (n < 0) {
        if (R.shut) return err(res, 403, 'shut', 'Nobody new can come into this room.'); n = +url.searchParams.get('s') || 0; if (!(n in R.seats) || R.seats[n]) n = R.seats.indexOf(null);
        if (n < 0) { n = R.seats.findIndex(s => !s.res && Date.now() - s.left > AWAY); if (n < 0) return err(res, 409, 'full', 'There are four phones in this room already.'); drop(R, n); }
      }
      const old = R.seats[n], seat = R.seats[n] = { me, name, res, left: 0, from: Date.now(), count: old ? old.count : 0, talks: old ? old.talks : [], last: old ? old.last : undefined }; if (old && old.res) { const r = old.res; old.res = null; r.end(); } R.at = Date.now();
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }, securityHeaders(req))); res.socket.setNoDelay(true);
      say(seat, { seat: n, code: R.code, set: R.set, last: R.seats.map(s => s && s.last !== undefined ? s.last : null) }); here(R);
      res.on('close', () => { if (seat.res !== res) return; seat.res = null; seat.left = Date.now(); if (R.seats[n] === seat) here(R); });
      return;
    }
    if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
    if (!originOk(req)) return err(res, 403, 'origin', 'Messages can only be sent from the suite itself.');
    const t = now(), b = await body(req, url.searchParams.has('talk') ? TALK : BODY), n = b ? R.seats.findIndex(s => s && s.me === b.me) : -1; if (n < 0) return b && R.out.has(b.me) ? err(res, 403, 'out', 'You were taken out of this room.') : err(res, 403, 'not_here', 'You are not in this room.');
    const s = R.seats[n]; if (Date.now() - s.from > 60e3) { s.from = Date.now(); s.count = 0; } if (++s.count > PER_MIN) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': '30' });
    R.at = Date.now();
    if (b.bye) { drop(R, n); if (!R.seats.some(Boolean)) close(id, R); return send(res, 200, { t }); }
    if (b.set !== undefined || b.out !== undefined) {
      if (n !== leader(R)) return err(res, 403, 'not_leader', 'Only the person leading can do that.');
      if (b.set !== undefined) { R.set = b.set; all(R, { set: b.set, seat: n }, n); }
      const o = b.out; if (Number.isInteger(o) && o !== n && R.seats[o]) { R.out.add(R.seats[o].me); R.shut = true; say(R.seats[o], { out: 1 }); drop(R, o); }
    }
    if (b.talk !== undefined) {
      s.talks = (s.talks || []).filter(x => Date.now() - x < 60e3); if (s.talks.length >= TALKS) return err(res, 429, 'rate_limited', 'Let somebody else have a turn.', { 'Retry-After': '20' }); s.talks.push(Date.now());
      const j = JSON.stringify({ talk: b.talk, seat: n }); R.seats.forEach((x, i) => { if (i !== n && x && x.res && x.res.writableLength < 1e6) say(x, j); });
    }
    if (b.last !== undefined) { s.last = b.last; all(R, { last: b.last, seat: n }, n); }
    if (b.m !== undefined) all(R, { m: b.m, seat: n }, n);
    return send(res, 200, { t });
  };
}
module.exports = { createBand };

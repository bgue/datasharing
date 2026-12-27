'use strict';
/* Two phones in one room. Kept in memory only: nothing is stored, and a room is gone an hour after its last message or on a restart.
     POST /api/duo                      -> { id }          a new room
     GET  /api/duo/<id>/live?me=<key>   an open line (Server-Sent Events). First { seat: 0 or 1, here }, then { here } and { m, seat }
     POST /api/duo/<id>  { me, m }      passes m (up to 2 KB) to the other phone -> { t } the server's clock in ms. Leave m out to only ask the time.
   Two phones to a room. A phone picks its own key and keeps its seat when the line drops and comes back. */
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const KEY = /^[A-Za-z0-9_-]{16,32}$/, MAX_ROOMS = 200, IDLE = 3600e3, PER_MIN = 900;

function createDuo({ send, err, limited, originOk, clientIp, readBody, securityHeaders }) {
  const rooms = new Map(), now = () => performance.timeOrigin + performance.now();
  const say = (seat, x) => { if (seat && seat.res) seat.res.write('data: ' + JSON.stringify(x) + '\n\n'); };
  const here = (R) => R.seats.filter(s => s && s.res).length;
  setInterval(() => { for (const [id, R] of rooms) if (Date.now() - R.at > IDLE) { R.seats.forEach(s => s && s.res && s.res.end()); rooms.delete(id); } else R.seats.forEach(s => { if (s && s.res) s.res.write(':\n\n'); }); }, 15e3).unref();

  return async function duo(req, res, id, live, url) {
    if (!id) {
      if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
      if (!originOk(req)) return err(res, 403, 'origin', 'Rooms can only be opened from the suite itself.');
      const w = limited('duo', clientIp(req)); if (w) return err(res, 429, 'rate_limited', 'Too many rooms. Try again in a few minutes.', { 'Retry-After': String(w) });
      if (rooms.size >= MAX_ROOMS) return err(res, 503, 'full', 'Too many rooms are open. Try again later.');
      const key = crypto.randomBytes(12).toString('base64url'); rooms.set(key, { at: Date.now(), seats: [null, null] }); return send(res, 200, { id: key });
    }
    const R = rooms.get(id); if (!R) return err(res, 404, 'not_found', 'That room has closed. Start again on the first phone.');
    if (live) {
      if (req.method !== 'GET') return err(res, 405, 'method', 'Use GET.', { Allow: 'GET' });
      const me = url.searchParams.get('me') || ''; if (!KEY.test(me)) return err(res, 400, 'bad_key', 'Send a key.');
      let n = R.seats.findIndex(s => s && s.me === me); if (n < 0) n = R.seats.findIndex(s => !s || (!s.res && Date.now() - s.left > 20e3)); if (n < 0) return err(res, 409, 'full', 'There are two phones in this room already.');
      const old = R.seats[n], seat = R.seats[n] = { me, res, left: 0, from: Date.now(), count: old && old.me === me ? old.count : 0 }; if (old && old.res) old.res.end(); R.at = Date.now();
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }, securityHeaders(req))); res.socket.setNoDelay(true);
      say(seat, { seat: n, here: here(R) }); say(R.seats[1 - n], { here: here(R) });
      res.on('close', () => { if (seat.res !== res) return; seat.res = null; seat.left = Date.now(); if (R.seats[n] === seat) say(R.seats[1 - n], { here: here(R) }); });
      return;
    }
    if (req.method !== 'POST') return err(res, 405, 'method', 'Use POST.', { Allow: 'POST' });
    if (!originOk(req)) return err(res, 403, 'origin', 'Messages can only be sent from the suite itself.');
    const t = now(); let b = null; try { b = JSON.parse((await readBody(req, 2048)).toString('utf8')); } catch (e) {}
    const n = b && typeof b === 'object' ? R.seats.findIndex(s => s && s.me === b.me) : -1; if (n < 0) return err(res, 403, 'not_here', 'You are not in this room.');
    const s = R.seats[n]; if (Date.now() - s.from > 60e3) { s.from = Date.now(); s.count = 0; } if (++s.count > PER_MIN) return err(res, 429, 'rate_limited', 'Slow down a little.', { 'Retry-After': '30' });
    R.at = Date.now(); if (b.m !== undefined) say(R.seats[1 - n], { m: b.m, seat: n });
    return send(res, 200, { t });
  };
}
module.exports = { createDuo };

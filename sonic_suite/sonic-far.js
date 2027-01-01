/* ============================================================
   Sonic Suite: the line between phones in Band Room (sonic-far.js). Used by sonic-playroom.js, with sonic_server/band.js on the other end.
   Notes, sounds and settings go across, and every phone makes all the music itself. The only audio sent is what somebody says while they hold the talk button (sonic-talk.js).
     SonicFar.open({ id, code, name, on: { seat, here, m, last, set, gone, up, end } }) -> Promise of a line. With no id it opens a new room
     line.post({ m, last, set, out })   -> Promise of true if it got there
     line.talk(x)                       a few seconds of talking, heard by the others as on.talk(seat, x)
     line.now()                         the server's clock in ms, from the quickest of the recent answers
     line.when(ctx, ms)                 that moment on this phone's audio clock
     line.close()
     SonicFar.pack(job, part) / unpack(x)   a part of the music as something short to send. unpack checks everything, since anybody with the link can send anything
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicFar) return;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
  const int = (x, a, b) => Number.isInteger(x) && x >= a && x <= b, store = (k, v) => { try { if (v) sessionStorage.setItem(k, v); return v || sessionStorage.getItem(k) || ''; } catch (e) { return v || ''; } };
  const ask = (path, b) => fetch('/api/band' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const WHY = { full: 'There are four phones in that room already.', shut: 'Nobody new can come into that room.', out: 'You were taken out of the room.', not_found: 'That room has closed.' };

  async function open(o) {
    const on = o.on; let id = o.id || '', code = '', seat = 0, es = null, shut = false, up = false, been = false, pings = [], sync = [], tries = 0, busy = false, mending = null;
    if (!id) {
      const r = await (o.code ? fetch('/api/band/code/' + o.code) : ask('', {})).catch(() => null), j = r && await r.json().catch(() => null); if (!j || !j.id) throw new Error(j && j.message || 'No connection. Try again.');
      id = j.id;
    }
    const me = store('sonic-band:' + id) || store('sonic-band:' + id, rnd());
    async function post(b, keep, talk) {
      if (shut && !keep) return false; const t0 = performance.now(), ctl = window.AbortController ? new AbortController() : null, tm = setTimeout(() => ctl && ctl.abort(), talk ? 25000 : 8000);
      try {
        const r = await fetch('/api/band/' + id + (talk ? '?talk' : ''), { method: 'POST', keepalive: !!keep, signal: keep || !ctl ? undefined : ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ me }, b)) }), t1 = performance.now(); if (!r.ok) return false; const t = (await r.json()).t; if (talk) return true;
        pings.push({ rtt: t1 - t0, off: t - (t0 + t1) / 2, at: t1 }); pings = pings.filter((p) => t1 - p.at < 60000).slice(-40); return true;
      } catch (e) { return false; } finally { clearTimeout(tm); }
    }
    const now = () => performance.now() + (pings.length ? pings.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off : 0);
    function when(ctx, ms) { const p = performance.now(); if (ctx.state === 'running') sync.push({ p, d: ctx.currentTime - p / 1000 }); while (sync.length > 1 && sync[0].p < p - 4000) sync.shift(); return sync.length ? (p + ms - now()) / 1000 + sync.reduce((m, s) => Math.max(m, s.d), -1e9) : ctx.currentTime + (ms - now()) / 1000; }   // currentTime only ever reads late, so the largest difference is the right one
    function end(why) { if (shut) return; shut = true; clearInterval(beat); if (es) es.close(); on.end(why); }
    function got(e) {
      let x; try { x = JSON.parse(e.data); } catch (q) { return; } if (!x || typeof x !== 'object') return;
      if (x.out) return end(WHY.out);
      if (x.here) return on.here(x.here); if ('gone' in x) return on.gone(x.gone);
      if ('code' in x) { code = x.code; seat = x.seat; been = up = true; tries = 0; on.seat(x); on.up(true); return; }
      if ('last' in x) on.last(x.seat, x.last); if ('set' in x) on.set(x.set); if ('m' in x) on.m(x.seat, x.m); if ('talk' in x && on.talk) on.talk(x.seat, x.talk);
    }
    const live = () => '/api/band/' + id + '/live?me=' + me + '&n=' + encodeURIComponent(o.name) + '&s=' + seat;
    function dial() { if (shut) return; if (es) es.close(); es = new EventSource(live()); es.onmessage = got; es.onerror = () => { if (shut) return; if (up) { up = false; on.up(false); } if (es.readyState === 2) mend(); }; }
    function mend() { if (!mending) mending = fix().then(() => { mending = null; }); return mending; }
    async function fix() {   // the line closed for good: find out why, and open the room again if it was the website that restarted
      await wait(Math.min(15000, 600 * Math.pow(1.7, tries++))); if (shut) return;
      const ctl = new AbortController(); let r = null, why = ''; try { r = await fetch(live(), { signal: ctl.signal }); if (!r.ok) why = (await r.json()).error; } catch (e) {} if (r && r.ok) ctl.abort();
      if (why === 'not_found' && been) { await ask('', { id, code }).catch(() => null); return dial(); }
      if (WHY[why] && !(why === 'not_found' && tries < 4)) return end(WHY[why]); dial();
    }
    const beat = setInterval(() => { if (up && !document.hidden) post({}); }, 5000), back = () => { if (!document.hidden && !shut) { sync = []; if (!up && es && es.readyState === 2) mend(); else if (up) post({}).then((ok) => { if (!ok && up) { up = false; on.up(false); dial(); } }); } };
    document.addEventListener('visibilitychange', back); window.addEventListener('online', back); dial();
    return { id, post, talk: (x) => post({ talk: x }, false, true), now, when, get code() { return code; }, get up() { return up; }, tune: async () => { for (let i = 0; i < 6; i++) { await post({}); await wait(40); } }, close: () => { if (shut) return; shut = true; clearInterval(beat); if (es) es.close(); document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); post({ bye: true }, true); } };
  }

  // ---------- a part of the music, short enough to send ----------
  // { j: job, b: the round it was played in, k: 1 if it's kept, t: [the sounds used], h: 'five characters for each hit' }: which sound, when (2), how long, loud or not
  const c36 = (n) => n.toString(36);
  function pack(j, hits, b, k) {
    const t = [], keys = {}; let h = '';
    hits.forEach((x) => {
      const p = j === 'beat' ? x.p || pads[x.i] : null; if (p && p.k !== 'd' && p.k !== 'n') return;   // recordings stay on the phone they were made on
      const e = p ? (p.k === 'd' ? ['d', p.n, p.v] : ['n', p.n, p.v, p.s, p.r, p.key == null ? -1 : p.key]) : [x.i, x.s, x.o || 0, x.c || 0], q = JSON.stringify(e); if (!(q in keys)) { if (t.length > 35) return; keys[q] = t.length; t.push(e); }
      h += c36(keys[q]) + ('0' + c36(x.at)).slice(-2) + c36(x.len) + (x.loud ? 1 : 0);
    });
    return { j, b, k: k ? 1 : 0, t, h };
  }
  function unpack(x) {   // -> { job, b, k, hits } or null
    if (!x || typeof x !== 'object' || ['beat', 'chords', 'bass', 'tune'].indexOf(x.j) < 0 || !int(x.b, -1, 1e6) || !Array.isArray(x.t) || x.t.length > 36 || typeof x.h !== 'string' || x.h.length > 5200 || !/^(?:[0-9a-z][01][0-9a-z][1-9a-g][01])*$/.test(x.h)) return null;
    const snd = (s) => typeof s === 'string' && s.length < 900 && okSound(s);
    const t = x.t.map((e) => {
      if (!Array.isArray(e)) return null;
      if (x.j === 'beat') return e[0] === 'd' && int(e[1], 35, 59) && int(e[2], 0, 9) ? { i: 0, p: { k: 'd', n: e[1], v: e[2] } } : e[0] === 'n' && Array.isArray(e[1]) && e[1].length && e[1].length <= 6 && e[1].every((n) => int(n, 12, 119)) && int(e[2], 0, 9) && snd(e[3]) && int(e[4], 1, 32) && int(e[5], -1, 11) ? { i: 0, p: Object.assign({ k: 'n', n: e[1].slice(), v: e[2], s: e[3], r: e[4] }, e[5] < 0 ? {} : { key: e[5] }) } : null;
      return int(e[0], 0, x.j === 'tune' ? 11 : 7) && snd(e[1]) && int(e[2], -1, 1) && int(e[3], 0, 4) ? { i: e[0], s: e[1], o: e[2], c: e[3] } : null;
    });
    const hits = (x.h.match(/.{5}/g) || []).map((q) => { const e = t[parseInt(q[0], 36)], at = parseInt(q.slice(1, 3), 36); return e && at < 64 ? Object.assign({ at, len: parseInt(q[3], 36), loud: q[4] === '1', off: 0 }, e) : null; }).filter(Boolean);
    return { job: x.j, b: x.b, k: !!x.k, hits };
  }
  window.SonicFar = { open, pack, unpack };
})();

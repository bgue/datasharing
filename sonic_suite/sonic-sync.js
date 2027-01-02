/* ============================================================
   Sonic Suite: a copy of My tapes on the website (sonic-sync.js)
   sonic-shelf.js loads this. It sends what changed to /api/shelf and brings back what this phone is missing, a moment after
   each change and when a page opens. The website knows the phone by a cookie, which Safari keeps longer than the tapes.
     sonic-tape-sync   { seen: { id: the rev both sides have }, tried: { id: [revs sent with no answer yet] }, no: { id: a rev that wasn't taken }, ok, phones, lost }
   A tape in seen or tried that is no longer on the phone was deleted here.
   SonicSync.now() -> true if both sides match, move() -> { code, minutes }, join(code), state(). It fires 'sonic-shelf' on window when tapes arrive or go.
   ============================================================ */
(function () {
  'use strict';
  var Shelf = window.SonicShelf; if (window.SonicSync || !Shelf || !window.fetch || !/^https?:$/.test(location.protocol)) return;
  var KEY = 'sonic-tape-sync', PRE = 'sonic-tape:', BATCH = 400000, timer = 0, busy = null, last = 0;
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function read() { var s = null; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {} s = s || {}; ['seen', 'tried', 'no'].forEach(function (k) { s[k] = s[k] || {}; }); return s; }
  function write(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; } }
  function here(id) { try { return localStorage.getItem(PRE + id) !== null; } catch (e) { return true; } }
  function bases(s, id) { return (s.tried[id] || []).concat(s.seen[id] || []); }
  function post(path, body) { return fetch('/api/shelf' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', keepalive: body.length < 50000, body: body }); }

  function round() {   // -> 'again', 'done' or 'off'
    var s = read(), b = { have: {}, put: [], gone: {} }, sent = {}, size = 0, left = false;
    Shelf.list().forEach(function (r) {
      if (s.seen[r.id] === r.rev) { b.have[r.id] = r.rev; return; }
      b.have[r.id] = null; if (s.no[r.id] === r.rev) return;
      var n = JSON.stringify(r).length; if (b.put.length && size + n > BATCH) { left = true; return; }
      size += n; b.put.push({ base: bases(s, r.id), r: r }); sent[r.id] = r.rev;
    });
    Object.keys(Object.assign({}, s.seen, s.tried)).forEach(function (id) { if (!here(id)) b.gone[id] = bases(s, id); });
    Object.keys(sent).forEach(function (id) { s.tried[id] = (s.tried[id] || []).filter(function (x) { return x !== sent[id]; }).concat(sent[id]).slice(-6); });
    if (s.lost > 3 && Date.now() - s.lostAt < 864e5) return Promise.resolve('off');   // this browser won't keep the cookie, so every visit looks new. Try again tomorrow.
    if (!write(s)) return Promise.resolve('off');   // a phone that keeps nothing has nothing to match up
    return post('', JSON.stringify(b)).then(function (q) { if (!q.ok) throw q; return q.json(); }).then(function (j) {
      var s = read(), news = false, bad = false;
      if (j.none) { if (!Object.keys(s.seen).length) return 'done'; s.seen = {}; s.tried = {}; delete s.ok; return write(s) ? 'again' : 'off'; }   // the cookie is gone, so start a new list with what's here
      if (j.fresh) { s.lost = (s.lost || 0) + 1; s.lostAt = Date.now(); } else s.lost = 0;
      function forget(id) { delete s.seen[id]; delete s.tried[id]; delete s.no[id]; }
      function both(id, rev) { s.seen[id] = rev; delete s.tried[id]; delete s.no[id]; }
      j.saved.forEach(function (id) { both(id, sent[id]); }); j.removed.forEach(function (id) { if (!here(id)) forget(id); }); j.want.forEach(function (id) { delete s.seen[id]; });
      j.no.forEach(function (id) { s.no[id] = sent[id]; delete s.tried[id]; });
      j.tapes.forEach(function (r) {
        var x = Shelf.get(r.id), had = own(b.have, r.id); if (x ? !had || x.rev !== b.have[r.id] : had || here(r.id)) return;   // it changed here while we were asking
        if (Shelf.put(r)) { both(r.id, r.rev); news = true; } else bad = true;
      });
      j.clash.forEach(function (r) {   // changed here and on another phone: keep both
        var x = Shelf.get(r.id); if (!x || x.rev !== sent[r.id]) return;
        if (JSON.stringify(x.tape) !== JSON.stringify(r.tape)) { var was = Shelf.open() === r.id, c = Shelf.fork(x); if (!c) { bad = true; return; } if (was) Shelf.open(c.id); }
        if (Shelf.put(r)) { both(r.id, r.rev); news = true; } else bad = true;
      });
      j.gone.forEach(function (id) { var x = Shelf.get(id); if (!x || x.rev !== b.have[id]) return; Shelf.drop(id); forget(id); news = true; });
      var match = !j.full && !left && !j.more && !j.want.length && !j.clash.length; if (match) s.ok = Date.now(); s.phones = j.phones; if (!write(s)) bad = true;
      if (news) window.dispatchEvent(new CustomEvent('sonic-shelf'));
      return bad || j.full ? 'off' : match ? 'done' : 'again';
    });
  }
  function now() {
    if (busy) { busy.again = true; return busy.p; } clearTimeout(timer); timer = 0; last = Date.now();
    var me = busy = { again: false }, n = 0;
    me.p = (function go() { me.again = false; return round().then(function (r) { return (r === 'again' || (me.again && r !== 'off')) && ++n < 40 ? go() : r === 'done'; }); })().catch(function () { return false; }).then(function (ok) { busy = null; return ok; });
    return me.p;
  }
  function soon() { clearTimeout(timer); timer = setTimeout(now, 1500); }
  function waiting() { var s = read(), w = Shelf.list().some(function (r) { return s.seen[r.id] !== r.rev && s.no[r.id] !== r.rev; }); return w || s.lost > 1 || Object.keys(s.seen).some(function (id) { return !here(id); }); }
  document.addEventListener('visibilitychange', function () { if (document.hidden ? timer && waiting() : Date.now() - last > 30000) now(); });
  window.addEventListener('online', function () { now(); });
  window.SonicSync = {
    now: now, soon: soon, waiting: waiting, state: read,
    move: function () { return now().then(function () { return post('/move', '{}'); }).then(function (q) { if (!q.ok) throw q; return q.json(); }); },
    join: function (code) {   // first our own list catches up, then every tape here goes onto the new one
      return now().then(function () { return post('/join', JSON.stringify({ code: code })); }).then(function (q) { if (!q.ok) throw q; write({}); return now(); });
    }
  };
  if (Shelf.count() || location.pathname.indexOf('my_tapes') > 0) now(); else setTimeout(now, 1200);
})();

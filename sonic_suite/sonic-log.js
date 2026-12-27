/* sonic-log.js: counts what this phone has done, tells the server's register, and hands out prizes.
   sonic-family.js loads it on every page.

   SonicLog.note(what, name)   record, play, setup, sound, midi or game (register.js has the list)
   SonicLog.saved(id, name)    a new tape went into My tapes
   SonicLog.sent(key)          something went out to somebody. The same key twice counts once. -> true if it was new
   SonicLog.count()            how many things this phone has sent. NEED of them open the bird game.
   SonicLog.won({ points, got })   says so on screen
   Kept on the phone: sonic-mine = { opened: { page: 1 }, sent, keys: [the last few], asked } */
(function () {
  'use strict';
  if (window.SonicLog) return;
  var KEY = 'sonic-mine', NEED = 3, TEN = 10, page = location.pathname.split('/').pop() || 'index.html', web = !!window.fetch && /^https?:$/.test(location.protocol);
  function read(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } }
  function keep(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function mine() { var m = read(KEY, {}); m.opened = m.opened || {}; m.keys = m.keys || []; if (m.sent == null) m.sent = Math.min(NEED, read('sonic-my-tapes', []).length); return m; }   // links from before this was counted
  function who() { var n = read('sonic-initials', '') || read('sonic-ear-gym', {}).name; return /^[A-Z]{1,3}$/.test(n) ? n : ''; }
  function script(src, ok) { return ok() ? Promise.resolve() : new Promise(function (r) { var s = document.createElement('script'); s.src = src; s.onload = s.onerror = function () { r(); }; document.head.appendChild(s); }); }

  // Points belong to a phone, so it needs its pass first. While card codes are switched on, only a phone with a card has one.
  function auth(need) {
    var c = read('sonic-card', null); if (c && c.token) return Promise.resolve({ Authorization: 'Bearer ' + c.token });
    if (!need) return Promise.resolve({});
    return fetch('/api/pass', { method: 'POST' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.token) return {}; keep('sonic-card', { token: j.token, card: j.card, serial: j.serial, at: Date.now() }); return { Authorization: 'Bearer ' + j.token };
    }).catch(function () { return {}; });
  }
  function note(what, name, key) {
    if (!web) return Promise.resolve();
    var m = mine(), w = who(), ids = Object.keys(m.opened), due = w && (m.sent || ids.length >= TEN || what === 'save');
    return auth(due).then(function (h) {
      h['Content-Type'] = 'application/json';
      return fetch('/api/events', { method: 'POST', headers: h, keepalive: true, body: JSON.stringify({ what: what, synth: page, who: w, name: name || undefined, key: key, sent: m.sent, opened: ids.length >= TEN ? ids : undefined }) });
    }).then(function (r) { return r.ok ? r.json() : null; }).then(won).catch(function () {});
  }

  // ---------- on screen ----------
  function toast(words, label, go) {
    if (!document.getElementById('sl-css')) {
      var st = document.createElement('style'); st.id = 'sl-css';
      st.textContent = '.slg{position:fixed;left:12px;right:12px;top:calc(12px + env(safe-area-inset-top));z-index:97;margin:0 auto;max-width:420px;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#fbbf24;color:#1c1402;font:700 15px/1.35 system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)}.slg span{flex:1}' +
        '.slg button{all:unset;box-sizing:border-box;cursor:pointer;min-height:40px;padding:0 14px;display:flex;align-items:center;border-radius:11px;background:#1c1402;color:#fde68a;font-weight:800;white-space:nowrap}.slg button.x{background:none;color:#1c1402;padding:0 8px}.slg button:focus-visible{outline:3px solid #fff}@media print{.slg{display:none}}';
      document.head.appendChild(st);
    }
    var old = document.querySelector('.slg'); if (old) { setTimeout(function () { toast(words, label, go); }, 4500); return; }   // one at a time
    var d = document.createElement('div'), t = document.createElement('span'), x = document.createElement('button'); d.className = 'slg'; d.setAttribute('role', 'status'); t.textContent = words; d.appendChild(t);
    if (label) { var b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = function () { d.remove(); go(); }; d.appendChild(b); }
    x.type = 'button'; x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Close'); x.onclick = function () { d.remove(); }; d.appendChild(x);
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, label ? 12000 : 6000);
  }
  function won(j) {
    if (j && j.got) j.got.forEach(function (g) { toast('+' + g.points + ' points! ' + g.words + '. ' + who() + ' has ' + j.points + '.'); });
  }

  function sent(key) {
    var m = mine(), before = m.sent; key = String(key).slice(-60); if (m.keys.indexOf(key) >= 0) return false;
    m.keys = m.keys.concat(key).slice(-30); m.sent = before + 1; keep(KEY, m); if (window.SonicShelf) window.SonicShelf.gain([page]);
    if (before < NEED && m.sent >= NEED && page !== 'bird_game.html') toast('You’ve sent ' + NEED + ' things, so the bird game is open.', 'Play', function () { location.href = 'bird_game.html'; });
    return true;
  }
  // A new tape in My tapes is worth 10 points, five times a day (the server counts)
  function saved(id, name) {
    var m = mine(); if (who()) return note('save', name, id); if (!web || m.askedSave) return; m.askedSave = 1; keep(KEY, m);
    askWho('Tape saved. Put your initials in and get 10 points.', function () { note('save', name, id); });
  }
  function askWho(words, then) {
    toast(words, 'Put them in', function () { script('sonic-export.js', function () { return window.SonicExport; }).then(function () { if (window.SonicExport) window.SonicExport.name(function () { if (then) then(); else note('open'); }); }); });
  }
  function opened() {
    var m = mine(), n; if (/_synth\.html$/.test(page)) m.opened[page] = 1; n = Object.keys(m.opened).length;
    var ask = web && !who() && n >= TEN && !m.asked; if (ask) m.asked = 1; keep(KEY, m);
    // coming back to a page within ten minutes isn't news
    var k = 'sonic-seen-' + page, was = 0; try { was = +sessionStorage.getItem(k); sessionStorage.setItem(k, String(Date.now())); } catch (e) {}
    if (Date.now() - was > 600e3) note('open');
    if (ask) askWho('That’s ' + n + ' synths. Put your initials in and get 100 points.');
  }
  window.SonicLog = { note: note, saved: saved, sent: sent, won: won, count: function () { return mine().sent; }, NEED: NEED };
  if (document.readyState === 'complete') opened(); else window.addEventListener('load', opened);
})();

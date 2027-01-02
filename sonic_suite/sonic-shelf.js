/* ============================================================
   Sonic Suite: My tapes (sonic-shelf.js)
   Every tape made on this phone, one localStorage item each, so a damaged one can't take the rest with it.
     sonic-tape:<id>    { id, rev, made, at, from, by, sent, chg, links, tape }
                        from: the id of the tape it was built on, by: whose that was.
                        sent, links: the last time it went out, and its link ids. chg: changed since then.
     sonic-tape-open    the id of the tape in the deck, 'visit', or nothing
     sonic-tape-visit   { from, by, tape }: a tape somebody sent, in the deck but not kept. It becomes one of ours once it gets a new
                        layer or is sent on (sonic-tape.js decides), and the next visitor replaces it.
     sonic-past:<id>    { t, s, v, k }: how that tape was before its last changes, newest first. Only on this phone. See "earlier versions".
     sonic-got          [{ id, name, by }]: links to the last tapes people sent, for Wave Bench's pads
     sonic-have         { synth: 1 }: the synths this phone may add to a tape. You get one by sending something from it, or by being
                        sent it: a tape it's on, a set-up link, or its card. Any synth can still be opened and played.
   Loaded after sonic-tape-synths.js on every synth, on the main page and on my_tapes.html.
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicShelf || window.__sonicGuest) return;
  var PRE = 'sonic-tape:', OPEN = 'sonic-tape-open', VISIT = 'sonic-tape-visit', OLD = 'sonic-tape-now', MAX = 50;
  function synth(y) { return (window.SonicTapeSynths || {})[y] || { label: 'A synth', color: '#94a3b8' }; }

  // ---------- keeping ----------
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function write(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function newId() { var a = new Uint8Array(9), s = ''; crypto.getRandomValues(a); a.forEach(function (x) { s += (x % 36).toString(36); }); return s + Date.now().toString(36); }
  // Saving a tape matters more than its old versions, so they make room for it
  function store(k, v) { while (!write(k, v)) if (!shed()) return false; return true; }
  function good(r) { return r && r.id && r.tape && Array.isArray(r.tape.layers) && r.tape.layers.length ? r : null; }
  function get(id) { return id ? good(read(PRE + id)) : null; }
  function list() {   // the last one changed comes first
    var a = [], i, k; try { for (i = 0; i < localStorage.length; i++) { k = localStorage.key(i); if (k.indexOf(PRE) === 0) a.push(good(read(k))); } } catch (e) {}
    return a.filter(Boolean).sort(function (x, y) { return y.at - x.at; });
  }
  function count() { return list().length; }
  function day(t) { return new Date(t).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }).replace('.', ''); }
  function label(r) { return r.tape.name || synth(r.tape.layers[0].y).label + ', ' + day(r.made); }
  function spare(n) { var b = n.replace(/ \d+$/, '').slice(0, 26).trim(), k = 2, all = list().map(label); while (all.indexOf(b + ' ' + k) >= 0) k++; return b + ' ' + k; }
  // ---------- earlier versions ----------
  // Every save puts what was there before on this list. Layers are kept once, however many versions they are in.
  //   k: { key: '[e,n]' } the takes.  v: [{ at, w, t }] t is the tape with each layer's e and n swapped for k: its key.  t, s: when it was last added to, and if that was a small change
  var PAST = 'sonic-past:', KEEP = 10, ROOM = 900000, AWHILE = 300000;
  function pasts() { var a = [], i, k; try { for (i = 0; i < localStorage.length; i++) { k = localStorage.key(i); if (k.indexOf(PAST) === 0) a.push(k.slice(PAST.length)); } } catch (e) {} return a; }
  function book(id) { var b = read(PAST + id); return b && Array.isArray(b.v) && b.v.length && b.k ? b : null; }
  function shelve(id, b) { if (b) { var used = {}; b.v.forEach(function (x) { x.t.layers.forEach(function (L) { used[L.k] = 1; }); }); Object.keys(b.k).forEach(function (k) { if (!used[k]) delete b.k[k]; }); } return write(PAST + id, b && b.v.length ? b : null); }
  function shed() {   // the oldest version of all goes. -> false when there are none left
    var id = '', at = Infinity, all = pasts(); all.forEach(function (x) { var b = book(x), t = b ? b.v[b.v.length - 1].at : 0; if (t < at) { at = t; id = x; } });
    if (!id) return false; var b = book(id); if (b) b.v.pop(); if (!shelve(id, b)) write(PAST + id, null); return true;
  }
  function weigh() { return pasts().reduce(function (n, id) { try { return n + (localStorage.getItem(PAST + id) || '').length; } catch (e) { return n; } }, 0); }
  function take(L) { return JSON.stringify([L.e, L.n]); }
  function flat(o) { return o && typeof o === 'object' ? Array.isArray(o) ? o.map(flat) : Object.keys(o).sort().reduce(function (q, k) { if (o[k] !== undefined) q[k] = flat(o[k]); return q; }, {}) : o; }
  function face(t) { return JSON.stringify(flat([t.bpm, t.len || 0, t.mix || 0, t.layers])); }   // the same for two tapes that sound the same, whatever they're called
  function less(a, b) { b = b.slice(); return a.filter(function (x) { var i = b.indexOf(x); if (i >= 0) b.splice(i, 1); return i < 0; }); }   // what's in a and not in b
  function change(a, b) {   // -> [words, was it only a small one]
    var of = function (L) { return L.y + take(L); }, y = function (x) { return x.slice(0, x.indexOf('[')); }, out = less(a.layers.map(of), b.layers.map(of)).map(y), into = less(b.layers.map(of), a.layers.map(of)).map(y);
    var over = out.filter(function (x) { return into.indexOf(x) >= 0; }), add = less(into, out), gone = less(out, into);
    if (over.length) return ['Before you recorded over ' + kinds(over)]; if (add.length) return ['Before you added ' + kinds(add)]; if (gone.length) return ['Before you removed ' + kinds(gone)];
    var spot = function (t) { return JSON.stringify([t.len || 0, t.layers.map(function (L) { return [L.y, L.p, L.b]; })]); };
    return [a.bpm !== b.bpm ? 'Before you changed the speed to ' + b.bpm + ' bpm' : spot(a) !== spot(b) ? 'Before you moved the layers around' : 'Before you changed the mix', true];
  }
  function note(id, at, a, b, why) {   // a tape changed from a to b
    if (face(a) === face(b)) return; var w = change(a, b), small = w[1] && !why, had = book(id) || { v: [], k: {} }, now = Date.now(), run = small && had.s && now - had.t < AWHILE, n = 0;
    had.t = now; had.s = small ? 1 : 0;
    if (!run) {   // one version for a whole run of slider moves
      var t = Object.assign({}, a, { layers: a.layers.map(function (L) { var x = take(L), k = Object.keys(had.k).filter(function (q) { return had.k[q] === x; })[0]; if (!k) { while (had.k['t' + n]) n++; k = 't' + n; had.k[k] = x; } var o = Object.assign({}, L, { k: k }); delete o.e; delete o.n; return o; }) });
      var fa = face(a); had.v = [{ at: at, w: why || w[0], t: t }].concat(had.v.filter(function (x) { return face(whole(had, x)) !== fa; }));
    }
    var fb = face(b); had.v = had.v.filter(function (x) { return face(whole(had, x)) !== fb; }).slice(0, KEEP);
    while (!shelve(id, had) && shed()) if (had.v.length > 1) had.v.pop();
    while (weigh() > ROOM && shed());
  }
  function whole(b, x) { return Object.assign({}, x.t, { layers: x.t.layers.map(function (L) { var o = Object.assign({}, L), q = JSON.parse(b.k[L.k]); delete o.k; o.e = q[0]; o.n = q[1]; return o; }) }); }
  function past(id) { var b = book(id); try { return b ? b.v.map(function (x) { return { at: x.at, words: x.w, tape: whole(b, x) }; }) : []; } catch (e) { return []; } }
  // A tape that's deleted leaves its versions until the next page, in case of Undo
  pasts().forEach(function (id) { if (!get(id)) write(PAST + id, null); });

  // -> 'ok', 'full', 'no' (this browser won't keep it) or 'split' (it was changed somewhere else too, so this one is now a second tape)
  function save(r, why) {   // why: words for the version this replaces, when it isn't something you did to a layer
    var was = get(r.id), split = was && was.rev !== r.rev, id = r.id, name = r.tape.name, made = r.made, rev = r.rev;
    if ((!was || split) && count() >= MAX) return 'full';
    if (split) { r.tape.name = spare(label(was)); r.id = newId(); r.made = Date.now(); }
    r.rev = newId(); r.at = Date.now();
    if (!store(PRE + r.id, r)) { r.id = id; r.made = made; r.rev = rev; if (split) { if (name) r.tape.name = name; else delete r.tape.name; } return 'no'; }
    if (was && !split) note(r.id, was.at, was.tape, r.tape, why);
    poke();
    return split ? 'split' : 'ok';
  }
  function put(r) { var was = get(r.id), ok = store(PRE + r.id, r); if (ok && was) note(r.id, was.at, was.tape, r.tape, 'Before it changed on another phone or tablet'); poke(); return ok; }   // back exactly as it was
  function drop(id) { write(PRE + id, null); if (open() === id) open(''); }
  function del(id) { drop(id); poke(); }
  function fork(r) { var c = Object.assign({}, r, { id: newId(), rev: newId(), made: Date.now(), tape: Object.assign({}, r.tape, { name: spare(label(r)) }) }); return store(PRE + c.id, c) ? c : null; }   // two phones changed it: ours goes on as a second tape
  function poke() { if (window.SonicSync) window.SonicSync.soon(); }   // the website's copy, see sonic-sync.js
  function open(id) { if (id === undefined) { try { return localStorage.getItem(OPEN) || ''; } catch (e) { return ''; } } try { localStorage.setItem(OPEN, id); } catch (e) {} return id; }
  // The last few tapes people sent: just the link, the name and whose it is. The tapes themselves stay on the server.
  function got(x) { var a = read('sonic-got'); a = Array.isArray(a) ? a.filter(function (y) { return y && /^[\w-]{10,40}$/.test(y.id); }) : []; if (x) { a = [x].concat(a.filter(function (y) { return y.id !== x.id; })).slice(0, 12); write('sonic-got', a); } return a; }
  function visit(v) { if (v === undefined) return read(VISIT); return store(VISIT, v); }
  function copy(id) {
    var r = get(id); if (!r) return null; if (count() >= MAX) return 'full';
    r.tape.name = spare(label(r)); r.id = newId(); r.made = Date.now(); r.rev = ''; delete r.sent; delete r.chg; delete r.links;
    return save(r) === 'ok' ? r : null;
  }
  function rename(id, n) { var r = get(id); if (!r) return; if (n) r.tape.name = n; else delete r.tape.name; if (r.sent) r.chg = 1; save(r); }
  // ---------- which synths you can add ----------
  var HAVE = 'sonic-have';
  function gain(ys) { var h = read(HAVE) || {}, n = 0; ys.forEach(function (y) { y = String(y).replace(/\.html$/, ''); if (Object.prototype.hasOwnProperty.call(window.SonicTapeSynths || {}, y) && !h[y]) { h[y] = 1; n++; } }); if (n) write(HAVE, h); }
  function on(t) { return t && Array.isArray(t.layers) ? t.layers.map(function (L) { return L.y; }) : []; }
  function have() {   // what was sent before this was written down counts too
    var mine = read('sonic-my-tapes'), v = visit(), ys = on(v && v.tape); if (Array.isArray(mine)) mine.forEach(function (x) { if (x && x.synth) ys.push(x.synth); });
    list().forEach(function (r) { if (r.by || r.from || (r.links || []).length) ys = ys.concat(on(r.tape)); }); gain(ys); return read(HAVE) || {};
  }
  function can(y, t) { return on(t).indexOf(y) >= 0 || !!have()[y]; }
  // Here from a card, or from somebody's link
  (function () {
    var page = location.pathname.split('/').pop() || '', q = new URLSearchParams(location.search), gift = ''; try { gift = sessionStorage.getItem('sonic-gift') || ''; if (gift) sessionStorage.removeItem('sonic-gift'); } catch (e) {}
    if (gift === page || q.get('from') === 'card') gain([page]);
    if (q.get('from') === 'card') { q.delete('from'); try { history.replaceState(null, '', location.pathname + (String(q) ? '?' + q : '') + location.hash); } catch (e) {} }
  })();

  // Before there was a list, a phone kept one tape
  (function () { var j = read(OLD); if (!j) return; var r = { id: newId(), rev: '', made: Date.now(), from: j.from || '', by: '', tape: j }; delete j.from; if (!good(r) || (save(r) === 'ok' && (open() || open(r.id)))) write(OLD, null); })();

  // ---------- on screen ----------
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; }
  function plural(n) { return n + (n === 1 ? ' layer' : ' layers'); }
  function when(t) { var d = new Date(t), n = new Date(); d.setHours(0, 0, 0, 0); n.setHours(0, 0, 0, 0); var x = Math.round((n - d) / 864e5); return x < 1 ? 'today' : x === 1 ? 'yesterday' : x < 7 ? new Date(t).toLocaleDateString('en-CA', { weekday: 'long' }) : day(t); }
  function style() {
    if (document.getElementById('sf-css')) return; var s = el('style'); s.id = 'sf-css';
    s.textContent = '.sf-list{font:14px/1.4 system-ui,sans-serif;color:#f1f5f9}.sf-list button,.sf-top button{font:700 14px system-ui,sans-serif;min-height:44px;padding:8px 13px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer}' +
      '.sf-top{display:flex;align-items:center;gap:8px;color:#f1f5f9;font:14px system-ui,sans-serif}.sf-top b{flex:1;font-size:18px;font-weight:800}.sf-row{display:flex;align-items:center;gap:7px;padding:10px 0;border-top:1px solid rgba(203,213,225,.16)}.sf-row>span{flex:1;min-width:0}.sf-row b{display:block;font-size:15px;overflow-wrap:anywhere}.sf-row small{font-size:13px;color:#b6c0d0}.sf-on b{color:#fde68a}.sf-list .sf-nm{flex:1;min-width:0;text-align:left;background:none;border:0;padding:4px 6px;font-weight:400}.sf-list .sf-pl{width:44px;padding:0;border-radius:50%;font-size:15px}' +
      '.sf-more{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:7px;padding-bottom:10px}.sf-say{margin:0;color:#cbd5e1;font:14px/1.4 system-ui,sans-serif;}.sf-say:empty{position:absolute}.sf-sheet{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:86;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}.sf-sheet>div{box-sizing:border-box;width:100%;max-width:440px;max-height:85vh;overflow:auto;background:#111827;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:14px;display:flex;flex-direction:column;gap:10px}.sf-sheet>div>*{flex-shrink:0}' +
      '.sf-pick{margin:0 0 14px;padding:12px 14px;border-radius:12px;background:#fde68a;color:#111827;font:16px/1.35 system-ui,sans-serif}.sf-pick b{display:block}.sf-pick small{display:block;margin-top:4px;font-size:14px}.sf-pick a{color:#1d4ed8;font-weight:700;display:inline-block;padding:6px 0}' +
      '.sf-home{margin-bottom:16px;padding:14px 16px 6px;border-radius:16px;background:#14101a;border:1px solid #2e2838}.sf-home .sf-list{margin-top:10px}.sf-link{display:flex;align-items:center;justify-content:center;min-height:44px;color:#93c5fd;font:600 14px system-ui,sans-serif}' +
      '.sf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:16px 12px}.sf-tile{position:relative;min-width:0;font:14px/1.35 system-ui,sans-serif;color:#f1f5f9}.sf-tile>button:first-child{all:unset;box-sizing:border-box;display:block;width:100%;cursor:pointer;border-radius:16px}.sf-tile canvas,.sf-plus{display:block;width:100%;aspect-ratio:1;border-radius:16px;background:#111623;border:1px solid #2a3347;box-sizing:border-box}.sf-on canvas{border:2px solid #fde68a}.sf-plus{display:flex;align-items:center;justify-content:center;font-size:52px;font-weight:300;border-style:dashed;border-color:#64748b}.sf-tile b{display:block;margin-top:8px;padding-right:40px;font-size:15px;overflow-wrap:anywhere}.sf-tile small{display:block;padding-right:40px;color:#b6c0d0;font-size:13px}.sf-tile .sf-dots{position:absolute;right:0;top:0;margin-top:calc(100% + 2px);width:44px;height:44px;border:0;background:none;color:#f1f5f9;font:800 20px system-ui;cursor:pointer}.sf-tile button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}' +
      '.sf-info{z-index:87}.sf-info canvas{width:100%;height:110px;border-radius:12px;background:#07090e}.sf-info h3{margin:6px 0 0;color:#f1f5f9;font:800 16px system-ui,sans-serif}.sf-facts{margin:0;color:#e2e8f0;font:15px/1.5 system-ui,sans-serif}.sf-trip{list-style:none;margin:0;padding:0;color:#f1f5f9;font:15px/1.4 system-ui,sans-serif}.sf-trip li{position:relative;padding:0 0 14px 24px;overflow-wrap:anywhere}.sf-trip li::before{content:"";position:absolute;left:4px;top:6px;width:10px;height:10px;border-radius:50%;background:#fbbf24}.sf-trip li.o::before{background:none;border:2px solid #94a3b8;box-sizing:border-box}.sf-trip li:not(:last-child)::after{content:"";position:absolute;left:8px;top:19px;bottom:-4px;width:2px;background:#475569}.sf-trip small{display:block;color:#b6c0d0;font-size:13px}' +
      '.sf-undo{position:fixed;left:12px;right:12px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:96;margin:0 auto;max-width:420px;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 16px;border-radius:16px;background:#fbbf24;color:#1c1402;font:700 15px/1.35 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.5)}.sf-undo span{flex:1;overflow-wrap:anywhere}.sf-undo button{font:800 15px system-ui,sans-serif;min-height:44px;padding:0 18px;border:0;border-radius:11px;background:#1c1402;color:#fde68a;cursor:pointer}' +
      '.sf-list button:focus-visible,.sf-top button:focus-visible,.sf-undo button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}';
    document.head.appendChild(s);
  }
  var bar = null, barTo = 0;
  function undo(words, fn) {   // ten seconds to change your mind. No arguments: the last one no longer applies.
    clearTimeout(barTo); if (bar) bar.remove(); bar = null; if (!words) return; style();
    bar = el('div', 'sf-undo'); bar.setAttribute('role', 'status'); bar.appendChild(el('span', '', words)); var b = el('button', '', 'Undo'); b.onclick = function () { undo(); fn(); }; bar.appendChild(b);
    document.body.appendChild(bar); barTo = setTimeout(function () { undo(); }, 10000);
  }
  function askName(id, then) {
    var r = get(id), go = function () { window.SonicExport.ask('What’s this tape called?', { value: r.tape.name || '', max: 30, hint: 'Rainy bus', go: 'Name it' }, function (n) { then(n.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim()); }); };
    if (!r) return; if (window.SonicExport) { go(); return; }
    var s = el('script'); s.src = 'sonic-export.js'; s.onload = go; document.head.appendChild(s);
  }
  // o: { most, open() and playing() -> ids, change(), and what the buttons do: go(id), play(id), send(id), renamed(id, name), copied(rec), gone(id), back(rec) }
  function rows(box, o) {
    style(); var more = '';
    function draw(focus) {
      var all = list(), now = o.open(), on = o.playing ? o.playing() : ''; box.innerHTML = ''; box.className = 'sf-list';
      if (!all.length) box.appendChild(el('p', 'sf-say', 'No tapes yet. Record something and it shows up here.'));
      all.slice(0, o.most || MAX).forEach(function (r) {
        var d = el('div', 'sf-row' + (r.id === now ? ' sf-on' : '')), n = label(r), t = o.home ? el('span') : el('button', 'sf-nm'); t.appendChild(el('b', '', n));
        t.appendChild(el('small', '', (r.by ? 'started by ' + r.by + ', ' : '') + plural(r.tape.layers.length) + ', ' + when(r.at) + (r.id === now ? ', open now' : '') + (r.chg ? ', changed since you sent it' : ''))); if (o.home) d.appendChild(t); else { t.dataset.k = 'o' + r.id; t.setAttribute('aria-label', (r.id === now ? 'Close the list. Already open: ' : 'Open ') + n); t.onclick = function () { if (r.id === now) o.done(); else o.go(r.id); }; }
        function b(to, text, words, key, fn) { var x = el('button', '', text); x.setAttribute('aria-label', words + ' ' + n); x.dataset.k = key + r.id; x.onclick = fn; to.appendChild(x); return x; }
        if (o.play) b(d, on === r.id ? '■' : '▶', on === r.id ? 'Stop' : 'Play', 'p', function () { o.play(r.id); }).className = 'sf-pl';
        if (!o.home) d.appendChild(t);
        if (o.home) b(d, 'Open', 'Open', 'o', function () { o.go(r.id); });
        b(d, '⋯', 'More for', 'm', function () { more = more === r.id ? '' : r.id; draw('m' + r.id); }).setAttribute('aria-expanded', String(more === r.id)); box.appendChild(d);
        if (more !== r.id) return;
        var m = el('div', 'sf-more'); box.appendChild(m);
        if (!o.home) b(m, 'Open', 'Open', 'O', function () { t.onclick(); });
        b(m, 'Info', 'Info', 'i', function () { info(r.id); });
        b(m, 'Rename', 'Rename', 'r', function () { askName(r.id, function (v) { if (o.renamed) o.renamed(r.id, v); else rename(r.id, v); draw('m' + r.id); }); });
        b(m, 'Copy', 'Copy', 'c', function () { var c = copy(r.id); if (!c || c === 'full') { o.say(c ? full() : NOROOM); return; } more = ''; if (o.copied) o.copied(c); o.say('Made “' + label(c) + '”.'); draw('m' + c.id); });
        b(m, 'Mixer', 'Open in the mixer', 'x', function () { open(r.id); location.href = 'mix_room.html'; });
        b(m, 'Send', 'Send', 's', function () { (o.send || function (id) { go(id, 'send'); })(r.id); });
        b(m, 'Delete', 'Delete', 'd', function () { var was = open() === r.id, rec = get(r.id); more = ''; if (o.gone) o.gone(r.id); del(r.id); draw(); undo('Deleted “' + n + '”', function () { put(rec); if (was && !open()) open(r.id); if (o.back) o.back(rec, was); draw('m' + r.id); }); if (o.change) o.change(); });
      });
      if (focus) { var f = box.querySelector('[data-k="' + focus + '"]'); if (f) f.focus(); }
    }
    draw(); return draw;
  }
  function sheet(o) {   // -> { draw, shut, say }
    style(); var from = document.activeElement, s = el('div', 'sf-sheet'), c = el('div'), top = el('div', 'sf-top'), box = el('div'), p = el('p', 'sf-say'); s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'My tapes'); p.setAttribute('role', 'status');
    top.appendChild(el('b', '', 'My tapes')); var n = el('button', '', '+ New tape'), x = el('button', '', 'Close'); n.onclick = function () { shut(); o.fresh(); }; x.onclick = function () { shut(); }; top.appendChild(n); top.appendChild(x);
    function key(e) { if (document.querySelector('.sx-menu,.sf-info')) return; e.stopPropagation(); if (e.key === 'Escape') shut(); }
    function shut() { if (!s.parentNode) return; s.remove(); document.removeEventListener('keydown', key, true); if (o.shut) o.shut(); if (from && from.focus) from.focus(); }
    o.say = function (m) { p.textContent = m; }; o.done = shut;
    s.onclick = function (e) { if (e.target === s) shut(); }; document.addEventListener('keydown', key, true);
    c.appendChild(top); c.appendChild(p); c.appendChild(box); if (count()) { var all = el('a', 'sf-link', 'See them all as pictures'); all.href = 'my_tapes.html'; c.appendChild(all); } s.appendChild(c); document.body.appendChild(s); var draw = rows(box, o); x.focus();
    return { draw: draw, shut: shut, say: o.say };
  }
  function clock(t) { return new Date(t).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }); }
  function versions(id, o) {   // o: { playing() -> its at or '', play(version), go(version), shut() } -> { draw, shut, say }
    style(); var from = document.activeElement, s = el('div', 'sf-sheet'), c = el('div'), top = el('div', 'sf-top'), box = el('div', 'sf-list'), p = el('p', 'sf-say'), x = el('button', '', 'Close');
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'Earlier versions'); p.setAttribute('role', 'status'); x.onclick = shut;
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }
    function shut() { if (!s.parentNode) return; s.remove(); document.removeEventListener('keydown', key, true); o.shut(); if (from && from.isConnected && from.focus) from.focus(); }
    function draw() {
      var on = o.playing(), f = document.activeElement, was = box.contains(f) ? f.dataset.k : ''; box.innerHTML = '';
      past(id).forEach(function (v) {
        var d = el('div', 'sf-row'), t = el('span'), b = el('button', 'sf-pl', on === v.at ? '■' : '▶'), g = el('button', '', 'Go back'), name = when(v.at) + ' at ' + clock(v.at);
        t.appendChild(el('b', '', v.words)); t.appendChild(el('small', '', name + ', ' + plural(v.tape.layers.length) + ': ' + kinds(v.tape.layers.map(function (L) { return L.y; }))));
        b.setAttribute('aria-label', (on === v.at ? 'Stop ' : 'Play ') + v.words + ', ' + name); g.setAttribute('aria-label', 'Go back to ' + v.words + ', ' + name); b.dataset.k = 'p' + v.at; g.dataset.k = 'g' + v.at;
        b.onclick = function () { o.play(v); }; g.onclick = function () { shut(); o.go(v); }; d.appendChild(b); d.appendChild(t); d.appendChild(g); box.appendChild(d);
      });
      if (was) { var q = box.querySelector('[data-k="' + was + '"]'); if (q) q.focus(); }
    }
    s.onclick = function (e) { if (e.target === s) shut(); }; document.addEventListener('keydown', key, true);
    top.appendChild(el('b', '', 'Earlier versions')); top.appendChild(x); c.appendChild(top); c.appendChild(el('p', 'sf-say', 'The last ' + KEEP + ' or so are kept on this phone. The tape as it is now stays on this list if you go back.')); c.appendChild(p); c.appendChild(box); s.appendChild(c); document.body.appendChild(s); draw(); x.focus();
    return { draw: draw, shut: shut, say: function (m) { p.textContent = m; } };
  }
  var NOROOM = 'This phone isn’t saving tapes. Send yourself the link to keep this one.';
  function full() { return 'You have ' + MAX + ' tapes. Delete one to make room.'; }

  // ---------- where its layers play ----------
  function bars(t) {   // from start to end
    if (t.len) return t.len; var n = 1, some = t.layers.some(function (L) { return !L.m; });
    t.layers.forEach(function (L) { if (some && L.m) return; n = Math.max(n, (L.b || 16) / 4 + (L.p && L.p.length ? Math.max.apply(null, L.p) : 0)); }); return Math.min(16, n);
  }
  function spots(L, all) {   // the bars a layer starts on, from 0. With no p it goes round and round.
    var b = (L.b || 16) / 4, o = [], k; if (Array.isArray(L.p)) return L.p.filter(function (x) { return x < all; }); for (k = 0; k < all; k += b) o.push(k); return o;
  }

  // ---------- its picture, and its travels ----------
  function art(cv, t) {   // a lane for each layer, in its synth's colour
    var w = cv.clientWidth, h = cv.clientHeight, r = Math.min(3, window.devicePixelRatio || 1), c = cv.getContext('2d'), n = t.layers.length, all = bars(t) * 4; if (!w) return;
    cv.width = Math.round(w * r); cv.height = Math.round(h * r); c.setTransform(r, 0, 0, r, 0, 0);
    var pad = Math.min(14, h * .1), lane = Math.min((h - 2 * pad) / n, 34), top = (h - lane * n) / 2, px = (w - 2 * pad) / all;
    t.layers.forEach(function (L, k) {
      var bms = 60000 / (L.r || t.bpm), y = top + k * lane, notes = Array.isArray(L.n) ? L.n : [], lo = 127, hi = 0, b = L.b || 16, bar = Math.max(3, Math.min(5, lane * .24)); notes.forEach(function (x) { lo = Math.min(lo, x[1]); hi = Math.max(hi, x[1]); }); c.fillStyle = synth(L.y).color;
      spots(L, all / 4).forEach(function (at, q, sp) {
        var off = at * 4, end = Math.min(off + b, q + 1 < sp.length ? sp[q + 1] * 4 : all);
        c.globalAlpha = L.m ? .06 : .16; c.fillRect(pad + off * px, y + 1, (end - off) * px - 1, lane - 3); c.globalAlpha = L.m ? .3 : 1;
        notes.forEach(function (x) { var a = off * px + x[0] / bms * px; if (a < end * px) c.fillRect(Math.min(pad + a, w - pad - 4), y + 3 + (hi > lo ? (hi - x[1]) / (hi - lo) : .5) * (lane - 7 - bar), Math.max(3, Math.min(x[3] / bms * px, end * px - a)), bar); });
      });
    });
  }
  function kinds(ys) { var a = []; ys.forEach(function (y) { var l = synth(y).label; if (a.indexOf(l) < 0) a.push(l); }); return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; }
  function stamp(t) { return new Date(t).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function info(id) {
    var r = get(id); if (!r) return; style(); var t = r.tape, from = document.activeElement, s = el('div', 'sf-sheet sf-info'), c = el('div'), top = el('div', 'sf-top'), x = el('button', '', 'Close'), cv = el('canvas'), ul = el('ul', 'sf-trip'), note = el('p', 'sf-say');
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'About ' + label(r)); cv.setAttribute('aria-hidden', 'true'); note.setAttribute('role', 'status');
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    x.onclick = shut; s.onclick = function (e) { if (e.target === s) shut(); }; document.addEventListener('keydown', key, true);
    top.appendChild(el('b', '', label(r))); top.appendChild(x); c.appendChild(top); c.appendChild(cv);
    var beats = bars(t);
    c.appendChild(el('p', 'sf-facts', plural(t.layers.length) + ' on ' + kinds(t.layers.map(function (L) { return L.y; })) + '. ' + beats + (beats === 1 ? ' bar' : ' bars') + ' at ' + t.bpm + ' BPM. On this phone since ' + day(r.made) + ', last changed ' + when(r.at) + '.'));
    c.appendChild(el('h3', '', 'Its travels')); c.appendChild(note); c.appendChild(ul); s.appendChild(c); document.body.appendChild(s); art(cv, t); x.focus();
    function yours() { var li = el('li', 'o', (r.links || []).length || r.from ? 'You changed it. You haven’t sent that yet.' : 'You made it. You haven’t sent it yet.'); li.appendChild(el('small', '', stamp(r.at))); ul.appendChild(li); }
    var ids = (r.links || []).concat(r.from ? [r.from] : []); if (!ids.length) { yours(); return; }
    note.textContent = 'Looking it up…';
    Promise.all(ids.map(function (k) { return fetch('/api/tapes/' + encodeURIComponent(k) + '/travels').then(function (q) { return q.ok ? q.json() : q.status === 404 ? null : Promise.reject(); }); })).then(function (all) {
      var seen = {}, ev = [], first = true, called = '';
      all.forEach(function (j) { if (!j) return; j.steps.forEach(function (q) { var k = q.at + q.by; if (!seen[k]) { seen[k] = 1; ev.push(q); } }); });
      ev.sort(function (a, b) { return a.at - b.at; }); note.textContent = ev.length ? '' : 'Its old links have run out, so there’s nothing to show.';
      ev.forEach(function (q) {
        var li = el('li'), w = q.by || 'Somebody', words;
        if (first) { words = w + ' made it' + (q.add.length ? ' on ' + kinds(q.add) : '') + ' and sent it'; first = false; }
        else words = w + (q.add.length ? ' added ' + kinds(q.add) + (q.mix ? ', mixed it' : '') + ' and sent it on' : q.mix ? ' mixed it and sent it on' : q.chg ? ' changed it and sent it on' : ' sent it on');
        li.appendChild(document.createTextNode(words + (q.name && q.name !== called ? ', called “' + q.name + '”' : ''))); if (q.name) called = q.name; li.appendChild(el('small', '', stamp(q.at))); ul.appendChild(li);
      });
      if (ev.length && (r.chg || !(r.links || []).length)) yours();
    }, function () { note.textContent = 'Can’t reach the website right now. Try again in a minute.'; });
  }
  // my_tapes.html: every tape as a picture
  function tiles(box) {
    style(); var find = '';
    function draw(focus) {
      var now = open(), all = list(); box.innerHTML = ''; box.className = 'sf-grid';
      if (!find) { var p = el('div', 'sf-tile'), pb = el('button'); pb.setAttribute('aria-label', 'New tape'); pb.appendChild(el('span', 'sf-plus', '+')); pb.appendChild(el('b', '', 'New tape')); pb.appendChild(el('small', '', 'Pick a synth')); pb.onclick = function () { open(''); location.href = 'index.html'; }; p.appendChild(pb); box.appendChild(p); }
      all.filter(function (r) { return !find || (label(r) + ' ' + r.by + ' ' + kinds(r.tape.layers.map(function (L) { return L.y; }))).toLowerCase().indexOf(find) >= 0; }).forEach(function (r) {
        var d = el('div', 'sf-tile' + (r.id === now ? ' sf-on' : '')), b = el('button'), cv = el('canvas'), m = el('button', 'sf-dots', '⋯'), n = label(r); b.setAttribute('aria-label', 'Open ' + n); b.appendChild(cv); b.appendChild(el('b', '', n)); b.appendChild(el('small', '', (r.by ? 'started by ' + r.by + ', ' : '') + when(r.at)));
        b.onclick = function () { go(r.id); }; m.setAttribute('aria-label', 'More for ' + n); m.dataset.k = r.id; m.onclick = function () { menu(r, n); }; d.appendChild(b); d.appendChild(m); box.appendChild(d); art(cv, r.tape);
      });
      if (find && !box.children.length) box.appendChild(el('p', 'sf-say', 'No tapes like that.'));
      if (focus) { var f = box.querySelector('[data-k="' + focus + '"]'); if (f) f.focus(); }
    }
    function menu(r, n) {
      var s = el('div', 'sf-sheet'), c = el('div', 'sf-list'), top = el('div', 'sf-top'), x = el('button', '', 'Close'), g = el('div', 'sf-more'), say = el('p', 'sf-say'); s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', n);
      function key(e) { if (document.querySelector('.sx-menu,.sf-info')) return; if (e.key === 'Escape') shut(); }
      function shut(id) { s.remove(); document.removeEventListener('keydown', key, true); draw(id || r.id); }
      x.onclick = function () { shut(); }; s.onclick = function (e) { if (e.target === s) shut(); }; document.addEventListener('keydown', key, true); top.appendChild(el('b', '', n)); top.appendChild(x); c.appendChild(top); c.appendChild(g); s.appendChild(c); document.body.appendChild(s);
      [['Open', function () { go(r.id); }], ['Mixer', function () { open(r.id); location.href = 'mix_room.html'; }], ['Info', function () { info(r.id); }], ['Send', function () { go(r.id, 'send'); }], ['Rename', function () { askName(r.id, function (v) { rename(r.id, v); shut(); }); }],
        ['Copy', function () { var k = copy(r.id); if (!k || k === 'full') { say.textContent = k ? full() : NOROOM; c.appendChild(say); return; } shut(k.id); }],
        ['Delete', function () { var was = open() === r.id, rec = get(r.id); del(r.id); shut(); undo('Deleted “' + n + '”', function () { put(rec); if (was && !open()) open(r.id); draw(r.id); }); }]].forEach(function (q) { var b = el('button', '', q[0]); b.onclick = q[1]; g.appendChild(b); });
      g.firstChild.focus();
    }
    draw(); var w = 0; window.addEventListener('resize', function () { if (window.innerWidth !== w) { w = window.innerWidth; draw(); } }); window.addEventListener('pageshow', function (e) { if (e.persisted) draw(); }); window.addEventListener('sonic-shelf', function () { draw(); });
    return { draw: draw, find: function (q) { find = q.trim().toLowerCase(); draw(); } };
  }

  // ---------- main page ----------
  function go(id, how) { var r = get(id); if (!r) return; open(id); location.href = r.tape.layers[r.tape.layers.length - 1].y + '.html?tape=' + (how || 'mine'); }
  function home(box) {
    style(); var adding = /[?&]add=1/.test(location.search);
    function pickNext() {   // came from + Add another synth
      if (!adding) return; var id = open(), v = id === 'visit' ? visit() : null, r = v || get(id), t = r && r.tape, was = document.getElementById('sf-pick'); if (was) was.remove(); if (!t) return;
      var d = el('div', 'sf-pick'), s = el('small'), a = el('a', '', 'See every synth'); d.appendChild(el('b', '', 'Pick a synth for layer ' + (t.layers.length + 1) + ' of ' + (v ? t.name || 'this tape' : label(r)))); s.textContent = 'These are the synths you’ve sent something from or been sent. To get another one, send a tape you made on it. '; a.href = 'index.html'; s.appendChild(a); d.appendChild(s); d.id = 'sf-pick'; d.setAttribute('role', 'status'); var g = document.getElementById('grid') || box; g.parentNode.insertBefore(d, g);
    }
    function draw() {
      var k = count(); box.innerHTML = ''; box.className = ''; if (!k) return;
      box.className = 'sf-home'; var top = el('div', 'sf-top'), l = el('div'), p = el('p', 'sf-say'), nb = el('button', '', '+ New tape'); top.appendChild(el('b', '', 'My tapes')); top.appendChild(nb); p.setAttribute('role', 'status'); p.style.minHeight = '0';
      function fresh() { open(''); adding = false; var pk = document.getElementById('sf-pick'); if (pk) pk.remove(); draw(); box.querySelector('.sf-say').textContent = 'Ready for a new one. Pick a synth and tap Record.'; }
      nb.onclick = fresh; box.appendChild(top); box.appendChild(p); box.appendChild(l);
      var o = { home: true, most: 3, open: function () { return open(); }, go: go, say: function (m) { p.textContent = m; }, change: draw, back: draw, copied: draw }; rows(l, o);
      var a = el('a', 'sf-link', k > 3 ? 'See all ' + k : 'See them as pictures'); a.href = 'my_tapes.html'; box.appendChild(a);
    }
    draw(); pickNext(); window.addEventListener('pageshow', function (e) { if (e.persisted) { draw(); pickNext(); } }); window.addEventListener('sonic-shelf', function () { draw(); pickNext(); });
  }
  window.SonicShelf = { got: got, bars: bars, spots: spots, MAX: MAX, NOROOM: NOROOM, full: full, newId: newId, get: get, list: list, count: count, label: label, save: save, copy: copy, past: past, versions: versions, put: put, drop: drop, fork: fork, del: del, el: el, open: open, visit: visit, askName: askName, undo: undo, sheet: sheet, info: info, tiles: tiles, home: home, go: go, gain: gain, have: have, can: can };
  if (/^https?:$/.test(location.protocol)) { var sy = el('script'); sy.src = 'sonic-sync.js'; sy.async = true; document.head.appendChild(sy); }
})();

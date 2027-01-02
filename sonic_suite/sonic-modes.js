/* sonic-modes.js: the Ear Gym's "Pick a mode" tab. Choose a home note and a mode, then play around in it or get drilled on it.
   ModeLab(box, { tone(midi, delay, seconds, loudness), ctx(), out(), answered(ok, counts), saved, save(state) })
   Modes are written as scale numbers against the major scale: b3 = the third, a half step lower. */
(function () {
  'use strict';
  var T = window.SonicTheory;
  var GROUPS = ['The seven modes', 'Minor with a twist', 'Fewer notes', 'Odd ones out'];
  var MODES = [
    ['ionian', 0, 'Ionian (major)', '1 2 3 4 5 6 7', 'The ordinary major scale. The other six modes use the same notes and start somewhere else.', 'major'],
    ['dorian', 0, 'Dorian', '1 2 b3 4 5 6 b7', 'Minor with the 6th raised, so it is a bit less gloomy. Miles Davis’s “So What” sits in it.', 'dorian'],
    ['phrygian', 0, 'Phrygian', '1 b2 b3 4 5 b6 b7', 'Minor with a flat 2nd, right up against the home note. You hear it in flamenco and in a lot of metal.', ''],
    ['lydian', 0, 'Lydian', '1 2 3 #4 5 6 7', 'Major with the 4th raised. Film composers use it for flying and for magic.', 'lydian'],
    ['mixo', 0, 'Mixolydian', '1 2 3 4 5 6 b7', 'Major with a flat 7th. The Beatles’ “Norwegian Wood” starts here, and so do a lot of bagpipe tunes.', 'mixo'],
    ['aeolian', 0, 'Aeolian (natural minor)', '1 2 b3 4 5 b6 b7', 'The ordinary minor scale. It has the same notes as the major scale three half steps up.', 'minor'],
    ['locrian', 0, 'Locrian', '1 b2 b3 4 b5 b6 b7', 'Its 5th is flat too, so the home chord never settles. Few tunes stay in it for long.', ''],
    ['harm', 1, 'Harmonic minor', '1 2 b3 4 5 b6 7', 'Minor with the 7th raised, so it leans hard on the home note. Mind the wide gap before the 7th.', 'spooky'],
    ['mel', 1, 'Melodic minor', '1 2 b3 4 5 6 7', 'Minor at the bottom and major at the top. Jazz players use it up and down.', ''],
    ['phrdom', 1, 'Phrygian dominant', '1 b2 3 4 5 b6 b7', 'Phrygian with a major 3rd. It turns up in klezmer, in flamenco and all over the Middle East.', 'desert'],
    ['hung', 1, 'Hungarian minor', '1 2 b3 #4 5 b6 7', 'Harmonic minor with the 4th raised as well. Two wide gaps.', 'hung'],
    ['pent', 2, 'Major pentatonic', '1 2 3 5 6', 'Five notes with no half steps between them, so nothing clashes. “Amazing Grace” uses it.', 'pent'],
    ['mpent', 2, 'Minor pentatonic', '1 b3 4 5 b7', 'Where most rock guitar solos live.', 'mpent'],
    ['blues', 2, 'Blues', '1 b3 4 b5 5 b7', 'Minor pentatonic with one extra note squeezed in below the 5th.', 'blues'],
    ['hira', 2, 'Hirajoshi', '1 2 b3 5 b6', 'A koto tuning from Japan. Two of its gaps are half steps.', 'hira'],
    ['insen', 2, 'In Sen', '1 b2 4 5 b7', 'Another Japanese koto tuning. It has no 3rd, so it is neither major nor minor.', 'insen'],
    ['whole', 3, 'Whole tone', '1 2 3 #4 #5 b7', 'Every step is the same size, so nowhere sounds like home. Debussy liked it.', 'whole'],
    ['lyddom', 3, 'Lydian dominant', '1 2 3 #4 5 6 b7', 'Lydian with a flat 7th. The theme from “The Simpsons” uses it.', ''],
    ['dim', 3, 'Diminished (whole-half)', '1 2 b3 4 b5 b6 6 7', 'Eight notes, going whole step, half step, all the way up.', '']
  ].map(function (m) {
    var d = m[3].split(' ').map(function (x) { var acc = x[0] === 'b' ? -1 : x[0] === '#' ? 1 : 0, n = +x.replace(/\D/, ''); return { n: n, s: [0, 0, 2, 4, 5, 7, 9, 11][n] + acc, label: x.replace('b', '♭').replace('#', '♯') }; });
    return { id: m[0], g: m[1], name: m[2], d: d, about: m[4], page: m[5] };
  });
  var IV = ['', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th', 'Perfect Octave'];
  var ROOTS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  var CSS = '.ml-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}.ml-row label{font:600 13px system-ui,sans-serif;color:#94a3b8;display:flex;align-items:center;gap:6px}' +
    '.ml select{font:600 16px system-ui,sans-serif;padding:9px 8px;border-radius:10px;border:1px solid #334155;background:#0b1020;color:#fff;max-width:230px}.ml input[type=checkbox]{width:18px;height:18px;accent-color:#f59e0b}' +
    '.ml-keys{display:grid;gap:4px;margin:12px 0}.ml-keys button{height:92px;border-radius:0 0 10px 10px;border:1px solid #94a3b8;border-top:0;background:linear-gradient(#cbd5e1,#fff 30%);color:#0f172a;font:800 16px system-ui,sans-serif;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:2px;padding:0 0 8px;touch-action:manipulation;cursor:pointer}' +
    '.ml-keys small{font:600 12px system-ui,sans-serif;color:#475569}.ml-keys button.home{background:linear-gradient(#d97706,#fcd34d 40%)}.ml-keys button.lit{background:#67e8f9}' +
    '.ml-b{font:700 14px system-ui,sans-serif;padding:11px 13px;border-radius:12px;border:1px solid #334155;background:#1e293b;color:#f1f5f9;cursor:pointer}.ml-b.on{background:#f59e0b;border-color:#f59e0b;color:#0b0d14}' +
    '.ml-iv{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px;margin:8px 0}.ml-iv button{font:600 13px/1.25 system-ui,sans-serif;padding:11px 6px;border-radius:10px;border:1px solid #334155;background:#0b1020;color:#94a3b8;cursor:pointer}.ml-iv button.in{color:#fff;border-color:#f59e0b}.ml-iv button.pick{background:#f59e0b;color:#0b0d14;border-color:#f59e0b}' +
    '.ml h3{font:700 14px system-ui,sans-serif;color:#fcd34d;margin:16px 0 4px}.ml a{color:#67e8f9}';
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  window.ModeLab = function (box, api) {
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    var S = Object.assign({ root: 0, mode: 'dorian', drill: false, kind: 'iv', way: 'up', roam: false, set: null }, api.saved || {});
    if (!MODES.some(function (m) { return m.id === S.mode; })) S.mode = 'dorian';
    var q = null, done = false, lastA = '', drone = null, timers = [], keys = [], wrap = mk('div', 'q-card ml');
    box.appendChild(wrap);
    var mode = function () { return MODES.find(function (m) { return m.id === S.mode; }); };
    var base = function () { return S.root > 7 ? 48 + S.root : 60 + S.root; };   // keep home between A♭3 and G4
    var inMode = function () { return mode().d.slice(1).map(function (d) { return d.s; }).concat([12]); };
    var set = function () { return S.set && S.set.length ? S.set : inMode(); };
    var spell = function (d) { return T.up(ROOTS[S.root], d.n, d.s) || ROOTS[(S.root + d.s) % 12]; };
    var save = function () { api.save(S); };
    function hush() { timers.forEach(clearTimeout); timers = []; }
    function light(i, at) { timers.push(setTimeout(function () { var k = keys[i]; if (!k) return; k.classList.add('lit'); setTimeout(function () { k.classList.remove('lit'); }, 220); }, at * 1000)); }
    function run(m, root, show) {   // up and back down
      hush(); var up = m.d.map(function (d) { return d.s; }).concat([12]), all = show ? up.concat(up.slice(0, -1).reverse()) : up;
      all.forEach(function (s, i) { api.tone(root + s, i * 0.26, 0.5, 0.25); if (show) light(up.indexOf(s), i * 0.26); });
    }
    function two(root, s, way) {
      var a = way === 'down' ? root : root, b = way === 'down' ? root - s : root + s;
      if (way === 'both') { api.tone(a, 0, 1.3, 0.22); api.tone(b, 0, 1.3, 0.22); } else { api.tone(a, 0, 0.75, 0.26); api.tone(b, 0.55, 0.95, 0.26); }
    }
    // The held home note: two soft waves, an octave apart
    function hold(on) {
      if (drone) { var o = drone, t = api.ctx().currentTime; drone = null; o.g.gain.setTargetAtTime(0, t, 0.15); o.os.forEach(function (x) { x.stop(t + 1); }); }
      if (!on) return;
      api.tone(base(), 0, 0.1, 0.0011); var c = api.ctx(), g = c.createGain(), os = [-12, 0].map(function (o, i) { var x = c.createOscillator(), v = c.createGain(); x.type = 'triangle'; x.frequency.value = 440 * Math.pow(2, (base() + o - 69) / 12); v.gain.value = i ? 0.35 : 1; x.connect(v); v.connect(g); x.start(); return x; });
      g.gain.setValueAtTime(0, c.currentTime); g.gain.linearRampToValueAtTime(0.085, c.currentTime + 0.4); g.connect(api.out()); drone = { g: g, os: os };
    }

    // ---- questions ----
    function ask() {
      hush(); done = false; var m = mode(), root = S.roam ? 55 + Math.floor(Math.random() * 12) : base(), k = 0;
      do {
        if (S.kind === 'iv') { var s = pick(set()), way = S.way === 'mix' ? pick(['up', 'down', 'both']) : S.way; q = { a: IV[s], opts: set().slice().sort(function (a, b) { return a - b; }).map(function (x) { return IV[x]; }), play: function () { two(root, s, way); }, why: T.SOUNDS[IV[s]], text: 'How far apart are they?' }; }
        else if (S.kind === 'deg') { var d = pick(m.d); q = { a: d.label, opts: m.d.map(function (x) { return x.label; }), play: function () { [0, m.d[2].s, 12].forEach(function (x) { api.tone(root + x, 0, 0.8, 0.13); }); api.tone(root + d.s, 1, 1.1, 0.28); }, why: S.roam ? '' : 'In ' + ROOTS[S.root] + ' that’s ' + spell(d) + '.', text: 'Home first, then one note. Which number is it?' }; }
        else { var near = MODES.filter(function (x) { return x !== m && x.d.length === m.d.length; }).sort(function (a, b) { return gap(a, m) - gap(b, m); }).slice(0, 3), pool = [m].concat(near); if (pool.length < 3) pool = pool.concat(MODES.filter(function (x) { return pool.indexOf(x) < 0 && Math.abs(x.d.length - m.d.length) < 2; }).slice(0, 4 - pool.length)); var x = Math.random() < 0.45 ? m : pick(pool); q = { a: x.name, opts: shuffle(pool).map(function (y) { return y.name; }), play: function () { run(x, root); }, why: x.about, text: 'Which one is this?' }; }
      } while (q.a === lastA && ++k < 6 && Math.random() < 0.8);
      lastA = q.a; draw(); q.play();
      var o = wrap.querySelector('.q-opts'), y = o.getBoundingClientRect().bottom + 90; if (y > window.innerHeight) window.scrollBy(0, y - window.innerHeight);
    }
    function gap(a, b) { return a.d.reduce(function (n, d, i) { return n + Math.abs(d.s - b.d[i].s); }, 0); }

    // ---- the page ----
    function row() { var r = mk('div', 'ml-row'); wrap.appendChild(r); return r; }
    function btn(to, text, on, fn, cls) { var b = mk('button', cls || 'ml-b' + (on ? ' on' : ''), text); b.type = 'button'; if (on != null) b.setAttribute('aria-pressed', String(!!on)); b.onclick = fn; to.appendChild(b); return b; }
    function tick(to, text, on, fn) { var l = mk('label', '', ''), c = mk('input'); c.type = 'checkbox'; c.checked = on; c.onchange = function () { fn(c.checked); }; l.appendChild(c); l.appendChild(document.createTextNode(text)); to.appendChild(l); }
    function draw() {
      wrap.innerHTML = ''; var m = mode(), r = row();
      var ls = mk('label', '', 'Home '), rs = mk('select'); rs.setAttribute('aria-label', 'Home note'); ROOTS.forEach(function (n, i) { rs.add(new Option(n, i)); }); rs.value = S.root; ls.appendChild(rs); r.appendChild(ls);
      var ms = mk('select'); ms.setAttribute('aria-label', 'Mode'); GROUPS.forEach(function (g, i) { var o = document.createElement('optgroup'); o.label = g; MODES.forEach(function (x) { if (x.g === i) o.appendChild(new Option(x.name, x.id)); }); ms.appendChild(o); }); ms.value = S.mode; r.appendChild(ms);
      rs.onchange = function () { S.root = +rs.value; changed(); }; ms.onchange = function () { S.mode = ms.value; S.set = null; changed(); };
      function changed() { var d = !!drone; hold(false); q = null; save(); draw(); if (d) hold(true); }
      wrap.appendChild(mk('p', 'q-dim', m.about));
      r = row(); btn(r, '🎹 Just play', !S.drill, function () { S.drill = false; q = null; hush(); save(); draw(); }); btn(r, '🎯 Drill me', S.drill, function () { S.drill = true; save(); draw(); });
      keys = []; if (S.drill) drills(m); else play(m);
    }
    function play(m) {
      var g = mk('div', 'ml-keys'), all = m.d.concat([{ n: 1, s: 12, label: '8' }]); g.style.gridTemplateColumns = 'repeat(' + all.length + ',minmax(0,1fr))';
      all.forEach(function (d, i) { var b = mk('button', d.s % 12 ? '' : 'home', spell(d)); b.type = 'button'; b.appendChild(mk('small', '', d.label)); b.onpointerdown = function (e) { e.preventDefault(); api.tone(base() + d.s, 0, 0.9, 0.3); light(i, 0); }; b.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); api.tone(base() + d.s, 0, 0.9, 0.3); light(i, 0); } }; keys.push(b); g.appendChild(b); });
      wrap.appendChild(g); var r = row(); btn(r, '▶ Up and down', null, function () { run(m, base(), true); }); tick(r, 'Hold the home note', !!drone, hold);
      wrap.appendChild(mk('h3', '', 'Intervals from ' + ROOTS[S.root])); wrap.appendChild(mk('p', 'q-dim', 'Tap one to hear it. The ones with an orange edge are in this mode.'));
      ways(row(), false); var iv = mk('div', 'ml-iv'), has = inMode();
      for (var s = 1; s <= 12; s++) (function (s) { btn(iv, IV[s], null, function () { var i = m.d.findIndex(function (d) { return d.s === s; }), w = S.way === 'mix' ? 'up' : S.way; two(base(), s, w); if (w !== 'down') { light(0, 0); if (s === 12) i = m.d.length; if (i >= 0) light(i, w === 'both' ? 0 : 0.55); } }, has.indexOf(s) >= 0 ? 'in' : ' '); })(s);
      wrap.appendChild(iv);
      if (m.page) { var p = mk('p', 'q-dim'), a = mk('a', '', 'Take ' + ROOTS[S.root] + ' ' + m.name + ' to Constellation'); a.href = 'constellation_synth.html#v=1&key=' + S.root + '&scale=' + m.page; p.appendChild(a); wrap.appendChild(p); }
    }
    function ways(r, mix) { [['up', 'Up'], ['down', 'Down'], ['both', 'Together']].concat(mix ? [['mix', 'Any way']] : []).forEach(function (w) { btn(r, w[1], S.way === w[0] || (!mix && S.way === 'mix' && w[0] === 'up'), function () { S.way = w[0]; q = null; save(); draw(); }); }); }
    function drills(m) {
      var r = row(); [['iv', 'Intervals'], ['deg', 'Notes of the mode'], ['mode', 'Which mode?']].forEach(function (k) { btn(r, k[1], S.kind === k[0], function () { S.kind = k[0]; q = null; hush(); save(); draw(); }); });
      if (S.kind === 'iv') {
        ways(row(), true); var iv = mk('div', 'ml-iv'), now = set(), has = inMode();
        for (var s = 1; s <= 12; s++) (function (s) { var b = btn(iv, IV[s], now.indexOf(s) >= 0, function () { var x = now.indexOf(s) >= 0 ? now.filter(function (y) { return y !== s; }) : now.concat([s]); if (x.length < 2) return; S.set = x; q = null; save(); draw(); }, (has.indexOf(s) >= 0 ? 'in' : '') + (now.indexOf(s) >= 0 ? ' pick' : '')); return b; })(s);
        wrap.appendChild(mk('h3', '', 'Drill me on these')); wrap.appendChild(iv);
        r = row(); btn(r, 'Only what’s in the mode', null, function () { S.set = null; q = null; save(); draw(); }); btn(r, 'All twelve', null, function () { S.set = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; q = null; save(); draw(); });
      } else wrap.appendChild(mk('p', 'q-dim', S.kind === 'deg' ? 'You hear the home chord, then one note of the mode. Say which number it is.' : 'It might be ' + m.name + '. It might be one that’s nearly the same.'));
      tick(row(), 'Move the home note around', S.roam, function (v) { S.roam = v; q = null; save(); draw(); });
      r = row(); btn(r, q ? '🔊 Again' : '▶ Start', !q, function () { if (q) { hush(); q.play(); } else ask(); });
      if (!q) return; var nx = btn(r, done ? 'Next →' : 'Skip →', done, ask);
      wrap.appendChild(mk('h2', '', q.text)); var o = mk('div', 'q-opts'), why = mk('div', 'q-why'); if (S.kind !== 'mode') o.style.gridTemplateColumns = 'repeat(auto-fill,minmax(' + (S.kind === 'deg' ? 64 : 128) + 'px,1fr))'; why.hidden = true; why.setAttribute('aria-live', 'polite');
      q.opts.forEach(function (t) { var b = mk('button', '', t); b.type = 'button'; b.onclick = function () {
        if (done) return; done = true; var ok = t === q.a; Array.prototype.forEach.call(o.children, function (x) { x.disabled = true; if (x.textContent === q.a) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
        why.appendChild(mk('b', '', ok ? 'Yes. ' : 'It’s ' + q.a + '. ')); why.appendChild(document.createTextNode(q.why || '')); why.hidden = false; nx.textContent = 'Next →'; nx.classList.add('on'); api.answered(ok, q.opts.length >= 3);
      }; o.appendChild(b); });
      wrap.appendChild(o); wrap.appendChild(why); wrap.appendChild(mk('p', 'q-dim', q.opts.length >= 3 ? 'These count for the leaderboard, at the level picked at the top.' : 'Pick three or more intervals and your answers count for the leaderboard.'));
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden && drone) { hold(false); draw(); } });
    draw();
    return { leave: function () { hush(); if (drone) hold(false); q = null; draw(); }, MODES: MODES };
  };
})();

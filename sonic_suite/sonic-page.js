/* sonic-page.js: the parts every newer instrument (#40 on) shares. Load after sonic-export.js and sonic-core.js.
     const P = SonicPage({ id, accent, voices, bpm, bars, reverb, echo, hello, play(voice, ev, t), midi, ...the rest of a SonicCore spec,
                           scale: 'pent', key: 0, low: 48, selfPlaying: false, params: { get, set } })
   It adds the voice buttons, key and scale menus, tempo and tape deck to the page's .wrap, and returns:
     P.core                      the SonicCore
     P.midi(d) P.hz(d) P.name(d) scale step (0 = the key, low octave) -> MIDI note, Hz, letter
     P.now(a, b)                 play a note this instant and record it; returns the recorded event or null
     P.put(a, b, t)              the same for a note scheduled at t (from onStep)
     P.live()                    may the page play by itself? Not inside a tape
     P.wake()                    call when the player touches the instrument itself
     P.bell / P.osc / P.hiss     small sound makers
     P.canvas(cv, draw) P.touch(cv, { down, move, up })
*/
(function () {
  'use strict';
  var NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  var SCALES = [
    { id: 'major', g: 1, name: 'Happy (major)', s: [0, 2, 4, 5, 7, 9, 11] },
    { id: 'minor', g: 1, name: 'Sad (minor)', s: [0, 2, 3, 5, 7, 8, 10] },
    { id: 'pent', g: 1, name: "Can't miss (pentatonic)", s: [0, 2, 4, 7, 9] },
    { id: 'mpent', g: 1, name: 'Cool (minor pentatonic)', s: [0, 3, 5, 7, 10] },
    { id: 'open3', g: 0, name: 'Fifths (open & strong)', s: [0, 5, 7] },
    { id: 'majch', g: 0, name: 'One happy chord (major)', s: [0, 4, 7] },
    { id: 'minch', g: 0, name: 'One sad chord (minor)', s: [0, 3, 7] },
    { id: 'blues', g: 1, name: 'Bluesy (blues)', s: [0, 3, 5, 6, 7, 10] },
    { id: 'lydian', g: 1, name: 'Dreamy (Lydian)', s: [0, 2, 4, 6, 7, 9, 11] },
    { id: 'mixo', g: 1, name: 'Sunny (Mixolydian)', s: [0, 2, 4, 5, 7, 9, 10] },
    { id: 'dorian', g: 1, name: 'Smooth (Dorian)', s: [0, 2, 3, 5, 7, 9, 10] },
    { id: 'desert', g: 2, name: 'Desert (Phrygian dominant)', s: [0, 1, 4, 5, 7, 8, 10] },
    { id: 'spooky', g: 2, name: 'Spooky (harmonic minor)', s: [0, 2, 3, 5, 7, 8, 11] },
    { id: 'hira', g: 2, name: 'Misty (Hirajoshi)', s: [0, 2, 3, 7, 8] },
    { id: 'insen', g: 2, name: 'Moonlit (In Sen)', s: [0, 1, 5, 7, 10] },
    { id: 'whole', g: 2, name: 'Floating (whole tone)', s: [0, 2, 4, 6, 8, 10] },
    { id: 'hung', g: 2, name: 'Mysterious (Hungarian minor)', s: [0, 2, 3, 6, 7, 8, 11] }
  ];
  var DECK = '<div class="st-row"><span class="st-title">📼 Tape deck</span>' +
    '<button id="tdRecBtn" type="button">● Record</button><button id="tdRedoBtn" type="button" class="hidden">↻ Redo mine</button>' +
    '<button id="tdPlayBtn" type="button">▶ Play</button><button id="tdShareBtn" type="button">🔗 Send tape</button>' +
    '<label>📂 Load <input id="tdLoadInput" type="file" accept=".mid,.midi,audio/midi,audio/x-midi,.json" class="hidden" /></label>' +
    '<button id="tdExportBtn" type="button">⋯</button></div>' +
    '<div id="tdStatus">Record a take, then add another synth</div><div id="tdLayersRow"></div>';
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function scaleMenu(sel) {
    ['Simple', 'Moods', 'Far-out'].forEach(function (label, g) {
      var og = document.createElement('optgroup'); og.label = label;
      SCALES.forEach(function (s, i) { if (s.g === g) og.appendChild(new Option(s.name, i)); });
      sel.appendChild(og);
    });
  }

  function SonicPage(o) {
    // Where the sounds sit (sonic-stage.js). A page names its parts with stage, and seat(voice, ev) -> [part, 0 low to 1 high] says which one a sound belongs to.
    // Without that: one part for each voice, or low, middle and high notes.
    if (o.stage === undefined && !o.bare && window.SonicStage) {
      if (o.scale === null) { o.stage = o.voices.map(function (v, i, a) { return { name: v.name, color: v.color, a: a.length > 1 ? (36 + Math.round((i / (a.length - 1) - 0.5) * 14)) % 36 : 0 }; }); o.seat = function (v) { return [v, 0.5]; }; }
      else {
        o.stage = [{ name: 'Low', color: '#fca5a5', a: 31 }, { name: 'Middle', color: '#fde047', a: 0 }, { name: 'High', color: '#7dd3fc', a: 5 }];
        o.seat = function (v, ev) { var x = null; try { x = o.midi(v, ev)[0]; } catch (e) {} var d = x && typeof x.n === 'number' ? x.n - low - P.key : 10; return [d < 7 ? 0 : d < 14 ? 1 : 2, clamp(d / 24, 0, 1)]; };
      }
    }
    if (o.stage && o.seat) { var raw = o.play; o.play = function (v, ev, t) { P.seated(v, ev, function () { raw(v, ev, t); }); }; }
    var P = { key: o.key || 0, scaleI: Math.max(0, SCALES.findIndex(function (s) { return s.id === (o.scale || 'pent'); })) };
    var low = o.low == null ? 48 : o.low, core;
    var wrap = document.querySelector('.wrap');
    P.scale = function () { return SCALES[P.scaleI].s; };
    P.midi = function (d) { var s = P.scale(), n = s.length; return low + P.key + Math.floor(d / n) * 12 + s[((d % n) + n) % n]; };
    P.mhz = function (m) { return 440 * Math.pow(2, (m - 69) / 12); };
    P.hz = function (d) { return P.mhz(P.midi(d)); };
    P.seated = function (v, ev, fn) { if (!P.stage || !o.seat) return fn(); var s = o.seat(v, ev), r; P.stage.play(s[0], s[1], function () { r = fn(); }); return r; };
    P.name = function (d) { return NOTE[(P.midi(d) % 12 + 12) % 12]; };

    // ---- controls ----
    var ctl = el('section', 'panel row'), voiceRow = el('div', 'row'); ctl.setAttribute('aria-label', 'Sound');
    ctl.appendChild(voiceRow);
    var keySel, scaleSel;
    if (o.scale !== null) {
      var kl = el('label', 't', 'Key <select id="keySel"></select>'), sl = el('label', 't wide', 'Scale <select id="scaleSel"></select>');
      keySel = kl.querySelector('select'); scaleSel = sl.querySelector('select');
      NOTE.forEach(function (n, i) { keySel.add(new Option(n, i)); }); scaleMenu(scaleSel);
      (o.tuneAt || ctl).appendChild(kl); (o.tuneAt || ctl).appendChild(sl);   // tuneAt: a row on the page itself, for when the scale is the point
      keySel.onchange = function () { P.key = +keySel.value; changed(); };
      scaleSel.onchange = function () { P.scaleI = +scaleSel.value; changed(); };
    }
    P.setScale = function (id) { var i = SCALES.findIndex(function (s) { return s.id === id; }); if (i >= 0) { P.scaleI = i; sync(); changed(); } };
    function changed() { if (o.onScale) o.onScale(); core.save(); }
    P.controls = ctl; if (!o.bare && (o.voices.length > 1 || o.scale !== null)) wrap.appendChild(ctl);
    var setBox = el('section', 'panel row'), deck = el('section', 'panel st-deck', DECK);
    setBox.setAttribute('aria-label', 'Tempo'); deck.id = 'trackDeckBar'; deck.setAttribute('aria-label', 'Tape deck');
    if (!o.bare) { wrap.appendChild(setBox); wrap.appendChild(deck); }   // bare: sounds and clock only
    function voices() {
      voiceRow.innerHTML = ''; voiceRow.hidden = o.voices.length < 2;
      o.voices.forEach(function (v, i) {
        var b = el('button', 'b' + (i === core.voice ? ' on' : '')); b.type = 'button'; b.textContent = v.name; b.setAttribute('aria-pressed', String(i === core.voice));
        b.onclick = function () { P.setVoice(i); if (o.preview) { core.initAudio(); o.preview(i); } };
        voiceRow.appendChild(b);
      });
    }
    P.setVoice = function (i) { core.voice = clamp(i, 0, o.voices.length - 1); voices(); if (o.onVoice) o.onVoice(core.voice); };
    function sync() { if (keySel) { keySel.value = P.key; scaleSel.value = P.scaleI; } }

    // ---- playing by itself ----
    // Inside a tape nobody touches the page, so it stays quiet and only the recorded notes sound.
    var awake = false;
    ['pointerdown', 'keydown'].forEach(function (n) { document.addEventListener(n, function (e) { if (e.isTrusted) awake = true; }, true); });
    P.live = function () { return awake; };
    P.wake = function () { awake = true; };

    var spec = Object.assign({}, o, {
      params: {
        get: function () { return Object.assign(o.scale !== null ? { key: P.key, scale: SCALES[P.scaleI].id } : {}, P.stage ? { st: P.stage.get() } : {}, o.params ? o.params.get() : {}); },
        set: function (p) {
          if (p.has('key')) P.key = clamp(Math.round(+p.get('key')) || 0, 0, 11);
          var i = SCALES.findIndex(function (s) { return s.id === p.get('scale'); }); if (i >= 0) P.scaleI = i;
          if (P.stage && p.has('st')) P.stage.set(p.get('st'));
          if (o.params) o.params.set(p);
        }
      },
      onLoad: function () { sync(); if (o.onLoad) o.onLoad(); },
      mount: { settings: setBox }
    });
    if (o.stage) {   // where each sound sits, see sonic-stage.js
      P.stage = window.SonicStage({ mount: o.stageAt, wake: function () { P.wake(); }, parts: o.stage, ctx: function () { return core && core.ctx(); }, out: function () { return core.dry(); }, bpm: function () { return core ? core.state.bpm : 100; }, onChange: function () { core.save(); } });
    }
    core = P.core = SonicCore.create(spec); if (P.stage) { var dry = core.out; core.dry = dry; core.out = function () { return P.stage.now || dry(); }; }
    window.core = core;   // the tape deck looks for it by this name
    voices(); sync();

    P.put = function (a, b, t) { var ctx = core.ctx(); o.play(core.voice, { a: a, b: b }, t); return core.hit({ a: a, b: b }, ctx.currentTime - t); };
    P.now = function (a, b) { var ctx = core.initAudio(); o.play(core.voice, { a: a, b: b }, ctx.currentTime); return core.hit({ a: a, b: b }, 0); };

    // ---- small sound makers (vel 0..1) ----
    function dest(pan) {
      var ctx = core.ctx(); if (!pan || !ctx.createStereoPanner) return core.out();
      var p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); p.connect(core.out()); return p;
    }
    // Struck things: a few sine partials, each [ratio, loudness, seconds]
    P.bell = function (t, f, parts, vel, pan) {
      var ctx = core.ctx(), d = dest(pan); t = Math.max(t, ctx.currentTime);
      parts.forEach(function (p) {
        if (f * p[0] > 14000) return;
        var os = ctx.createOscillator(), g = ctx.createGain(); os.frequency.value = f * p[0];
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(Math.max(0.0002, p[1] * vel), t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
        os.connect(g); g.connect(d); os.start(t); os.stop(t + p[2] + 0.02);
      });
    };
    // One oscillator: { type, f, to, glide, peak, a (attack), hold, r (fade), lp, lpTo, q, vib: [Hz, cents], pan }
    P.osc = function (t, x) {
      var ctx = core.ctx(), os = ctx.createOscillator(), g = ctx.createGain(), node = os; t = Math.max(t, ctx.currentTime);
      var a = x.a == null ? 0.005 : x.a, hold = x.hold || 0, r = x.r || 0.2, end = t + a + hold + r;
      os.type = x.type || 'sine'; os.frequency.setValueAtTime(x.f, t); if (x.to) os.frequency.exponentialRampToValueAtTime(Math.max(1, x.to), t + (x.glide || 0.1));
      if (x.vib) { var l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = x.vib[0]; lg.gain.value = x.vib[1]; l.connect(lg); lg.connect(os.detune); l.start(t); l.stop(end + 0.05); }
      if (x.lp) { var fl = ctx.createBiquadFilter(); fl.type = x.ft || 'lowpass'; fl.Q.value = x.q || 0.7; fl.frequency.setValueAtTime(x.lp, t); if (x.lpTo) fl.frequency.exponentialRampToValueAtTime(x.lpTo, t + (x.lpT || a + hold + r * 0.6)); os.connect(fl); node = fl; }
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(x.peak, t + a); g.gain.setValueAtTime(x.peak, t + a + hold); g.gain.exponentialRampToValueAtTime(0.0001, end);
      node.connect(g); g.connect(dest(x.pan)); os.start(t); os.stop(end + 0.03);
      return g;
    };
    // Filtered noise: { ft, f, to, glide, q, peak, a, hold, r, pan }
    P.hiss = function (t, x) {
      var ctx = core.ctx(), s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain(); t = Math.max(t, ctx.currentTime);
      var a = x.a == null ? 0.002 : x.a, hold = x.hold || 0, r = x.r || 0.1, end = t + a + hold + r;
      s.buffer = core.noise(); s.loop = true; fl.type = x.ft || 'bandpass'; fl.Q.value = x.q || 0.7; fl.frequency.setValueAtTime(x.f, t); if (x.to) fl.frequency.exponentialRampToValueAtTime(x.to, t + (x.glide || a + hold + r));
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(x.peak, t + a); g.gain.setValueAtTime(x.peak, t + a + hold); g.gain.exponentialRampToValueAtTime(0.0001, end);
      s.connect(fl); fl.connect(g); g.connect(dest(x.pan)); s.start(t, Math.random() * 0.8); s.stop(end + 0.03);
    };

    // ---- canvas and fingers ----
    P.canvas = function (cv, draw) {
      var c = cv.getContext('2d'), last = 0;
      function frame(now) {
        requestAnimationFrame(frame);
        var dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight; if (!w || document.hidden || window.sonicDark) { last = now; return; }
        if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw(c, w, h, clamp((now - last) / 1000, 0, 0.05), now / 1000); last = now;
      }
      requestAnimationFrame(frame);
    };
    P.touch = function (cv, f) {
      var on = {};
      var at = function (e) { var r = cv.getBoundingClientRect(); return { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };
      cv.addEventListener('pointerdown', function (e) { e.preventDefault(); if (cv.setPointerCapture) try { cv.setPointerCapture(e.pointerId); } catch (x) {} core.initAudio(); P.wake(); var p = at(e); on[p.id] = p; p.data = f.down ? f.down(p) : null; });
      cv.addEventListener('pointermove', function (e) { var s = on[e.pointerId]; if (!s) return; var p = at(e); p.data = s.data; p.from = s; if (f.move) f.move(p); s.x = p.x; s.y = p.y; });
      var end = function (e) { var s = on[e.pointerId]; if (!s) return; delete on[e.pointerId]; if (f.up) f.up(s); };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    };
    return P;
  }
  SonicPage.NOTE = NOTE; SonicPage.SCALES = SCALES; SonicPage.clamp = clamp; SonicPage.scaleMenu = scaleMenu;
  SonicPage.b64 = function (bytes) { var s = ''; bytes.forEach(function (b) { s += String.fromCharCode(b & 255); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  SonicPage.unb64 = function (str) { try { return Array.from(atob(String(str || '').replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); }); } catch (e) { return []; } };
  // Rounded rectangle (canvas roundRect needs iOS 16)
  SonicPage.rr = function (c, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  window.SonicPage = SonicPage;
})();

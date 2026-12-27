/* ============================================================
   Sonic Suite: the tape deck (sonic-tape.js)
   A tape holds notes and knob moves, not sound. Playing one opens each layer's synth in a hidden frame
   and plays it again, so a layer made on another synth keeps its own sound and nobody stores audio.
   A tape is a few KB. It travels as a short link, or as a MIDI file that other music apps can open too.

   Tape:  { v: 2, bpm, beats: 16, len: bars from start to end (1 to 16; left out: as long as its longest layer), layers: [Layer] }
   Layer: { y: synth page without .html, m: muted, s: { slider id: value }, v: { state at the start }, b: beats long (1 to 16 bars; 16 beats when left out),
            p: [the bars it starts on, from 0] (left out: it goes round and round until the tape ends),
            f: [function names], e: [event], n: [[ms, midi, velocity, ms long, drum?, MIDI sound?]] }
   Event: [ms, i, ...args]   call f[i]        [ms, 's', { changed state }]        [ms, 'c', slider id, value]
   Older tapes (.tape.json with recorded sound) still load and play.

   The phone's own tapes are kept by sonic-shelf.js. The one that is open comes along to every synth.
   Needs sonic-tape-synths.js, sonic-shelf.js and sonic-export.js. The page provides the #trackDeckBar markup.
   Tapes come from other people: clean() and the guest check everything in them, and only the functions
   listed in sonic-tape-synths.js can be called.
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicTape) return;
  var SYN = window.SonicTapeSynths, HERE = (location.pathname.split('/').pop() || '').replace(/\.html$/, ''), spec = SYN[HERE];
  var LENGTHS = [1, 2, 3, 4, 8, 12, 16], TAKES = [1, 2, 3, 4, 8, 16], ROW = 36, TOP = 26, MAX_LAYERS = 8, MAX_EVENTS = 5000, AHEAD = 0.15, SAMPLE_MS = 30;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- shared by the deck and the frames ----------
  function dice(seed) { return function () { seed = (seed + 0x6d2b79f5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  // Synths that pick notes at random must pick the same ones on replay, so each call rolls dice seeded by its place on the tape.
  function seeded(ms, i, fn) { var was = Math.random; Math.random = dice(ms * 31 + i * 7919 + 1); try { return fn(); } finally { Math.random = was; } }
  function round(x) { return typeof x !== 'number' ? x : !isFinite(x) ? 0 : Math.abs(x) < 10 ? Math.round(x * 1000) / 1000 : +x.toPrecision(5); }
  function state() { var s = spec.get ? spec.get() : {}, o = {}; Object.keys(s).forEach(function (k) { o[k] = Array.isArray(s[k]) ? s[k].map(round) : round(s[k]); }); return o; }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function start() { if (spec.init) spec.init(); else initAudio(); }
  function controls() {
    return Array.prototype.filter.call(document.querySelectorAll('input[type=range][id],input[type=checkbox][id],select[id]'), function (e) {
      return !/^(td|interop)|preset|skin|timeSig|bars|click|feelSelect/i.test(e.id) && !(e.closest && e.closest('#trackDeckBar'));
    });
  }
  function read(e) { return e.type === 'checkbox' ? (e.checked ? 1 : 0) : e.type === 'range' ? Number(e.value) : e.value; }
  function write(e, v) {
    if (read(e) === v) return;
    if (e.id === 'bpmSlider') { if (v >= 20 && v < +e.min) e.min = v; if (v <= 220 && v > +e.max) e.max = v; }   // a tape keeps its speed even where this synth's own slider stops short
    if (e.type === 'checkbox') e.checked = !!v;
    else if (e.type === 'range') { if (typeof v !== 'number' || !isFinite(v)) return; e.value = String(v); }
    else { if (!Array.prototype.some.call(e.options, function (o) { return o.value === v; })) return; e.value = v; }
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---------- guest: this page is one layer, inside someone's tape deck ----------
  // Called by sonic-unlock.js in the frame, before the synth's own script runs.
  function prepareGuest(win) {
    var host = busFor[win.name], g = win.__sonicGuest = { time: null }, fns = {};
    var proxy = new Proxy(host.ctx, {
      get: function (c, k) {
        if (k === 'currentTime') return g.time == null ? c.currentTime : g.time;
        if (k === 'destination') return host.bus;
        if (k === 'state') return 'running';
        if (k === 'resume' || k === 'suspend' || k === 'close') return function () { return Promise.resolve(); };
        var v = c[k]; if (typeof v !== 'function') return v;
        return fns[k] || (fns[k] = function () { return v.apply(c, arguments); });
      },
      set: function () { return true; }
    });
    win.AudioContext = win.webkitAudioContext = function () { return proxy; };
    win.requestAnimationFrame = function () { return 0; };   // nobody is looking
    win.BroadcastChannel = function () { this.postMessage = this.close = this.addEventListener = this.removeEventListener = function () {}; };
    win.alert = win.prompt = function () {}; win.confirm = function () { return false; };
    try { Object.defineProperty(win.navigator, 'requestMIDIAccess', { value: undefined }); } catch (e) {}
  }
  function guest() {
    var G = window.__sonicGuest, L = null, now = {}, like = {}, els = {};
    function fit(a, v) {   // v, if it is the same kind of thing as a
      if (typeof a === 'number') return typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e6 ? v : undefined;
      if (typeof a === 'boolean') return !!v;
      if (typeof a === 'string') return typeof v === 'string' && v.length < (spec.long || 40) ? v : undefined;
      if (Array.isArray(a)) return Array.isArray(v) && v.length <= 64 && v.every(function (x) { return typeof x === 'number' && isFinite(x) && Math.abs(x) < 1e6; }) ? Array.prototype.slice.call(v) : undefined;
    }
    function at(t, fn) { G.time = t; try { fn(); } catch (e) { if (window.parent.__sonicTapeDebug) console.error(HERE, e); } finally { G.time = null; } }
    function apply(s) {
      var d = {}, any = false;
      Object.keys(like).forEach(function (k) { if (!(k in s)) return; var v = fit(like[k], s[k]); if (v !== undefined && !same(v, now[k])) { d[k] = v; now[k] = v; any = true; } });
      if (any) spec.set(d);
    }
    var api = {
      load: function (layer) {
        L = layer; at(null, start);
        like = state(); now = {}; controls().forEach(function (e) { els[e.id] = e; });
        api.rewind(null); return window.sonicNeeds ? window.sonicNeeds(L) : null;   // a page with recordings to fetch
      },
      // back to how the synth was set when the recording started
      rewind: function (t) {
        Object.keys(L.s).forEach(function (id) { if (els[id]) at(t, function () { write(els[id], L.s[id]); }); });
        at(t, function () { apply(L.v); });
      },
      play: function (ev, t) {
        if (ev[1] === 's') return at(t, function () { apply(ev[2]); });
        if (ev[1] === 'c') return at(t, function () { if (els[ev[2]]) write(els[ev[2]], ev[3]); });
        var name = L.f[ev[1]], c = spec.calls && Object.prototype.hasOwnProperty.call(spec.calls, name) && spec.calls[name];
        if (!c) return;
        at(t, function () {
          seeded(ev[0], ev[1], function () {
            var a = Array.prototype.slice.call(ev, 2); if (c.load) a = c.load(a);
            if (c.time != null) { while (a.length < c.time) a.push(undefined); a.splice(c.time, 0, t); }
            window[name].apply(null, a);
          });
        });
      }
    };
    function ready() { setTimeout(function () { window.parent.SonicTape._ready(window.name, api); }, 0); }
    if (document.readyState === 'complete') ready(); else window.addEventListener('load', ready);
  }
  if (window.__sonicGuest) { guest(); return; }

  // ---------- deck: audio ----------
  var Shelf = window.SonicShelf, layers = [], tapeBpm = 0, ctx = null, out = null, busFor = {}, waiting = {}, nextId = 1;
  var tapeLen = 0, cursor = 0, playing = false, began = 0, timer = null, rec = null, sel = null, replaceAt = -1, busy = false, link = null;

  function hostBpm() { var e = $('bpmSlider'), v = e ? Number(e.value) : typeof bpm !== 'undefined' ? Number(bpm) : 112; return Math.max(20, Math.min(200, Math.round(v) || 112)); }
  // The tape goes round as one thing. A layer plays on the bars it was put on (sonic-shelf.js works out which).
  function lenOf(L) { return (L.b || 16) * 60 / (tapeBpm || hostBpm()); }
  function barSec() { return 240 / (tapeBpm || hostBpm()); }
  function tapeBars() { return Shelf.bars({ len: tapeLen, layers: layers }); }
  function spots(L) { return Shelf.spots(L, tapeBars()); }
  function loopLen() { return tapeBars() * barSec(); }
  function bars(beats) { return beats === 4 ? '1 bar' : beats / 4 + ' bars'; }
  function audio() {
    start();
    if (!ctx) {
      ctx = audioCtx; out = ctx.createGain(); out.gain.value = 0.85;
      // a tape from a stranger can't be louder than full scale
      var lim = ctx.createWaveShaper(); lim.curve = new Float32Array([-1, 0, 1]); out.connect(lim); lim.connect(ctx.sonicOut || ctx.destination);
    }
    return ctx.state === 'running' ? Promise.resolve() : Promise.race([ctx.resume(), new Promise(function (r) { setTimeout(r, 1500); })]);
  }
  function hush(on) { if (ctx && ctx.sonicGate) ctx.sonicGate.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.015); }
  function click(t, loud) {
    var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = loud ? 1500 : 1000;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(loud ? 0.2 : 0.07, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(ctx.sonicOut || ctx.destination); o.start(t); o.stop(t + 0.06); return o;
  }
  function lag() { return Math.min(0.25, ctx.outputLatency || ctx.baseLatency || 0); }   // you play along with what you hear, which is a little late

  // A hidden copy of a synth's page. Resolves to { api, bus, frame }.
  function openGuest(y) {
    var name = 'sonic-tape-' + nextId++, f = document.createElement('iframe'), bus = ctx.createGain();
    busFor[name] = { ctx: ctx, bus: bus };
    f.name = name; f.title = 'Tape layer'; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.className = 'st-frame';
    f.src = y + '.html';
    return new Promise(function (resolve, reject) {
      var to = setTimeout(function () { delete waiting[name]; f.remove(); reject(new Error('timeout')); }, 20000);
      waiting[name] = function (api) { clearTimeout(to); resolve({ api: api, bus: bus, gate: gateFor(bus), frame: f, name: name }); };
      document.body.appendChild(f);
    });
  }
  function gateFor(bus) { var g = ctx.createGain(); bus.connect(g); return g; }   // bus: muted or not. gate: shut while the layer waits for its next turn
  function closeGuest(L) { if (L.g) { try { L.g.bus.disconnect(); L.g.gate.disconnect(); } catch (e) {} if (L.g.frame) { L.g.frame.remove(); delete busFor[L.g.name]; } L.g = null; L.on = false; L.now = null; } L.getting = null; }
  function wire(L) {   // make sure a layer has something to play it with
    if (L.g) return Promise.resolve();
    if (L.audio) { var ab = ctx.createGain(); L.g = { bus: ab, gate: gateFor(ab) }; return Promise.resolve(); }
    return L.getting || (L.getting = openGuest(L.y).then(function (g) { if (!L.getting) { g.frame.remove(); return; } var w = g.api.load(L); if (!w) { L.g = g; return; } return Promise.race([w, new Promise(function (r) { setTimeout(r, 15000); })]).then(function () { if (L.getting) L.g = g; else g.frame.remove(); }); }, function () { L.getting = null; L.bad = true; }));
  }
  function wireAll() { return audio().then(function () { return Promise.all(layers.map(wire)); }); }

  // ---------- deck: playing ----------
  function on(L) { if (!L.on) { L.g.gate.connect(out); L.on = true; } }
  function off(L) { if (L.on) { try { L.g.gate.disconnect(out); } catch (e) {} L.on = false; } L.sleep = 0; }   // unplugged, a synth costs the phone nothing
  function cue(L, t) {   // be ready to play from t on
    L.at = t; L.now = null; L.fresh = true; if (!L.g) return; off(L); on(L);
    L.g.bus.gain.cancelScheduledValues(0); L.g.bus.gain.setValueAtTime(L.m ? 0 : 1, ctx.currentTime); L.g.gate.gain.cancelScheduledValues(0); L.g.gate.gain.setValueAtTime(1, ctx.currentTime);
  }
  function turnAt(L, t, inside) {   // -> { t, end }: its next turn from t on, or with inside, the one t is in the middle of
    var all = loopLen(), one = barSec(), sp = spots(L), n = Math.floor((t - began + 1e-4) / all), k, i;
    for (k = n; k < n + 2; k++) for (i = 0; i < sp.length; i++) {
      var a = began + k * all + sp[i] * one, end = Math.min(a + lenOf(L), began + k * all + (i + 1 < sp.length ? sp[i + 1] * one : all));
      if (inside ? a < t - 1e-4 && end > t + 1e-4 : a >= t - 1e-4) return { t: a, end: end, i: -1 };
    }
    return null;
  }
  function begin(L, x) { L.now = x; L.sleep = 0; on(L); L.g.gate.gain.cancelScheduledValues(x.t); L.g.gate.gain.setValueAtTime(1, Math.max(x.t, ctx.currentTime)); }
  function rest(L, t, next) {   // echoes get up to two beats to die away
    var gap = Math.min(next ? next.t - t : 9, 120 / tapeBpm), g = L.g.gate.gain, a = Math.max(t, ctx.currentTime);
    if (gap < 0.02) return; g.cancelScheduledValues(a); g.setValueAtTime(1, a + gap * 0.4); g.linearRampToValueAtTime(0, a + gap); L.sleep = a + gap + 5;
  }
  function join(L) {   // starting in the middle of a turn: set the knobs as they'd be by now, and leave out the notes that have gone
    L.fresh = false; var x = turnAt(L, L.at, true); if (!x || L.m) return;
    begin(L, x); if (L.audio) { x.i = L.e.length; return; }
    L.g.api.rewind(L.at); x.i = 0; while (x.i < L.e.length && x.t + L.e[x.i][0] / 1000 < L.at - 1e-3) { if (typeof L.e[x.i][1] !== 'number') L.g.api.play(L.e[x.i], L.at); x.i++; }
  }
  function feed() {
    var now = ctx.currentTime, to = now + AHEAD;
    layers.forEach(function (L) {
      if (!L.g || L.at == null) return; if (L.fresh) join(L);
      for (;;) {
        var x = L.now;
        if (!x) {
          x = L.m ? null : turnAt(L, L.at); if (L.m) L.at = Math.max(L.at, now);
          if (!x || x.t > to) { if (L.sleep && now > L.sleep) off(L); return; }
          begin(L, x);
        }
        var ev = x.i < 0 ? null : L.e[x.i], t = x.t + (ev ? ev[0] / 1000 : 0);
        if (x.i >= L.e.length || t >= x.end - 1e-4) {   // that turn is over
          if (x.end > to) return; L.at = x.end; L.now = null; var next = L.m ? null : turnAt(L, x.end);
          if (!next || next.t > x.end + 0.001) { if (!L.audio) L.g.api.rewind(Math.max(x.end, now)); rest(L, x.end, next); }
          continue;
        }
        if (t > to) return;
        x.i++;
        if (L.audio) { if (now - t < 0.3) { var s = L.src = ctx.createBufferSource(); s.buffer = L.audio; s.connect(L.g.bus); s.start(Math.max(t, now)); s.stop(Math.max(t, now) + x.end - x.t); } }
        else if (!ev) L.g.api.rewind(Math.max(t, now));
        else if (typeof ev[1] !== 'number' || now - t < 0.25) { L.g.api.play(ev, Math.max(t, now)); if (L.y === HERE && !L.m) light(L, ev, t - now); }   // after a stall, keep the knobs right but don't machine-gun the notes
      }
    });
  }
  // The arrangement changed while it plays. zero: when bar 0 is now. A turn that no longer belongs stops here.
  function shift(zero, t) {
    began = zero; var all = loopLen(), one = barSec();
    layers.forEach(function (L) {
      if (!L.g || !L.now) return; var at = Math.round((((L.now.t - began) % all + all) % all) / one) % tapeBars(); if (spots(L).indexOf(at) >= 0) return;
      L.now = null; L.at = t; if (!L.audio) L.g.api.rewind(t); rest(L, t, turnAt(L, t));
    });
  }
  function arrange(fn) {   // fn changes where layers play or how long the tape is
    var was = loopLen(); fn(); var all = loopLen(), now = ctx && ctx.currentTime;
    if (cursor >= tapeBars()) cursor = 0;
    if (playing && !rec) { shift(now - ((now - began) % was) % all, now); feed(); }
    var w = keep(); render(); if (w) say(w);
  }
  function mute(L) {
    arrange(function () { L.m = L.m ? 0 : 1; if (L.g) { L.g.bus.gain.setTargetAtTime(L.m ? 0 : 1, ctx.currentTime, 0.01); if (playing && !L.m && !L.now) cue(L, ctx.currentTime); } });
  }
  function light(L, ev, wait) {   // the pads on this page light up when its own layers play
    if (!spec.show || typeof ev[1] !== 'number') return;
    setTimeout(function () { if (playing && !L.m && !document.hidden) try { spec.show(L.f[ev[1]], ev.slice(2)); } catch (e) {} }, Math.max(0, wait * 1000));
  }
  function run(t0, bar) { playing = true; began = t0 - (bar || 0) * barSec(); layers.forEach(function (L) { cue(L, t0); }); clearInterval(timer); timer = setInterval(feed, 50); feed(); render(); draw(); }
  function stop() {
    playing = false; clearInterval(timer); timer = null;
    layers.forEach(function (L) { L.now = null; L.at = null; if (L.src) { try { L.src.stop(); } catch (e) {} L.src = null; } if (L.g) { L.g.bus.gain.cancelScheduledValues(0); L.g.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(function () { if (!playing && L.g) off(L); }, 200); } });
    render();
  }
  function play() {
    if (busy) return;
    if (!layers.length) { say('No layers yet. Record one, or load a tape.'); return; }
    var my = ++turn; busy = true; say('Getting the synths ready…');
    if (!peek && $('bpmSlider')) write($('bpmSlider'), tapeBpm);
    wireAll().then(function () {
      if (my !== turn) return; busy = false;
      if (!layers.length) return;
      if (ctx.state !== 'running') { say('Tap Play again to start the sound.'); return; }
      var t0 = ctx.currentTime + 0.12; if (cursor >= tapeBars()) cursor = 0; run(t0, peek ? 0 : cursor);
      if (spec.clock && core.isPlaying() && core.state.bpm === tapeBpm) { core.stop(); core.play(t0); }   // the page is going too: put it in step
      var bad = layers.filter(function (L) { return L.bad && !L.g; }).length;
      say(bad ? bad + (bad === 1 ? ' layer' : ' layers') + ' could not open. Check your connection and tap Play again.' : 'Playing ' + layers.filter(function (L) { return !L.m; }).length + ' of ' + layers.length + ' at ' + tapeBpm + ' BPM');
    }, function () { if (my !== turn) return; busy = false; say('Could not start the sound. Try again.'); });
  }
  // Play in the list: another tape has the deck for a moment, and the open one is put back afterwards
  var peek = null, turn = 0;
  function listen(id) {
    if (rec || (busy && !peek)) return;
    var was = heard(); if (was === id) { if (peek) unpeek(); else stop(); return; }
    if (peek) unpeek(); if (cur && !visit && cur.id === id) { play(); return; }
    var r = Shelf.get(id), t = r && clean(r.tape); if (!t) { say('That tape would not open.'); return; }
    if (playing) stop(); peek = { id: id, layers: layers, bpm: tapeBpm, len: tapeLen }; layers = t.layers; tapeBpm = t.bpm; tapeLen = t.len; play(); tapes.draw('p' + id);
  }
  function unpeek() { if (!peek) return; turn++; busy = false; if (playing) stop(); layers.forEach(closeGuest); layers = peek.layers; tapeBpm = peek.bpm; tapeLen = peek.len; peek = null; render(); }
  function heard() { return peek ? peek.id : playing && cur && !visit ? cur.id : ''; }

  // ---------- deck: recording ----------
  var inside = 0;
  function put(ev) { if (rec.e.length < MAX_EVENTS) rec.e.push(ev); }
  function tapeMs(t, early) { var x = t - rec.t0; return x > -0.12 && x < 0 && early ? 0 : Math.round(x * 1000); }
  function snap(ms) {   // to the nearest 16th. The very end belongs to the start.
    if (!rec.snap || ms < 0) return ms; var q = 15000 / tapeBpm, x = Math.round(Math.round(ms / q) * q); return x >= rec.ms - 1 ? 0 : x;
  }
  function byHand(c) { return c.hand || !(c.auto || c.time != null); }
  function snaps() {   // is there anything on this synth for it to move?
    return !!(spec.snaps || spec.gate || Object.keys(spec.calls || {}).some(function (k) { var c = spec.calls[k]; return byHand(c) && c.free !== true; }));
  }
  function jot(c, a, ms, i) {   // the same sound as MIDI notes
    try { seeded(ms, i, function () { c.notes(a).forEach(function (x) { if (x.n != null) rec.n.push([ms + Math.round((x.late || 0) * 1000), Math.round(x.n), Math.max(1, Math.min(127, Math.round(x.v * 127))), Math.max(20, Math.round(x.len * 1000)), x.drum ? 1 : 0].concat(x.p == null || x.drum ? [] : [x.p])); }); }); } catch (e) {}
  }
  // The event just recorded, for a page that only knows a note's length when the finger comes off: (which argument, its value, seconds)
  var latest = null;
  function note() { var x = rec && latest; latest = null; return x ? function (k, v, secs) { x.e[2 + k] = round(v); x.n.forEach(function (n) { n[3] = Math.round(secs * 1000); }); } : null; }
  function wrap(name, c) {
    var real = window[name];
    if (typeof real !== 'function') { console.warn('tape: no function ' + name); return; }
    window[name] = function () {
      if (!rec || inside) return real.apply(this, arguments);
      var a = Array.prototype.slice.call(arguments), hand = byHand(c), t = c.time != null ? a[c.time] - (hand ? lag() : 0) : ctx.currentTime - (hand ? lag() : 0);
      if (c.time != null) a.splice(c.time, 1);
      a = (c.save ? c.save(a) : a).map(round); while (a.length && a[a.length - 1] === undefined) a.pop();
      var ms = tapeMs(t, true), i = rec.f.indexOf(name), self = this, args = arguments;
      if (ms < 0 || ms >= rec.ms - 12) { inside++; try { return real.apply(self, args); } finally { inside--; } }
      if (hand && !(typeof c.free === 'function' ? c.free() : c.free)) ms = snap(ms);
      if (i < 0) i = rec.f.push(name) - 1;
      var e = [ms, i].concat(a), n0 = rec.n.length; put(e);
      jot(c, a, ms, i); latest = { e: e, n: rec.n.slice(n0) };
      inside++; try { return seeded(ms, i, function () { return real.apply(self, args); }); } finally { inside--; }
    };
  }
  // A sound someone just made on a sonic-core.js synth. Returns the event; the page fills in its length when the note ends.
  function live(ev, ago) {
    if (!rec) { hush(false); return null; }
    if (spec.noHits) return null;
    var ms = tapeMs(ctx.currentTime - (ago < 0 ? 0 : lag()) - ago, true); if (ms < 0 || ms >= rec.ms - 12 || rec.hits.length >= MAX_EVENTS) return null;
    if (ago >= 0) ms = snap(ms);
    var abs = core.nowAbs(), b = ev.b == null ? 24 : ev.b, h = { a: ev.a }, hit = { ms: ms, voice: ev.voice == null ? core.voice : ev.voice, h: h, abs: abs == null ? undefined : Math.round(abs), done: false };
    if (ago < 0 && abs != null) hit.abs = Math.round(abs - ago / core.stepDur());   // scheduled ahead: the step it sounds on
    Object.defineProperty(h, 'b', { get: function () { return b; }, set: function (v) { b = v; hit.done = true; } });
    if (rec.snap && ago >= 0) for (var i = rec.hits.length - 1; i >= 0; i--) {   // two taps that landed on the same 16th are one note
      var o = rec.hits[i]; if (o.ms === ms && o.voice === hit.voice && o.h.a === h.a) { if (!spec.len) { o.h.b = Math.max(o.h.b, b); return o.h; } rec.hits.splice(i, 1); break; }
    }
    rec.hits.push(hit); return h;
  }
  function settle() {   // the live sounds, now that their lengths are known
    var c = spec.calls && spec.calls.sonicPlay; if (!c || !rec.hits.length) return;
    var i = rec.f.indexOf('sonicPlay'); if (i < 0) i = rec.f.push('sonicPlay') - 1;
    rec.hits.forEach(function (x) {
      var b = x.h.b;
      if (spec.len && !x.done) { var n = Math.max(1, Math.round((rec.ms - x.ms) / 1000 / core.stepDur())); b = spec.len === 'low' ? (b & 240) | (Math.min(16, n) - 1) : n; }   // still held at the end
      var a = [x.voice, x.h.a, b, 0, x.abs]; if (a[4] === undefined) a.pop();
      put([x.ms, i].concat(a)); jot(c, a, x.ms, i);
    });
  }
  function tones(ms) {   // held notes for the MIDI file
    if (!spec.tones) return;
    var on = {}; try { spec.tones().forEach(function (n) { if (n != null && isFinite(n)) on[Math.round(n)] = 1; }); } catch (e) {}
    Object.keys(rec.held).forEach(function (n) { if (!on[n]) { rec.n.push([rec.held[n], +n, 96, Math.max(30, ms - rec.held[n]), 0].concat(spec.programs ? [spec.programs[core.voice]] : [])); delete rec.held[n]; } });
    Object.keys(on).forEach(function (n) { if (!(n in rec.held)) rec.held[n] = ms; });
  }
  function sample() {
    var x = ctx.currentTime - rec.t0;
    if (x < 0) return;
    if (!rec.v) {
      rec.v = rec.last = state(); rec.s = {}; controls().forEach(function (e) { rec.s[e.id] = read(e); });
      if (spec.first) spec.first().forEach(function (c) { var i = rec.f.indexOf(c[0]); if (i < 0) i = rec.f.push(c[0]) - 1; put([0, i].concat(c.slice(1).map(round))); });
      tones(0); return;
    }
    var ms = Math.max(0, tapeMs(ctx.currentTime - lag(), true)), s = state(), d = {}, any = false;
    if (ms >= rec.ms) return;
    Object.keys(rec.moved).forEach(function (id) { put([ms, 'c', id, rec.moved[id]]); }); rec.moved = {};
    Object.keys(s).forEach(function (k) { if (!same(s[k], rec.last[k])) { d[k] = s[k]; any = true; } });
    if (any) {
      if (rec.snap && spec.gate) {   // a held note starting or stopping goes to the beat; the rest stays where it was
        var g = {}, gated = false; spec.gate.forEach(function (k) { if (k in d) { g[k] = d[k]; delete d[k]; gated = true; } });
        if (gated) { var q = 15000 / tapeBpm, to = Math.max(Math.round(ms / q) * q, rec.gate == null ? 0 : rec.gate + q); if (to < rec.ms - 1) { rec.gate = to; put([Math.round(to), 's', g]); ms = Math.round(to); } else put([ms, 's', g]); }
      }
      if (Object.keys(d).length) put([Math.min(ms, Math.round(rec.ms) - 1), 's', d]);
      rec.last = s;
    }
    tones(ms);
  }
  ['input', 'change'].forEach(function (type) {
    document.addEventListener(type, function (e) { if (rec && rec.v && e.target && e.target.id && controls().indexOf(e.target) >= 0) rec.moved[e.target.id] = read(e.target); }, true);
  });
  function press(on, at) { var r = spec.run; if (on ? r.start : r.stop) (on ? r.start : r.stop)(at); else $(r.btn).click(); }
  function running() { return !!(spec.run && spec.run.on()); }

  function record() {
    if (rec) { cancelRec('Stopped. That take was not kept.'); return; }
    if (location.protocol === 'file:') { say('Recording only works on the website: sonic-suite.fly.dev'); return; }   // a page opened from disk may not talk to its layers
    if (busy) return;
    if (layers.length >= MAX_LAYERS && replaceAt < 0) { say('A tape holds ' + MAX_LAYERS + ' layers. Remove one to add another.'); return; }
    if ((!cur || visit) && Shelf.count() >= Shelf.MAX) { say(Shelf.full()); return; }
    Shelf.undo(); busy = true; if (playing) stop();
    if (!layers.length) tapeBpm = hostBpm(); else if ($('bpmSlider')) write($('bpmSlider'), tapeBpm);   // what you add is in time
    var beats = +$('tdBars').value * 4; if (cursor && !before) hold();
    say('Getting ready…');
    var next = { y: HERE, m: 0, b: beats, e: [] }, bar = before ? (before.p ? before.p[0] || 0 : 0) : cursor;
    if (tapeLen && beats / 4 > tapeLen) tapeLen = LENGTHS.filter(function (n) { return n >= beats / 4; })[0];
    if (tapeLen) bar = Math.max(0, Math.min(bar, tapeLen - beats / 4));   // it has to fit before the end
    if (before ? before.p : bar) next.p = before ? before.p : [bar];
    audio().then(function () { return Promise.all([openGuest(HERE)].concat(layers.map(wire))); }).then(function (r) {
      busy = false;
      if (ctx.state !== 'running') { r[0].frame.remove(); putBack(); say('Tap Record again to start the sound.'); return; }
      var beat = 60 / tapeBpm, t0 = ctx.currentTime + 0.15 + 4 * beat, i, go = spec.run && spec.run.auto; if (typeof go === 'function') go = go();
      hush(false);
      latest = null;
      rec = { t0: t0, bar: bar, go: go, beats: beats, snap: snapOn() && snaps(), ms: lenOf(next) * 1000, e: [], n: [], f: [], held: {}, hits: [], moved: {}, v: null, guest: r[0], clicks: [], timers: [] };
      for (i = 0; i < 4; i++) rec.clicks.push(click(t0 - (4 - i) * beat, true));
      if (!layers.some(function (L) { return !L.m; }) && !go) for (i = 0; i < beats; i++) rec.clicks.push(click(t0 + i * beat, false));   // nothing to play along with yet
      if (go) {   // machines start themselves on the first beat
        if (running()) press();
        var lead = spec.run.lead ? spec.run.lead() : 0;
        rec.timers.push(setTimeout(function () { if (spec.run.reset) spec.run.reset(); if (!running()) press(true, t0); if (spec.run.reset) spec.run.reset(); }, (t0 - lead - ctx.currentTime) * 1000));
      }
      if (layers.length) run(t0, bar);
      rec.tick = setInterval(function () {
        var x = ctx.currentTime - t0;
        sample();
        var lab = x < 0 ? '⏹ In ' + Math.min(4, Math.ceil(-x / beat)) : '⏹ Bar ' + Math.min(beats / 4, 1 + Math.floor(x / beat / 4)) + '/' + beats / 4; if ($('tdRecBtn').textContent !== lab) $('tdRecBtn').textContent = lab;
        if (x * 1000 >= rec.ms) finish(next);
      }, SAMPLE_MS);
      say('Four clicks, then play for ' + bars(beats) + (bar ? ', from bar ' + (bar + 1) : '')); render(); draw();
    }, function () { busy = false; putBack(); say('Could not get ready. Check your connection and try again.'); });
  }
  function endRec() { var r = rec; clearInterval(r.tick); r.timers.forEach(clearTimeout); rec = null; return r; }
  var before = null;   // the take a redo is replacing. It comes back if nothing replaces it.
  function putBack() { if (before) layers.splice(Math.min(Math.max(replaceAt, 0), layers.length), 0, before); before = null; replaceAt = -1; render(); }
  function cancelRec(msg) {
    var r = endRec(); r.clicks.forEach(function (o) { try { o.stop(); } catch (e) {} }); r.guest.frame.remove(); putBack();
    if (r.go && running()) press();
    if (playing) stop(); say(msg); render();
  }
  function finish(L) {
    settle(); tones(Math.round(rec.ms));
    Object.keys(rec.held).forEach(function (n) { rec.n.push([rec.held[n], +n, 96, Math.max(30, Math.round(rec.ms) - rec.held[n]), 0].concat(spec.programs ? [spec.programs[core.voice]] : [])); });
    var r = endRec(), quiet = !r.n.length && !r.e.length, warn = spec.warn ? spec.warn() : '';
    if (spec.clock) spec.went = !!r.go;
    if (running()) press();   // the tape takes over from here
    if (spec.clock && core.afterTake) core.afterTake();
    if (quiet) { r.guest.frame.remove(); putBack(); say('Nothing played that time. Tap Record and have another go.'); render(); return; }
    hush(true);
    L.s = r.s; L.v = r.v; L.f = r.f; L.n = r.n.sort(function (a, b) { return a[0] - b[0]; });
    L.e = r.e.map(function (e, i) { return [e, i]; }).sort(function (a, b) { return a[0][0] - b[0][0] || a[1] - b[1]; }).map(function (x) { return x[0]; });
    L.g = r.guest; L.g.api.load(L);
    var was = loopLen();
    if (replaceAt >= 0) layers.splice(Math.min(replaceAt, layers.length), 0, L); else layers.push(L);
    replaceAt = -1; before = null; sel = L;
    var t0 = r.t0 + r.ms / 1000;
    var next = (r.bar + r.beats / 4) % tapeBars();
    if (playing) { cue(L, t0); if (Math.abs(was - loopLen()) > 1e-6) shift(t0 - next * barSec(), t0); feed(); } else run(t0, next);
    warn = keep(true) || warn; render(); if (window.SonicLog) window.SonicLog.note('record');
    say(warn || 'Got it. Layer ' + (layers.indexOf(L) + 1) + ' is on the tape. ' + (tapeBars() > r.beats / 4 ? 'Tap its bars to choose when it plays.' : 'For a longer tune, change Loop to 8 or 16.'));
  }

  // ---------- tapes in and out ----------
  function data(L) { var o = { y: L.y, m: L.m ? 1 : 0, b: L.b || 16, s: L.s, v: L.v, f: L.f, e: L.e, n: L.n }; if (L.p) o.p = L.p; return o; }
  function tape() { var t = { v: 2, bpm: tapeBpm, beats: 16, layers: layers.filter(function (L) { return !L.audio; }).map(data) }; if (tapeLen) t.len = tapeLen; if (title) t.name = title; return t; }
  // What it's called, and the tape it was built on (its id), if somebody sent one
  var title = '', from = '', by = '';
  // cur: its place in My tapes, or null before the first layer. visit: somebody else's, playing here but not ours yet.
  var cur = null, visit = false, tapes = null;
  function tidyName(n) { return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim() : ''; }
  function setName(n) { n = tidyName(n); if (n === title) return; title = n; var w = keep(); render(); if (w) say(w); }
  function num(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
  function plain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function clean(t) {   // a tape we didn't make -> one we can trust the shape of, or null
    if (!plain(t) || t.v !== 2 || !num(t.bpm, 20, 220) || t.beats !== 16 || !Array.isArray(t.layers)) return null;
    var ls = t.layers.slice(0, MAX_LAYERS).filter(function (L) { return plain(L) && typeof L.y === 'string' && Object.prototype.hasOwnProperty.call(SYN, L.y) && Array.isArray(L.e) && Array.isArray(L.n) && Array.isArray(L.f); }).map(function (L) {
      var b = num(L.b, 4, 64) && L.b % 4 === 0 ? L.b : 16, p = Array.isArray(L.p) ? L.p.filter(function (x, i) { return num(x, 0, 15) && x % 1 === 0 && L.p.indexOf(x) === i; }).sort(function (a, c) { return a - c; }) : undefined, ms = b * 60000 / t.bpm;
      return {
        y: L.y, m: L.m ? 1 : 0, b: b, p: p, s: plain(L.s) ? L.s : {}, v: plain(L.v) ? L.v : {}, f: L.f.slice(0, 16).map(String),
        e: L.e.slice(0, MAX_EVENTS).filter(function (e) {
          return Array.isArray(e) && e.length < 12 && num(e[0], 0, ms) && (e[1] === 's' ? plain(e[2]) : e[1] === 'c' ? typeof e[2] === 'string' : num(e[1], 0, 15) &&
            e.slice(2).every(function (x) { return x === null || num(x, -1e6, 1e6) || typeof x === 'boolean' || (typeof x === 'string' && x.length < 24); }));
        }).map(function (e) { return e.map(function (x) { return x === null ? undefined : x; }); }).sort(function (a, b) { return a[0] - b[0]; }),
        n: L.n.slice(0, MAX_EVENTS).filter(function (n) { return Array.isArray(n) && num(n[0], 0, ms + 2000) && num(n[1], 0, 127) && num(n[2], 0, 127) && num(n[3], 0, 60000) && (n[5] == null || num(n[5], 0, 127)); })
      };
    });
    return ls.length ? { bpm: t.bpm, len: LENGTHS.indexOf(t.len) >= 0 ? t.len : 0, layers: ls, name: tidyName(t.name) } : null;
  }
  // Saves the open tape. ours: this makes a visitor ours (a new layer, or it was sent on). -> '' or what went wrong, in words
  function keep(ours) {
    link = null; if (peek) return '';
    var t = tape();
    if (!t.layers.length) { if (layers.length) return ''; if (visit) Shelf.visit(null); else if (cur) Shelf.del(cur.id); Shelf.open(''); cur = null; visit = false; title = from = by = ''; return ''; }
    if (visit && !ours) { Shelf.visit({ from: from, by: by, tape: t }); return ''; }
    var c = visit || !cur ? { id: Shelf.newId(), rev: '', made: Date.now() } : cur;
    c.tape = t; c.from = from; c.by = by; if (c.sent) c.chg = 1;
    var r = Shelf.save(c); if (r === 'full') return Shelf.full(); if (r === 'no') return Shelf.NOROOM;
    if (visit) Shelf.visit(null); cur = c; visit = false; title = t.name || ''; Shelf.open(c.id);
    return r === 'split' ? 'This tape was changed somewhere else too, so this one is now “' + title + '”.' : '';
  }
  function place(t, o) {   // into the deck. Its synths load when they're needed.
    if (playing) stop(); layers.forEach(closeGuest); Shelf.undo();
    layers = t ? t.layers : []; if (t) tapeBpm = t.bpm; tapeLen = t && t.len || 0; cursor = 0; sel = null; link = null; title = t && t.name || ''; from = o.from || ''; by = o.by || ''; cur = o.rec || null; visit = !!o.visit;
    render();
  }
  function ready() { var b = $('bpmSlider'); if (b) write(b, tapeBpm); audio(); layers.forEach(wire); }   // so what you add is in time, and Play is quick
  function useTape(t, msg, o) {   // from a file or a link
    if (!t) { say('That tape would not open.'); return false; }
    place(t, o || {}); var w = '';
    if (visit) { Shelf.visit({ from: from, by: by, tape: tape() }); Shelf.open('visit'); } else w = keep(true);
    render(); say(w || msg); ready(); return true;
  }
  function called() { return title || (cur ? Shelf.label(cur) : visit ? 'Tape from ' + (by || 'a cousin') : 'New tape'); }
  function follow() {   // the open tape comes along to this synth
    var id = Shelf.open(), v = id === 'visit' ? Shelf.visit() : null, r = v ? null : Shelf.get(id), t = clean((v || r || {}).tape);
    if (!t) { if (layers.length || cur) place(null, {}); return false; }
    if (!Shelf.can(HERE, t)) {   // you can play this synth, but not add it to that tape yet
      if (layers.length || cur) place(null, {}); say('You can’t add ' + SYN[HERE].label + ' to “' + (v ? t.name || 'that tape' : Shelf.label(r)) + '” yet. Record here to start a new tape. Once you’ve sent it to somebody, you can add ' + SYN[HERE].label + ' to any tape.'); return true;
    }
    place(t, v ? { from: v.from, by: v.by, visit: true } : { from: r.from, by: r.by, rec: r });
    say('“' + called() + '” is open. ' + (layers.length < MAX_LAYERS ? 'Record adds layer ' + (layers.length + 1) + ', or tap + New.' : 'It’s full. Tap + New to start another.')); return true;
  }
  function openTape(id, how) {
    var o = Shelf.get(id); if (o && !Shelf.can(HERE, o.tape)) { Shelf.go(id, how); return false; }   // not on this synth: go to one it was made on
    Shelf.open(id); if (!follow()) { say('That tape would not open.'); return false; } ready(); return true; }
  function newTape() {
    if (rec || busy) return; var was = cur && !visit ? '“' + called() + '” is in My tapes. ' : '';
    place(null, {}); Shelf.open(''); say(was + 'Tap Record to start a new tape.');
  }
  function away() {   // another tab, or Back to this page: the tape may have moved on since
    if (rec || busy || playing || peek || document.querySelector('.sf-sheet,.sx-menu')) return;
    var id = Shelf.open(), r = cur && Shelf.get(cur.id); if (id !== (visit ? 'visit' : cur ? cur.id : '') || (cur && (!r || r.rev !== cur.rev))) { if (!follow()) say('Tap Record to start a tape.'); }
  }
  function remove(i) {
    var L = layers[i], was = { cur: cur, visit: visit, title: title, from: from, by: by, len: tapeLen }; if (sel === L) sel = null; closeGuest(L); arrange(function () { layers.splice(i, 1); }); if (!layers.length) { if (playing) stop(); tapeLen = 0; render(); }
    Shelf.undo('Removed ' + name(L), function () {
      if (rec || busy) return; if (playing) stop(); if (!layers.length) { cur = was.cur; visit = was.visit; title = was.title; from = was.from; by = was.by; tapeLen = was.len; if (visit) Shelf.open('visit'); }
      layers.splice(Math.min(i, layers.length), 0, L); var w = keep(); render(); say(w || name(L) + ' is back.');
    });
  }
  function myTapes() {
    if (rec || busy) return;
    tapes = Shelf.sheet({
      open: function () { return cur && !visit ? cur.id : ''; }, playing: heard, play: listen, fresh: newTape,
      go: function (id) { tapes.shut(); openTape(id); }, send: function (id) { tapes.shut(); if ((cur && !visit && cur.id === id) || openTape(id, 'send')) share(); },
      renamed: function (id, n) { if (cur && cur.id === id && !peek) setName(n); else { var r = Shelf.get(id); if (!r) return; if (n) r.tape.name = n; else delete r.tape.name; if (r.sent) r.chg = 1; Shelf.save(r); } if (cur && cur.id === id && peek) { cur = Shelf.get(id); title = n; } },
      gone: function (id) { if (peek) unpeek(); if (cur && !visit && cur.id === id) place(null, {}); }, back: function (r, was) { if (was && !layers.length) follow(); else render(); }, change: render, copied: render,
      shut: function () { unpeek(); tapes = null; render(); }
    });
  }
  function plural(n) { return n + (n === 1 ? ' layer' : ' layers'); }

  function song() {
    var q = 60000 / tapeBpm / 4, tracks = [];
    layers.forEach(function (L, i) {
      if (L.audio || L.m) return;
      var s = SYN[L.y], sp = spots(L), by = {}, d = { name: (i + 1) + ' ' + s.label + ' drums', drum: true, notes: [] };
      L.n.forEach(function (x) {
        var p = x[5] == null ? s.program : Math.round(x[5]), t = x[4] ? d : by[p] || (by[p] = { name: (i + 1) + ' ' + s.label, program: p, notes: [] });
        sp.forEach(function (b, k) { var at = b * 16 + x[0] / q; if (at < (k + 1 < sp.length ? sp[k + 1] : tapeBars()) * 16) t.notes.push({ at: at, n: x[1], v: x[2] / 127, len: x[3] / q }); });
      });
      Object.keys(by).forEach(function (p) { tracks.push(by[p]); }); tracks.push(d);
    });
    return { bpm: tapeBpm, tracks: tracks, data: JSON.stringify(tape()) };
  }
  function fileName(ext) { var n = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return (n || 'sonic-tape-' + plural(layers.length).replace(' ', '-')) + '-' + tapeBpm + 'bpm' + ext; }
  function saveMidi() { return window.SonicExport.saveMidi(song(), fileName('.mid')).then(function (r) { if (r !== 'cancelled') say('Saved. To open it here again, use Load a tape in the ⋯ menu.'); }); }

  function needTape() {
    if (rec || busy) return false;
    if (!layers.length) { say('Record a layer first.'); return false; }
    return true;
  }
  function needNotes() {
    if (!needTape()) return false;
    if (layers.every(function (L) { return L.audio; })) { say('This is an older tape made of sound recordings. Save them from the ⋯ menu.'); return false; }
    return true;
  }
  function script(src, ok) { return ok() ? Promise.resolve() : new Promise(function (r) { var s = document.createElement('script'); s.src = src; s.onload = s.onerror = function () { r(); }; document.head.appendChild(s); }); }

  // -> url, 'card' (the server wants a card code first) or null
  function upload(by) {
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 10000), card = window.SonicCard;
    return fetch('/api/tapes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, card ? card.auth() : {}), body: JSON.stringify({ kind: 'notes', synth: HERE + '.html', by: by || undefined, from: from || undefined, tape: tape() }), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(to); if (r.status === 401 && card) { card.forget(); return 'card'; } if (r.status === 400 && by) return r.json().then(function (j) { return j.error === 'bad_name' ? 'name' : null; }); return r.ok ? r.json() : null; })
      .then(function (j) { if (j === 'card' || j === 'name') return j; if (!j || !j.url) return null; if (card) card.remember(j, HERE + '.html'); if (window.SonicLog) { window.SonicLog.sent(j.url); Shelf.gain([HERE].concat(layers.map(function (L) { return L.y; }))); window.SonicLog.won(j.prizes); } return j.url; })
      .catch(function () { clearTimeout(to); return null; });
  }
  function share() {
    if (!layers.length && !rec && !busy) {
      window.SonicExport.menu('Nothing on the tape yet', [['● Record now', record, 'Play for ' + bars($('tdBars').value * 4) + '. Then tap Send again to get a QR code, a link or a sound file.']]); return;
    }
    if (!needNotes()) return;
    if (link) { offer(link, linkBy); return; }
    if (!window.fetch || !/^https?:$/.test(location.protocol)) { noLink(); return; }
    window.SonicExport.who(send, '', NAMING);
  }
  function send(by) {
    var sent = tape(), btn = $('tdShareBtn'); btn.disabled = true; say('Making a link…');
    script('sonic-card.js', function () { return window.SonicCard; }).then(function () { return by && window.SonicCard && !window.SonicCard.get() ? window.SonicCard.ask('To send a tape as a link, type the code printed on your Sonic card. You only do this once on this phone.') : true; })
      .then(function (ok) { return ok ? upload(by) : 'no'; }).then(function (u) {
      if (u !== 'card' || !window.SonicCard) return u;
      say('Links need a Sonic card.');
      return window.SonicCard.ask('To send a tape as a link, type the code printed on your Sonic card. You only do this once on this phone.').then(function (ok) { return ok ? upload(by) : 'no'; });
    }).then(function (u) {
      btn.disabled = false;
      if (u === 'name') { say(''); window.SonicExport.who(send, 'Pick different letters.', NAMING); return; }
      if (u && u !== 'card' && u !== 'no') { if (same(sent, tape())) { var w = wentOut(u); link = u; linkBy = by; } say('Link ready' + (layers.some(function (L) { return L.audio; }) ? '. Older sound recordings were left out.' : '.') + (w ? ' ' + w : '')); offer(u, by); } else noLink(u === 'no');
    });
  }
  function wentOut(u) {   // sending somebody's tape on is what makes it one of yours
    var w = visit || !cur ? keep(true) : ''; if (w || !cur) return w;
    cur.sent = Date.now(); cur.chg = 0; cur.links = (cur.links || []).concat(u.split('/').pop()).slice(-10); Shelf.save(cur); render(); return '';
  }
  function noLink(chose) {
    sheet(chose ? 'Send it as a file' : 'No link this time', chose ? 'No card needed. Your friend opens it from the ⋯ menu on any synth here.' : 'The server didn’t answer. You can send the tape as a small file instead, and your friend opens it from the ⋯ menu.', [['Send the file', saveMidi]].concat(SOUND));
    say('');
  }
  var linkBy = '', NAMING = { get: function () { return title; }, set: setName };
  var SOUND = [['🎵 Sound as .mp3', function () { bounce('mp3'); }], ['🎵 Sound as .wav', function () { bounce('wav'); }]];
  function offer(url, by) { window.SonicExport.share({ more: ['Or send just the sound:', SOUND], url: url, title: 'Sonic Suite tape', by: by || '', text: (by || 'I') + ' made a tape' + (title ? ' called “' + title + '”' : '') + '. Add a layer!' }); }

  // ---------- big sound files ----------
  function moreMenu() {   // the … button
    if (rec || busy) return;
    var n = layers.filter(function (L) { return !L.m; }).length, notes = layers.some(function (L) { return !L.audio; }), b = [];
    var secs = Math.round(loopLen() + runUp() * barSec()) + 1, wait = n ? ' Takes ' + secs + ' seconds to make.' : '', first = function (f) { return function () { if (!layers.length) say('Record a layer first.'); else if (!n) say('Every layer is muted.'); else f(); }; };
    b.push(['Sound as .mp3', first(function () { bounce('mp3'); }), 'The whole tape as one file. It plays in Messages, Mail and everywhere else.' + wait]);
    b.push(['Sound as .wav', first(function () { bounce('wav'); }), 'The same thing in full quality. A bigger file.' + wait]);
    b.push(['Each layer as its own .wav', first(function () { bounce('layers'); }), 'For GarageBand or Ableton. Every file is exactly ' + (n ? bars(tapeBars() * 4) : 'as') + ' long' + (n ? '' : ' as the tape') + '.']);
    if (notes) b.push(['Tape as a MIDI file (.mid)', saveMidi, 'Small. Load it here and it sounds the same. GarageBand and Ableton read the notes and play them on their own instruments.']);
    if (snaps()) b.push([(snapOn() ? '✓ ' : '') + 'Snap to the beat', flipSnap, snapOn() ? 'On. Your taps are moved onto the beat as you record. Tap to turn it off.' : 'Off. Your taps stay exactly where you played them. Tap to turn it on.']);
    b.push(['Load a tape', function () { $('tdLoadInput').click(); }, 'Open a tape file somebody sent you.']);
    window.SonicExport.more(b, n ? (notes ? 'midi' : 'wav') : '');
  }
  // One stereo file: the loop goes round until there are at least 20 seconds of it, then fades
  function mix(all, len, rate) {
    var times = Math.max(1, Math.ceil(20 * rate / len)), n = times * len, fade = Math.min(len / 2, 1.5 * rate) | 0, out = [new Float32Array(n), new Float32Array(n)], peak = 0, i, c;
    all.forEach(function (o, k) { for (i = 0; i < len; i++) out[k % 2][i] += o[i]; });
    for (c = 0; c < 2; c++) for (i = 0; i < len; i++) { var x = Math.abs(out[c][i]); if (x > peak) peak = x; }
    var g = peak > 0.001 ? Math.min(4, 0.9 / peak) : 1;
    for (c = 0; c < 2; c++) { for (i = 0; i < len; i++) out[c][i] *= g; for (i = 1; i < times; i++) out[c].copyWithin(i * len, 0, len); for (i = 0; i < fade; i++) out[c][n - 1 - i] *= i / fade; }
    return out;
  }
  function sound(kind, chs, rate) {   // -> { name, bytes, type }
    var S = window.SonicExport, file = function (ext, type, bytes) { return { name: fileName(ext), type: type, bytes: bytes }; }, wav = function () { return file('.wav', 'audio/wav', S.wav(chs, rate)); };
    return kind === 'wav' ? Promise.resolve(wav()) : S.mp3(chs, rate, function (p) { say('Making the mp3… ' + Math.round(p * 100) + '%'); }).then(function (u) { return file('.mp3', 'audio/mpeg', u); }, wav);
  }
  function runUp() { return tapeBars() > 4 ? 2 : tapeBars(); }   // bars played first, so echoes from the end carry over to the start
  // A tape as plain stereo sound, for a page that wants to play it whole (Wave Bench puts them on pads).
  // It's made in real time, but silently. tick(text) says how far along it is. -> { chs, rate, bpm, bars, name }
  function toSound(t, tick) {
    t = clean(t); if (!t) return Promise.reject(new Error('That tape would not open.')); if (rec || busy || peek) return Promise.reject(new Error('The tape deck is busy. Try again in a moment.'));
    return new Promise(function (ok, no) {
      if (playing) stop(); peek = { id: '', layers: layers, bpm: tapeBpm, len: tapeLen }; layers = t.layers; tapeBpm = t.bpm; tapeLen = t.len; var n = tapeBars(), said = say, up = window.sonicStayUp; window.sonicStayUp = true; say = tick || function () {};
      var end = function () { say = said; window.sonicStayUp = up; if (out) out.gain.value = 0.85; unpeek(); };
      audio().then(function () { out.gain.value = 0; bounce('raw', function (chs, m) { end(); if (chs) ok({ chs: chs, rate: ctx.sampleRate, bpm: t.bpm, bars: n, name: t.name }); else no(new Error(m)); }); }, function () { end(); no(new Error('The sound had not started. Try that again.')); });
    });
  }
  function bounce(kind, got) {
    if (busy) return; if (playing) stop();
    busy = true; say('Getting the synths ready…');
    var off = function (m) { busy = false; if (got) got(null, m); else say(m); };
    wireAll().then(function () {
      var ls = layers.filter(function (L) { return !L.m && L.g; }); if (!ls.length || ctx.state !== 'running') return off(ls.length ? 'The sound had not started. Try that again.' : 'Every layer is muted.');
      var rate = ctx.sampleRate, len = Math.round(loopLen() * rate), split = kind === 'layers', chans = (split ? ls.length * 2 : 2) + 1, have = 0, start = -1, pre = Math.round(runUp() * barSec() * rate), all = [], live = true;
      if ((chans - 1) * len * 4 > 130e6) return off('That is too much sound for a phone to hold at once. Mute some layers, save, then do the others.');
      for (var z = 0; z < chans - 1; z++) all.push(new Float32Array(len));
      var merge = ctx.createChannelMerger(chans), sp = ctx.createScriptProcessor(16384, chans, 1), mark = ctx.createConstantSource(), splits = [], t0 = ctx.currentTime + 0.5;
      ls.forEach(function (L, i) { var s = ctx.createChannelSplitter(2), st = ctx.createGain(); st.channelCount = 2; st.channelCountMode = 'explicit'; L.tap = st; st.connect(s); s.connect(merge, 0, split ? i * 2 : 0); s.connect(merge, 1, split ? i * 2 + 1 : 1); splits.push(st); });
      // the last channel jumps to 1 on the first beat, so every layer is cut on the same sample
      var mg = ctx.createGain(); mg.gain.setValueAtTime(0, 0); mg.gain.setValueAtTime(1, t0); mark.connect(mg); mark.start(); mg.connect(merge, 0, chans - 1);
      merge.connect(sp); sp.connect(ctx.sonicOut || ctx.destination);
      sp.onaudioprocess = function (e) {
        if (!live) return;
        var inb = e.inputBuffer, k, n = inb.length;
        if (start < 0) { var mk = inb.getChannelData(chans - 1); for (k = 0; k < n; k++) if (mk[k] > 0.5) { start = have + k; break; } }
        if (start >= 0) {
          var from = start + pre, a = Math.max(0, from - have), z = Math.min(n, from + len - have);
          if (z > a) for (k = 0; k < chans - 1; k++) all[k].set(inb.getChannelData(k).subarray(a, z), have + a - from);
          say('Recording the sound… ' + Math.max(0, Math.ceil((from + len - have) / rate)) + 's');
        }
        have += n; if (start >= 0 && have >= start + pre + len) done();
      };
      run(t0, tapeBars() - runUp()); ls.forEach(function (L) { L.g.gate.connect(L.tap); });
      var gone = setTimeout(function () { if (live) { tidy(); off('That took too long. Keep this page open while it records, then try again.'); } }, (loopLen() + runUp() * barSec()) * 1000 + 15000);
      function tidy() { clearTimeout(gone); sp.onaudioprocess = null; stop(); ls.forEach(function (L) { try { L.g.gate.disconnect(L.tap); } catch (e) {} L.tap = null; }); [merge, sp, mg].concat(splits).forEach(function (x) { try { x.disconnect(); } catch (e) {} }); mark.stop(); live = false; }
      function done() {
        tidy(); var peak = 0; all.forEach(function (o) { for (var i = 0; i < len; i++) { var x = Math.abs(o[i]); if (x > peak) peak = x; } });
        if (got) { busy = false; if (peak > 0.95) all.forEach(function (o) { for (var i = 0; i < len; i++) o[i] *= 0.95 / peak; }); got(all); return; }
        if (kind !== 'layers') {
          say('Making the file…');
          setTimeout(function () { sound(kind, mix(all, len, rate), rate).then(function (f) {
            off('Your sound file is ready');
            var send = navigator.share && navigator.maxTouchPoints > 0;
            sheet('Your sound file is ready', f.name + ', ' + (f.bytes.length / 1e6).toFixed(1) + ' MB.' + (kind === 'mp3' && f.type !== 'audio/mpeg' ? ' The mp3 maker did not load, so this is a .wav.' : ''), [[send ? 'Send as message' : 'Save it', function () { window.SonicExport.saveFile(f).then(function (r) { if (r !== 'cancelled') say(r === 'shared' ? 'Sent' : 'Saved'); }); }]]);
          }, function () { off('Could not make the file. Try again.'); }); }, 30);
          return;
        }
        if (peak > 0.98) all.forEach(function (o) { for (var i = 0; i < o.length; i++) o[i] *= 0.98 / peak; });   // one gain for all, so the mix stays put
        var files = ls.map(function (L, i) { return { name: (layers.indexOf(L) + 1) + '-' + name(L).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tapeBpm + 'bpm.wav', bytes: window.SonicExport.wav([all[i * 2], all[i * 2 + 1]], rate) }; });
        off('Sound files ready');
        sheet('Sound files ready', plural(files.length) + ' at ' + tapeBpm + ' BPM. Set your song to the same tempo and they line up.', [['Save them', function () { window.SonicExport.saveWavs(files, fileName('')).then(function (r) { if (r !== 'cancelled') say('Saved'); }); }]]);
      }
    }, function () { off('Could not get the sound. Try again.'); });
  }

  // ---------- loading ----------
  function loadFile(f) {
    if (f.size > 30e6) { say('That file is too big to be a tape.'); return; }
    var r = new FileReader();
    r.onerror = function () { say('Could not read that file.'); };
    r.onload = function () {
      var u = new Uint8Array(r.result), t = null;
      try {
        if (u[0] === 0x4d && u[1] === 0x54) {
          var d = window.SonicExport.midiData(u);
          if (!d) { say('That MIDI file came from another app, so it has no synths of ours in it.'); return; }
          t = JSON.parse(d);
        } else t = JSON.parse(new TextDecoder().decode(u));
      } catch (e) { say('That file is not a tape.'); return; }
      if (t && Array.isArray(t.tracks)) { loadOld(t); return; }
      t = clean(t); if (t) Shelf.gain([HERE].concat(t.layers.map(function (L) { return L.y; }))); useTape(t, t ? 'Loaded ' + (t.name ? '“' + t.name + '”, ' : '') + plural(t.layers.length) + '. Tap Play.' : '');
    };
    r.readAsArrayBuffer(f);
  }
  function loadOld(t) {   // tapes from before, with the sound inside
    var b = t.loopSpec && num(t.loopSpec.bpm, 20, 220) ? t.loopSpec.bpm : hostBpm();
    audio().then(function () {
      return Promise.all(t.tracks.slice(0, 16).map(function (x) {
        var m = x && x.stemAudio && /^data:audio\/[\w.+-]+;base64,(.+)$/.exec(x.stemAudio.dataUri || ''); if (!m) return null;
        var s = atob(m[1]), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new Promise(function (ok) { ctx.decodeAudioData(u.buffer, function (buf) { ok({ audio: buf, label: String(x.label || 'Recording').replace(/[^\w &'.-]/g, '').slice(0, 30), color: /^#[0-9a-f]{3,8}$/i.test(x.color) ? x.color : '#94a3b8', m: x.muted ? 1 : 0, e: [] }); }, function () { ok(null); }); });
      }));
    }).then(function (ls) { ls = ls.filter(Boolean); if (ls.length) useTape({ bpm: b, layers: ls }, 'Loaded an older tape: ' + plural(ls.length) + ' of recorded sound.'); else say('That file has no layers in it.'); }).catch(function () { say('That tape would not open.'); });
  }

  // ---------- screen ----------
  var say = function (m) { $('tdStatus').textContent = m; if (tapes) tapes.say(m); };
  function name(L) { return L.audio ? L.label : SYN[L.y].label; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; }
  function sheet(title, text, buttons, isUrl) {
    var s = el('div', 'st-sheet'), c = el('div', 'st-card'); s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', title);
    c.appendChild(el('b', '', title)); if (text) c.appendChild(el('p', isUrl ? 'st-url' : '', text));
    buttons.forEach(function (b, i) { var x = el('button', i ? '' : 'st-go', b[0]); if (b[2]) x.appendChild(el('small', '', b[2])); x.onclick = function () { s.remove(); b[1](); }; c.appendChild(x); });
    var close = el('button', 'st-plain', 'Close'); close.onclick = function () { s.remove(); }; c.appendChild(close); s.appendChild(c);
    s.onclick = function (e) { if (e.target === s) s.remove(); };
    document.body.appendChild(s); c.querySelector('button').focus();
  }
  function btn(cls, text, label, fn) { var x = el('button', cls, text); if (label) x.setAttribute('aria-label', label); x.onclick = function () { if (rec || busy) return; fn(); }; return x; }
  function render() {
    var n = layers.length, row = $('tdLayersRow'); if (tapes) tapes.draw(); if (peek) return;
    if (sel && layers.indexOf(sel) < 0) sel = null;
    $('tdName').textContent = called() + (visit && title && by ? ', from ' + by : ''); $('tdName').disabled = !n; $('tdMine').textContent = 'My tapes' + (Shelf.count() ? ' (' + Shelf.count() + ')' : ''); $('tdNew').hidden = !n;
    var pb = $('tdPlayBtn'); pb.textContent = playing ? '■' : '▶'; pb.appendChild(el('span', '', playing ? ' Stop' : ' Play')); pb.setAttribute('aria-label', playing ? 'Stop' : 'Play'); if (!rec) $('tdRecBtn').textContent = '● Record';
    $('tdTracks').hidden = !n && !rec; $('tdAdd').hidden = !n || n >= MAX_LAYERS || !!rec; $('tdBars').disabled = !!rec;
    var len = $('tdLen'), all = tapeBars(); len.disabled = !!rec; len.innerHTML = ''; LENGTHS.concat(LENGTHS.indexOf(all) < 0 ? [all] : []).sort(function (a, b) { return a - b; }).forEach(function (k) { var o = el('option', '', 'Loop ' + k); o.value = k; len.appendChild(o); }); len.value = String(all);
    row.innerHTML = '';
    layers.forEach(function (L) {
      var d = el('div', 'st-track' + (L.m ? ' st-off' : '') + (L === sel ? ' st-sel' : '')), c = L.audio ? L.color : SYN[L.y].color, dot = btn('st-dot', '', (L.m ? 'Unmute ' : 'Mute ') + name(L), function () { mute(L); }), i = el('i');
      i.style.borderColor = c; if (!L.m) i.style.background = c; dot.appendChild(i); d.appendChild(dot);
      var b = btn('st-name', name(L), name(L) + ': where it plays, and more', function () { pick(L); }); b.setAttribute('aria-expanded', String(L === sel)); d.appendChild(b); row.appendChild(d);
    });
    if (rec) { var d = el('div', 'st-track'), h = el('span', 'st-dot'), i = el('i'); i.style.background = i.style.borderColor = '#fb7185'; h.appendChild(i); d.appendChild(h); d.appendChild(el('span', 'st-name', 'This take')); row.appendChild(d); }
    more(); paint();
  }
  function pick(L) { sel = sel === L ? null : L; render(); }
  // The track you tapped: which bars it plays on, and what else you can do with it
  function more() {
    var box = $('tdTrack'), L = sel; box.innerHTML = ''; box.hidden = !L || !!rec; if (box.hidden) return;
    var all = tapeBars(), size = (L.b || 16) / 4, sp = spots(L), acts = el('div', 'st-acts');
    if (all > size) {
      box.appendChild(el('p', '', name(L) + ' is ' + bars(size * 4) + ' long. Tap the bars where it starts.'));
      var g = el('div', 'st-bars'), k;
      for (k = 0; k < all; k++) (function (k) {
        var at = sp.indexOf(k) >= 0, held = sp.some(function (x) { return k > x && k < x + size; }), b = btn(at ? 'st-at' : held ? 'st-held' : '', String(k + 1), 'Bar ' + (k + 1), function () { place1(L, k); }); b.setAttribute('aria-pressed', String(at)); g.appendChild(b);
      })(k);
      box.appendChild(g);
      acts.appendChild(btn('', 'All the way', '', function () { arrange(function () { delete L.p; }); }));
      acts.appendChild(btn('', 'Just the end', '', function () { arrange(function () { L.p = [all - size]; hold(); }); }));
    } else box.appendChild(el('p', '', name(L) + ' fills the loop. To play it only now and then, make Loop longer.'));
    if (L.y !== HERE && !L.audio) { var a = el('a', '', 'Open'); a.href = L.y + '.html?tape=mine'; a.setAttribute('aria-label', 'Go to ' + name(L) + '. This tape comes too'); acts.appendChild(a); }
    if (!L.audio) acts.appendChild(btn('', 'Redo', (L.y === HERE ? 'Record again: ' : 'Go and record again: ') + name(L), function () { redo(L); }));
    acts.appendChild(btn('st-del', 'Remove', 'Remove ' + name(L), function () { remove(layers.indexOf(L)); })); box.appendChild(acts);
  }
  function hold() { if (!tapeLen) tapeLen = tapeBars(); }   // once something is placed, the loop keeps its length
  function place1(L, k) {
    var sp = spots(L).slice(), i = sp.indexOf(k), size = (L.b || 16) / 4;
    if (i >= 0) { if (sp.length === 1) { say('That’s the only place it plays. Tap another bar first, or mute it.'); return; } sp.splice(i, 1); }
    else { sp = sp.filter(function (x) { return !(x < k && x + size > k) && !(x > k && x < k + size); }); sp.push(k); sp.sort(function (a, b) { return a - b; }); }   // it moves out of the way of the new one
    var all = tapeBars(); arrange(function () { tapeLen = all; L.p = sp; });
  }
  // The tracks: each layer's notes along the bars. The line that moves is its own element, so playing doesn't redraw anything.
  var view = { all: 4, w: 0, left: 0 }, drawn = '';
  function paint() {
    var cv = $('tdView'); if (peek || $('tdTracks').hidden) return;
    var lanes = layers.map(function (L) { return { c: L.audio ? L.color : SYN[L.y].color, b: (L.b || 16) / 4, sp: spots(L), n: L.n || [], m: L.m, solid: !!L.audio, sel: L === sel }; }), all = tapeBars();
    if (rec) { all = Math.max(all, rec.bar + rec.beats / 4); lanes.push({ c: '#fb7185', b: rec.beats / 4, sp: [rec.bar], n: rec.n.concat(rec.hits.map(function (x) { return [x.ms, 60 + x.h.a % 24, 0, 90]; })) }); }
    var r = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth, h = lanes.length * ROW + TOP, c = cv.getContext('2d'); if (!w) return;
    cv.style.height = h + 'px'; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
    var px = w / all, ms = barSec() * 1000, i; view = { all: all, w: w, left: cv.offsetLeft };
    c.font = '600 11px system-ui,sans-serif'; c.textAlign = 'left';
    for (i = 0; i < all; i++) {
      c.fillStyle = i % 4 ? 'rgba(148,163,184,.14)' : 'rgba(148,163,184,.4)'; c.fillRect(Math.round(i * px), 4, 1, h - 4);
      if (px > 17 || i % 4 === 0) { c.fillStyle = i === cursor ? '#fde68a' : '#94a3b8'; c.fillText(i + 1, i * px + 4, 17); }
    }
    if (cursor < all && cursor) { c.fillStyle = '#fde68a'; c.fillRect(cursor * px, 21, px, 3); }
    lanes.forEach(function (L, k) {
      var y = TOP + k * ROW, lo = 127, hi = 0; L.n.forEach(function (x) { lo = Math.min(lo, x[1]); hi = Math.max(hi, x[1]); });
      if (L.sel) { c.fillStyle = 'rgba(148,163,184,.1)'; c.fillRect(0, y, w, ROW); }
      c.fillStyle = L.c;
      L.sp.forEach(function (at, q) {
        var end = Math.min(at + L.b, q + 1 < L.sp.length ? L.sp[q + 1] : all), x0 = at * px;
        c.globalAlpha = L.m ? 0.07 : 0.2; c.fillRect(x0 + 1, y + 3, (end - at) * px - 2, ROW - 6);
        c.globalAlpha = L.m ? 0.25 : 1; if (L.solid) c.fillRect(x0 + 1, y + 16, (end - at) * px - 2, 4);
        L.n.forEach(function (x) { var a = x0 + x[0] / ms * px, z = end * px; if (a < z - 1) c.fillRect(a, y + 7 + (hi > lo ? (hi - x[1]) / (hi - lo) : 0.5) * (ROW - 17), Math.max(2, Math.min(x[3] / ms * px, z - a)), 3); });
      });
      c.globalAlpha = 1;
    });
    if (!playing && !rec) $('tdHead').style.display = 'none';
  }
  var drawing = false;
  function draw() {
    if (drawing) return; drawing = true; var head = $('tdHead'), at = -1;
    (function f() {
      if (!playing && !rec) { drawing = false; head.style.display = 'none'; paint(); return; }
      requestAnimationFrame(f); if (peek) { head.style.display = 'none'; return; }
      if (rec) { var k = rec.n.length + '/' + rec.hits.length; if (k !== drawn) { drawn = k; paint(); } }
      var t = (ctx.currentTime - lag() - (rec ? rec.t0 : began)) / barSec() + (rec ? rec.bar : 0), x = t < 0 || (rec && t < rec.bar) ? -1 : Math.round((t % view.all) / view.all * view.w * 2) / 2;
      if (x === at) return; at = x; head.style.display = x < 0 ? 'none' : 'block'; if (x >= 0) head.style.transform = 'translateX(' + (view.left + x) + 'px)';
    })();
  }
  function tapped(e) {   // on the numbers: start from there. On a track: open it.
    if (rec || busy) return; var b = $('tdView').getBoundingClientRect(), y = e.clientY - b.top;
    if (y >= TOP) { var L = layers[Math.floor((y - TOP) / ROW)]; if (L) pick(L); return; }
    cursor = Math.max(0, Math.min(tapeBars() - 1, Math.floor((e.clientX - b.left) / b.width * tapeBars()))); paint();
    if (playing) run(ctx.currentTime + 0.05, cursor);
    say(cursor ? 'Play and Record start at bar ' + (cursor + 1) + '. What you record plays once, there.' : 'Play and Record start at bar 1.');
  }
  function snapOn() { try { return localStorage.getItem('sonic-snap') !== '0'; } catch (e) { return true; } }
  function flipSnap() { var on = !snapOn(); try { localStorage.setItem('sonic-snap', on ? '1' : '0'); } catch (e) {} say(on ? 'The next thing you record will be moved onto the beat.' : 'The next thing you record will stay exactly how you played it.'); }
  function redo(L) { if (rec || busy) return; var i = layers.indexOf(L); if (i < 0) return; if (playing) stop(); if (L.y !== HERE) { location.href = L.y + '.html?tape=redo' + i; return; } closeGuest(L); layers.splice(i, 1); replaceAt = i; before = L; if (TAKES.indexOf((L.b || 16) / 4) >= 0) $('tdBars').value = String((L.b || 16) / 4); render(); record(); if (!busy) putBack(); }

  var CSS = '#trackDeckBar .hidden,#trackDeckBar [hidden]{display:none!important}#trackDeckBar .st-box{display:block;width:100%;font:13px/1.35 system-ui,sans-serif;color:#cbd5e1;text-align:left}' +
    '#trackDeckBar .st-box button,#trackDeckBar .st-box select,#trackDeckBar .st-box a{box-sizing:border-box;margin:0;font:600 13px system-ui,sans-serif;min-height:40px!important;height:40px;padding:0 10px!important;border-radius:10px;border:0;background:#1f2430;color:#f1f5f9;cursor:pointer;white-space:nowrap;text-transform:none;letter-spacing:0;box-shadow:none}#trackDeckBar .st-box button:disabled,#trackDeckBar .st-box select:disabled{opacity:.55}' +
    '.st-head,.st-main{display:flex;align-items:center;gap:6px}.st-main{margin-top:6px}#trackDeckBar .st-main button,#trackDeckBar .st-main select{height:44px;min-height:44px!important}#trackDeckBar .st-head #tdName{flex:1;min-width:0;text-align:left;font-size:15px;font-weight:700;background:none;padding:0 2px!important;color:#fde68a;overflow:hidden;text-overflow:ellipsis;opacity:1}#tdName:not(:disabled)::after{content:" ✎";opacity:.6}#trackDeckBar .st-head #tdNew,#trackDeckBar .st-head #tdMine{background:none;border:1px solid rgba(203,213,225,.2);color:#cbd5e1}' +
    '.st-rec{display:flex;flex:1 1 0;min-width:0;max-width:300px}#trackDeckBar .st-rec #tdRecBtn{flex:1;min-width:0;background:#be123c;border-radius:10px 0 0 10px;font-weight:700}#trackDeckBar .st-rec #tdBars{background:#9f1239;border-radius:0 10px 10px 0;padding:0 4px!important;border-left:1px solid rgba(255,255,255,.25)}#trackDeckBar #tdPlayBtn{background:#047857;font-weight:700;min-width:74px}#trackDeckBar #tdShareBtn{background:#1d4ed8;font-weight:700}#trackDeckBar #tdExportBtn{width:40px;padding:0!important;flex:none}#trackDeckBar .st-rec #tdRecBtn{padding:0 4px!important}@media(max-width:419px){#tdShareBtn .sx-tag{display:none}}@media(max-width:359px){#trackDeckBar .st-rec #tdBars{-webkit-appearance:none;appearance:none;text-align:center;width:48px}#tdShareBtn .sx-tag,#tdPlayBtn span{display:none}#trackDeckBar .st-main button,#trackDeckBar .st-main select{font-size:12px!important;padding-left:7px!important;padding-right:7px!important}#trackDeckBar .st-rec #tdRecBtn{padding:0 2px!important}#trackDeckBar .st-rec #tdBars{padding:0 2px!important}#trackDeckBar #tdPlayBtn{min-width:42px}}' +
    '#trackDeckBar #tdStatus{display:block;margin:6px 0 0;font:12px/1.35 system-ui,sans-serif;color:#94a3b8;min-height:16px}' +
    '#tdTracks{position:relative;margin-top:6px;border-radius:10px;background:#0b0e15;overflow:hidden;--name:118px}@media(min-width:700px){#tdTracks{--name:190px}}#tdView{position:absolute;left:var(--name);top:0;width:calc(100% - var(--name));touch-action:manipulation;cursor:pointer}#tdHead{display:none;position:absolute;left:0;top:0;bottom:0;width:2px;background:#fde68a;pointer-events:none;will-change:transform}' +
    '#trackDeckBar .st-box #tdLen{display:block;width:calc(var(--name) - 6px);height:26px;min-height:26px!important;background:none;color:#fde68a;font-size:12px;padding:0 4px!important}#trackDeckBar #tdLayersRow{display:block;margin:0;width:var(--name)}#trackDeckBar .st-track{display:flex;align-items:center;height:36px;padding:0;margin:0;border:0;border-radius:0;background:none}#trackDeckBar .st-track.st-sel{background:rgba(148,163,184,.1)}#trackDeckBar .st-track .st-dot{flex:none;display:flex;align-items:center;justify-content:center;width:34px;height:36px;min-height:36px!important;padding:0!important;background:none}.st-dot i{width:11px;height:11px;border-radius:50%;border:2px solid}#trackDeckBar .st-track .st-name{flex:1;min-width:0;height:36px;min-height:36px!important;line-height:36px;text-align:left;padding:0 6px 0 0!important;background:none;color:#e2e8f0;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#trackDeckBar .st-off .st-name{opacity:.55;text-decoration:line-through}' +
    '#tdTrack{margin-top:6px;padding:8px;border-radius:10px;background:#141926}#tdTrack p{margin:0 0 6px;font:12px/1.35 system-ui,sans-serif;color:#cbd5e1}.st-bars{display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin-bottom:6px}@media(min-width:700px){.st-bars{grid-template-columns:repeat(16,1fr)}}#trackDeckBar .st-bars button{padding:0!important;min-width:0;background:#262d3d;color:#94a3b8}#trackDeckBar .st-bars .st-at{background:#fde68a;color:#111827}#trackDeckBar .st-bars .st-held{background:#5b5535;color:#fde68a}.st-acts{display:flex;flex-wrap:wrap;gap:6px}#trackDeckBar .st-acts a{display:inline-flex;align-items:center;text-decoration:none}#trackDeckBar .st-acts .st-del{color:#fda4af}' +
    '#trackDeckBar .st-box #tdAdd{display:flex;align-items:center;margin-top:6px;background:none;border:1px dashed #475569;color:#cbd5e1;text-decoration:none;justify-content:center;height:40px}' +
    '.st-frame{position:fixed;left:-2000px;top:0;width:390px;height:760px;border:0;opacity:0;pointer-events:none}' +
    '.st-sheet{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:85;padding:16px}' +
    '.st-card{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;width:100%;max-width:440px;display:flex;flex-direction:column;gap:10px;font:14px/1.45 system-ui,sans-serif;max-height:90vh;overflow:auto}' +
    '.st-card b{font-size:16px}.st-card p{margin:0;color:#cbd5e1}.st-card .st-url{font:13px ui-monospace,Menlo,monospace;word-break:break-all;color:#fde68a}' +
    '.st-card button{font:700 14px system-ui,sans-serif;padding:12px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer;text-align:left}' +
    '.st-card button small{display:block;margin-top:4px;font:400 13px/1.4 system-ui,sans-serif;color:#cbd5e1}.st-card .st-go{background:#1d4ed8;border-color:transparent}.st-card .st-go small{color:#dbeafe}.st-card .st-plain{background:none;text-align:center}';

  // Every page comes with the buttons. This lays them out: its name, one row of buttons, then the tracks.
  function build() {
    var bar = $('trackDeckBar'), box = el('div', 'st-box'), h = el('div', 'st-head'), g = el('div', 'st-main'), rb = el('div', 'st-rec'), tr = el('div'), n = el('button'), m = el('button', '', 'My tapes'), f = el('button', '', '+ New'), st = el('div'), row = el('div'), cv = el('canvas'), hd = el('div'), track = el('div'), add = el('a', '', '+ Add another synth'), sb = el('select'), len = el('select'), keepers = ['tdRecBtn', 'tdPlayBtn', 'tdShareBtn', 'tdExportBtn', 'tdLoadInput'].map($), hello = $('tdStatus').textContent;
    n.id = 'tdName'; m.id = 'tdMine'; f.id = 'tdNew'; st.id = 'tdStatus'; row.id = 'tdLayersRow'; cv.id = 'tdView'; hd.id = 'tdHead'; tr.id = 'tdTracks'; track.id = 'tdTrack'; add.id = 'tdAdd'; sb.id = 'tdBars'; len.id = 'tdLen';
    st.setAttribute('role', 'status'); cv.setAttribute('aria-hidden', 'true'); sb.setAttribute('aria-label', 'How long to record'); len.setAttribute('aria-label', 'How many bars the tape is before it goes round again'); f.setAttribute('aria-label', 'New tape');
    n.title = 'Change the name'; n.onclick = function () { if (rec || busy || !layers.length) return; window.SonicExport.ask('What’s this tape called?', { value: title, max: 30, hint: 'Rainy bus', go: 'Name it' }, setName); };
    m.onclick = myTapes; f.onclick = newTape; add.href = 'index.html?add=1'; cv.onclick = tapped; add.onclick = function (e) { if (rec || busy) e.preventDefault(); };
    TAKES.forEach(function (k) { var o = el('option', '', bars(k * 4)); o.value = k; sb.appendChild(o); }); sb.value = '4'; if (TAKES.indexOf(window.sonicBars) >= 0) sb.value = String(window.sonicBars);   // a page that knows how long its tune is
    len.onchange = function () { var v = +len.value; if (rec || busy) return; arrange(function () { tapeLen = v; }); };
    [n, f, m].forEach(function (x) { h.appendChild(x); }); rb.appendChild(keepers[0]); rb.appendChild(sb); g.appendChild(rb); keepers.slice(1).forEach(function (x) { g.appendChild(x); });
    [len, row, cv, hd].forEach(function (x) { tr.appendChild(x); }); [h, g, st, tr, track, add].forEach(function (x) { box.appendChild(x); });
    var tag = keepers[2].querySelector('.sx-tag'); keepers[2].textContent = 'Send'; if (tag) keepers[2].appendChild(tag); keepers[2].setAttribute('aria-label', 'Send tape');
    bar.innerHTML = ''; bar.appendChild(box); st.textContent = spec.clock && core.spec.hello || hello;
  }
  function boot() {
    var st = el('style'); st.textContent = CSS; document.head.appendChild(st);
    Object.keys(spec.calls || {}).forEach(function (k) { wrap(k, spec.calls[k]); });
    build(); $('tdRecBtn').onclick = record;
    $('tdPlayBtn').onclick = function () { if (rec) cancelRec('Stopped. That take was not kept.'); else if (playing) { stop(); say('Stopped'); } else play(); };
    $('tdShareBtn').onclick = share; var more = $('tdExportBtn'), load = $('tdLoadInput'); more.onclick = moreMenu; more.textContent = '⋯'; more.classList.add('sx-more'); more.setAttribute('aria-label', 'More: save files, load files and get help'); more.setAttribute('aria-haspopup', 'dialog');
    load.style.setProperty('display', 'none', 'important');
    $('tdLoadInput').onchange = function (e) { var f = e.target.files[0]; e.target.value = ''; if (f && !rec && !busy) loadFile(f); };
    // The synth goes quiet when its take starts looping, so you hear the tape. Touch it and it's back.
    ['pointerdown', 'keydown', 'click'].forEach(function (ev) { window.addEventListener(ev, function (e) { if (e.target && e.target.closest && e.target.closest('#trackDeckBar,.st-sheet,.sx-menu,.sx-sheet')) return; if (e.isTrusted) hush(false); }, true); });
    render(); window.addEventListener('resize', paint);
    window.addEventListener('pageshow', function (e) { if (e.persisted) away(); }); document.addEventListener('visibilitychange', function () { if (!document.hidden) away(); }); window.addEventListener('sonic-shelf', function () { if (tapes) tapes.draw(); away(); render(); });
    var id = new URLSearchParams(location.search).get('tape'), theirs = /^[\w-]{10,40}$/.test(id || ''), again = /^redo(\d)$/.exec(id || ''); if (!theirs) follow(); if (!id) return;
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
    window.addEventListener('load', function () {
      if (!theirs) { if (layers.length) $('trackDeckBar').scrollIntoView({ block: 'end' }); if (again && layers[+again[1]]) { sel = layers[+again[1]]; render(); say('Tap Redo to record layer ' + (+again[1] + 1) + ' again.'); } if (id === 'send') share(); return; }
      var own = Shelf.list().filter(function (r) { return (r.links || []).indexOf(id) >= 0; })[0], added = Shelf.list().some(function (r) { return r.from === id; });
      if (own && openTape(own.id)) { say('This one is yours, so it opened from My tapes.'); $('trackDeckBar').scrollIntoView({ block: 'end' }); return; }
      say('Opening the tape…');
      fetch('/api/tapes/' + id).then(function (r) { if (!r.ok) throw r; return r.json(); }).then(function (j) {
        var t = clean(j.tape), who = /^[A-Z]{1,3}$/.test(j.by) ? j.by : ''; if (!useTape(t, t ? (t.name ? '“' + t.name + '” ' : 'A tape ') + (who ? 'from ' + who + ' ' : '') + 'with ' + plural(t.layers.length) + '. Tap Play, then add yours.' + (added ? ' The one you added to is in My tapes.' : '') : '', { from: id, by: who, visit: true })) return;
        Shelf.got({ id: id, name: t.name || '', by: who }); Shelf.gain([HERE].concat(t.layers.map(function (L) { return L.y; }))); if (window.SonicLog) window.SonicLog.note('play', t.name);
        $('trackDeckBar').scrollIntoView({ block: 'end' });
        script('sonic-card.js', function () { return window.SonicCard; }).then(function () { if (window.SonicCard) window.SonicCard.reportButton($('tdStatus').parentNode); });
      }).catch(function () { follow(); say('That tape has expired or was removed.'); });
    });
  }
  window.SonicTape = {
    _guest: prepareGuest, toSound: toSound,
    _ready: function (n, api) { var w = waiting[n]; delete waiting[n]; if (w) w(api); },
    live: live, tape: tape, clean: clean, layers: function () { return layers; }, isPlaying: function () { return playing; }, note: note,
    beat: function () { return rec ? { t0: rec.t0, zero: rec.t0 - rec.bar * barSec(), bpm: tapeBpm } : playing ? { t0: began, zero: began, bpm: tapeBpm } : null; },   // where the beat is, for a page that wants to join in
    setBars: function (n) { var b = $('tdBars'); if (b && !rec && TAKES.indexOf(n) >= 0) b.value = String(n); }, recording: function () { return !!rec; }
  };
  if (spec && $('trackDeckBar')) boot();
})();

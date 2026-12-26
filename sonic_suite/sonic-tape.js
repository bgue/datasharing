/* ============================================================
   Sonic Suite: the tape deck (sonic-tape.js)
   A tape holds notes and knob moves, not sound. Playing one opens each layer's synth in a hidden frame
   and plays it again, so a layer made on another synth keeps its own sound and nobody stores audio.
   A tape is a few KB. It travels as a short link, or as a MIDI file that other music apps can open too.

   Tape:  { v: 2, bpm, beats: 16, layers: [Layer] }
   Layer: { y: synth page without .html, m: muted, s: { slider id: value }, v: { state at the start }, b: beats long (4, 8 or 16; 16 when left out),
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
  var MAX_LAYERS = 8, MAX_EVENTS = 5000, AHEAD = 0.15, SAMPLE_MS = 30;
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
    if (e.id === 'bpmSlider') { if (v >= 40 && v < +e.min) e.min = v; if (v <= 220 && v > +e.max) e.max = v; }   // a tape keeps its speed even where this synth's own slider stops short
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
        api.rewind(null);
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
  var playing = false, began = 0, timer = null, rec = null, mine = null, replaceAt = -1, busy = false, link = null;

  function hostBpm() { var e = $('bpmSlider'), v = e ? Number(e.value) : typeof bpm !== 'undefined' ? Number(bpm) : 112; return Math.max(50, Math.min(200, Math.round(v) || 112)); }
  // Layers can be 1, 2 or 4 bars long. Short ones go round more often. The tape is as long as its longest layer.
  function lenOf(L) { return (L.b || 16) * 60 / (tapeBpm || hostBpm()); }
  function tapeBeats() { return layers.reduce(function (n, L) { return L.m ? n : Math.max(n, L.b || 16); }, 4); }
  function loopLen() { return tapeBeats() * 60 / (tapeBpm || hostBpm()); }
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
      waiting[name] = function (api) { clearTimeout(to); resolve({ api: api, bus: bus, frame: f, name: name }); };
      document.body.appendChild(f);
    });
  }
  function closeGuest(L) { if (L.g) { try { L.g.bus.disconnect(); } catch (e) {} if (L.g.frame) { L.g.frame.remove(); delete busFor[L.g.name]; } L.g = null; } L.getting = null; }
  function wire(L) {   // make sure a layer has something to play it with
    if (L.g) return Promise.resolve();
    if (L.audio) { L.g = { bus: ctx.createGain() }; return Promise.resolve(); }
    return L.getting || (L.getting = openGuest(L.y).then(function (g) { if (!L.getting) { g.frame.remove(); return; } L.g = g; g.api.load(L); }, function () { L.getting = null; L.bad = true; }));
  }
  function wireAll() { return audio().then(function () { return Promise.all(layers.map(wire)); }); }

  // ---------- deck: playing ----------
  function cue(L, t0) {
    L.base = t0; L.i = -1; if (!L.g) return;
    L.g.bus.disconnect(); L.g.bus.connect(out); L.g.bus.gain.cancelScheduledValues(0); L.g.bus.gain.setValueAtTime(L.m ? 0 : 1, ctx.currentTime);
  }
  function feed() {
    var now = ctx.currentTime, to = now + AHEAD;
    layers.forEach(function (L) {
      if (!L.g) return; var len = lenOf(L);
      for (;;) {
        var ev = L.i < 0 ? null : L.e[L.i], t = L.base + (ev ? ev[0] / 1000 : L.i < 0 ? 0 : len);
        if (t > to) return;
        if (L.i >= L.e.length) { L.base += len; L.i = -1; continue; }
        L.i++;
        if (L.audio) { if (now - t < 0.3) { var s = L.src = ctx.createBufferSource(); s.buffer = L.audio; s.connect(L.g.bus); s.start(Math.max(t, now)); s.stop(Math.max(t, now) + len); } }
        else if (!ev) L.g.api.rewind(Math.max(t, now));
        else if (typeof ev[1] !== 'number' || now - t < 0.25) { L.g.api.play(ev, Math.max(t, now)); if (L.y === HERE && !L.m) light(L, ev, t - now); }   // after a stall, keep the knobs right but don't machine-gun the notes
      }
    });
  }
  function light(L, ev, wait) {   // the pads on this page light up when its own layers play
    if (!spec.show || typeof ev[1] !== 'number') return;
    setTimeout(function () { if (playing && !L.m && !document.hidden) try { spec.show(L.f[ev[1]], ev.slice(2)); } catch (e) {} }, Math.max(0, wait * 1000));
  }
  function run(t0) { playing = true; began = t0; layers.forEach(function (L) { cue(L, t0); }); clearInterval(timer); timer = setInterval(feed, 25); feed(); render(); draw(); }
  function stop() {
    playing = false; clearInterval(timer); timer = null;
    layers.forEach(function (L) { if (L.src) { try { L.src.stop(); } catch (e) {} L.src = null; } if (L.g) { var b = L.g.bus; b.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(function () { if (!playing) try { b.disconnect(); } catch (e) {} }, 200); } });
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
      var t0 = ctx.currentTime + 0.12; run(t0);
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
    if (playing) stop(); peek = { id: id, layers: layers, bpm: tapeBpm }; layers = t.layers; tapeBpm = t.bpm; play(); tapes.draw('p' + id);
  }
  function unpeek() { if (!peek) return; turn++; busy = false; if (playing) stop(); layers.forEach(closeGuest); layers = peek.layers; tapeBpm = peek.bpm; peek = null; render(); }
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
    var abs = core.nowAbs(), b = ev.b == null ? 24 : ev.b, h = { a: ev.a }, hit = { ms: ms, voice: core.voice, h: h, abs: abs == null ? undefined : Math.round(abs), done: false };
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
    var beats = +$('tdBars').value * 4;
    say('Getting ready…');
    var next = { y: HERE, m: 0, b: beats, e: [] };
    audio().then(function () { return Promise.all([openGuest(HERE)].concat(layers.map(wire))); }).then(function (r) {
      busy = false;
      if (ctx.state !== 'running') { r[0].frame.remove(); putBack(); say('Tap Record again to start the sound.'); return; }
      var beat = 60 / tapeBpm, t0 = ctx.currentTime + 0.15 + 4 * beat, i, go = spec.run && spec.run.auto; if (typeof go === 'function') go = go();
      hush(false);
      latest = null;
      rec = { t0: t0, go: go, beats: beats, snap: $('tdSnap').checked && snaps(), ms: lenOf(next) * 1000, e: [], n: [], f: [], held: {}, hits: [], moved: {}, v: null, guest: r[0], clicks: [], timers: [] };
      for (i = 0; i < 4; i++) rec.clicks.push(click(t0 - (4 - i) * beat, true));
      if (!layers.some(function (L) { return !L.m; }) && !go) for (i = 0; i < beats; i++) rec.clicks.push(click(t0 + i * beat, false));   // nothing to play along with yet
      if (go) {   // machines start themselves on the first beat
        if (running()) press();
        var lead = spec.run.lead ? spec.run.lead() : 0;
        rec.timers.push(setTimeout(function () { if (spec.run.reset) spec.run.reset(); if (!running()) press(true, t0); if (spec.run.reset) spec.run.reset(); }, (t0 - lead - ctx.currentTime) * 1000));
      }
      if (layers.length) run(t0);
      rec.tick = setInterval(function () {
        var x = ctx.currentTime - t0;
        sample();
        $('tdRecBtn').textContent = x < 0 ? 'Get ready… ' + Math.min(4, Math.ceil(-x / beat)) : '⏹ Recording… ' + Math.max(1, Math.ceil((beats - x / beat) / 4));
        if (x * 1000 >= rec.ms) finish(next);
      }, SAMPLE_MS);
      say('Four clicks, then play for ' + bars(beats)); render(); draw();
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
    if (replaceAt >= 0) layers.splice(Math.min(replaceAt, layers.length), 0, L); else layers.push(L);
    replaceAt = -1; before = null; mine = L;
    var t0 = r.t0 + r.ms / 1000;
    if (playing) { cue(L, t0); feed(); } else run(t0);
    warn = keep(true) || warn; render(); if (window.SonicLog) window.SonicLog.note('record');
    say(warn || 'Got it. Layer ' + (layers.indexOf(L) + 1) + ' is on the tape. Send tape gives you a QR code, a link or a sound file.');
  }

  // ---------- tapes in and out ----------
  function data(L) { return { y: L.y, m: L.m ? 1 : 0, b: L.b || 16, s: L.s, v: L.v, f: L.f, e: L.e, n: L.n }; }
  function tape() { var t = { v: 2, bpm: tapeBpm, beats: 16, layers: layers.filter(function (L) { return !L.audio; }).map(data) }; if (title) t.name = title; return t; }
  // What it's called, and the tape it was built on (its id), if somebody sent one
  var title = '', from = '', by = '';
  // cur: its place in My tapes, or null before the first layer. visit: somebody else's, playing here but not ours yet.
  var cur = null, visit = false, tapes = null;
  function tidyName(n) { return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim() : ''; }
  function setName(n) { n = tidyName(n); if (n === title) return; title = n; var w = keep(); render(); if (w) say(w); }
  function num(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
  function plain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function clean(t) {   // a tape we didn't make -> one we can trust the shape of, or null
    if (!plain(t) || t.v !== 2 || !num(t.bpm, 40, 220) || t.beats !== 16 || !Array.isArray(t.layers)) return null;
    var ls = t.layers.slice(0, MAX_LAYERS).filter(function (L) { return plain(L) && typeof L.y === 'string' && Object.prototype.hasOwnProperty.call(SYN, L.y) && Array.isArray(L.e) && Array.isArray(L.n) && Array.isArray(L.f); }).map(function (L) {
      var b = L.b === 4 || L.b === 8 ? L.b : 16, ms = b * 60000 / t.bpm;
      return {
        y: L.y, m: L.m ? 1 : 0, b: b, s: plain(L.s) ? L.s : {}, v: plain(L.v) ? L.v : {}, f: L.f.slice(0, 16).map(String),
        e: L.e.slice(0, MAX_EVENTS).filter(function (e) {
          return Array.isArray(e) && e.length < 12 && num(e[0], 0, ms) && (e[1] === 's' ? plain(e[2]) : e[1] === 'c' ? typeof e[2] === 'string' : num(e[1], 0, 15) &&
            e.slice(2).every(function (x) { return x === null || num(x, -1e6, 1e6) || typeof x === 'boolean' || (typeof x === 'string' && x.length < 24); }));
        }).map(function (e) { return e.map(function (x) { return x === null ? undefined : x; }); }).sort(function (a, b) { return a[0] - b[0]; }),
        n: L.n.slice(0, MAX_EVENTS).filter(function (n) { return Array.isArray(n) && num(n[0], 0, ms + 2000) && num(n[1], 0, 127) && num(n[2], 0, 127) && num(n[3], 0, 60000) && (n[5] == null || num(n[5], 0, 127)); })
      };
    });
    return ls.length ? { bpm: t.bpm, layers: ls, name: tidyName(t.name) } : null;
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
    layers = t ? t.layers : []; if (t) tapeBpm = t.bpm; mine = null; link = null; title = t && t.name || ''; from = o.from || ''; by = o.by || ''; cur = o.rec || null; visit = !!o.visit;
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
    place(t, v ? { from: v.from, by: v.by, visit: true } : { from: r.from, by: r.by, rec: r });
    say('“' + called() + '” is open. ' + (layers.length < MAX_LAYERS ? 'Record adds layer ' + (layers.length + 1) + ', or tap + New tape.' : 'It’s full. Tap + New tape to start another.')); return true;
  }
  function openTape(id) { Shelf.open(id); if (!follow()) { say('That tape would not open.'); return false; } ready(); return true; }
  function newTape() {
    if (rec || busy) return; var was = cur && !visit ? '“' + called() + '” is in My tapes. ' : '';
    place(null, {}); Shelf.open(''); say(was + 'Tap Record to start a new tape.');
  }
  function away() {   // another tab, or Back to this page: the tape may have moved on since
    if (rec || busy || playing || peek || document.querySelector('.sf-sheet,.sx-menu')) return;
    var id = Shelf.open(), r = cur && Shelf.get(cur.id); if (id !== (visit ? 'visit' : cur ? cur.id : '') || (cur && (!r || r.rev !== cur.rev))) { if (!follow()) say('Tap Record to start a tape.'); }
  }
  function remove(i) {
    var L = layers[i], was = { cur: cur, visit: visit, title: title, from: from, by: by }; closeGuest(L); layers.splice(i, 1); if (!layers.length && playing) stop(); var w = keep(); render(); if (w) say(w);
    Shelf.undo('Removed ' + name(L), function () {
      if (rec || busy) return; if (playing) stop(); if (!layers.length) { cur = was.cur; visit = was.visit; title = was.title; from = was.from; by = was.by; if (visit) Shelf.open('visit'); }
      layers.splice(Math.min(i, layers.length), 0, L); var w = keep(); render(); say(w || name(L) + ' is back.');
    });
  }
  function myTapes() {
    if (rec || busy) return;
    tapes = Shelf.sheet({
      open: function () { return cur && !visit ? cur.id : ''; }, playing: heard, play: listen, fresh: newTape,
      go: function (id) { tapes.shut(); openTape(id); }, send: function (id) { tapes.shut(); if ((cur && !visit && cur.id === id) || openTape(id)) share(); },
      renamed: function (id, n) { if (cur && cur.id === id && !peek) setName(n); else { var r = Shelf.get(id); if (!r) return; if (n) r.tape.name = n; else delete r.tape.name; if (r.sent) r.chg = 1; Shelf.save(r); } if (cur && cur.id === id && peek) { cur = Shelf.get(id); title = n; } },
      gone: function (id) { if (peek) unpeek(); if (cur && !visit && cur.id === id) place(null, {}); }, back: function (r, was) { if (was && !layers.length) follow(); else render(); }, change: render, copied: render,
      shut: function () { unpeek(); tapes = null; render(); }
    });
  }
  function plural(n) { return n + (n === 1 ? ' layer' : ' layers'); }

  function song() {
    var q = 60000 / tapeBpm / 4, tracks = [], all = tapeBeats() * 4;
    layers.forEach(function (L, i) {
      if (L.audio || L.m) return;
      var s = SYN[L.y], by = {}, d = { name: (i + 1) + ' ' + s.label + ' drums', drum: true, notes: [] };
      L.n.forEach(function (x) {
        var p = x[5] == null ? s.program : Math.round(x[5]), t = x[4] ? d : by[p] || (by[p] = { name: (i + 1) + ' ' + s.label, program: p, notes: [] });
        for (var off = 0; off < all; off += (L.b || 16) * 4) t.notes.push({ at: off + x[0] / q, n: x[1], v: x[2] / 127, len: x[3] / q });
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
      .then(function (j) { if (j === 'card' || j === 'name') return j; if (!j || !j.url) return null; if (card) card.remember(j, HERE + '.html'); if (window.SonicLog) { window.SonicLog.sent(j.url); window.SonicLog.won(j.prizes); } return j.url; })
      .catch(function () { clearTimeout(to); return null; });
  }
  function share() {
    if (!layers.length && !rec && !busy) {
      window.SonicExport.menu('Nothing on the tape yet', [['● Record now', record, 'Play for ' + bars($('tdBars').value * 4) + '. Then tap Send tape again to get a QR code, a link or a sound file.']]); return;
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
    var secs = Math.round(loopLen() * 2) + 1, wait = n ? ' Takes ' + secs + ' seconds to make.' : '', first = function (f) { return function () { if (!layers.length) say('Record a layer first.'); else if (!n) say('Every layer is muted.'); else f(); }; };
    b.push(['Sound as .mp3', first(function () { bounce('mp3'); }), 'The whole tape as one file. It plays in Messages, Mail and everywhere else.' + wait]);
    b.push(['Sound as .wav', first(function () { bounce('wav'); }), 'The same thing in full quality. A bigger file.' + wait]);
    b.push(['Each layer as its own .wav', first(function () { bounce('layers'); }), 'For GarageBand or Ableton. Every file is exactly ' + (n ? bars(tapeBeats()) : 'as') + ' long' + (n ? '' : ' as the tape') + '.']);
    if (notes) b.push(['Tape as a MIDI file (.mid)', saveMidi, 'Small. Load it here and it sounds the same. GarageBand and Ableton read the notes and play them on their own instruments.']);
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
  function bounce(kind) {
    if (busy) return; if (playing) stop();
    busy = true; say('Getting the synths ready…');
    var off = function (m) { busy = false; say(m); };
    wireAll().then(function () {
      var ls = layers.filter(function (L) { return !L.m && L.g; }); if (!ls.length || ctx.state !== 'running') return off(ls.length ? 'The sound had not started. Try that again.' : 'Every layer is muted.');
      var rate = ctx.sampleRate, len = Math.round(loopLen() * rate), chans = ls.length * 2 + 1, parts = [], have = 0, start = -1;
      var merge = ctx.createChannelMerger(chans), sp = ctx.createScriptProcessor(4096, chans, 1), mark = ctx.createConstantSource(), splits = [], t0 = ctx.currentTime + 0.5;
      ls.forEach(function (L, i) { var s = ctx.createChannelSplitter(2), st = ctx.createGain(); st.channelCount = 2; st.channelCountMode = 'explicit'; L.tap = st; st.connect(s); s.connect(merge, 0, i * 2); s.connect(merge, 1, i * 2 + 1); splits.push(st); });
      // the last channel jumps to 1 on the first beat, so every layer is cut on the same sample
      var mg = ctx.createGain(); mg.gain.setValueAtTime(0, 0); mg.gain.setValueAtTime(1, t0); mark.connect(mg); mark.start(); mg.connect(merge, 0, chans - 1);
      merge.connect(sp); sp.connect(ctx.sonicOut || ctx.destination);
      sp.onaudioprocess = function (e) {
        if (!parts) return;
        var c = [], k, inb = e.inputBuffer;
        for (k = 0; k < chans - 1; k++) c.push(new Float32Array(inb.getChannelData(k)));
        if (start < 0) { var mk = inb.getChannelData(chans - 1); for (k = 0; k < mk.length; k++) if (mk[k] > 0.5) { start = have + k; break; } }
        parts.push(c); have += inb.length;
        if (start < 0) return;
        say('Recording the sound… ' + Math.max(0, Math.ceil((start + 2 * len - have) / rate)) + 's');
        if (have >= start + 2 * len) done();
      };
      run(t0); ls.forEach(function (L) { L.g.bus.connect(L.tap); });
      var gone = setTimeout(function () { if (parts) { tidy(); off('That took too long. Keep this page open while it records, then try again.'); } }, loopLen() * 2000 + 15000);
      function tidy() { clearTimeout(gone); sp.onaudioprocess = null; stop(); [merge, sp, mg].concat(splits).forEach(function (x) { try { x.disconnect(); } catch (e) {} }); mark.stop(); var p = parts; parts = null; return p; }
      function done() {
        var p = tidy(), from = start + len, peak = 0, all = [];   // the second time round, so echoes from the end carry over to the start
        for (var c = 0; c < chans - 1; c++) {
          var o = new Float32Array(len), pos = 0;
          p.forEach(function (b) { var a = b[c], s = Math.max(0, from - pos), e = Math.min(a.length, from + len - pos); if (e > s) o.set(a.subarray(s, e), pos + s - from); pos += a.length; });
          for (var i = 0; i < len; i++) { var x = Math.abs(o[i]); if (x > peak) peak = x; }
          all.push(o);
        }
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
      t = clean(t); useTape(t, t ? 'Loaded ' + (t.name ? '“' + t.name + '”, ' : '') + plural(t.layers.length) + '. Tap Play.' : '');
    };
    r.readAsArrayBuffer(f);
  }
  function loadOld(t) {   // tapes from before, with the sound inside
    var b = t.loopSpec && num(t.loopSpec.bpm, 40, 220) ? t.loopSpec.bpm : hostBpm();
    audio().then(function () {
      return Promise.all(t.tracks.slice(0, 16).map(function (x) {
        var m = x && x.stemAudio && /^data:audio\/[\w.+-]+;base64,(.+)$/.exec(x.stemAudio.dataUri || ''); if (!m) return null;
        var s = atob(m[1]), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new Promise(function (ok) { ctx.decodeAudioData(u.buffer, function (buf) { ok({ audio: buf, label: String(x.label || 'Recording').replace(/[^\w &'.-]/g, '').slice(0, 30), color: /^#[0-9a-f]{3,8}$/i.test(x.color) ? x.color : '#94a3b8', m: x.muted ? 1 : 0, e: [] }); }, function () { ok(null); }); });
      }));
    }).then(function (ls) { ls = ls.filter(Boolean); if (ls.length) useTape({ bpm: b, layers: ls }, 'Loaded an older tape: ' + plural(ls.length) + ' of recorded sound.'); else say('That file has no layers in it.'); }).catch(function () { say('That tape would not open.'); });
  }

  // ---------- screen ----------
  function say(m) { $('tdStatus').textContent = m; if (tapes) tapes.say(m); }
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
  function render() {
    var n = layers.length, row = $('tdLayersRow');
    if (tapes) tapes.draw(); if (peek) return;
    $('tdName').textContent = called() + (visit && title && by ? ', from ' + by : ''); $('tdName').disabled = !layers.length; $('tdMine').textContent = 'My tapes' + (Shelf.count() ? ' (' + Shelf.count() + ')' : ''); $('tdNew').hidden = !n;
    $('tdPlayBtn').textContent = playing ? '⏹ Stop' : n ? '▶ Play ' + plural(n) : '▶ Play';
    if (!rec) $('tdRecBtn').textContent = n ? '● Record layer ' + (n + 1) : '● Record';
    $('tdRedoBtn').classList.toggle('hidden', !mine || !!rec || layers.indexOf(mine) < 0);
    row.innerHTML = '';
    layers.forEach(function (L, i) {
      var p = el('div', 'st-pill' + (L.m ? ' st-off' : '')), dot = el('span', 'st-dot'); dot.style.background = L.audio ? L.color : SYN[L.y].color; p.appendChild(dot);
      var t = el(L.audio || L.y === HERE ? 'span' : 'a', 'st-name', (i + 1) + '. ' + name(L)); if (t.tagName === 'A') { t.href = L.y + '.html?tape=mine'; t.title = 'Go to ' + name(L) + '. This tape comes too'; } p.appendChild(t);
      function b(text, label, fn) { var x = el('button', '', text); x.setAttribute('aria-label', label + ' ' + name(L)); x.onclick = function () { if (rec || busy) return; fn(); }; p.appendChild(x); }
      b(L.m ? 'Unmute' : 'Mute', L.m ? 'Unmute' : 'Mute', function () { L.m = L.m ? 0 : 1; if (L.g) L.g.bus.gain.setTargetAtTime(L.m ? 0 : 1, ctx.currentTime, 0.01); var w = keep(); render(); if (w) say(w); });
      if (!L.audio) b('Redo', L.y === HERE ? 'Record again:' : 'Go and record again:', function () { redo(L); });
      b('✕', 'Remove', function () { remove(i); });
      row.appendChild(p);
    });
    paint();
  }
  // The strip: a lane for each layer, its notes, and a line showing where the tape is
  function paint() {
    var cv = $('tdView'), show = layers.length || rec; cv.style.display = show ? 'block' : 'none'; if (!show) return;
    var lanes = layers.map(function (L) { return { c: L.audio ? L.color : SYN[L.y].color, b: L.b || 16, n: L.n || [], m: L.m, solid: !!L.audio }; });
    if (rec) lanes.push({ c: '#fb7185', b: rec.beats, n: rec.n.concat(rec.hits.map(function (x) { return [x.ms, 60 + x.h.a % 24, 0, 90]; })), live: true });
    var r = Math.min(3, window.devicePixelRatio || 1), w = cv.clientWidth, h = lanes.length * 16 + 4, c = cv.getContext('2d'); if (!w) return;
    cv.style.height = h + 'px'; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
    var all = lanes.reduce(function (n, L) { return Math.max(n, L.b); }, 4), px = w / all, bms = 60000 / (tapeBpm || hostBpm()), i;
    for (i = 0; i < all; i++) { c.fillStyle = i % 4 ? 'rgba(148,163,184,.1)' : 'rgba(148,163,184,.32)'; c.fillRect(Math.round(i * px), 0, 1, h); }
    lanes.forEach(function (L, k) {
      var y = 2 + k * 16, lo = 127, hi = 0; L.n.forEach(function (x) { lo = Math.min(lo, x[1]); hi = Math.max(hi, x[1]); });
      c.fillStyle = L.c;
      for (var off = 0; off < all; off += L.b) {
        c.globalAlpha = L.m ? 0.05 : 0.13; c.fillRect(off * px + 1, y + 1, L.b * px - 2, 14);
        c.globalAlpha = L.m ? 0.25 : off ? 0.55 : 1; if (L.solid) c.fillRect(off * px + 1, y + 6, L.b * px - 2, 4);
        L.n.forEach(function (x) { var a = off * px + x[0] / bms * px; c.fillRect(a, y + 2 + (hi > lo ? (hi - x[1]) / (hi - lo) : 0.5) * 9, Math.max(3, Math.min(x[3] / bms * px, (off + L.b) * px - a)), 3); });
      }
    });
    c.globalAlpha = 1;
    var t = !ctx || !(playing || rec) ? null : (ctx.currentTime - lag() - (rec ? rec.t0 : began)) * 1000 / bms;
    if (t == null) return;
    if (t >= 0) { c.fillStyle = rec ? '#fb7185' : '#fde68a'; c.fillRect(t % all * px - 1, 0, 2, h); }
  }
  var drawing = false;
  function draw() { if (drawing) return; drawing = true; (function f() { if (!playing && !rec) { drawing = false; paint(); return; } paint(); requestAnimationFrame(f); })(); }
  function redo(L) { if (rec || busy) return; var i = layers.indexOf(L); if (i < 0) return; if (playing) stop(); if (L.y !== HERE) { location.href = L.y + '.html?tape=redo' + i; return; } closeGuest(L); layers.splice(i, 1); replaceAt = i; before = L; render(); record(); if (!busy) putBack(); }

  var CSS = '.st-opts{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.st-opts label{display:inline-flex;align-items:center;gap:7px;min-height:40px;box-sizing:border-box;padding:4px 12px;border-radius:12px;border:1px solid rgba(203,213,225,.16);background:#1f2430;color:#cbd5e1;font:600 13px system-ui,sans-serif;cursor:pointer}.st-opts select{font:700 14px system-ui,sans-serif;background:#1f2430;color:#f1f5f9;border:0;padding:6px 0}.st-opts input{width:18px;height:18px;margin:0;accent-color:#38bdf8}#tdView{display:none;width:100%;margin-top:8px;border-radius:8px;background:#07090e}' +
    '.st-deck{font:13px system-ui,sans-serif}.st-deck .hidden{display:none!important}.st-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.st-title{font-weight:800;color:#fde68a;font-size:13px;margin-right:4px}' +
    '.st-deck .st-row button,.st-deck .st-row label{font:700 14px system-ui,sans-serif;padding:10px 14px;border-radius:12px;border:1px solid rgba(203,213,225,.16);background:#1f2430;color:#f1f5f9;cursor:pointer}.st-deck #tdRecBtn{background:#be123c}.st-deck #tdRedoBtn{background:#b45309}.st-deck #tdPlayBtn{background:#047857}.st-deck #tdShareBtn{background:#1d4ed8}.st-deck #tdStatus{margin-top:8px;font:12px ui-monospace,Menlo,monospace;color:#94a3b8}' +
    '.st-head{display:flex;gap:8px;align-items:center;margin-bottom:10px}#trackDeckBar .st-head button,#trackDeckBar #tdNew{font:700 14px system-ui,sans-serif;min-height:44px;padding:8px 14px;border-radius:12px;border:1px solid rgba(203,213,225,.16);background:#1f2430;color:#f1f5f9;cursor:pointer}.st-main{display:flex;flex-wrap:wrap;gap:8px}#trackDeckBar .st-main>button,#trackDeckBar .st-main>label{min-height:46px!important;font-size:14px}.st-main>#tdRecBtn{flex:3 1 150px}.st-main>#tdNew{flex:1 0 auto}.st-main>#tdPlayBtn,.st-main>#tdShareBtn{flex:1 1 84px;white-space:nowrap;padding-left:8px!important;padding-right:8px!important}.st-main>#tdExportBtn{flex:0 0 48px}.st-main>i{flex-basis:100%;height:0;margin-top:-8px}@media(max-width:359px){#tdShareBtn .sx-tag{display:none}#trackDeckBar .st-main{gap:7px}#trackDeckBar .st-main>button{font-size:13px}#trackDeckBar .st-main>#tdPlayBtn,#trackDeckBar .st-main>#tdShareBtn{flex:1 1 auto;padding-left:4px!important;padding-right:4px!important}#trackDeckBar .st-main>#tdExportBtn{flex:0 0 44px;min-width:44px;padding:0!important}#tdLayersRow .st-pill button{padding:5px 6px}#tdLayersRow .st-pill{font-size:13px;padding-left:9px;gap:5px}}@media(min-width:700px){.st-main>i{display:none}#trackDeckBar .st-main>button{flex:0 1 auto}}#trackDeckBar .st-head #tdName{flex:1;min-width:0;text-align:left;font-size:17px;background:none;border:0;padding:4px 2px;color:#fde68a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#tdName:not(:disabled)::after{content:" ✎";opacity:.6}#trackDeckBar #tdNew[hidden],#tdRedoBtn{display:none!important}' +
    '.st-frame{position:fixed;left:-2000px;top:0;width:390px;height:760px;border:0;opacity:0;pointer-events:none}' +
    '#tdLayersRow{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:6px}#tdLayersRow:not(:empty){margin-top:8px}' +
    '.st-pill{display:flex;align-items:center;gap:6px;padding:3px 4px 3px 12px;border-radius:14px;background:#0f172a;border:1px solid #334155;color:#e2e8f0;font:600 14px system-ui,sans-serif}' +
    '.st-dot{flex:none;width:9px;height:9px;border-radius:50%}.st-name{flex:1;min-width:0;display:flex;align-items:center;min-height:44px;color:inherit;overflow-wrap:anywhere;line-height:1.2}.st-off .st-name{opacity:.5;text-decoration:line-through}' +
    '.st-pill button{font:600 13px system-ui,sans-serif;min-width:44px;min-height:40px;padding:5px 9px;border-radius:11px;border:0;background:#1e293b;color:#cbd5e1;cursor:pointer}' +
    '.st-bring{font:600 12px system-ui,sans-serif;padding:7px 12px;border-radius:99px;border:1px dashed #475569;background:none;color:#cbd5e1;cursor:pointer}' +
    '.st-sheet{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:85;padding:16px}' +
    '.st-card{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;width:100%;max-width:440px;display:flex;flex-direction:column;gap:10px;font:14px/1.45 system-ui,sans-serif;max-height:90vh;overflow:auto}' +
    '.st-card b{font-size:16px}.st-card p{margin:0;color:#cbd5e1}.st-card .st-url{font:13px ui-monospace,Menlo,monospace;word-break:break-all;color:#fde68a}' +
    '.st-card button{font:700 14px system-ui,sans-serif;padding:12px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer;text-align:left}' +
    '.st-card button small{display:block;margin-top:4px;font:400 13px/1.4 system-ui,sans-serif;color:#cbd5e1}.st-card .st-go{background:#1d4ed8;border-color:transparent}.st-card .st-go small{color:#dbeafe}.st-card .st-plain{background:none;text-align:center}';

  function head() {   // its name, the list, and a new one right beside Record
    var h = el('div', 'st-head'), n = el('button'), m = el('button', '', 'My tapes'), f = el('button', '', '+ New tape'), box = $('trackDeckBar').querySelector('.st-title'); n.id = 'tdName'; m.id = 'tdMine'; f.id = 'tdNew';
    n.title = 'Change the name'; n.onclick = function () { if (rec || busy || !layers.length) return; window.SonicExport.ask('What’s this tape called?', { value: title, max: 30, hint: 'Rainy bus', go: 'Name it' }, setName); };
    m.onclick = myTapes; f.onclick = newTape; h.appendChild(n); h.appendChild(m); var top = $('tdRecBtn').parentNode; while (top.parentNode && top.parentNode.id !== 'trackDeckBar') top = top.parentNode;
    top.parentNode.insertBefore(h, top); if (box) box.style.display = 'none';
    // the same row on every synth: Record and + New tape, then Play, Send and the … menu
    var g = el('div', 'st-main'), was = $('tdRecBtn').parentNode; was.insertBefore(g, $('tdRecBtn')); [$('tdRecBtn'), f, el('i'), $('tdPlayBtn'), $('tdShareBtn'), $('tdExportBtn')].forEach(function (x) { g.appendChild(x); }); g.style.flex = '1 1 100%';
    Array.prototype.forEach.call(was.children, function (x) { if (x.tagName === 'SPAN' && /tape deck/i.test(x.textContent)) x.style.display = 'none'; });
  }
  function options() {   // how long, and whether to tidy the timing
    var o = el('div', 'st-opts'), st = $('tdStatus'), top = $('tdRecBtn').parentNode, cv = el('canvas'); cv.id = 'tdView'; cv.setAttribute('aria-hidden', 'true');
    o.innerHTML = '<label>Record <select id="tdBars"><option value="1">1 bar</option><option value="2">2 bars</option><option value="4" selected>4 bars</option></select></label><label><input id="tdSnap" type="checkbox"> Snap to the beat</label>';
    while (top.parentNode && top.parentNode.id !== 'trackDeckBar') top = top.parentNode;
    top.parentNode.insertBefore(o, top.nextSibling); $('tdLayersRow').parentNode.insertBefore(cv, $('tdLayersRow'));
    if (window.sonicBars) $('tdBars').value = String(window.sonicBars);   // a page that knows how long its tune is
    var s = $('tdSnap'); try { s.checked = localStorage.getItem('sonic-snap') !== '0'; } catch (e) { s.checked = true; }
    s.onchange = function () { try { localStorage.setItem('sonic-snap', s.checked ? '1' : '0'); } catch (e) {} say(s.checked ? 'The next thing you record will be tidied onto the beat.' : 'The next thing you record will stay exactly how you played it.'); };
    if (!snaps()) s.parentNode.style.display = 'none';   // a machine is on the beat already, and a slow bow has no beat to go to
    if (spec.clock && core.spec.hello) st.textContent = core.spec.hello;
  }
  function boot() {
    var st = el('style'); st.textContent = CSS; document.head.appendChild(st);
    Object.keys(spec.calls || {}).forEach(function (k) { wrap(k, spec.calls[k]); });
    $('tdRecBtn').onclick = record; $('tdRedoBtn').onclick = function () { redo(mine); };
    $('tdPlayBtn').onclick = function () { if (rec) cancelRec('Stopped. That take was not kept.'); else if (playing) { stop(); say('Stopped'); } else play(); };
    $('tdShareBtn').onclick = share; var more = $('tdExportBtn'), load = $('tdLoadInput'); more.onclick = moreMenu; more.textContent = '⋯'; more.classList.add('sx-more'); more.setAttribute('aria-label', 'More: save files, load files and get help'); more.setAttribute('aria-haspopup', 'dialog');
    (load.closest('label') || load).style.setProperty('display', 'none', 'important');
    $('tdLoadInput').onchange = function (e) { var f = e.target.files[0]; e.target.value = ''; if (f && !rec && !busy) loadFile(f); };
    // The synth goes quiet when its take starts looping, so you hear the tape. Touch it and it's back.
    ['pointerdown', 'keydown', 'click'].forEach(function (ev) { window.addEventListener(ev, function (e) { if (e.target && e.target.closest && e.target.closest('#trackDeckBar,.st-sheet,.sx-menu,.sx-sheet')) return; if (e.isTrusted) hush(false); }, true); });
    options(); head(); render(); window.addEventListener('resize', paint);
    window.addEventListener('pageshow', function (e) { if (e.persisted) away(); }); document.addEventListener('visibilitychange', function () { if (!document.hidden) away(); }); window.addEventListener('sonic-shelf', function () { if (tapes) tapes.draw(); away(); render(); });
    var id = new URLSearchParams(location.search).get('tape'), theirs = /^[\w-]{10,40}$/.test(id || ''), again = /^redo(\d)$/.exec(id || ''); if (!theirs) follow(); if (!id) return;
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
    window.addEventListener('load', function () {
      if (!theirs) { if (layers.length) $('trackDeckBar').scrollIntoView({ block: 'end' }); if (again && layers[+again[1]]) say('Tap Redo on layer ' + (+again[1] + 1) + ' to record it again.'); if (id === 'send') share(); return; }
      var own = Shelf.list().filter(function (r) { return (r.links || []).indexOf(id) >= 0; })[0], added = Shelf.list().some(function (r) { return r.from === id; });
      if (own && openTape(own.id)) { say('This one is yours, so it opened from My tapes.'); $('trackDeckBar').scrollIntoView({ block: 'end' }); return; }
      say('Opening the tape…');
      fetch('/api/tapes/' + id).then(function (r) { if (!r.ok) throw r; return r.json(); }).then(function (j) {
        var t = clean(j.tape), who = /^[A-Z]{1,3}$/.test(j.by) ? j.by : ''; if (!useTape(t, t ? (t.name ? '“' + t.name + '” ' : 'A tape ') + (who ? 'from ' + who + ' ' : '') + 'with ' + plural(t.layers.length) + '. Tap Play, then add yours.' + (added ? ' The one you added to is in My tapes.' : '') : '', { from: id, by: who, visit: true })) return;
        if (window.SonicLog) window.SonicLog.note('play', t.name);
        $('trackDeckBar').scrollIntoView({ block: 'end' });
        script('sonic-card.js', function () { return window.SonicCard; }).then(function () { if (window.SonicCard) window.SonicCard.reportButton($('tdStatus').parentNode); });
      }).catch(function () { follow(); say('That tape has expired or was removed.'); });
    });
  }
  window.SonicTape = {
    _guest: prepareGuest,
    _ready: function (n, api) { var w = waiting[n]; delete waiting[n]; if (w) w(api); },
    live: live, tape: tape, clean: clean, layers: function () { return layers; }, isPlaying: function () { return playing; }, note: note,
    beat: function () { return rec ? { t0: rec.t0, bpm: tapeBpm } : playing ? { t0: began, bpm: tapeBpm } : null; },   // where the beat is, for a page that wants to join in
    setBars: function (n) { var b = $('tdBars'); if (b && !rec) b.value = String(n); }, recording: function () { return !!rec; }
  };
  if (spec && $('trackDeckBar')) boot();
})();

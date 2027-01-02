/* ============================================================
   Sonic Suite: the tape deck (sonic-tape.js)
   A tape holds notes and knob moves, not sound. Playing one opens each layer's synth in a hidden frame
   and plays it again, so a layer made on another synth keeps its own sound and nobody stores audio.
   A tape is a few KB. It travels as a short link, or as a MIDI file that other music apps can open too.

   Tape:  { v: 2, bpm, beats: 16, len: bars from start to end (1 to 16; left out: as long as its longest layer), layers: [Layer], mix: { the settings for the whole mix } }
   Layer: { y: synth page without .html, m: muted, s: { slider id: value }, v: { state at the start }, b: beats long (1 to 16 bars; 16 beats when left out),
            p: [the bars it starts on, from 0] (left out: it goes round and round until the tape ends),
            r: the bpm it was recorded at, when the tape has been sped up or slowed down since (its ms below are at that speed),
            x: { how it sits in the mix, see sonic-mix.js },
            w: what to call it, when the synth's name says too little (a part from Band Room),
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
  var SYN = window.SonicTapeSynths, HERE = (location.pathname.split('/').pop() || '').replace(/\.html$/, ''), ROOM = window.sonicMixRoom, spec = SYN[HERE] || (ROOM && { label: 'Mix Room', color: '#94a3b8' });
  var LENGTHS = [1, 2, 3, 4, 8, 12, 16], TAKES = [1, 2, 3, 4, 8, 16], ROW = 36, TOP = 26, MAX_LAYERS = 8, MAX_EVENTS = 5000, SLOW = 20, FAST = 300, AHEAD = 0.15, SAMPLE_MS = 30;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- shared by the deck and the frames ----------
  function dice(seed) { return function () { seed = (seed + 0x6d2b79f5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  // Synths that pick notes at random must pick the same ones on replay, so each call rolls dice seeded by its place on the tape.
  function seeded(ms, i, fn) { var was = Math.random; Math.random = dice(ms * 31 + i * 7919 + 1); try { return fn(); } finally { Math.random = was; } }
  function round(x) { return typeof x !== 'number' ? x : !isFinite(x) ? 0 : Math.abs(x) < 10 ? Math.round(x * 1000) / 1000 : +x.toPrecision(5); }
  // A synth with no soundstage of its own (sonic-stage.js) gets one here. SonicTapeSynths says which sounds are which part, or it all moves together.
  function stage() {
    if (window.sonicStage || !window.SonicStage) return window.sonicStage; var G = window.__sonicGuest, c = function () { try { return audioCtx; } catch (e) { return null; } }, P = spec.stage, o = { ctx: c, wake: start, bpm: function () { return G ? G.bpm || 112 : hostBpm(); } };
    if (P) {
      var names = typeof P.parts === 'function' ? P.parts() : P.parts, n = names.length, all = ['#fbbf24', '#38bdf8', '#f472b6', '#a3e635', '#c084fc', '#fb923c', '#5eead4', '#f87171'];
      o.parts = names.map(function (x, i) { return { name: x, color: all[i % 8], a: (Math.round(14 * i / (n - 1) - 7) + 36) % 36 }; }); o.after = rewire;
    } else { o.parts = [{ name: spec.label, color: spec.color, a: 0 }]; o.whole = function () { return G ? G.pre : c().sonicMeters && c().sonicMeters[0]; }; }
    o.out = function () { return G ? G.bus : c().sonicGate; };
    var g = window.sonicStage = window.SonicStage(o); g.ours = true; return g;
  }
  // While one of the synth's own functions makes a sound, whatever it plugs into the rest of the synth goes through that sound's place on the stage.
  function router(w) {   // w: the window the audio belongs to
    if (w.__sonicRoute) return w.__sonicRoute; if (!w.BaseAudioContext) return null;
    var R = w.__sonicRoute = { now: null }, made = new WeakSet(), C = w.BaseAudioContext.prototype, N = w.AudioNode.prototype, plug = N.connect;
    Object.getOwnPropertyNames(C).forEach(function (k) {
      if (!/^create/.test(k) || k === 'createBuffer' || k === 'createPeriodicWave') return; var f = C[k];
      C[k] = function () { var n = f.apply(this, arguments); if (R.now) made.add(n); return n; };
    });
    N.connect = function (to) {
      var r = R.now, n = null;
      if (r && arguments.length === 1 && to && to.connect && made.has(this) && !made.has(to) && (!r.only || r.only() === to)) { R.now = null; try { n = r.at(to); } finally { R.now = r; } }
      if (!n) return plug.apply(this, arguments); plug.call(this, n); return to;
    };
    return R;
  }
  function seats() {   // seat: { function: its arguments -> [part, 0 low to 1 high, held] }
    var P = spec.stage, R = P && router(window.__sonicGuest ? window.parent : window); if (!R) return;
    Object.keys(P.seat || {}).forEach(function (name) {
      var real = window[name]; if (typeof real !== 'function') { console.warn('stage: no function ' + name); return; }
      window[name] = function () {
        var x = P.seat[name].apply(null, arguments), g = x && (x[2] ? stage() : window.sonicStage), was = R.now; if (!g || !g.ours) return real.apply(this, arguments);
        var high = x[1] >= 0 ? x[1] : 0.5; R.now = { at: function (to) { return g.node(x[0], high, !!x[2], to); }, only: P.only };
        try { return real.apply(this, arguments); } finally { R.now = was; }
      };
    });
  }
  var wired = new WeakMap();
  function rewire() {   // wires: sounds that never stop, [node, where it goes, part, high]
    var c; try { c = audioCtx; } catch (e) {} if (!c || !spec.stage.wires) return;
    spec.stage.wires().forEach(function (w) {
      if (!w[0] || !w[1]) return; var m = wired.get(w[0]); if (!m) wired.set(w[0], m = new Map());
      var was = m.get(w[1]) || w[1], to = window.sonicStage.node(w[2], w[3], false, w[1]) || w[1]; if (was === to) return;
      try { w[0].disconnect(was); } catch (e) {} w[0].connect(to); m.set(w[1], to);
    });
  }
  function state() { var s = spec.get ? spec.get() : {}, o = {}, g = stage(); if (g && g.ours) s = Object.assign({}, s, { st: g.get() }); Object.keys(s).forEach(function (k) { o[k] = Array.isArray(s[k]) ? s[k].map(round) : round(s[k]); }); return o; }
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
    if (e.id === 'bpmSlider') { if (v >= 20 && v < +e.min) e.min = v; if (v <= FAST && v > +e.max) e.max = v; }   // a tape keeps its speed even where this synth's own slider stops short
    if (e.type === 'checkbox') e.checked = !!v;
    else if (e.type === 'range') { if (typeof v !== 'number' || !isFinite(v)) return; e.value = String(v); }
    else { if (!Array.prototype.some.call(e.options, function (o) { return o.value === v; })) return; e.value = v; }
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---------- guest: this page is one layer, inside someone's tape deck ----------
  // Called by sonic-unlock.js in the frame, before the synth's own script runs.
  function prepareGuest(win) {
    var host = busFor[win.name], g = win.__sonicGuest = { time: null, bus: host.bus, pre: host.ctx.createGain(), ctx: host.ctx }, fns = {};
    g.pre.connect(host.bus); var proxy = new Proxy(host.ctx, {
      get: function (c, k) {
        if (k === 'currentTime') return g.time == null ? c.currentTime : g.time;
        if (k === 'destination') return g.pre;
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
    var G = window.__sonicGuest, L = null, tempo = 0, now = {}, like = {}, els = {};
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
      if (d.st != null && stage() && stage().ours) { stage().set(d.st); delete d.st; }
      if (any && spec.set) spec.set(d);
    }
    var api = {
      load: function (layer, bpm) {
        L = layer; tempo = G.bpm = bpm; at(null, start);
        like = state(); now = {}; controls().forEach(function (e) { els[e.id] = e; });
        api.rewind(null); return window.sonicNeeds ? window.sonicNeeds(L) : null;   // a page with recordings to fetch
      },
      // back to how the synth was set when the recording started
      rewind: function (t) {
        Object.keys(L.s).forEach(function (id) { if (els[id]) at(t, function () { write(els[id], L.s[id]); }); });
        api.rest(t); at(t, function () { apply(L.v); }); api.tempo(tempo, t);
      },
      rest: function (t) { if (spec.rest) at(t, function () { spec.rest(t == null ? audioCtx.currentTime : t); }); },   // every key up, and nothing booked ahead
      parts: function () { return stage() && stage().parts.map(function (p) { return { name: p.name, color: p.color, a: p.a, pin: p.pin }; }); },
      stage: function (st) { at(null, function () { apply({ st: st }); }); },
      tempo: function (bpm, t) { tempo = G.bpm = bpm; if (els.bpmSlider) at(t, function () { write(els.bpmSlider, bpm); }); },
      play: function (ev, t) {
        if (ev[1] === 's') return at(t, function () { apply(ev[2]); });
        if (ev[1] === 'c') return at(t, function () { if (els[ev[2]]) write(els[ev[2]], ev[2] === 'bpmSlider' && L.r ? Math.round(ev[3] * tempo / L.r) : ev[3]); });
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
  if (window.__sonicGuest) { seats(); guest(); return; }

  // ---------- deck: audio ----------
  var Shelf = window.SonicShelf, layers = [], tapeBpm = 0, ctx = null, out = null, busFor = {}, waiting = {}, nextId = 1;
  var tapeMix = null, M = null, mixing = false;   // tapeMix: the settings for the whole mix. M: sonic-mix.js, once it's needed
  var tapeLen = 0, cursor = 0, playing = false, began = 0, timer = null, rec = null, sel = null, busy = false, link = null;

  function hostBpm() { var e = $('bpmSlider'), v = e ? Number(e.value) : typeof bpm !== 'undefined' ? Number(bpm) : 112; return Math.max(SLOW, Math.min(FAST, Math.round(v) || 112)); }
  // The tape goes round as one thing. A layer plays on the bars it was put on (sonic-shelf.js works out which).
  function lenOf(L) { return (L.b || 16) * 60 / (tapeBpm || hostBpm()); }
  function made(L) { return L.r || tapeBpm; }   // the speed its times are written in
  function secs(L, ms) { return ms / 1000 * made(L) / tapeBpm; }   // and when that is at the speed the tape goes now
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
  function closeGuest(L) { if (L.g) { if (M) M.drop(L); try { L.g.bus.disconnect(); L.g.gate.disconnect(); } catch (e) {} if (L.g.frame) { L.g.frame.remove(); delete busFor[L.g.name]; } L.g = null; L.on = false; L.now = null; } L.getting = null; }
  function wire(L) {   // make sure a layer has something to play it with
    if (L.g) return Promise.resolve();
    if (L.audio) { var ab = ctx.createGain(); L.g = { bus: ab, gate: gateFor(ab) }; return Promise.resolve(); }
    return L.getting || (L.getting = openGuest(L.y).then(function (g) { if (!L.getting) { g.frame.remove(); return; } var w = g.api.load(L, tapeBpm); if (!w) { L.g = g; return; } return Promise.race([w, new Promise(function (r) { setTimeout(r, 15000); })]).then(function () { if (L.getting) L.g = g; else g.frame.remove(); }); }, function () { L.getting = null; L.bad = true; }));
  }
  function wireAll() { return audio().then(function () { return Promise.all(layers.map(wire).concat(mixer())); }); }

  // ---------- deck: the mix ----------
  function mixed() { return !!tapeMix || layers.some(function (L) { return L.x; }); }
  function mixer() {   // if sonic-mix.js can't be fetched, the tape plays without its mix
    if (!ROOM && !mixed()) { mixing = false; return Promise.resolve(); }
    return script('sonic-mix.js', function () { return window.SonicMix; }).then(function () { if (!window.SonicMix) return; if (!M) M = window.SonicMix(ctx, out, { compare: !!ROOM }); mixing = true; M.sync(layers, tapeMix, tapeBpm, cursor); });
  }
  function remix() { if (M && mixing) M.sync(layers, tapeMix, tapeBpm, cursor); }
  function hits(L, from, to) {   // when its notes start, between two moments
    var o = [], all = loopLen(), one = barSec(), sp = spots(L), k, drum = L.n.filter(function (x) { return x[4] && (x[1] === 35 || x[1] === 36); }), ns = drum.length ? drum : L.n;   // on a drum machine, that's the kick
    for (k = Math.floor((from - began) / all); k <= Math.floor((to - began) / all); k++) sp.forEach(function (b, i) {
      var a = began + k * all + b * one, end = Math.min(a + lenOf(L), began + k * all + (i + 1 < sp.length ? sp[i + 1] * one : all)); if (a > to || end < from) return;
      ns.forEach(function (x) { var t = a + secs(L, x[0]); if (t > from && t <= to && t < end && o.indexOf(t) < 0) o.push(t); });
    });
    return o;
  }

  // ---------- deck: playing ----------
  function on(L) { if (!L.on) { L.g.to = mixing ? M.input(L) : out; L.g.gate.connect(L.g.to); L.on = true; } }
  function off(L) { if (L.on) { try { L.g.gate.disconnect(L.g.to); } catch (e) {} L.on = false; } L.sleep = 0; }   // unplugged, a synth costs the phone nothing
  function cue(L, t) {   // be ready to play from t on
    L.at = t; L.now = null; L.fresh = true; L.until = 0; if (!L.g) return; off(L); on(L);
    L.g.bus.gain.cancelScheduledValues(0); L.g.bus.gain.setValueAtTime(L.m ? 0 : 1, ctx.currentTime); L.g.gate.gain.cancelScheduledValues(0); L.g.gate.gain.setValueAtTime(1, ctx.currentTime);
  }
  function turnAt(L, t, inside) {   // -> { t, end }: its next turn from t on, or with inside, the one t is in the middle of
    var all = loopLen(), one = barSec(), sp = spots(L), n = Math.floor((t - began + 1e-4) / all), k, i;
    for (k = n; k < n + 2; k++) for (i = 0; i < sp.length; i++) {
      var a = began + k * all + sp[i] * one, end = Math.min(a + lenOf(L), began + k * all + (i + 1 < sp.length ? sp[i + 1] * one : all));
      if (L.until) { if (a > L.until - 1e-3) return null; end = Math.min(end, L.until); }   // a new take is about to go over it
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
    L.g.api.rewind(L.at); x.i = 0; while (x.i < L.e.length && x.t + secs(L, L.e[x.i][0]) < L.at - 1e-3) { if (typeof L.e[x.i][1] !== 'number') L.g.api.play(L.e[x.i], L.at); x.i++; }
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
        var ev = x.i < 0 ? null : L.e[x.i], t = x.t + (ev ? secs(L, ev[0]) : 0);
        if (x.i >= L.e.length || t >= x.end - 1e-4) {   // that turn is over
          if (x.end > to) return; L.at = x.end; L.now = null; var next = L.m ? null : turnAt(L, x.end);
          if (!next || next.t > x.end + 0.001) { if (!L.audio) L.g.api.rewind(Math.max(x.end, now)); rest(L, x.end, next); }
          continue;
        }
        if (t > to) return;
        x.i++;
        if (L.audio) { if (now - t < 0.3) { var s = L.src = ctx.createBufferSource(); s.buffer = L.audio; s.playbackRate.value = tapeBpm / made(L); s.connect(L.g.bus); s.start(Math.max(t, now)); s.stop(Math.max(t, now) + x.end - x.t); } }
        else if (!ev) L.g.api.rewind(Math.max(t, now));
        else if (typeof ev[1] !== 'number' || now - t < 0.25) { L.g.api.play(ev, Math.max(t, now)); if (L.y === HERE && !L.m) light(L, ev, t - now); }   // after a stall, keep the knobs right but don't machine-gun the notes
      }
    });
    if (mixing) M.tick({ now: now, to: to, began: began, one: barSec(), all: tapeBars(), hits: hits });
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
    if (cursor > tapeBars()) cursor = 0;
    if (playing && !rec) { shift(now - ((now - began) % was) % all, now); feed(); }
    var w = keep(); render(); if (w) say(w);
  }
  // Moving a sound on this page's soundstage moves it on one track of the tape as well: the one that's open, or the newest. Each track keeps its own places and orbit
  var moving = null;
  function placed() { var a = layers.filter(function (L) { return L.y === HERE && !L.audio; }); return a.indexOf(sel) >= 0 ? [sel] : visit ? [] : a.slice(-1); }
  function restage(st) {
    if (rec || busy || peek) return; var a = placed(); if (!a.length) return; seat(a, st);
    if (a[0] !== sel && layers.filter(function (L) { return L.y === HERE && !L.audio; }).length > 1) say('That moved your newest ' + name(a[0]) + ' track. For another one, tap its name, then ⋯ and Soundstage.');
  }
  function seat(a, st) {
    a.forEach(function (L) { L.v = Object.assign({}, L.v, { st: st }); L.e.forEach(function (e) { if (e[1] === 's' && e[2] && e[2].st != null) { e[2] = Object.assign({}, e[2]); delete e[2].st; } }); if (L.g && L.g.api) L.g.api.stage(st); });
    clearTimeout(moving); moving = setTimeout(function () { moving = null; if (!rec && !busy && !peek) { var w = keep(); if (w) say(w); } }, 500);
  }
  function stageFor(L) {   // one track's own soundstage. Its page knows what the parts are.
    if (rec || busy || peek) return; say('Opening the soundstage…');
    audio().then(function () { return wire(L); }).then(function () {
      var ps = L.g && L.g.api && L.g.api.parts(); if (!ps || rec || peek || layers.indexOf(L) < 0) { say(ps ? '' : 'That synth could not open. Check your connection and try again.'); return; } say('');
      var S = window.SonicStage({ solo: true, title: 'Soundstage: ' + name(L), parts: ps, ctx: function () { return ctx; }, wake: audio, bpm: function () { return tapeBpm; }, onChange: function (st) { if (layers.indexOf(L) >= 0) seat([L], st); } });
      if (L.v.st) S.set(L.v.st); S.sheet();
    });
  }
  function stageOf() { var a = placed(); return a.length ? a[a.length - 1].v.st : null; }
  // Speed. The notes stay as they were recorded, and are played sooner or later. It can change while the tape goes.
  var home = 0;   // the speed it had when it was opened
  function retime(b) {
    b = Math.max(SLOW, Math.min(FAST, Math.round(b))); if (rec || busy || peek || !layers.length || b === tapeBpm) return;
    var old = tapeBpm, k = old / b, t = ctx ? ctx.currentTime : 0, to = function (x) { return t + (x - t) * k; };
    layers.forEach(function (L) { if (!L.r) L.r = old; if (L.r === b) delete L.r; }); tapeBpm = b;
    if (playing) began = to(began);
    layers.forEach(function (L) {
      if (playing) { if (L.now) { L.now.t = to(L.now.t); L.now.end = to(L.now.end); } if (L.at > t) L.at = to(L.at); if (L.src) L.src.playbackRate.value = b / made(L); }
      if (L.g && L.g.api) L.g.api.tempo(b, playing ? t : null);
    });
    if ($('bpmSlider')) write($('bpmSlider'), b); remix(); if (playing) feed(); speedo();
  }
  function retimed() {   // the slider was let go
    if (rec || busy || peek || !layers.length) return; Shelf.undo(); if (playing && spec.clock && core.isPlaying()) { core.stop(); core.play(); }   // the page finds the tape's beat again
    var w = keep(); say(w || tapeBpm + ' bpm' + (tapeBpm === home ? '.' : tapeBpm < home ? ', slower than it was. ' : ', faster than it was. ') + (tapeBpm === home ? '' : 'Tap the number to go back to ' + home + '.'));
  }
  function speedo() { var i = $('tdSpeed'), n = $('tdSpeedNow'); i.value = String(100 * Math.log(tapeBpm / SLOW) / Math.log(FAST / SLOW)); n.textContent = tapeBpm + ' bpm'; n.disabled = tapeBpm === home; n.setAttribute('aria-label', tapeBpm + ' beats a minute' + (tapeBpm === home ? '' : '. Go back to ' + home)); i.setAttribute('aria-valuetext', tapeBpm + ' beats a minute'); }
  function mute(L) {
    arrange(function () { L.m = L.m ? 0 : 1; if (L.g) { L.g.bus.gain.setTargetAtTime(L.m ? 0 : 1, ctx.currentTime, 0.01); if (playing && !L.m && !L.now) cue(L, ctx.currentTime); } });
  }
  function light(L, ev, wait) {   // the pads on this page light up when its own layers play
    if (!spec.show || typeof ev[1] !== 'number') return;
    setTimeout(function () { if (playing && !L.m && !document.hidden) try { spec.show(L.f[ev[1]], ev.slice(2)); } catch (e) {} }, Math.max(0, wait * 1000));
  }
  function run(t0, bar) { playing = true; if (mixing) { M.stop(); remix(); } began = t0 - (bar || 0) * barSec(); layers.forEach(function (L) { cue(L, t0); }); clearInterval(timer); timer = setInterval(feed, 50); feed(); render(); draw(); }
  function stop() {
    playing = false; clearInterval(timer); timer = null; if (mixing) M.stop();
    layers.forEach(function (L) { L.now = null; L.at = null; if (L.src) { try { L.src.stop(); } catch (e) {} L.src = null; } if (L.g) { if (L.g.api && L.g.api.rest) L.g.api.rest(ctx.currentTime); L.g.bus.gain.cancelScheduledValues(0); L.g.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(function () { if (!playing && L.g) off(L); }, 200); } });
    render();
  }
  // Where the tape is, in bars from the start. Paused, that is the cursor.
  function where() { return Math.max(0, ((ctx.currentTime - lag() - began) / barSec()) % tapeBars()); }
  function pause() { var at = peek ? 0 : Math.floor(where() * 4 + 0.02) / 4; stop(); if (peek) { say('Stopped'); return; } cursor = at; paint(); say('Paused at bar ' + (Math.floor(at) + 1) + '.'); }   // on the beat, so it comes back in time
  function inStep(t0, bar) { if (spec.clock && core.isPlaying() && core.state.bpm === tapeBpm) { core.stop(); core.play(t0 + (Math.ceil(bar) - bar) * barSec()); } }   // the page is going too: its loop starts with a bar of the tape
  function goTo(bar) { cursor = bar; if (playing) { var t0 = ctx.currentTime + 0.05; run(t0, bar); inStep(t0, bar); } else render(); }
  function wind(d) {   // back or on, a bar at a time
    if (rec || busy || peek || !layers.length) return; var all = tapeBars(), at;
    if (playing) { at = where(); at = d > 0 ? Math.floor(at) + 1 : at % 1 > 0.25 ? Math.floor(at) : Math.floor(at) - 1; goTo((at + all) % all); say('Bar ' + (cursor + 1)); return; }
    goTo(d > 0 ? Math.min(Math.floor(cursor) + 1, all < 16 ? all : all - 1) : Math.max(0, Math.ceil(cursor) - 1));
    say(cursor === all ? 'The end. Record from here and the tape gets longer.' : 'Bar ' + (cursor + 1));
  }
  function winder(b, d) {   // tap for one bar, hold to keep going
    var to = 0, held = false, off = function () { clearTimeout(to); clearInterval(to); to = 0; };
    b.onpointerdown = function () { held = false; off(); to = setTimeout(function () { held = true; wind(d); to = setInterval(function () { wind(d); }, 170); }, 400); };
    b.onpointerup = b.onpointerleave = b.onpointercancel = off; b.oncontextmenu = function (e) { e.preventDefault(); };
    b.onclick = function () { if (!held) wind(d); held = false; };
  }
  function play() {
    if (busy) return;
    if (!layers.length) {   // nothing recorded, so Play starts the synth itself, if it plays by itself
      var own = document.querySelector('#goBtn,#go,#playBtn,#startBtn,main .b.go,.wrap .b.go'), on = own && /■|❚/.test(own.textContent);
      if (own && own.offsetParent && (on || /▶/.test(own.textContent))) { own.click(); say(on ? '' : 'Nothing’s recorded yet, so this is just the synth. To make a tape, tap Record.'); } else say('Nothing’s recorded yet. Tap Record, then play something.'); return;
    }
    var my = ++turn; busy = true; say('Getting the synths ready…');
    if (!peek && $('bpmSlider')) write($('bpmSlider'), tapeBpm);
    wireAll().then(function () {
      if (my !== turn) return; busy = false;
      if (!layers.length) return;
      if (ctx.state !== 'running') { say('Tap Play again to start the sound.'); return; }
      var t0 = ctx.currentTime + 0.12; if (cursor >= tapeBars()) cursor = 0; run(t0, peek ? 0 : cursor); inStep(t0, peek ? 0 : cursor);
      var bad = layers.filter(function (L) { return L.bad && !L.g; }).length;
      say(bad ? bad + (bad === 1 ? ' layer' : ' layers') + ' could not open. Check your connection and tap Play again.' : 'Playing ' + layers.filter(function (L) { return !L.m; }).length + ' of ' + layers.length + ' at ' + tapeBpm + ' BPM' + (mixing && mixed() ? ', with its mix' : ''));
    }, function () { if (my !== turn) return; busy = false; say('Could not start the sound. Try again.'); });
  }
  // Play in the list: another tape has the deck for a moment, and the open one is put back afterwards
  var peek = null, turn = 0;
  function listen(id) {
    if (rec || (busy && !peek)) return;
    var was = heard(); if (was === id) { if (peek) unpeek(); else stop(); return; }
    if (peek) unpeek(); if (cur && !visit && cur.id === id) { play(); return; }
    var r = Shelf.get(id), t = r && clean(r.tape); if (!t) { say('That tape would not open.'); return; }
    hear(id, t);
  }
  function hear(id, t) { if (playing) stop(); peek = { id: id, layers: layers, bpm: tapeBpm, len: tapeLen, mix: tapeMix }; layers = t.layers; tapeBpm = t.bpm; tapeLen = t.len; tapeMix = t.mix || null; play(); tapes.draw('p' + id); }
  function unpeek() { if (!peek) return; turn++; busy = false; if (playing) stop(); layers.forEach(closeGuest); layers = peek.layers; tapeBpm = peek.bpm; tapeLen = peek.len; tapeMix = peek.mix; peek = null; render(); }
  function heard() { return peek ? peek.id : playing && cur && !visit ? cur.id : ''; }

  // ---------- deck: recording ----------
  var inside = 0;
  function put(ev) { if (rec.e.length < MAX_EVENTS) rec.e.push(ev); }
  function tapeMs(t, early) { var x = t - rec.t0; return x > -0.12 && x < 0 && early ? 0 : Math.round(x * 1000); }
  function inTwelves() {   // is the tape already counting in twelves? True when a good part of a layer sits on twelfths of a bar and not on 16ths.
    var a = 20000 / tapeBpm, b = 15000 / tapeBpm, off = function (t, q) { return Math.abs(t - Math.round(t / q) * q); };
    return layers.some(function (l) { var n = 0, k = 0; (l.e || []).forEach(function (e) { if (typeof e[0] !== 'number') return; n++; if (off(e[0], a) < 9 && off(e[0], b) > 20) k++; }); return n > 5 && k / n > 0.25; });
  }
  function snap(ms) {   // to the nearest 16th, or twelfth of a bar when the page is counting in twelves (core.grid). The very end belongs to the start.
    if (!rec.snap || ms < 0) return ms; var q = ((window.core && window.core.grid === 12) || rec.twelve ? 20000 : 15000) / tapeBpm, x = Math.round(Math.round(ms / q) * q); return x >= rec.ms - 1 ? 0 : x;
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
      if (c.after) ms = Math.min(Math.max(ms, (rec.ends[c.after + ':' + a[0]] || 0) + 20), Math.round(rec.ms) - 13); rec.ends[name + ':' + a[0]] = ms;   // a key-up never lands before its own key-down, wherever Snap put that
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
      if (spec.first) { var n0 = rec.e.length; spec.first().forEach(function (c) { var i = rec.f.indexOf(c[0]); if (i < 0) i = rec.f.push(c[0]) - 1; put([0, i].concat(c.slice(1).map(round))); }); if (spec.firstFirst) rec.e = rec.e.splice(n0).concat(rec.e); }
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

  // One synth, one track: a new take goes over this synth's own old one, for the bars it covers. Everybody else's stay.
  function lives() { try { return localStorage.getItem('sonic-live') === '1'; } catch (e) { return false; } }
  function mine() {   // the takes a new one goes over: the last one (or the one that's open), and any others in line with it. A part under it stays.
    if (visit) return []; var all = layers.filter(function (L) { return L.y === HERE && !L.m && !L.audio; }).reverse(), set = [], used = {};   // and never the part a cousin sent
    if (all.indexOf(sel) > 0) all.unshift(all.splice(all.indexOf(sel), 1)[0]);
    all.forEach(function (L) { var b = []; spots(L).forEach(function (x) { for (var k = 0; k < (L.b || 16) / 4; k++) b.push(x + k); }); if (b.some(function (k) { return used[k]; })) return; b.forEach(function (k) { used[k] = 1; }); set.push(L); });
    return set;
  }
  function photo() { return { len: tapeLen, ls: layers.map(function (L) { return { L: L, p: L.p, b: L.b, e: L.e, n: L.n }; }) }; }
  function putBack(w) { layers = w.ls.map(function (x) { var L = x.L; if (x.p) L.p = x.p; else delete L.p; L.b = x.b; L.e = x.e; L.n = x.n; L.until = 0; return L; }); tapeLen = w.len; }
  function cut(L, beats) {   // keep only the first part of a take
    var ms = beats * 60000 / made(L); L.b = beats; L.e = L.e.filter(function (e) { return e[0] < ms - 1; });
    L.n = L.n.filter(function (n) { return n[0] < ms - 1; }).map(function (n) { n = n.slice(); n[3] = Math.min(n[3], Math.max(20, Math.round(ms - n[0]))); return n; });
  }
  function clear(next, bar, only, top) {   // make room for the take. -> where it goes in the list
    var size = next.b / 4, at = layers.length, sp = next.p || null;
    (only ? [only] : top ? [] : mine()).forEach(function (L) {
      var was = spots(L).slice(), len = (L.b || 16) / 4, left = only || !sp ? [] : was.filter(function (x) { return x + len <= bar || x >= bar + size; }), into = only || !sp ? [] : was.filter(function (x) { return x < bar && x + len > bar; });
      if (left.length) L.p = left; else if (into.length) { L.p = [into[0]]; cut(L, (bar - into[0]) * 4); } else { at = Math.min(at, layers.indexOf(L)); layers.splice(layers.indexOf(L), 1); }
      L.until = 0;
    });
    return Math.min(at, layers.length);
  }
  function longer(n) { return LENGTHS.filter(function (k) { return k >= n; })[0] || 16; }

  function record(only, top) {   // only: do this layer again. top: leave the old take where it is and add another.
    if (rec) { stopRec(); return; }
    if (location.protocol === 'file:') { say('Recording only works on the website: sonic-suite.fly.dev'); return; }   // a page opened from disk may not talk to its layers
    if (busy) return;
    if (layers.length >= MAX_LAYERS && !only && (top || !mine().length)) { say('A tape holds ' + MAX_LAYERS + ' layers. Remove one to add another.'); return; }
    if ((!cur || visit) && Shelf.count() >= Shelf.MAX) { say(Shelf.full()); return; }
    var now = lives(), roll = now && playing && !peek && !only;   // roll: the tape keeps going and the take comes in on it
    Shelf.undo(); busy = true; if (playing && !roll) stop();
    if (!layers.length) tapeBpm = home = hostBpm(); else if ($('bpmSlider')) write($('bpmSlider'), tapeBpm);   // what you add is in time
    var was = photo(), all = tapeBars(), beats = only ? only.b || 16 : +$('tdBars').value * 4, bar = only ? (only.p ? only.p[0] || 0 : 0) : Math.min(Math.floor(cursor), 15), next = { y: HERE, m: 0, b: beats, e: [], n: [] };
    function fit() {   // it stops where the tape does, unless it starts at the end or is the longest thing on it
      if (!only) {
        if (roll || (bar && bar < all)) beats = Math.min(beats, (all - bar) * 4);
        else if (bar + beats / 4 > 16) beats = (16 - bar) * 4;
      }
      if (bar || roll) hold(); if (tapeLen && bar + beats / 4 > tapeLen) tapeLen = longer(bar + beats / 4);
      next.b = beats; if (only ? only.p : bar || (!top && mine().some(function (L) { return L.p; }))) next.p = only ? only.p : [bar];
    }
    say('Getting ready…');
    audio().then(function () { return Promise.all([openGuest(HERE)].concat(layers.map(wire), mixer())); }).then(function (r) {
      busy = false;
      if (ctx.state !== 'running') { r[0].frame.remove(); render(); say('Tap Record again to start the sound.'); return; }
      if (roll && !playing) roll = false;
      var beat = 60 / tapeBpm, one = 4 * beat, go = spec.run && spec.run.auto, lead = spec.run && spec.run.lead ? spec.run.lead() : 0, t = ctx.currentTime, t0, i; if (typeof go === 'function') go = go();
      var going = now && spec.clock && core.isPlaying();   // live, and the page is already playing: leave it alone
      if (roll) {
        var soon = t + 0.25 + (going ? 0 : lead), n;
        if (beats / 4 >= all) { bar = 0; n = Math.ceil((soon - began) / loopLen()); t0 = began + n * loopLen(); }   // as long as the tape: from the top
        else { n = Math.ceil((soon - began) / one); t0 = began + n * one; bar = n % all; }
      } else if (going) t0 = t + (Math.ceil((core.nowAbs() + 1) / 16) * 16 - core.nowAbs()) * core.stepDur();
      else t0 = t + 0.15 + (now ? (go ? lead : 0) : 4 * beat);
      fit(); hush(false); latest = null;
      var free = now && !layers.length && !go;   // nothing to keep time with, so nothing is moved onto a beat
      rec = { t0: t0, bar: bar, go: go, next: next, was: was, only: only, top: top, at: 0, beats: beats, snap: !free && snapOn() && snaps(), twelve: inTwelves(), ms: lenOf(next) * 1000, e: [], n: [], f: [], held: {}, hits: [], moved: {}, ends: {}, v: null, guest: r[0], clicks: [], timers: [] };
      var room = function () { rec.at = clear(next, bar, only, top); };
      if (roll) { if (!top) mine().forEach(function (L) { L.until = t0; if (L.now) L.now.end = Math.min(L.now.end, t0); }); rec.timers.push(setTimeout(function () { room(); render(); }, (t0 - t) * 1000)); } else room();
      if (!now) {
        for (i = 0; i < 4; i++) rec.clicks.push(click(t0 - (4 - i) * beat, true));
        if (!layers.some(function (L) { return !L.m; }) && !go) for (i = 0; i < beats; i++) rec.clicks.push(click(t0 + i * beat, false));   // nothing to play along with yet
      }
      if (go && !going) {   // machines start themselves on the first beat
        if (running()) press();
        rec.timers.push(setTimeout(function () { if (spec.run.reset) spec.run.reset(); if (!running()) press(true, t0); if (spec.run.reset) spec.run.reset(); }, (t0 - lead - ctx.currentTime) * 1000));
      }
      if (layers.length && !roll) run(t0, bar);
      rec.tick = setInterval(function () {
        var x = ctx.currentTime - t0;
        sample();
        var lab = x < 0 ? '■ In ' + Math.ceil(-x / beat) : '■ Bar ' + Math.min(beats / 4, 1 + Math.floor(x / one)) + '/' + beats / 4; if ($('tdRecBtn').textContent !== lab) $('tdRecBtn').textContent = lab;
        if (x * 1000 >= rec.ms) finish(next);
      }, SAMPLE_MS);
      say((now ? t0 - t > 0.5 ? 'Keep going. It starts at bar ' + (bar + 1) + '.' : 'Recording.' : 'Four clicks, then play' + (bar ? ', from bar ' + (bar + 1) : '') + '.') + ' It stops after ' + bars(beats) + ', or when you press Stop.'); render(); draw();
    }, function () { busy = false; render(); say('Could not get ready. Check your connection and try again.'); });
  }
  function endRec() { var r = rec; clearInterval(r.tick); r.timers.forEach(clearTimeout); r.clicks.forEach(function (o) { try { o.stop(); } catch (e) {} }); rec = null; return r; }
  function cancelRec(msg) {
    var r = endRec(); r.guest.frame.remove(); if (playing) stop(); putBack(r.was);
    if (r.go && running()) press();
    say(msg); render();
  }
  function stopRec() {   // Stop keeps what you played, to the nearest whole bar
    var x = (ctx.currentTime - rec.t0) / barSec(); if (x < 0.25 || !rec.v) { cancelRec('Stopped before it got going. Nothing was recorded.'); return; }
    sample(); var b = Math.max(1, Math.min(rec.beats / 4, Math.round(x))) * 4, L = rec.next;
    if (b < rec.beats) {
      var ms = b * 60000 / tapeBpm, inside = function (q) { return (q.ms == null ? q[0] : q.ms) < ms - 1; };
      rec.beats = L.b = b; rec.ms = ms; rec.e = rec.e.filter(inside); rec.n = rec.n.filter(inside); rec.hits = rec.hits.filter(inside); Object.keys(rec.held).forEach(function (n) { if (rec.held[n] >= ms) delete rec.held[n]; });
      putBack(rec.was); if (rec.bar) hold(); if (tapeLen && rec.bar + b / 4 > tapeLen) tapeLen = longer(rec.bar + b / 4); rec.at = clear(L, rec.bar, rec.only, rec.top);   // it needs less room than it asked for
    }
    finish(L, true);
  }
  function finish(L, halt) {   // halt: you pressed Stop. Otherwise the tape goes round, new take and all.
    settle(); tones(Math.round(rec.ms));
    Object.keys(rec.held).forEach(function (n) { rec.n.push([rec.held[n], +n, 96, Math.max(30, Math.round(rec.ms) - rec.held[n]), 0].concat(spec.programs ? [spec.programs[core.voice]] : [])); });
    var r = endRec(), quiet = !r.n.length && !r.e.length, warn = spec.warn ? spec.warn() : '';
    if (spec.clock) spec.went = !!r.go;
    if (running()) press();   // the tape takes over from here
    if (spec.clock && core.afterTake) core.afterTake();
    if (quiet) { r.guest.frame.remove(); if (playing) stop(); putBack(r.was); say('Nothing played that time. Tap Record and have another go.'); render(); return; }
    hush(!halt);
    L.s = r.s; L.v = r.v; L.f = r.f; L.n = r.n.sort(function (a, b) { return a[0] - b[0]; });
    L.e = r.e.map(function (e, i) { return [e, i]; }).sort(function (a, b) { return a[0][0] - b[0][0] || a[1] - b[1]; }).map(function (x) { return x[0]; });
    L.g = r.guest; delete L.r; L.g.api.load(L, tapeBpm);
    var was = loopLen(), old = r.only || (r.was.ls.filter(function (x) { return layers.indexOf(x.L) < 0 && x.L.x; })[0] || {}).L; if (old && old.x) L.x = old.x;   // the same place in the mix
    layers.splice(Math.min(r.at, layers.length), 0, L); sel = L; if (mixing || L.x) { if (!playing) mixer(); else remix(); }
    var over = r.was.ls.some(function (x) { return layers.indexOf(x.L) < 0 || x.L.b !== x.b || x.L.p !== x.p; }); r.was.ls.forEach(function (x) { if (layers.indexOf(x.L) < 0) closeGuest(x.L); });
    var t0 = r.t0 + r.ms / 1000;
    var next = (r.bar + r.beats / 4) % tapeBars();
    if (halt) { if (playing) stop(); cursor = r.bar; } else if (playing) { cue(L, t0); if (Math.abs(was - loopLen()) > 1e-6) shift(t0 - next * barSec(), t0); feed(); } else run(t0, next);
    warn = keep(true) || warn; render(); if (window.SonicLog) window.SonicLog.note('record');
    if (over) Shelf.undo('That went over your last ' + name(L) + ' take', function () { if (rec || busy) return; if (playing) stop(); closeGuest(L); putBack(r.was); sel = null; var w = keep(); render(); say(w || 'Your last take is back.'); });
    say(warn || 'Got it. ' + bars(L.b) + ' of ' + name(L) + '. ' + (tapeBars() > r.beats / 4 ? 'Tap its bars to choose when it plays.' : 'For a longer tune, change Loop to 8 or 16.'));
  }

  // ---------- tapes in and out ----------
  function data(L) { var o = { y: L.y, m: L.m ? 1 : 0, b: L.b || 16, s: L.s, v: L.v, f: L.f, e: L.e, n: L.n }; if (L.w) o.w = L.w; if (L.p) o.p = L.p; if (L.x) o.x = L.x; if (L.r && L.r !== tapeBpm) o.r = L.r; return o; }
  function tape() { var t = { v: 2, bpm: tapeBpm, beats: 16, layers: layers.filter(function (L) { return !L.audio; }).map(data) }; if (tapeLen) t.len = tapeLen; if (tapeMix) t.mix = tapeMix; if (title) t.name = title; return t; }
  // What it's called, and the tape it was built on (its id), if somebody sent one
  var title = '', from = '', by = '';
  // cur: its place in My tapes, or null before the first layer. visit: somebody else's, playing here but not ours yet.
  var cur = null, visit = false, tapes = null;
  function tidyName(n) { return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim() : ''; }
  function setName(n) { n = tidyName(n); if (n === title) return; title = n; var w = keep(); render(); if (w) say(w); }
  function num(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
  function plain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  // A layer's mix and the tape's, in the right shape, with everything that does nothing left out. -> undefined when there's nothing left
  function some(o) { return Object.keys(o).length ? o : undefined; }
  function tidyX(x) {
    if (!plain(x)) return undefined; var o = {}, to = function (v, d) { var m = Math.pow(10, d); return Math.round(v * m) / m; }, lim = function (k, lo, hi, none) { if (num(x[k], lo, hi) && x[k] !== none) o[k] = to(x[k], 1); };
    lim('lv', -60, 6, 0); lim('cut', 20, 400); lim('lo', -12, 12, 0); lim('mi', -12, 12, 0); lim('hi', -12, 12, 0); lim('sq', 0, 100, 0); lim('rm', 0, 100, 0); lim('ec', 0, 100, 0); lim('w', 0, 200, 100);
    ['id', 'dk'].forEach(function (k) { if (num(x[k], 1, 9999) && x[k] % 1 === 0) o[k] = x[k]; });
    if (Array.isArray(x.p) && num(x.p[0], -1, 1) && num(x.p[1], -1, 1)) o.p = [to(x.p[0], 2), to(x.p[1], 2)];
    var used = {}, k = Array.isArray(x.k) ? x.k.filter(function (a) { return Array.isArray(a) && num(a[0], 1, 15) && a[0] % 1 === 0 && !used[a[0]] && num(a[1], -60, 6) && num(a[2], -1, 1) && num(a[3], -1, 1) && (used[a[0]] = 1); }).slice(0, 8).map(function (a) { return [a[0], to(a[1], 1), to(a[2], 2), to(a[3], 2), a[4] ? 1 : 0]; }).sort(function (a, b) { return a[0] - b[0]; }) : []; if (k.length) o.k = k;
    var v = x.mv; if (plain(v) && num(v.b, 0.25, 256)) { var q = Array.isArray(v.q) ? v.q.slice(0, 64) : null; if (q && q.length >= 4 && q.length % 2 === 0 && q.every(function (n) { return num(n, -1, 1); })) o.mv = { b: v.b, m: v.m === 1 || v.m === 2 ? v.m : 0, q: q.map(function (n) { return to(n, 2); }) }; else if (!q) o.mv = { b: v.b, c: v.c < 0 ? -1 : 1 }; }
    return some(o);
  }
  function tidyMix(m) {
    if (!plain(m)) return undefined; var o = {}; if (m.rk === 1 || m.rk === 2) o.rk = m.rk; if (m.et === 0 || m.et === 2 || m.et === 3) o.et = m.et; if (num(m.gl, 1, 100)) o.gl = Math.round(m.gl); if (m.ld) o.ld = 1; return some(o);
  }
  function clean(t) {   // a tape we didn't make -> one we can trust the shape of, or null
    if (!plain(t) || t.v !== 2 || !num(t.bpm, SLOW, FAST) || t.beats !== 16 || !Array.isArray(t.layers)) return null;
    var ls = t.layers.slice(0, MAX_LAYERS).filter(function (L) { return plain(L) && typeof L.y === 'string' && Object.prototype.hasOwnProperty.call(SYN, L.y) && Array.isArray(L.e) && Array.isArray(L.n) && Array.isArray(L.f); }).map(function (L) {
      var b = num(L.b, 4, 64) && L.b % 4 === 0 ? L.b : 16, p = Array.isArray(L.p) ? L.p.filter(function (x, i) { return num(x, 0, 15) && x % 1 === 0 && L.p.indexOf(x) === i; }).sort(function (a, c) { return a - c; }) : undefined, spd = num(L.r, SLOW, FAST) ? L.r : undefined, ms = b * 60000 / (spd || t.bpm);
      return {
        r: spd, y: L.y, m: L.m ? 1 : 0, b: b, p: p, x: tidyX(L.x), w: tidyName(L.w).slice(0, 18) || undefined, s: plain(L.s) ? L.s : {}, v: plain(L.v) ? L.v : {}, f: L.f.slice(0, 16).map(String),
        e: L.e.slice(0, MAX_EVENTS).filter(function (e) {
          return Array.isArray(e) && e.length < 12 && num(e[0], 0, ms) && (e[1] === 's' ? plain(e[2]) : e[1] === 'c' ? typeof e[2] === 'string' : num(e[1], 0, 15) &&
            e.slice(2).every(function (x) { return x === null || num(x, -1e6, 1e6) || typeof x === 'boolean' || (typeof x === 'string' && x.length < 24); }));
        }).map(function (e) { return e.map(function (x) { return x === null ? undefined : x; }); }).sort(function (a, b) { return a[0] - b[0]; }),
        n: L.n.slice(0, MAX_EVENTS).filter(function (n) { return Array.isArray(n) && num(n[0], 0, ms + 2000) && num(n[1], 0, 127) && num(n[2], 0, 127) && num(n[3], 0, 60000) && (n[5] == null || num(n[5], 0, 127)); })
      };
    });
    return ls.length ? { bpm: t.bpm, len: LENGTHS.indexOf(t.len) >= 0 ? t.len : 0, layers: ls, mix: tidyMix(t.mix), name: tidyName(t.name) } : null;
  }
  // Saves the open tape. ours: this makes a visitor ours (a new layer, or it was sent on). -> '' or what went wrong, in words
  function keep(ours, why) {
    link = null; if (peek) return '';
    var t = tape();
    if (!t.layers.length) { if (layers.length) return ''; if (visit) Shelf.visit(null); else if (cur) Shelf.del(cur.id); Shelf.open(''); cur = null; visit = false; title = from = by = ''; return ''; }
    if (visit && !ours) { Shelf.visit({ from: from, by: by, tape: t }); return ''; }
    var c = visit || !cur ? { id: Shelf.newId(), rev: '', made: Date.now() } : cur;
    c.tape = t; c.from = from; c.by = by; if (c.sent) c.chg = 1;
    var r = Shelf.save(c, why); if (r === 'full') return Shelf.full(); if (r === 'no') return Shelf.NOROOM;
    if (c !== cur && window.SonicLog && window.SonicLog.saved) window.SonicLog.saved(c.id, t.name);
    if (visit) Shelf.visit(null); cur = c; visit = false; title = t.name || ''; Shelf.open(c.id);
    return r === 'split' ? 'This tape was changed somewhere else too, so this one is now “' + title + '”.' : '';
  }
  function place(t, o) {   // into the deck. Its synths load when they're needed.
    if (playing) stop(); layers.forEach(closeGuest); Shelf.undo();
    layers = t ? t.layers : []; if (t) tapeBpm = home = t.bpm; tapeLen = t && t.len || 0; tapeMix = t && t.mix || null; cursor = 0; sel = null; link = null; title = t && t.name || ''; from = o.from || ''; by = o.by || ''; cur = o.rec || null; visit = !!o.visit;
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
    if (!ROOM && !Shelf.can(HERE, t)) {   // you can play this synth, but not add it to that tape yet
      if (layers.length || cur) place(null, {}); say('You can’t add ' + SYN[HERE].label + ' to “' + (v ? t.name || 'that tape' : Shelf.label(r)) + '” yet. Record here to start a new tape. Once you’ve sent it to somebody, you can add ' + SYN[HERE].label + ' to any tape.'); return true;
    }
    place(t, v ? { from: v.from, by: v.by, visit: true } : { from: r.from, by: r.by, rec: r });
    say('“' + called() + '” is open. ' + (layers.length < MAX_LAYERS ? 'Record adds layer ' + (layers.length + 1) + ', or tap + New.' : 'It’s full. Tap + New to start another.')); return true;
  }
  function openTape(id, how) {
    var o = Shelf.get(id); if (o && !ROOM && !Shelf.can(HERE, o.tape)) { Shelf.go(id, how); return false; }   // not on this synth: go to one it was made on
    Shelf.open(id); if (!follow()) { say('That tape would not open.'); return false; } ready(); return true; }
  // Layers this page has worked out for itself (Band Room) become a new tape. ls: [{ w, lv: dB, v: { state }, e, n }], for sonicPlay. -> { name } or { error: in words }
  function adopt(ls, o) {
    if (rec || busy) return { error: 'You’re recording a tape. Try again when it’s done.' }; if (Shelf.count() >= Shelf.MAX) return { error: Shelf.full() };
    if (peek) unpeek(); savePending(); var s = {}, v = state(), have = Shelf.list().map(Shelf.label), n = tidyName(o.name), k = 2; controls().forEach(function (e) { s[e.id] = read(e); }); s.bpmSlider = o.bpm;
    while (have.indexOf(n) >= 0) { n = tidyName(o.name).slice(0, 26).trim() + ' ' + k; k++; }
    var t = clean(JSON.parse(JSON.stringify({ v: 2, bpm: o.bpm, beats: 16, name: n, layers: ls.map(function (L) { return { y: HERE, b: o.beats, w: L.w, x: { lv: L.lv }, s: s, v: Object.assign({}, v, L.v), f: ['sonicPlay'], e: L.e, n: L.n }; }) })));
    if (!t) return { error: 'That didn’t save. Try again.' }; place(t, {}); var w = keep(true); if (w) { follow(); return { error: w }; } render(); return { name: called() };
  }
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
  function savePending() { if (saving) saveMix(); if (moving) { clearTimeout(moving); moving = null; var w = keep(); if (w) say(w); } }   // changes that were about to be saved
  function copyTape() {
    if (rec || busy || peek || !layers.length) return; savePending(); var was = called(), w;
    if (visit || !cur) { w = keep(true); render(); say(w || 'This is your own copy now. ' + (by ? by + '’s' : 'The') + ' tape stays as it was.'); return; }
    var c = Shelf.copy(cur.id); if (!c || c === 'full') { say(c ? Shelf.full() : Shelf.NOROOM); return; }
    var at = cursor; place(clean(c.tape), { from: c.from, by: c.by, rec: c }); Shelf.open(c.id); cursor = Math.min(at, tapeBars()); render(); say('This is “' + called() + '”, a copy. “' + was + '” stays as it was, in My tapes.'); ready();
  }
  function swap(t, why, words) {   // the open tape becomes t. It keeps its name.
    var c = cur, n = title, at = cursor; t = clean(t); if (!t || !c) { say('That version would not open.'); return false; }
    place(t, { from: from, by: by, rec: c }); title = n; cursor = Math.min(at, tapeBars()); var w = keep(false, why); render(); say(w || words); ready(); return !w;
  }
  function earlier() {
    if (rec || busy || peek || !cur || visit) return; savePending();
    tapes = Shelf.versions(cur.id, {
      playing: function () { return peek ? peek.id : ''; }, play: function (v) { if (rec || (busy && !peek)) return; var was = peek && peek.id; if (peek) unpeek(); if (was === v.at) return; var t = clean(v.tape); if (t) hear(v.at, t); else say('That version would not open.'); },
      go: function (v) { var now = tape(), id = cur && cur.id; if (swap(v.tape, 'Before you went back', 'You went back. If you change your mind, the other one is under ⋯, Go back to an earlier version.')) Shelf.undo('Went back to an earlier version', function () { if (rec || busy || !cur || cur.id !== id) return; swap(now, v.words, 'It’s how it was before.'); }); },
      shut: function () { unpeek(); tapes = null; render(); }
    });
  }
  function plural(n) { return n + (n === 1 ? ' layer' : ' layers'); }

  function song() {
    var tracks = [];
    layers.forEach(function (L, i) {
      if (L.audio || L.m) return;
      var q = 15000 / made(L), s = SYN[L.y], sp = spots(L), by = {}, d = { name: (i + 1) + ' ' + s.label + ' drums', drum: true, notes: [] };
      L.n.forEach(function (x) {
        var p = x[5] == null ? s.program : Math.round(x[5]), t = x[4] ? d : by[p] || (by[p] = { name: (i + 1) + ' ' + s.label, program: p, notes: [] });
        sp.forEach(function (b, k) { var at = b * 16 + x[0] / q; if (at < (k + 1 < sp.length ? sp[k + 1] : tapeBars()) * 16) t.notes.push({ at: at, n: x[1], v: x[2] / 127, len: x[3] / q }); });
      });
      Object.keys(by).forEach(function (p) { tracks.push(by[p]); }); tracks.push(d);
    });
    return { bpm: tapeBpm, tracks: tracks, data: JSON.stringify(tape()) };
  }
  function fileName(ext) { var n = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return (n || 'sonic-tape-' + plural(layers.length).replace(' ', '-')) + (M && mixing && M.mode() === 'head' && !/mid$/.test(ext) ? '-for-headphones' : '') + '-' + tapeBpm + 'bpm' + ext; }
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

  function PAGE() { return ROOM ? layers[layers.length - 1].y : HERE; }   // the synth a link opens
  // -> url, 'card' (the server wants a card code first) or null
  function upload(by) { return window.SonicExport.clips(JSON.stringify(tape())).then(function (ok) { return ok === true ? post(by) : ok || 'clips'; }); }   // recordings on pads go first
  function post(by) {
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 10000), card = window.SonicCard;
    return fetch('/api/tapes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, card ? card.auth() : {}), body: JSON.stringify({ kind: 'notes', synth: PAGE() + '.html', by: by || undefined, from: from || undefined, tape: tape() }), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(to); if (r.status === 401 && card) { card.forget(); return 'card'; } if (r.status === 400 && by) return r.json().then(function (j) { return j.error === 'bad_name' ? 'name' : null; }); return r.ok ? r.json() : null; })
      .then(function (j) { if (j === 'card' || j === 'name') return j; if (!j || !j.url) return null; if (card) card.remember(j, PAGE() + '.html'); if (window.SonicLog) { window.SonicLog.sent(j.url); Shelf.gain([HERE].concat(layers.map(function (L) { return L.y; }))); window.SonicLog.won(j.prizes); } return j.url; })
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
      if (u === 'clips') { say(''); sheet('No link yet', 'The recordings on this tape didn’t get through. Try again, or send just the sound.', [['Try again', function () { send(by); }]].concat(SOUND)); return; }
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
    if (!ROOM) b.push(['Mixer', function () { if (!notes) say('Record a layer first.'); else toRoom(); }, 'Set how loud each track is and where it sits, and add echo and a room. Good on a laptop.']);
    if (!ROOM && stage()) b.push(['Soundstage', function () { stage().sheet(); }, 'Move sounds left, right and further away, or let them drift slowly around you.']);
    b.push(['Sound as .mp3', first(function () { bounce('mp3'); }), 'The whole tape as one file. It plays in Messages, Mail and everywhere else.' + wait]);
    b.push(['Sound as .wav', first(function () { bounce('wav'); }), 'The same thing in full quality. A bigger file.' + wait]);
    b.push(['Each layer as its own .wav', first(function () { bounce('layers'); }), (mixed() ? 'Without the mix. ' : '') + 'For GarageBand or Ableton. Every file is exactly ' + (n ? bars(tapeBars() * 4) : 'as') + ' long' + (n ? '' : ' as the tape') + '.']);
    if (mixed()) b.push(['Each layer with its mix, as .wav', first(function () { bounce('stems'); }), 'Level, tone and place are on each file. The shared room, echo and glue are left out.']);
    if (notes) b.push(['Tape as a MIDI file (.mid)', saveMidi, 'Small. Load it here and it sounds the same. GarageBand and Ableton read the notes and play them on their own instruments.']);
    if (!ROOM && snaps()) b.push([(snapOn() ? '✓ ' : '') + 'Snap to the beat', flipSnap, snapOn() ? 'On. Your taps are moved onto the beat as you record. Tap to turn it off.' : 'Off. Your taps stay exactly where you played them. Tap to turn it on.']);
    if (notes && !layers.some(function (L) { return L.audio; })) {
      b.push(['Make a copy', copyTape, visit ? 'Your own copy to change. The one you were sent stays as it was.' : 'Try something in the copy. This tape stays as it is.']);
      if (cur && !visit && (saving || moving || Shelf.past(cur.id).length)) b.push(['Go back to an earlier version', earlier, 'Get back a take you recorded over, a layer you removed, or the mix from before.']);
    }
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
      if (playing) stop(); peek = { id: '', layers: layers, bpm: tapeBpm, len: tapeLen, mix: tapeMix }; layers = t.layers; tapeBpm = t.bpm; tapeLen = t.len; tapeMix = t.mix || null; var n = tapeBars(), said = say, up = window.sonicStayUp; window.sonicStayUp = true; say = tick || function () {};
      var end = function () { say = said; window.sonicStayUp = up; if (out) out.gain.value = 0.85; unpeek(); };
      audio().then(function () { out.gain.value = 0; bounce('raw', function (chs, m) { end(); if (chs) ok({ chs: chs, rate: ctx.sampleRate, bpm: t.bpm, bars: n, name: t.name }); else no(new Error(m)); }); }, function () { end(); no(new Error('The sound had not started. Try that again.')); });
    });
  }
  // The open tape as sound, once round, for a long mp3 (sonic-cloud.js)
  function loopSound(tick) {
    if (rec || busy || peek) return Promise.reject(new Error('The tape deck is busy. Try again in a moment.'));
    return new Promise(function (ok, no) {
      var said = say, end = function () { say = said; }; say = function (w) { said(w); if (tick) tick(w); };
      audio().then(function () { bounce('raw', function (chs, m) { end(); if (chs) { say(''); ok({ chs: chs, rate: ctx.sampleRate, name: title }); } else { say(m); no(new Error(m)); } }); }, function () { end(); no(new Error('The sound had not started. Try that again.')); });
    });
  }
  function bounce(kind, got) {
    if (busy) return; if (playing) stop(); if (M) { M.solo([]); M.before(false); }
    busy = true; say('Getting the synths ready…');
    var off = function (m) { busy = false; if (got) got(null, m); else say(m); };
    wireAll().then(function () {
      var ls = layers.filter(function (L) { return !L.m && L.g; }); if (!ls.length || ctx.state !== 'running') return off(ls.length ? 'The sound had not started. Try that again.' : 'Every layer is muted.');
      var rate = ctx.sampleRate, len = Math.round(loopLen() * rate), stems = kind === 'stems', split = kind === 'layers' || stems, whole = mixing && !split, chans = (split ? ls.length * 2 : 2) + 1, have = 0, start = -1, pre = Math.round(runUp() * barSec() * rate), all = [], live = true;
      if ((chans - 1) * len * 4 > 130e6) return off('That is too much sound for a phone to hold at once. Mute some layers, save, then do the others.');
      for (var z = 0; z < chans - 1; z++) all.push(new Float32Array(len));
      var merge = ctx.createChannelMerger(chans), sp = ctx.createScriptProcessor(16384, chans, 1), mark = ctx.createConstantSource(), splits = [], t0 = ctx.currentTime + 0.5;
      if (whole) { var ms = ctx.createChannelSplitter(2), mt = ctx.createGain(); mt.channelCount = 2; mt.channelCountMode = 'explicit'; M.tap.connect(mt); mt.connect(ms); ms.connect(merge, 0, 0); ms.connect(merge, 1, 1); splits.push(mt, ms); }
      else ls.forEach(function (L, i) { var s = ctx.createChannelSplitter(2), st = ctx.createGain(); st.channelCount = 2; st.channelCountMode = 'explicit'; L.tap = st; st.connect(s); s.connect(merge, 0, split ? i * 2 : 0); s.connect(merge, 1, split ? i * 2 + 1 : 1); splits.push(st); });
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
      run(t0, tapeBars() - runUp()); if (!whole) ls.forEach(function (L) { L.from = stems && mixing ? M.after(L) : L.g.gate; L.from.connect(L.tap); });
      var gone = setTimeout(function () { if (live) { tidy(); off('That took too long. Keep this page open while it records, then try again.'); } }, (loopLen() + runUp() * barSec()) * 1000 + 15000);
      function tidy() { clearTimeout(gone); sp.onaudioprocess = null; stop(); if (whole) try { M.tap.disconnect(mt); } catch (e) {} ls.forEach(function (L) { try { L.from.disconnect(L.tap); } catch (e) {} L.tap = L.from = null; }); [merge, sp, mg].concat(splits).forEach(function (x) { try { x.disconnect(); } catch (e) {} }); mark.stop(); live = false; }
      function done() {
        tidy(); var peak = 0; all.forEach(function (o) { for (var i = 0; i < len; i++) { var x = Math.abs(o[i]); if (x > peak) peak = x; } });
        if (got) { busy = false; if (peak > 0.95) all.forEach(function (o) { for (var i = 0; i < len; i++) o[i] *= 0.95 / peak; }); got(all); return; }
        if (!split) {
          say('Making the file…');
          setTimeout(function () { sound(kind, mix(all, len, rate), rate).then(function (f) {
            off('Your sound file is ready');
            var send = navigator.share && navigator.maxTouchPoints > 0;
            sheet('Your sound file is ready', f.name + ', ' + (f.bytes.length / 1e6).toFixed(1) + ' MB.' + (kind === 'mp3' && f.type !== 'audio/mpeg' ? ' The mp3 maker did not load, so this is a .wav.' : ''), [[send ? 'Send as message' : 'Save it', function () { window.SonicExport.saveFile(f).then(function (r) { if (r !== 'cancelled') say(r === 'shared' ? 'Sent' : 'Saved'); }); }]]);
          }, function () { off('Could not make the file. Try again.'); }); }, 30);
          return;
        }
        if (peak > 0.98) all.forEach(function (o) { for (var i = 0; i < o.length; i++) o[i] *= 0.98 / peak; });   // one gain for all, so the mix stays put
        var files = ls.map(function (L, i) { return { name: (layers.indexOf(L) + 1) + '-' + name(L).toLowerCase().replace(/[^a-z0-9]+/g, '-') + (stems ? '-mixed' : '') + '-' + tapeBpm + 'bpm.wav', bytes: window.SonicExport.wav([all[i * 2], all[i * 2 + 1]], rate) }; });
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
    var b = t.loopSpec && num(t.loopSpec.bpm, SLOW, FAST) ? t.loopSpec.bpm : hostBpm();
    audio().then(function () {
      return Promise.all(t.tracks.slice(0, 16).map(function (x) {
        var m = x && x.stemAudio && /^data:audio\/[\w.+-]+;base64,(.+)$/.exec(x.stemAudio.dataUri || ''); if (!m) return null;
        var s = atob(m[1]), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new Promise(function (ok) { ctx.decodeAudioData(u.buffer, function (buf) { ok({ audio: buf, label: String(x.label || 'Recording').replace(/[^\w &'.-]/g, '').slice(0, 30), color: /^#[0-9a-f]{3,8}$/i.test(x.color) ? x.color : '#94a3b8', m: x.muted ? 1 : 0, r: b, e: [] }); }, function () { ok(null); }); });
      }));
    }).then(function (ls) { ls = ls.filter(Boolean); if (ls.length) useTape({ bpm: b, layers: ls }, 'Loaded an older tape: ' + plural(ls.length) + ' of recorded sound.'); else say('That file has no layers in it.'); }).catch(function () { say('That tape would not open.'); });
  }

  // ---------- screen ----------
  var say = function (m) { $('tdStatus').textContent = m; if (tapes) tapes.say(m); if (ROOM && ROOM.say) ROOM.say(m); };
  function name(L) { return L.audio ? L.label : L.w || SYN[L.y].label; }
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
    var n = layers.length, row = $('tdLayersRow'); if (tapes) tapes.draw(); if (ROOM && ROOM.changed) ROOM.changed(); if (peek) return;
    if (sel && layers.indexOf(sel) < 0) sel = null;
    $('tdName').textContent = called() + (visit && title && by ? ', from ' + by : ''); $('tdName').disabled = !n; $('tdMine').textContent = 'My tapes' + (Shelf.count() ? ' (' + Shelf.count() + ')' : ''); $('tdNew').hidden = !n;
    var pb = $('tdPlayBtn'), word = rec ? 'Stop' : playing ? 'Pause' : 'Play'; pb.innerHTML = ICON[word]; pb.appendChild(el('span', '', word)); pb.setAttribute('aria-label', rec ? 'Stop recording and keep it' : word); if (!rec) $('tdRecBtn').textContent = '● Record';
    $('tdBack').disabled = !n || !!rec || (!playing && !cursor); $('tdOn').disabled = !n || !!rec; $('tdHow').disabled = !!rec; $('tdPace').hidden = !n || !!rec; if (n) speedo();
    $('tdTracks').hidden = !n && !rec; $('tdAdd').hidden = !n || n >= MAX_LAYERS || !!rec; $('tdMix').hidden = !!ROOM || !!rec || !layers.some(function (L) { return !L.audio; }); $('tdBars').disabled = !!rec;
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
  function icon(d) { return '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="' + d + '"/></svg>'; }
  var ICON = { Play: icon('M7 4l13 8-13 8z'), Pause: icon('M6 4h4v16H6zM14 4h4v16h-4z'), Stop: icon('M5 5h14v14H5z'), Back: icon('M12 5v14L2 12zM22 5v14l-10-7z'), On: icon('M12 5v14l10-7zM2 5v14l10-7z') };
  function pick(L) { sel = sel === L ? null : L; render(); }
  // The track you tapped: which bars it plays on, and what else you can do with it
  function more() {
    var box = $('tdTrack'), L = sel; box.innerHTML = ''; box.hidden = !L || !!rec; if (box.hidden) return;
    var all = tapeBars(), size = (L.b || 16) / 4, sp = spots(L), acts = el('div', 'st-acts');
    if (!L.audio) acts.appendChild(btn('st-again', '● Record again', (L.y === HERE ? 'Record again: ' : 'Go and record again: ') + name(L), function () { redo(L); }));   // the same bars, the same place in the mix, and Undo brings the old one back
    if (all > size) {
      box.appendChild(el('p', '', name(L) + ' is ' + bars(size * 4) + ' long. Tap the bars where it starts.'));
      var g = el('div', 'st-bars'), k;
      for (k = 0; k < all; k++) (function (k) {
        var at = sp.indexOf(k) >= 0, held = sp.some(function (x) { return k > x && k < x + size; }), b = btn(at ? 'st-at' : held ? 'st-held' : '', String(k + 1), 'Bar ' + (k + 1), function () { place1(L, k); }); b.setAttribute('aria-pressed', String(at)); g.appendChild(b);
      })(k);
      box.appendChild(g);
      acts.appendChild(btn('', 'All the way', '', function () { arrange(function () { delete L.p; }); }));
    } else box.appendChild(el('p', '', name(L) + ' fills the loop. To play it only now and then, make Loop longer.'));
    if (L.y !== HERE && !L.audio) { var a = el('a', '', 'Open'); a.href = L.y + '.html?tape=mine'; a.setAttribute('aria-label', 'Go to ' + name(L) + '. This tape comes too'); acts.appendChild(a); }
    if (!L.audio && L.y === HERE) acts.appendChild(btn('', 'Record on top', 'Keep this and record another ' + name(L) + ' with it', function () { record(null, true); }));
    var extra = []; if (!L.audio) extra.push(['Soundstage', function () { stageFor(L); }], ['Mixer', toRoom]); if (all > size) extra.push(['Play it only at the end', function () { arrange(function () { L.p = [all - size]; hold(); }); }]);
    if (extra.length) acts.appendChild(btn('', '⋯', 'More for ' + name(L), function () { sheet(name(L), '', extra); }));
    acts.appendChild(btn('st-del', 'Remove', 'Remove ' + name(L), function () { remove(layers.indexOf(L)); })); box.appendChild(acts);
  }
  function toRoom() { if (rec || busy) return; if (playing) stop(); location.href = 'mix_room.html'; }   // the open tape is saved, so it comes along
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
    var lanes = layers.map(function (L) { return { c: L.audio ? L.color : SYN[L.y].color, b: (L.b || 16) / 4, sp: spots(L), n: L.n || [], m: L.m, ms: 240000 / made(L), solid: !!L.audio, sel: L === sel }; }), all = tapeBars();
    if (rec) { all = Math.max(all, rec.bar + rec.beats / 4); lanes.push({ c: '#fb7185', b: rec.beats / 4, sp: [rec.bar], ms: barSec() * 1000, n: rec.n.concat(rec.hits.map(function (x) { return [x.ms, 60 + x.h.a % 24, 0, 90]; })) }); }
    var r = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth, h = lanes.length * ROW + TOP, c = cv.getContext('2d'); if (!w) return;
    cv.style.height = h + 'px'; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
    var px = w / all, i; view = { all: all, w: w, left: cv.offsetLeft };
    c.font = '600 11px system-ui,sans-serif'; c.textAlign = 'left';
    for (i = 0; i < all; i++) {
      c.fillStyle = i % 4 ? 'rgba(148,163,184,.14)' : 'rgba(148,163,184,.4)'; c.fillRect(Math.round(i * px), 4, 1, h - 4);
      if (px > 17 || i % 4 === 0) { c.fillStyle = i === Math.floor(cursor) ? '#fde68a' : '#94a3b8'; c.fillText(i + 1, i * px + 4, 17); }
    }
    if (cursor < all && cursor) { c.fillStyle = '#fde68a'; c.fillRect(Math.floor(cursor) * px, 21, px, 3); }
    lanes.forEach(function (L, k) {
      var y = TOP + k * ROW, lo = 127, hi = 0; L.n.forEach(function (x) { lo = Math.min(lo, x[1]); hi = Math.max(hi, x[1]); });
      if (L.sel) { c.fillStyle = 'rgba(148,163,184,.1)'; c.fillRect(0, y, w, ROW); }
      c.fillStyle = L.c;
      L.sp.forEach(function (at, q) {
        var end = Math.min(at + L.b, q + 1 < L.sp.length ? L.sp[q + 1] : all), x0 = at * px;
        c.globalAlpha = L.m ? 0.07 : 0.2; c.fillRect(x0 + 1, y + 3, (end - at) * px - 2, ROW - 6);
        c.globalAlpha = L.m ? 0.25 : 1; if (L.solid) c.fillRect(x0 + 1, y + 16, (end - at) * px - 2, 4);
        L.n.forEach(function (x) { var a = x0 + x[0] / L.ms * px, z = end * px; if (a < z - 1) c.fillRect(a, y + 7 + (hi > lo ? (hi - x[1]) / (hi - lo) : 0.5) * (ROW - 17), Math.max(2, Math.min(x[3] / L.ms * px, z - a)), 3); });
      });
      c.globalAlpha = 1;
    });
    if (!playing && !rec) parked();
  }
  function parked() { var h = $('tdHead'); h.style.display = 'block'; h.style.transform = 'translateX(' + (view.left + Math.min(view.w - 2, cursor / view.all * view.w)) + 'px)'; }   // paused: the line waits where it will start
  var drawing = false;
  function draw() {
    if (drawing) return; drawing = true; var head = $('tdHead'), at = -1;
    (function f() {
      if (!playing && !rec) { drawing = false; paint(); return; }
      requestAnimationFrame(f); if (peek) { head.style.display = 'none'; return; }
      if (rec) { var k = rec.n.length + '/' + rec.hits.length; if (k !== drawn) { drawn = k; paint(); } }
      var t = (ctx.currentTime - lag() - (rec && !playing ? rec.t0 : began)) / barSec() + (rec && !playing ? rec.bar : 0), x = t < 0 || (rec && ctx.currentTime < rec.t0 && t < rec.bar) ? -1 : Math.round((t % view.all) / view.all * view.w * 2) / 2;
      if (x === at) return; at = x; head.style.display = x < 0 ? 'none' : 'block'; if (x >= 0) head.style.transform = 'translateX(' + (view.left + x) + 'px)';
    })();
  }
  function tapped(e) {   // on the numbers: start from there. On a track: open it.
    if (rec || busy) return; var b = $('tdView').getBoundingClientRect(), y = e.clientY - b.top;
    if (y >= TOP) { var L = layers[Math.floor((y - TOP) / ROW)]; if (L) pick(L); return; }
    goTo(Math.max(0, Math.min(tapeBars() - 1, Math.floor((e.clientX - b.left) / b.width * tapeBars()))));
    say(cursor ? 'Play and Record start at bar ' + (cursor + 1) + '. What you record plays once, there.' : 'Play and Record start at bar 1.');
  }
  function snapOn() { try { return localStorage.getItem('sonic-snap') !== '0'; } catch (e) { return true; } }
  function flipSnap() { var on = !snapOn(); try { localStorage.setItem('sonic-snap', on ? '1' : '0'); } catch (e) {} say(on ? 'The next thing you record will be moved onto the beat.' : 'The next thing you record will stay exactly how you played it.'); }
  function redo(L) { if (rec || busy || layers.indexOf(L) < 0) return; if (playing) stop(); if (L.y !== HERE) { location.href = L.y + '.html?tape=redo' + layers.indexOf(L); return; } record(L); }

  var CSS = '#trackDeckBar .hidden,#trackDeckBar [hidden]{display:none!important}#trackDeckBar .st-box{display:block;width:100%;font:13px/1.35 system-ui,sans-serif;color:#cbd5e1;text-align:left}' +
    '#trackDeckBar .st-box button,#trackDeckBar .st-box select,#trackDeckBar .st-box a{box-sizing:border-box;margin:0;font:600 13px system-ui,sans-serif;min-height:40px!important;height:40px;padding:0 10px!important;border-radius:10px;border:0;background:#1f2430;color:#f1f5f9;cursor:pointer;white-space:nowrap;text-transform:none;letter-spacing:0;box-shadow:none}#trackDeckBar .st-box button:disabled,#trackDeckBar .st-box select:disabled{opacity:.55}' +
    '.st-head,.st-main{display:flex;align-items:center;gap:6px}.st-main{margin-top:6px}#trackDeckBar .st-main button,#trackDeckBar .st-main select{height:44px;min-height:44px!important}#trackDeckBar .st-head #tdName{flex:1;min-width:0;text-align:left;font-size:15px;font-weight:700;background:none;padding:0 2px!important;color:#fde68a;overflow:hidden;text-overflow:ellipsis;opacity:1}#tdName:not(:disabled)::after{content:" ✎";opacity:.6}#trackDeckBar .st-head #tdNew,#trackDeckBar .st-head #tdMine{background:none;border:1px solid rgba(203,213,225,.2);color:#cbd5e1}' +
    '.st-row2{display:flex;flex-wrap:wrap;gap:0 6px}.st-main{flex:1 1 300px;min-width:0}.st-opts{display:flex;gap:6px;margin-top:6px;flex:1 1 300px;min-width:0}#trackDeckBar .st-main button{display:flex;align-items:center;justify-content:center;gap:6px;font-size:14px;font-weight:700;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;touch-action:manipulation}#trackDeckBar .st-main #tdBack,#trackDeckBar .st-main #tdOn{flex:none;width:52px;padding:0!important}#trackDeckBar .st-main #tdPlayBtn{flex:1 1 0;min-width:0;background:#047857;padding:0 4px!important}#trackDeckBar .st-main #tdRecBtn{flex:1.2 1 0;min-width:0;background:#be123c;padding:0 4px!important}' +
    '#trackDeckBar .st-opts select,#trackDeckBar .st-opts button{height:44px}#trackDeckBar .st-opts select{flex:1 1 0;min-width:0;padding:0 6px!important}#trackDeckBar #tdShareBtn{background:#1d4ed8;font-weight:700}#trackDeckBar #tdExportBtn{width:44px;padding:0!important;flex:none}@media(max-width:419px){#tdShareBtn .sx-tag{display:none}}@media(max-width:359px){#trackDeckBar .st-main #tdBack,#trackDeckBar .st-main #tdOn{width:42px}#trackDeckBar .st-main button{font-size:13px;gap:3px}#trackDeckBar .st-opts select{padding:0 2px!important;font-size:12px}#trackDeckBar .st-opts button{padding:0 8px!important}#trackDeckBar #tdExportBtn{width:36px}}' +
    '#trackDeckBar #tdStatus{display:block;margin:6px 0 0;font:12px/1.35 system-ui,sans-serif;color:#94a3b8;min-height:16px}' +
    '#tdTracks{position:relative;margin-top:6px;border-radius:10px;background:#0b0e15;overflow:hidden;--name:118px}@media(min-width:700px){#tdTracks{--name:190px}}#tdView{position:absolute;left:var(--name);top:0;width:calc(100% - var(--name));touch-action:manipulation;cursor:pointer}#tdHead{display:none;position:absolute;left:0;top:0;bottom:0;width:2px;background:#fde68a;pointer-events:none;will-change:transform}' +
    '#trackDeckBar .st-box #tdLen{display:block;width:calc(var(--name) - 6px);height:26px;min-height:26px!important;background:none;color:#fde68a;font-size:12px;padding:0 4px!important}#trackDeckBar #tdLayersRow{display:block;margin:0;width:var(--name)}#trackDeckBar .st-track{display:flex;align-items:center;height:36px;padding:0;margin:0;border:0;border-radius:0;background:none}#trackDeckBar .st-track.st-sel{background:rgba(148,163,184,.1)}#trackDeckBar .st-track .st-dot{flex:none;display:flex;align-items:center;justify-content:center;width:34px;height:36px;min-height:36px!important;padding:0!important;background:none}.st-dot i{width:11px;height:11px;border-radius:50%;border:2px solid}#trackDeckBar .st-track .st-name{flex:1;min-width:0;height:36px;min-height:36px!important;line-height:36px;text-align:left;padding:0 6px 0 0!important;background:none;color:#e2e8f0;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#trackDeckBar .st-off .st-name{opacity:.55;text-decoration:line-through}' +
    '#trackDeckBar .st-acts button.st-again{background:#be123c;color:#fff}#tdTrack{margin-top:6px;padding:8px;border-radius:10px;background:#141926}#tdTrack p{margin:0 0 6px;font:12px/1.35 system-ui,sans-serif;color:#cbd5e1}.st-bars{display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin-bottom:6px}@media(min-width:700px){.st-bars{grid-template-columns:repeat(16,1fr)}}#trackDeckBar .st-bars button{padding:0!important;min-width:0;background:#262d3d;color:#94a3b8}#trackDeckBar .st-bars .st-at{background:#fde68a;color:#111827}#trackDeckBar .st-bars .st-held{background:#5b5535;color:#fde68a}.st-acts{display:flex;flex-wrap:wrap;gap:6px}#trackDeckBar .st-acts a{display:inline-flex;align-items:center;text-decoration:none}#trackDeckBar .st-acts .st-del{color:#fda4af}' +
    '#trackDeckBar .st-foot{display:flex;gap:8px;margin-top:6px}#trackDeckBar .st-box #tdMix{flex:none;min-width:84px;height:40px}#trackDeckBar .st-box #tdAdd{display:flex;flex:1;align-items:center;background:none;border:1px dashed #475569;color:#cbd5e1;text-decoration:none;justify-content:center;height:40px}' +
    '.st-pace{display:flex;align-items:center;gap:8px;margin-top:4px}.st-pace label{flex:1;display:flex;align-items:center;gap:10px;min-width:0;margin:0;font:600 12px system-ui,sans-serif;color:#94a3b8;padding-left:4px}.st-pace input{flex:1;min-width:0;height:40px;margin:0;accent-color:#fde68a;touch-action:pan-y}#trackDeckBar .st-box #tdSpeedNow{flex:none;min-width:74px;padding:0 6px!important;background:none;color:#fde68a}#trackDeckBar .st-box #tdSpeedNow:not(:disabled){border:1px solid rgba(253,230,138,.5)}#trackDeckBar .st-box #tdSpeedNow:disabled{opacity:1}' +
    '.st-frame{position:fixed;left:-2000px;top:0;width:390px;height:760px;border:0;opacity:0;pointer-events:none}' +
    '.st-sheet{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:85;padding:16px}' +
    '.st-card{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;width:100%;max-width:440px;display:flex;flex-direction:column;gap:10px;font:14px/1.45 system-ui,sans-serif;max-height:90vh;overflow:auto}' +
    '.st-card b{font-size:16px}.st-card p{margin:0;color:#cbd5e1}.st-card .st-url{font:13px ui-monospace,Menlo,monospace;word-break:break-all;color:#fde68a}' +
    '.st-card button{font:700 14px system-ui,sans-serif;padding:12px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer;text-align:left}' +
    '.st-card button small{display:block;margin-top:4px;font:400 13px/1.4 system-ui,sans-serif;color:#cbd5e1}.st-card .st-go{background:#1d4ed8;border-color:transparent}.st-card .st-go small{color:#dbeafe}.st-card .st-plain{background:none;text-align:center}';

  // Every page comes with the buttons. This lays them out: its name, one row of buttons, then the tracks.
  function build() {
    var bar = $('trackDeckBar'), box = el('div', 'st-box'), h = el('div', 'st-head'), g = el('div', 'st-main'), dk = el('div', 'st-row2'), op = el('div', 'st-opts'), bk = el('button'), on = el('button'), how = el('select'), tr = el('div'), n = el('button'), m = el('button', '', 'My tapes'), f = el('button', '', '+ New'), st = el('div'), row = el('div'), cv = el('canvas'), hd = el('div'), track = el('div'), add = el('a', '', '+ Add another synth'), foot = el('div', 'st-foot'), mx = el('button', '', 'Mixer'), pace = el('div', 'st-pace'), pl = el('label', '', 'Speed'), pi = el('input'), pn = el('button'), sb = el('select'), len = el('select'), keepers = ['tdRecBtn', 'tdPlayBtn', 'tdShareBtn', 'tdExportBtn', 'tdLoadInput'].map($), hello = $('tdStatus').textContent;
    n.id = 'tdName'; m.id = 'tdMine'; f.id = 'tdNew'; st.id = 'tdStatus'; row.id = 'tdLayersRow'; cv.id = 'tdView'; hd.id = 'tdHead'; tr.id = 'tdTracks'; track.id = 'tdTrack'; add.id = 'tdAdd'; sb.id = 'tdBars'; len.id = 'tdLen'; bk.id = 'tdBack'; on.id = 'tdOn'; how.id = 'tdHow'; pace.id = 'tdPace'; pi.id = 'tdSpeed'; pn.id = 'tdSpeedNow';
    pi.type = 'range'; pi.min = 0; pi.max = 100; pi.step = 0.1; pi.oninput = function () { retime(SLOW * Math.pow(FAST / SLOW, pi.value / 100)); }; pi.onchange = retimed; pn.type = 'button'; pn.onclick = function () { retime(home); retimed(); }; pl.appendChild(pi); pace.appendChild(pl); pace.appendChild(pn);
    bk.innerHTML = ICON.Back; on.innerHTML = ICON.On; [bk, on].forEach(function (x) { x.type = 'button'; }); bk.setAttribute('aria-label', 'Rewind'); on.setAttribute('aria-label', 'Fast forward'); winder(bk, -1); winder(on, 1);
    [['Count in', 0], ['Live', 1]].forEach(function (x) { how.appendChild(new Option(x[0], x[1])); }); how.value = lives() ? '1' : '0'; how.setAttribute('aria-label', 'How recording starts');
    how.onchange = function () { try { localStorage.setItem('sonic-live', how.value); } catch (e) {} say(how.value === '1' ? 'Live: Record starts straight away. If the tape is playing, it comes in without stopping.' : 'Count in: you hear four clicks, then it records.'); };
    st.setAttribute('role', 'status'); cv.setAttribute('aria-hidden', 'true'); sb.setAttribute('aria-label', 'How long to record'); len.setAttribute('aria-label', 'How many bars the tape is before it goes round again'); f.setAttribute('aria-label', 'New tape');
    n.title = 'Change the name'; n.onclick = function () { if (rec || busy || !layers.length) return; window.SonicExport.ask('What’s this tape called?', { value: title, max: 30, hint: 'Rainy bus', go: 'Name it' }, setName); };
    m.onclick = myTapes; f.onclick = newTape; add.href = 'index.html?add=1'; cv.onclick = tapped; add.onclick = function (e) { if (rec || busy) e.preventDefault(); };
    TAKES.forEach(function (k) { var o = el('option', '', bars(k * 4)); o.value = k; sb.appendChild(o); }); sb.value = '4'; if (TAKES.indexOf(window.sonicBars) >= 0) sb.value = String(window.sonicBars);   // a page that knows how long its tune is
    len.onchange = function () { var v = +len.value; if (rec || busy) return; arrange(function () { tapeLen = v; }); };
    [n, f, m].forEach(function (x) { h.appendChild(x); }); [bk, keepers[1], on, keepers[0]].forEach(function (x) { g.appendChild(x); }); [how, sb].concat(keepers.slice(2)).forEach(function (x) { op.appendChild(x); }); dk.appendChild(g); dk.appendChild(op);
    [len, row, cv, hd].forEach(function (x) { tr.appendChild(x); }); foot.appendChild(add); foot.appendChild(mx); mx.id = 'tdMix'; mx.title = 'Set how loud each track is and where it sits'; mx.onclick = toRoom; [h, dk, st, tr, pace, track, foot].forEach(function (x) { box.appendChild(x); });
    var tag = keepers[2].querySelector('.sx-tag'); keepers[2].textContent = 'Send'; if (tag) keepers[2].appendChild(tag); keepers[2].setAttribute('aria-label', 'Send tape');
    bar.innerHTML = ''; bar.appendChild(box); st.textContent = spec.clock && core.spec.hello || hello;
  }
  function boot() {
    var st = el('style'); st.textContent = CSS; document.head.appendChild(st);
    seats(); Object.keys(spec.calls || {}).forEach(function (k) { wrap(k, spec.calls[k]); });
    build(); $('tdRecBtn').onclick = function () { record(); };
    $('tdPlayBtn').onclick = function () { if (rec) stopRec(); else if (playing) pause(); else play(); };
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
      if (!theirs) { if (layers.length) $('trackDeckBar').scrollIntoView({ block: 'end' }); if (again && layers[+again[1]]) { sel = layers[+again[1]]; render(); say('Tap Record again when you’re ready. Your old ' + name(sel) + ' take stays until then.'); } if (id === 'send') share(); return; }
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
  var saving = 0;
  function saveMix() { clearTimeout(saving); saving = 0; if (rec || busy || peek || !layers.length) return; var theirs = visit, w = keep(true); if (w) say(w); else if (theirs) { say('This is your own copy now. ' + (by ? by + '’s' : 'The') + ' tape stays as it was.'); render(); } }
  if (ROOM) window.addEventListener('pagehide', function () { if (saving) saveMix(); });
  var room = ROOM && {
    layers: function () { return layers; }, mix: function () { return tapeMix || {}; }, name: name, color: function (L) { return L.audio ? L.color : SYN[L.y].color; }, title: called, visit: function () { return visit; }, id: function () { return cur && !visit ? cur.id : visit ? 'visit' : ''; },
    set: function (L, x) { x = tidyX(x); if (x) L.x = x; else delete L.x; remix(); clearTimeout(saving); saving = setTimeout(saveMix, 700); },
    setMix: function (m) { tapeMix = tidyMix(m) || null; remix(); clearTimeout(saving); saving = setTimeout(saveMix, 700); },
    play: play, pause: pause, goTo: goTo, busy: function () { return busy; }, engine: function () { return M; }, bars: tapeBars, bpm: function () { return tapeBpm; }, where: function () { return playing ? where() : cursor; }, cursor: function () { return cursor; }, gone: function () { return playing ? Math.max(0, (ctx.currentTime - lag() - began) / barSec()) : cursor; },
    mute: mute, parts: stageFor, tapes: myTapes, rename: setName, send: share, more: moreMenu
  };
  window.SonicTape = {
    loopSound: loopSound, hasSound: function () { return layers.some(function (L) { return !L.m; }); },
    adopt: adopt, room: room, bounce: bounce, tidyX: tidyX, tidyMix: tidyMix,
    _guest: prepareGuest, toSound: toSound,
    _ready: function (n, api) { var w = waiting[n]; delete waiting[n]; if (w) w(api); },
    live: live, restage: restage, stageOf: stageOf, tape: tape, clean: clean, layers: function () { return layers; }, isPlaying: function () { return playing; }, note: note,
    beat: function () { return rec ? { t0: rec.t0, zero: rec.t0 - rec.bar * barSec(), bpm: tapeBpm } : playing ? { t0: began, zero: began, bpm: tapeBpm } : null; },   // where the beat is, for a page that wants to join in
    setBars: function (n) { var b = $('tdBars'); if (b && !rec && TAKES.indexOf(n) >= 0) b.value = String(n); }, recording: function () { return !!rec; }
  };
  if (spec && $('trackDeckBar')) boot();
})();

/* sonic-bench.js: the sound maker behind Wave Bench. A sound is a few boxes joined by lines that only go forward, ending at the speaker.
     G = { n: [{ k, v: [0..63], d: [32 heights 0..63], x, y }], e: [[from, to]] }     to = -1 is the speaker
     SonicBench.read(text) -> G or null      SonicBench.write(G) -> text for links and tapes
     SonicBench.rig(ctx, G, out) -> { note(hz, t, len, { from: Hz to slide up or down from, loud: 1 is normal }), tune(G), tap(i, node), busy(now), close() }
     SonicBench.still(G, hz) -> Promise of what comes out of every box, with no sound made
   A wave, and everything between it and the first echo or room, is made fresh for each note. From there on there is only one of each,
   so a long echo doesn't cost more the faster you play. */
(function () {
  'use strict';
  var ABC = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_', MAX = 10;
  // name, colour, what it does, then each slider: [name, starting value, choices if it isn't a slider]
  var KINDS = {
    w: { name: 'Wave', c: '#facc15', says: 'Where the sound starts.', p: [['Shape', 2, ['Smooth', 'Triangle', 'Saw', 'Square', 'Hiss', 'Draw it']], ['Tune', 32], ['Drop', 0], ['Loud', 45]] },
    e: { name: 'Start and stop', tag: 'Start, stop', c: '#fb7185', says: 'How fast the note starts, how loud it stays, and how long it takes to fade. People who make synths call this an envelope.', p: [['Start', 2], ['Hold', 40], ['Fade', 20]] },
    f: { name: 'Filter', c: '#22d3ee', says: 'Takes away the high part or the low part.', p: [['Keep', 0, ['Low part', 'High part', 'Middle']], ['Where', 36], ['Ring', 12]] },
    b: { name: 'Wobble', c: '#a3e635', says: 'Bends the note up and down.', p: [['Speed', 32], ['Amount', 24]] },
    c: { name: 'Crunch', c: '#fb923c', says: 'Squashes the tops flat, which adds overtones.', p: [['Amount', 28]] },
    t: { name: 'Echo', c: '#a78bfa', says: 'Plays it again, quieter.', p: [['Gap', 24], ['Amount', 30]] },
    r: { name: 'Room', c: '#60a5fa', says: 'Puts it in a bigger space.', p: [['Size', 1, ['Small', 'Medium', 'Big', 'Huge']], ['Amount', 26]] },
    l: { name: 'Level', c: '#e5e7eb', says: 'Turns this line up or down.', p: [['Loud', 32]] }
  };
  function n01(v) { return v / 63; }
  function semis(v) { return Math.max(-24, Math.min(24, v - 32)); }
  function whole(v, a, b) { v = Math.round(+v); return v >= a && v <= b ? v : v > b ? b : a; }

  // ---------- as text ----------
  function write(G) {
    return G.n.map(function (n) { return n.k + [n.x, n.y].concat(n.v, n.k === 'w' && n.v[0] === 5 ? n.d : []).map(function (v) { return ABC[whole(v, 0, 63)]; }).join(''); }).join('.') + '*' + G.e.map(function (e) { return e[0] + (e[1] < 0 ? 'o' : String(e[1])); }).join('');
  }
  function flat() { var d = []; for (var i = 0; i < 32; i++) d.push(Math.round(32 + 26 * Math.sin(i / 32 * 2 * Math.PI))); return d; }
  function read(s) {
    var m = /^([\w.-]+)\*((?:\d[\do])*)$/.exec(String(s || '').slice(0, 900)); if (!m) return null; var bad = false;
    var n = m[1].split('.').map(function (q) {
      var K = Object.prototype.hasOwnProperty.call(KINDS, q[0]) && KINDS[q[0]], v = q.slice(1).split('').map(function (c) { return ABC.indexOf(c); }), k; if (!K || v.length < 2 + K.p.length || v.indexOf(-1) >= 0) { bad = true; return null; }
      var o = { k: q[0], x: v[0], y: v[1], v: v.slice(2, 2 + K.p.length), d: q[0] === 'w' ? v.slice(2 + K.p.length) : [] };
      for (k = 0; k < K.p.length; k++) if (K.p[k][2]) o.v[k] = Math.min(o.v[k], K.p[k][2].length - 1);
      if (o.k === 'w' && o.d.length !== 32) o.d = flat(); return o;
    });
    if (bad || !n.length || n.length > MAX) return null;
    var G = { n: n, e: [] }; (m[2].match(/../g) || []).forEach(function (q) { join(G, +q[0], q[1] === 'o' ? -1 : +q[1]); }); return G;
  }
  function make(k, x, y) { return { k: k, x: x, y: y, v: KINDS[k].p.map(function (p) { return p[1]; }), d: k === 'w' ? flat() : [] }; }

  // ---------- lines ----------
  function reaches(G, a, b) { return a === b || G.e.some(function (e) { return e[0] === a && e[1] >= 0 && reaches(G, e[1], b); }); }
  // -> '' or why not
  function join(G, a, b) {
    if (!G.n[a] || (b >= 0 && !G.n[b]) || a === b) return 'Pick two different boxes.';
    if (b >= 0 && G.n[b].k === 'w') return 'A wave is where a sound starts, so nothing goes into it.';
    if (G.e.some(function (e) { return e[0] === a && e[1] === b; })) return 'Those are joined already.';
    if (b >= 0 && reaches(G, b, a)) return 'That would go round in a circle. Lines only go forward.';
    G.e.push([a, b]); return '';
  }
  function cut(G, i) {   // take a box out and close the gap
    var into = G.e.filter(function (e) { return e[1] === i; }), from = G.e.filter(function (e) { return e[0] === i; }); G.e = G.e.filter(function (e) { return e[0] !== i && e[1] !== i; });
    into.forEach(function (a) { from.forEach(function (b) { join(G, a[0], b[1]); }); });
    G.n.splice(i, 1); G.e = G.e.map(function (e) { return [e[0] > i ? e[0] - 1 : e[0], e[1] > i ? e[1] - 1 : e[1]]; });
  }
  function depth(G) { var d = [], go = function (i) { if (d[i] == null) { d[i] = 0; G.e.forEach(function (e) { if (e[1] === i) d[i] = Math.max(d[i], go(e[0]) + 1); }); } return d[i]; }; G.n.forEach(function (_, i) { go(i); }); return d; }
  function tidy(G) {
    var d = depth(G), D = Math.max.apply(null, d) + 1, by = {}; G.n.forEach(function (n, i) { (by[d[i]] = by[d[i]] || []).push(i); });
    Object.keys(by).forEach(function (k) { by[k].forEach(function (i, j) { G.n[i].x = D < 2 ? 12 : Math.round(k / (D - 1) * 63); G.n[i].y = whole((j + 1) / (by[k].length + 1) * 63 + (by[k].length === 1 ? (k % 2 ? 11 : -9) : 0), 0, 63); }); });
    return G;
  }
  function order(G) { var d = depth(G); return G.n.map(function (_, i) { return i; }).sort(function (a, b) { return d[a] - d[b]; }); }

  // ---------- the boxes as sound ----------
  var KEEP = new WeakMap();
  function stash(ctx, k, f) { var s = KEEP.get(ctx); if (!s) KEEP.set(ctx, s = {}); return s[k] || (s[k] = f()); }
  function hissOf(ctx) { return stash(ctx, 'hiss', function () { var b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }); }
  function roomOf(ctx, size) {
    return stash(ctx, 'room' + size, function () {
      var s = [0.4, 1, 2.2, 4][size], len = Math.round(s * ctx.sampleRate), b = ctx.createBuffer(2, len, ctx.sampleRate), c, i;
      for (c = 0; c < 2; c++) { var d = b.getChannelData(c), y = 0; for (i = 0; i < len; i++) { var a = i / len; y += ((Math.random() * 2 - 1) - y) * (0.75 - 0.6 * a); d[i] = y * Math.pow(1 - a, 2.6); } }
      return b;
    });
  }
  function curve() { var c = new Float32Array(513); for (var i = 0; i < 513; i++) c[i] = Math.tanh((i - 256) / 256 * 4); return c; }
  var CURVE = curve();
  function drawn(ctx, d) {
    var N = 128, H = 28, re = new Float32Array(H + 1), im = new Float32Array(H + 1), k, i;
    for (i = 0; i < N; i++) { var p = i / 4, a = Math.floor(p), y = (d[a] + (d[(a + 1) % 32] - d[a]) * (p - a)) / 31.5 - 1; for (k = 1; k <= H; k++) { re[k] += y * Math.cos(2 * Math.PI * k * i / N) * 2 / N; im[k] += y * Math.sin(2 * Math.PI * k * i / N) * 2 / N; } }
    if (Math.max.apply(null, d) - Math.min.apply(null, d) < 2) return ctx.createPeriodicWave(new Float32Array(2), new Float32Array(2), { disableNormalization: true });   // a flat line. Turned up to full, the rounding would be a loud note
    return ctx.createPeriodicWave(re, im);
  }
  var secs = { start: function (v) { return 0.002 + n01(v) * n01(v) * 2; }, fade: function (v) { return 0.03 + n01(v) * n01(v) * 4; } };
  // One box: { in, out, tune(n), on(t), off(t), free() }
  function part(ctx, n, hz, t) {
    var x = { on: function () {}, off: function () {}, free: function () {} }, g = function (v) { var q = ctx.createGain(); q.gain.value = v; return q; }, soon = function (p, v) { p.setTargetAtTime(v, ctx.currentTime, 0.015); }, first = true;
    var put = function (p, v) { if (first) p.value = v; else soon(p, v); };
    if (n.k === 'w') {
      var hiss = n.v[0] === 4, o = hiss ? ctx.createBufferSource() : ctx.createOscillator(), a = g(0), end = g(1), was = '', loud = n.loud || 1; o.connect(a); a.connect(end); x.out = end;
      if (hiss) { o.buffer = hissOf(ctx); o.loop = true; }
      x.tune = function (n) {
        put(a.gain, Math.pow(n01(n.v[3]), 1.5) * (n.v[0] === 2 || n.v[0] === 3 ? 0.6 : 1) * loud);
        if (hiss) { put(o.playbackRate, Math.pow(2, semis(n.v[1]) / 12)); return; }
        put(o.detune, semis(n.v[1]) * 100); var s = n.v[0] === 5 ? 'd' + n.d.join() : 't' + n.v[0]; if (s !== was) { was = s; if (n.v[0] === 5) o.setPeriodicWave(drawn(ctx, n.d)); else o.type = ['sine', 'triangle', 'sawtooth', 'square'][n.v[0]]; }
      };
      if (!hiss) { var dr = n01(n.v[2]); if (n.from) { o.frequency.setValueAtTime(n.from, t); o.frequency.exponentialRampToValueAtTime(hz, t + 0.07); } else if (dr) { o.frequency.setValueAtTime(Math.min(12000, hz * Math.pow(2, dr * 5)), t); o.frequency.exponentialRampToValueAtTime(hz, t + 0.02 + dr * 0.16); } else o.frequency.setValueAtTime(hz, t); }
      x.on = function (t) { o.start(t, hiss ? Math.random() * 0.8 : undefined); }; if (!hiss) x.on = function (t) { o.start(t); };
      x.off = function (t) { end.gain.setTargetAtTime(0, t, 0.008); try { o.stop(t + 0.06); } catch (e) {} };
    } else if (n.k === 'e') {
      var e = g(0), v = n.v; x.in = x.out = e; x.tune = function (n) { v = n.v; };
      x.on = function (t) { var p = e.gain, a = secs.start(v[0]); p.cancelScheduledValues(t); if (n.once) p.setValueAtTime(0, t);
        if (n.once && a < 0.03) p.linearRampToValueAtTime(1, t + a); else p.setTargetAtTime(1, t, a / 3);   // a ramp still arrives if the phone is a moment late; a quick setTarget would be skipped and the note lost
        p.setTargetAtTime(n01(v[1]), t + a, secs.fade(v[2]) / 3); };
      x.off = function (t) { e.gain.cancelScheduledValues(t); e.gain.setTargetAtTime(0, t, secs.fade(v[2]) / 4); };
    } else if (n.k === 'f') {
      var f = ctx.createBiquadFilter(), open = n.loud > 1 ? 1.7 : 1; x.in = x.out = f; x.tune = function (n) { f.type = ['lowpass', 'highpass', 'bandpass'][n.v[0]]; put(f.frequency, Math.min(18000, 60 * Math.pow(2, n01(n.v[1]) * 8) * open)); put(f.Q, n01(n.v[2]) * (n.v[0] === 2 ? 12 : 20)); };
    } else if (n.k === 'b') {
      var dl = ctx.createDelay(0.1), lfo = ctx.createOscillator(), am = g(0); lfo.connect(am); am.connect(dl.delayTime); x.in = x.out = dl;
      x.tune = function (n) { var s = 0.3 * Math.pow(2, n01(n.v[0]) * 5.6); put(lfo.frequency, s); var far = Math.min(0.018, n01(n.v[1]) * 0.07 / (2 * Math.PI * s)); put(am.gain, far); put(dl.delayTime, far + 0.0002); };   // no longer than the wobble needs, or every note is late
      lfo.start(Math.max(0, t || 0)); x.free = function (t) { try { lfo.stop(t); } catch (e) {} };
    } else if (n.k === 'c') {
      var i = g(0), sh = ctx.createWaveShaper(), po = g(1); sh.curve = CURVE; i.connect(sh); sh.connect(po); x.in = i; x.out = po; x.tune = function (n) { var a = n01(n.v[0]); put(i.gain, 0.2 + a * a * 9); put(po.gain, 1.1 - a * 0.6); };
    } else if (n.k === 't') {
      var ti = g(1), to = g(1), d = ctx.createDelay(1.2), fb = g(0), wet = g(0), lp = ctx.createBiquadFilter(); lp.frequency.value = 3800; ti.connect(to); ti.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(wet); wet.connect(to); x.in = ti; x.out = to;
      x.tune = function (n) { put(d.delayTime, 0.04 + n01(n.v[0]) * 0.8); put(fb.gain, n01(n.v[1]) * 0.78); put(wet.gain, n01(n.v[1]) * 0.9); };
    } else if (n.k === 'r') {
      var ri = g(1), ro = g(1), cv = ctx.createConvolver(), rw = g(0), sz = -1; ri.connect(ro); ri.connect(cv); cv.connect(rw); rw.connect(ro); x.in = ri; x.out = ro;
      x.tune = function (n) { if (sz !== n.v[0]) { sz = n.v[0]; cv.buffer = roomOf(ctx, sz); } put(rw.gain, n01(n.v[1]) * 1.6); };
    } else { var l = g(1); x.in = x.out = l; x.tune = function (n) { put(l.gain, n01(n.v[0]) * 2); }; }
    x.tune(n); first = false; return x;
  }
  function form(G) { return G.n.map(function (n) { return n.k + (n.k === 'w' && n.v[0] === 4 ? 'h' : ''); }).join() + '|' + G.e.join(';'); }

  function rig(ctx, G, out) {
    var ord = order(G), one = {}, into = function (i) { return G.e.filter(function (e) { return e[1] === i; }); }, live = [], taps = [], last = 0, end = ctx.createGain(); end.gain.value = 0.4; end.connect(out);
    var heard = G.n.map(function (_, i) { return reaches1(i); }); function reaches1(i) { return G.e.some(function (e) { return e[0] === i && (e[1] < 0 || reaches1(e[1])); }); }
    ord.forEach(function (i) { var n = G.n[i]; if (n.k === 't' || n.k === 'r' || into(i).some(function (e) { return one[e[0]]; })) one[i] = part(ctx, n, 0, ctx.currentTime); });
    G.e.forEach(function (e) { if (one[e[0]]) one[e[0]].out.connect(e[1] < 0 ? end : one[e[1]].in); });
    function under(i) { var a = []; G.e.forEach(function (e) { if (e[0] === i && e[1] >= 0) { if (G.n[e[1]].k === 'e') a.push(G.n[e[1]]); a = a.concat(under(e[1])); } }); return a; }
    var R = { form: form(G), G: G, end: end,
      // len: seconds, or null to hold it until off(t)
      note: function (hz, t, len, how) {
        var N = G.n.slice(), ups = {}, mine = {}, voice = { off: off, done: 0 }, hold = 0, drum = true, any = false, a = ctx.currentTime; t = Math.max(t, a);
        G.n.forEach(function (n, i) { if (!one[i] && (heard[i] || taps.length)) { var c = Object.assign({}, n, { once: true }, how); mine[i] = part(ctx, c, hz, t); } });
        G.e.forEach(function (e) { if (mine[e[0]] && (e[1] < 0 || mine[e[1]] || one[e[1]])) mine[e[0]].out.connect(e[1] < 0 ? end : (mine[e[1]] || one[e[1]]).in); });
        taps.forEach(function (x) { if (mine[x[0]]) mine[x[0]].out.connect(x[1]); });
        var each = function (f) { Object.keys(mine).forEach(function (i) { f(mine[i], N[i], +i); }); }, envs = [];
        G.n.forEach(function (n, i) { if (n.k === 'e' && one[i]) one[i].on(t); }); each(function (p) { p.on(t); });
        G.n.forEach(function (n, i) { if (n.k !== 'w' || !mine[i]) return; any = true; var u = ups[i] = under(i); envs = envs.concat(u); if (!u.some(function (q) { return q.v[1] < 2; })) drum = false; });
        function off(at) {
          if (voice.done) return; at = Math.max(at, t + 0.02, ctx.currentTime); var stop = at; N.forEach(function (n, i) { if (n.k === 'e' && one[i] && live[live.length - 1] === voice) one[i].off(at); });
          each(function (p, n, i) { if (n.k === 'e') p.off(at); if (n.k === 'w') { var u = ups[i] || [], s = at + (u.length ? Math.max.apply(null, u.map(function (q) { return secs.fade(q.v[2]); })) * 1.3 : 0); stop = Math.max(stop, s); p.off(s); } });
          each(function (p) { p.free(stop + 0.1); }); voice.done = stop + 0.2; last = Math.max(last, stop);
        }
        voice.mine = mine; live.push(voice); last = Math.max(last, t);
        if (!any) voice.done = t; else if (drum && envs.length) { var L = Math.max.apply(null, envs.map(function (q) { return secs.start(q.v[0]) + secs.fade(q.v[2]) * 1.6; })); off(t + L); } else if (len != null) off(t + len);
        sweep(); if (live.length > 10) live.filter(function (v) { return !v.done; }).slice(0, live.length - 10).forEach(function (v) { v.off(ctx.currentTime); });
        return voice;
      },
      tune: function (H) { G = R.G = H; H.n.forEach(function (n, i) { if (one[i]) one[i].tune(n); live.forEach(function (v) { if (!v.done || v.done > ctx.currentTime) if (v.mine[i]) v.mine[i].tune(n); }); }); },
      tap: function (i, node) { taps = i == null ? [] : [[i, node]]; if (i != null && one[i]) one[i].out.connect(node); },
      busy: function (now) { sweep(); return live.length > 0 || now < last + 9; },
      close: function () { try { end.disconnect(); } catch (e) {} Object.keys(one).forEach(function (i) { one[i].free(ctx.currentTime); try { one[i].out.disconnect(); } catch (e) {} }); }
    };
    function sweep() { var now = ctx.currentTime; live = live.filter(function (v) { if (!v.done || v.done > now) return true; Object.keys(v.mine).forEach(function (i) { try { v.mine[i].out.disconnect(); } catch (e) {} }); return false; }); }
    return R;
  }

  // What comes out of each box for one note, worked out without playing it. -> { rate, hz, ch: [Float32Array per box, then the speaker] }
  function still(G, hz) {
    var OC = window.OfflineAudioContext || window.webkitOfflineAudioContext, n = G.n.length, rate = 44100, ctx = new OC(n + 1, Math.round(rate * 1.4), rate), m = ctx.createChannelMerger(n + 1), sp = ctx.createGain(), H = { n: G.n, e: G.e.slice() };
    sp.connect(m, 0, n); m.connect(ctx.destination); var R = rig2(ctx, H, sp, function (i, node) { var q = ctx.createGain(); q.channelCount = 1; q.channelCountMode = 'explicit'; node.connect(q); q.connect(m, 0, i); });
    R(hz);
    return new Promise(function (ok, no) { ctx.oncomplete = function (e) { var ch = []; for (var i = 0; i <= n; i++) ch.push(e.renderedBuffer.getChannelData(i)); ok({ rate: rate, hz: hz, ch: ch }); }; var p = ctx.startRendering(); if (p && p.catch) p.catch(no); });
  }
  function rig2(ctx, G, out, each) {   // every box once, all of them tapped
    var ps = G.n.map(function (n) { return part(ctx, Object.assign({}, n, { once: true }), 130.81, 0); });
    out.channelCount = 1; out.channelCountMode = 'explicit'; G.e.forEach(function (e) { ps[e[0]].out.connect(e[1] < 0 ? out : ps[e[1]].in); }); ps.forEach(function (p, i) { each(i, p.out); });
    return function () { ps.forEach(function (p, i) { p.on(0); if (G.n[i].k === 'e') p.off(0.7); if (G.n[i].k === 'w') p.off(G.e.some(function (e) { return e[0] === i && e[1] >= 0; }) && G.n.some(function (q) { return q.k === 'e'; }) ? 1.3 : 0.7); }); };
  }
  window.SonicBench = { KINDS: KINDS, MAX: MAX, read: read, write: write, make: make, join: join, cut: cut, tidy: tidy, form: form, rig: rig, still: still, semis: semis };
})();

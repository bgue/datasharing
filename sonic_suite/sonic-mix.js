/* ============================================================
   Sonic Suite: a tape's mix (sonic-mix.js)
   Sits between the tape's layers and the speakers. sonic-tape.js loads it when a tape has a mix, and mix_room.html always has it.
   What a mix is made of is checked by tidyX and tidyMix in sonic-tape.js:
     layer.x  { lv: dB, p: [x, y], k: [[bar, dB, x, y, jump]], mv: { b: bars a round, c: 1 or -1 } or { b, m: 0 round, 1 back and forth, 2 once, q: [x, y, x, y...] },
                cut: Hz, lo, mi, hi: dB, sq, rm, ec: 0-100, w: 0-200, id, dk: the id of the layer it dips for }
     tape.mix { rk: small, hall, outdoors   et: eighth, dotted eighth, quarter, half   gl: 0-100   ld: 1 loud }
   Places are on a round stage: you are at 0,0 facing 0,1, and the edge is 1 away. HOME is where a sound goes through unchanged.
     const M = SonicMix(ctx, out, { compare })   compare: also measures the tape without its mix, for Before / After
     M.input(L)   M.after(L)   M.tap   M.sync(layers, mix, bpm)   M.tick(time)   M.drop(L)
   Nothing is wired in until something needs it, so an untouched layer costs a phone next to nothing.
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicMix) return;
  var HOME = [0, 0.45], TURN = Math.PI * 2, ECHO = [0.5, 0.75, 1, 2];   // echo times in beats
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function db(x) { return x <= -60 ? 0 : Math.pow(10, x / 20); }

  // Where a point on the stage is, as sound
  function sound(p) {
    var r = Math.min(1, Math.hypot(p[0], p[1])), far = Math.max(0, (r - 0.45) / 0.55), back = Math.max(0, -p[1]);
    return { pan: clamp(p[0], -1, 1), gain: db(-10 * far - 1.5 * back), cut: 20000 * Math.pow(0.17, far) * (1 - 0.4 * back), room: 0.4 * far };
  }
  function along(q, u) {   // u: 0 to 1 along the drawn line, at an even speed
    var n = q.length / 2, i, len = [0], d; for (i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(q[2 * i] - q[2 * i - 2], q[2 * i + 1] - q[2 * i - 1]));
    d = u * len[n - 1]; for (i = 1; i < n - 1 && len[i] < d; i++);
    var f = len[i] > len[i - 1] ? (d - len[i - 1]) / (len[i] - len[i - 1]) : 0; return [q[2 * i - 2] + (q[2 * i] - q[2 * i - 2]) * f, q[2 * i - 1] + (q[2 * i + 1] - q[2 * i - 1]) * f];
  }
  // A layer's level and place. bar: where the tape is. gone: bars since the tape started, for things that take longer than the tape.
  function at(x, bar, gone) {
    var lv = x.lv || 0, p = x.p || HOME, k = x.k || [], i = 0, a = [0, lv, p[0], p[1], 1], z;
    for (; i < k.length && k[i][0] <= bar + 1e-6; i++) a = k[i]; z = k[i];
    if (z && !z[4]) { var f = (bar - a[0]) / (z[0] - a[0]); lv = Math.max(-60, a[1]) + (z[1] - a[1]) * f; p = [a[2] + (z[2] - a[2]) * f, a[3] + (z[3] - a[3]) * f]; }
    else { lv = a[1]; p = [a[2], a[3]]; }
    if (x.mv) {
      var u = Math.max(0, gone) / x.mv.b;
      if (x.mv.q) p = along(x.mv.q, x.mv.m === 2 ? Math.min(1, u) : x.mv.m ? 1 - Math.abs(1 - u % 1 * 2) : u % 1);
      else { var t = u * TURN * x.mv.c, r = Math.max(0.2, Math.hypot(p[0], p[1])), g = Math.atan2(p[0], p[1]) + t; p = [Math.sin(g) * r, Math.cos(g) * r]; }
    }
    return { lv: lv, p: p };
  }

  function SonicMix(ctx, out, o) {
    o = o || {}; var M = {}, strips = new Map(), layers = [], mix = {}, bpm = 112, mode = 'speakers', solo = null, before = false, last = null, room = null, echo = null, match = 1, eIn = 0, eOut = 0, buf = new Float32Array(2048);
    function gain(v) { var g = ctx.createGain(); g.gain.value = v == null ? 1 : v; return g; }
    function eq(type, f) { var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; return b; }
    function set(p, v, t, tau) { t = Math.max(t || 0, ctx.currentTime); p.setTargetAtTime(v, t, tau || 0.02); }
    function off(n) { try { n.disconnect(); } catch (e) {} }
    // Web Audio turns a compressor up by itself. This is how much, in dB.
    function lift(thr, ratio) { return -0.6 * thr * (1 - 1 / ratio); }
    function comp(thr, ratio, knee, a, r) { var c = ctx.createDynamicsCompressor(); c.threshold.value = thr; c.ratio.value = ratio; c.knee.value = knee; c.attack.value = a; c.release.value = r; return c; }

    // The whole mix: everything added up, then glue, then a limiter that stops at -1 dB
    var sum = gain(), glue = null, glueOut = gain(), loud = gain(), lim = comp(-3, 20, 0, 0.002, 0.12), trim = gain(db(-lift(-3, 20))), top = ctx.createWaveShaper(), wet = gain(), dry = gain(), dryOut = gain(0), mono = gain(), cone = eq('highpass', 20), seeIn = null, seeOut = null;
    var c = new Float32Array(2049), i, v; for (i = 0; i < 2049; i++) { v = i / 1024 - 1; c[i] = clamp(v, -0.891, 0.891); } top.curve = c;
    M.tap = gain(); sum.connect(glueOut); glueOut.connect(loud); loud.connect(lim); lim.connect(trim); trim.connect(top); top.connect(M.tap); M.tap.connect(wet); wet.connect(mono); mono.connect(out);
    if (o.compare) {
      seeIn = ctx.createAnalyser(); seeOut = ctx.createAnalyser(); [seeIn, seeOut].forEach(function (a) { a.fftSize = 2048; });
      dry.connect(seeIn); dry.connect(dryOut); dryOut.connect(mono); M.tap.connect(seeOut);
    }
    function power(a) { a.getFloatTimeDomainData(buf); var s = 0, pk = 0; for (var i = 0; i < buf.length; i++) { s += buf[i] * buf[i]; pk = Math.max(pk, Math.abs(buf[i])); } return { s: s / buf.length, peak: pk }; }
    M.level = function () { return seeOut ? power(seeOut).peak : 0; };
    M.heat = function (L) { var S = strips.get(L); return S && S.see ? power(S.see).peak : 0; };

    // ---------- the shared room and echo ----------
    function dice(s) { return function () { s = (s * 16807) % 2147483647; return s / 1073741824 - 1; }; }
    function hall(kind) {   // the same room every time
      var R = ctx.sampleRate, len = [0.45, 2.2, 1.1][kind], b = ctx.createBuffer(2, Math.round(len * R), R), r = dice(4321 + kind);
      for (var k = 0; k < 2; k++) {
        var d = b.getChannelData(k), low = 0; for (var i = 0; i < d.length; i++) { var t = i / R; low += (r() - low) * [0.7, 0.45 - 0.3 * t / len, 0.3][kind]; d[i] = kind === 2 ? low * 0.1 * Math.exp(-5 * t) : low * Math.exp(-6.9 * t / len) * Math.min(1, t / [0.002, 0.02, 0][kind]); }
        if (kind === 2) [[0.061, 0.8], [0.113, 0.6], [0.19, 0.5], [0.31, 0.33], [0.47, 0.2]].forEach(function (e, j) { var n = Math.round((e[0] + k * 0.011 * (j % 2 ? 1 : -1)) * R); for (var q = 0; q < 90; q++) d[n + q] += e[1] * Math.sin(Math.PI * q / 90) * 0.14; });
      }
      return b;
    }
    function needRoom() { if (!room) { room = { in: gain(), out: gain(1.6), c: null, k: -1 }; room.out.connect(sum); } if (room.k !== (mix.rk || 0)) { room.k = mix.rk || 0; if (room.c) off(room.c); off(room.in); room.c = ctx.createConvolver(); room.c.buffer = hall(room.k); room.in.connect(room.c); room.c.connect(room.out); } return room.in; }
    function needEcho() {
      if (!echo) { echo = { in: gain(), d: ctx.createDelay(6.1), f: gain(0.42), lp: eq('lowpass', 3800), out: gain(0.9) }; echo.in.connect(echo.d); echo.d.connect(echo.lp); echo.lp.connect(echo.f); echo.f.connect(echo.d); echo.lp.connect(echo.out); echo.out.connect(sum); echo.d.delayTime.value = beatEcho(); }
      set(echo.d.delayTime, beatEcho(), 0, 0.05); return echo.in;
    }
    function beatEcho() { return Math.min(6, ECHO[mix.et == null ? 1 : mix.et] * 60 / bpm); }

    // ---------- one layer ----------
    function strip(L) {
      var S = strips.get(L); if (S) return S; S = { in: gain(), solo: gain(), post: gain(), rm: gain(0), ec: gain(0), n: {}, mid: [], sig: null }; S.in.connect(S.solo); S.in.channelCount = S.solo.channelCount = 2; S.solo.channelCountMode = 'explicit';
      if (o.compare) { S.see = ctx.createAnalyser(); S.see.fftSize = 2048; S.post.connect(S.see); S.solo.connect(dry); }
      S.post.connect(sum); strips.set(L, S); return S;
    }
    function build(S, x) {   // only what this layer uses
      var at = !!(x.p || x.k || x.mv), sig = [x.cut ? 1 : 0, x.lo || x.mi || x.hi ? 1 : 0, x.sq ? 1 : 0, at ? 1 : 0, x.w != null && x.w !== 100 ? 1 : 0, x.dk ? 1 : 0, mode === 'head' ? 1 : 0].join(''); if (sig === S.sig) return; S.sig = sig;
      S.mid.forEach(off); off(S.solo); if (o.compare) S.solo.connect(dry); var n = S.n = {}, all = [], end = S.solo;
      function add(a, z) { end.connect(a); all.push(a); if (z && z !== a) all.push(z); end = z || a; return a; }
      if (x.cut) n.cut = add(eq('highpass', x.cut));
      if (x.lo || x.mi || x.hi) { n.lo = add(eq('lowshelf', 180)); n.mi = add(eq('peaking', 1000)); n.mi.Q.value = 0.7; n.hi = add(eq('highshelf', 5000)); }
      if (x.sq) { n.sq = add(comp(-8 - 0.3 * x.sq, 2 + 0.04 * x.sq, 10, 0.006, 0.16)); n.sqOut = add(gain()); }
      n.lv = add(gain()); if (x.dk) n.dk = add(gain());
      if (x.w != null && x.w !== 100) {   // the middle and the sides, mixed again
        var sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2); n.w = [gain(), gain(), gain(), gain()]; end.connect(sp); sp.connect(n.w[0], 0); sp.connect(n.w[1], 1); sp.connect(n.w[2], 0); sp.connect(n.w[3], 1); n.w[0].connect(mg, 0, 0); n.w[1].connect(mg, 0, 0); n.w[2].connect(mg, 0, 1); n.w[3].connect(mg, 0, 1); all.push(sp, mg); all = all.concat(n.w); end = mg;
      }
      if (at) n.far = add(eq('lowpass', 20000)); if (at) n.far.Q.value = 0.5;
      if (mode === 'head') { n.hp = add(ctx.createPanner()); n.hp.panningModel = 'HRTF'; n.hp.distanceModel = 'linear'; n.hp.rolloffFactor = 0; n.make = add(gain(1.3)); }
      else if (at && ctx.createStereoPanner) n.pan = add(ctx.createStereoPanner());
      end.connect(S.post); S.mid = all;
    }
    function tone(S, x) {   // the settings that stay put
      var n = S.n; build(S, x); n = S.n;
      if (n.cut) set(n.cut.frequency, x.cut); if (n.lo) { set(n.lo.gain, x.lo || 0); set(n.mi.gain, x.mi || 0); set(n.hi.gain, x.hi || 0); }
      if (n.sq) { var th = -8 - 0.3 * x.sq, ra = 2 + 0.04 * x.sq; set(n.sq.threshold, th); set(n.sq.ratio, ra); set(n.sqOut.gain, db(-0.2 * lift(th, ra))); }
      if (n.w) { var a = (1 + x.w / 100) / 2, b = (1 - x.w / 100) / 2; set(n.w[0].gain, a); set(n.w[1].gain, b); set(n.w[2].gain, b); set(n.w[3].gain, a); }
      if (n.dk && !last) { n.dk.gain.cancelScheduledValues(0); n.dk.gain.value = 1; }
      set(S.solo.gain, !solo || solo.indexOf(S.L) >= 0 ? 1 : 0, 0, 0.01);
      if (x.ec) { if (!S.toE) { S.post.connect(S.ec); S.ec.connect(needEcho()); S.toE = true; } } if (S.toE) set(S.ec.gain, Math.pow((x.ec || 0) / 100, 1.5));
      if (x.rm || x.p || x.k || x.mv) { var r = needRoom(); if (!S.toR) { S.post.connect(S.rm); S.rm.connect(r); S.toR = true; } }
    }
    function seat(S, x, bar, gone, t, first) {
      var now = at(x, bar, gone), n = S.n, p = now.p, s = sound(p), tau = first ? 0.004 : 0.03; S.now = now;
      var g = db(now.lv) * (n.far ? s.gain : 1), k = [g, s.pan, s.cut, s.room, p[1]].map(function (v) { return v.toFixed(3); }).join() + S.sig + (x.rm || 0); if (k === S.k && !first) return; S.k = k;
      set(n.lv.gain, g, t, tau); if (n.far) set(n.far.frequency, s.cut, t, tau); if (n.pan) set(n.pan.pan, s.pan, t, tau);
      if (n.hp) { var r = Math.hypot(p[0], p[1]) || 1, hx = n.far ? p[0] / r : 0, hz = n.far ? -p[1] / r : -1; if (n.hp.positionX) { set(n.hp.positionX, hx, t, tau); set(n.hp.positionZ, hz, t, tau); } else n.hp.setPosition(hx, 0, hz); }
      if (S.toR) set(S.rm.gain, Math.pow((x.rm || 0) / 100, 1.5) + (n.far ? s.room : 0), t, tau);
    }

    M.input = function (L) { return strip(L).in; };
    M.after = function (L) { return strip(L).post; };
    M.drop = function (L) { var S = strips.get(L); if (!S) return; S.mid.concat([S.in, S.solo, S.post, S.rm, S.ec]).forEach(off); strips.delete(L); };
    M.sync = function (ls, m, b, bar) {   // after any change
      layers = ls; mix = m || {}; bpm = b;
      strips.forEach(function (S, L) { if (ls.indexOf(L) < 0) M.drop(L); });
      ls.forEach(function (L) { var S = strip(L), x = L.x || {}; S.L = L; tone(S, x); S.k = ''; seat(S, x, last ? last.bar : bar || 0, last ? last.gone : bar || 0, 0); });
      if (room) needRoom(); if (echo) needEcho();
      if (mix.gl && !glue) { glue = comp(-20, 2, 12, 0.02, 0.25); off(sum); sum.connect(glue); glue.connect(glueOut); } else if (!mix.gl && glue) { off(sum); off(glue); glue = null; sum.connect(glueOut); set(glueOut.gain, 1); }
      if (glue) { var th = -6 - 0.18 * mix.gl, ra = 1.5 + 0.015 * mix.gl; set(glue.threshold, th); set(glue.ratio, ra); set(glueOut.gain, db(-0.45 * lift(th, ra))); }
      set(loud.gain, mix.ld ? db(7) : 1);
    };
    // Every 50 ms while the tape plays. T: { now, to, began, one: seconds a bar, all: bars, hits(L, from, to) -> times }
    M.tick = function (T) {
      var t = T.to, gone = (t - T.began) / T.one, bar = ((gone % T.all) + T.all) % T.all, was = last, first = !was || was.began !== T.began || was.one !== T.one, from = first ? T.now : was.to; last = { bar: bar, gone: gone, to: t, began: T.began, one: T.one };
      layers.forEach(function (L) {
        var S = strips.get(L), x = L.x; if (!S) return; x = x || {};
        if (first) { S.k = ''; seat(S, x, bar, gone, T.now, true); }
        else if (x.k || x.mv) {
          var jump = null; if (x.k) x.k.concat([[0, 0, 0, 0, 1]]).forEach(function (k) { if (!k[4]) return; var a = t - ((bar - k[0] + T.all) % T.all) * T.one; if (a > from) jump = a; });   // on the beat, not a bit after
          seat(S, x, bar, gone, jump == null ? T.now : jump, jump != null);
        }
        if (x.dk && S.n.dk) { var src = layers.filter(function (l) { return l.x && l.x.id === x.dk; })[0], g = S.n.dk.gain; if (src && !src.m) T.hits(src, from, t).forEach(function (a) { a = Math.max(a, ctx.currentTime); g.setTargetAtTime(0.22, a, 0.008); g.setTargetAtTime(1, a + 0.07, 0.11); }); }
      });
      if (o.compare) { eIn = eIn * 0.98 + power(seeIn).s; eOut = eOut * 0.98 + power(seeOut).s; if (before && eIn > 1e-7 && eOut > 1e-7) { match = clamp(Math.sqrt(eOut / eIn), 0.1, 8); set(dryOut.gain, match, 0, 0.3); } }
    };
    M.stop = function () { last = null; strips.forEach(function (S) { if (S.n.dk) { S.n.dk.gain.cancelScheduledValues(0); S.n.dk.gain.setTargetAtTime(1, ctx.currentTime, 0.02); } }); };
    M.where = function (L) { var S = strips.get(L); return S && S.now; };
    M.solo = function (a) { if (a !== undefined) { solo = a && a.length ? a : null; strips.forEach(function (S) { set(S.solo.gain, !solo || solo.indexOf(S.L) >= 0 ? 1 : 0, 0, 0.01); }); } return solo; };
    M.before = function (b) { if (b !== undefined) { before = !!b; if (before && eIn > 1e-7 && eOut > 1e-7) match = clamp(Math.sqrt(eOut / eIn), 0.1, 8); set(wet.gain, before ? 0 : 1); set(dryOut.gain, before ? match : 0); } return before; };
    M.mode = function (m) {   // phone: one small speaker. head: placed for each ear.
      if (m) { mode = m; mono.channelCount = m === 'phone' ? 1 : 2; mono.channelCountMode = m === 'phone' ? 'explicit' : 'max'; off(mono); if (m === 'phone') { cone.frequency.value = 280; mono.connect(cone); cone.connect(out); } else mono.connect(out); M.sync(layers, mix, bpm); } return mode;
    };
    return M;
  }
  SonicMix.at = at; SonicMix.HOME = HOME; SonicMix.sound = sound; window.SonicMix = SonicMix;
})();

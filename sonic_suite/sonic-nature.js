/* sonic-nature.js: ice and frogs, for Sound Immersion (#67).
     const N = SonicNature({ ctx(), out(), dry(), noise() })   out: where this sound goes now. dry: always the same place, for the echo
     N.crack(t, { f, vel, far: 0 near to 3 across the lake, big })   f is the note it lands on
     N.groan(t, { f, vel })    N.ticks(t, { n, vel })
     N.chorus(t, { f, vel, pan, far })   N.wood(t, { f, n, vel, pan })   N.toad(t, { f, vel, pan })   N.plop(t, { vel, pan })
     N.crowd(ctx, notes)       a loop of a lot of chorus frogs a long way off, as a buffer
   Ice: high notes go through it faster, so they get to you first. The pitch falls as one over time squared. It's mostly hiss: a clean tone falling like that is a laser.
   A chorus frog sounds like a thumb along a comb: a run of short pings that speeds up, rises and swells. Real ones are about an octave higher. */
(function () {
  'use strict';
  window.SonicNature = function (o) {
    var N = {}, echo = null, R = Math.random;
    function to(pan) { var d = gain(1.6), p; d.connect(o.out()); if (!pan) return d; p = o.ctx().createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(d); return p; }
    function gain(v) { var g = o.ctx().createGain(); g.gain.value = v; return g; }
    function osc(t, end, f, g, type) { var x = o.ctx().createOscillator(); x.type = type || 'sine'; if (f) x.frequency.value = f; x.connect(g); x.start(t); x.stop(end); return x; }
    function hiss(t, end, node) { var s = o.ctx().createBufferSource(); s.buffer = o.noise(); s.loop = true; s.connect(node); s.start(t, R() * 0.8); s.stop(end); return s; }
    function filter(type, f, q) { var b = o.ctx().createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
    function far() {   // the other shore answers three times, duller each time
      if (echo) return echo; var c = o.ctx(); echo = gain(1);
      [[0.09, 0.5, 2600, -0.5], [0.21, 0.25, 1700, 0.55], [0.37, 0.125, 1100, -0.2]].forEach(function (e) { var d = c.createDelay(1), f = filter('lowpass', e[2], 0.5), g = gain(e[1]), p = c.createStereoPanner(); d.delayTime.value = e[0]; p.pan.value = e[3]; echo.connect(d); d.connect(f); f.connect(g); g.connect(p); p.connect(o.dry()); });
      return echo;
    }

    N.crack = function (t, x) {
      var c = o.ctx(), T = x.big ? 1.5 : [0.08, 0.14, 0.34, 0.55][x.far], top = [3400, 3100, 2800, 2500][x.far], f = x.f, n = 64, k = Math.sqrt(top) / Math.sqrt(f), t0 = T / (k - 1), D = Math.sqrt(top) * t0, cur = new Float32Array(n);
      for (var i = 0; i < n; i++) cur[i] = Math.pow(D / (t0 + T * i / (n - 1)), 2); t = Math.max(t, c.currentTime + 0.002);
      var v = x.vel * [1, 0.8, 0.6, 0.45][x.far] * (x.big ? 1.5 : 1), end = t + T + 0.25, body = gain(0), out = to((R() - 0.5) * 1.2), dull = filter('lowpass', [7000, 4200, 2600, 1900][x.far], 0.5), g = body.gain, a = x.big ? 0.12 : 0.004 + x.far * 0.012;
      g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(v, t + a); g.exponentialRampToValueAtTime(v * 0.35, t + T); g.exponentialRampToValueAtTime(0.0001, t + T + 0.2);
      var bp = filter('bandpass', top, 11), ng = gain(2.6), sg = gain(0.05); bp.frequency.setValueCurveAtTime(cur, t, T); hiss(t, end, bp); bp.connect(ng); ng.connect(body); osc(t, end, 0, sg).frequency.setValueCurveAtTime(cur, t, T); sg.connect(body);
      body.connect(dull); dull.connect(out); var e = gain([0.35, 0.5, 0.7, 0.8][x.far]); dull.connect(e); e.connect(far());
      var tail = gain(0), tg = tail.gain, s = t + T * 0.75; tg.setValueAtTime(0.0001, s); tg.linearRampToValueAtTime(0.045 * v, s + 0.12); tg.exponentialRampToValueAtTime(0.0001, s + 2.4); osc(s, s + 2.5, f, tail); osc(s, s + 2.5, f * 1.0035, tail); tail.connect(out); tail.connect(e);
    };
    N.groan = function (t, x) {
      var c = o.ctx(), L = 3.2 + R() * 1.6, f = x.f, end = t + L, g = gain(0), lp = filter('lowpass', 900, 0.8), mg = gain(0), car = osc(t, end + 0.05, f, lp), mod = osc(t, end + 0.05, f * 1.62, mg); t = Math.max(t, c.currentTime);
      [[car, 1], [mod, 1.62]].forEach(function (p) { p[0].frequency.setValueAtTime(f * p[1], t); p[0].frequency.linearRampToValueAtTime(f * p[1] * 1.02, t + L * 0.35); p[0].frequency.linearRampToValueAtTime(f * p[1] * 0.96, end); });
      mg.connect(car.frequency); mg.gain.setValueAtTime(f, t); mg.gain.linearRampToValueAtTime(f * 2.5, t + L * 0.45); mg.gain.linearRampToValueAtTime(f * 0.8, end);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.12 * x.vel, t + L * 0.4); g.gain.linearRampToValueAtTime(0.085 * x.vel, t + L * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, end); lp.connect(g); g.connect(to((R() - 0.5) * 0.8)); var e = gain(0.5); g.connect(e); e.connect(far());
    };
    N.ticks = function (t, x) {
      var n = x.n, at = t, g = gain(0), bp = filter('bandpass', 2300, 2.5), i; g.gain.setValueAtTime(0.0001, t);
      for (i = 0; i < n; i++) { at += 0.06 + R() * 0.22; g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(x.vel * 0.5 * (0.4 + 0.6 * R()), at + 0.001); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.018); bp.frequency.setValueAtTime(1500 + R() * 1800, at); }
      hiss(t, at + 0.05, bp); bp.connect(g); g.connect(to((R() - 0.5) * 1.4)); var e = gain(0.4); g.connect(e); e.connect(far());
    };

    N.chorus = function (t, x) {
      var n = 12 + Math.floor(R() * 5), g = gain(0), g2 = gain(0.25), at = t, i, q, f, v; t = at = Math.max(t, o.ctx().currentTime + 0.002); var times = [];
      for (i = 0; i < n; i++) { times.push(at); at += (1 / (14 + 8 * i / n)) * (0.92 + R() * 0.16); }
      var a = osc(t, at + 0.05, 0, g), b = osc(t, at + 0.05, 0, g2), out = filter('lowpass', x.far ? 2000 : 5200, 0.5); g2.connect(g);
      times.forEach(function (s, i) { q = i / (n - 1); f = x.f * Math.pow(2, (q * 2 - 1.4) / 12); v = x.vel * (x.far ? 0.05 : 0.12) * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, 0.12 + q * 0.72))); a.frequency.setValueAtTime(f, s); a.frequency.linearRampToValueAtTime(f * 1.03, s + 0.02); b.frequency.setValueAtTime(f * 2, s); b.frequency.linearRampToValueAtTime(f * 2.06, s + 0.02); g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(v, s + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.03); });
      g.connect(out); out.connect(to(x.pan)); return at - t;
    };
    N.wood = function (t, x) {   // a duck having a quiet laugh
      var n = x.n, g = gain(0), b1 = filter('bandpass', 850, 3.5), b2 = filter('bandpass', 1500, 5), at = Math.max(t, o.ctx().currentTime + 0.002), s0 = at, car, hits = [], i; for (i = 0; i < n; i++) { hits.push(at); at += 0.15 + R() * 0.09; }
      car = osc(s0, at + 0.1, x.f, b1, 'sawtooth'); car.connect(b2);
      hits.forEach(function (s, i) { car.frequency.setValueAtTime(x.f * (1.12 - i * 0.03), s); car.frequency.exponentialRampToValueAtTime(x.f * 0.8, s + 0.09); g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(x.vel * 0.22 * (1 - i * 0.12), s + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.11); });
      b1.connect(g); b2.connect(g); g.connect(to(x.pan));
    };
    N.toad = function (t, x) {
      var L = 3 + R() * 1.6, am = gain(0.7), g = gain(0), lg = gain(0.3), end = (t = Math.max(t, o.ctx().currentTime)) + L; osc(t, end + 0.05, 27 + R() * 4, lg); lg.connect(am.gain);
      var a = osc(t, end + 0.05, x.f, am), b = gain(0.12); osc(t, end + 0.05, x.f * 2.01, b); b.connect(am); a.frequency.setValueAtTime(x.f * 0.985, t); a.frequency.linearRampToValueAtTime(x.f, t + 1);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(x.vel * 0.06, t + 1.2); g.gain.setValueAtTime(x.vel * 0.06, end - 0.9); g.gain.linearRampToValueAtTime(0.0001, end); am.connect(g); g.connect(to(x.pan));
    };
    N.plop = function (t, x) {
      var g = gain(0), end = (t = Math.max(t, o.ctx().currentTime)) + 0.2, a = osc(t, end, 260, g), bp = filter('bandpass', 1400, 1.2), h = gain(0); a.frequency.setValueAtTime(260, t); a.frequency.exponentialRampToValueAtTime(620, t + 0.07);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(x.vel * 0.22, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13); h.gain.setValueAtTime(x.vel * 0.12, t); h.gain.exponentialRampToValueAtTime(0.0001, t + 0.06); hiss(t, end, bp); bp.connect(h); h.connect(to(x.pan)); g.connect(to(x.pan));
    };

    N.crowd = function (c, notes) {   // plain sums, so it costs nothing while it plays. Goes round without a join.
      var rate = 22050, len = rate * 13, b = c.createBuffer(2, len, rate), s = 9341, r = function () { s = s * 48271 % 2147483647; return s / 2147483647; }, L = b.getChannelData(0), Q = b.getChannelData(1);
      for (var k = 0; k < 34; k++) {
        var f0 = notes[k % notes.length] * Math.pow(2, (r() - 0.5) / 12), pan = r(), loud = 0.25 + 0.75 * r() * r(), calls = 3 + Math.floor(r() * 3);
        for (var j = 0; j < calls; j++) {
          var at = (j + r() * 0.7) * 13 / calls * rate, n = 11 + Math.floor(r() * 6);
          for (var i = 0; i < n; i++) { var q = i / (n - 1), w = Math.PI * 2 * f0 * Math.pow(2, (q * 2 - 1.4) / 12) / rate, v = 0.05 * loud * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, 0.12 + q * 0.72))), p = Math.floor(at); for (var m = 0; m < 720; m++) { var y = v * Math.min(1, m / 70) * Math.exp(-m / 190) * Math.sin(w * m * (1 + m * 0.00002)), z = (p + m) % len; L[z] += y * (1 - pan * 0.8); Q[z] += y * (0.2 + pan * 0.8); } at += rate / (14 + 8 * q) * (0.92 + r() * 0.16); }
        }
      }
      return b;
    };
    return N;
  };
})();

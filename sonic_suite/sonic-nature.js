/* sonic-nature.js: ice and frogs, for Sound Immersion (#67).
     const N = SonicNature({ ctx(), out(), dry(), noise() })   out: where this sound goes now. dry: always the same place, for the echo
     N.crack(t, { vel, far: 0 near to 3 across the lake, big })    N.groan(t, { vel })  a creak    N.ticks(t, { vel })
     N.chorus(t, { f, vel, pan, far })   N.wood(t, { f, n, vel, pan })   N.toad(t, { f, vel, pan })   N.plop(t, { vel, pan })
     N.crowd(ctx, notes)       a loop of a lot of chorus frogs a long way off, as a buffer
   Ice is only crackle. Nothing in it has a pitch or slides, because that sounds like a synth.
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

    // Ice is a lot of tiny snaps, each one a few thousandths of a second, and no notes at all. They're worked out once, six ways for each distance, and then only played.
    var ice = {};
    function snaps(kind) {
      var c = o.ctx(), S = { 0: [0.7, 90, 2200, 7500], 1: [0.9, 75, 1700, 5200], 2: [1.1, 60, 1000, 3200], 3: [1.3, 46, 600, 1900], big: [4.6, 300, 900, 5200], creak: [2.6, 46, 260, 760], tick: [0.9, 7, 1800, 5200] }[kind], rate = c.sampleRate, len = Math.ceil((S[0] + 0.15) * rate), b = c.createBuffer(2, len, rate), L = b.getChannelData(0), Q = b.getChannelData(1), i, m, side = R() * 2 - 1, way = R() < 0.5 ? 1 : -1, at = 0;
      for (i = 0; i < S[1]; i++) {
        var q = R(), big = kind === 'big', t = kind === 'creak' ? (at += 0.022 + 0.06 * i / S[1] + R() * 0.02) : kind === 'tick' ? R() * S[0] : big ? S[0] * (0.5 + 0.5 * Math.sin(Math.PI * (q - 0.5))) * 0.98 : S[0] * Math.pow(q, 3.2);
        if (t >= S[0]) continue; var u = t / S[0], v = Math.pow(R(), 2.6) * (big ? Math.pow(Math.sin(Math.PI * Math.min(1, u + 0.06)), 0.7) : kind === 'creak' ? 0.5 + 0.5 * Math.sin(Math.PI * u) : kind === 'tick' ? 0.7 : 1 - u * 0.6) + 0.03;
        if (i < 4 && kind >= 0) { t = i * 0.006 * R(); v = 1 - i * 0.15; }   // the first snap is the loud one
        var f = S[2] * Math.pow(S[3] / S[2], R()), d = (kind === 'creak' ? 0.006 : 0.0006) + R() * (kind === 'creak' ? 0.006 : 0.0022) * (1 + (+kind || 0) * 0.6), n = Math.min(len, Math.floor(d * 7 * rate)), p = big ? (u * 1.7 - 0.85) * way : side * 0.5 + (R() - 0.5) * 0.7, gl = Math.cos((p + 1) * Math.PI / 4), gr = Math.sin((p + 1) * Math.PI / 4), s0 = Math.floor(t * rate), w = Math.PI * 2 * f / rate, ph = R() * 6;
        for (m = 0; m < n && s0 + m < len; m++) { var y = v * Math.exp(-m / (d * rate)) * (0.6 * (R() * 2 - 1) + 0.5 * Math.sin(w * m + ph)) * Math.min(1, m / 4 + 0.3); L[s0 + m] += y * gl; Q[s0 + m] += y * gr; }
      }
      return b;
    }
    function some(kind) { var l = ice[kind] = ice[kind] || []; if (l.length < (kind === 'big' ? 2 : 6)) l.push(snaps(kind)); return l.length < 2 ? l[0] : l[Math.floor(R() * l.length)]; }
    function shatter(t, kind, v, dull, wet) {
      var c = o.ctx(), s = c.createBufferSource(), f = filter('lowpass', dull, 0.4), g = gain(v), e = gain(wet); s.buffer = some(kind); s.playbackRate.value = 0.86 + R() * 0.3; s.connect(f); f.connect(g); g.connect(to(0)); g.connect(e); e.connect(far()); s.start(Math.max(t, c.currentTime));
    }
    function thud(t, v, f) { var g = gain(0), lp = filter('lowpass', f, 0.7); t = Math.max(t, o.ctx().currentTime); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16); hiss(t, t + 0.18, lp); lp.connect(g); g.connect(to(0)); }
    N.crack = function (t, x) {
      if (x.big) { shatter(t, 'big', x.vel * 0.75, 6000, 0.5); [0, 0.9, 1.7, 2.6].forEach(function (d) { thud(t + d + R() * 0.3, x.vel * 0.5, 240); }); return; }
      shatter(t, x.far, x.vel * [0.3, 0.45, 0.5, 0.46][x.far], [12000, 6500, 3200, 1700][x.far], [0.18, 0.35, 0.6, 0.8][x.far]); thud(t, x.vel * [0.7, 0.5, 0.35, 0.25][x.far], [420, 340, 280, 240][x.far]);
    };
    N.groan = function (t, x) { shatter(t, 'creak', x.vel * 0.34, 1500, 0.5); };   // ice under weight: slow creaks
    N.ticks = function (t, x) { shatter(t, 'tick', x.vel * 0.9, 9000, 0.35); };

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

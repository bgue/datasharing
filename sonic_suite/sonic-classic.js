/* sonic-classic.js: the engines of the four classics (#60 on). One file, three uses:
   - Loaded by a page it gives window.SonicClassic: the settings tables, the link code, load(ctx) and node(ctx, kind).
   - As an AudioWorklet module it registers one processor for each kind: moog, acid (303), juno and dx (DX7).
   - In Node, require() gives the same, plus engine(kind, rate, opt), so the tests can listen without a browser (sonic_server/classic.test.js).
   Everything the worklet needs is inside engine(), because from a file:// page load() hands that function over as a data: address.
   Notes come in on AudioParams, so a tape can time them to the sample:
     moog, acid    pitch, gate (acid: 2 is an accent), trig (a count: one more is a new attack)
     juno, dx      p0.. and g0.., one pair a voice. g is 0 for a key that's up, and a count + how hard / 2 for one that's down
     all           reset (a count: one more clears everything) and one for each setting, in slider steps. */
(function (root) {
  'use strict';
  function engine(G) {
    // ---------- settings: key, steps, where it starts, curve ----------
    // exp lo*(hi/lo)^x, lin lo+(hi-lo)*x, bi -+span, sq x*x*top, int the number itself. New ones go on the end, or old links read wrong.
    var K = {};
    K.moog = [
      ['tu', 4096, 2048, 'bi', 2.5], ['gl', 64, 20, 'exp', 0.001, 10], ['mx', 64, 0, 'lin', 0, 1],
      ['o1', 36, 14, 'int'], ['o2', 36, 14, 'int'], ['o3', 36, 14, 'int'],   // octave * 6 + waveform
      ['d2', 4096, 2048, 'bi', 7], ['d3', 4096, 2048, 'bi', 7], ['sw', 262144, 131137, 'int'],
      ['l1', 64, 50, 'sq', 1], ['l2', 64, 0, 'sq', 1], ['l3', 64, 0, 'sq', 1], ['ln', 64, 0, 'sq', 1], ['lf', 64, 0, 'sq', 1],
      ['co', 4096, 2600, 'exp', 10, 20000], ['em', 4096, 0, 'lin', 0, 4.6], ['ca', 64, 32, 'lin', 0, 4],
      ['fa', 64, 0, 'exp', 0.001, 10], ['fd', 64, 36, 'exp', 0.004, 35], ['fs', 64, 32, 'lin', 0, 1],
      ['la', 64, 0, 'exp', 0.001, 10], ['ld', 64, 36, 'exp', 0.004, 35], ['ls', 64, 63, 'lin', 0, 1],
      ['vo', 64, 45, 'sq', 1], ['mw', 64, 0, 'sq', 1], ['pw', 4096, 2048, 'bi', 7]
    ];
    K.acid = [
      ['tu', 64, 32, 'bi', 12], ['wv', 2, 0, 'int'], ['co', 1024, 420, 'exp', 90, 4200], ['re', 64, 40, 'lin', 0, 1], ['en', 64, 36, 'lin', 0, 4.5],
      ['de', 64, 20, 'exp', 0.2, 2], ['ac', 64, 40, 'lin', 0, 1], ['vo', 64, 48, 'sq', 1], ['pw', 4096, 2048, 'bi', 7]
    ];
    K.juno = [
      ['rg', 3, 1, 'int'], ['sw', 64, 1 | 16, 'int'],   // 16' 8' 4'; bits: saw, pulse, square an octave down, envelope upside down, volume follows the envelope
      ['ds', 64, 40, 'sq', 1], ['dn', 64, 0, 'sq', 1], ['pm', 3, 0, 'int'], ['dp', 64, 20, 'lin', 0, 0.45], ['dl', 64, 0, 'sq', 4],
      ['lr', 64, 40, 'exp', 0.3, 20], ['ly', 64, 0, 'lin', 0, 2], ['hp', 4, 0, 'int'], ['co', 1024, 620, 'exp', 20, 18000], ['re', 64, 10, 'lin', 0, 4.5],
      ['ve', 64, 20, 'lin', 0, 8], ['vl', 64, 0, 'sq', 4], ['vk', 64, 32, 'lin', 0, 1],
      ['at', 64, 4, 'exp', 0.001, 3], ['dc', 64, 36, 'exp', 0.002, 12], ['su', 64, 44, 'lin', 0, 1], ['rl', 64, 36, 'exp', 0.002, 12],
      ['vo', 64, 46, 'sq', 1], ['ch', 4, 1, 'int'], ['pw', 4096, 2048, 'bi', 2]
    ];
    K.dx = [['al', 32, 4, 'int'], ['fb', 8, 6, 'int'], ['vo', 64, 46, 'sq', 1], ['lr', 64, 40, 'exp', 0.3, 12], ['vi', 64, 0, 'sq', 1], ['tr', 64, 0, 'lin', 0, 1], ['ks', 64, 16, 'lin', 0, 1], ['br', 64, 32, 'bi', 2.6], ['fa', 64, 32, 'bi', 14]];
    for (var o = 1; o <= 6; o++) K.dx.push(['c' + o, 32, 1, 'int'], ['f' + o, 200, 0, 'int'], ['d' + o, 15, 7, 'int'], ['l' + o, 100, o === 1 ? 99 : 0, 'int'], ['v' + o, 8, 2, 'int'],
      ['a' + o, 64, 62, 'int'], ['b' + o, 64, 30, 'int'], ['e' + o, 64, 20, 'int'], ['h' + o, 64, 36, 'int'], ['w' + o, 64, 63, 'int'], ['x' + o, 64, 50, 'int'], ['y' + o, 64, 0, 'int'], ['z' + o, 64, 0, 'int']);   // four rates a b e h, four levels w x y z
    K.dx.push(['pw', 4096, 2048, 'bi', 2]);
    var VOICES = { juno: 6, dx: 8 };
    function val(r, v) {
      var n = r[1] - 1, x = v / n;
      return r[3] === 'exp' ? r[4] * Math.pow(r[5] / r[4], x) : r[3] === 'lin' ? r[4] + (r[5] - r[4]) * x : r[3] === 'bi' ? (v - r[1] / 2) / (r[1] / 2) * r[4] : r[3] === 'sq' ? x * x * r[4] : v;
    }
    // ---------- parts they share ----------
    var FEET = [-7, -2, -1, 0, 1, 2], SW = ['on1', 'on2', 'on3', 'onN', 'onF', 'pink', 'k3', 'om', 'fm', 'kc1', 'kc2', 'gs', 'ds', 'a440', 'last', 'multi', 'true', 'out'], S = {}; SW.forEach(function (n, i) { S[n] = i; });
    function err(key, seed) { var s = (key * 2654435761 + seed * 40503) >>> 0; s ^= s >>> 15; s = Math.imul(s, 2246822519) >>> 0; s ^= s >>> 13; return ((s >>> 8) / 16777216 - 0.5) * 10; }   // cents, the same for each key every time
    function blep(t, d) { return t < d ? (t /= d, t + t - t * t - 1) : t > 1 - d ? (t = (t - 1) / d, t * t + t + t + 1) : 0; }
    function ft(x) { if (x > 3) return 1; if (x < -3) return -1; var q = x * x; return x * (27 + q) / (27 + 9 * q); }   // near enough tanh, and much quicker
    function hz(n) { return 440 * Math.pow(2, (n - 69) / 12); }
    function noise(E) { E.rng = (E.rng * 1664525 + 1013904223) >>> 0; return E.rng / 2147483648 - 1; }
    function ec(dt, k, secs) { return 1 - Math.exp(-dt * k / secs); }
    // Down to the normal rate after working at twice it: every second number of this filter is zero
    var HB = []; (function () { var sum = 0, i, w, v; for (i = 1; i <= 15; i += 2) { w = 0.42 + 0.5 * Math.cos(Math.PI * i / 16) + 0.08 * Math.cos(2 * Math.PI * i / 16); v = Math.sin(Math.PI * i / 2) / (Math.PI * i) * w; HB.push(v); sum += 2 * v; } HB = HB.map(function (x) { return x * 0.5 / sum; }); })();
    function Half() { this.x = new Float64Array(64); this.i = 0; }
    Half.prototype.put = function (v) { this.x[this.i++ & 63] = v; };
    Half.prototype.get = function () { var x = this.x, m = this.i - 16, y = 0.5 * x[m & 63]; for (var k = 0, d = 1; k < 8; k++, d += 2) y += HB[k] * (x[m - d & 63] + x[m + d & 63]); return y; };
    function Base(rows, rate, opt) { var E = this; E.rows = rows; E.rate = rate; E.seed = (opt && opt.seed) || 1; E.P = {}; E.sm = {}; E.blocks = E.idleBlocks = 0; E.idle = true; E.lastReset = 0; E.quiet = 0; }
    Base.prototype.read = function (par, n) { var P = this.P, rows = this.rows; for (var i = 0; i < rows.length; i++) { var r = rows[i], a = par(r[0]), v = a ? a[0] : r[2]; if (P['_' + r[0]] !== v) { P['_' + r[0]] = v; P[r[0]] = val(r, v); } } this.c = 1 - Math.exp(-n / this.rate / 0.006); };
    Base.prototype.smooth = function (k, v) { var w = this.sm[k]; if (w === undefined) w = v; w += (v - w) * this.c; return this.sm[k] = w; };
    Base.prototype.rest = function (out, on, peak) { if (on || peak > 1e-5) this.quiet = 0; else if (++this.quiet > this.rate / out[0].length * 0.25) this.idle = true; };
    Base.prototype.zero = function (out) { for (var c = 0; c < out.length; c++) out[c].fill(0); this.idleBlocks++; return false; };
    function moved(a, was) { if (!a) return false; for (var i = 0; i < a.length; i++) if (a[i] !== was) return true; return false; }
    function kind(name, reset, run) { function E(rate, opt) { Base.call(this, K[name], rate, opt); this.reset(); } E.prototype = Object.create(Base.prototype); E.prototype.reset = reset; E.prototype.process = run; return E; }
    var Kinds = {};

    // ---------- moog: three oscillators, noise and its own output into one filter ----------
    Kinds.moog = kind('moog', function () {
      this.ph = [0, 0, 0]; this.tri = [0, 0, 0]; this.s = [0, 0, 0, 0]; this.d = [0, 0, 0]; this.envF = this.envL = this.stF = this.stL = 0; this.cur = 60; this.trig = this.trig || 0; this.was = 0; this.fbZ = this.dcX = this.dcY = this.o3 = this.a4 = this.red = 0; this.pk = [0, 0, 0]; this.rng = this.seed * 7919 + 1; this.sm = {}; this.g = 0; this.hb = new Half(); this.quiet = 0; this.idle = true;
    }, function (out, par) {
      var E = this, o0 = out[0], n = o0.length, i, k, j; E.blocks++; E.read(par, n); var P = E.P, sw = P.sw | 0, bit = function (nm) { return sw >> S[nm] & 1; };
      var pA = par('pitch'), gA = par('gate'), tA = par('trig'), rA = par('reset'), dt = 1 / E.rate, fs = E.rate * 2;
      if (E.idle && !bit('a440') && !moved(gA, 0) && !moved(tA, E.trig) && !moved(rA, E.lastReset)) return E.zero(out); E.idle = false;
      var co = E.smooth('co', Math.log2(P.co)), em = E.smooth('em', P.em), ca = E.smooth('ca', P.ca), vol = E.smooth('vo', P.vo * bit('out')), lv = [E.smooth('l1', P.l1 * bit('on1')), E.smooth('l2', P.l2 * bit('on2')), E.smooth('l3', P.l3 * bit('on3'))], ln = E.smooth('ln', P.ln * bit('onN')), lf = E.smooth('lf', P.lf * bit('onF')), mw = E.smooth('mw', P.mw), pw = E.smooth('pw', P.pw), mx = P.mx;
      var w = [P.o1 % 6, P.o2 % 6, P.o3 % 6], k3 = bit('k3'), off = [FEET[P.o1 / 6 | 0] * 12, FEET[P.o2 / 6 | 0] * 12 + P.d2, FEET[P.o3 / 6 | 0] * 12 + (k3 ? P.d3 : P.d3 * 36 / 7)], kc = (bit('kc1') + 2 * bit('kc2')) / 3, gl = bit('gs') ? 1 - Math.exp(-dt * 3 / P.gl) : 1;
      var aF = ec(dt, 1.273, P.fa), dF = ec(dt, 2.3026, P.fd), rF = bit('ds') ? dF : ec(dt, 2.3026, 0.01), aL = ec(dt, 1.273, P.la), dL = ec(dt, 2.3026, P.ld), rL = bit('ds') ? dL : ec(dt, 2.3026, 0.01);
      var om = bit('om') && mw > 1e-6, fm = bit('fm') && mw > 1e-6, hiss = ln > 0 || ((om || fm) && mx > 0), pinkOn = bit('pink'), on2 = [lv[0] > 1e-7, lv[1] > 1e-7, lv[2] > 1e-7 || om || fm], ph = E.ph, tri = E.tri, s = E.s, d = E.d, hb = E.hb, a440 = bit('a440'), leak = 1 - 0.0002 * 48000 / fs * 2, peak = 0, g = E.g, gs = 0, kk = E.kk || 0, cut = 0, on = false, pk = E.pk, fresh = !g;
      for (i = 0; i < n; i++) {
        var rs = rA.length > 1 ? rA[i] : rA[0]; if (rs !== E.lastReset) { E.lastReset = rs; var keep = E.sm; E.reset(); E.sm = keep; E.idle = false; ph = E.ph; tri = E.tri; s = E.s; d = E.d; hb = E.hb; pk = E.pk; g = 0; fresh = true; }
        var gate = (gA.length > 1 ? gA[i] : gA[0]) > 0.5, tg = tA.length > 1 ? tA[i] : tA[0], to = pA.length > 1 ? pA[i] : pA[0], news = false;
        if (tg !== E.trig) { E.trig = tg; if (gate) E.stF = E.stL = 1; news = true; } else if (gate && !E.was) { E.stF = E.stL = 1; news = true; } E.was = gate; if (gate) on = true;
        E.cur += (to - E.cur) * gl; if (gl === 1 && to !== E.to) news = true; E.to = to;
        if (gate) { if (E.stF === 1) { E.envF += (1.25 - E.envF) * aF; if (E.envF >= 1) { E.envF = 1; E.stF = 2; } } else E.envF += (P.fs - E.envF) * dF; if (E.stL === 1) { E.envL += (1.25 - E.envL) * aL; if (E.envL >= 1) { E.envL = 1; E.stL = 2; } } else E.envL += (P.ls - E.envL) * dL; }
        else { E.envF -= E.envF * rF; E.envL -= E.envL * rL; }
        if (!(i & 7) || news) {   // pitch and filter (the bend wheel moves both here, so Whistle and Wind bend too), worked out every eighth sample and slid between
          var note = E.cur + (bit('true') ? 0 : err(Math.round(to), E.seed) / 100) + P.tu + pw; for (j = 0; j < 3; j++) d[j] = Math.min(0.45, hz((j === 2 && !k3 ? 60 + P.tu : note) + off[j]) / fs);
          cut = Math.pow(2, co + ca * E.envF + kc * (E.cur + pw - 60) / 12); var fc = Math.max(5, Math.min(0.45 * fs, cut)), g2 = Math.tan(Math.PI * fc / fs); if (fresh) { g = g2; fresh = false; } gs = (g2 - g) / 16; kk = em * fc / Math.sqrt(fc * fc + 7225);
        }
        for (k = 0; k < 2; k++) {
          var nz = 0, pink = 0, x = 0, mod = 0, b2 = 1; if (hiss) { nz = noise(E); if (pinkOn || mx > 0) { pk[0] = 0.99765 * pk[0] + nz * 0.099046; pk[1] = 0.963 * pk[1] + nz * 0.2965164; pk[2] = 0.57 * pk[2] + nz * 1.0526913; pink = (pk[0] + pk[1] + pk[2] + nz * 0.1848) * 0.25; E.red += (pink - E.red) * 0.02; } }
          if (om || fm) mod = mw * ((1 - mx) * E.o3 + mx * (pinkOn ? E.red * 4 : pink)); if (om) b2 = Math.pow(2, mod);
          for (j = 0; j < 3; j++) {
            if (!on2[j]) continue; var dd = d[j] * b2, p = ph[j] + dd, v; if (dd > 0.45) { p -= dd - 0.45; dd = 0.45; } if (p >= 1) p -= 1; ph[j] = p; var wv = w[j];
            if (wv === 2) v = 2 * p - 1 - blep(p, dd); else if (wv === 1 && j === 2) v = 1 - 2 * p + blep(p, dd);
            else if (wv < 2) { var q = p + 0.5; if (q >= 1) q -= 1; tri[j] = (tri[j] + 4 * dd * ((p < 0.5 ? 1 : -1) + blep(p, dd) - blep(q, dd))) * leak; v = wv ? 0.6 * tri[j] + 0.4 * (2 * p - 1 - blep(p, dd)) : tri[j]; }
            else { var wide = wv === 3 ? 0.5 : wv === 4 ? 0.35 : 0.15, r = p + 1 - wide; if (r >= 1) r -= 1; v = (p < wide ? 1 : -1) + blep(p, dd) - blep(r, dd); }
            if (j === 2) E.o3 = v; x += v * lv[j] * 0.45;
          }
          x += (pinkOn ? pink : nz) * ln * 0.45 + E.fbZ * lf * 1.6; g += gs; var gg = g, K4 = kk; if (fm) { var f2 = Math.max(5, Math.min(0.45 * fs, cut * Math.pow(2, mod * 2.5))); gg = Math.tan(Math.PI * f2 / fs); K4 = em * f2 / Math.sqrt(f2 * f2 + 7225); }
          var b = 1 / (1 + gg), A = gg * b, A2 = A * A, A4 = A2 * A2, Z = b * (s[0] * A2 * A + s[1] * A2 + s[2] * A + s[3]), u = ft(x - K4 * (A4 * x + Z) / (1 + K4 * A4)), f, yy;
          f = ft(x - K4 * (A4 * u + Z)); u += (f - u) / (1 + K4 * A4 * (1 - f * f)); f = ft(x - K4 * (A4 * u + Z)); u += (f - u) / (1 + K4 * A4 * (1 - f * f));
          yy = u; for (j = 0; j < 4; j++) { var vv = (yy - s[j]) * A; yy = vv + s[j]; s[j] = yy + vv; }
          var y = yy * E.envL * vol; E.dcY = y - E.dcX + 0.9995 * E.dcY; E.dcX = y; E.fbZ = E.dcY; if (a440) { E.a4 += 440 / fs; if (E.a4 >= 1) E.a4 -= 1; y += 0.1 * Math.sin(6.283185 * E.a4); } hb.put(y);
        }
        var z = ft(hb.get() * 4.4) / 1.1; o0[i] = z; if (z < 0) z = -z; if (z > peak) peak = z;   // 12 dB louder, then the ceiling: never past 0.91
      }
      E.g = g; E.kk = kk; for (i = 1; i < out.length; i++) out[i].set(o0); E.rest(out, on || E.envL > 1e-5, peak); return true;
    });

    // ---------- acid: one oscillator into a filter that squelches but never whistles by itself ----------
    var KTOP = 14.5;   // the loop gain with Resonance all the way up. It would whistle at about 18.4 (classic.test.js checks it)
    Kinds.acid = kind('acid', function () { this.ph = 0; this.x = [0, 0, 0, 0]; this.env = 0; this.amp = 0; this.st = 0; this.cap = 0; this.cur = 45; this.trig = this.trig || 0; this.hot = 0; this.hp = 0; this.sm = {}; this.hb = new Half(); this.quiet = 0; this.idle = true; this.was = 0; this.g = 0; }, function (out, par) {
      var E = this, o0 = out[0], n = o0.length, i, k; E.blocks++; E.read(par, n); var P = E.P, pA = par('pitch'), gA = par('gate'), tA = par('trig'), rA = par('reset'), fs = E.rate * 2, dt = 1 / E.rate;
      if (E.idle && !moved(gA, 0) && !moved(tA, E.trig) && !moved(rA, E.lastReset)) return E.zero(out); E.idle = false;
      var co = E.smooth('co', Math.log2(P.co)), re = E.smooth('re', P.re), en = E.smooth('en', P.en), vol = E.smooth('vo', P.vo), ac = P.ac, pw = E.smooth('pw', P.pw), sl = ec(dt, 3, 0.06), dA = ec(dt, 2.3026, 3.5), up = ec(dt, 1, 0.0009), dn = ec(dt, 1, 0.006), dE = ec(dt, 2.3026, P.de), dH = ec(dt, 2.3026, 0.2), cu = ec(dt, 1, 0.012), cd = ec(dt, 1, 0.13), peak = 0, on = false, d = 0, g = E.g, gs = 0, fresh = !g, hpc = ec(1 / fs, 6.283 * 24, 1);
      for (i = 0; i < n; i++) {
        var rs = rA.length > 1 ? rA[i] : rA[0]; if (rs !== E.lastReset) { E.lastReset = rs; var keep = E.sm; E.reset(); E.sm = keep; E.idle = false; g = 0; fresh = true; }
        var gv = gA.length > 1 ? gA[i] : gA[0], gate = gv > 0.5, tg = tA.length > 1 ? tA[i] : tA[0], to = pA.length > 1 ? pA[i] : pA[0], news = false;
        if (tg !== E.trig || (gate && !E.was)) { E.trig = tg; if (gate) { E.st = 1; E.env = 1; E.hot = gv > 1.5 ? 1 : 0; E.cur = to; news = true; } } E.was = gate; if (gate) on = true;
        E.cur += (to - E.cur) * sl; E.env -= E.env * (E.hot ? dH : dE); if (gate) { if (E.st === 1) { E.amp += (1.05 - E.amp) * up; if (E.amp >= 1) { E.amp = 1; E.st = 2; } } else E.amp -= E.amp * dA; } else E.amp -= E.amp * dn;
        var hit = E.hot && gate ? E.env * ac : 0; E.cap += (hit - E.cap) * (hit > E.cap ? cu : cd);   // accents close together find this still full, and push the filter higher
        if (!(i & 7) || news) { d = Math.min(0.4, hz(E.cur + P.tu + pw) / fs); var fc = Math.max(20, Math.min(0.3 * fs, Math.pow(2, co + en * E.env + E.cap * (1 + 1.4 * re)))), g2 = Math.tan(Math.PI * fc / fs); if (fresh) { g = g2; fresh = false; } gs = (g2 - g) / 16; }
        for (k = 0; k < 2; k++) {
          var p = E.ph + d; if (p >= 1) p -= 1; E.ph = p; var v; if (P.wv) { var q = p + 0.52; if (q >= 1) q -= 1; v = ((p < 0.48 ? 1 : -1) + blep(p, d) - blep(q, d)) * 0.8; } else v = 2 * p - 1 - blep(p, d); g += gs;
          // four sections that load each other, which gives the gradual corner. Solved together, with the feedback
          var x = E.x, a = 1 + 2 * g, c4 = 1 + g, m1 = g / a, r1 = x[0] / a, t2 = a - g * m1, m2 = g / t2, r2 = (x[1] + g * r1) / t2, s2 = g * m1 / t2, t3 = a - g * m2, m3 = g / t3, r3 = (x[2] + g * r2) / t3, s3 = g * s2 / t3, t4 = c4 - g * m3, r4 = (x[3] + g * r3) / t4, s4 = g * s3 / t4, kq = re * KTOP;
          E.hp += (x[3] - E.hp) * hpc; var u = ft((v * 0.7 * (1 + re * 1.6) - kq * (r4 - E.hp)) / (1 + kq * s4) * 0.7) / 0.7, y4 = r4 + s4 * u, y3 = r3 + s3 * u + m3 * y4, y2 = r2 + s2 * u + m2 * y3, y1 = r1 + m1 * u + m1 * y2;
          x[0] = 2 * y1 - x[0]; x[1] = 2 * y2 - x[1]; x[2] = 2 * y3 - x[2]; x[3] = 2 * y4 - x[3]; E.hb.put(y4 * E.amp * (1 + 0.9 * E.cap) * vol);
        }
        var z = ft(E.hb.get() * 3.3) / 1.1; o0[i] = z; if (z < 0) z = -z; if (z > peak) peak = z;
      }
      E.g = g; for (i = 1; i < out.length; i++) out[i].set(o0); E.rest(out, on || E.amp > 1e-5, peak); return true;
    });

    // ---------- juno: six voices, one oscillator each, then the chorus ----------
    function key(g, was) { return g === was ? 0 : g <= 0 ? -1 : Math.floor(g) !== Math.floor(was) ? 1 : 0; }
    Kinds.juno = kind('juno', function () { this.v = []; for (var i = 0; i < 6; i++) this.v.push({ g: this.v0 ? this.v0[i] : 0, on: 0, st: 0, env: 0, vca: 0, ph: i * 0.137, sub: 1, s: [0, 0, 0, 0], n: 60, live: false }); this.lfo = 0; this.wait = 0; this.held = 0; this.hx = [0, 0]; this.rng = this.seed * 7919 + 1; this.buf = new Float32Array(1024); this.bi = 0; this.cph = 0; this.sm = {}; this.quiet = 0; this.idle = true; }, function (out, par) {
      var E = this, L = out[0], R = out[1] || out[0], n = L.length, i, j, k; E.blocks++; E.read(par, n); var P = E.P, rA = par('reset'), pA = [], gA = [], busy = !E.idle || moved(rA, E.lastReset); for (j = 0; j < 6; j++) { pA.push(par('p' + j)); gA.push(par('g' + j)); if (moved(gA[j], E.v[j].g)) busy = true; } if (!busy) return E.zero(out); E.idle = false;
      var sw = P.sw | 0, saw = sw & 1, pul = sw & 2, sub = sw & 4 ? E.smooth('ds', P.ds) : 0, neg = sw & 8 ? -1 : 1, byEnv = sw & 16, dt = 1 / E.rate, co = E.smooth('co', Math.log2(P.co)), re = E.smooth('re', P.re), vol = E.smooth('vo', P.vo), dn = E.smooth('dn', P.dn), dp = E.smooth('dp', P.dp), dl = P.dl, pw = E.smooth('pw', P.pw), oct = (P.rg - 1) * 12;
      var a = ec(dt, 1.273, P.at), dc = ec(dt, 2.3026, P.dc), rl = ec(dt, 2.3026, P.rl), fast = ec(dt, 2.3026, 0.004), lstep = P.lr * dt * 16, peak = 0, on = false, mix = E.mix || (E.mix = new Float32Array(4096)), hpf = [0, 154, 339, 720][P.hp], hc = hpf ? 1 - Math.exp(-6.283185 * hpf * dt) : 0;
      for (var at = 0; at < n; at += 16) {
        var end = Math.min(n, at + 16), rs = rA.length > 1 ? rA[at] : rA[0]; if (rs !== E.lastReset) { E.lastReset = rs; E.v0 = E.v.map(function (v) { return v.g; }); var keep = E.sm; E.reset(); E.sm = keep; E.idle = false; }
        E.lfo += lstep; if (E.lfo >= 1) E.lfo -= 1; var any = false; for (j = 0; j < 6; j++) if (E.v[j].on) any = true; if (any && !E.held) E.wait = 0; E.held = any; E.wait += 16 * dt; var lf = (E.lfo < 0.5 ? 4 * E.lfo - 1 : 3 - 4 * E.lfo) * (P.ly > 0.01 ? Math.max(0, Math.min(1, (E.wait - P.ly) / 0.3)) : 1);
        for (i = at; i < end; i++) mix[i] = 0;
        for (j = 0; j < 6; j++) {
          var v = E.v[j], ga = gA[j], moving = ga.length > 1, pa = pA[j]; if (!moving) { var q0 = key(ga[0], v.g); if (q0) { v.g = ga[0]; v.on = q0 > 0; if (v.on) { v.st = 1; v.live = true; } } }
          if (!v.live && !moving) continue; if (v.on) on = true; var no = pa.length > 1 ? pa[at] : pa[0], fq = hz(no + oct + pw + dl * lf), d = Math.min(0.45, fq * dt), wd = 0.5 - (P.pm === 0 ? dp : P.pm === 1 ? dp * (0.5 + 0.5 * lf) : dp * v.env), fc = Math.max(20, Math.min(0.42 * E.rate, Math.pow(2, co + neg * P.ve * v.env + P.vl * lf + P.vk * (no - 60) / 12))), g = Math.tan(Math.PI * fc * dt), b = 1 / (1 + g), A = g * b, A2 = A * A, A4 = A2 * A2, s = v.s, up = 1 + re * 0.35;
          for (i = at; i < end; i++) {
            if (moving) { var q = key(ga[i], v.g); if (q) { v.g = ga[i]; v.on = q > 0; if (v.on) { v.st = 1; v.live = true; on = true; fq = hz((pa.length > 1 ? pa[i] : pa[0]) + oct + pw + dl * lf); d = Math.min(0.45, fq * dt); } } }
            if (v.on) { if (v.st === 1) { v.env += (1.25 - v.env) * a; if (v.env >= 1) { v.env = 1; v.st = 2; } } else v.env += (P.su - v.env) * dc; } else v.env -= v.env * rl;
            if (byEnv) v.vca = v.env; else v.vca += ((v.on ? 0.8 : 0) - v.vca) * fast;
            var p = v.ph + d; if (p >= 1) { p -= 1; v.sub = -v.sub; } v.ph = p; var x = 0; if (saw) x += 2 * p - 1 - blep(p, d); if (pul) { var r = p + 1 - wd; if (r >= 1) r -= 1; x += (p < wd ? 1 : -1) + blep(p, d) - blep(r, d) + 1 - 2 * wd; } if (sub) x += v.sub * (1 + (p < d ? blep(p, d) : -blep(p, d))) * sub * 1.1; if (dn > 1e-6) x += noise(E) * dn;
            x *= 0.4; var Z = b * (s[0] * A2 * A + s[1] * A2 + s[2] * A + s[3]), u = ft(x * up - re * (A4 * x * up + Z) / (1 + re * A4)), yy = u; for (k = 0; k < 4; k++) { var vv = (yy - s[k]) * A; yy = vv + s[k]; s[k] = yy + vv; }
            mix[i] += yy * v.vca;
          }
          if (!v.on && v.env < 1e-5 && v.vca < 1e-5) { v.live = false; v.s = [0, 0, 0, 0]; }
        }
      }
      // The chorus: two copies on moving delays, one going up while the other goes down
      var ch = P.ch, wet = E.smooth('ch', ch ? 1 : 0), cs = [0, 0.513, 0.863, 9.75][ch || 1] * dt, lo = ch === 3 ? 3.3 : 1.66, hi = ch === 3 ? 3.7 : 5.35, B = E.buf, mul = E.rate / 1000, mask = 1023;
      for (i = 0; i < n; i++) {
        var m = mix[i]; if (hc) { E.hx[0] += (m - E.hx[0]) * hc; m -= E.hx[0]; } B[E.bi & mask] = m; var yl = m, yr = m;
        if (wet > 1e-4) { E.cph += cs; if (E.cph >= 1) E.cph -= 1; var t = E.cph < 0.5 ? 2 * E.cph : 2 - 2 * E.cph, da = (lo + (hi - lo) * t) * mul, db = ch === 3 ? da : (lo + (hi - lo) * (1 - t)) * mul; var ia = da | 0, fa = da - ia, ib = db | 0, fb = db - ib; yl += wet * 0.9 * (B[E.bi - ia & mask] * (1 - fa) + B[E.bi - ia - 1 & mask] * fa); yr += wet * 0.9 * (B[E.bi - ib & mask] * (1 - fb) + B[E.bi - ib - 1 & mask] * fb); }
        E.bi++; var sc = vol * (1 - 0.3 * wet) * 1.5; yl = ft(yl * sc) / 1.1; yr = ft(yr * sc) / 1.1; L[i] = yl; R[i] = yr; m = Math.max(yl < 0 ? -yl : yl, yr < 0 ? -yr : yr); if (m > peak) peak = m;
      }
      if (!on) for (j = 0; j < 6; j++) if (E.v[j].live) on = true; E.rest(out, on, peak); return true;
    });

    // ---------- dx: eight voices of six sine waves that bend each other ----------
    // The 32 ways to connect them, wave 6 first, as in Google's music-synthesizer-for-android (Apache 2.0): 1 2 out to a bus, 4 add to it, 16 32 in from a bus, 64 feedback in, 128 feedback out
    var ALG = ['c11111140114', '01111114c114', 'c11114011114', '411194011114', 'c11401140114', '419401140114', 'c11105140114', '0111c5140114', '01110514c114', '010514c11114', 'c10514011114', '01050514c114', 'c10505140114', 'c10511140114', '01051114c114', 'c11102250514', '01110225c514', '011111c50514', 'c11414011114', '010514c11414', '011414c11414', 'c11414140114', 'c11414011404', 'c11414140404', 'c11414040404', 'c10514011404', '010514c11404', '04c111140114', 'c11401140404', '04c111140404', 'c11404040404', 'c40404040404'].map(function (h) { var a = []; for (var i = 0; i < 12; i += 2) a.push(parseInt(h.substr(i, 2), 16)); return a; });
    function wires(al) {   // -> { from: { wave: [waves that bend it] }, out: [waves you hear], fb: [the wave fed back, where it goes] }
      var bus = { 1: [], 2: [] }, has = {}, r = { from: {}, out: [], fb: [0, 0] }; ALG[al].forEach(function (f, i) { var w = 6 - i, to = f & 3, into = f & 16 ? 1 : f & 32 ? 2 : 0; r.from[w] = into ? bus[into].slice() : []; if (f & 64) r.fb[1] = w; if (f & 128) r.fb[0] = w; if (!to) r.out.push(w); else { if (!(f & 4) || !has[to]) bus[to] = []; bus[to].push(w); has[to] = 1; } }); return r;
    }
    var OUT = [0, 5, 9, 13, 17, 20, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 42, 43, 45, 46], VEL = [0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152, 156, 160, 163, 166, 170, 173, 174, 178, 181, 184, 186, 189, 190, 194, 196, 198, 200, 202, 205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227, 229, 230, 232, 233, 235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248, 249, 250, 251, 252, 253, 254];
    function lvl(v) { v = Math.round(v); return v < 20 ? OUT[v] : 28 + v; }
    function ratio(c, f) { return f > 99 ? -Math.pow(10, c % 4 + (f - 100) / 100) : (c || 0.5) * (1 + f / 100); }   // under zero: a fixed pitch in Hz
    var SINE = new Float32Array(4097); for (var q = 0; q < 4097; q++) SINE[q] = Math.sin(6.283185307 * q / 4096);
    Kinds.dx = kind('dx', function () { this.v = []; for (var i = 0; i < 8; i++) { var v = { g: this.v0 ? this.v0[i] : 0, on: 0, live: false, vel: 64, y0: 0, y1: 0, far: new Float32Array(32), op: [] }; for (var o = 0; o < 6; o++) v.op.push({ ph: 0, L: 0, st: 3, amp: 0 }); this.v.push(v); } this.lfo = 0; this.sm = {}; this.quiet = 0; this.idle = true; }, function (out, par) {
      var E = this, L = out[0], n = L.length, i, j, o; E.blocks++; E.read(par, n); var P = E.P, rA = par('reset'), gA = [], pA = [], busy = !E.idle || moved(rA, E.lastReset); for (j = 0; j < 8; j++) { pA.push(par('p' + j)); gA.push(par('g' + j)); if (moved(gA[j], E.v[j].g)) busy = true; } if (!busy) return E.zero(out); E.idle = false;
      var alg = ALG[P.al | 0], W = E.al === P.al ? E.W : (E.al = P.al, E.W = wires(P.al)), rate = E.rate, vol = E.smooth('vo', P.vo) * 0.3 / Math.sqrt(W.out.length), pw = E.smooth('pw', P.pw), fbk = P.fb ? Math.pow(2, P.fb - 8) : 0, on = false, peak = 0, N = 32, unit = 44100 / rate * N / 16777216, bus = E.bus || (E.bus = [new Float32Array(N), new Float32Array(N), new Float32Array(N)]), op = [];
      for (o = 0; o < 6; o++) { var w = 6 - o, c = P['c' + w], f = P['f' + w]; op.push({ r: ratio(c, f), d: Math.pow(2, (P['d' + w] - 7) / 1200), out: Math.min(127, lvl(P['l' + w])) * 32, off: P['l' + w] === 0, vs: P['v' + w], rates: [P['a' + w], P['b' + w], P['e' + w], P['h' + w]], lev: [P['w' + w], P['x' + w], P['y' + w], P['z' + w]].map(function (x) { return (lvl(x * 99 / 63) >> 1) * 64; }), car: W.out.indexOf(w) >= 0 }); }
      L.fill(0);
      for (var at = 0; at < n; at += N) {
        var rs = rA.length > 1 ? rA[at] : rA[0]; if (rs !== E.lastReset) { E.lastReset = rs; E.v0 = E.v.map(function (v) { return v.g; }); var keep = E.sm; E.reset(); E.sm = keep; E.idle = false; }
        E.lfo += P.lr * N / rate; if (E.lfo >= 1) E.lfo -= 1; var lf = Math.sin(6.283185 * E.lfo), bend = pw + P.vi * lf, trem = P.tr * (0.5 + 0.5 * lf) * 1.5;
        for (j = 0; j < 8; j++) {
          var v = E.v[j], ga = gA[j], pa = pA[j], from = 0; if (ga.length > 1) { for (i = 0; i < N; i++) { var q1 = key(ga[at + i], v.g); if (q1) { v.g = ga[at + i]; hit(q1, i); } } } else { var q0 = key(ga[0], v.g); if (q0) { v.g = ga[0]; hit(q0, 0); } }
          if (!v.live) continue; if (v.on) on = true; var no = pa.length > 1 ? pa[at + N - 1] : pa[0], base = hz(no + bend) / rate, loud = false, full = [true, false, false];
          for (o = 0; o < 6; o++) {
            var q = op[o], st = v.op[o], fl = alg[o], to = fl & 3, into = fl & 16 ? 1 : fl & 32 ? 2 : 0, was = st.amp;
            var gain = q.out + (((q.vs * (VEL[v.vel >> 1] - 239) + 7) >> 3) << 4) - 4256 + (q.car ? -trem * 256 : (P.br - P.ks * Math.max(0, no - 60) / 12 * 1.6) * 256), tgt = Math.max(16, q.lev[st.st] + gain) / 256, rt = q.rates[st.st] - (st.st > 0 ? P.fa : 0); rt = Math.max(0, Math.min(63, rt | 0)); var inc = (4 + (rt & 3)) * Math.pow(2, 2 + (rt >> 2)) * unit;
            if (tgt > st.L) { if (st.L < 6.7) st.L = Math.min(tgt, 6.7); st.L += (17 - Math.floor(st.L)) * inc; if (st.L >= tgt) { st.L = tgt; if (st.st < 2) st.st++; } } else { st.L -= inc; if (st.L <= tgt) { st.L = tgt; if (st.st < 2) st.st++; } }
            st.amp = q.off || st.L < 0.5 ? 0 : Math.pow(2, st.L - 14); if (q.car && st.amp > 2e-4) loud = true; if (q.car && (v.on && st.st < 2)) loud = true;
            var dst = to ? bus[to] : null, add = !to || ((fl & 4) && full[to]), dp = (q.r < 0 ? -q.r / rate : base * q.r) * q.d; if (dp > 0.5) { st.amp = 0; }
            if (!was && !st.amp) { st.ph = (st.ph + dp * N) % 1; if (to && !add) full[to] = false; if (fl & 128) v.y0 = v.y1 = 0; continue; }
            var src = into && full[into] ? bus[into] : null, ph = st.ph, am = was, da = (st.amp - was) / N, fbIn = fl & 64 && fbk, near = fl & 128, far = v.far, y0 = v.y0, y1 = v.y1, i0 = from;
            for (i = 0; i < N; i++) {
              am += da; ph += dp; if (ph >= 1) ph -= 1; var x = ph; if (src) x += src[i]; if (fbIn) x += near ? (y0 + y1) * 0.5 * fbk : far[i] * fbk; x -= Math.floor(x); x *= 4096; var k = x | 0, y = (SINE[k] + (SINE[k + 1] - SINE[k]) * (x - k)) * am; if (i < i0) y = 0;
              if (near) { y0 = y1; y1 = y; if (!(fl & 64)) far[i] = y; } if (!to) L[at + i] += y * vol; else if (add) dst[i] += y; else dst[i] = y;
            }
            st.ph = ph; if (to) full[to] = true; if (near) { v.y0 = y0; v.y1 = y1; }
          }
          if (!loud && !v.on) v.live = false; else on = on || loud;
        }
      }
      function hit(q1, i) { if (q1 < 0) { v.on = 0; v.op.forEach(function (s) { s.st = 3; }); return; } v.on = 1; v.live = true; v.vel = Math.max(1, Math.min(127, Math.round((v.g - Math.floor(v.g)) * 2 * 127))); v.op.forEach(function (s) { s.st = 0; s.ph = 0; }); from = i; }
      for (i = 0; i < n; i++) { var z = ft(L[i] * 1.6) / 1.1; L[i] = z; if (z < 0) z = -z; if (z > peak) peak = z; } for (i = 1; i < out.length; i++) out[i].set(L); E.rest(out, on, peak); return true;
    });

    var api = { rows: K, voices: VOICES, SW: SW, val: val, err: err, FEET: FEET, wires: wires, ratio: ratio, KTOP: KTOP, engine: function (k, rate, opt) { return new Kinds[k](rate, opt); } };
    if (typeof G.registerProcessor === 'function') Object.keys(K).forEach(function (k) {
      var ps = ['reset'], a; if (VOICES[k]) for (var i = 0; i < VOICES[k]; i++) ps.push('p' + i, 'g' + i); else ps.push('pitch', 'gate', 'trig');
      var desc = K[k].map(function (r) { return { name: r[0], defaultValue: r[2], minValue: 0, maxValue: r[1] - 1, automationRate: 'k-rate' }; }).concat(ps.map(function (nm) { a = /^p/.test(nm); return { name: nm, defaultValue: a ? 60 : 0, minValue: 0, maxValue: a ? 127 : 16777216, automationRate: 'a-rate' }; }));
      G.registerProcessor('sonic-' + k, class extends G.AudioWorkletProcessor {
        static get parameterDescriptors() { return desc; }
        constructor(o) { super(); this.e = new Kinds[k](G.sampleRate, (o && o.processorOptions) || {}); var me = this; this.port.onmessage = function () { me.port.postMessage({ blocks: me.e.blocks, idleBlocks: me.e.idleBlocks, idle: me.e.idle }); }; }
        process(ins, outs, p) { this.e.process(outs[0], function (n) { return p[n]; }); return true; }
      });
    });
    return api;
  }
  var api = engine(root);
  // ---------- links: a version letter, then each setting in its order as one, two or three letters ----------
  var ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function width(r) { return r[1] <= 64 ? 1 : r[1] <= 4096 ? 2 : 3; }
  function inLink(k) { return api.rows[k].filter(function (r) { return r[0] !== 'pw'; }); }
  api.defaults = function (k) { var o = {}; api.rows[k].forEach(function (r) { o[r[0]] = r[2]; }); return o; };
  api.step = function (k, name, x) { var r = api.rows[k].filter(function (q) { return q[0] === name; })[0], b = 0, d = Infinity; for (var v = 0; v < r[1]; v++) { var e = Math.abs(api.val(r, v) - x); if (e < d) { d = e; b = v; } } return b; };   // the slider step nearest to a figure in Hz, seconds or whatever it's in
  api.write = function (k, p) { return 'a' + inLink(k).map(function (r) { var v = Math.max(0, Math.min(r[1] - 1, Math.round(p[r[0]]))), s = ''; for (var i = width(r) - 1; i >= 0; i--) s += ABC[v >> (6 * i) & 63]; return s; }).join(''); };
  api.read = function (k, str) {   // -> settings, or null for something else. Whatever is missing or makes no sense is where it starts
    if (typeof str !== 'string' || str[0] !== 'a') return null; var at = 1, o = api.defaults(k);
    inLink(k).forEach(function (r) { var w = width(r), v = 0, ok = at + w <= str.length; for (var i = 0; i < w && ok; i++) { var c = ABC.indexOf(str[at + i]); if (c < 0) ok = false; v = v * 64 + c; } at += w; if (ok && v < r[1]) o[r[0]] = v; }); return o;
  };
  if (typeof window !== 'undefined' && typeof registerProcessor !== 'function') {
    var src = document.currentScript && document.currentScript.src;
    api.load = function (ctx) {   // once for each real AudioContext, whoever asks
      return ctx.__sonicClassic || (ctx.__sonicClassic = ctx.audioWorklet.addModule(location.protocol === 'file:' ? 'data:text/javascript;charset=utf-8,' + encodeURIComponent('(' + engine.toString() + ')(globalThis)') : src));
    };
    api.node = function (ctx, k, opt) { return new AudioWorkletNode(ctx, 'sonic-' + k, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [k === 'juno' ? 2 : 1], processorOptions: opt || {} }); };
    window.SonicClassic = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

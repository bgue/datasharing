/* sonic-gong.js: a gong, for Big Gong, Sound Bath and Room Bath.
     const G = SonicGong({ ctx() , out(), noise() })
     G.hit(t, { kind: 'flat' or 'bump', f, vel 0-1, at 0 middle to 1 edge, size 0-2, hard 0-1 })
     G.damp(t)      a hand on it
     G.level()      how loud it is now, and G.shine() how much shimmer, 0 to about 1, for the picture
   A gong is one piece of metal, so there is one set of tones for each kind and every hit pushes that same set. A long roll costs a phone no more than one hit.
   The high tones and the hiss come up after the hit, sooner when it is hit harder. That late swell is what makes it sound like a gong. */
(function () {
  'use strict';
  // each tone: [times the lowest, how loud, seconds to fade]
  var KIND = {
    flat: { tau: 6.5, late: 1, hiss: 1, tones: [[1, .30, 1], [1.36, .26, .95], [1.87, .25, .9], [2.13, .22, .8], [2.78, .22, .75], [3.31, .2, .7], [3.95, .18, .62], [4.62, .16, .55], [5.41, .14, .5], [6.28, .125, .45], [7.35, .11, .4], [8.9, .09, .35], [10.7, .075, .3], [13.1, .06, .26]] },
    bump: { tau: 5.5, late: .35, hiss: .16, tones: [[1, .40, 1], [1.008, .22, 1], [2, .30, .9], [2.012, .15, .85], [2.97, .11, .7], [3.02, .06, .7], [4.05, .085, .5], [5.18, .05, .42], [6.4, .035, .35], [7.9, .025, .3], [9.6, .018, .24]] }
  };
  window.SonicGong = function (o) {
    var banks = {}, G = {};
    function bank(kind) {
      var c = o.ctx(), b = banks[kind]; if (b && b.c === c && !b.dead) return b;
      var K = KIND[kind], out = c.createGain(), t = c.currentTime; out.gain.value = 1; out.connect(o.out(kind));
      b = banks[kind] = { c: c, K: K, out: out, last: 0, end: 0, tones: K.tones.map(function (x) { var s = c.createOscillator(), g = c.createGain(); g.gain.value = 0; s.frequency.value = 100 * x[0]; s.connect(g); g.connect(out); s.start(t); return { s: s, g: g, v: 0, t: 0, tau: 1 }; }) };
      var n = c.createBufferSource(), bp = c.createBiquadFilter(), hp = c.createBiquadFilter(), g = c.createGain(); n.buffer = o.noise(); n.loop = true; bp.type = 'lowpass'; bp.frequency.value = 5600; hp.type = 'highpass'; hp.frequency.value = 2100; g.gain.value = 0; n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(out); n.start(t); b.hiss = { s: n, g: g, v: 0, t: 0, tau: 1 };
      (function rest() { setTimeout(function () { if (b.dead) return; if (c.currentTime <= b.end) return rest(); kill(b); }, 5000); })();   // nothing ringing: let the phone rest
      return b;
    }
    function kill(b) { b.dead = true; b.tones.concat([b.hiss]).forEach(function (x) { try { x.s.stop(); } catch (e) {} }); try { b.out.disconnect(); } catch (e) {} }
    function now(x, t) { return x.v * Math.exp(-Math.max(0, t - x.t) / x.tau); }   // how loud a tone still is at t
    function push(x, t, add, rise, tau, cap) {   // add to what is there already, coming up over rise seconds and then fading
      var was = now(x, t), v = Math.min(cap, Math.sqrt(was * was + add * add)), g = x.g.gain, k = Math.max(.004, rise / 3);
      g.cancelScheduledValues(t); g.setTargetAtTime(v, t, k); g.setTargetAtTime(0, t + rise * 1.2, tau); x.v = v; x.t = t + rise * 1.2; x.tau = tau;
    }
    G.hit = function (t, x) {
      var b = bank(x.kind), c = b.c, K = b.K, v = Math.max(.02, Math.min(1, x.vel)), at = x.at || 0, big = [1.35, 1, .7][x.size == null ? 1 : x.size], hard = x.hard == null ? .4 : x.hard, N = b.tones.length; t = Math.max(t, c.currentTime, b.last);
      b.last = t; b.end = Math.max(b.end, t + K.tau * big * 6);
      b.tones.forEach(function (q, i) {
        var T = K.tones[i], h = i / (N - 1), f = x.f * T[0]; q.s.frequency.setTargetAtTime(f * (1 + .004 * v), t, .004); q.s.frequency.setTargetAtTime(f, t + .12, .5);   // a hard hit starts a hair sharp
        var place = Math.pow(1 - h, at * 1.5) * (.35 + .65 * Math.pow(1 - at * .8, 1 - h)) * (1 + at * h * 1.6), force = Math.pow(v, 1 + h * (1.9 - hard)) * (1 - h * (.45 - hard * .45)), low = f < 260 ? .85 : 1;
        push(q, t, f > 9000 ? 0 : T[1] * place * force * low, .022 + (1 - hard) * .03 + h * K.late * (1.5 - 1.15 * v), K.tau * big * T[2], T[1] * 1.15);
      });
      push(b.hiss, t, .11 * K.hiss * Math.pow(v, 2.3) * (.45 + .55 * at + .3 * hard), 2.5 - 2.1 * v, 2.2 * big, .13);
      if (v > .12) { var s = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(); s.buffer = o.noise(); lp.type = 'lowpass'; lp.frequency.value = 220 + 900 * hard * v; g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(.3 * v * (.5 + .5 * hard), t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + .13); s.connect(lp); lp.connect(g); g.connect(b.out); s.start(t, Math.random() * .7); s.stop(t + .16); }   // the mallet
    };
    G.damp = function (t) { Object.keys(banks).forEach(function (k) { var b = banks[k]; if (b.dead) return; var at = Math.max(t || 0, b.c.currentTime); b.last = Math.max(b.last, at); b.end = at + 2; b.tones.concat([b.hiss]).forEach(function (x, i) { x.v = now(x, at); x.t = at; x.tau = .11 + .1 * (1 - i / 14); x.g.gain.cancelScheduledValues(at); x.g.gain.setTargetAtTime(0, at, x.tau); }); }); };
    G.stop = function () { Object.keys(banks).forEach(function (k) { if (!banks[k].dead) kill(banks[k]); }); banks = {}; };
    function sum(list) { var c = o.ctx(), m = 0; if (!c) return 0; Object.keys(banks).forEach(function (k) { var b = banks[k]; if (!b.dead) list(b).forEach(function (x) { m += Math.max(0, now(x, c.currentTime)); }); }); return m; }
    G.level = function () { return Math.min(1, sum(function (b) { return b.tones; }) / 1.3); }; G.shine = function () { return Math.min(1, sum(function (b) { return [b.hiss]; }) / .1); };
    return G;
  };
})();

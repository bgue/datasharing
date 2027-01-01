/* ============================================================
   Sonic Suite: long mp3s (sonic-mp3.js)
   Turns sound into an mp3 a piece at a time, so ten minutes doesn't have to sit in memory as raw sound.
   It runs as a worker, away from the page. Where a worker won't start, sonic-cloud.js loads it into the page instead.
   SonicMp3(rate, kbps) -> { feed(left, right), loop([left, right], times, fadeSeconds, gain, onto, done), end() -> [pieces] }
   ============================================================ */
(function (G) {
  'use strict';
  function Mp3(rate, kbps) {
    var fits = rate === 44100 || rate === 48000 || rate === 32000, to = fits ? rate : 48000, step = rate / to;   // an mp3 can't hold the other speeds
    var enc = new G.lamejs.Mp3Encoder(2, to, kbps), L = new Int16Array(1152), R = new Int16Array(1152), n = 0, out = [], pos = 0, pl = 0, pr = 0;
    function put(l, r) {
      L[n] = (l > 1 ? 1 : l < -1 ? -1 : l) * 32767; R[n] = (r > 1 ? 1 : r < -1 ? -1 : r) * 32767;
      if (++n === 1152) { var b = enc.encodeBuffer(L, R); if (b.length) out.push(new Uint8Array(b)); n = 0; }
    }
    function feed(l, r) {
      var i, N = l.length;
      if (fits) { for (i = 0; i < N; i++) put(l[i], r[i]); return; }
      // pos is where the next sample falls, counted from this piece's first one. -1 is the last one of the piece before
      for (; pos < N - 1 + 1e-9 && N; pos += step) { i = Math.floor(pos); var f = pos - i, a = i < 0 ? pl : l[i], b = i < 0 ? pr : r[i], c = i + 1 < N ? l[i + 1] : a, d = i + 1 < N ? r[i + 1] : b; put(a + (c - a) * f, b + (d - b) * f); }
      pos -= N; pl = l[N - 1]; pr = r[N - 1];
    }
    function end() {
      var b; if (n) { b = enc.encodeBuffer(L.subarray(0, n), R.subarray(0, n)); if (b.length) out.push(new Uint8Array(b)); n = 0; }
      b = enc.flush(); if (b.length) out.push(new Uint8Array(b)); return out;
    }
    // the same loop round and round, turned up by gain, going quiet over the last few seconds
    function loop(chs, times, fade, gain, onto, done) {
      var len = chs[0].length, all = len * times, from = all - Math.min(all / 2, fade * rate), at = 0, S = 16384, l = new Float32Array(S), r = new Float32Array(S);
      (function go() {
        for (var until = Date.now() + 40; at < all && Date.now() < until;) {
          var k = Math.min(S, all - at);
          for (var i = 0; i < k; i++) { var p = at + i, g = gain * (p > from ? (all - p) / (all - from) : 1); l[i] = chs[0][p % len] * g; r[i] = chs[1][p % len] * g; }
          feed(l.subarray(0, k), r.subarray(0, k)); at += k;
        }
        if (at < all) { onto(at / all); setTimeout(go, 0); } else done();
      })();
    }
    return { feed: feed, loop: loop, end: end };
  }
  if (typeof importScripts === 'function') {
    importScripts('vendor/lame.js'); var m = null;
    G.onmessage = function (e) {
      var d = e.data, fin = function () { G.postMessage({ done: m.end() }); };
      if (d.rate) { m = Mp3(d.rate, d.kbps); G.postMessage({ ready: 1 }); } else if (d.l) m.feed(d.l, d.r); else if (d.loop) m.loop(d.loop, d.times, d.fade, d.gain, function (p) { G.postMessage({ at: p }); }, fin); else if (d.end) fin();
    };
  } else G.SonicMp3 = Mp3;
})(self);

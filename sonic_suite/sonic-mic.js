/* sonic-mic.js — microphone input helpers for Sonic Suite.
   SonicMic.open(ctx, { echoCancellation, block }) -> Promise<mic>
     mic.onBlock = function (samples, endTime) {}   // Float32Array; endTime = ctx time of the block's last sample
     mic.close()
     mic.sampleRate
   SonicMic.pitch(buf, sampleRate, minHz, maxHz) -> { hz, clarity } | null   (YIN)
   SonicMic.tune(buf, sampleRate, minHz, maxHz) -> { hz, clarity, rms } | null   slower and much more exact, for a tuner. Hears quieter sounds too
   SonicMic.fft(re, im)   in-place radix-2 FFT (length a power of two)
   SonicMic.Onsets(opts) -> detector; det.push(samples, endTime) calls opts.onOnset({ time, peak, frame })
     where frame is a Float32Array of opts.frameSize samples starting at the onset.
     opts.isBusy(t): true while the speaker is playing our own sound at ctx time t (raises the threshold).
*/
(function () {
  'use strict';

  function open(ctx, opts) {
    opts = opts || {};
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('nomic'));
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: opts.echoCancellation !== false, noiseSuppression: false, autoGainControl: false }
    }).then(function (stream) {
      var src = ctx.createMediaStreamSource(stream);
      var node = ctx.createScriptProcessor(opts.block || 512, 1, 1);
      var sink = ctx.createGain(); sink.gain.value = 0;
      var mic = { stream: stream, sampleRate: ctx.sampleRate, onBlock: null, level: 0 }, closed = false;
      node.onaudioprocess = function (ev) {
        if (closed) return;   // a block can already be queued when close() runs
        var d = ev.inputBuffer.getChannelData(0);
        var copy = new Float32Array(d.length); copy.set(d);
        var pk = 0; for (var i = 0; i < copy.length; i++) { var a = copy[i] < 0 ? -copy[i] : copy[i]; if (a > pk) pk = a; }
        mic.level = Math.max(pk, mic.level * 0.9);
        // playbackTime is when this block would be heard; the input block ended one block before that.
        var end = (ev.playbackTime || ctx.currentTime) - copy.length / ctx.sampleRate;
        if (mic.onBlock) mic.onBlock(copy, end);
      };
      src.connect(node); node.connect(sink); sink.connect(ctx.destination);
      mic.close = function () {
        closed = true; mic.onBlock = null; node.onaudioprocess = null;
        try { src.disconnect(); node.disconnect(); sink.disconnect(); } catch (e) {}
        stream.getTracks().forEach(function (t) { t.stop(); });
        if (window.sonicMicOff) window.sonicMicOff();   // or an iPhone keeps playing as if it were on a call
      };
      return mic;
    });
  }

  // YIN pitch detection. Returns null for silence or noise.
  function pitch(buf, sr, minHz, maxHz) {
    minHz = minHz || 70; maxHz = maxHz || 1000;
    var n = buf.length, half = Math.floor(n / 2), rms = 0;
    for (var i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < 0.01) return null;
    var tMin = Math.floor(sr / maxHz), tMax = Math.min(half - 1, Math.ceil(sr / minHz));
    var d = new Float32Array(tMax + 2), sum = 0, best = -1;
    d[0] = 1;
    for (var tau = 1; tau <= tMax + 1; tau++) {
      var s = 0;
      for (var j = 0; j < half; j++) { var x = buf[j] - buf[j + tau]; s += x * x; }
      sum += s;
      d[tau] = sum ? s * tau / sum : 1;
    }
    for (tau = tMin; tau <= tMax; tau++) {
      if (d[tau] < 0.15) { while (tau + 1 <= tMax && d[tau + 1] < d[tau]) tau++; best = tau; break; }
    }
    if (best < 0) return null;
    var a = d[best - 1], b = d[best], c = d[best + 1], den = a + c - 2 * b;
    var shift = den ? (a - c) / (2 * den) : 0;
    return { hz: sr / (best + shift), clarity: 1 - b, rms: rms };
  }

  // The same idea as pitch(), then checked again over two, four, eight and more waves in a row: an error of one part of a sample is shared out between them all.
  function tune(buf, sr, minHz, maxHz) {
    var n = buf.length, half = n >> 1, i, mean = 0, rms = 0; for (i = 0; i < n; i++) mean += buf[i]; mean /= n; for (i = 0; i < n; i++) rms += (buf[i] - mean) * (buf[i] - mean); rms = Math.sqrt(rms / n); if (rms < 0.0015) return null;
    var lo = Math.max(2, Math.floor(sr / maxHz)), hi = Math.min(half - 2, Math.ceil(sr / minHz)), d = new Float32Array(hi + 2), sum = 0, best = -1, tau, j, x, s; d[0] = 1;
    for (tau = 1; tau <= hi + 1; tau++) { s = 0; for (j = 0; j < half; j += 2) { x = buf[j] - buf[j + tau]; s += x * x; } sum += s; d[tau] = sum ? s * tau / sum : 1; }
    for (tau = lo; tau <= hi; tau++) if (d[tau] < 0.12) { while (tau < hi && d[tau + 1] < d[tau]) tau++; best = tau; break; }
    if (best < 0) { best = lo; for (tau = lo; tau <= hi; tau++) if (d[tau] < d[best]) best = tau; if (d[best] > 0.3 || best <= lo || best >= hi) return null; }
    var clear = 1 - d[best], dip = function (a, b, c) { var q = a + c - 2 * b; return q > 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * q))) : 0; }, per = best + dip(d[best - 1], d[best], d[best + 1]);
    for (var m = 1; ; m = m * 2) {
      var at = Math.round(per * m), len = n - at - 4; if (len < 900 || len < per || at < 4) break; len = Math.floor(Math.floor(len / per) * per);
      var e = [], low = 0; for (var k = -3; k <= 3; k++) { s = 0; for (j = 0; j < len; j++) { x = buf[j] - buf[j + at + k]; s += x * x; } e.push(s / len); if (s / len < e[low]) low = k + 3; }
      if (low < 1 || low > 5 || e[low] > rms * rms * 0.8) break; per = (at + low - 3 + dip(e[low - 1], e[low], e[low + 1])) / m;
    }
    return { hz: sr / per, clarity: clear, rms: rms };
  }

  function fft(re, im) {
    var n = re.length, i, j = 0, k, m, t;
    for (i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (m = 2; m <= n; m <<= 1) {
      var ang = -2 * Math.PI / m, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += m) {
        var cr = 1, ci = 0;
        for (k = 0; k < m / 2; k++) {
          var a = i + k, b = a + m / 2;
          var xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }

  // Energy-jump onset detector on 128-sample hops, with a ring buffer so the
  // classifier gets the sound from its very start.
  function Onsets(o) {
    var sr = o.sampleRate, hop = 128, frameSize = o.frameSize || 1024;
    var ring = new Float32Array(16384), w = 0, total = 0;
    var hist = [], lastOnset = -1e9, pending = null, floor = 0.002;
    var det = { sensitivity: o.sensitivity || 1 };
    det.push = function (samples, endTime) {
      var startTime = endTime - samples.length / sr;
      for (var i = 0; i < samples.length; i++) { ring[w] = samples[i]; w = (w + 1) & 16383; }
      var base = total; total += samples.length;
      for (var h = 0; h + hop <= samples.length; h += hop) {
        var e = 0;
        for (var k = h; k < h + hop; k++) e += samples[k] * samples[k];
        e = Math.sqrt(e / hop);
        var avg = 0; for (k = 0; k < hist.length; k++) avg += hist[k]; avg = hist.length ? avg / hist.length : e;
        hist.push(e); if (hist.length > 6) hist.shift();
        var tHop = startTime + h / sr;
        var gate = Math.max(0.02, floor * 5) / det.sensitivity * (o.isBusy && o.isBusy(tHop) ? 3 : 1);
        if (e > gate && e > avg * 2.2 && (base + h) - lastOnset > sr * (o.refractory || 0.09) && !pending) {
          lastOnset = base + h;
          pending = { at: base + h, time: tHop, peak: e };
        }
        floor = floor * 0.998 + Math.min(e, 0.05) * 0.002;
      }
      if (pending && total - pending.at >= frameSize) {
        var f = new Float32Array(frameSize), r0 = (w - (total - pending.at) + 16384 * 4) & 16383, pk = 0;
        for (i = 0; i < frameSize; i++) { f[i] = ring[(r0 + i) & 16383]; var a = Math.abs(f[i]); if (a > pk) pk = a; }
        var p = pending; pending = null;
        o.onOnset({ time: p.time, peak: pk, frame: f });
      }
    };
    return det;
  }

  window.SonicMic = { open: open, pitch: pitch, tune: tune, fft: fft, Onsets: Onsets };
})();

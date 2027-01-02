/* sonic-drums.js — synthesized drum kits for Sonic Suite (no samples).
   SonicDrums.play(core, kit, piece, time, vel, pan)
     core  : a SonicCore (uses core.ctx(), core.out(), core.noise())
     kit   : 0 = 808, 1 = acoustic, 2 = trap
     piece : 'kick' | 'snare' | 'hat' | 'openhat' | 'clap' | 'tom1' | 'tom2' | 'floor' | 'crash' | 'ride' | 'rim' | 'cowbell'
     vel   : 0..1, pan : -1..1
*/
(function () {
  'use strict';
  function env(g, t, peak, decay, attack) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + (attack || 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }
  function tone(core, dest, t, type, f0, f1, sweep, peak, decay) {
    var ctx = core.ctx(), o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
    env(g, t, peak, decay); o.connect(g); g.connect(dest); o.start(t); o.stop(t + decay + 0.05);
  }
  function noise(core, dest, t, type, freq, q, peak, decay) {
    var ctx = core.ctx(), s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = core.noise(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
    env(g, t, peak, decay, 0.001); s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + decay + 0.05);
  }

  function play(core, kit, piece, time, vel, pan) {
    var ctx = core.ctx(); if (!ctx) return;
    var t = Math.max(time, ctx.currentTime), v = Math.max(0.15, Math.min(1, vel == null ? 0.8 : vel));
    var out = ctx.createGain(); out.gain.value = 0.7 * (0.3 + 0.7 * v);
    if (pan && ctx.createStereoPanner) { var p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); out.connect(p); p.connect(core.out()); }
    else out.connect(core.out());
    var T = function (type, f0, f1, sw, pk, dc) { tone(core, out, t, type, f0, f1, sw, pk, dc); };
    var N = function (type, f, q, pk, dc, dt) { noise(core, out, t + (dt || 0), type, f, q, pk, dc); };
    switch (piece) {
      case 'kick':
        if (kit === 1) { T('sine', 120, 52, 0.08, 1, 0.38); N('lowpass', 2500, 0.7, 0.25, 0.02); }
        else { T('sine', kit === 2 ? 150 : 130, 46, 0.12, 1, kit === 2 ? 1.2 : 0.75); T('triangle', 300, 60, 0.03, 0.25, 0.05); }
        break;
      case 'snare':
        if (kit === 0) { T('triangle', 238, 0, 0, 0.45, 0.12); T('triangle', 476, 0, 0, 0.25, 0.08); N('highpass', 1800, 0.7, 0.6, 0.18); }
        else if (kit === 1) { T('triangle', 190, 160, 0.05, 0.45, 0.14); N('bandpass', 2600, 0.6, 0.75, 0.22); }
        else { N('bandpass', 1500, 1.2, 0.55, 0.02); N('bandpass', 1500, 1.2, 0.55, 0.02, 0.011); N('bandpass', 1500, 1.2, 0.9, 0.2, 0.023); }
        break;
      case 'clap':
        [0, 0.01, 0.021].forEach(function (d, i) { N('bandpass', kit === 1 ? 1200 : 1500, 1.1, i === 2 ? 0.9 : 0.5, i === 2 ? 0.22 : 0.02, d); });
        break;
      case 'hat':
        N('highpass', kit === 1 ? 6500 : 8000, 0.8, 0.45, kit === 2 ? 0.035 : 0.06); N('bandpass', 10500, 1.5, 0.25, 0.04);
        break;
      case 'openhat':
        N('highpass', kit === 1 ? 6500 : 7800, 0.8, 0.4, 0.42); N('bandpass', 10000, 1.2, 0.2, 0.3);
        break;
      case 'tom1': case 'tom2': case 'floor':
        var f = { tom1: 210, tom2: 160, floor: 105 }[piece] * (kit === 2 ? 0.9 : 1);
        T(kit === 1 ? 'triangle' : 'sine', f * 1.6, f, 0.08, 0.9, kit === 0 ? 0.5 : 0.35);
        if (kit === 1) N('lowpass', 1200, 0.7, 0.25, 0.06);
        break;
      case 'crash':
        N('highpass', 4500, 0.6, 0.55, 1.7); N('bandpass', 7000, 0.8, 0.3, 1.2);
        break;
      case 'ride':
        N('highpass', 7500, 0.6, 0.25, 0.9); T('sine', 2430, 0, 0, 0.12, 0.6); T('sine', 3650, 0, 0, 0.07, 0.4);
        break;
      case 'rim':
        T('square', 1700, 0, 0, 0.25, 0.03); N('bandpass', 3000, 2, 0.3, 0.03);
        break;
      case 'cowbell':
        T('square', 540, 0, 0, 0.18, 0.35); T('square', 800, 0, 0, 0.14, 0.3);
        break;
    }
  }
  window.SonicDrums = { play: play, KITS: [{ name: '🥁 808 Kit', color: '#f97316' }, { name: '🪘 Acoustic Kit', color: '#facc15' }, { name: '🔥 Trap Kit', color: '#f43f5e' }] };
})();

/* sonic-deck.js: a record under a hand (#24). One file, used twice: the page loads it for SonicDeck, and the sound engine loads it for the player.
     SonicDeck.sounds()                    -> the records it comes with, made once: [{ id, name, color, rate, d }], each exactly one turn long (TURN seconds)
     const D = await SonicDeck.player(ctx, tick)     tick({ pos, rate, hand }) about 25 times a second, tick({ grab }) where the record was when a hand took it
     D.node   D.record(i, { rate, l, r })  put a sound in slot i   D.send([[time, what, ...]...])   D.clear(time)
   what, at a moment of the audio clock:
     'g', pos       a hand holds the record at pos (-1: wherever it is)       'm', secs, dur   the hand moves it that far, over dur seconds
     'x', pos, rate let go: the motor turns it at rate (0 stops it)           'c', 0 or 1      the sound cut or on
     's', i         change to the sound in slot i                             'v', any of these, as [time, 'v', what, ...], but forgotten as soon as a hand comes down
   The hand is followed, not copied: the record speeds up and slows down between two reports of where the finger is, so there are no steps in the sound. */
(function engine(root) {
  'use strict';
  if (typeof registerProcessor === 'function') {
    registerProcessor('sonic-deck', class extends AudioWorkletProcessor {
      constructor() {
        super(); Object.assign(this, { recs: [], rec: null, q: [], pos: 0, rate: 0, motor: 0, hand: false, T: 0, goal: 0, tv: 0, till: 0, cut: 1, gate: 0, amp: 0, ghost: null, gf: 0, n: 0, told: 0 });
        this.port.onmessage = (e) => {
          const m = e.data;
          if (m.rec) { this.recs[m.i] = m.rec; m.rec.len = m.rec.l.length / m.rec.rate; if (!this.rec || m.now) this.swap(m.rec, 0); }
          if (m.clear != null) this.q = this.q.filter((x) => x[0] < m.clear);
          if (m.q) m.q.forEach((x) => { let i = this.q.length; while (i && this.q[i - 1][0] > x[0]) i--; this.q.splice(i, 0, x); });
        };
      }
      wrap(p) { const L = this.rec.len; return p - Math.floor(p / L) * L; }
      swap(rec, pos) { if (this.rec) { this.ghost = { rec: this.rec, pos: this.pos }; this.gf = 1; } this.rec = rec; this.pos = pos == null ? this.wrap(this.pos) : pos; this.T = this.goal = this.pos; this.tv = 0; }
      near(p) { const L = this.rec.len, d = p - this.pos; return d - Math.round(d / L) * L; }   // the short way round
      forget() { this.q = this.q.filter((x) => x[1] !== 'v'); }
      act(x) {
        let k = x[1], a = x[2], b = x[3]; if (k === 'v') { k = x[2]; a = x[3]; b = x[4]; } if (!this.rec) return;
        if (k === 'g') {
          if (x[1] !== 'v') this.forget(); if (a >= 0) { const d = this.near(a); if (Math.abs(d) > .12) this.swap(this.rec, this.wrap(a)); else this.T = this.goal = this.pos + d; } else if (!this.hand) this.T = this.goal = this.pos;
          if (!this.hand) this.tv = 0; this.hand = true; if (x[3]) this.port.postMessage({ grab: this.wrap(this.pos) });
        } else if (k === 'm') { this.goal += a; b = Math.max(.002, b); this.tv = (this.goal - this.T) / b; this.till = x[0] + b; }
        else if (k === 'x') { if (x[1] !== 'v') this.forget(); this.hand = false; if (a >= 0 && Math.abs(this.near(a)) > .004) this.swap(this.rec, this.wrap(a)); this.motor = b; }
        else if (k === 'c') this.cut = a; else if (k === 's' && this.recs[a] && this.recs[a] !== this.rec) this.swap(this.recs[a]);
      }
      at(d, p) {   // between the numbers, going round at the end
        const n = d.length, j = Math.floor(p), f = p - j, w = (i) => d[i < 0 ? i + n : i >= n ? i - n : i], a = w(j - 1), b = w(j), c = w(j + 1), e = w(j + 2);
        return b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)));
      }
      read(rec, d, pos, rate) {   // a fast record is read in several places and averaged, or the top end folds over into hiss
        const n = d.length, step = Math.abs(rate) * rec.rate / sampleRate, k = step <= 1.05 ? 1 : Math.min(8, Math.ceil(step * 1.5)); let s = 0;
        for (let i = 0; i < k; i++) { let p = pos * rec.rate + (k > 1 ? (i / k - .5) * step : 0); p -= Math.floor(p / n) * n; s += this.at(d, p >= n ? 0 : p); }
        return s / k;
      }
      process(ins, outs) {
        const L = outs[0][0], R = outs[0][1] || L, S = 1 / sampleRate, kH = 1 - Math.exp(-S / .003), kM = 1 - Math.exp(-S / .05), kB = 1 - Math.exp(-S / .16), kC = 1 - Math.exp(-S / .0012);
        if (!this.rec) return true;
        if (!this.hand && !this.motor && Math.abs(this.rate) < 1e-3 && !this.gf && (!this.q.length || this.q[0][0] > currentTime + L.length * S)) { this.rate = 0; this.amp = 0; if (this.told) { this.told = 0; this.port.postMessage({ pos: this.wrap(this.pos), rate: 0, hand: false }); } return true; }
        for (let i = 0; i < L.length; i++) {
          const t = currentTime + i * S; while (this.q.length && this.q[0][0] <= t) this.act(this.q.shift());
          let want, k;
          if (this.hand) { if (t < this.till) this.T += this.tv * S; else { this.T = this.goal; this.tv = 0; } want = this.tv + (this.T - this.pos) / .015; k = kH; } else { want = this.motor; k = this.motor ? kM : kB; }
          this.rate += (Math.max(-8, Math.min(8, want)) - this.rate) * k; this.pos += this.rate * S;
          const v = Math.abs(this.rate), loud = v < 1 ? Math.sqrt(v) : Math.min(1.25, 1 + .12 * (v - 1));   // the needle makes its signal from movement: slower is quieter, still is silent
          this.amp += (loud - this.amp) * kC; this.gate += (this.cut - this.gate) * kC; const g = this.gate * this.amp, r = this.rec;
          let a = 0, b = 0; if (g > 1e-5) { a = this.read(r, r.l, this.pos, this.rate); b = r.r ? this.read(r, r.r, this.pos, this.rate) : a; }
          if (this.gf > 0) { const h = this.ghost, f = this.gf; h.pos += this.rate * S; const x = this.read(h.rec, h.rec.l, h.pos, this.rate), y = h.rec.r ? this.read(h.rec, h.rec.r, h.pos, this.rate) : x; a = a * (1 - f) + x * f; b = b * (1 - f) + y * f; this.gf = Math.max(0, f - S / .004); if (!this.gf) this.ghost = null; }
          L[i] = a * g; if (R !== L) R[i] = b * g;
        }
        this.n += L.length; if (this.n > sampleRate / 25) { this.n = 0; this.told = 1; this.port.postMessage({ pos: this.wrap(this.pos), rate: this.rate, hand: this.hand }); }
        return true;
      }
    });
    return;
  }
  const src = document.currentScript && document.currentScript.src, TURN = 1.8, SR = 44100, Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;   // 33 and a third turns a minute is 1.8 seconds a turn
  const LIST = [['aah', 'Aah', '#fb7185'], ['fresh', 'Fresh', '#fbbf24'], ['horn', 'Horns', '#fb923c'], ['drums', 'Drums', '#4ade80'], ['beep', 'Beep', '#38bdf8'], ['zap', 'Zap', '#c084fc']];
  function curve(p, list) { p.setValueAtTime(list[0][1], list[0][0]); list.slice(1).forEach((x) => p.exponentialRampToValueAtTime(Math.max(.0001, x[1]), x[0])); }
  function line(p, list) { p.setValueAtTime(list[0][1], list[0][0]); list.slice(1).forEach((x) => p.linearRampToValueAtTime(x[1], x[0])); }
  function hiss(c) { const b = c.createBuffer(1, SR, SR), d = b.getChannelData(0); let s = 7; for (let i = 0; i < SR; i++) { s = (s * 16807) % 2147483647; d[i] = s / 1073741823.5 - 1; } const n = c.createBufferSource(); n.buffer = b; n.loop = true; return n; }   // the same every time, so a tape sounds the same to everyone
  function mouth(c, out, t, pitch, env, shape) {   // a voice: buzz through five peaks. shape: [[seconds, peak 1, 2, 3]...]
    const o = c.createOscillator(), src = c.createGain(), end = env[env.length - 1][0]; o.type = 'sawtooth'; curve(o.frequency, pitch.map((x) => [t + x[0], x[1]])); line(src.gain, env.map((x) => [t + x[0], x[1]]));
    const vib = c.createOscillator(), vg = c.createGain(); vib.frequency.value = 5.6; line(vg.gain, [[t, 0], [t + .2, 0], [t + .4, 2.2]]); vib.connect(vg); vg.connect(o.frequency);
    const n = hiss(c), ng = c.createGain(); ng.gain.value = .07; n.connect(ng); ng.connect(src); o.connect(src);
    [[1, 5, 1], [2, 9, .7], [3, 13, .42]].forEach(([i, q, g]) => { const f = c.createBiquadFilter(), v = c.createGain(); f.type = 'bandpass'; f.Q.value = q; line(f.frequency, shape.map((x) => [t + x[0], x[i]])); v.gain.value = g; src.connect(f); f.connect(v); v.connect(out); });
    [[3500, 14, .2], [4600, 14, .12]].forEach(([hz, q, g]) => { const f = c.createBiquadFilter(), v = c.createGain(); f.type = 'bandpass'; f.Q.value = q; f.frequency.value = hz; v.gain.value = g; src.connect(f); f.connect(v); v.connect(out); });
    [o, n, vib].forEach((x) => { x.start(t); x.stop(t + end + .02); });
  }
  function breath(c, out, t, hz, q, env) { const n = hiss(c), f = c.createBiquadFilter(), g = c.createGain(); f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = q; line(g.gain, env.map((x) => [t + x[0], x[1]])); n.connect(f); f.connect(g); g.connect(out); n.start(t); n.stop(t + env[env.length - 1][0] + .02); }
  const MAKE = {
    aah: (c, o, t) => { mouth(c, o, t, [[0, 172], [.07, 208], [.3, 186], [.62, 138]], [[0, 0], [.006, 1], [.12, .85], [.4, .7], [.64, 0]], [[0, 640, 1150, 2500], [.06, 780, 1220, 2600], [.4, 740, 1160, 2550], [.62, 620, 1050, 2450]]); },
    fresh: (c, o, t) => {
      breath(c, o, t, 6200, .7, [[0, 0], [.015, .5], [.07, .42], [.095, 0]]);
      mouth(c, o, t + .075, [[0, 190], [.1, 215], [.25, 170]], [[0, 0], [.02, .8], [.1, 1], [.19, .8], [.245, 0]], [[0, 380, 1050, 1550], [.06, 480, 1500, 2150], [.12, 590, 1850, 2550], [.25, 520, 1900, 2600]]);
      breath(c, o, t + .28, 3300, 1.1, [[0, 0], [.035, 1.5], [.16, 1.1], [.3, 0]]); breath(c, o, t + .28, 5600, 1.2, [[0, 0], [.035, .7], [.16, .5], [.28, 0]]);
    },
    horn: (c, o, t, S) => {
      if (S) { [['trumpet', 67, 1.1], ['trumpet', 72, 1], ['sax', 60, 1.2], ['sax', 63, 1]].forEach(([id, n, loud]) => S.note(c, id, o, n, t, .38, { loud })); return; }
      [262, 311, 392, 523].forEach((hz) => { const x = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(); x.type = 'sawtooth'; x.frequency.value = hz; f.type = 'lowpass'; curve(f.frequency, [[t, 700], [t + .05, 4200], [t + .45, 900]]); line(g.gain, [[t, 0], [t + .015, .3], [t + .3, .22], [t + .5, 0]]); x.connect(f); f.connect(g); g.connect(o); x.start(t); x.stop(t + .52); });
    },
    beep: (c, o, t) => { [[1, .7], [2, .22], [3, .16], [5, .05]].forEach(([k, v]) => { const x = c.createOscillator(), g = c.createGain(); x.frequency.value = 523.25 * k; line(g.gain, [[t, 0], [t + .004, v], [t + .56, v], [t + .6, 0]]); x.connect(g); g.connect(o); x.start(t); x.stop(t + .62); }); },
    zap: (c, o, t) => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 5; curve(f.frequency, [[t, 8000], [t + .6, 400]]); f.connect(o); [1, 1.008].forEach((k) => { const x = c.createOscillator(), g = c.createGain(); x.type = 'sawtooth'; curve(x.frequency, [[t, 2600 * k], [t + .12, 700 * k], [t + .6, 75 * k]]); line(g.gain, [[t, 0], [t + .004, .5], [t + .4, .4], [t + .62, 0]]); x.connect(g); g.connect(f); x.start(t); x.stop(t + .64); }); }
  };
  function drums(c, o, S) {
    const hit = (n, at, loud) => {
      const t = .02 + at * TURN / 8; if (S) return S.note(c, 'drums', o, n, t, null, { loud });
      if (n === 36) { const x = c.createOscillator(), g = c.createGain(); curve(x.frequency, [[t, 160], [t + .09, 48]]); curve(g.gain, [[t, .9 * loud], [t + .3, .001]]); x.connect(g); g.connect(o); x.start(t); x.stop(t + .32); } else breath(c, o, t, n === 38 ? 1900 : 8000, .6, [[0, 0], [.002, loud], [n === 38 ? .16 : .04, 0]]);
    };
    [[36, 0, 1.5], [42, 1, .6], [42, 2, .8], [36, 2.95, 1.1], [38, 4, 1.4], [42, 5, .6], [36, 5.45, 1.2], [42, 6, .8], [42, 7, .6], [38, 7.5, .5]].forEach((x) => hit(...x));
  }
  let made = null;
  function sounds() {
    return made || (made = (async () => {
      const c0 = new Off(1, 1, SR), SS = window.SonicSamples, has = {}; if (SS) await Promise.all(['drums', 'trumpet', 'sax'].map((id) => SS.load(c0, id).then((ok) => { has[id] = ok; }, () => {})));
      const out = []; for (const [id, name, color] of LIST) {
        const c = new Off(1, Math.round(SR * TURN), SR), o = c.createGain(); o.connect(c.destination);
        if (id === 'drums') drums(c, o, has.drums && SS); else [.02, .92].forEach((t) => MAKE[id](c, o, t, id === 'horn' && has.trumpet && has.sax ? SS : null));   // twice a turn, so there's always one near the needle
        const b = await new Promise((ok, no) => { c.oncomplete = (e) => ok(e.renderedBuffer); const p = c.startRendering(); if (p && p.catch) p.catch(no); }), d = new Float32Array(b.getChannelData(0)), n = d.length;
        let top = 0; for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(d[i])); let s = 3, soft = 0; const g = top ? .8 / top : 1;
        for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; soft += ((s / 1073741823.5 - 1) - soft) * .35; const edge = Math.min(1, i / 200, (n - i) / 200); d[i] = d[i] * g * edge + soft * .009; }   // a little of the groove itself, so the quiet parts aren't dead
        out.push({ id, name, color, rate: SR, d });
      }
      return out;
    })());
  }
  async function player(ctx, tick) {
    if (!ctx.audioWorklet) throw new Error('old');
    await (ctx.__sonicDeck || (ctx.__sonicDeck = ctx.audioWorklet.addModule(location.protocol === 'file:' ? 'data:text/javascript;charset=utf-8,' + encodeURIComponent('(' + engine.toString() + ')(globalThis)') : src)));
    const node = new AudioWorkletNode(ctx, 'sonic-deck', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }); node.port.onmessage = (e) => tick(e.data);
    return { node, record: (i, rec, now) => node.port.postMessage({ i, rec, now }), send: (q) => node.port.postMessage({ q }), clear: (t) => node.port.postMessage({ clear: t }) };
  }
  root.SonicDeck = { TURN, LIST, sounds, player };
})(typeof globalThis !== 'undefined' ? globalThis : this);

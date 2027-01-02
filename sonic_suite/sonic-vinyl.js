/* sonic-vinyl.js: a song you can play like a record (#52). One file, used twice: the page loads it for SonicVinyl, and the sound engine loads it for the player.
     await SonicVinyl.read(file)            -> { l, r, rate, secs, loud }, or throws { why: 'big' | 'long' | 'open' }
     const V = await SonicVinyl.player(ctx, song, tick)    tick({ pos, rate, end }) about 20 times a second
     V.node                                 connect it to something
     V.play(on)  V.speed(x)  V.seek(secs)  V.grab(on)  V.turn(secs)  V.move(list)
   grab holds the record still under a hand, and turn says how far the hand has gone since. move: [[starts, lasts, how fast from 0 to 1 of the way (32 numbers), [[on, off]...]]], in seconds of the audio clock.
   The song stays in this tab. It is never sent, saved or put on a tape. */
(function engine(root) {
  'use strict';
  if (typeof registerProcessor === 'function') {
    registerProcessor('sonic-vinyl', class extends AudioWorkletProcessor {
      constructor() {
        super(); this.l = this.r = null; this.pos = 0; this.rate = 0; this.speed = 1; this.on = false; this.hand = false; this.to = 0; this.from = 0; this.moves = []; this.gate = 0; this.n = 0;
        this.port.onmessage = (e) => {
          const m = e.data;
          if (m.song) { this.l = m.song.l; this.r = m.song.r; this.sr = m.song.rate; this.len = this.l.length / this.sr; this.pos = 0; }
          if (m.play != null) this.on = m.play;
          if (m.speed) this.speed = m.speed;
          if (m.seek != null) { this.pos = Math.max(0, Math.min(this.len - .01, m.seek)); this.from = this.to = this.pos; }
          if (m.grab != null) { this.hand = m.grab; this.from = this.to = this.pos; this.moves = []; }
          if (m.turn != null) this.to = Math.max(0, Math.min(this.len - .01, this.from + m.turn));
          if (m.moves) this.moves = m.moves;
        };
      }
      process(ins, outs) {
        const o = outs[0], L = o[0], R = o[1] || o[0], l = this.l, r = this.r; if (!l) return true;
        const follow = 1 - Math.exp(-1 / (sampleRate * .004)), motor = 1 - Math.exp(-1 / (sampleRate * .045)), cut = 1 - Math.exp(-1 / (sampleRate * .0012)), last = l.length - 3;
        for (let i = 0; i < L.length; i++) {
          const t = currentTime + i / sampleRate; let want = this.on ? this.speed : 0, open = this.on ? 1 : 0, k = motor;
          if (this.hand) { want = Math.max(-8, Math.min(8, (this.to - this.pos) / .025)); open = 1; k = follow; }
          else if (this.moves.length) {
            while (this.moves.length && t >= this.moves[0][0] + this.moves[0][1]) this.moves.shift();
            const m = this.moves[0];
            if (m) { k = follow; want = 0; open = 0; if (t >= m[0]) { const x = (t - m[0]) / m[1]; want = m[2][Math.min(31, Math.floor(x * 32))]; for (const q of m[3]) if (x >= q[0] && x < q[1]) open = 1; } }
          }
          this.rate += (want - this.rate) * k; this.pos += this.rate / sampleRate;
          if (this.pos < 0) this.pos = 0;
          if (this.pos >= this.len - .01) { this.pos = this.len - .01; if (this.on && !this.hand) { this.on = false; this.port.postMessage({ pos: this.pos, rate: 0, end: true }); } }
          this.gate += (open * Math.min(1, Math.abs(this.rate) * 6) - this.gate) * cut;   // a record that isn't moving makes no sound
          const p = this.pos * this.sr, j = Math.min(last, Math.max(1, Math.floor(p))), f = Math.min(1, Math.max(0, p - j)), g = this.gate / 32768;
          const at = (d) => { const a = d[j - 1], b = d[j], c = d[j + 1], e = d[j + 2]; return b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a))); };
          L[i] = at(l) * g; if (R !== L) R[i] = at(r) * g;
        }
        this.n += L.length; if (this.n > sampleRate / 20) { this.n = 0; this.port.postMessage({ pos: this.pos, rate: this.rate }); }
        return true;
      }
    });
    return;
  }
  const src = document.currentScript && document.currentScript.src, MB = 60, MINUTES = 10;
  const bad = (why) => Object.assign(new Error(why), { why });
  function length(file) {   // how long it is, before unpacking all of it
    return new Promise((done) => { const a = document.createElement('audio'), u = URL.createObjectURL(file), end = (s) => { clearTimeout(t); URL.revokeObjectURL(u); a.removeAttribute('src'); done(s); }, t = setTimeout(() => end(0), 4000); a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0); a.onerror = () => end(0); a.src = u; });
  }
  async function read(file) {
    if (file.size > MB * 1048576) throw bad('big');
    if (await length(file) > MINUTES * 60) throw bad('long');
    let b; try { const raw = await file.arrayBuffer(), O = window.OfflineAudioContext || window.webkitOfflineAudioContext; b = await new O(2, 1, 32000).decodeAudioData(raw); } catch (e) { throw bad('open'); }
    if (!b || b.length < 3200) throw bad('open'); if (b.duration > MINUTES * 60 + 1) throw bad('long');
    let sum = 0; const pack = (c) => { const d = b.getChannelData(c), q = new Int16Array(d.length); for (let i = 0; i < d.length; i++) { const x = d[i]; q[i] = (x > 1 ? 1 : x < -1 ? -1 : x) * 32767; sum += x * x; } return q; };
    const l = pack(0), r = b.numberOfChannels > 1 ? pack(1) : null; return { l, r: r || l, rate: b.sampleRate, secs: b.duration, loud: Math.sqrt(sum / (b.length * (r ? 2 : 1))) };
  }
  async function player(ctx, song, tick) {
    if (!ctx.audioWorklet) throw bad('old');
    await (ctx.__sonicVinyl || (ctx.__sonicVinyl = ctx.audioWorklet.addModule(location.protocol === 'file:' ? 'data:text/javascript;charset=utf-8,' + encodeURIComponent('(' + engine.toString() + ')(globalThis)') : src)));
    const node = new AudioWorkletNode(ctx, 'sonic-vinyl', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }), say = (m, give) => node.port.postMessage(m, give || []);
    node.port.onmessage = (e) => tick(e.data);
    say({ song: { l: song.l, r: song.r, rate: song.rate } }, song.r === song.l ? [song.l.buffer] : [song.l.buffer, song.r.buffer]);
    return { node, secs: song.secs, play: (on) => say({ play: on }), speed: (x) => say({ speed: x }), seek: (s) => say({ seek: s }), grab: (on) => say({ grab: on }), turn: (s) => say({ turn: s }), move: (list) => say({ moves: list }) };
  }
  root.SonicVinyl = { read, player };
})(typeof globalThis !== 'undefined' ? globalThis : this);

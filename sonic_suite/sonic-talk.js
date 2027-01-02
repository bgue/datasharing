/* ============================================================
   Sonic Suite: hold to talk, for Band Room (sonic-talk.js). Used by sonic-playroom.js
   The microphone is only open while the button is held. Up to ten seconds goes to the other phones when it's let go, they play it once, and nobody keeps it: not the phones, not the website.
     const T = SonicTalk({ ctx, music: the gain the music goes through, beat: () => seconds in a sixteenth, send(x) -> Promise, state(s), playing(from) })
     T.hold()  T.let_()  T.cancel()    state says 'wait' (the microphone is starting), 'rec', 'send', 'sent', 'short', 'quiet', 'ready' (allowed now, so hold again), 'nomic', 'lost', 'idle'
     T.hear(x, from)                   somebody's message. One plays at a time
     T.again()                         your own last one, to hear what the echo does
     T.set                             { down: 0-10 how far the music drops while somebody talks (10 is silent), echo: 0-10 on your own voice, on: false for no talking at all }, kept on this phone. T.keep() after changing it
   x = { v: the sound in base64, 12000 samples a second, one byte each, e: echo }. The echo goes on at the other end, in time with the music there.
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicTalk) return;
  const RATE = 12000, MOST = 10, KEY = 'sonic-talk', clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const LIN = new Float32Array(256); for (let i = 0; i < 256; i++) { const u = ~i & 255, x = (((u & 15) << 3) + 132 << (u >> 4 & 7)) - 132; LIN[i] = (u & 128 ? -x : x) / 32768; }
  function mu(v) { let s = clamp(Math.round(v * 32768), -32635, 32635), n = 0, e = 7; if (s < 0) { n = 128; s = -s; } s += 132; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--; return ~(n | e << 4 | s >> e + 3 & 15) & 255; }
  function squeeze(d, rate) {   // -> base64, or '' if there's nothing in it. Each sample is the average of the ones it stands for, so high sounds don't fold down
    const step = rate / RATE, n = Math.floor(d.length / step), f = new Float32Array(n); let top = 0; for (let i = 0; i < n; i++) { const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step)); let s = 0; for (let k = a; k < b; k++) s += d[k]; f[i] = s / (b - a); top = Math.max(top, Math.abs(f[i])); }
    if (top < 0.006) return ''; const g = Math.min(14, 0.85 / top); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(mu(f[i] * g)); return btoa(s);
  }
  function open(v) { const s = atob(v), n = s.length, f = new Float32Array(n * 2); for (let i = 0; i < n; i++) { f[i * 2] = LIN[s.charCodeAt(i)]; if (i) f[i * 2 - 1] = (f[i * 2] + f[i * 2 - 2]) / 2; } return f; }   // twice the rate, since some iPhones won't play 12000

  function Talk(o) {
    const set = { down: 8, echo: 4, on: true }; try { const s = JSON.parse(localStorage.getItem(KEY)); if (s) { ['down', 'echo'].forEach((k) => { if (s[k] >= 0 && s[k] <= 10) set[k] = Math.round(s[k]); }); set.on = s.on !== false; } } catch (e) {}
    let rec = null, token = 0, busy = false, last = null, base = 0, line = [], now = null, gone = false; const why = new Set();
    function hush(k, on) {   // the music drops while anybody talks
      const had = why.size; on ? why.add(k) : why.delete(k); const m = o.music(), c = o.ctx(); if (!m || !c) return; if (!base) base = m.gain.value; if (had && !why.size || why.size) { m.gain.cancelScheduledValues(c.currentTime); m.gain.setTargetAtTime(why.size ? base * Math.pow(1 - set.down / 10, 1.5) : base, c.currentTime, why.size ? 0.05 : 0.25); }
    }
    async function hold() {
      if (rec || busy || gone || !set.on) return; const me = ++token, t0 = performance.now(), c = o.ctx(); busy = true; o.state('wait'); let st = null;
      try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (e) { busy = false; if (window.sonicMicOff) sonicMicOff(); return o.state('nomic'); }
      busy = false; const close = () => { st.getTracks().forEach((t) => t.stop()); if (window.sonicMicOff) sonicMicOff(); };
      if (me !== token || gone) { close(); return gone ? 0 : o.state(performance.now() - t0 > 900 ? 'ready' : 'short'); }   // let go already, most likely to answer the phone's question about the microphone
      if (c.state !== 'running') await c.resume().catch(() => {}); hush('me', true); if (now) now.quiet(true);
      const src = c.createMediaStreamSource(st), sp = c.createScriptProcessor(2048, 1, 1), z = c.createGain(), R = rec = { parts: [], n: 0, rate: c.sampleRate }; z.gain.value = 0; src.connect(sp); sp.connect(z); z.connect(c.destination);
      sp.onaudioprocess = (e) => { if (rec !== R) return; const d = new Float32Array(e.inputBuffer.getChannelData(0)); R.parts.push(d); R.n += d.length; if (R.n >= R.rate * MOST) let_(); };
      R.off = () => { rec = null; sp.onaudioprocess = null; src.disconnect(); sp.disconnect(); z.disconnect(); close(); hush('me', false); if (now) now.quiet(false); setTimeout(next, 150); }; o.state('rec'); if (me !== token) let_();
    }
    function let_() {
      token++; const R = rec; if (!R) return; R.off(); const all = new Float32Array(Math.min(R.n, Math.floor(R.rate * MOST))); let at = 0; R.parts.forEach((q) => { const p = q.subarray(0, all.length - at); all.set(p, at); at += p.length; });
      if (all.length < R.rate * 0.35) return o.state('short'); const v = squeeze(all, R.rate); if (!v) return o.state('quiet'); last = { v, e: set.echo }; o.state('send'); Promise.resolve(o.send(last)).then((ok) => { if (!gone) o.state(ok ? 'sent' : 'lost'); });
    }
    function cancel() { token++; if (rec) rec.off(); }
    function hear(x, from) { if (gone || !set.on || !x || typeof x.v !== 'string' || x.v.length < 400 || x.v.length > RATE * MOST * 4 / 3 + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(x.v) || line.length > 3) return; line.push({ v: x.v, e: clamp(Math.round(+x.e) || 0, 0, 10), from }); next(); }
    function next() {
      if (now || rec || gone || !line.length) return; const c = o.ctx(), x = line.shift(); if (!c || c.state === 'closed') return; let d; try { d = open(x.v); } catch (e) { return next(); }
      const b = c.createBuffer(1, d.length, RATE * 2), s = c.createBufferSource(), hp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + 0.12, secs = d.length / RATE / 2; b.getChannelData(0).set(d); s.buffer = b; hp.type = 'highpass'; hp.frequency.value = 260; lp.frequency.value = 3600; g.gain.value = 0.8; s.connect(hp); hp.connect(lp); lp.connect(g); g.connect(c.destination);
      let tail = 0; const all = [s, hp, lp, g];
      if (x.e) {   // a tape echo: every repeat comes back duller, thinner and a little out of tune, three sixteenths apart
        const k = x.e / 10, gap = clamp(o.beat() * 3, 0.24, 0.9), dl = c.createDelay(1.2), fb = c.createGain(), lo = c.createBiquadFilter(), hi = c.createBiquadFilter(), sh = c.createWaveShaper(), wet = c.createGain(), lfo = c.createOscillator(), dep = c.createGain(), cv = new Float32Array(257); for (let i = 0; i < 257; i++) cv[i] = Math.tanh((i / 128 - 1) * 1.6) / 1.6;
        sh.curve = cv; dl.delayTime.value = gap; fb.gain.value = 0.2 + k * 0.5; lo.frequency.value = 2300 - k * 700; hi.type = 'highpass'; hi.frequency.value = 320; wet.gain.value = 0.25 + k * 0.6; lfo.frequency.value = 0.7; dep.gain.value = 0.0012 + k * 0.0018; lfo.connect(dep); dep.connect(dl.delayTime);
        lp.connect(dl); dl.connect(lo); lo.connect(hi); hi.connect(sh); sh.connect(fb); fb.connect(dl); sh.connect(wet); wet.connect(g); lfo.start(t); tail = Math.min(9, gap * Math.log(0.02) / Math.log(fb.gain.value)); lfo.stop(t + secs + tail + 0.5); all.push(dl, fb, lo, hi, sh, wet, lfo, dep);
      }
      now = { quiet: (on) => g.gain.setTargetAtTime(on ? 0 : 0.8, c.currentTime, 0.03) }; hush('them', true); if (o.playing) o.playing(x.from, secs); s.start(t); let over = false;
      const end = () => { if (over) return; over = true; now = null; hush('them', false); if (o.playing && !gone) o.playing(null); setTimeout(() => all.forEach((n) => { try { n.disconnect(); } catch (e) {} }), tail * 1000 + 400); setTimeout(next, 250); }; s.onended = end; setTimeout(end, (secs + 0.9) * 1000);   // the music comes back under the echoes
    }
    return { set, hold, let_, cancel, hear, again: () => (last ? (line.push({ v: last.v, e: set.echo, from: '' }), next(), true) : false), keep: () => { try { localStorage.setItem(KEY, JSON.stringify(set)); } catch (e) {} if (why.size) hush('', false); }, get recording() { return !!rec; }, close: () => { cancel(); gone = true; line = []; if (now) now.quiet(true); hush('them', false); } };
  }
  window.SonicTalk = Talk; Talk._ = { squeeze, open };
})();

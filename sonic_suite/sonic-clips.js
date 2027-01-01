/* sonic-clips.js: short recordings for pads. Wave Bench and Keys and Steps share them.
     A recording is written as *<id>, 22 letters worked out from the sound itself, and that's all a link or a tape carries. The sound stays on this phone
     (IndexedDB) until somebody presses Send. Then send() puts it on the server first, so whoever opens the link hears it too (sonic_server/clips.js).
     SonicClips.is(x)                       is this text a recording?
     SonicClips.load(ref)                   -> Promise, true once it can be played: from here, from this phone, or from the server
     SonicClips.has(ref) .secs(ref) .peaks(ref, n)
     SonicClips.play(ref, ctx, out, t, loud) -> { cut(t) }
     SonicClips.list()                      -> Promise of the ones made on this phone, newest first: [{ ref, name, at }]
     SonicClips.name(ref, name) .remove(ref) .back(ref, it)
     SonicClips.send(text)                  -> Promise: true, 'card' (it wants a card code) or false. Every recording named in the text
     SonicClips.maker(host, { ctx, use, onUse(ref, name), ... })   the record, trim and play controls. See below. */
(function () {
  'use strict';
  const RATE = 32000, MAX = 12, HEAD = 44, IS = /^\*[A-Za-z0-9_-]{22}$/, ALL = /\*[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g, mem = {}, sent = {}, coming = {};
  // ---------- on this phone ----------
  let db = null; const store = (mode, f) => new Promise((ok) => {
    const go = () => { try { const r = f(db.transaction('clips', mode).objectStore('clips')); r.onsuccess = () => ok(r.result === undefined ? true : r.result); r.onerror = () => ok(null); } catch (e) { ok(null); } };
    if (db) return go(); try { const q = indexedDB.open('sonic-clips', 1); q.onupgradeneeded = () => q.result.createObjectStore('clips'); q.onsuccess = () => { db = q.result; go(); }; q.onerror = q.onblocked = () => ok(null); } catch (e) { ok(null); }
  });
  const plain = (m) => ({ at: m.at, name: m.name, got: m.got || 0, wav: m.wav });
  // ---------- the file: one channel, 8 bits a sample, so 12 seconds is 384 KB ----------
  const LIN = new Float32Array(256); for (let i = 0; i < 256; i++) { const u = ~i & 255, x = (((u & 15) << 3) + 132 << (u >> 4 & 7)) - 132; LIN[i] = (u & 128 ? -x : x) / 32768; }
  function mu(v) { let s = Math.max(-32635, Math.min(32635, Math.round(v * 32768))), n = 0, e = 7; if (s < 0) { n = 128; s = -s; } s += 132; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--; return ~(n | e << 4 | s >> e + 3 & 15) & 255; }
  function toWav(d) {
    const b = new Uint8Array(HEAD + d.length), v = new DataView(b.buffer), put = (at, s) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); };
    put(0, 'RIFF'); v.setUint32(4, 36 + d.length, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 7, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); put(36, 'data'); v.setUint32(40, d.length, true);
    for (let i = 0; i < d.length; i++) b[HEAD + i] = mu(d[i]); return b;
  }
  const good = (b) => b && b.length > HEAD && b.length <= HEAD + RATE * 12.5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[36], b[37], b[38], b[39]) === 'RIFFdata' && b[20] === 7;
  function pcm(ref) { const m = mem[ref]; if (!m) return null; if (!m.pcm) { m.pcm = new Float32Array(m.wav.length - HEAD); for (let i = 0; i < m.pcm.length; i++) m.pcm[i] = LIN[m.wav[HEAD + i]]; } return m.pcm; }
  async function at32(d, rate) {
    if (rate === RATE) return d; const o = new OfflineAudioContext(1, Math.max(1, Math.round(d.length * RATE / rate)), RATE), s = o.createBufferSource(); s.buffer = o.createBuffer(1, d.length, rate); s.buffer.getChannelData(0).set(d); s.connect(o.destination); s.start(); return (await o.startRendering()).getChannelData(0);
  }
  async function idOf(b) { let h; try { h = new Uint8Array(await crypto.subtle.digest('SHA-256', b)); } catch (e) { h = crypto.getRandomValues(new Uint8Array(32)); } return '*' + btoa(String.fromCharCode.apply(null, h.subarray(0, 16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  async function add(d, rate, name, quiet) {   // -> { ref, kept }. quiet: leave it out of the list of recordings
    const wav = toWav((await at32(d, rate)).slice(0, RATE * MAX)), ref = await idOf(wav); mem[ref] = { at: Date.now(), name: name || 'Recording', wav, got: quiet ? 1 : 0 };
    return { ref, kept: !!(await store('readwrite', (s) => s.put(plain(mem[ref]), ref))) };
  }
  function load(ref) {
    if (!IS.test(ref)) return Promise.resolve(false); if (mem[ref]) return Promise.resolve(true);
    return coming[ref] || (coming[ref] = (async () => {
      let m = await store('readonly', (s) => s.get(ref));
      if (!m || !good(m.wav)) {
        const r = /^http/.test(location.protocol) ? await fetch('/api/clips/' + ref.slice(1)).catch(() => null) : null, b = r && r.ok ? new Uint8Array(await r.arrayBuffer().catch(() => new ArrayBuffer(0))) : null; if (!good(b)) return false;
        m = { at: Date.now(), name: '', got: 1, wav: b }; sent[ref] = 1; store('readwrite', (s) => s.put(m, ref));
      }
      mem[ref] = m; return true;
    })().catch(() => false).then((ok) => { delete coming[ref]; return ok; }));
  }
  function play(ref, ctx, out, t, loud) {
    const m = mem[ref]; if (!m) return { cut() {} }; if (!m.buf || m.of !== ctx.sampleRate) { const d = pcm(ref); m.buf = ctx.createBuffer(1, d.length, RATE); m.buf.getChannelData(0).set(d); m.of = ctx.sampleRate; }
    const s = ctx.createBufferSource(), g = ctx.createGain(); t = Math.max(t, ctx.currentTime); s.buffer = m.buf; g.gain.value = loud == null ? 0.8 : loud; s.connect(g); g.connect(out); s.start(t); s.onended = () => g.disconnect();
    return { cut(at) { try { g.gain.setTargetAtTime(0, at, 0.01); s.stop(at + 0.08); } catch (e) {} } };
  }
  function peaksOf(d, n) { const a = []; for (let k = 0; k < n; k++) { let m = 0; const z = Math.max(d.length * k / n + 1, d.length * (k + 1) / n), by = Math.max(1, d.length / n / 60 | 0); for (let i = d.length * k / n | 0; i < z && i < d.length; i += by) m = Math.max(m, Math.abs(d[i])); a.push(m); } return a; }
  async function list() {
    const ks = await store('readonly', (s) => s.getAllKeys()), all = Array.isArray(ks) ? await Promise.all(ks.map((k) => mem[k] || store('readonly', (s) => s.get(k)).then((m) => m && m.wav ? (mem[k] = m) : null))) : [];
    (Array.isArray(ks) ? ks : []).forEach((k, i) => { if (all[i]) mem[k] = all[i]; }); return Object.keys(mem).filter((k) => !mem[k].got && !mem[k].gone).map((k) => ({ ref: k, name: mem[k].name, at: mem[k].at })).sort((a, b) => b.at - a.at);
  }
  function save(ref) { return store('readwrite', (s) => s.put(plain(mem[ref]), ref)); }
  function name(ref, n) { if (mem[ref] && n) { mem[ref].name = n; save(ref); } }
  function remove(ref) { const m = mem[ref]; if (m) { m.gone = 1; store('readwrite', (s) => s.delete(ref)); } }   // a pad that has it can still play it until the page closes
  function back(ref) { if (mem[ref]) { delete mem[ref].gone; save(ref); } }
  // ---------- sending ----------
  async function sendOne(ref) {
    if (sent[ref]) return true; const url = '/api/clips/' + ref.slice(1), here = await fetch(url, { method: 'HEAD' }).catch(() => null); if (!here) return false; if (here.ok) { return true; }
    if (!(await load(ref))) return true;   // neither of us has it any more, and that's no reason not to send the rest
    const r = await fetch(url, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'audio/wav' }, window.SonicCard ? window.SonicCard.auth() : {}), body: mem[ref].wav }).catch(() => null); return !r ? false : r.status === 401 ? 'card' : r.ok;
  }
  async function send(text) { const refs = Array.from(new Set(String(text).match(ALL) || [])); let out = true; for (const r of refs) { const x = await sendOne(r); if (x !== true) return x; } return out; }

  // ---------- the controls ----------
  function el(tag, cls, t) { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; if (tag === 'button') e.type = 'button'; return e; }
  const CSS = '.sc{display:block}.sc canvas{display:block;width:100%;height:150px;border-radius:12px;background:#070a0e;touch-action:none;box-sizing:border-box}.sc.big canvas{height:300px}.sc .sc-row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.sc .sc-row button{flex:1 1 auto;min-height:48px;padding:0 14px;border-radius:12px;border:1px solid rgba(203,213,225,.25);background:#1f2937;color:#f1f5f9;font:700 15px system-ui,sans-serif;text-align:center;cursor:pointer;touch-action:manipulation}' +
    '.sc .sc-row .sc-rec{background:#be123c;border-color:transparent;color:#fff}.sc .sc-row .sc-use{background:#facc15;border-color:transparent;color:#14101c}.sc p{margin:8px 0 0;font:14px/1.45 system-ui,sans-serif;color:#cbd5e1}.sc p:empty{display:none}.sc .sc-far{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}.sc{position:relative}.sc-far:focus~canvas{outline:3px solid #fff}@media (max-height:700px){.sc.big canvas{height:220px}}';
  function style() { if (document.getElementById('scCss')) return; const s = el('style'); s.id = 'scCss'; s.textContent = CSS; document.head.appendChild(s); }
  /* o: ctx() the page's AudioContext, out() where Play goes, use: what the button says, onUse(ref, name), onAgain() instead of recording again here, before() stops what's playing and may return words to say no,
        source: a mic node that's already on, done() lets that mic go, start: true to record at once, from: a recording to trim, name, big, hint, color */
  function maker(host, o) {
    style(); const box = el('div', 'sc' + (o.big ? ' big' : '')), cv = el('canvas'), row = el('div', 'sc-row'), say = el('p'), ends = ['Where it starts', 'Where it ends'].map((t) => { const r = el('input', 'sc-far'); r.type = 'range'; r.min = 0; r.max = 1000; r.setAttribute('aria-label', t); return r; }), col = o.color || '#facc15';
    say.setAttribute('aria-live', 'polite'); box.append(ends[0], ends[1], cv, row, say); host.appendChild(box);
    let state = 'idle', gone = false, tape = null, take = null, playing = null, hold = null, raf = 0, pk = null, was = 0;
    const btn = (t, f, cls) => { const b = el('button', cls || '', t); b.onclick = f; row.appendChild(b); return b; };
    function paint(msg) {
      row.innerHTML = ''; say.textContent = msg != null ? msg : state === 'take' ? 'Drag the yellow ends to trim it.' : state === 'idle' ? o.hint || '' : ''; ends.forEach((r) => { r.hidden = state !== 'take'; }); cv.style.display = state === 'idle' ? 'none' : '';
      if (state === 'idle') btn('● Record', record, 'sc-rec'); else if (state === 'wait') btn('Waiting for the mic…', () => {}).disabled = true; else if (state === 'rec') btn('■ Stop', stop, 'sc-rec').focus({ preventScroll: true });
      else { btn(playing ? '■ Stop' : '▶ Play', () => playing ? quiet() : hear()); btn(o.use || 'Use it', use, 'sc-use'); if (!o.from) btn('Try again', () => { quiet(); take = null; if (o.onAgain) o.onAgain(); else { state = 'idle'; record(); } }); }
      if (o.onState) o.onState(state); draw();
    }
    async function record() {
      const no = o.before && o.before(); if (no) { state = 'idle'; return paint(no); } state = 'wait'; paint(); const ctx = o.ctx(); let st = null, src = o.source;
      if (!src) {
        try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (e) { if (window.sonicMicOff) sonicMicOff(); if (gone) return; state = 'idle'; return paint(e && e.name === 'NotFoundError' ? 'There’s no microphone here.' : 'The microphone is off for this page. You can turn it on in your browser’s settings.'); }
        if (gone) { st.getTracks().forEach((t) => t.stop()); if (window.sonicMicOff) sonicMicOff(); return; } src = ctx.createMediaStreamSource(st);
      }
      if (ctx.state !== 'running') await ctx.resume().catch(() => {});
      const sp = ctx.createScriptProcessor(2048, 1, 1), z = ctx.createGain(), T = tape = { parts: [], n: 0, tops: [], rate: ctx.sampleRate }; z.gain.value = 0;
      sp.onaudioprocess = (e) => { if (tape !== T) return; const d = new Float32Array(e.inputBuffer.getChannelData(0)); T.parts.push(d); T.n += d.length; for (let k = 0; k < 2; k++) { let m = 0; for (let i = k * 1024; i < k * 1024 + 1024; i += 3) m = Math.max(m, Math.abs(d[i])); T.tops.push(m); } if (T.n >= T.rate * MAX) stop(); };
      T.off = () => { src.disconnect(sp); sp.disconnect(); z.disconnect(); if (st) { st.getTracks().forEach((t) => t.stop()); src.disconnect(); if (window.sonicMicOff) sonicMicOff(); } else if (o.done) o.done(); o.source = null; };
      src.connect(sp); sp.connect(z); z.connect(ctx.destination); state = 'rec'; paint();
    }
    function stop() {
      const T = tape; if (!T) return; tape = null; T.off(); if (gone) return; const all = new Float32Array(T.n); let at = 0, top = 0; T.parts.forEach((q) => { all.set(q, at); at += q.length; }); for (let i = 0; i < all.length; i++) top = Math.max(top, Math.abs(all[i]));
      if (top < .004) { state = 'idle'; return paint('I didn’t hear anything. Try again, closer to the phone.'); }
      let a = 0, z = all.length; while (a < z && Math.abs(all[a]) < top * .06) a++; while (z > a && Math.abs(all[z - 1]) < top * .02) z--;   // the quiet ends start off trimmed, and the handles bring them back
      a = Math.max(0, a - T.rate * .003); z = Math.min(all.length, z + T.rate * .03); for (let i = 0; i < all.length; i++) all[i] *= .9 / top; open({ d: all, rate: T.rate, a: a / all.length, b: z / all.length }); setTimeout(() => { if (!gone && state === 'take' && !playing) hear(); }, 250);
    }
    function open(t) { take = t; pk = null; was = 0; state = 'take'; ends[0].value = t.a * 1000; ends[1].value = t.b * 1000; paint(); }
    function hear() {
      quiet(true); const c = o.ctx(), s = c.createBufferSource(), n = take.d.length, len = Math.max(.02, (take.b - take.a) * n / take.rate); if (!take.buf) { take.buf = c.createBuffer(1, n, take.rate); take.buf.getChannelData(0).set(take.d); }
      s.buffer = take.buf; const g = c.createGain(); g.gain.value = .8; s.connect(g); g.connect(o.out()); s.start(c.currentTime + .02, take.a * n / take.rate, len); const me = playing = { s, g, t0: c.currentTime + .02, len }; s.onended = () => { g.disconnect(); if (playing === me) { playing = null; if (!gone) paint(); } }; paint();
    }
    function quiet(only) { const p = playing; playing = null; if (p) try { p.s.stop(); } catch (e) {} if (!only && state === 'take') paint(); }
    async function use() {
      quiet(true); const d = take.d.slice(Math.round(take.a * take.d.length), Math.max(1, Math.round(take.b * take.d.length))), r = take.rate; let top = 0; for (let i = 0; i < d.length; i++) top = Math.max(top, Math.abs(d[i]));
      if (top < .004) return paint('There’s nothing in that bit.'); const i1 = Math.min(d.length, Math.round(r * .002)), o1 = Math.min(d.length, Math.round(r * .015)), whole = o.from && take.a <= 0 && take.b >= 1; if (whole) return o.onUse(o.from, o.name, true);
      for (let i = 0; i < d.length; i++) d[i] *= .9 / top * Math.min(1, (i + 1) / i1, (d.length - i) / o1);
      const nm = o.name || 'Recording ' + ((await list()).length + 1), x = await add(d, r, nm); if (!gone) o.onUse(x.ref, nm, x.kept);
    }
    // the picture
    function draw() {
      cancelAnimationFrame(raf); if (gone) return; const w = cv.clientWidth, h = cv.clientHeight, now = performance.now(); if (state === 'rec' || playing) raf = requestAnimationFrame(draw); if (!w || (raf && now - was < 40 && (state === 'rec' || playing))) return; was = now;
      const q = Math.min(2, window.devicePixelRatio || 1), c = cv.getContext('2d'); if (cv.width !== Math.round(w * q) || cv.height !== Math.round(h * q)) { cv.width = Math.round(w * q); cv.height = Math.round(h * q); } c.setTransform(q, 0, 0, q, 0, 0); c.clearRect(0, 0, w, h); const mid = h / 2;
      if (state === 'rec' && tape) {
        const n = Math.floor((w - 12) / 4), a = tape.tops.slice(-n); let top = .05; tape.tops.forEach((v) => { top = Math.max(top, v); }); c.fillStyle = '#fb7185'; a.forEach((v, k) => { const y = Math.max(1.5, v / top * (mid - 26)); c.fillRect(6 + k * 4, mid - y, 2.5, y * 2); });
        c.fillStyle = '#f8fafc'; c.font = '700 14px system-ui,sans-serif'; c.textAlign = 'right'; const s = tape.n / tape.rate; c.fillText(s.toFixed(1) + ' s' + (MAX - s < 3 ? ', ' + Math.ceil(MAX - s) + ' left' : ''), w - 10, 20); c.fillStyle = '#ef4444'; c.beginPath(); c.arc(16, 15, 6, 0, 7); c.fill(); return;
      }
      if (state !== 'take') return; const E = 16, W = w - E * 2, bars = Math.floor(W / 4), x0 = E + take.a * W, x1 = E + take.b * W; if (!pk || pk.length !== bars) pk = peaksOf(take.d, bars);
      pk.forEach((v, k) => { const x = E + (k + .5) * W / bars, y = Math.max(1.5, v * (mid - 18)); c.fillStyle = x >= x0 && x <= x1 ? col : '#475569'; c.fillRect(x - 1.25, mid - y, 2.5, y * 2); });
      c.strokeStyle = '#facc15'; c.lineWidth = 3; c.strokeRect(x0 - 1.5, 6, x1 - x0 + 3, h - 12); c.fillStyle = '#facc15'; c.fillRect(x0 - 13, 4.5, 13, h - 9); c.fillRect(x1, 4.5, 13, h - 9); c.fillStyle = '#14101c'; c.fillRect(x0 - 8, mid - 11, 3, 22); c.fillRect(x1 + 5, mid - 11, 3, 22);
      if (playing) { const t = Math.max(0, Math.min(1, (o.ctx().currentTime - playing.t0) / playing.len)); c.fillStyle = '#fff'; c.fillRect(x0 + (x1 - x0) * t - 1, 8, 2, h - 16); }
    }
    const xOf = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - 16) / (r.width - 32), w: r.width - 32 }; };
    function move(k, x) { const gap = Math.min(1, .04 * take.rate / take.d.length); if (k) take.b = Math.max(take.a + gap, Math.min(1, x)); else take.a = Math.min(take.b - gap, Math.max(0, x)); ends[k].value = (k ? take.b : take.a) * 1000; draw(); }
    cv.onpointerdown = (e) => { if (state !== 'take') return; e.preventDefault(); const p = xOf(e), a = Math.abs(p.x - take.a) * p.w, b = Math.abs(p.x - take.b) * p.w, k = b < a ? 1 : 0; if (Math.min(a, b) > 30 && p.x > take.a && p.x < take.b) return playing ? quiet() : hear(); quiet(); hold = { k, off: Math.min(a, b) > 30 ? 0 : p.x - (k ? take.b : take.a) }; try { cv.setPointerCapture(e.pointerId); } catch (x) {} move(k, p.x - hold.off); };
    cv.onpointermove = (e) => { if (hold) move(hold.k, xOf(e).x - hold.off); }; cv.onpointerup = cv.onpointercancel = () => { if (hold) { hold = null; hear(); } }; ends.forEach((r, k) => { r.oninput = () => { quiet(); move(k, r.value / 1000); }; });
    const hide = () => { if (document.hidden) stop(); }, size = () => { pk = null; draw(); }; document.addEventListener('visibilitychange', hide); window.addEventListener('resize', size);
    function close() { if (gone) return; const T = tape; gone = true; tape = null; if (T) T.off(); else if (o.source && o.done) o.done(); quiet(true); cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', hide); window.removeEventListener('resize', size); box.remove(); }
    if (o.from) open({ d: pcm(o.from).slice(), rate: RATE, a: 0, b: 1 }); else if (o.start) record(); else paint();
    async function keep() { if (state !== 'take' || !take || o.from) return false; quiet(true); const t = take, n = (await list()).length + 1, d = t.d.slice(Math.round(t.a * t.d.length), Math.max(1, Math.round(t.b * t.d.length))); await add(d, t.rate, 'Recording ' + n); return true; }   // put it with the others, without a pad
    return { close, keep, state: () => state };
  }
  window.SonicClips = { MAX, is: (x) => IS.test(x), load, has: (r) => !!mem[r], secs: (r) => mem[r] ? (mem[r].wav.length - HEAD) / RATE : 0, peaks: (r, n) => mem[r] ? peaksOf(pcm(r), n) : [], play, list, name, remove, back, send, add, maker, _pcm: pcm };
})();

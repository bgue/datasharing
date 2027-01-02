/* sonic-look.js: looking into a recording, on Wave Bench (#54). The whole wave, the notes under it, and a close-up of the place you point at.
     const L = SonicLook(host, { ctx(), out(), canvas: P.canvas, touch: P.touch, record(), send(ref, name), before() })
     L.show(ref, name)   a recording from sonic-clips.js     L.quiet()   stop playing     L.list()   read the list of recordings again
   Files are read here in the page. They aren't sent anywhere. Wants sonic-mic.js and sonic-clips.js. */
(function () {
  'use strict';
  const RATE = 32000, HOP = 640, LONG = 60, NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'], COL = ['#fb7185', '#fb923c', '#fbbf24', '#facc15', '#a3e635', '#34d399', '#2dd4bf', '#22d3ee', '#60a5fa', '#818cf8', '#a78bfa', '#f472b6'];
  const CSS = '.lk canvas{display:block;width:100%;border-radius:14px;background:#070a0e;touch-action:none}.lk .lk-all{height:clamp(230px,36vh,360px);cursor:ew-resize}.lk .lk-near{height:96px;margin-top:8px}.lk .lk-at{margin:10px 0 0;min-height:24px;font:700 17px/1.4 system-ui,sans-serif}.lk .lk-at small{font:500 14px system-ui,sans-serif;color:var(--dim)}.lk .even button.b,.lk .even label.b{min-height:50px}.lk label.b{display:flex;align-items:center;justify-content:center;border-radius:12px;background:var(--panel2);border:1px solid var(--line);font-weight:700;font-size:14px;cursor:pointer}.lk .lk-notes{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.lk .lk-notes button{min-height:46px;padding:4px 14px;border-radius:12px;border:2px solid var(--c);background:var(--panel2);color:#f1f5f9;font:800 16px system-ui,sans-serif;cursor:pointer;touch-action:manipulation}.lk .lk-notes small{font:600 13px system-ui,sans-serif;color:var(--dim);margin-left:4px}.lk .red{background:#be123c;color:#fff;border-color:transparent}';
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; if (tag === 'button') e.type = 'button'; return e; };
  const nm = (m) => NOTE[m % 12] + (Math.floor(m / 12) - 1), midi = (hz) => 69 + 12 * Math.log2(hz / 440), secs = (s) => s < 10 ? s.toFixed(2) : s.toFixed(1);
  window.SonicLook = function (host, o) {
    if (!document.getElementById('lkCss')) { const s = el('style'); s.id = 'lkCss'; s.textContent = CSS; document.head.appendChild(s); }
    const C = window.SonicClips, box = el('div', 'lk'), all = el('canvas', 'lk-all'), near = el('canvas', 'lk-near'), at = el('p', 'lk-at'), play = el('button', 'go-big', '▶ Play'), notes = el('div', 'lk-notes'), about = el('p', 'hint'), row = el('div', 'even'), rec = el('button', 'b red', '● Record'), openL = el('label', 'b', 'Open a file'), file = el('input'), row2 = el('div', 'row'), lab = el('label', 't wide', 'Your recordings '), pick = el('select'), loudB = el('button', 'b', 'Loudest bit'), send = el('button', 'b', 'Send to a pad'), row3 = el('div', 'even');
    file.type = 'file'; file.accept = 'audio/*,.mp3,.m4a,.wav,.aac'; file.hidden = true; openL.appendChild(file); all.setAttribute('role', 'slider'); all.tabIndex = 0; all.setAttribute('aria-label', 'Where in the sound'); near.setAttribute('aria-hidden', 'true'); at.setAttribute('aria-live', 'polite');
    row.append(rec, openL); lab.appendChild(pick); row2.appendChild(lab); row2.style.marginTop = '8px'; row3.append(loudB, send); box.append(all, near, at, play, notes, about, row, row2, row3); host.appendChild(box);
    let d = null, name = '', ref = null, cut = false, f = [], tops = [], top = .05, lo = 57, hi = 69, cur = 0, playing = null, job = 0, done = 0, peak = 0, said = '';
    function empty(m) { d = null; f = []; notes.textContent = ''; about.textContent = ''; said = m || 'Record a sound or open one, and see which notes are in it.'; view(); }
    function view() { play.disabled = loudB.disabled = send.disabled = !d; near.style.display = at.style.display = play.style.display = row3.style.display = d ? '' : 'none'; row2.hidden = pick.options.length < 2; play.textContent = playing ? '■ Stop' : '▶ Play'; if (d) send.textContent = d.length / RATE > C.MAX ? 'Send ' + C.MAX + ' seconds from here to a pad' : 'Send to a pad'; tell(); }
    function here() { return f[Math.min(f.length - 1, Math.floor(cur * RATE / HOP))]; }
    function tell() {
      if (!d) return; const q = here(); let t = secs(cur) + ' s: ', s = ''; if (q && q.m) { const m = Math.round(q.m), c = Math.round((q.m - m) * 100); t += nm(m); s = ' ' + Math.round(440 * Math.pow(2, (q.m - 69) / 12)) + ' Hz, ' + (Math.abs(c) < 6 ? 'in tune' : Math.abs(c) + ' cents ' + (c < 0 ? 'low' : 'high')); } else t += done < f.length && cur * RATE / HOP > done ? 'still listening' : q && q.v < top * .05 ? 'quiet here' : 'no clear note here';
      if (at.dataset.t === t + s) return; at.dataset.t = t + s; at.textContent = t; if (s) at.appendChild(el('small', '', s)); all.setAttribute('aria-valuemin', 0); all.setAttribute('aria-valuemax', secs(d.length / RATE)); all.setAttribute('aria-valuenow', secs(cur)); all.setAttribute('aria-valuetext', t + s);
    }
    async function load(data, n, r, short) {
      quiet(); const me = ++job; d = data; name = n; ref = r; cut = short; cur = 0; said = ''; top = .02; peak = 0; tops = []; notes.textContent = ''; f = []; done = 0; const N = Math.ceil(d.length / HOP), buf = new Float32Array(2048);
      for (let k = 0; k < N; k++) { let v = 0, a = k * HOP; for (let i = a; i < a + HOP && i < d.length; i += 2) v = Math.max(v, Math.abs(d[i])); f.push({ v, m: 0 }); if (v > top) { top = v; peak = k; } } view(); about.textContent = 'Listening for notes…'; await new Promise((ok) => setTimeout(ok, 30));
      let t0 = performance.now(), i = 0;
      for (let k = 0; k < N; k++) {
        if (f[k].v > top * .05) { const a = Math.max(0, Math.min(d.length - 2048, k * HOP + HOP / 2 - 1024)); if (d.length >= 2048) { buf.set(d.subarray(a, a + 2048)); const q = SonicMic.tune(buf, RATE, 62, 2100); if (q && q.clarity > .85) f[k].m = midi(q.hz); } }
        done = k; if (performance.now() - t0 > 24) { await new Promise((ok) => setTimeout(ok, 0)); if (me !== job) return; t0 = performance.now(); }
      }
      done = N; const near2 = (a, b) => a && b && Math.abs(a - b) < 1; for (i = 0; i < N; i++) if (f[i].m && !near2(f[i].m, (f[i - 1] || {}).m) && !near2(f[i].m, (f[i + 1] || {}).m)) f[i].m = 0;   // one stray reading isn't a note
      const ms = f.filter((q) => q.m).map((q) => q.m); lo = ms.length ? Math.floor(Math.min.apply(null, ms)) - 1 : 57; hi = ms.length ? Math.ceil(Math.max.apply(null, ms)) + 1 : 69; while (hi - lo < 8) { hi++; if (hi - lo < 8) lo--; } count(); view();
    }
    function count() {   // how long each note lasts altogether, and where it goes on longest
      const by = {}; let run = null; f.forEach((q, k) => { const m = q.m ? Math.round(q.m) : 0; if (run && run.m === m) run.n++; else run = m ? { m, k, n: 1 } : null; if (!m) return; const b = by[m] = by[m] || { m, n: 0, best: run }; b.n++; if (run.n > b.best.n) b.best = run; });
      const list = Object.values(by).filter((b) => b.n * HOP / RATE >= .08).sort((a, b) => b.n - a.n).slice(0, 6), len = secs(d.length / RATE) + ' seconds'; notes.textContent = '';
      about.textContent = (cut ? 'The first ' + LONG + ' seconds. ' : name + ', ' + len + '. ') + (list.length ? 'These notes last longest. Tap one to hear where it is.' : 'There are no clear notes in this one. Claps, drums and speech often have none, and neither do lots of notes at once.');
      list.forEach((b) => { const x = el('button', '', nm(b.m)); x.style.setProperty('--c', COL[b.m % 12]); x.appendChild(el('small', '', secs(b.n * HOP / RATE) + ' s')); x.setAttribute('aria-label', 'Hear ' + nm(b.m)); x.onclick = () => { cur = b.best.k * HOP / RATE; tell(); hear(Math.max(.3, Math.min(2, b.best.n * HOP / RATE))); }; notes.appendChild(x); });
    }
    function hear(len) {
      if (o.before) o.before(); quiet(); const c = o.ctx(), s = c.createBufferSource(), g = c.createGain(), b = c.createBuffer(1, d.length, RATE), end = d.length / RATE; b.getChannelData(0).set(d); if (cur > end - .05) cur = 0; g.gain.value = Math.min(4, .7 / top); s.buffer = b; s.connect(g); g.connect(o.out()); const me = playing = { s, t: c.currentTime + .03, from: cur, back: len ? cur : 0 }; s.start(me.t, cur, len || end - cur); s.onended = () => { g.disconnect(); if (playing === me) { playing = null; cur = me.back; view(); } }; view();
    }
    function quiet() { const p = playing; playing = null; if (p) try { p.s.stop(); } catch (e) {} view(); }
    play.onclick = () => playing ? quiet() : hear(); loudB.onclick = () => { quiet(); cur = (peak + .5) * HOP / RATE; tell(); };
    rec.onclick = () => { quiet(); o.record(); };
    file.onchange = async () => {
      const x = file.files[0]; file.value = ''; if (!x) return; quiet(); job++; if (x.size > 25 * 1048576) return empty('That file is too big. Up to 25 MB works.'); empty('Opening ' + x.name + '…');
      try { const O = window.OfflineAudioContext || window.webkitOfflineAudioContext, b = await new O(1, 1, RATE).decodeAudioData(await x.arrayBuffer()), n = Math.min(b.length, LONG * RATE), m = new Float32Array(n); for (let c = 0; c < b.numberOfChannels; c++) { const q = b.getChannelData(c); for (let i = 0; i < n; i++) m[i] += q[i] / b.numberOfChannels; } if (n < 800) throw 0; pick.value = ''; load(m, x.name.replace(/\.[^.]+$/, '').slice(0, 40), null, b.length > n); }
      catch (e) { empty('That file would not open. Try an MP3, M4A or WAV.'); }
    };
    send.onclick = async () => { quiet(); let r = ref, n = name.slice(0, 14); if (!r) { const a = d.length / RATE > C.MAX ? Math.round(cur * RATE) : 0, x = await C.add(d.slice(a, a + C.MAX * RATE), RATE, n); r = x.ref; } o.send(r, n); };
    async function list(now) { const a = await C.list(); pick.textContent = ''; pick.add(new Option(a.length ? 'Pick one' : 'None yet', '')); a.forEach((x) => pick.add(new Option(x.name + ', ' + secs(C.secs(x.ref)) + ' s', x.ref))); pick.value = now || ref || ''; if (pick.selectedIndex < 0) pick.value = ''; view(); }
    async function show(r, n) { if (!(await C.load(r))) return empty('That recording isn’t on this device any more.'); await list(r); load(C._pcm(r).slice(), n || 'Recording', r, false); }
    pick.onchange = () => { if (pick.value) show(pick.value, pick.selectedOptions[0].textContent.replace(/, [\d.]+ s$/, '')); };
    const go = (p) => { if (!d) return; quiet(); cur = Math.max(0, Math.min(.9999, p.x / p.w)) * d.length / RATE; tell(); }; o.touch(all, { down: (p) => { go(p); return p; }, move: go });
    all.onkeydown = (e) => { const s = { ArrowLeft: -.02, ArrowRight: .02, PageUp: .5, PageDown: -.5 }[e.key]; if (!s || !d) return; e.preventDefault(); quiet(); cur = Math.max(0, Math.min(d.length / RATE - .01, cur + s)); tell(); };
    o.canvas(all, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h); if (!d) { c.fillStyle = '#cbd5e1'; c.textAlign = 'center'; c.font = '600 16px system-ui,sans-serif'; const L = ['']; said.split(' ').forEach((x) => { const l = L[L.length - 1]; if (l && c.measureText(l + ' ' + x).width > w - 50) L.push(x); else L[L.length - 1] = l ? l + ' ' + x : x; }); L.forEach((x, i) => c.fillText(x, w / 2, h / 2 + (i - L.length / 2) * 22 + 12)); return; }
      if (playing) { cur = Math.min(d.length / RATE, playing.from + Math.max(0, o.ctx().currentTime - playing.t)); tell(); }
      const H = h * .4, mid = H / 2, bars = Math.floor(w / 3), y0 = H + 10, y1 = h - 8, Y = (m) => y1 - (m - lo) / (hi - lo) * (y1 - y0), each = hi - lo <= 13; let low = 1e9; if (tops.length !== bars) { tops = []; for (let k = 0; k < bars; k++) { let v = 0; const a = Math.floor(k * d.length / bars), z = (k + 1) * d.length / bars, by = Math.max(1, Math.floor((z - a) / 80)); for (let i = a; i < z; i += by) v = Math.max(v, Math.abs(d[i])); tops.push(v); } }
      const px = w * cur * RATE / d.length; tops.forEach((v, k) => { const y = Math.max(1, v / top * (mid - 6)), q = f[Math.min(f.length - 1, Math.floor((k + .5) / bars * f.length))]; c.fillStyle = q && q.m ? COL[Math.round(q.m) % 12] : '#64748b'; c.fillRect(k * 3, mid - y, 2, y * 2); });
      c.font = '600 12px system-ui,sans-serif'; c.textAlign = 'left'; for (let m = Math.ceil(lo); m <= hi; m++) { const main = each ? !/♯/.test(NOTE[m % 12]) : m % 12 === 0 || (hi - lo < 26 && m % 12 === 7); c.fillStyle = main ? '#1e2937' : '#10161f'; c.fillRect(0, Y(m) - .5, w, 1); if (main && low - Y(m) > 14 && Y(m) < y1 - 4) { low = Y(m); c.fillStyle = '#94a3b8'; c.fillText(nm(m), 6, Y(m) - 5); } }
      f.forEach((q, k) => { if (!q.m) return; c.fillStyle = COL[Math.round(q.m) % 12]; c.fillRect(k / f.length * w, Y(q.m) - 3, Math.max(3, w / f.length + 1), 6); });
      if (done < f.length) { c.fillStyle = 'rgba(250,204,21,.6)'; c.fillRect(0, H + 2, w * done / f.length, 3); } c.fillStyle = '#fff'; c.fillRect(px - 1, 0, 2, h);
    });
    o.canvas(near, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h); if (!d) return; const q = here(), per = q && q.m ? RATE / (440 * Math.pow(2, (q.m - 69) / 12)) : 0, len = per ? per * 4 : 640; let a = Math.max(0, Math.min(d.length - len - 2, Math.round(cur * RATE - len / 2))), k; for (k = a; k < a + (per || 200) && k < d.length - len - 2; k++) if (d[k] <= 0 && d[k + 1] > 0) { a = k; break; } let m = .02; for (k = a; k < a + len; k++) m = Math.max(m, Math.abs(d[Math.floor(k)] || 0));
      c.fillStyle = '#1e2937'; c.fillRect(0, h / 2, w, 1); c.strokeStyle = q && q.m ? COL[Math.round(q.m) % 12] : '#94a3b8'; c.lineWidth = 2.5; c.lineJoin = 'round'; c.beginPath(); for (let x = 0; x <= w; x++) { const p = a + x / w * len, i = Math.floor(p), g = p - i; c.lineTo(x, h / 2 - ((d[i] || 0) * (1 - g) + (d[i + 1] || 0) * g) / m * h * .42); } c.stroke(); c.fillStyle = '#94a3b8'; c.font = '600 12px system-ui,sans-serif'; c.textAlign = 'left'; c.fillText('Close up', 8, 16);
    });
    empty(); list();
    return { show, quiet, list, has: () => !!d };
  };
})();

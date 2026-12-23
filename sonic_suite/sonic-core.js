/* ============================================================
   Sonic Suite — shared runtime (sonic-core.js)
   Audio start-up, the session clock, the looper, the playhead,
   loop links. A synth supplies only its sounds and its screen.

   const core = SonicCore.create({
     id: 'air-drum', accent: '#f97316',
     voices: [{ name: '808', color: '#f97316' }, ...],   // a layer is played by one voice
     bpm: 100, bars: 2,
     play(voice, ev, time) {},        // schedule a sound; ev = { step, a, b }  (a, b: 0..255)
     onPlayed(voice, ev, color) {},   // the moment a looped event sounds (for visuals)
     evRow(ev) { return 0..1 },       // height of the event in the loop view
     params: { get() { return { key: '2' } }, set(p) {} },   // synth settings carried in links
     shareText() { return 'Add a layer!' },
     onStep(abs, time) {},    // every 16th note while playing, before the loop's own notes (a backing band)
     midi(voice, ev, abs) { return [{ n, len, v, drum }] },   // an event as notes, for GarageBand (n: midi note, or a
                              // SonicExport.DRUM name with drum: true; len in steps; v 0..1; p: its own General MIDI sound)
     midiPrograms: [0, 11],   // General MIDI sound for each voice (0-based)
     midiExtra(steps) { return [tracks] }, midiSteps() { return 192 },   // a band's own tracks and full length
     mount: { looper: el, settings: el }  // where the looper panel and tempo controls go
   });
   core.hit({ a, b }, ago)   // call when the player makes a sound; records it if recording (ago: seconds late,
                             // or minus the seconds until it sounds, for notes a page schedules from onStep)
   core.voice           // current voice index (set it when the player switches)
   ============================================================ */
(function () {
  'use strict';
  var SPB = 16;
  // The Sonic card helper (short links need a card code) sits next to this file.
  var cardReady = new Promise(function (resolve) {
    if (window.SonicCard) return resolve(window.SonicCard);
    var me = document.currentScript, sc = document.createElement('script');
    sc.src = (me && me.src ? me.src.replace(/[^\/]*$/, '') : '') + 'sonic-card.js';
    sc.onload = function () { resolve(window.SonicCard || null); };
    sc.onerror = function () { resolve(null); };
    document.head.appendChild(sc);
  });
  if (!window.SonicExport) {   // and so does the GarageBand export
    var sx = document.createElement('script'), here = document.currentScript;
    sx.src = (here && here.src ? here.src.replace(/[^\/]*$/, '') : '') + 'sonic-export.js'; document.head.appendChild(sx);
  }
  var CSS = '' +
    '.sc-looperBtns{display:flex;flex-wrap:wrap;gap:8px}' +
    '.sc-btn{font:inherit;cursor:pointer;border-radius:12px;padding:10px 14px;font-weight:700;font-size:14px;color:#f1f5f9;background:#1f2430;border:1px solid rgba(203,213,225,.16);touch-action:manipulation}' +
    '.sc-btn:active{transform:scale(.97)}.sc-btn:disabled{opacity:.45}' +
    '.sc-rec{background:#f43f5e;border-color:transparent}.sc-rec.armed{animation:scblink .5s steps(2) infinite}.sc-rec.rolling{background:#be123c;box-shadow:0 0 0 3px rgba(244,63,94,.35)}' +
    '.sc-play{background:#059669;border-color:transparent}.sc-share{background:#2563eb;border-color:transparent}' +
    '@keyframes scblink{50%{opacity:.55}}' +
    '.sc-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}' +
    '.sc-beat{display:flex;gap:6px;align-items:center}.sc-beat span:not(.sc-bar){width:12px;height:12px;border-radius:99px;background:#1f2937}' +
    '.sc-beat span.on{background:var(--sc-accent);box-shadow:0 0 10px var(--sc-accent)}.sc-beat span.on.down{background:#fde68a;box-shadow:0 0 12px #fde68a}' +
    '.sc-bar{font:700 13px ui-monospace,Menlo,monospace;color:#fde68a;min-width:54px}' +
    '.sc-canvas{width:100%;height:100px;display:block;border-radius:12px;background:#07090e;border:1px solid rgba(203,213,225,.16)}' +
    '.sc-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:8px}' +
    '.sc-layers{display:flex;flex-wrap:wrap;gap:6px}' +
    '.sc-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:999px;background:#1f2430;border:1px solid rgba(203,213,225,.16);font-size:12px;font-weight:600;color:#f1f5f9}' +
    '.sc-chip .dot{width:9px;height:9px;border-radius:99px}.sc-chip.muted{opacity:.45;text-decoration:line-through}' +
    '.sc-chip button{font:inherit;padding:2px 8px;font-size:11px;border-radius:99px;background:#2a3140;color:#f1f5f9;border:1px solid rgba(203,213,225,.16)}' +
    '.sc-status{font:12px ui-monospace,Menlo,monospace;color:#94a3b8}' +
    '.sc-ctl{display:flex;align-items:center;gap:6px;font-size:12px;color:#94a3b8;background:#1f2430;border:1px solid rgba(203,213,225,.16);border-radius:10px;padding:6px 8px}' +
    '.sc-ctl select{background:transparent;color:#f1f5f9;border:0;font-size:13px;font-weight:600}.sc-ctl select option{background:#111827}' +
    '.sc-sheet{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center;z-index:70;padding:16px}.sc-sheet-card{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.16);border-radius:18px;padding:16px;width:100%;max-width:420px;display:flex;flex-direction:column;gap:10px}.sc-sheet-url{font:12px ui-monospace,Menlo,monospace;color:#94a3b8;word-break:break-all}.sc-sheet-btns{display:flex;gap:8px}.sc-sheet-btns .sc-btn{flex:1}' +
      '.sc-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.16);padding:10px 16px;border-radius:12px;font-size:13px;opacity:0;transition:opacity .25s;pointer-events:none;z-index:60}.sc-toast.show{opacity:1}' +
    '@media (max-width:560px){.sc-canvas{height:84px}.sc-looperBtns{display:grid;grid-template-columns:repeat(3,1fr);width:100%}.sc-looperBtns .sc-btn{padding:10px 6px}}';

  function h(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  function b64url(u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64url(str) { var s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); var u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

  function makeImpulse(ctx, seconds, decay) {
    var len = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (var ch = 0; ch < 2; ch++) { var d = buf.getChannelData(ch); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
    return buf;
  }

  function create(o) {
    if (!document.getElementById('sc-core-style')) { var st = document.createElement('style'); st.id = 'sc-core-style'; st.textContent = CSS; document.head.appendChild(st); }
    document.documentElement.style.setProperty('--sc-accent', o.accent || '#a78bfa');

    var S = { bpm: o.bpm || 90, bars: o.bars || 2, click: false };
    var layers = [], recLayer = null, recStart = 0, recEnd = 0, playing = false, armed = false;
    var absStep = 0, nextT = 0, timer = null, vq = [], lastBeat = null, hashTimer = null;
    var ctx = null, master = null, out = null, comp = null, delay = null, noise = null;
    var core = { voice: 0, spec: o };
    // Looped sounds go through these two page-wide names, so the tape deck (sonic-tape.js) can record and replay them.
    window.sonicPlay = function (voice, a, b, step, abs, t) { o.play(voice, { step: step, a: a, b: b }, t, abs); };
    window.sonicStep = function (abs, t) { o.onStep(abs, t); };

    function total() { return S.bars * SPB; }
    function stepDur() { return 60 / S.bpm / 4; }
    function stepOf(a) { var t = total(); return ((a % t) + t) % t; }

    // ---------- audio ----------
    document.addEventListener('visibilitychange', function () { if (!document.hidden && ctx && ctx.state !== 'running') { try { var pr = ctx.resume(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {} } });
    function initAudio() {
      // iOS reports 'interrupted' after a call, Siri or a lock; resume from anything but 'running'.
      if (ctx) { if (ctx.state !== 'running') { try { var pr = ctx.resume(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {} } return ctx; }
      try { if (navigator.audioSession) navigator.audioSession.type = navigator.audioSession.type === 'play-and-record' ? 'play-and-record' : 'playback'; } catch (e) {}
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (!navigator.audioSession) {   // iOS 15-16: a playing <audio> lets sound through the silent switch
        try { var a = document.createElement('audio'); a.loop = true; a.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAAAA'; a.play().catch(function () {}); } catch (e) {}
      }
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
      master = ctx.createGain(); master.gain.value = 0.9;
      out = ctx.createGain();
      var rev = ctx.createConvolver(); rev.buffer = makeImpulse(ctx, o.reverbSeconds || 2.6, 2.6);
      var revGain = ctx.createGain(); revGain.gain.value = o.reverb != null ? o.reverb : 0.25;
      delay = ctx.createDelay(2); delay.delayTime.value = stepDur() * 3;
      var fb = ctx.createGain(); fb.gain.value = 0.25;
      var dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2200;
      var dGain = ctx.createGain(); dGain.gain.value = o.echo != null ? o.echo : 0.12;
      out.connect(comp);
      out.connect(rev); rev.connect(revGain); revGain.connect(comp);
      out.connect(delay); delay.connect(dlp); dlp.connect(fb); fb.connect(delay); dlp.connect(dGain); dGain.connect(comp);
      comp.connect(master); master.connect(ctx.destination);
      window.audioCtx = ctx; window.masterGain = master;   // for TrackDeck and clips
      return ctx;
    }
    function noiseBuffer() {
      if (noise) return noise;
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      var d = noise.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return noise;
    }
    function click(t, down) {
      var osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = down ? 1760 : 1175;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(down ? 0.14 : 0.08, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      osc.connect(g); g.connect(comp); osc.start(t); osc.stop(t + 0.06);
    }

    // ---------- transport ----------
    function start(countIn, at) {   // at: the exact moment for step 0, a little ahead
      initAudio();
      absStep = countIn ? -SPB : 0; nextT = at > ctx.currentTime - 0.2 ? at : ctx.currentTime + 0.08; playing = true;
      clearInterval(timer); timer = setInterval(sched, 25); sched(); sync();
    }
    function stop() {
      playing = false; clearInterval(timer); timer = null;
      if (recLayer) finishRec(false);
      armed = false; vq.length = 0; lastBeat = null; sync(); beat(null);
    }
    function sched() {
      if (!playing) return;
      // Throttled timers (background tab) leave nextT behind: skip ahead in phase instead of firing a burst.
      if (nextT < ctx.currentTime - 0.25) { var miss = Math.ceil((ctx.currentTime - nextT) / stepDur()); absStep += miss; nextT += miss * stepDur(); }
      while (nextT < ctx.currentTime + 0.12) { step(absStep, nextT); nextT += stepDur(); absStep++; }
    }
    function step(a, t) {
      var countIn = a < 0, s = stepOf(a);
      if ((S.click || countIn || recLayer) && s % 4 === 0) click(t, s % SPB === 0);
      if (armed && a === 0 && !recLayer) beginRec(0);   // before onStep, which may play and record notes of its own
      if (o.onStep) window.sonicStep(a, t);
      if (!countIn) {
        var all = recLayer ? layers.concat([recLayer]) : layers;
        all.forEach(function (L) {
          if (L.muted) return;
          L.events.forEach(function (ev) {
            if (ev.step !== s || ev.skip === a) return;
            window.sonicPlay(L.voice, ev.a, ev.b, ev.step, a, t);
            vq.push({ t: t, voice: L.voice, ev: ev, color: L.color });
          });
        });
      }
      if (recLayer && a === recEnd + 1) finishRec(true);
      vq.push({ t: t, beat: a });
    }
    function nowAbs() { return playing && ctx ? absStep - (nextT - ctx.currentTime) / stepDur() : null; }

    function vname(i) { return o.voices[i].name.replace(/^[^A-Za-z0-9]+/, ''); }
    function beginRec(a) {
      armed = false;
      recLayer = { voice: core.voice, color: o.voices[core.voice].color, muted: false, events: [] };
      recStart = a; recEnd = a + total();
      status('Recording ' + S.bars + ' bars of ' + vname(core.voice) + '…'); sync();
    }
    function finishRec(keep) {
      var L = recLayer; recLayer = null;
      if (keep && L && L.events.length) { L.events.forEach(function (e) { delete e.skip; }); layers.push(L); status('Layer ' + layers.length + ' added. Tap Overdub to add another.'); }
      else if (keep) status('Nothing played that time. Tap Overdub and play along.');
      sync(); renderLayers(); saveHash();
    }

    // ago: seconds since the sound really started (detection delay), so slow inputs still land on the beat.
    // Returns the stored event (callers may update e.b later, e.g. a note's length), or null.
    core.hit = function (ev, ago) {
      initAudio();
      var taped = window.SonicTape && window.SonicTape.live ? window.SonicTape.live(ev, ago || 0) : null;
      return loopHit(ev, ago, taped) || taped;
    };
    function loopHit(ev, ago, taped) {
      if (!recLayer) return null;
      var q = Math.round(nowAbs() - (ago || 0) / stepDur());
      if (q < recStart || q > recEnd || (ago < 0 && q === recEnd)) return null;   // ago < 0: a note scheduled ahead, so it is never late for the loop's end
      var e = { step: stepOf(q), a: ev.a & 255, b: (ev.b == null ? 24 : ev.b) & 255, skip: q };
      if (taped) taped.twin = e;   // both are recording: the page's later changes reach both
      for (var i = 0; i < recLayer.events.length; i++) {
        var x = recLayer.events[i];
        if (x.step === e.step && x.a === e.a) { x.b = Math.max(x.b, e.b); if (taped) taped.twin = x; return taped || x; }
      }
      recLayer.events.push(e);
      return taped || e;
    }

    // ---------- UI ----------
    var E = {};
    var looper = h('<div>' +
      '<div class="sc-top"><div class="sc-looperBtns">' +
      '<button class="sc-btn sc-rec" type="button">● Record</button>' +
      '<button class="sc-btn sc-play" type="button">▶ Play</button>' +
      '<button class="sc-btn sc-share" type="button">🔗 Send loop</button>' +
      '<button class="sc-btn sc-midi" type="button">🎼 GarageBand</button>' +
      '<button class="sc-btn sc-undo" type="button">↶ Undo</button>' +
      '<button class="sc-btn sc-clear" type="button">✕ Clear</button>' +
      '</div><div class="sc-beat"><span class="sc-bar">1.1</span><span></span><span></span><span></span><span></span></div></div>' +
      '<canvas class="sc-canvas"></canvas>' +
      '<div class="sc-foot"><div class="sc-layers"></div><span class="sc-status"></span></div></div>');
    var settings = h('<div style="display:contents">' +
      '<label class="sc-ctl">BPM <input class="sc-bpm" id="bpmSlider" type="range" min="60" max="160" /> <b class="sc-bpmv"></b></label>' +
      '<label class="sc-ctl">Loop <select class="sc-bars"><option value="1">1 bar</option><option value="2">2 bars</option><option value="4">4 bars</option></select></label>' +
      '<label class="sc-ctl"><input class="sc-click" type="checkbox" /> Click</label></div>');
    o.mount.looper.appendChild(looper);
    (o.mount.settings || o.mount.looper).appendChild(settings);
    ['rec', 'play', 'share', 'midi', 'undo', 'clear', 'layers', 'status', 'canvas', 'bpm', 'bpmv', 'bars', 'click'].forEach(function (k) {
      E[k] = looper.querySelector('.sc-' + k) || settings.querySelector('.sc-' + k);
    });
    E.dots = looper.querySelectorAll('.sc-beat span:not(.sc-bar)'); E.barText = looper.querySelector('.sc-bar');
    var toastEl = h('<div class="sc-toast"></div>'); document.body.appendChild(toastEl);
    var toastT = null;
    function toast(m) { toastEl.textContent = m; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('show'); }, 2200); }
    function status(m) { E.status.textContent = m; }

    function sync() {
      E.rec.classList.toggle('armed', armed); E.rec.classList.toggle('rolling', !!recLayer);
      E.rec.textContent = recLayer ? '■ Recording…' : armed ? 'Count-in…' : (layers.length ? '● Overdub' : '● Record');
      E.play.textContent = playing ? '■ Stop' : '▶ Play';
      E.undo.disabled = !layers.length && !recLayer;
    }
    function renderLayers() {
      E.layers.innerHTML = '';
      layers.forEach(function (L, i) {
        var c = h('<span class="sc-chip' + (L.muted ? ' muted' : '') + '"><span class="dot" style="background:' + L.color + '"></span>' + (i + 1) + '. ' + vname(L.voice) +
          ' <button type="button">' + (L.muted ? 'Unmute' : 'Mute') + '</button><button type="button">✕</button></span>');
        var bs = c.querySelectorAll('button');
        bs[0].onclick = function () { L.muted = !L.muted; renderLayers(); saveHash(); };
        bs[1].onclick = function () { layers.splice(i, 1); renderLayers(); sync(); saveHash(); };
        E.layers.appendChild(c);
      });
    }
    function syncControls() { E.bpm.value = String(S.bpm); E.bpmv.textContent = S.bpm; E.bars.value = String(S.bars); }

    function beat(a) {
      if (a == null) { E.dots.forEach(function (l) { l.classList.remove('on', 'down'); }); E.barText.textContent = '1.1'; return; }
      var s = stepOf(a), b = Math.floor((s % SPB) / 4);
      E.dots.forEach(function (l, i) { l.classList.toggle('on', i === b); l.classList.toggle('down', i === b && b === 0); });
      E.barText.textContent = a < 0 ? 'in ' + (4 - b) : (Math.floor(s / SPB) + 1) + '.' + (b + 1);
    }
    var cv = E.canvas, cx = cv.getContext('2d');
    function drawLoop() {
      var dpr = window.devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
      if (!w) return;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
      cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, w, hh);
      var T = total(), sw = w / T;
      for (var s = 0; s <= T; s++) { cx.fillStyle = s % SPB === 0 ? 'rgba(253,230,138,.35)' : s % 4 === 0 ? 'rgba(148,163,184,.22)' : 'rgba(148,163,184,.07)'; cx.fillRect(Math.round(s * sw), 0, 1, hh); }
      var all = recLayer ? layers.concat([recLayer]) : layers;
      all.forEach(function (L) {
        cx.fillStyle = L.color;
        L.events.forEach(function (ev) {
          cx.globalAlpha = L.muted ? 0.2 : 0.9;
          var y = hh - 8 - Math.max(0, Math.min(1, o.evRow(ev))) * (hh - 16);
          cx.beginPath(); cx.arc(ev.step * sw + sw / 2, y, Math.max(2.5, Math.min(5, sw * 0.4)), 0, Math.PI * 2); cx.fill();
        });
      });
      cx.globalAlpha = 1;
      var a = nowAbs();
      if (a != null) {
        if (a < 0 && armed) { cx.fillStyle = 'rgba(244,63,94,.18)'; cx.fillRect(0, 0, w, hh); cx.fillStyle = '#fecdd3'; cx.font = '700 22px system-ui'; cx.textAlign = 'center'; cx.fillText(String(Math.ceil(-a / 4)), w / 2, hh / 2 + 8); }
        else { var x = ((((a < 0 ? 0 : a) % T) + T) % T) * sw; cx.fillStyle = recLayer ? '#f43f5e' : '#fde68a'; cx.fillRect(x - 1, 0, 2, hh); if (recLayer) { cx.fillStyle = 'rgba(244,63,94,.10)'; cx.fillRect(0, 0, x, hh); } }
      }
    }
    function frame() {
      if (ctx) {
        var now = ctx.currentTime;
        while (vq.length && vq[0].t <= now) {
          var v = vq.shift();
          if (v.beat != null) { if (v.beat !== lastBeat) { lastBeat = v.beat; beat(v.beat); } }
          else if (o.onPlayed) o.onPlayed(v.voice, v.ev, v.color);
        }
      }
      drawLoop(); requestAnimationFrame(frame);
    }

    // ---------- links ----------
    function encode() {
      var outB = [];
      layers.slice(0, 8).forEach(function (L) {
        var evs = L.events.slice(0, 255);
        outB.push((L.voice & 7) | (L.muted ? 8 : 0), evs.length);
        evs.forEach(function (e) { outB.push(e.step & 127, e.a & 255, e.b & 255); });
      });
      return b64url(new Uint8Array(outB));
    }
    function decode(str) {
      var u = unb64url(str), res = [], i = 0;
      while (i + 1 < u.length) {
        var voice = u[i] & 7, muted = !!(u[i] & 8), n = u[i + 1]; i += 2;
        if (voice >= o.voices.length) { i += 3 * n; continue; }   // skip a layer this page can't play, keep the rest
        var evs = [];
        for (var k = 0; k < n && i + 2 < u.length; k++, i += 3) evs.push({ step: u[i] % 64, a: u[i + 1], b: u[i + 2] });
        res.push({ voice: voice, muted: muted, color: o.voices[voice].color, events: evs });
      }
      return res;
    }
    function params() {
      var p = new URLSearchParams(); p.set('v', '1');
      var extra = o.params ? o.params.get() : {};
      Object.keys(extra).forEach(function (k) { p.set(k, String(extra[k])); });
      p.set('bpm', String(S.bpm)); p.set('bars', String(S.bars));
      if (layers.length) p.set('loop', encode());
      return p.toString();
    }
    function saveHash() { clearTimeout(hashTimer); hashTimer = setTimeout(function () { try { history.replaceState(null, '', '#' + params()); } catch (e) {} }, 150); }
    function loadHash() {
      var hs = location.hash.replace(/^#/, ''); if (!hs) return false;
      var p = new URLSearchParams(hs); if (p.get('v') !== '1') return false;
      var bpm = Number(p.get('bpm')); if (bpm >= 60 && bpm <= 160) S.bpm = bpm;
      var bars = Number(p.get('bars')); if (bars === 1 || bars === 2 || bars === 4) S.bars = bars;
      if (o.params) o.params.set(p);
      try { layers = p.get('loop') ? decode(p.get('loop')) : []; } catch (e) { layers = []; }
      layers.forEach(function (L) { L.events = L.events.filter(function (e) { return e.step < total(); }); });
      return true;
    }
    // Long links (e.g. a recorded sound in the hash) are stored on the suite's server and
    // shared as a short /t/<id> link. No server (opened as a file, or another host) = the long link.
    var SHORTEN_OVER = 1500;
    // Resolves to a short URL, 'card' (the server wants a Sonic card code first) or null.
    function shorten(hash) {
      if (!window.fetch || !/^https?:$/.test(location.protocol)) return Promise.resolve(null);
      var file = location.pathname.split('/').pop() || 'index.html';
      var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
      return cardReady.then(function (card) {
        var headers = Object.assign({ 'Content-Type': 'application/json' }, card ? card.auth() : {});
        return fetch('/api/tapes', { method: 'POST', headers: headers, body: JSON.stringify({ kind: 'link', synth: file, hash: hash }), signal: ctl ? ctl.signal : undefined })
          .then(function (r) {
            clearTimeout(timer);
            if (r.status === 401 && card) { card.forget(); return 'card'; }
            return r.ok ? r.json() : null;
          })
          .then(function (j) {
            if (j === 'card') return j;
            if (!j || !j.url) return null;
            if (card) card.remember(j, file);   // delete tokens stay on this phone ("delete my links")
            return j.url;
          });
      }).catch(function () { clearTimeout(timer); return null; });
    }
    function share() {
      clearTimeout(hashTimer);
      var hash = params(); try { history.replaceState(null, '', '#' + hash); } catch (e) {}
      var url = location.href, text = o.shareText ? o.shareText(layers.length) : 'Add a layer!';
      if (url.length <= SHORTEN_OVER) { offer(url, text, true); return; }
      E.share.disabled = true; status('Making a short link…');
      function done(short) {
        E.share.disabled = false; status(short ? 'Short link ready.' : 'Sending the full link (it is long).');
        offer(short || url, text, false);
      }
      shorten(hash).then(function (short) {
        if (short !== 'card') return done(short);
        status('Short links need a Sonic card.');
        window.SonicCard.ask('This loop makes a long link. To send a short one, type the code printed on your Sonic card (once per phone). Or send the long link: it works too.')
          .then(function (ok) { return ok ? shorten(hash) : null; })
          .then(function (short2) { done(short2 === 'card' ? null : short2); });
      });
    }
    function offer(url, text, fresh) {
      if (navigator.share) {
        navigator.share({ title: document.title, text: text, url: url }).catch(function (e) {
          if (e && e.name === 'AbortError') return;
          if (!fresh) sheet(url, text); else copy(url);   // the wait used up the tap: ask for a fresh one
        });
        return;
      }
      if (fresh) copy(url); else sheet(url, text);
    }
    function sheet(url, text) {
      var el = h('<div class="sc-sheet"><div class="sc-sheet-card"><b>Your link is ready</b><div class="sc-sheet-url"></div><div class="sc-sheet-btns"><button type="button" class="sc-btn sc-share">Share</button><button type="button" class="sc-btn">Copy</button><button type="button" class="sc-btn">Close</button></div></div></div>');
      el.querySelector('.sc-sheet-url').textContent = url;
      var b = el.querySelectorAll('button');
      if (!navigator.share) b[0].style.display = 'none';
      b[0].onclick = function () { navigator.share({ title: document.title, text: text, url: url }).catch(function () {}); el.remove(); };
      b[1].onclick = function () { copy(url); el.remove(); };
      b[2].onclick = function () { el.remove(); };
      document.body.appendChild(el);
    }
    function copy(url) {
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Link copied — paste it in a message'); }, function () { prompt('Copy this link:', url); });
      else prompt('Copy this link:', url);
    }

    // ---------- wiring ----------
    E.rec.onclick = function () {
      initAudio();
      if (recLayer) { finishRec(true); return; }
      if (armed) { armed = false; if (!layers.length) stop(); sync(); return; }
      if (layers.length >= 8) { status('A loop holds 8 layers. Undo one to add another.'); return; }   // the link format keeps 8
      if (!playing) { armed = true; start(true); status('Count-in: 4 clicks, then play!'); }
      else beginRec(Math.round(nowAbs()));
      sync();
    };
    E.play.onclick = function () { if (playing) stop(); else { start(false); status(layers.length ? 'Looping. Tap Overdub to add a layer.' : 'Playing. Tap Record to capture a loop.'); } };
    E.undo.onclick = function () { if (recLayer) recLayer = null; else layers.pop(); renderLayers(); sync(); saveHash(); status('Removed the last layer.'); };
    E.clear.onclick = function () { if (layers.length && !confirm('Clear every layer?')) return; recLayer = null; layers = []; renderLayers(); sync(); saveHash(); status('Cleared. Tap Record to start fresh.'); };
    E.share.onclick = share;
    if (!o.midi) E.midi.style.display = 'none';
    // The loop as a General MIDI file: one track per layer, muted layers left out.
    core.midiSong = function () {
      var T = total(), len = Math.max(T, o.midiSteps ? o.midiSteps() : 0), tracks = o.midiExtra ? o.midiExtra(Math.ceil(len / T) * T) : [];
      len = Math.ceil(len / T) * T;
      layers.forEach(function (L, i) {
        if (L.muted) return;
        var mels = {}, first = (o.midiPrograms || [])[L.voice] || 0, mel = function (p) { return mels[p] || (mels[p] = { name: (i + 1) + ' ' + vname(L.voice), program: p, notes: [] }); }, dr = { name: (i + 1) + ' ' + vname(L.voice) + ' drums', drum: true, notes: [] };
        for (var off = 0; off < len; off += T) L.events.forEach(function (ev) {
          o.midi(L.voice, ev, off + ev.step).forEach(function (x) {
            var n = x.drum ? window.SonicExport.DRUM[x.n] : x.n;
            if (n != null) (x.drum ? dr : mel(x.p == null ? first : x.p)).notes.push({ at: off + ev.step + (x.late || 0), len: x.len || 1, n: n, v: x.v });
          });
        });
        Object.keys(mels).forEach(function (p) { tracks.push(mels[p]); }); tracks.push(dr);
      });
      return { bpm: S.bpm, tracks: tracks };
    };
    E.midi.onclick = function () {
      if (!window.SonicExport) { toast('Still loading. Try again in a second.'); return; }
      if (!layers.length) { status('Record a loop first, then send it to GarageBand.'); return; }
      window.SonicExport.saveMidi(core.midiSong(), 'sonic-' + (o.id || 'loop') + '-' + S.bpm + 'bpm.mid').then(function (r) { if (r !== 'cancelled') status('Notes saved for GarageBand at ' + S.bpm + ' BPM.'); });
    };
    E.bpm.oninput = function () { S.bpm = Number(E.bpm.value); E.bpmv.textContent = S.bpm; if (delay) delay.delayTime.setTargetAtTime(stepDur() * 3, ctx.currentTime, 0.1); saveHash(); };
    E.bars.onchange = function () {
      var nb = Number(E.bars.value);
      if (nb < S.bars && layers.some(function (L) { return L.events.some(function (e) { return e.step >= nb * SPB; }); }) && !confirm('Shorten the loop? Notes past bar ' + nb + ' will be removed.')) { E.bars.value = String(S.bars); return; }
      if (recLayer) finishRec(true);
      S.bars = nb; layers.forEach(function (L) { L.events = L.events.filter(function (e) { return e.step < total(); }); }); renderLayers(); saveHash();
    };
    E.click.onchange = function () { S.click = E.click.checked; };
    window.addEventListener('hashchange', function () { if (loadHash()) { syncControls(); renderLayers(); sync(); if (o.onLoad) o.onLoad(); } });

    var fromLink = loadHash();
    if (fromLink) cardReady.then(function (card) { if (card) card.reportButton(E.status.parentNode); });
    syncControls(); renderLayers(); sync();
    status(fromLink && layers.length ? 'Loaded a ' + layers.length + '-layer loop. Tap Play, then Overdub to add yours.' : (o.hello || 'Play something, then tap Record.'));
    requestAnimationFrame(frame);

    // Add a whole layer at once (e.g. a scanned pattern). events: [{ step, a, b }]
    core.addLayer = function (voice, events, replaceLast) {
      var T = total(), evs = [];
      events.forEach(function (e) { if (e.step >= 0 && e.step < T) evs.push({ step: e.step, a: e.a & 255, b: (e.b == null ? 24 : e.b) & 255 }); });
      if (!evs.length) return false;
      var L = { voice: voice, color: o.voices[voice].color, muted: false, events: evs };
      if (replaceLast && layers.length) layers[layers.length - 1] = L; else layers.push(L);
      renderLayers(); sync(); saveHash();
      return true;
    };
    core.totalSteps = total;
    core.play = function (at) { if (!playing) start(false, at); };
    core.stop = function () { if (playing) stop(); };
    core.setTempo = function (b) { S.bpm = b; syncControls(); if (delay) delay.delayTime.setTargetAtTime(stepDur() * 3, ctx.currentTime, 0.1); saveHash(); };
    core.initAudio = initAudio;
    core.ctx = function () { return ctx; };
    core.out = function () { initAudio(); return out; };
    core.noise = function () { initAudio(); return noiseBuffer(); };
    core.state = S;
    core.layers = function () { return layers; };
    core.isPlaying = function () { return playing; };
    core.nowAbs = nowAbs;
    core.stepDur = stepDur;
    core.status = status;
    core.toast = toast;
    core.save = saveHash;
    core.fromLink = fromLink;
    return core;
  }

  window.SonicCore = { create: create };
})();

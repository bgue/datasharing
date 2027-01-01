/* ============================================================
   Sonic Suite — shared runtime (sonic-core.js)
   Audio start-up, the session clock, tempo, reverb and echo, set-up links.
   A synth supplies only its sounds and its screen. Recording is the tape deck's job (sonic-tape.js).

   const core = SonicCore.create({
     id: 'air-drum', accent: '#f97316',
     voices: [{ name: '808', color: '#f97316' }, ...],
     quick: true,                     // for keyboards: no 6 ms wait at the end of the chain
     bpm: 100, bars: 2,               // bars: how long the page's own pattern is, for core.totalSteps()
     hello: 'Tap Record.',            // what the tape deck says when the page opens
     play(voice, ev, time) {},        // schedule a sound; ev = { step, a, b }  (a, b: 0..255)
     onPlayed(voice, ev, color) {},   // the moment a sound from this page's own tape layers is heard (for visuals)
     params: { get() { return { key: '2' } }, set(p) {} },   // synth settings carried in links
     shareText() { return 'Try this!' },
     onStep(abs, time) {},    // every 16th note while the clock runs (a backing band, a pattern)
     midi(voice, ev, abs) { return [{ n, len, v, drum }] },   // an event as notes, for GarageBand (n: midi note, or a
                              // SonicExport.DRUM name with drum: true; len in steps; v 0..1; p: its own General MIDI sound)
     midiPrograms: [0, 11],   // General MIDI sound for each voice (0-based)
     midiExtra(steps) { return [tracks] }, midiSteps() { return 192 },   // a band's own tracks and full length
     mount: { settings: el }  // where tempo, reverb and echo go
   });
   core.hit({ a, b }, ago)   // call when the player makes a sound; the tape deck records it (ago: seconds late,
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
    '.sc-btn{font:inherit;cursor:pointer;border-radius:12px;padding:10px 14px;font-weight:700;font-size:14px;color:#f1f5f9;background:#1f2430;border:1px solid rgba(203,213,225,.16);touch-action:manipulation}' +
    '.sc-btn:active{transform:scale(.97)}.sc-btn:disabled{opacity:.45}' +
    '.sc-share{background:#2563eb;border-color:transparent}' +
    '.sc-ctl{display:flex;align-items:center;gap:6px;font-size:12px;color:#94a3b8;background:#1f2430;border:1px solid rgba(203,213,225,.16);border-radius:10px;padding:6px 8px}' +
    '.sc-ctl select{background:transparent;color:#f1f5f9;border:0;font-size:13px;font-weight:600}.sc-ctl select option{background:#111827}' +
      '.sc-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.16);padding:10px 16px;border-radius:12px;font-size:13px;opacity:0;transition:opacity .25s;pointer-events:none;z-index:60}.sc-toast.show{opacity:1}';

  function h(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }

  function create(o) {
    if (!document.getElementById('sc-core-style')) { var st = document.createElement('style'); st.id = 'sc-core-style'; st.textContent = CSS; document.head.appendChild(st); }
    document.documentElement.style.setProperty('--sc-accent', o.accent || '#a78bfa');

    var S = { bpm: o.bpm || 90, bars: o.bars || 2 };
    var playing = false, absStep = 0, nextT = 0, timer = null, hashTimer = null;
    var ctx = null, master = null, out = null, comp = null, delay = null, noise = null;
    var core = { voice: 0, spec: o }, space = null, echo = { steps: 3, ring: 0.25, fb: null, thrown: null };
    // The tape deck (sonic-tape.js) records and replays sounds through these two page-wide names.
    window.sonicPlay = function (voice, a, b, step, abs, t) { o.play(voice, { step: step, a: a, b: b }, t, abs); };
    window.sonicStep = function (abs, t) { o.onStep(abs, t); };

    function total() { return S.bars * SPB; }
    function stepDur() { return 60 / S.bpm / 4; }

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
      if (o.quick) comp = leveller(); else { comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2; }
      master = ctx.createGain(); master.gain.value = 0.9;
      out = ctx.createGain();
      var rev = ctx.createConvolver(); window.SonicSpace.fill(rev, o.reverbSeconds || 2.6, 2.6);
      var revGain = ctx.createGain(); revGain.gain.value = 0.25;
      delay = ctx.createDelay(3); delay.delayTime.value = stepDur() * echo.steps;
      var fb = echo.fb = ctx.createGain(); fb.gain.value = echo.ring;
      var dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2200;
      var dGain = ctx.createGain(); space.bind(ctx, revGain, dGain);
      out.connect(comp);
      out.connect(rev); rev.connect(revGain); revGain.connect(comp);
      out.connect(delay); delay.connect(dlp); dlp.connect(fb); fb.connect(delay); dlp.connect(dGain); dGain.connect(comp); echo.thrown = ctx.createGain(); echo.thrown.gain.value = 0; dlp.connect(echo.thrown); echo.thrown.connect(comp);
      (comp.end || comp).connect(master); master.connect(ctx.destination);
      window.audioCtx = ctx; window.masterGain = master;   // for TrackDeck and clips
      return ctx;
    }
    // The browser's compressor holds everything back 6 ms to look ahead. This one turns loud parts down by the same amount without the wait:
    // the sound goes straight through a gain, and a smoothed copy of how loud it is turns that gain down.
    function leveller() {
      var i = ctx.createGain(), v = ctx.createGain(), abs = ctx.createWaveShaper(), lp = ctx.createBiquadFilter(), sh = ctx.createWaveShaper(), n = 2049, c = new Float32Array(n), up = 1.44;
      for (var k = 0; k < n; k++) { var x = Math.abs(k / (n - 1) * 2 - 1) * 4 * 2.4, d = 20 * Math.log10(Math.max(1e-4, x)) + 12, less = d <= 0 ? 0 : d < 10 ? d * d * 0.0375 : 3.75 + (d - 10) * 0.75; c[k] = up * (Math.pow(10, -less / 20) - 1); }
      abs.curve = new Float32Array([1, 0, 1]); sh.curve = c; lp.type = 'lowpass'; lp.frequency.value = 45; lp.Q.value = -3; v.gain.value = up; var half = ctx.createGain(); half.gain.value = 0.25; half.channelCount = 1; half.channelCountMode = 'explicit';
      // and the first instant of a big chord, before that has caught up, is rounded off instead of cut off
      var cap = ctx.createWaveShaper(), q = new Float32Array(n), pre = ctx.createGain(); pre.gain.value = 0.25; for (k = 0; k < n; k++) { var y = (k / (n - 1) * 2 - 1) * 4, m = Math.abs(y); q[k] = (y < 0 ? -1 : 1) * (m < 0.6 ? m : 0.6 + 0.45 * Math.tanh((m - 0.6) / 0.45)); } cap.curve = q;
      v.connect(pre); pre.connect(cap); i.connect(v); i.connect(half); half.connect(abs); abs.connect(lp); lp.connect(sh); sh.connect(v.gain); i.end = cap; return i;
    }
    function noiseBuffer() {
      if (noise) return noise;
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      var d = noise.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return noise;
    }

    // ---------- transport ----------
    function start(at) {   // at: the exact moment for step 0, a little ahead
      initAudio();
      absStep = 0; nextT = at > ctx.currentTime - 0.2 ? at : ctx.currentTime + 0.03;
      var g = at == null && window.SonicTape && window.SonicTape.beat ? window.SonicTape.beat() : null;
      if (g && g.bpm === S.bpm) { absStep = Math.max(0, Math.ceil((nextT - g.t0) / stepDur())); nextT = g.t0 + absStep * stepDur(); }   // a tape is going: come in on its beat
      playing = true; clearInterval(timer); timer = setInterval(sched, 40); sched();
    }
    function stop() { playing = false; clearInterval(timer); timer = null; }
    function sched() {
      if (!playing) return;
      // Throttled timers (background tab) leave nextT behind: skip ahead in phase instead of firing a burst.
      if (nextT < ctx.currentTime - 0.25) { var miss = Math.ceil((ctx.currentTime - nextT) / stepDur()); absStep += miss; nextT += miss * stepDur(); }
      while (playing && nextT < ctx.currentTime + 0.12) { if (o.onStep) window.sonicStep(absStep, nextT); nextT += stepDur(); absStep++; }
    }
    function nowAbs() { return playing && ctx ? absStep - (nextT - ctx.currentTime) / stepDur() : null; }

    // ago: seconds since the sound really started (detection delay), so slow inputs still land on the beat.
    // Returns the stored event (callers may update e.b later, e.g. a note's length), or null.
    core.hit = function (ev, ago) {
      initAudio();
      return window.SonicTape && window.SonicTape.live ? window.SonicTape.live(ev, ago || 0) : null;
    };

    // ---------- UI ----------
    var E = {};
    var settings = h('<div style="display:contents">' +
      '<label class="sc-ctl">BPM <input class="sc-bpm" id="bpmSlider" type="range" min="20" max="160" /> <b class="sc-bpmv"></b></label><button class="sc-btn sc-setup" type="button">🔗 Send this</button></div>');
    o.mount.settings.appendChild(settings);
    space = window.SonicSpace({ mount: settings, rev: o.reverb != null ? o.reverb : 0.25, echo: o.echo != null ? o.echo : 0.12, onChange: saveHash });
    window.SonicSpace.warm(o.reverbSeconds || 2.6, 2.6);
    E.bpm = settings.querySelector('.sc-bpm'); E.bpmv = settings.querySelector('.sc-bpmv'); E.share = settings.querySelector('.sc-setup');
    var toastEl = h('<div class="sc-toast"></div>'); document.body.appendChild(toastEl);
    var toastT = null;
    function toast(m) { toastEl.textContent = m; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('show'); }, 2200); }
    function syncControls() { if (S.bpm > +E.bpm.max) E.bpm.max = S.bpm; E.bpm.value = String(S.bpm); E.bpmv.textContent = S.bpm; }

    // ---------- links ----------
    function params() {
      var p = new URLSearchParams(); p.set('v', '1');
      var extra = o.params ? o.params.get() : {};
      Object.keys(extra).forEach(function (k) { p.set(k, String(extra[k])); });
      var sp = space.get(); Object.keys(sp).forEach(function (k) { p.set(k, String(sp[k])); });
      p.set('bpm', String(S.bpm)); p.set('bars', String(S.bars));
      return p.toString();
    }
    function saveHash() { clearTimeout(hashTimer); hashTimer = setTimeout(function () { try { history.replaceState(null, '', '#' + params()); } catch (e) {} }, 150); }
    function loadHash() {
      var hs = location.hash.replace(/^#/, ''); if (!hs) return false;
      var p = new URLSearchParams(hs); if (p.get('v') !== '1') return false;
      var bpm = Number(p.get('bpm')); if (bpm >= 20 && bpm <= 300) S.bpm = bpm;
      var bars = Number(p.get('bars')); if (bars === 1 || bars === 2 || bars === 4) S.bars = bars;
      if (o.params) o.params.set(p);
      space.set(p);
      return true;
    }
    function share() {
      clearTimeout(hashTimer);
      var hash = params(); try { history.replaceState(null, '', '#' + hash); } catch (e) {}
      window.SonicExport.share({ url: location.href, text: o.shareText ? o.shareText() : 'Have a go on this!' });
    }

    // ---------- wiring ----------
    E.share.onclick = share;
    E.bpm.oninput = function () { S.bpm = Number(E.bpm.value); E.bpmv.textContent = S.bpm; if (delay) delay.delayTime.setTargetAtTime(stepDur() * echo.steps, ctx.currentTime, 0.1); saveHash(); };
    window.addEventListener('hashchange', function () { if (loadHash()) { syncControls(); if (o.onLoad) o.onLoad(); } });

    var fromLink = loadHash();
    if (fromLink) cardReady.then(function (card) { if (card) card.reportButton(o.mount.settings); });
    syncControls();

    core.totalSteps = total;
    function told() { if (core.onPlaying) core.onPlaying(); }   // a page sets this to keep its Play button right
    core.play = function (at) { if (!playing) { start(at); told(); } };
    core.stop = function () { if (playing) { stop(); told(); } };
    // Keep in step with another phone: step abs falls at t on the audio clock. ease: at the start of a round, take up whatever small error there is. -> the error in seconds
    core.follow = function (abs, t, ease) {
      if (!playing) return 0; var d = stepDur(), e = t + (absStep - abs) * d - nextT;
      if (Math.abs(e) > 0.08) { absStep = Math.ceil(abs + (ctx.currentTime + 0.03 - t) / d); nextT = t + (absStep - abs) * d; } else if (ease) nextT += e;
      return e;
    };
    core.setTempo = function (b) { S.bpm = b; syncControls(); if (delay) delay.delayTime.setTargetAtTime(stepDur() * echo.steps, ctx.currentTime, 0.1); saveHash(); };
    core.initAudio = initAudio;
    // How far apart the repeats are (in 16ths) and how much of each one comes back (0 to 0.8)
    core.echo = function (steps, ring) {
      echo.steps = steps; echo.ring = ring; if (!ctx) return;
      delay.delayTime.setTargetAtTime(stepDur() * steps, ctx.currentTime, 0.1); echo.fb.gain.setTargetAtTime(ring, ctx.currentTime, 0.05);
    };
    // Turn the echo right up at t for sec seconds, then let it die away
    core.throwEcho = function (t, sec) {
      initAudio(); t = Math.max(t, ctx.currentTime); var g = echo.thrown.gain, f = echo.fb.gain, up = Math.max(0.62, echo.ring);
      g.cancelScheduledValues(t); g.setTargetAtTime(0.75, t, 0.02); g.setTargetAtTime(0, t + sec * 2.5, sec * 0.7);
      f.cancelScheduledValues(t); f.setTargetAtTime(up, t, 0.02); f.setTargetAtTime(echo.ring, t + sec * 2, sec * 0.3);
    };
    core.ctx = function () { return ctx; };
    core.out = function () { initAudio(); return out; };
    core.noise = function () { initAudio(); return noiseBuffer(); };
    core.state = S;
    core.isPlaying = function () { return playing; };
    core.nowAbs = nowAbs;
    core.stepDur = stepDur;
    core.toast = toast;
    core.save = saveHash;
    core.fromLink = fromLink;
    // Get the audio ready before the first tap, so that tap doesn't have to wait for it
    if (!window.__sonicGuest) window.addEventListener('load', function () { setTimeout(initAudio, 300); });
    // The page's settings as a link. It sits in the ⋯ menu, unless the page's own picture is worth sending: then the button goes up there, after el
    core.shareAt = function (el) { E.share.className = 'sc-btn sc-share'; el.parentNode.insertBefore(E.share, el.nextSibling); };
    return core;
  }

  window.SonicCore = { create: create };
})();

/* sonic-drift.js: for the instruments you leave running (#49 on). Load after sonic-page.js.
     const D = SonicDrift(P, { go: button, labels: ['Start', 'Stop'], row: where the timer goes, tell(text),
                               begin(), streams(), bed: [{ type, f, q, lfo: [Hz, 0-1], level() }] })   with make(ctx) a bed plays that buffer, made the first time it's heard, and again when tag() changes
   A stream is { n, f }: n is the time of its next event in seconds since Start, and f(t) plays it and returns the one after.
   The same settings always give the same piece, so a link is enough to send one.
     D.put(a, b, t, show)   play and record a note at t; show() runs when it is heard
     D.time()               seconds since Start, or null when stopped
     D.tone(kind, t, x)     long soft sounds: pad, choir, keys, glass, low
     D.frame()              call once per drawn frame
     D.level()              call after a slider changes a bed's level
     D.show(at, f)          run f when the audio clock reaches at
   A page that plays from the core's clock instead (onStep) gives no streams, and alive() to say it is still going. */
(function () {
  'use strict';
  function SonicDrift(P, o) {
    var core = P.core, D = {}, on = false, t0 = 0, timer = null, shows = [], ringing = [], beds = null, killT = null;
    var endAt = 0, lock = null, dark = null, touched = Date.now(), FULL = 0.9;
    D.running = function () { return on; };
    D.time = function () { return on ? core.ctx().currentTime - t0 : null; };
    // Same seed, same numbers
    D.rng = function (seed) { var s = (Math.abs(Math.floor(seed)) % 2147483645) + 1; for (var i = 0; i < 3; i++) s = s * 48271 % 2147483647; return function () { s = s * 48271 % 2147483647; return s / 2147483647; }; };

    // ---------- clock ----------
    D.put = function (a, b, t, show) {
      var at = t0 + t, now = core.ctx().currentTime; if (at < now - 0.3) return;   // the phone was asleep: skip what was missed
      P.put(a, SonicPage.clamp(Math.round(b), 1, 31), Math.max(at, now)); if (show) D.show(at, show);
    };
    D.show = function (at, f) { shows.push({ t: at, f: f }); if (shows.length > 200) shows.shift(); };
    function tick() {
      if (!on) return;
      if (o.alive && !o.alive()) { stop(); return; }
      var now = core.ctx().currentTime; if (endAt && now >= endAt) { stop(false, true); o.tell('The sleep timer finished.'); return; }
      // A page in the background gets fewer turns, so work further ahead there.
      var until = now - t0 + (document.hidden ? 2.5 : 0.15), guard = 0;
      while (guard++ < 400) {
        var best = null; (o.streams ? o.streams() : []).forEach(function (s) { if (s.n < until && (!best || s.n < best.n)) best = s; });
        if (!best) break;
        best.n = Math.max(best.n + 0.02, best.f(best.n));
      }
      ringing = ringing.filter(function (r) { return r.end > now; }); clock();
    }
    function start() {
      var ctx = core.initAudio(); P.wake(); clearTimeout(killT); hush();
      var m = window.masterGain.gain; m.cancelScheduledValues(0); m.setValueAtTime(FULL, ctx.currentTime);
      on = true; t0 = ctx.currentTime + 0.12; shows = []; touched = Date.now(); o.begin(); makeBeds(); D.level();
      clearInterval(timer); timer = setInterval(tick, 40); tick(); setSleep(+sel.value * 60); keepAwake(); sync(); o.tell('');
    }
    function hush() { ringing.forEach(function (r) { try { r.g.gain.cancelScheduledValues(0); r.g.gain.value = 0; } catch (e) {} }); ringing = []; }
    function stop(ringOut, faded) {
      if (!on) return; on = false; clearInterval(timer); endAt = 0; shows = [];
      if (faded && core.isPlaying()) core.stop(); if (o.end) o.end(ringOut);
      var ctx = core.ctx(), m = window.masterGain.gain, now = ctx.currentTime;
      if (beds) beds.forEach(function (b) { if (b.g) b.g.gain.setTargetAtTime(0, now, 0.4); });
      if (ringOut || core.isPlaying()) { m.cancelScheduledValues(0); m.setValueAtTime(FULL, now); }
      else {   // long notes would ring for ten seconds after Stop, so fade them, then let the volume back up
        m.cancelScheduledValues(0); m.setValueAtTime(faded ? 0 : FULL, now); m.linearRampToValueAtTime(0, now + 1.2);
        killT = setTimeout(function () { hush(); m.cancelScheduledValues(0); m.setValueAtTime(0, ctx.currentTime); m.linearRampToValueAtTime(FULL, ctx.currentTime + 1); }, 1400);
      }
      if (lock) { try { lock.release(); } catch (e) {} lock = null; }
      sync(); clock();
    }
    D.start = start; D.stop = stop; core.afterTake = function () { stop(true); };   // the tape has it now
    D.frame = function () { if (!shows.length) return; var now = core.ctx().currentTime; shows = shows.filter(function (s) { if (s.t > now) return true; s.f(); return false; }); };

    // ---------- background sound: sea, rails, rain ----------
    function makeBeds() {
      if (beds || !o.bed) return; var ctx = core.ctx(), len = ctx.sampleRate * 7, buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (var c = 0; c < 2; c++) { var d = buf.getChannelData(c); for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; }
      // Record crackle: a few hundred tiny pops, mostly quiet
      var pops = function () { var p = ctx.createBuffer(2, len, ctx.sampleRate); for (var c = 0; c < 2; c++) { var d = p.getChannelData(c); for (var i = 0; i < 260; i++) { var at = Math.floor(Math.random() * (len - 80)), v = Math.pow(Math.random(), 5) * 0.9 + 0.05, sg = Math.random() < 0.5 ? -1 : 1; for (var k = 0; k < 60; k++) d[at + k] += sg * v * Math.exp(-k / 9) * Math.cos(k * 0.7); } } return p; };
      beds = o.bed.map(function (b, i) {
        if (b.make) return { g: null, spec: b, i: i };
        var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), wob = ctx.createGain(), g = ctx.createGain(); s.buffer = b.crackle ? pops() : buf; s.loop = true;
        fl.type = b.type || 'lowpass'; fl.frequency.value = b.f; fl.Q.value = b.q || 0.5; wob.gain.value = 1; g.gain.value = 0;
        if (b.lfo) { var l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = b.lfo[0]; lg.gain.value = b.lfo[1] / 2; wob.gain.value = 1 - b.lfo[1] / 2; l.connect(lg); lg.connect(wob.gain); l.start(); }
        s.connect(fl); fl.connect(wob); wob.connect(g); g.connect(o.bedTo ? o.bedTo() : window.masterGain); s.start(0, i * 2.3); return { g: g, spec: b };
      });
    }
    function own(b) {   // a bed with a sound of its own
      var c = core.ctx(), tag = b.spec.tag ? b.spec.tag() : 1; if (b.g && b.tag === tag) return; if (b.s) { b.g.gain.setTargetAtTime(0, c.currentTime, 0.3); b.s.stop(c.currentTime + 2); }
      b.tag = tag; b.s = c.createBufferSource(); b.g = c.createGain(); b.g.gain.value = 0; b.s.buffer = b.spec.make(c); b.s.loop = true; b.s.connect(b.g); b.g.connect(o.bedTo ? o.bedTo() : window.masterGain); b.s.start();
    }
    D.level = function () { if (on && beds) beds.forEach(function (b) { if (b.spec.make && b.spec.level() > 0) own(b); if (b.g) b.g.gain.setTargetAtTime(b.spec.level(), core.ctx().currentTime, 0.8); }); };

    // ---------- sounds ----------
    function osc(t, x) { var g = P.osc(t, x); ringing.push({ g: g, end: t + (x.a || 0) + (x.hold || 0) + (x.r || 0.2) }); }
    // x: f, vel 0-1, len in seconds, pan, dark 0-1
    D.tone = function (kind, t, x) {
      var f = x.f, v = x.vel, L = x.len || 6, pan = x.pan || 0, dim = 1 - (x.dark || 0) * 0.65;
      if (kind === 'pad') {
        [-6, 5].forEach(function (c, i) { osc(t, { type: 'triangle', f: f * Math.pow(2, c / 1200), peak: 0.075 * v, a: L * 0.25, hold: L * 0.2, r: L * 0.55, lp: Math.min(5000, f * 5 * dim + 200), lpTo: f * 1.5 + 100, pan: pan + (i ? 0.25 : -0.25) }); });
        osc(t, { f: f / 2, peak: 0.05 * v, a: L * 0.3, hold: L * 0.1, r: L * 0.5, pan: pan });
      } else if (kind === 'choir') {
        [-7, 8].forEach(function (c, i) { osc(t, { type: 'sawtooth', f: f * Math.pow(2, c / 1200), peak: 0.045 * v, a: L * 0.28, hold: L * 0.25, r: L * 0.45, lp: 520 + 700 * dim, lpTo: 420 + 300 * dim, q: 1.6, vib: [4.4 + i * 0.7, 7], pan: pan + (i ? 0.3 : -0.3) }); });
        osc(t, { f: f, peak: 0.06 * v, a: L * 0.25, hold: L * 0.2, r: L * 0.5, vib: [4.8, 6], pan: pan });
      } else if (kind === 'keys') {
        osc(t, { f: f, peak: 0.2 * v, a: 0.008, r: Math.min(L, 5), vib: [3.6, 3], pan: pan }); osc(t, { f: f * 2, peak: 0.05 * v * dim, a: 0.006, r: 1.8, pan: pan }); osc(t, { f: f * 4.01, peak: 0.018 * v * dim, a: 0.003, r: 0.5, pan: pan });
      } else if (kind === 'glass') {
        [[1, 0.15, 1], [2.76, 0.03, 0.5], [5.4, 0.012, 0.25]].forEach(function (p) { if (f * p[0] < 9000) osc(t, { f: f * p[0], peak: p[1] * v * (p[0] > 1 ? dim : 1), a: 0.03, r: Math.min(L, 7) * p[2], pan: pan }); });
      } else {   // low: a long bottom note
        osc(t, { f: f, peak: 0.17 * v, a: L * 0.2, hold: L * 0.2, r: L * 0.6, pan: pan }); osc(t, { type: 'triangle', f: f * 2, peak: 0.035 * v, a: L * 0.25, r: L * 0.6, lp: f * 5, pan: pan });
      }
    };

    // ---------- Start, sleep timer, dim ----------
    var st = document.createElement('style'); st.textContent = '#sd-dark{position:fixed;top:0;right:0;bottom:0;left:0;z-index:90;background:#000;display:flex;align-items:flex-end;justify-content:center;padding:0 20px calc(env(safe-area-inset-bottom) + 28px);color:#4b5563;font-size:13px;touch-action:none;cursor:pointer}'; document.head.appendChild(st);
    var lab = document.createElement('label'), btn = document.createElement('button'), left = document.createElement('span');
    lab.className = 't'; lab.innerHTML = 'Sleep timer <select id="sleepSel"><option value="0">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="60">1 hour</option></select>';
    btn.className = 'b'; btn.type = 'button'; btn.id = 'dimBtn'; btn.textContent = '🌙 Dim the screen'; left.className = 'hint'; left.style.margin = '0'; left.id = 'sleepLeft';
    [lab, btn, left].forEach(function (e) { o.row.appendChild(e); }); var sel = lab.querySelector('select');
    function setSleep(sec) {
      endAt = 0; if (!on) return; var ctx = core.ctx(), m = window.masterGain.gain; m.cancelScheduledValues(0); m.setValueAtTime(FULL, ctx.currentTime);
      if (sec > 0) { var fade = Math.min(90, sec * 0.5); endAt = ctx.currentTime + sec; m.setValueAtTime(FULL, endAt - fade); m.linearRampToValueAtTime(0, endAt); }
      clock();
    }
    D.sleep = setSleep;
    function clock() { var s = endAt && on ? Math.max(0, endAt - core.ctx().currentTime) : 0, t = !s ? '' : s > 90 ? 'Stops in ' + Math.ceil(s / 60) + ' minutes' : 'Fading out'; if (left.textContent !== t) left.textContent = t; if (s && !dark && Date.now() - touched > 60000) dim(); }
    sel.onchange = function () { setSleep(+sel.value * 60); if (!on && +sel.value) o.tell('The timer begins when you tap Start.'); };
    function dim() { if (dark) return; dark = document.createElement('div'); dark.id = 'sd-dark'; dark.textContent = 'Tap to bring the screen back'; document.body.appendChild(dark); window.sonicDark = true; dark.addEventListener('click', function () { dark.remove(); dark = null; window.sonicDark = false; touched = Date.now(); }); }
    btn.onclick = function () { if (!on) start(); dim(); };
    ['pointerdown', 'keydown'].forEach(function (n) { document.addEventListener(n, function () { touched = Date.now(); }, true); });
    function keepAwake() { if (!navigator.wakeLock || !on || document.hidden) return; try { navigator.wakeLock.request('screen').then(function (l) { if (on) lock = l; else l.release(); }, function () {}); } catch (e) {} }
    document.addEventListener('visibilitychange', function () { tick(); keepAwake(); });
    var hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = navigator.wakeLock ? 'If your phone locks, the sound will probably stop. This page keeps the screen on while it plays, so dim it here and leave the phone alone.' : "If your phone locks, the sound will probably stop. Set Auto-Lock to Never while you listen, and dim the screen here."; o.row.parentNode.appendChild(hint);
    function sync() { o.go.textContent = o.labels[on ? 1 : 0]; }
    o.go.onclick = function () { if (on) stop(); else start(); }; sync();
    return D;
  }
  window.SonicDrift = SonicDrift;
})();

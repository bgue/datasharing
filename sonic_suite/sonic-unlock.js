/* Makes sure sound actually starts, on every page. Load it before any other script.
   - Phones only allow audio to start from certain events (the END of a touch, a click, a key).
     Many instruments start on pointerdown, so any sleeping audio is woken on the next allowed one.
   - iPhones mute web audio when the ring/silent switch is off, unless the page says it is playing music.
   - The microphone needs a different iPhone audio mode, set just before asking for it.
   It also saves battery. With nothing sounding and nobody touching the page, it draws less often after 5 seconds, and
   turns the audio off after four minutes (starting it again takes a phone a moment, so not sooner). The next touch brings both back. A page that is played without touching it
   (by moving the phone, say) sets window.sonicStayUp = true, and one whose sound runs in its drawing loop sets window.sonicFullRate = true. */
(function () {   // on every page, a synth playing inside a tape too
  // iPhones before iOS 16 have no roundRect
  var C2 = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
  if (C2 && !C2.roundRect) C2.roundRect = function (x, y, w, h, r) { r = Math.min(typeof r === 'number' ? r : r && r[0] || 0, Math.abs(w) / 2, Math.abs(h) / 2); this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r); this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath(); };
  // For a button that opens the camera or microphone: a second tap while it is still opening does nothing, or two would open and only one could be turned off
  window.sonicOnce = function (fn) {
    var busy = false;
    return function (e) { if (busy) return; busy = true; var end = function () { busy = false; }; Promise.resolve(fn.call(this, e)).then(end, function (x) { end(); throw x; }); };
  };
})();
(function () {
  'use strict';
  // Opened by a tape deck (sonic-tape.js) in a hidden frame, to play one layer: borrow the deck's audio, draw nothing.
  try {
    if (window.parent !== window && /^sonic-tape-\d+$/.test(window.name) && window.parent.SonicTape) {
      window.parent.SonicTape._guest(window); window.__sonicUnlock = true; return;
    }
  } catch (e) {}
  var Native = window.AudioContext || window.webkitAudioContext;
  if (!Native || window.__sonicUnlock) return;
  window.__sonicUnlock = true;
  var live = [], silent = null, micOn = false, camOn = false;
  var iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) {} }
  function quiet(p) { if (p && p.catch) p.catch(function () {}); }

  // iOS 15-16 has no audioSession: a looping silent <audio> gets past the silent switch instead
  function silentWav() {
    var n = 4000, b = new Uint8Array(44 + n), v = new DataView(b.buffer), s = '', i;
    function str(o, t) { for (var k = 0; k < t.length; k++) b[o + k] = t.charCodeAt(k); }
    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
    for (i = 44; i < b.length; i++) b[i] = 128;
    for (i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return 'data:audio/wav;base64,' + btoa(s);
  }
  function pastSwitch() {
    if (!iOS || navigator.audioSession || document.hidden) return;
    if (!silent) { silent = document.createElement('audio'); silent.loop = true; silent.setAttribute('playsinline', ''); silent.src = silentWav(); }
    if (silent.paused) quiet(silent.play());
  }
  function wake() {
    if (!live.length) return;
    pastSwitch();
    // anything but running: iOS also reports 'interrupted' after a call, Siri or a lock
    live.forEach(function (c) { if (c.state !== 'running' && c.state !== 'closed') { try { quiet(c.resume()); } catch (e) {} } });
  }

  function Wrapped(opts) {
    if (!micOn) session('playback');
    var c = opts === undefined ? new Native() : new Native(opts);
    live.push(c);
    // The page's own sound goes through one gain, so the tape deck can hush it without touching the page's volume.
    // Two meters say when it's quiet: own hears the page, all hears the page and the tape.
    try {
      var real = c.destination, gate = c.createGain(), own = c.createAnalyser(), all = c.createAnalyser(); own.fftSize = all.fftSize = 32768;
      own.connect(gate); gate.connect(all); all.connect(real); Object.defineProperty(c, 'destination', { get: function () { return own; } }); c.sonicOut = all; c.sonicReal = real; c.sonicGate = gate; c.sonicMeters = [own, all];
    } catch (e) {}
    pastSwitch();   // the first tap is often the one that creates the audio, so don't wait for the next
    return c;
  }
  window.sonicAudio = function () { return live; };   // every sound this page has running, for sonic-cloud.js
  Wrapped.prototype = Native.prototype;
  window.AudioContext = Wrapped;
  if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;

  // ---------- resting ----------
  var touched = Date.now(), heard = Date.now(), heardAny = Date.now(), slow = 0, asleep = false, busyMidi = false, buf = null, down = 0;
  function loud(a) { if (!buf || buf.length !== a.fftSize) buf = new Float32Array(a.fftSize); a.getFloatTimeDomainData(buf); for (var i = 0; i < buf.length; i += 3) if (buf[i] > 0.0004 || buf[i] < -0.0004) return true; return false; }
  function check() {
    var now = Date.now(), T = window.SonicTape;
    if (down || micOn || camOn || window.sonicStayUp || (T && T.recording && T.recording())) touched = now;
    live.forEach(function (c) { if (c.state !== 'running' || !c.sonicMeters) return; if (loud(c.sonicMeters[0])) heard = heardAny = now; else if (loud(c.sonicMeters[1]) || (T && T.isPlaying && T.isPlaying())) heardAny = now; });
    var still = now - Math.max(touched, heard); slow = still > 60000 ? 100 : still > 5000 ? 50 : 0;
    if (!asleep && !busyMidi && now - Math.max(touched, heardAny) > 240000) { asleep = true; live.forEach(function (c) { if (c.state === 'running') quiet(c.suspend()); }); if (silent) silent.pause(); }
  }
  setInterval(check, 600);
  function active(e) { touched = Date.now(); slow = 0; if (asleep) { asleep = false; wake(); } }
  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel', 'input'].forEach(function (ev) { window.addEventListener(ev, active, { capture: true, passive: true }); });
  window.addEventListener('pointerdown', function () { down = 1; }, true); ['pointerup', 'pointercancel', 'blur'].forEach(function (ev) { window.addEventListener(ev, function () { down = 0; }, true); });
  // The screen is drawn 24 times a second, which is plenty for these pictures and easier on the battery, unless you ask for smoother. Everything due is
  // drawn together. A page whose sound comes out of its drawing loop, or that follows a camera, gets every frame.
  var raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window), later = {}, nextLater = -1, waiting = false, nextAt = 0, due = 0, quick = 0;
  function tick(t) {
    var gap = slow || 1000 / 24, now = later; waiting = false; later = {}; nextAt = Math.max(nextAt + gap, performance.now() + gap / 2);
    Object.keys(now).forEach(function (id) { try { now[id](t); } catch (e) { setTimeout(function () { throw e; }, 0); } });
  }
  // While a finger is down, and just after, everything is drawn straight away
  function hurry() { quick = performance.now() + 400; if (due) { clearTimeout(due); due = 0; raf(tick); } }
  ['pointerdown', 'keydown'].forEach(function (ev) { window.addEventListener(ev, hurry, { capture: true, passive: true }); });
  // The choice is in the ⋯ menu, and this phone remembers it
  var smooth = false; try { smooth = localStorage.getItem('sonic-smooth') === '1'; } catch (e) {}
  window.sonicSmooth = function (on) { if (on != null) { smooth = !!on; try { if (on) localStorage.setItem('sonic-smooth', '1'); else localStorage.removeItem('sonic-smooth'); } catch (e) {} } return smooth; };
  window.requestAnimationFrame = function (fn) {
    if (!slow && (down || performance.now() < quick || smooth || window.sonicFullRate || window.sonicStayUp || camOn)) return raf(fn);
    var id = nextLater--; later[id] = fn;
    if (!waiting) { var wait = nextAt - performance.now() - 9; waiting = true; if (wait > 4) due = setTimeout(function () { due = 0; raf(tick); }, Math.min(wait, 100)); else raf(tick); }
    return id;
  };
  window.cancelAnimationFrame = function (id) { if (id < 0) delete later[id]; else caf(id); };
  if (navigator.requestMIDIAccess) try { var midi = navigator.requestMIDIAccess.bind(navigator); navigator.requestMIDIAccess = function (o) { return midi(o).then(function (a) { if (a.inputs && a.inputs.size) busyMidi = true; return a; }); }; } catch (e) {}

  ['touchend', 'pointerup', 'mousedown', 'click', 'keydown'].forEach(function (ev) { window.addEventListener(ev, wake, { capture: true, passive: true }); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (silent) silent.pause(); } else { active(); wake(); } });

  window.sonicMicOff = function () { micOn = false; session('playback'); };   // a page calls this once it has let go of the microphone
  var md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    var ask = md.getUserMedia.bind(md);
    try {
      md.getUserMedia = function (c) {
        if (c && c.video) camOn = true;
        if (!c || !c.audio) return ask(c);
        micOn = true; session('play-and-record');
        return ask(c).catch(function (e) { micOn = false; session('playback'); throw e; });
      };
    } catch (e) {}
  }
})();

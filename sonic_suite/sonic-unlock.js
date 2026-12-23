/* Makes sure sound actually starts, on every page. Load it before any other script.
   - Phones only allow audio to start from certain events (the END of a touch, a click, a key).
     Many instruments start on pointerdown, so any sleeping audio is woken on the next allowed one.
   - iPhones mute web audio when the ring/silent switch is off, unless the page says it is playing music.
   - The microphone needs a different iPhone audio mode, set just before asking for it. */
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
  var live = [], silent = null, micOn = false;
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
    try { var real = c.destination, gate = c.createGain(); gate.connect(real); Object.defineProperty(c, 'destination', { get: function () { return gate; } }); c.sonicOut = real; c.sonicGate = gate; } catch (e) {}
    pastSwitch();   // the first tap is often the one that creates the audio, so don't wait for the next
    return c;
  }
  Wrapped.prototype = Native.prototype;
  window.AudioContext = Wrapped;
  if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;

  ['touchend', 'pointerup', 'mousedown', 'click', 'keydown'].forEach(function (ev) { window.addEventListener(ev, wake, { capture: true, passive: true }); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (silent) silent.pause(); } else wake(); });

  var md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    var ask = md.getUserMedia.bind(md);
    try {
      md.getUserMedia = function (c) {
        if (!c || !c.audio) return ask(c);
        micOn = true; session('play-and-record');
        return ask(c).catch(function (e) { micOn = false; session('playback'); throw e; });
      };
    } catch (e) {}
  }
})();

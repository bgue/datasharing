/* sonic-stage.js: where each sound sits around the listener, and the slow orbit. sonic-page.js gives every synth built on it one, the 808 has its own,
   and sonic-tape.js gives the rest one that moves the whole synth.
     const S = SonicStage({ mount: el, parts: [{ name, color, a, pin }], out: () => node, ctx: () => audio, bpm: () => 120, onChange })
       a: where a part starts, 0 (in front) to 35, clockwise, ten degrees each. pin: stays there while the others orbit.
     S.node(part, high)      what to connect a sound to (high: 0 low note to 1 high note), or null while everything is in the middle
     S.seat(part, high)      the same, but never null: for a sound that is already going when somebody moves it
     S.play(part, high, fn)  the same for sounds that go to core.out(): S.now is that node while fn runs
     S.get() S.set(string)   what links and tapes carry
     S.node(part, high, false, to)  the same, on its way to another node than out()
     S.sheet()               opens it over the page. It's under the ⋯ on the tape deck.
   With mount (Blip and Dusty Crate) it's on the page too: a Soundstage button that opens the picture, and Orbit beside it.
   whole: () => node         instead of node/seat/play: everything the synth plays comes out of that node, and is moved together.
   solo: true              only the picture and the string, for a track of the tape. Its sounds are made in another page.
   after: fn               called when anything has moved, before the sounds do
   A string is mode, speed, direction, spread, three letters a sound, ~separation, and .room + a height a sound if there are any.
   Speakers or headphones belongs to whoever is listening, so it stays on the phone (sonic-ears) and never goes in a link or a tape.
   The orbit is counted from bar 1 of the tape, so a tape sounds the same each time you play it. */
(function () {
  'use strict';
  // Links and tapes carry the place in BARS, so new ones go on the end. SLOW is the slider's order, slowest first.
  var BARS = [4, 8, 16, 32, 2, 1, 0.5, 0.25, 64, 128, 256], SLOW = [10, 9, 8, 3, 2, 1, 0, 4, 5, 6, 7], TURN = Math.PI * 2;
  var HELP = 'Both sound the same? Try headphones, or turn the phone on its side. A single speaker plays both together.';
  var HEAD = 'Put your headphones on. Sounds can be behind you now, and above you. Files you save will be made for headphones too.';
  var EARS = 'sonic-ears', all = [], ROOMS = ['None', 'Small room', 'Hall', 'Outdoors'];
  function ears() { try { return localStorage.getItem(EARS) === 'head'; } catch (e) { return ears.now === 'head'; } }
  function forHead() { try { if (window.parent !== window && window.parent.sonicMixRoom) return false; } catch (e) {} return ears(); }   // the mixer places whole tracks itself
  function heard() { all.forEach(function (f) { f(); }); }
  window.addEventListener('storage', function (e) { if (e.key === EARS) heard(); });   // the tape's other synths are pages of their own
  function dice(s) { return function () { s = (s * 16807) % 2147483647; return s / 1073741824 - 1; }; }
  function walls(c, kind) {   // what the room does to a clap. The same room every time.
    var R = c.sampleRate, len = [0, 0.45, 2.2, 1.1][kind], b = c.createBuffer(2, Math.round(len * R), R), x = dice(977 + kind);
    for (var k = 0; k < 2; k++) {
      var d = b.getChannelData(k), low = 0; for (var i = 0; i < d.length; i++) { var t = i / R; low += (x() - low) * [0, 0.7, 0.45 - 0.3 * t / len, 0.3][kind]; d[i] = kind === 3 ? low * 0.1 * Math.exp(-5 * t) : low * Math.exp(-6.9 * t / len) * Math.min(1, t / (kind === 2 ? 0.02 : 0.002)); }
      if (kind === 3) [[0.061, 0.8], [0.113, 0.6], [0.19, 0.5], [0.31, 0.33], [0.47, 0.2]].forEach(function (e, j) { var n = Math.round((e[0] + k * 0.011 * (j % 2 ? 1 : -1)) * R); for (var q = 0; q < 90; q++) d[n + q] += e[1] * Math.sin(Math.PI * q / 90); });
    }
    return b;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; }
  function SonicStage(o) {
    // mode: 0 everything in the middle, 1 orbiting, 2 placed and still
    var S = { now: null, parts: o.parts }, first = o.parts.map(function (p) { return { a: p.a, r: 5, pin: p.pin ? 1 : 0, own: null, h: 4 }; }), mode, speed, back, spread, sep, room, rooms = {}, dots, nodes = {}, turns = {}, pick = -1, open = false, drawing = false;
    function reset() { mode = 0; speed = 2; back = 0; spread = 0; sep = 6; room = 0; pick = -1; dots = first.map(function (d) { return Object.assign({}, d); }); }
    reset();
    S.get = function () { return mode + speed.toString(36) + back + spread + dots.map(function (d) { return d.a.toString(36) + d.r + (d.pin ? 1 : d.own ? (2 + d.own.speed + 16 * d.own.back).toString(36) : 0); }).join('') + '~' + sep + (room || dots.some(function (d) { return d.h !== 4; }) ? '.' + room + dots.map(function (d) { return d.h; }).join('') : ''); };
    S.set = function (s) {
      var m = /^([0-2])([0-9a])([01])([01])((?:[0-9a-z]\d[0-9a-z])*)(?:~(\d))?(?:\.([0-3])([0-8]*))?$/.exec(String(s)); if (!m || m[5].length !== dots.length * 3) return;
      mode = +m[1]; speed = parseInt(m[2], 36); back = +m[3]; spread = +m[4]; sep = m[6] == null ? 6 : +m[6]; room = +(m[7] || 0); var hs = m[8] && m[8].length === dots.length ? m[8] : ''; dots = dots.map(function (d, i) { var t = m[5].substr(i * 3, 3), k = parseInt(t[2], 36) - 2, own = k >= 0 && k % 16 < BARS.length ? { speed: k % 16, back: k >> 4 } : null; return { a: parseInt(t[0], 36), r: +t[1], pin: k === -1 ? 1 : 0, own: own, h: hs ? +hs[i] : 4 }; }); apply(); sync();
    };

    // ---------- sound ----------
    function zero() {   // when bar 1 was
      var w = window; try { if (window.parent !== window && window.parent.SonicTape && window.__sonicGuest) w = window.parent; } catch (e) {}
      var b = w.SonicTape && w.SonicTape.beat && w.SonicTape.beat(); return b ? (b.zero == null ? b.t0 : b.zero) : 0;
    }
    // Each sound turns at its own speed (d.own), or at everybody's
    function way(d) { return d.own || { speed: speed, back: back }; }
    function period(w) { return BARS[w.speed] * 240 / o.bpm(); }
    function phase(t, w) { return (w.back ? -1 : 1) * TURN * (t - zero()) / period(w); }
    function clock(w) {   // two slow waves turn every part that goes at this speed
      var c = o.ctx(), z = zero(), p = period(w), k = w.speed + '/' + w.back, q = turns[k]; if (q && q.p === p && Math.abs(z - q.z) < 0.002) return q;
      var t = c.currentTime, f = phase(t, w), old = q && q.o;   // the old turn fades into the new one, or a sound that jumps across clicks
      if (!q) { q = turns[k] = { sin: c.createGain(), cos: c.createGain() }; }
      if (old) old.forEach(function (x) { try { x.fade.gain.setValueAtTime(1, t); x.fade.gain.linearRampToValueAtTime(0, t + 0.06); x.stop(t + 0.08); } catch (e) {} });
      q.p = p; q.z = z; q.o = [[Math.sin(f), Math.cos(f), q.sin], [Math.cos(f), -Math.sin(f), q.cos]].map(function (x) {
        var os = c.createOscillator(), s = w.back ? -1 : 1; os.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, x[0]]), new Float32Array([0, x[1] * s]), { disableNormalization: true }));
        os.frequency.value = 1 / p; os.fade = c.createGain(); os.fade.gain.setValueAtTime(old ? 0 : 1, t); if (old) os.fade.gain.linearRampToValueAtTime(1, t + 0.06); os.connect(os.fade); os.fade.connect(x[2]); os.start(t); return os;
      });
      return q;
    }
    function rest() {   // stop the ones nothing goes round with
      var on = {}; if (mode === 1) dots.forEach(function (d) { if (!d.pin) { var w = way(d); on[w.speed + '/' + w.back] = 1; } });
      Object.keys(turns).forEach(function (k) { if (on[k]) return; turns[k].o.forEach(function (x) { try { x.stop(o.ctx().currentTime + 0.3); } catch (e) {} }); delete turns[k]; });
    }
    function seatFor(n, head) {   // speakers: louder on one side. Headphones: what each ear would hear
      if (n.pan && n.head === head) return; var c = o.ctx(), p, was = n.pan;
      if (head) { p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.rolloffFactor = 0; if (p.positionZ) p.positionZ.value = -1; else p.setPosition(0, 0, -1); } else p = c.createStereoPanner();
      if (was) { n.high.disconnect(); was.disconnect(); n.m.forEach(function (g) { g.disconnect(); }); n.m = []; n.q = null; } n.high.connect(p); p.connect(n.vol); n.pan = p; n.head = head;
    }
    function wallsFor(n) {   // the sound goes to the room as well. Further away, more of it does.
      if (!room) { if (n.send) { n.send.disconnect(); n.send = null; } return; }
      var c = o.ctx(), k = String(number(n.to)), q = rooms[k]; if (!q) { q = rooms[k] = { kind: 0, cv: null, out: c.createGain() }; q.out.connect(n.to); }
      if (q.kind !== room) { var old = q.cv; q.cv = c.createConvolver(); q.cv.buffer = walls(c, room); q.cv.connect(q.out); q.kind = room; if (old) old.disconnect(); Object.keys(nodes).forEach(function (j) { var x = nodes[j]; if (x.send) { x.send.disconnect(); x.send = null; } }); }
      if (!n.send) { n.send = c.createGain(); n.send.gain.value = 0; n.vol.connect(n.send); n.send.connect(q.cv); }
    }
    function tune(n, fresh) {   // fresh: nothing has come through it yet, so it's put in place at once. Gliding there would leave the first short sound in the middle.
      var c = o.ctx(), d = dots[n.i], R = d.r / 9, a = d.a * TURN / 36 + n.off, wide = Math.min(1, 0.3 + R * 1.3) * 3 * Math.pow(sep / 9, 1.5), t = c.currentTime, move = mode === 1 && !d.pin, v = (1.25 - 0.8 * R) * (o.whole ? 0.65 : 1);
      var up = mode ? (d.h - 4) / 4 : 0, head = !!mode && forHead() && !!c.createPanner; wallsFor(n); seatFor(n, head);
      n.set = []; clearTimeout(n.late); if (!fresh) n.late = setTimeout(function land() { if (c.currentTime < t + 0.1) { n.late = setTimeout(land, 60); return; } n.set.forEach(function (q) { q[0].value = q[1]; }); }, 120);   // Chrome skips a move made while the sound is silent, so set it again after
      var set = function (p, x) { p.cancelScheduledValues(t); if (fresh) { p.value = x; p.setValueAtTime(x, t); } else { p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(x, t + 0.08); n.set.push([p, x]); } };
      set(n.low.gain, -4 * up); set(n.high.gain, 7 * up); if (n.send) set(n.send.gain, mode ? [0, 1.7, 1, 1.2][room] * (0.45 + 0.75 * R) : 0);   // up high sounds thin and bright, down low sounds dull. That's all speakers can do
      if (!mode) { set(n.far.frequency, 18000); set(n.pan.pan, 0); set(n.vol.gain, 1); n.m.forEach(function (g) { set(g.gain, 0); }); return; }
      set(n.far.frequency, R > 0.6 ? 18000 * Math.pow(0.14, (R - 0.6) / 0.4) : 18000);
      if (head) { wide = Math.min(1.4, wide); set(n.pan.positionX, move ? 0 : Math.sin(a) * wide); set(n.pan.positionY, up * 1.3); set(n.pan.positionZ, move ? 0 : -Math.cos(a)); v *= 1.15; }
      else set(n.pan.pan, move ? 0 : clamp(Math.sin(a) * wide, -1, 1));
      set(n.vol.gain, move ? v * 0.85 : v * (0.85 + 0.15 * Math.cos(a)));
      var q = move ? clock(way(d)) : null;
      if (q && n.q !== q) {   // a new speed: let go of the old one gently
        n.m.forEach(function (g) { set(g.gain, 0); setTimeout(function () { g.disconnect(); }, 300); }); n.q = q;
        var side = head ? n.pan.positionX : n.pan.pan; n.m = [[q.cos, side], [q.sin, side], [q.cos, n.vol.gain], [q.sin, n.vol.gain]].concat(head ? [[q.cos, n.pan.positionZ], [q.sin, n.pan.positionZ]] : []).map(function (x) { var g = c.createGain(); g.gain.value = 0; x[0].connect(g); g.connect(x[1]); return g; });
      }
      // sin(a + turn) = sin a cos turn + cos a sin turn, and a little quieter behind you
      [Math.sin(a) * wide, Math.cos(a) * wide, 0.15 * v * Math.cos(a), -0.15 * v * Math.sin(a), -Math.cos(a), Math.sin(a)].forEach(function (x, k) { if (n.m[k]) set(n.m[k].gain, move ? x : 0); });
    }
    function route() {   // whole: through its one part, or straight out while everything is in the middle
      var src = o.ctx() && o.whole(), to = src && (S.node(0, 0.5) || o.out()); if (!src || S.to === to) return; src.disconnect(); src.connect(to); S.to = to;
    }
    function apply() { if (o.solo) return; if (o.after) o.after(); if (o.whole) route(); if (!Object.keys(nodes).length) return; Object.keys(nodes).forEach(function (k) { tune(nodes[k]); }); rest(); }
    var numbers = new WeakMap(), count = 0;
    function number(x) { if (!numbers.has(x)) numbers.set(x, ++count); return numbers.get(x); }
    S.seat = function (i, high) { return S.node(i, high, true) || o.out(); };
    S.node = function (i, high, always, to) {
      var c = o.ctx(); if ((!mode && !always) || !c || !c.createStereoPanner || !dots[i]) return null;
      if (mode === 1 && !dots[i].pin) clock(way(dots[i]));
      var lane = spread ? clamp(Math.round((high == null ? 0.5 : high) * 4), 0, 4) - 2 : 0, k = i + '/' + lane + (to ? '/' + number(to) : ''), n = nodes[k];
      if (!n) {
        n = nodes[k] = { i: i, off: lane * TURN / 12, far: c.createBiquadFilter(), low: c.createBiquadFilter(), high: c.createBiquadFilter(), pan: null, vol: c.createGain(), to: to || o.out(), m: [] }; n.low.type = 'lowshelf'; n.low.frequency.value = 220; n.high.type = 'highshelf'; n.high.frequency.value = 3500; n.far.type = 'lowpass'; n.far.Q.value = 0.5;
        n.far.channelCount = 2; n.far.channelCountMode = 'explicit'; n.far.connect(n.low); n.low.connect(n.high); n.vol.connect(n.to);
        tune(n, true);
      }
      return n.far;
    };
    S.play = function (i, high, fn) { S.now = S.node(i, high); try { fn(); } finally { S.now = null; } };

    // ---------- on screen ----------
    if (!document.getElementById('sg-css')) {
      var st = el('style'); st.id = 'sg-css';
      st.textContent = '.sg{flex:1 1 100%;font:13px/1.4 system-ui,sans-serif;color:#cbd5e1}.sg-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.sg button,.sg select{font:700 13px system-ui,sans-serif;min-height:40px;padding:0 13px;border-radius:10px;border:1px solid rgba(203,213,225,.18);background:#1f2430;color:#f1f5f9;cursor:pointer;touch-action:manipulation}.sg button[aria-pressed=true]{background:#fde68a;border-color:#fde68a;color:#111827}.sg button:focus-visible,.sg select:focus-visible{outline:2px solid #fff;outline-offset:2px}.sg-more{margin-top:8px;padding:10px;border-radius:12px;background:rgba(7,9,14,.75)}.sg-more[hidden]{display:none}.sg input[type=range]{flex:1;min-width:0;height:40px;margin:0;accent-color:#fde68a}.sg .sg-sep{display:flex;flex:1 1 100%;margin-bottom:8px;gap:10px}.sg-3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}.sg [hidden]{display:none}.sg-2{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}.sg .sg-2 label{display:block}.sg-2 select{display:block;width:100%;margin-top:4px;font-size:16px}.sg output{min-width:62px;text-align:right}.sg-over{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:85;padding:12px}.sg-over>.sg{flex:0 1 460px;max-height:100%;overflow:auto;box-sizing:border-box;background:#111827;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:14px 14px 0}.sg-over .sg-row:first-child{display:none}.sg-over .sg-more{margin:0;padding:0;background:none}.sg-more b{display:block;font-size:16px;color:#f1f5f9;margin-bottom:6px}.sg button.sg-done{display:block;width:100%;margin:10px 0 14px;position:sticky;bottom:0;box-shadow:0 0 0 14px #111827;background:#1d4ed8;border-color:transparent}.sg-over .sg canvas{height:210px}@media (min-width:600px){.sg-over{align-items:center}}.sg canvas{display:block;width:100%;max-width:460px;height:250px;margin:0 auto 8px;touch-action:none;cursor:grab}.sg p{margin:0 0 8px;font-size:13px;color:#cbd5e1}.sg label{display:inline-flex;align-items:center;gap:6px;font-weight:600}';
      document.head.appendChild(st);
    }
    var box = el('div', 'sg'), row = el('div', 'sg-row'), orb = el('button', '', 'Orbit'), dotsBtn = el('button', 'sg-open', 'Soundstage ▸'), more = el('div', 'sg-more'), cv = el('canvas'), sp = el('input'), spL = el('label', 'sg-sep', dots.length > 1 ? 'Speed' : 'Orbit speed'), spSaid = el('output'), whoL = el('label', 'sg-sep', 'Change'), whoI = el('select'), dir = el('button', '', 'Other way'), spr = el('button', '', 'Spread the notes'), res = el('button', '', 'Reset'), three = el('div', 'sg-3'), modes = ['Off', 'Still', 'Orbit'].map(function (x, i) { var b = el('button', '', x); b.onclick = function () { mode = [0, 2, 1][i]; if (mode === 1) round(); changed(); }; three.appendChild(b); return b; }), sepL = el('label', 'sg-sep', 'Separation'), sepI = el('input'), test = el('button', '', 'Test left and right'), said = el('p'), one = dots.length === 1, upL = el('label', 'sg-sep', 'Height'), upI = el('input'), upSaid = el('output'), two = el('div', 'sg-2'), roomI = el('select'), earI = el('select');
    orb.title = 'The sounds move around you'; dotsBtn.setAttribute('aria-expanded', 'false'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'You are in the middle, with the sounds around you'); sp.type = 'range'; sp.min = 0; sp.max = SLOW.length; sp.step = 1; spL.appendChild(sp); spL.appendChild(spSaid);
    function pace(w) { var b = BARS[w.speed]; return b > 1 ? 'Every ' + b + ' bars' : b === 1 ? 'Every bar' : b === 0.5 ? 'Twice a bar' : 1 / b + ' a bar'; }
    more.hidden = true; more.appendChild(three); more.appendChild(el('p', '', one ? 'You’re in the middle, facing up. Drag the synth to where you want to hear it. Further away is quieter.' : 'You’re in the middle, facing up. Drag a sound to where you want to hear it. Further away is quieter. Tap one to give it its own speed and height.')); more.appendChild(cv);
    sepI.type = 'range'; sepI.min = 0; sepI.max = 9; sepI.step = 1; sepI.oninput = function (e) { e.stopPropagation(); sep = +sepI.value; if (!mode) mode = 2; changed(); }; sepI.onchange = function (e) { e.stopPropagation(); }; sepL.appendChild(sepI); more.appendChild(sepL); if (!one) { [{ name: 'all of them' }].concat(o.parts).forEach(function (p, i) { var x = el('option', '', p.name); x.value = i - 1; whoI.appendChild(x); }); whoI.style.flex = '1'; whoI.onchange = function (e) { e.stopPropagation(); pick = +whoI.value; sync(); }; whoL.appendChild(whoI); more.appendChild(whoL); }
    more.appendChild(spL); upI.type = 'range'; upI.min = 0; upI.max = 8; upI.step = 1; upL.appendChild(upI); upL.appendChild(upSaid); more.appendChild(upL);
    upI.oninput = function (e) { e.stopPropagation(); (dots[pick] ? [dots[pick]] : dots).forEach(function (d) { d.h = +upI.value; }); if (!mode) mode = 2; changed(); }; upI.onchange = function (e) { e.stopPropagation(); };
    ROOMS.forEach(function (n, i) { var x = el('option', '', n); x.value = i; roomI.appendChild(x); }); [['', 'Speakers'], ['head', 'Headphones']].forEach(function (n) { var x = el('option', '', n[1]); x.value = n[0]; earI.appendChild(x); });
    [['Room', roomI], ['Listen on', earI]].forEach(function (x) { var l = el('label', '', x[0]); l.appendChild(x[1]); two.appendChild(l); }); more.insertBefore(two, three.nextSibling);
    roomI.onchange = function (e) { e.stopPropagation(); room = +roomI.value; if (!mode) mode = 2; changed(); };
    earI.onchange = function (e) { e.stopPropagation(); ears.now = earI.value; try { localStorage.setItem(EARS, earI.value); } catch (x) {} if (ears() && !mode) { mode = 2; heard(); changed(); } else heard(); said.textContent = ears() ? HEAD : HELP; };
    all.push(function () { apply(); sync(); }); said.setAttribute('aria-live', 'polite');
    var r2 = el('div', 'sg-row'); [dir, one ? null : spr, test, res].forEach(function (x) { if (x) r2.appendChild(x); }); more.appendChild(r2); said.style.margin = '8px 0 0'; more.appendChild(said);
    said.textContent = ears() ? HEAD : HELP; test.onclick = function () {   // the same note on one side, then the other
      if (o.wake) o.wake(); var c = o.ctx(); if (!c || !c.createStereoPanner) return; test.disabled = true;
      [-1, 1].forEach(function (side, i) {
        var t = c.currentTime + 0.1 + i * 0.9, s = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner(); s.type = 'triangle'; s.frequency.value = 660; p.pan.value = side;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.3, t + 0.01); g.gain.setTargetAtTime(0, t + 0.3, 0.08); s.connect(g); g.connect(p); p.connect(c.sonicOut || c.destination); s.start(t); s.stop(t + 0.8);
        setTimeout(function () { said.textContent = i ? 'Right' : 'Left'; }, 100 + i * 900);
      }); setTimeout(function () { said.textContent = ears() ? HEAD : HELP; test.disabled = false; }, 2300);
    }; spr.title = 'Low notes to one side, high notes to the other';
    row.appendChild(dotsBtn); row.appendChild(orb); box.appendChild(row); box.appendChild(more); if (o.mount && !window.__sonicGuest) o.mount.appendChild(box);
    function round() { if (dots.every(function (d) { return d.pin; })) free(); }   // Orbit with everything held still would do nothing
    function moved() { return dots.some(function (d, i) { return d.a !== first[i].a || d.r !== first[i].r || d.h !== 4; }) || !!spread || !!room; }
    function changed() { apply(); sync(); if (o.onChange) o.onChange(S.get()); if (o.solo) return; var T = window.SonicTape; if (T && T.restage) T.restage(S.get()); }   // the take on the tape moves with it
    function sync() { var hs = dots[pick] ? dots[pick].h : dots[0].h; upI.value = hs; upSaid.textContent = !dots[pick] && dots.some(function (d) { return d.h !== hs; }) ? 'Mixed' : ['Floor', 'Low', 'Low', 'Low', 'Level', 'High', 'High', 'High', 'Ceiling'][hs]; upI.setAttribute('aria-valuetext', upSaid.textContent); roomI.value = room; earI.value = ears() ? 'head' : ''; orb.hidden = open; orb.setAttribute('aria-pressed', String(mode === 1)); var d = dots[pick], w = d ? way(d) : { speed: speed, back: back }, off = mode !== 1 || !!(d && d.pin); whoI.value = pick; dir.setAttribute('aria-pressed', String(!!w.back)); dir.disabled = !!d && off; spr.setAttribute('aria-pressed', String(!!spread)); sp.value = off ? 0 : SLOW.indexOf(w.speed) + 1; spSaid.textContent = off ? 'Still' : pace(w); sp.setAttribute('aria-valuetext', spSaid.textContent); sepI.value = sep; modes.forEach(function (b, i) { b.setAttribute('aria-pressed', String([0, 2, 1][i] === mode)); }); if (open) wake(); }
    orb.onclick = function () { mode = mode === 1 ? (moved() ? 2 : 0) : 1; if (mode === 1) round(); changed(); };
    function take() { var T = window.SonicTape, s = !o.solo && !mode && T && T.stageOf && T.stageOf(); if (s) S.set(s); }   // start from how the take on the tape is
    S.sheet = function () {
      var over = el('div', 'sg-over'), home = box.parentNode, was = open, done = el('button', 'sg-done', 'Done'), from = document.activeElement, title = el('b', '', o.title || 'Soundstage');
      function shut() { document.removeEventListener('keydown', esc); done.remove(); title.remove(); if (home) home.appendChild(box); over.remove(); open = was; more.hidden = !open; if (from && from.focus) from.focus(); }
      function esc(e) { if (e.key === 'Escape') shut(); }
      if (o.wake) o.wake(); take(); over.setAttribute('role', 'dialog'); over.setAttribute('aria-modal', 'true'); over.setAttribute('aria-label', 'Soundstage'); more.insertBefore(title, more.firstChild); more.appendChild(done); over.appendChild(box); document.body.appendChild(over); open = true; more.hidden = false; done.onclick = shut; over.onclick = function (e) { if (e.target === over) shut(); }; document.addEventListener('keydown', esc); sync(); modes[[0, 2, 1][mode]].focus();
    };
    dotsBtn.onclick = function () {   // Orbit is in there too, so the one outside goes while it's open
      if (!open) take(); open = !open; more.hidden = !open; orb.hidden = open; dotsBtn.textContent = 'Soundstage ' + (open ? '▾' : '▸'); dotsBtn.setAttribute('aria-expanded', String(open)); wake(); };
    sp.oninput = function (e) { e.stopPropagation(); var v = +sp.value; if (dots[pick]) own(v ? { speed: SLOW[v - 1], back: way(dots[pick]).back } : null); else if (!v) mode = 2; else { speed = SLOW[v - 1]; mode = 1; free(); dots.forEach(function (d) { d.own = null; }); } changed(); }; sp.onchange = function (e) { e.stopPropagation(); };   // asking for a speed asks for the orbit
    dir.onclick = function () { var d = dots[pick], w; if (d) { w = way(d); own({ speed: w.speed, back: w.back ? 0 : 1 }); } else { back = back ? 0 : 1; dots.forEach(function (x) { if (x.own) x.own = { speed: x.own.speed, back: x.own.back ? 0 : 1 }; }); } changed(); }; spr.onclick = function () { spread = spread ? 0 : 1; if (spread && !mode) mode = 2; changed(); }; res.onclick = function () { reset(); changed(); };

    function turn(d) { var c = o.ctx(); return mode === 1 && c && !d.pin ? phase(c.currentTime, way(d)) : 0; }
    function free() { dots.forEach(function (d, i) { d.pin = first[i].pin; }); }
    function own(w) {   // one sound's own speed, or still. It carries on from where it is
      var d = dots[pick], at = d.a * TURN / 36 + turn(d); if (w) { if (mode !== 1) dots.forEach(function (x) { x.pin = 1; }); d.pin = 0; d.own = w; mode = 1; } else { d.pin = 1; d.own = null; if (!mode) mode = 2; }
      d.a = ((Math.round((at - turn(d)) / TURN * 36) % 36) + 36) % 36;
    }
    function at(d, w, h) { var a = d.a * TURN / 36 + turn(d), k = 0.3 + 0.7 * d.r / 9; return { x: w / 2 + Math.sin(a) * (w / 2 - 34) * k, y: h / 2 - Math.cos(a) * (h / 2 - 20) * k }; }
    function lifted(d) { return (d.h - 4) * 6; }   // how far above its spot it's drawn
    function paint() {
      var w = cv.clientWidth, h = cv.clientHeight, r = Math.min(2, window.devicePixelRatio || 1), c = cv.getContext('2d'); if (!w) return;
      if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); } c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
      c.strokeStyle = 'rgba(148,163,184,.28)'; c.lineWidth = 1; [0.3, 0.69, 1].forEach(function (k) { c.beginPath(); c.ellipse(w / 2, h / 2, (w / 2 - 34) * k, (h / 2 - 20) * k, 0, 0, TURN); c.stroke(); });
      c.fillStyle = '#e2e8f0'; c.beginPath(); c.arc(w / 2, h / 2, 9, 0, TURN); c.fill(); c.beginPath(); c.moveTo(w / 2 - 4, h / 2 - 7); c.lineTo(w / 2, h / 2 - 14); c.lineTo(w / 2 + 4, h / 2 - 7); c.fill();
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 11px system-ui,sans-serif';
      dots.forEach(function (d, i) {
        var p = at(d, w, h), t = o.parts[i].name, tw = c.measureText(t).width + 16; p.x = clamp(p.x, tw / 2 + 2, w - tw / 2 - 2); var L = lifted(d); if (L) { c.strokeStyle = o.parts[i].color; c.lineWidth = 2; c.globalAlpha = 0.6; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x, p.y - L); c.stroke(); c.beginPath(); c.ellipse(p.x, p.y, 9, 4, 0, 0, TURN); c.stroke(); p.y = clamp(p.y - L, 12, h - 12); } c.globalAlpha = mode ? 1 : 0.5; c.fillStyle = o.parts[i].color; c.beginPath();
        c.moveTo(p.x - tw / 2 + 11, p.y - 11); c.lineTo(p.x + tw / 2 - 11, p.y - 11); c.arc(p.x + tw / 2 - 11, p.y, 11, -Math.PI / 2, Math.PI / 2); c.lineTo(p.x - tw / 2 + 11, p.y + 11); c.arc(p.x - tw / 2 + 11, p.y, 11, Math.PI / 2, Math.PI * 1.5); c.closePath(); c.fill();
        if (i === pick) { c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke(); } c.fillStyle = '#0b0e15'; c.fillText(t, p.x, p.y + 0.5); c.globalAlpha = 1;
      });
    }
    function wake() { if (drawing || !open) return; drawing = true; (function f() { if (!open) { drawing = false; return; } paint(); var c = o.ctx(); if (mode === 1 && c && c.state === 'running') requestAnimationFrame(f); else drawing = false; })(); }
    S.wake = wake; window.addEventListener('resize', wake); window.addEventListener('pointerup', function () { setTimeout(wake, 250); });   // the first tap on Play starts the audio, and the picture with it
    var hold = null;
    function pos(e) { var b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top, w: b.width, h: b.height }; }
    cv.addEventListener('pointerdown', function (e) {
      e.preventDefault(); var p = pos(e), best = 34; hold = null; dots.forEach(function (d, i) { var q = at(d, p.w, p.h), k = Math.hypot((q.x - p.x) * 0.7, q.y - lifted(d) - p.y); if (k < best) { best = k; hold = { i: i, x: p.x, y: p.y, moved: false }; } });
      if (hold) try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    });
    cv.addEventListener('pointermove', function (e) {
      if (!hold) return; var p = pos(e); if (!hold.moved && Math.hypot(p.x - hold.x, p.y - hold.y) < 7) return; hold.moved = true;
      var d = dots[hold.i], dx = (p.x - p.w / 2) / (p.w / 2 - 34), dy = (p.y + lifted(d) - p.h / 2) / (p.h / 2 - 20), a = Math.atan2(dx, -dy) - turn(d);
      d.a = ((Math.round(a / TURN * 36) % 36) + 36) % 36; d.r = clamp(Math.round((Math.hypot(dx, dy) - 0.3) / 0.7 * 9), 0, 9); if (!mode) mode = 2; changed();
    });
    cv.addEventListener('pointerup', function () { if (hold && !hold.moved) { pick = pick === hold.i ? -1 : hold.i; sync(); wake(); } hold = null; });
    cv.addEventListener('pointercancel', function () { hold = null; });
    if (!o.whole && !o.solo) window.sonicStage = S; sync(); return S;
  }
  window.SonicStage = SonicStage;
})();

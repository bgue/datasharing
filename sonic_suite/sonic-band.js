/* ============================================================
   Sonic Suite: a backing band (sonic-band.js)
   A style = a groove + a chord progression + a mode, so whatever you play on top fits.
   Needs sonic-drums.js.

   const band = SonicBand.create({ core, mount: el, style: 'pop4', onChord(chord, i) {}, onChange() {} });
     core only has to offer ctx(), out(), noise() and stepDur().
     silent: true = keep the chords but play nothing; the page plays the parts itself, using:
   band.pattern(abs)      { k, s, h, b, c } one character each: what the style's kick, snare, hat, bass and chords do now
   band.bass(ch, abs)     midi of a bass character
   band.gap(what, abs)    steps until that part's next note
   band.step(abs, t)      call for every 16th note (SonicCore's onStep). Sets the chord, plays the band.
   band.swing(step)       seconds to push a note back so it swings with the band
   band.chord()           { root, type, roman, name, tones } now (root = midi, octave 3)
   band.note(i)           midi of the i-th friendly note above the chord root (0..7 is about two octaves)
   band.scaleNote(i)      midi of the i-th note of the style's mode, from the key note
   band.isSafe(midi)      is this note in the chord that is playing?
   band.params() / band.load(p)   for loop links
   band.midi(steps)       the band's notes for SonicExport
   ============================================================ */
(function () {
  'use strict';
  var MODES = {
    major:      { name: 'major scale', s: [0, 2, 4, 5, 7, 9, 11] },
    minor:      { name: 'natural minor', s: [0, 2, 3, 5, 7, 8, 10] },
    dorian:     { name: 'Dorian mode', s: [0, 2, 3, 5, 7, 9, 10] },
    phrygian:   { name: 'Phrygian mode', s: [0, 1, 3, 5, 7, 8, 10] },
    mixolydian: { name: 'Mixolydian mode', s: [0, 2, 4, 5, 7, 9, 10] },
    harmonic:   { name: 'harmonic minor', s: [0, 2, 3, 5, 7, 8, 11] },
    blues:      { name: 'blues scale', s: [0, 3, 5, 6, 7, 10] },
    pent:       { name: 'minor pentatonic', s: [0, 3, 5, 7, 10] }
  };
  var TYPES = {
    maj: ['', [0, 4, 7]], min: ['m', [0, 3, 7]], p5: ['5', [0, 7]], dom7: ['7', [0, 4, 7, 10]],
    maj7: ['maj7', [0, 4, 7, 11]], min7: ['m7', [0, 3, 7, 10]], m7b5: ['m7♭5', [0, 3, 6, 10]]
  };
  // A chord is 'roman:type'. One chord per bar.
  var ROMAN = { I: [1, 0], II: [2, 2], III: [3, 4], IV: [4, 5], V: [5, 7], VI: [6, 9], VII: [7, 11] };
  // Patterns are 16 steps: x = hit, X = accent, . = rest. Bass: r root, 5 fifth, o octave, 3 third, a = a step below the next root.
  var STYLES = [
    { id: 'pop4', group: 'Pop', name: 'Four-chord pop', bpm: 108, key: 0, mode: 'major', prog: 'I:maj V:maj vi:min IV:maj', kit: 1,
      k: 'X.....x.X.......', s: '....X.......X...', h: 'x.x.x.x.x.x.x.x.', b: 'r.....r.r.....r.', c: 'x...............', about: 'Half the songs on the radio have used these four chords.' },
    { id: 'popsad', group: 'Pop', name: 'Sad pop', bpm: 92, key: 9, mode: 'minor', prog: 'i:min ♭VI:maj ♭III:maj ♭VII:maj', kit: 0,
      k: 'X.........x.....', s: '........X.......', h: 'x.x.x.xxx.x.x.x.', b: 'r.......r.....r.', c: 'x.......x.......', about: 'The same four chords as Four-chord pop, but starting from the minor one.' },
    { id: 'fifties', group: 'Pop', name: 'Fifties slow dance', bpm: 84, key: 0, mode: 'major', prog: 'I:maj vi:min IV:maj V:maj', kit: 1, swing: 1,
      k: 'X.......X.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.', b: 'r...5...r...5...', c: 'x.x.x.x.x.x.x.x.', about: 'Every school dance in 1958.' },
    { id: 'canon', group: 'Pop', name: 'Canon chords', bpm: 80, key: 2, mode: 'major', prog: 'I:maj V:maj vi:min iii:min IV:maj I:maj IV:maj V:maj', kit: 1,
      k: 'X.......x.......', s: '........x.......', h: '....x.......x...', b: 'r.......5.......', c: 'x...x...x...x...', about: 'From Pachelbel’s Canon, over 300 years old. Pop songs still borrow it.' },
    { id: 'jazz251', group: 'Jazz', name: 'Two-five-one', bpm: 126, key: 0, mode: 'major', prog: 'ii:min7 V:dom7 I:maj7 I:maj7', kit: 1, swing: 1, ride: 1,
      k: 'x.......x.......', s: '..........x.....', h: 'x...x.x.x...x.x.', b: 'r...3...5...a...', c: 'x.....x.........', about: 'The most common move in jazz. Two chords lean, the third one lands.' },
    { id: 'jazzmin', group: 'Jazz', name: 'Minor two-five-one', bpm: 112, key: 0, mode: 'harmonic', prog: 'ii:m7b5 V:dom7 i:min7 i:min7', kit: 1, swing: 1, ride: 1,
      k: 'x.......x.......', s: '......x.........', h: 'x...x.x.x...x.x.', b: 'r...3...5...a...', c: 'x.........x.....', about: 'The same move in a minor key. Good for pretending you are a detective.' },
    { id: 'turn', group: 'Jazz', name: 'Turnaround', bpm: 138, key: 10, mode: 'major', prog: 'I:maj7 vi:min7 ii:min7 V:dom7', kit: 1, swing: 1, ride: 1,
      k: 'x.......x.......', s: '....x.........x.', h: 'x...x.x.x...x.x.', b: 'r...3...5...a...', c: 'x.....x...x.....', about: 'Goes round and round, so jazz players use it to end a verse and start the next.' },
    { id: 'dorian', group: 'Jazz', name: 'Dorian groove', bpm: 104, key: 2, mode: 'dorian', prog: 'i:min7 IV:dom7', kit: 1,
      k: 'X..x..x...x.....', s: '....X..x.x..X...', h: 'xxxxxxxxxxxxxxxx', b: 'r..r..o...r..5..', c: '..x...x...x.....', about: 'Two chords is plenty if the bass player is having a good time.' },
    { id: 'blues', group: 'Blues', name: 'Twelve-bar blues', bpm: 112, key: 4, mode: 'blues', prog: 'I:dom7 I:dom7 I:dom7 I:dom7 IV:dom7 IV:dom7 I:dom7 I:dom7 V:dom7 IV:dom7 I:dom7 V:dom7', kit: 1, swing: 1,
      k: 'X.......X.......', s: '....X.......X...', h: 'x.x.x.x.x.x.x.x.', b: 'r...3...5...3...', c: 'x.....x.........', about: 'Twelve bars long. Rock and roll starts here.' },
    { id: 'gallop', group: 'Metal', name: 'Metal gallop', bpm: 148, key: 4, mode: 'minor', prog: 'i:p5 ♭VI:p5 ♭VII:p5 i:p5', kit: 1, fuzz: 1,
      k: 'X.xxX.xxX.xxX.xx', s: '....X.......X...', h: 'x...x...x...x...', b: 'r.rrr.rrr.rrr.rr', c: 'X.xxX.xxX.xxX.xx', about: 'Count “one, three-and, two, three-and” until it sounds like horses.' },
    { id: 'phryg', group: 'Metal', name: 'Evil half-step', bpm: 132, key: 4, mode: 'phrygian', prog: 'i:p5 ♭II:p5 i:p5 ♭VII:p5', kit: 1, fuzz: 1,
      k: 'X.x.X.x.X.x.X.x.', s: '........X.......', h: 'x...x...x...x...', b: 'r.r.r.r.r.r.r.r.', c: 'X.x.x.X.x.x.X...', about: 'The second chord is one fret above home. That is where the menace comes from.' },
    { id: 'doom', group: 'Metal', name: 'Slow doom', bpm: 66, key: 2, mode: 'blues', prog: 'i:p5 i:p5 ♭V:p5 ♭III:p5', kit: 1, fuzz: 1,
      k: 'X.........x.....', s: '........X.......', h: 'x...x...x...x...', b: 'r.........r.....', c: 'X.........x.....', about: 'The third chord is a tritone from home, the interval people used to call the devil’s.' },
    { id: 'free', group: 'No band', name: 'Just me', bpm: 100, key: 9, mode: 'pent', prog: 'i:min', off: 1, about: 'No drums, no chords. Five notes that get along.' }
  ];
  var KEYS_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'], KEYS_MIN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
  var LET = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], LPC = [0, 2, 4, 5, 7, 9, 11];
  function hz(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function spell(keyName, degree, pc) {   // the letter follows the chord number, so ♭VI in A is F and never E♯
    var li = (LET.indexOf(keyName[0]) + degree - 1) % 7, d = ((pc - LPC[li]) % 12 + 18) % 12 - 6;
    return d === 0 ? LET[li] : d === 1 ? LET[li] + '♯' : d === -1 ? LET[li] + '♭' : KEYS_FLAT[pc];
  }
  function isMinor(st) { return MODES[st.mode].s.indexOf(3) >= 0 && !/^I/.test(st.prog); }
  function keyName(st, key) { return (isMinor(st) ? KEYS_MIN : KEYS_FLAT)[key]; }
  function build(st, key) {
    var kn = keyName(st, key);
    return st.prog.split(' ').map(function (c) {
      var p = c.split(':'), flat = p[0].indexOf('♭') === 0, r = ROMAN[p[0].replace('♭', '').toUpperCase()], semi = r[1] - (flat ? 1 : 0), T = TYPES[p[1]];
      var pc = (key + semi) % 12, root = 48 + pc; if (root > 55) root -= 12;   // 44..55: chords stay in one register
      return { root: root, pc: pc, type: p[1], roman: p[0] + (p[1] === 'dom7' || p[1] === 'min7' ? '7' : p[1] === 'maj7' ? 'maj7' : p[1] === 'm7b5' ? 'ø7' : ''), name: spell(kn, r[0], pc) + T[0], tones: T[1] };
    });
  }

  var CSS = '.sb-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}' +
    '.sb-row select,.sb-btn{font:600 13px system-ui,sans-serif;color:#f1f5f9;background:#1f2430;border:1px solid rgba(203,213,225,.18);border-radius:10px;padding:8px 10px;max-width:100%}' +
    '.sb-row select option{background:#111827}.sb-btn{cursor:pointer}.sb-btn[aria-pressed=true]{outline:2px solid var(--sc-accent,#a78bfa)}' +
    '.sb-chords{display:grid;gap:5px;margin-top:8px}.sb-chord{border-radius:10px;padding:6px 2px;text-align:center;background:#1a1e2a;border:1px solid rgba(203,213,225,.12);font:700 14px system-ui,sans-serif;color:#cbd5e1;overflow:hidden}' +
    '.sb-chord small{display:block;font:600 11px ui-monospace,Menlo,monospace;color:#94a3b8}.sb-chord.on{background:var(--sc-accent,#a78bfa);color:#0b0d14}.sb-chord.on small{color:#0b0d14}' +
    '.sb-about{font:12px/1.45 system-ui,sans-serif;color:#94a3b8;margin:8px 0 0}';

  function create(o) {
    var core = o.core, st, key = 0, prog = [], at = 0, playing = !o.silent, fuzz = null, B = {};
    function find(id) { for (var i = 0; i < STYLES.length; i++) if (STYLES[i].id === id) return STYLES[i]; return null; }
    function setStyle(id, k) { st = find(id) || STYLES[0]; key = k == null ? st.key : k; prog = build(st, key); at = 0; render(); }
    B.style = function () { return st; };
    B.key = function () { return key; };
    B.chord = function () { return prog[at % prog.length]; };
    B.chords = function () { return prog; };
    B.set = function (id, k) { setStyle(id, k); if (o.onChord) o.onChord(B.chord(), 0); };
    B.swing = function (step) { return st.swing ? [0, 0, 0.66, 0.33][step % 4] * core.stepDur() : 0; };
    B.chordAt = function (abs) { return prog[Math.floor(Math.max(0, abs) / 16) % prog.length]; };
    B.note = function (i, abs) {
      var c = abs == null ? B.chord() : B.chordAt(abs), t = st.off ? MODES[st.mode].s : c.tones, base = st.off ? 48 + key : c.root + 12;
      return base + 12 * Math.floor(i / t.length) + t[i % t.length];
    };
    B.scaleNote = function (i) { var s = MODES[st.mode].s, n = s.length; return 60 + (key > 6 ? key - 12 : key) + 12 * Math.floor(i / n) + s[((i % n) + n) % n]; };
    B.scaleLen = function () { return MODES[st.mode].s.length; };
    B.isSafe = function (m) { var c = B.chord(); return c.tones.some(function (t) { return (c.pc + t - m) % 12 === 0; }); };
    var PLAIN = { k: 'X.......X.......', s: '....X.......X...', h: 'x.x.x.x.x.x.x.x.', b: 'r.....r.5.....r.', c: 'x.......x.......' };   // for styles without a band
    B.pattern = function (abs) { var s = ((abs % 16) + 16) % 16, p = st.off ? PLAIN : st; return { k: p.k[s], s: p.s[s], h: p.h[s], b: p.b[s], c: p.c[s], ride: !!st.ride }; };
    B.bass = function (ch, abs) { return bassNote(ch, B.chordAt(abs), B.chordAt(abs + 16)); };
    B.gap = function (what, abs) { return gap((st.off ? PLAIN : st)[what], abs % 16); };
    B.keyName = function () { return keyName(st, key); };

    // ---------- playing ----------
    function env(g, t, pk, dc, at2) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(pk, t + (at2 || 0.004)); g.gain.exponentialRampToValueAtTime(0.0001, t + dc); }
    function bassNote(ch, c, next) { return c.root - 12 + (ch === '5' ? (c.tones.indexOf(6) > 0 ? 6 : 7) : ch === 'o' ? 12 : ch === '3' ? (c.tones[1] === 7 ? 7 : c.tones[1]) : ch === 'a' ? 0 : 0) + (ch === 'a' ? next.root - c.root - 1 : 0); }
    function bass(m, t, len) {
      var ctx = core.ctx(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(st.fuzz ? 1400 : 900, t); lp.frequency.exponentialRampToValueAtTime(320, t + 0.25);
      env(g, t, 0.34, len); lp.connect(g); g.connect(core.out());
      ['triangle', st.fuzz ? 'sawtooth' : 'sine'].forEach(function (ty, i) { var os = ctx.createOscillator(); os.type = ty; os.frequency.value = hz(m) * (i && !st.fuzz ? 2 : 1); var og = ctx.createGain(); og.gain.value = i ? (st.fuzz ? 0.35 : 0.3) : 1; os.connect(og); og.connect(lp); os.start(t); os.stop(t + len + 0.05); });
    }
    function chord(c, t, len, hard) {
      var ctx = core.ctx(), g = ctx.createGain(), notes;
      if (st.fuzz) {   // two saws through a clipper, muted on the small hits
        var ws = ctx.createWaveShaper(), lp = ctx.createBiquadFilter(), pre = ctx.createGain();
        if (!fuzz) { fuzz = new Float32Array(512); for (var i = 0; i < 512; i++) fuzz[i] = Math.tanh((i / 255.5 - 1) * 5); }
        ws.curve = fuzz; lp.type = 'lowpass'; lp.frequency.value = hard ? 3000 : 900; pre.gain.value = 0.5;
        pre.connect(ws); ws.connect(lp); lp.connect(g); g.connect(core.out()); env(g, t, hard ? 0.1 : 0.09, hard ? len : 0.09, 0.003);
        notes = [c.root - 12, c.root - 5, c.root];
        notes.forEach(function (m, k) { var os = ctx.createOscillator(); os.type = 'sawtooth'; os.frequency.value = hz(m); os.detune.value = k * 4 - 4; os.connect(pre); os.start(t); os.stop(t + len + 0.05); });
        return;
      }
      env(g, t, 0.075, len, 0.006); g.connect(core.out());
      c.tones.forEach(function (iv) {   // electric piano: sine plus a quick bright tick
        var m = c.root + iv + (c.root + iv < 52 ? 12 : 0), os = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = ctx.createGain();
        os.type = 'triangle'; os.frequency.value = hz(m); o2.type = 'sine'; o2.frequency.value = hz(m) * 4; env(g2, t, 0.25, 0.12, 0.002);
        os.connect(g); o2.connect(g2); g2.connect(g); os.start(t); os.stop(t + len + 0.05); o2.start(t); o2.stop(t + 0.2);
      });
    }
    function gap(pat, s) { for (var k = 1; k < 16; k++) if (pat[(s + k) % 16] !== '.') return k; return 16; }
    // Everything the band does on one step: [what, value, length in steps]
    function events(abs) {
      if (st.off) return [];
      var s = abs % 16, c = B.chordAt(abs), next = B.chordAt(abs + 16), out = [];
      if (st.k[s] !== '.') out.push(['drum', 'kick', st.k[s] === 'X' ? 0.9 : 0.6]);
      if (st.s[s] !== '.') out.push(['drum', st.ride && st.s[s] === 'x' ? 'rim' : 'snare', st.s[s] === 'X' ? 0.8 : 0.35]);
      if (st.h[s] !== '.') out.push(['drum', st.ride ? 'ride' : 'hat', s % 4 === 0 ? 0.5 : 0.3]);
      if (st.ride && (s === 4 || s === 12)) out.push(['drum', 'hat', 0.4]);
      if (st.b[s] !== '.') out.push(['bass', bassNote(st.b[s], c, next), gap(st.b, s)]);
      if (st.c[s] !== '.') out.push(['chord', c, gap(st.c, s), st.c[s] === 'X']);
      return out;
    }
    B.step = function (abs, t) {
      if (abs < 0) { at = 0; return; }
      var i = Math.floor(abs / 16) % prog.length;
      if (i !== at || abs === 0) { at = i; var wait = Math.max(0, (t - core.ctx().currentTime) * 1000), c = B.chord(); setTimeout(function () { light(i); if (o.onChord) o.onChord(c, i); }, wait); }
      if (!playing) return;
      t += B.swing(abs % 16);
      events(abs).forEach(function (e) {
        if (e[0] === 'drum') window.SonicDrums.play(core, st.kit, e[1], t, e[2] * 0.8, e[1] === 'hat' ? 0.25 : e[1] === 'ride' ? -0.25 : 0);
        else if (e[0] === 'bass') bass(e[1], t, Math.min(1.6, e[2] * core.stepDur() * 0.95));
        else chord(e[1], t, Math.min(3, Math.max(0.12, e[2] * core.stepDur() * 0.95)), e[3]);
      });
    };
    B.steps = function () { return prog.length * 16; };
    B.midi = function (steps) {
      if (!playing || st.off) return [];
      var dr = { name: 'Band drums', drum: true, notes: [] }, ba = { name: 'Band bass', program: st.fuzz ? 34 : 32, notes: [] }, ch = { name: 'Band chords', program: st.fuzz ? 30 : 4, notes: [] };
      for (var a = 0; a < steps; a++) {
        var sw = B.swing(a % 16) / core.stepDur();
        events(a).forEach(function (e) {
          if (e[0] === 'drum') dr.notes.push({ at: a + sw, len: 1, n: window.SonicExport.DRUM[e[1]], v: e[2] });
          else if (e[0] === 'bass') ba.notes.push({ at: a + sw, len: e[2] * 0.95, n: e[1], v: 0.8 });
          else (st.fuzz ? [-12, -5, 0] : e[1].tones).forEach(function (iv) { ch.notes.push({ at: a + sw, len: e[2] * 0.95, n: e[1].root + iv + (!st.fuzz && e[1].root + iv < 52 ? 12 : 0), v: e[3] ? 0.85 : 0.55 }); });
        });
      }
      return [dr, ba, ch];
    };

    // ---------- controls ----------
    var ui = null, cells = [];
    if (o.mount) {
      if (!document.getElementById('sb-style')) { var se = document.createElement('style'); se.id = 'sb-style'; se.textContent = CSS; document.head.appendChild(se); }
      ui = { style: document.createElement('select'), key: document.createElement('select'), on: document.createElement('button'), row: document.createElement('div'), chords: document.createElement('div'), about: document.createElement('p') };
      ui.style.className = 'sb-style'; ui.style.setAttribute('aria-label', 'Style'); ui.key.setAttribute('aria-label', 'Key'); ui.key.className = 'sb-key';
      var groups = {};
      STYLES.forEach(function (x) { if (o.silent && x.off) return; if (!groups[x.group]) { groups[x.group] = document.createElement('optgroup'); groups[x.group].label = x.group; ui.style.appendChild(groups[x.group]); } groups[x.group].appendChild(new Option(x.name, x.id)); });
      // The looper's own Play is folded away, so the band gets one
      if (o.core && o.core.play && o.core.stop && o.core.isPlaying) {
        var go = document.createElement('button'), was = null; go.type = 'button'; go.className = 'sb-btn'; ui.row.appendChild(go);
        go.onclick = function () { if (o.core.isPlaying()) o.core.stop(); else o.core.play(); tell(); };
        var tell = function () { var on = o.core.isPlaying(); if (on === was) return; was = on; go.textContent = on ? '■ Stop' : '▶ Start'; }; tell(); setInterval(tell, 250);
      }
      ui.on.type = 'button'; ui.on.className = 'sb-btn'; ui.row.className = 'sb-row'; ui.chords.className = 'sb-chords'; ui.about.className = 'sb-about';
      ui.row.appendChild(ui.style); ui.row.appendChild(ui.key); ui.row.appendChild(ui.on);
      [ui.row, ui.chords, ui.about].forEach(function (e) { o.mount.appendChild(e); });
      ui.style.onchange = function () { setStyle(ui.style.value); if (o.onChord) o.onChord(B.chord(), 0); if (o.onChange) o.onChange(true); };
      ui.key.onchange = function () { setStyle(st.id, +ui.key.value); if (o.onChord) o.onChord(B.chord(), 0); if (o.onChange) o.onChange(false); };
      ui.on.onclick = function () { playing = !playing; render(); if (o.onChange) o.onChange(false); };
    }
    function light(i) { cells.forEach(function (c, k) { c.classList.toggle('on', k === i); }); }
    function render() {
      if (!ui) return;
      ui.style.value = st.id;
      ui.key.innerHTML = ''; (isMinor(st) ? KEYS_MIN : KEYS_FLAT).forEach(function (n, i) { ui.key.add(new Option('Key of ' + n, i)); }); ui.key.value = String(key);
      ui.on.textContent = playing ? '🥁 Band: on' : '🥁 Band: off'; ui.on.setAttribute('aria-pressed', String(playing)); ui.on.style.display = st.off || o.silent ? 'none' : '';
      ui.chords.innerHTML = ''; ui.chords.style.display = st.off ? 'none' : ''; ui.chords.style.gridTemplateColumns = 'repeat(' + (prog.length === 2 ? 2 : 4) + ',minmax(0,1fr))';
      cells = prog.map(function (c) { var d = document.createElement('div'); d.className = 'sb-chord'; d.textContent = c.name; var s = document.createElement('small'); s.textContent = c.roman; d.appendChild(s); ui.chords.appendChild(d); return d; });
      light(at);
      ui.about.textContent = st.about + ' Notes come from the ' + keyName(st, key) + ' ' + MODES[st.mode].name + '.';
    }
    B.params = function () { return { style: st.id, key: key, band: playing ? 1 : 0 }; };
    B.load = function (p) { var k = +p.get('key'); playing = !o.silent && p.get('band') !== '0'; setStyle(find(p.get('style')) ? p.get('style') : 'free', p.has('key') && k >= 0 && k < 12 ? Math.floor(k) : null); };
    setStyle(o.style || 'pop4');
    return B;
  }
  window.SonicBand = { create: create, STYLES: STYLES, MODES: MODES };
})();

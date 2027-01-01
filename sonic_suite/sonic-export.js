/* ============================================================
   Sonic Suite: take a loop to GarageBand (sonic-export.js)
   Notes go out as a General MIDI file, sound goes out as WAV files.

   SonicExport.midi({ bpm, data, tracks: [{ name, program, drum, notes: [{ at, len, n, v }] }] }) -> Uint8Array
     data = text of ours, tucked into the file where other apps skip it
     at, len are in 16th notes; n = midi note; v = 0..1; program = General MIDI number, 0-based
   SonicExport.saveMidi(song, fileName)            share sheet on phones, download elsewhere
   SonicExport.midiData(bytes)                     -> that text, or null
   SonicExport.wav(channels, rate)                 Float32Arrays -> 16-bit WAV bytes
   SonicExport.mp3([left, right], rate, onto)      -> a promise of MP3 bytes
   SonicExport.saveFile({ name, bytes, type })     share sheet on phones, download elsewhere
   SonicExport.saveWavs(files, name)               one file per layer (a zip when it can't share)
   SonicExport.menu(title, items)                  the sheet behind the "…" button; items: [label, what it does, more words], or [heading]
   SonicExport.more(tape items, help kind)         the whole "…" menu for this synth
   SonicExport.share({ url, text, title })         the sheet behind every "Send": a QR code, Send as message and Copy. more: [words, [[label, fn], ...]] adds a row
   SonicExport.DRUM                                drum name -> General MIDI drum note
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicExport) return;
  var DRUM = { kick: 36, rim: 37, snare: 38, clap: 39, floor: 43, hat: 42, tom2: 47, openhat: 46, tom1: 50, crash: 49, ride: 51, cowbell: 56, conga: 64, congahi: 63, bongo: 60, shaker: 70, wood: 76, tri: 81 };
  var PPQ = 480, TICK = PPQ / 4;
  function str(s) { var a = []; s = s.replace(/[^\x20-\x7e]/g, '').replace(/ +/g, ' ').trim(); for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); return a; }
  // 0x7D is the MIDI maker number for "nobody in particular". Then our mark, then plain ASCII JSON.
  var MARK = '\x7dSONICTAPE:';
  function ascii(s) { s = s.replace(/[\u0080-\uffff]/g, function (c) { return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4); }); var a = new Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function midiData(u) {
    if (u.length < 14 || u[0] !== 0x4d || u[1] !== 0x54 || u[2] !== 0x68 || u[3] !== 0x64) return null;
    for (var i = 14; i < u.length - MARK.length; i++) {
      for (var k = 0; k < MARK.length && u[i + k] === MARK.charCodeAt(k); k++);
      if (k < MARK.length) continue;
      var len = 0, j = i - 1, mul = 1;   // the length sits just before it, 7 bits a byte, last byte first
      do { len += (u[j] & 127) * mul; mul *= 128; j--; } while (j > 0 && u[j] & 128 && mul < 1e9);
      var end = i + len, s = '';
      if (end > u.length) return null;
      for (var p = i + MARK.length; p < end; p += 8192) s += String.fromCharCode.apply(null, u.subarray(p, Math.min(end, p + 8192)));
      return s;
    }
    return null;
  }
  function vlq(v) { var a = [v & 127]; while ((v >>= 7) > 0) a.unshift((v & 127) | 128); return a; }
  function u32(v) { return [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; }
  function chunk(id, body) { return str(id).concat(u32(body.length), body); }
  function meta(type, bytes) { return [0, 0xff, type].concat(vlq(bytes.length), bytes); }

  function midi(song) {
    var tracks = song.tracks.filter(function (t) { return t.notes.length; }), us = Math.round(60e6 / song.bpm), nextCh = 0;
    var out = chunk('MThd', [0, 1, 0, tracks.length + 1, PPQ >> 8, PPQ & 255]);
    out = out.concat(chunk('MTrk', meta(0x51, [us >> 16 & 255, us >> 8 & 255, us & 255]).concat(meta(0x58, [4, 2, 24, 8]), song.data ? meta(0x7f, ascii(MARK + song.data)) : [], meta(0x2f, []))));
    tracks.forEach(function (t) {
      var ch = t.drum ? 9 : nextCh; if (!t.drum) { nextCh = (nextCh + 1) % 16; if (nextCh === 9) nextCh = 10; }
      var ev = [], last = {};
      t.notes.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (x) {
        var n = Math.max(0, Math.min(127, Math.round(x.n))), on = Math.max(0, Math.round(x.at * TICK)), off = on + Math.max(20, Math.round(x.len * TICK));
        var prev = last[n]; if (prev && prev.off.t > on) { if (prev.on.t === on) return; prev.off.t = on; }   // the same key can't be down twice
        var e = { on: { t: on, o: 1, b: [0x90 | ch, n, Math.max(1, Math.min(127, Math.round((x.v == null ? 0.8 : x.v) * 127)))] }, off: { t: off, o: 0, b: [0x80 | ch, n, 0] } };
        last[n] = e; ev.push(e.on, e.off);
      });
      ev.sort(function (a, b) { return a.t - b.t || a.o - b.o; });
      var body = meta(3, str(t.name || 'Track')).concat(t.drum ? [] : [0, 0xc0 | ch, t.program || 0]), now = 0;
      ev.forEach(function (e) { body = body.concat(vlq(e.t - now), e.b); now = e.t; });
      out = out.concat(chunk('MTrk', body.concat(meta(0x2f, []))));
    });
    return new Uint8Array(out);
  }

  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }
  // Resolves to 'shared', 'saved' or 'cancelled'
  function deliver(files, fallback) {
    var list = files.map(function (f) { return new File([f.bytes], f.name, { type: f.type }); }), ok = false;
    // Desktop browsers have a share sheet too, but nobody looks for a file there.
    try { ok = !!navigator.share && navigator.maxTouchPoints > 0 && navigator.canShare && navigator.canShare({ files: list }); } catch (e) {}
    function save() { fallback(); return 'saved'; }
    return ok ? navigator.share({ files: list }).then(function () { return 'shared'; }, function (e) { return e && e.name === 'AbortError' ? 'cancelled' : save(); }) : Promise.resolve(save());
  }

  function saveFile(f) { return deliver([f], function () { download(new Blob([f.bytes], { type: f.type }), f.name); }).then(function (r) { if (r === 'shared') out('sound', f.name + f.bytes.length, f.name); else if (r === 'saved' && window.SonicLog) window.SonicLog.note('sound', f.name); return r; }); }
  // [left, right] -> mp3 bytes, a little at a time so the page keeps moving. onto(0..1) hears how far it is.
  function mp3(chs, rate, onto) {
    if (rate !== 44100 && rate !== 48000 && rate !== 32000) {   // an mp3 can't hold the other speeds
      var k = rate / 48000, len = Math.floor(chs[0].length / k); rate = 48000;
      chs = chs.map(function (c) { var o = new Float32Array(len); for (var i = 0; i < len; i++) { var x = i * k, j = x | 0; o[i] = c[j] + ((c[j + 1] || 0) - c[j]) * (x - j); } return o; });
    }
    return script('vendor/lame.js', function () { return window.lamejs; }).then(function () {
      return new Promise(function (ok, no) {
        if (!window.lamejs) return no(new Error('no encoder'));
        var enc = new window.lamejs.Mp3Encoder(2, rate, 256), n = chs[0].length, at = 0, STEP = 1152, parts = [];
        var ints = function (c) { var a = new Int16Array(Math.min(STEP, n - at)); for (var i = 0; i < a.length; i++) a[i] = Math.max(-1, Math.min(1, c[at + i])) * 32767; return a; };
        (function go() {
          try {
            var until = Date.now() + 40;
            while (at < n && Date.now() < until) { parts.push(new Uint8Array(enc.encodeBuffer(ints(chs[0]), ints(chs[1])))); at += STEP; }
            if (at < n) { if (onto) onto(at / n); setTimeout(go, 0); return; }
            parts.push(new Uint8Array(enc.flush()));
          } catch (e) { return no(e); }
          var out = new Uint8Array(parts.reduce(function (s, p) { return s + p.length; }, 0)), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; }); ok(out);
        })();
      });
    });
  }

  function help(kind) {
    var s = document.createElement('div');
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.className = 'sx-sheet';
    s.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:90;padding:16px';
    s.innerHTML = '<div style="background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;max-width:440px;width:100%;font:14px/1.5 system-ui,sans-serif"><b>Getting it into GarageBand</b>' +
      '<p style="margin:8px 0 4px"><b>iPhone or iPad:</b> choose “Save to Files”. In GarageBand open a song, go to the tracks view, tap the loop button, then Files, and drag it in. Set the song section to Automatic first or it gets cut short.</p>' +
      '<p style="margin:4px 0"><b>Mac:</b> drag the file into an open GarageBand song.</p>' +
      '<p style="margin:4px 0 12px;color:#cbd5e1">' + (kind === 'midi' ? 'It carries the notes, not our sounds. GarageBand may start every part as a keyboard, so pick a drum kit for the drum part.' : 'Each layer is its own sound file. Set the GarageBand song to the same BPM so the bars line up.') + '</p>' +
      '<button type="button" style="font:700 14px system-ui;width:100%;padding:11px;border-radius:12px;border:0;background:#2563eb;color:#fff;cursor:pointer">Got it</button></div>';
    s.querySelector('button').onclick = function () { s.remove(); };
    s.onclick = function (e) { if (e.target === s) s.remove(); };
    document.body.appendChild(s);
  }
  function helpOnce(kind) { var k = 'sonic-gb-help-' + kind; try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) {} help(kind); }

  function saveMidi(song, name) {
    var bytes = midi(song), blob = new Blob([bytes], { type: 'audio/midi' });
    return deliver([{ bytes: bytes, name: name, type: 'audio/midi' }], function () { download(blob, name); }).then(function (r) { if (r === 'shared') out('midi', name + bytes.length, name); else if (r === 'saved' && window.SonicLog) window.SonicLog.note('midi', name); if (r !== 'cancelled') helpOnce('midi'); return r; });
  }

  // ---------- sound files ----------
  function wav(chs, rate) {
    var n = chs[0].length, c = chs.length, u = new Uint8Array(44 + n * c * 2), v = new DataView(u.buffer), o = 44, i, k, x;
    [['RIFF', 0], ['WAVEfmt ', 8], ['data', 36]].forEach(function (t) { for (var q = 0; q < t[0].length; q++) u[t[1] + q] = t[0].charCodeAt(q); });
    v.setUint32(4, 36 + n * c * 2, true); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); v.setUint32(40, n * c * 2, true);
    for (i = 0; i < n; i++) for (k = 0; k < c; k++) { x = Math.max(-1, Math.min(1, chs[k][i])); v.setInt16(o, Math.round(x * 32767), true); o += 2; }
    return u;
  }
  var crcT = null;
  function crc(u) { if (!crcT) { crcT = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } } var r = -1; for (var i = 0; i < u.length; i++) r = crcT[(r ^ u[i]) & 255] ^ (r >>> 8); return (r ^ -1) >>> 0; }
  function le(v, n) { var a = []; for (var i = 0; i < n; i++) a.push(v >>> (8 * i) & 255); return a; }
  function zip(files) {   // stored, not compressed
    var parts = [], dir = [], off = 0;
    files.forEach(function (f) {
      var nm = str(f.name), common = [20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0x50].concat(le(crc(f.bytes), 4), le(f.bytes.length, 4), le(f.bytes.length, 4), le(nm.length, 2), [0, 0]);
      var head = [0x50, 0x4b, 3, 4].concat(common, nm);
      parts.push(new Uint8Array(head), f.bytes);
      dir = dir.concat([0x50, 0x4b, 1, 2, 20, 0], common, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], le(off, 4), nm);
      off += head.length + f.bytes.length;
    });
    parts.push(new Uint8Array(dir.concat([0x50, 0x4b, 5, 6, 0, 0, 0, 0], le(files.length, 2), le(files.length, 2), le(dir.length, 4), le(off, 4), [0, 0])));
    return new Blob(parts, { type: 'application/zip' });
  }
  function saveWavs(files, name) {
    files = files.map(function (f) { return { bytes: f.bytes, name: f.name, type: 'audio/wav' }; });
    return deliver(files, function () {
      if (files.length === 1) download(new Blob([files[0].bytes], { type: 'audio/wav' }), files[0].name); else download(zip(files), name + '.zip');
    }).then(function (r) { if (r !== 'cancelled') helpOnce('wav'); return r; });
  }
  // ---------- the "…" menu ----------
  // Saving and loading files is for the few people who want it, so those buttons are listed in one sheet.
  // The buttons themselves stay on the page, hidden, and the menu presses them.
  var CSS = '.sx-name{display:flex;flex-direction:column;gap:6px;color:#cbd5e1;text-align:left}.sx-name input{font:16px system-ui,sans-serif;padding:10px;border-radius:12px;background:#07090e;color:#f1f5f9;border:1px solid rgba(203,213,225,.3);width:100%;box-sizing:border-box}.sx-menu form{display:flex;flex-direction:column;gap:10px}.sx-ini{font:800 22px ui-monospace,Menlo,monospace;letter-spacing:.14em;text-align:center;text-transform:uppercase;width:104px;box-sizing:border-box;align-self:center;padding:8px;border-radius:12px;background:#07090e;color:#fde68a;border:1px solid rgba(203,213,225,.3)}.sx-from{display:flex;align-items:center;justify-content:center;gap:10px;color:#cbd5e1}.sx-more{min-width:44px;align-self:stretch;font-weight:800!important}.sx-qr{align-self:center;width:min(270px,72vw);aspect-ratio:1;background:#fff;border-radius:14px;padding:8px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;color:#475569;text-align:center;font-size:14px}.sx-qr svg{width:100%;height:100%;display:block}.sx-menu p{margin:0;text-align:center;color:#cbd5e1}.sx-menu .sx-url{font:12px ui-monospace,Menlo,monospace;color:#fde68a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sx-two{display:flex;gap:10px}.sx-menu .sx-two button{flex:1;text-align:center}.sx-menu .sx-go{background:#2563eb;border-color:transparent}.sx-menu button:disabled{opacity:.5}.sx-menu{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:88;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}' +
    '.sx-menu>div{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;width:100%;max-width:440px;max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:10px;font:14px/1.5 system-ui,sans-serif}' +
    '.sx-menu i{font:800 12px system-ui,sans-serif;color:#facc15;margin:4px 0 -4px}.sx-tag{display:inline-block;margin-left:6px;padding:0 4px;border:1px solid currentColor;border-radius:5px;font:800 10px/1.5 system-ui,sans-serif;vertical-align:1px}.sx-menu b{font-size:16px}.sx-menu button{font:700 14px system-ui,sans-serif;padding:12px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer;text-align:left}' +
    '.sx-menu small{display:block;margin-top:3px;font:400 13px/1.4 system-ui,sans-serif;color:#cbd5e1}.sx-menu .sx-close{background:none;text-align:center}@media (min-width:600px){.sx-menu{align-items:center}}';
  function style() { if (document.getElementById('sx-css')) return; var st = document.createElement('style'); st.id = 'sx-css'; st.textContent = CSS; document.head.appendChild(st); }
  function menu(title, items) {
    var from = document.activeElement, s = document.createElement('div'), c = document.createElement('div'), t = document.createElement('b');
    style();
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }   // the letters play notes on some pages
    s.className = 'sx-menu'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', title);
    t.textContent = title; c.appendChild(t);
    items.concat([['Close', shut]]).forEach(function (x) {
      if (!x[1]) { var h = document.createElement('i'); h.textContent = x[0]; c.appendChild(h); return; }   // a heading
      var b = document.createElement('button'); b.type = 'button'; b.textContent = x[0]; if (x[1] === shut) b.className = 'sx-close';
      if (x[2]) { var d = document.createElement('small'); d.textContent = x[2]; b.appendChild(d); }
      b.onclick = function () { shut(); if (x[1] !== shut) x[1](); }; c.appendChild(b);
    });
    s.onclick = function (e) { if (e.target === s) shut(); };
    s.appendChild(c); document.body.appendChild(s); document.addEventListener('keydown', key, true); c.querySelector('button').focus();
  }
  // Each synth has one … button (on the tape deck, or its own on Pass the Loop). This is the whole menu.
  var HELP = 'GarageBand, Ableton and most music apps can open it.';
  var FOLD = [   // [button or file input on the page, group, words, more words]
    ['#midi', 'loop', 'Loop as a MIDI file (.mid)', 'Only the notes. ' + HELP],
    ['.sc-setup', 'sound', 'Send this set-up', 'A link that opens this synth with your sound, key and speed.'],
    ['#exportMidiBtn', 'sound', 'MIDI file (.mid)', 'Only the notes this synth is set to play. ' + HELP],
    ['#shareMidiBtn', 'sound', 'Send the MIDI file', 'Opens the share sheet, for Messages, Mail or AirDrop.'],
    ['#interopDownloadBtn,#exportPatchBtn,#exportBtn', 'sound', 'Save this sound', 'A small file with your settings on this page.'],
    ['#interopUploadInput,#importPatchInput,#importInput', 'sound', 'Load a sound', 'Open one you saved, or one somebody sent you.'],
    ['#exportJsonBtn', 'sound', 'Save this clay shape', 'A small file with the shape and the steps.'],
    ['#importJsonInput', 'sound', 'Load a clay shape', 'Open a .clay.json file.']
  ];
  var parts = { loop: [], sound: [] }, hasNotes = false, tabs = false;
  function hide(e) { e.style.setProperty('display', 'none', 'important'); }
  function more(tape, kind) {
    var b = [], k = hasNotes ? 'midi' : kind;
    var loops = parts.loop.filter(function (x) { return x.at.offsetParent; });   // Pass the Loop: only once it is finished
    if (loops.length) b = b.concat([['This loop']], loops);
    if (tape && tape.length) b = b.concat([['This tape']], tape);
    b.push(['SoundCloud'], ['MP3 for SoundCloud', function () { script('sonic-cloud.js', function () { return window.SonicCloud; }).then(function () { if (window.SonicCloud) window.SonicCloud.open(); }); }, 'Make a long track from this synth, then upload it.']);
    if (parts.sound.length) b = b.concat([['This sound']], parts.sound);
    if (tabs) {
      var sync = document.getElementById('interopSyncToggleBtn'), ghost = document.getElementById('interopGhostBtn'), room = document.getElementById('interopRoomInput'), on = function (e) { return /: ON/.test(e.textContent) ? '✓ ' : ''; };
      b.push(['Extras'], [on(ghost) + 'Ghost hands', function () { ghost.click(); }, on(ghost) ? 'On. The sliders are moving by themselves. Tap to stop.' : 'The sliders move by themselves.'],
        [on(sync) + 'Match my other tabs', function () { sync.click(); }, on(sync) ? 'On. Load a sound here and your other open synths change to match. Tap to turn it off.' : 'Off. Tap to let your other open synths follow this one.'],
        ['Tab group', function () { var n = window.prompt('Only tabs with the same group name match each other.', room.value); if (n === null) return; room.value = n.trim() || 'studio-alpha'; room.dispatchEvent(new Event('input', { bubbles: true })); room.dispatchEvent(new Event('change', { bubbles: true })); }, 'Now: ' + room.value + '. Only tabs with the same group name match each other.']);
    }
    var smooth = window.sonicSmooth && window.sonicSmooth(); if (window.sonicSmooth) b.push(['Screen'], [smooth ? 'Save battery' : 'Smoother screen', function () { window.sonicSmooth(!smooth); }, smooth ? 'It’s on smooth now. This draws 24 times a second on every synth.' : 'Draws as fast as your screen can, on every synth. Uses more battery.']);
    b.push(['Help']); if (k) b.push(['How to open files in GarageBand', function () { help(k); }]);
    b.push(['Get a fix from Brian', function () { script('sonic-fix.js', function () { return window.SonicFix; }).then(function () { if (window.SonicFix) window.SonicFix.ask(); }); }, 'Say what went wrong. It goes on the fix list on the main page.']);
    menu('More', b);
  }
  function fold() {
    var own = document.getElementById('moreBtn'); if (own) own.onclick = function () { more(); };   // a page with no tape deck
    style();
    FOLD.forEach(function (F) {
      var found = document.querySelectorAll(F[0]), e = null; if (!found.length) return;
      F[0].split(',').some(function (q) { return (e = document.querySelector(q)); });   // the first one named does the job
      var item = [F[2], function () { e.click(); }, F[3]];
      parts[F[1]].push(item);
      if (/MIDI/.test(F[2])) hasNotes = true;
      var at = item.at = e.parentNode;
      Array.prototype.forEach.call(found, function (x) {
        var box = x.tagName === 'INPUT' ? x.closest('label') || x : x, p = box.parentNode;
        hide(box);
        // a "Save it" box with nothing left in it goes too
        while (p && p !== document.body && !/^(MAIN|FOOTER|SECTION)$/.test(p.tagName) && Array.prototype.every.call(p.children, function (k) { return k.style.display === 'none' || /^H[1-6]$/.test(k.tagName); })) { hide(p); p = p.parentNode; }
      });
    });
    // the row under the synth: only Send link stays on the page, and the row goes when it has no Send link
    var dock = document.getElementById('synthInteropDock'), sync = document.getElementById('interopSyncToggleBtn');
    if (dock && sync && document.getElementById('tdExportBtn') && document.getElementById('interopGhostBtn') && document.getElementById('interopRoomInput')) { tabs = true; hide(sync.parentNode); }
    if (dock && !document.getElementById('interopShareUrlBtn')) hide(dock);
    Array.prototype.forEach.call(document.querySelectorAll('#tdShareBtn,.sc-share,#shareBtn,#share,#interopShareUrlBtn'), function (b) { var t = document.createElement('span'); t.className = 'sx-tag'; t.textContent = 'QR'; b.appendChild(t); });
  }
  // ---------- the "Send" sheet ----------
  // Anything up to EASY characters makes a code a phone reads at arm's length. Longer links are swapped for a
  // short /t/ one, unless the server wants a card code and this phone has none. Past MOST the squares are too small to bother with.
  var EASY = 300, MOST = 1000, made = {};
  function script(src, ok) { return ok() ? Promise.resolve() : new Promise(function (r) { var s = document.createElement('script'); s.src = src; s.onload = s.onerror = function () { r(); }; document.head.appendChild(s); }); }
  // One big pair of beamed notes in warm colours, on a cool background. Cameras only see light and dark: the
  // white and yellow count as light, the violet and red as dark. Each dark square has a black note or rest on it.
  // Long links have tiny squares, so they skip the small notes and use darker colours.
  function qr(url) {   // -> svg text, or '' if it won't fit
    try {
      var fancy = url.length <= EASY, q = window.qrcode(0, fancy ? 'M' : 'L'), n, r, c, k, d = '', used = {}; q.addData(url); q.make(); n = q.getModuleCount();
      var eye = function (r, c) { return (r < 7 && (c < 7 || c >= n - 7)) || (r >= n - 7 && c < 7); };
      var dark = function (r, c) { return r >= 0 && c >= 0 && r < n && c < n && q.isDark(r, c) && !eye(r, c) && !used[r * n + c]; };
      var take = function (r, c) { used[r * n + c] = 1; };
      var head = function (r, c) { return '<ellipse cx="' + (c + .5) + '" cy="' + (r + .5) + '" rx=".52" ry=".41" transform="rotate(-20 ' + (c + .5) + ' ' + (r + .5) + ')"/>'; };
      var bar = function (x, y, w, h) { return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>'; };
      var out = '';
      [[0, 0], [n - 7, 0], [0, n - 7]].forEach(function (p) {
        out += '<rect x="' + (p[0] + .5) + '" y="' + (p[1] + .5) + '" width="6" height="6" fill="none" stroke="#000"/><rect x="' + (p[0] + 2) + '" y="' + (p[1] + 2) + '" width="3" height="3"/>';
      });
      for (r = 0; r < n; r++) for (c = 0; c < n; c++) if (dark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
      // drawn on a 24 x 24 grid, then stretched over the code
      var big = '<g transform="scale(' + n / 24 + ')"><path d="M7.6 3.6 21.4 7.2V19.2H18.7V11.4L10.3 9.2V15H7.6z"/><ellipse cx="6.5" cy="15" rx="3.9" ry="2.9" transform="rotate(-18 6.5 15)"/><ellipse cx="17.6" cy="19.4" rx="3.9" ry="2.9" transform="rotate(-18 17.6 19.4)"/></g>';
      var tiles = function (fill, more) { return '<path shape-rendering="crispEdges" fill="' + fill + '"' + more + ' d="' + d + '"/>'; };
      out = '<clipPath id="sx-big" transform="scale(' + n / 24 + ')">' + big.replace(/<\/?g[^>]*>/g, '') + '</clipPath><g fill="' + (fancy ? '#ffd84d' : '#ffe07a') + '">' + big + '</g><path fill="#fff" d="M0 0h8v8h-8zM' + (n - 8) + ' 0h8v8h-8zM0 ' + (n - 8) + 'h8v8h-8z"/>' + out + tiles(fancy ? '#7fb0e0' : '#0f2a52', '') + tiles(fancy ? '#c2255c' : '#6b0d2f', ' clip-path="url(#sx-big)"');
      if (fancy) for (r = 0; r < n; r++) for (c = 0; c < n; c++) {
        if (!dark(r, c)) continue;
        if (dark(r, c + 1) && dark(r + 1, c) && dark(r + 1, c + 1)) {   // two beamed notes
          [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]].forEach(function (p) { take(p[0], p[1]); });
          out += bar(c + .2, r + .15, 1.6, .55) + bar(c + .3, r + .3, .4, 1.1) + bar(c + 1.3, r + .3, .4, 1.1) + head(r + 1, c) + head(r + 1, c + 1);
        } else if (dark(r + 1, c)) {   // a note with a stem, up to three tall
          for (k = 1; k < 3 && dark(r + k, c); k++) take(r + k, c); take(r, c);
          out += bar(c + .27, r + .08, .46, k - .5) + '<path d="M' + (c + .5) + ' ' + (r + .08) + 'q.15 .3 .48 .42v.4q-.25-.22-.48-.2z"/>' + head(r + k - 1, c);
        } else if ((r * 7 + c * 3) % 4 === 0) {   // a quarter rest
          take(r, c); out += '<path d="M' + (c + .28) + ' ' + (r + .02) + 'l.5 .4-.18 .2 .24 .3q-.42-.06-.3 .1l-.36-.3 .08-.24-.2-.16 .3-.12z" stroke="#000" stroke-width=".16" stroke-linejoin="round"/>';
        } else { take(r, c); out += head(r, c); }
      }
      return '<svg viewBox="-3 -3 ' + (n + 6) + ' ' + (n + 6) + '" role="img" aria-label="QR code for this link">' + out + '</svg>';
    } catch (e) { return ''; }
  }
  // Recordings on pads go to the server before the link or tape that uses them. -> true, 'card' or false. Most have none, and then this does nothing.
  var HAS = /\*[\w-]{22}(?![\w-])/;
  function clips(text) {
    if (!HAS.test(text)) return Promise.resolve(true);
    return script('sonic-clips.js', function () { return window.SonicClips; }).then(function () { return window.SonicClips ? window.SonicClips.send(text) : false; }).catch(function () { return false; });
  }
  // -> a short url, 'card' (it wants a card code) or null
  function shorten(url) {
    if (made[url]) return Promise.resolve(made[url]);
    return clips(url.split('#')[1] || '').then(function (ok) { return ok === true ? shorter(url) : ok === 'card' ? ok : null; });
  }
  function shorter(url) {
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 6000), card = window.SonicCard, file = location.pathname.split('/').pop() || 'index.html';
    return fetch('/api/tapes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, card ? card.auth() : {}), body: JSON.stringify({ kind: 'link', synth: file, hash: url.split('#')[1] || '' }), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(to); if (r.status === 401) { if (card) card.forget(); return 'card'; } return r.ok ? r.json() : null; })
      .then(function (j) { if (j === 'card') return j; if (!j || !j.url) return null; if (card) card.remember(j, file); return (made[url] = j.url); })
      .catch(function () { clearTimeout(to); return null; });
  }
  // ---------- initials: typed once, kept on this phone, shown again to check each time ----------
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function initials(v) {   // () -> the ones kept here, or ''. (v) keeps them.
    if (v) { try { localStorage.setItem('sonic-initials', JSON.stringify(v)); } catch (e) {} return v; }
    var n = read('sonic-initials') || (read('sonic-ear-gym') || {}).name; return /^[A-Z]{1,3}$/.test(n) ? n : '';
  }
  function letters(i) { i.maxLength = 3; i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autocapitalize', 'characters'); i.placeholder = 'ABC'; i.value = initials(); i.addEventListener('input', function () { i.value = i.value.toUpperCase().replace(/[^A-Z]/g, ''); }); }
  // Asks who a tape is from, then done(initials or '')
  // title: { get(), set(v) } adds a box to name the tape. say: [heading, button] for other uses.
  function who(done, note, title, say) {
    style();
    var had = initials(), s = document.createElement('div'), from = document.activeElement; s.className = 'sx-menu'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'Who is this tape from?');
    s.innerHTML = '<div><form><b></b><p></p><input class="sx-ini" aria-label="Your initials">' + (title ? '<label class="sx-name">Name the tape, if you like<input maxlength="30" autocomplete="off" placeholder="Rainy bus"></label>' : '') + '<button type="submit" class="sx-go" style="text-align:center"></button><button type="button" class="sx-none" style="text-align:center">Send without initials</button><button type="button" class="sx-close">Close</button></form></div>';
    var f = s.querySelector('form'), i = f.querySelector('input'), go = f.querySelector('.sx-go'); letters(i);
    var nm = f.querySelector('.sx-name input'); if (nm) nm.value = title.get();
    f.querySelector('b').textContent = say ? say[0] : had ? 'Is this tape from ' + had + '?' : 'Who is this tape from?';
    f.querySelector('p').textContent = note || (had ? 'Change the letters if somebody else made it.' : 'Put in your initials, up to three letters. They go on the tape and on the leaderboard.');
    function label() { go.textContent = say ? say[1] : had && i.value === had ? 'Yes, make the link' : 'Make the link'; go.disabled = !i.value; }
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }   // the letters play notes on some pages
    i.addEventListener('input', label); label();
    f.onsubmit = function (e) { e.preventDefault(); if (!i.value) return; var v = initials(i.value); if (nm) title.set(nm.value); shut(); done(v); };
    if (say) f.querySelector('.sx-none').style.display = 'none';
    f.querySelector('.sx-none').onclick = function () { if (nm) title.set(nm.value); shut(); done(''); };
    f.querySelector('.sx-close').onclick = shut; s.onclick = function (e) { if (e.target === s) shut(); };
    document.body.appendChild(s); document.addEventListener('keydown', key, true); (had && !note ? go : i).focus();
  }
  // One line of writing, then done(it)
  function ask(words, o, done) {
    style(); var s = document.createElement('div'), from = document.activeElement; s.className = 'sx-menu'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', words);
    s.innerHTML = '<div><form><label class="sx-name"><b></b><input autocomplete="off"></label><button type="submit" class="sx-go" style="text-align:center"></button><button type="button" class="sx-close">Close</button></form></div>';
    var f = s.querySelector('form'), i = f.querySelector('input'); f.querySelector('b').textContent = words; i.value = o.value || ''; i.maxLength = o.max; i.placeholder = o.hint; f.querySelector('.sx-go').textContent = o.go;
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }
    f.onsubmit = function (e) { e.preventDefault(); var v = i.value; shut(); done(v); };
    f.querySelector('.sx-close').onclick = shut; s.onclick = function (e) { if (e.target === s) shut(); };
    document.body.appendChild(s); document.addEventListener('keydown', key, true); i.focus();
  }
  // Just the initials, for points
  function name(done) { who(done, 'One to three letters. They go on the leaderboard.', null, ['What are your initials?', 'That’s me']); }
  // what went out, for the count and the register (sonic-log.js)
  function out(what, key, name) { if (window.SonicLog) { if (window.SonicLog.sent(key) && what) window.SonicLog.note(what, name); } }
  function share(o) {
    style();
    var url = o.url, web = /^https?:/.test(url) && !!window.fetch, from = document.activeElement, s = document.createElement('div');
    s.className = 'sx-menu sx-send'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'Send it');
    s.innerHTML = '<div><b>Send it</b><div class="sx-qr"></div><p class="sx-say" aria-live="polite"></p><p class="sx-url"></p><label class="sx-from">From <input class="sx-ini" aria-label="Your initials"></label><button type="button" class="sx-short" hidden>Make the link shorter</button>' +
      '<div class="sx-two"><button type="button" class="sx-go">Send as message</button><button type="button" class="sx-copy">Copy link</button></div><p class="sx-or"></p><div class="sx-two sx-alt"></div><button type="button" class="sx-close">Close</button></div>';
    function $(c) { return s.querySelector('.sx-' + c); }
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { if (document.querySelector('.scd-sheet')) return; e.stopPropagation(); if (e.key === 'Escape') shut(); }
    function wait(on) { $('go').disabled = $('copy').disabled = $('short').disabled = on; }
    function show() {
      var pic = web && url.length <= MOST ? qr(url) : '', long = web && url.length > EASY && url.indexOf('#') > 0;
      $('qr').innerHTML = pic; $('qr').style.display = pic ? '' : 'none'; $('url').textContent = url.replace(/^https?:\/\//, ''); $('short').hidden = !long; $('short').textContent = pic ? 'Make the link shorter' : 'Make a short link and a QR code'; $('short').style.textAlign = 'center';
      $('say').textContent = pic ? 'Point another phone’s camera at this.' : web ? 'This link is too long for a QR code. You can still send it.' : 'The QR code only works on the website.';
      wait(false);
    }
    function trim(ask) {
      wait(true); $('say').textContent = HAS.test(url) ? 'Sending your recordings…' : 'Making a short link…';
      return script('sonic-card.js', function () { return window.SonicCard; }).then(function () { return shorten(url); }).then(function (u) {
        if (u !== 'card' || !ask || !window.SonicCard) return u;
        return window.SonicCard.ask('Short links need the code printed on your Sonic card. You only type it once on this phone.').then(function (ok) { return ok ? shorten(url) : 'no'; });
      }).then(function (u) {
        var got = u && u !== 'card' && u !== 'no'; if (got) url = u; show();
        if (!got && HAS.test(url)) { var code = u === 'card' || u === 'no'; $('short').hidden = false; $('short').textContent = code ? 'Type my card code' : 'Try again'; $('say').textContent = code ? 'To send your recordings, type the code from your Sonic card. Without it, this link plays without them.' : 'Your recordings didn’t get through, so this link plays without them.'; return; }
        if (!got && ask && u !== 'no') $('say').textContent = 'That didn’t work this time. The long link is still fine.';
      });
    }
    var ini = $('ini'); if (o.by != null || !navigator.share) $('from').style.display = 'none'; else letters(ini);   // they go in the message, so only where there is one
    function words() { var v = o.by != null ? '' : ini.value; if (v) initials(v); return v ? 'From ' + v + (o.text ? ': ' + o.text : '') : o.text; }
    function gone() { out(o.by != null ? '' : 'setup', url); }   // a tape was counted when its link was made
    if (navigator.share) $('go').onclick = function () { navigator.share({ title: o.title || document.title, text: words(), url: url }).then(function () { gone(); shut(); }, function () {}); };
    else $('go').style.display = 'none';
    $('copy').onclick = function () {
      var ok = function () { $('copy').textContent = 'Copied'; }; gone();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, function () { prompt('Copy this link:', url); }); else prompt('Copy this link:', url);
    };
    if (o.more) { $('or').textContent = o.more[0]; o.more[1].forEach(function (x) { var b = document.createElement('button'); b.type = 'button'; b.textContent = x[0]; b.onclick = function () { shut(); x[1](); }; $('alt').appendChild(b); }); } else $('or').style.display = $('alt').style.display = 'none';
    $('short').onclick = function () { trim(true); }; $('close').onclick = shut; s.onclick = function (e) { if (e.target === s) shut(); };
    document.body.appendChild(s); document.addEventListener('keydown', key, true); wait(true); $('close').focus();
    script('vendor/qrcode.js', function () { return window.qrcode || !web; }).then(function () {
      if (web && (url.length > EASY || HAS.test(url)) && url.indexOf('#') > 0) return trim(false);
      show();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fold); else setTimeout(fold, 0);

  window.SonicExport = { style: style, ask: ask, out: out, name: name, menu: menu, more: more, share: share, who: who, initials: initials, qr: qr, midi: midi, midiData: midiData, clips: clips, saveMidi: saveMidi, saveFile: saveFile, mp3: mp3, wav: wav, saveWavs: saveWavs, zip: zip, DRUM: DRUM, help: help };
})();

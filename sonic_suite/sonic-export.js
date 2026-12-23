/* ============================================================
   Sonic Suite: take a loop to GarageBand (sonic-export.js)
   Notes go out as a General MIDI file, recorded tapes go out as WAV files.

   SonicExport.midi({ bpm, tracks: [{ name, program, drum, notes: [{ at, len, n, v }] }] }) -> Uint8Array
     at, len are in 16th notes; n = midi note; v = 0..1; program = General MIDI number, 0-based
   SonicExport.saveMidi(song, fileName)            share sheet on phones, download elsewhere
   SonicExport.saveTape(tracks, bpm, name, say)    TrackDeck layers -> one WAV each (a zip when it can't share)
   SonicExport.DRUM                                drum name -> General MIDI drum note
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicExport) return;
  var DRUM = { kick: 36, rim: 37, snare: 38, clap: 39, floor: 43, hat: 42, tom2: 47, openhat: 46, tom1: 50, crash: 49, ride: 51, cowbell: 56, conga: 64, congahi: 63, bongo: 60, shaker: 70, wood: 76, tri: 81 };
  var PPQ = 480, TICK = PPQ / 4;
  function str(s) { var a = []; s = s.replace(/[^\x20-\x7e]/g, '').replace(/ +/g, ' ').trim(); for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); return a; }
  function vlq(v) { var a = [v & 127]; while ((v >>= 7) > 0) a.unshift((v & 127) | 128); return a; }
  function u32(v) { return [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; }
  function chunk(id, body) { return str(id).concat(u32(body.length), body); }
  function meta(type, bytes) { return [0, 0xff, type].concat(vlq(bytes.length), bytes); }

  function midi(song) {
    var tracks = song.tracks.filter(function (t) { return t.notes.length; }), us = Math.round(60e6 / song.bpm), nextCh = 0;
    var out = chunk('MThd', [0, 1, 0, tracks.length + 1, PPQ >> 8, PPQ & 255]);
    out = out.concat(chunk('MTrk', meta(0x51, [us >> 16 & 255, us >> 8 & 255, us & 255]).concat(meta(0x58, [4, 2, 24, 8]), meta(0x2f, []))));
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
    return deliver([{ bytes: bytes, name: name, type: 'audio/midi' }], function () { download(blob, name); }).then(function (r) { if (r !== 'cancelled') helpOnce('midi'); return r; });
  }

  // ---------- recorded tapes ----------
  function fromUri(uri) { var b = atob(uri.split(',')[1]), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  // Trim or pad a take that is meant to be 4 bars to exactly 4 bars, so GarageBand's loop lines up. (Our own 44-byte-header WAVs.)
  function exact(wav, bpm) {
    var dv = new DataView(wav.buffer, wav.byteOffset, wav.length), id = String.fromCharCode(wav[36], wav[37], wav[38], wav[39]);
    if (wav.length < 44 || id !== 'data' || dv.getUint16(34, true) !== 16) return wav;
    var ba = dv.getUint16(32, true), want = Math.round(16 * 60 / bpm * dv.getUint32(24, true)) * ba, have = wav.length - 44;
    if (want === have || Math.abs(want - have) > want * 0.06) return wav;
    var out = new Uint8Array(44 + want); out.set(wav.subarray(0, 44 + Math.min(want, have)));
    var o = new DataView(out.buffer); o.setUint32(4, 36 + want, true); o.setUint32(40, want, true);
    return out;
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
  function saveTape(tracks, bpm, name, say) {
    say = say || function () {};
    var files = tracks.filter(function (t) { return t.dataUri; }).map(function (t, i) { return { bytes: exact(fromUri(t.dataUri), bpm), type: 'audio/wav', name: name + '-layer' + (i + 1) + '-' + bpm + 'bpm.wav' }; });
    if (!files.length) { say('Record a layer first'); return Promise.resolve('empty'); }
    return deliver(files, function () {
      if (files.length === 1) download(new Blob([files[0].bytes], { type: 'audio/wav' }), files[0].name); else download(zip(files), name + '-' + bpm + 'bpm.zip');
    }).then(function (r) { if (r !== 'cancelled') { say(files.length + (files.length === 1 ? ' layer' : ' layers') + ' ready for GarageBand at ' + bpm + ' BPM'); helpOnce('wav'); } return r; });
  }
  window.SonicExport = { midi: midi, saveMidi: saveMidi, saveTape: saveTape, zip: zip, exact: exact, DRUM: DRUM, help: help };
})();

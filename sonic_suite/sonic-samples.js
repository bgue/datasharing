/* sonic-samples.js: recorded instruments for the synths to play. The files are in vendor/samples, a few notes of each; the ones between are
   the nearest note played a little faster or slower. MIT licence, see vendor/samples/LICENCE.txt.
     SonicSamples.LIST                     [{ id, name, group, program, hold, notes, drum }]
     SonicSamples.load(ctx, id)            -> Promise, true once it can be played
     SonicSamples.ready(id)
     SonicSamples.note(ctx, id, out, n, t, len, { from, loud }) -> { off(t), cut(t) }     n: MIDI note, len: seconds, or null until off() is called
   The drum kit has 24 sounds, on MIDI notes 36 to 59, and they come round again every two octaves. */
(function () {
  'use strict';
  var LIST = [
    ['piano', 'Grand piano', 'Keys', 0, 0, '24 32 40 48 56 64 72 80 88 96 100'],
    ['epiano', 'Electric piano', 'Keys', 4, 0, '28 36 44 52 60 68 76 84 92 100'],
    ['harpsi', 'Harpsichord', 'Keys', 6, 0, '28 36 44 52 60 68 76 84 92'],
    ['accord', 'Accordion', 'Keys', 21, 1, '40 48 56 64 72 80 88 92'],
    ['vibes', 'Vibraphone', 'Struck', 11, 0, '52 60 68 76 84 92'],
    ['marimba', 'Marimba', 'Struck', 12, 0, '44 52 60 68 76 84 92 96'],
    ['kalimba', 'Kalimba', 'Struck', 108, 0, '48 56 64 72 80 84'],
    ['steel', 'Steel drums', 'Struck', 114, 0, '52 60 68 76 84 88'],
    ['musicbox', 'Music box', 'Struck', 10, 0, '60 68 76 84 92 100'],
    ['nylon', 'Nylon guitar', 'Plucked', 24, 0, '40 48 56 64 72 80 84'],
    ['steelgtr', 'Steel guitar', 'Plucked', 25, 0, '40 48 56 64 72 80 84'],
    ['bassgtr', 'Bass guitar', 'Plucked', 33, 0, '28 36 44 52 60 68'],
    ['harp', 'Harp', 'Plucked', 46, 0, '24 32 40 48 56 64 72 80 88 96 100'],
    ['banjo', 'Banjo', 'Plucked', 105, 0, '48 56 64 72 80 84'],
    ['koto', 'Koto', 'Plucked', 107, 0, '52 60 68 76 84 92'],
    ['sitar', 'Sitar', 'Plucked', 104, 0, '48 56 64 72 80 84'],
    ['pizz', 'Plucked strings', 'Plucked', 45, 0, '28 36 44 52 60 68 76 84 92 96'],
    ['violin', 'Violin', 'Bowed', 40, 1, '52 60 68 76 84 92 100'],
    ['cello', 'Cello', 'Bowed', 42, 1, '36 44 52 60 68 76 84'],
    ['strings', 'String section', 'Bowed', 48, 1, '28 36 44 52 60 68 76 84 92 100'],
    ['flute', 'Flute', 'Blown', 73, 1, '60 68 76 84 92 96'],
    ['clarinet', 'Clarinet', 'Blown', 71, 1, '48 56 64 72 80 88 92'],
    ['trumpet', 'Trumpet', 'Blown', 56, 1, '52 60 68 76 84'],
    ['sax', 'Alto sax', 'Blown', 65, 1, '48 56 64 72 80 84'],
    ['choir', 'Choir', 'Voices', 52, 1, '40 48 56 64 72 80 84'],
    ['drums', 'Drum kit', 'Drums', 0, 0, '36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59']
  ].map(function (r) { return { id: r[0], name: r[1], group: r[2], program: r[3], hold: !!r[4], notes: r[5].split(' ').map(Number), drum: r[0] === 'drums' }; });
  var KIT = 'Kick Rim Snare Clap Snap Tom1 Hat Tom2 Pedal Tom3 Open Tom4 Tom5 Crash Tom6 Ride China Bell Tamb Splash Cow Crash2 Buzz Ride2'.split(' ');
  var sets = {}, here = (document.currentScript && document.currentScript.src || '').replace(/[^/]*$/, '');
  function find(id) { return LIST.filter(function (x) { return x.id === id; })[0]; }
  function hit(n) { return 36 + (((n - 36) % 24) + 24) % 24; }   // the drum a key plays
  function decode(ctx, buf) { return new Promise(function (ok, no) { var p = ctx.decodeAudioData(buf, ok, no); if (p && p.catch) p.catch(no); }); }
  // An MP3 starts with a little silence, which would make every key late, so the note starts where the sound does.
  // A held instrument goes round in the steady middle part, with the join faded over.
  function trim(b, hold) {
    var d = b.getChannelData(0), r = b.sampleRate, n = d.length, i, top = 0; for (i = 0; i < n; i++) top = Math.max(top, Math.abs(d[i]));
    for (i = 0; i < n && Math.abs(d[i]) < top * 0.01; i++); var s = { b: b, at: Math.max(0, i - Math.round(r * 0.001)) / r };
    if (hold) {
      var x = Math.round(r * 0.25), z = n - Math.round(r * 0.3), a = i + Math.round(r * 0.55); if (z - a < x * 2) return s;
      for (i = 0; i < x; i++) { var k = i / x * Math.PI / 2; d[z - x + i] = d[z - x + i] * Math.cos(k) + d[a - x + i] * Math.sin(k); } s.loop = [a / r, z / r];
    }
    return s;
  }
  function load(ctx, id) {
    var I = find(id); if (!I) return Promise.resolve(false); if (sets[id]) return sets[id].p; var S = sets[id] = { n: {}, ok: false };
    return S.p = Promise.all(I.notes.map(function (n) {
      return fetch(here + 'vendor/samples/' + id + '/' + n + '.mp3').then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(function (b) { return decode(ctx, b); }).then(function (b) { S.n[n] = trim(b, I.hold); });
    })).then(function () { return S.ok = true; }, function () { delete sets[id]; return false; });
  }
  function note(ctx, id, out, n, t, len, x) {
    var I = find(id), S = sets[id]; x = x || {}; if (!I || !S || !S.ok) { if (I) load(ctx, id); return { off: function () {} }; }
    if (I.drum) n = hit(n); var near = I.notes.reduce(function (a, b) { return Math.abs(b - n) < Math.abs(a - n) ? b : a; }), q = S.n[near], s = ctx.createBufferSource(), g = ctx.createGain(), done = false, rate = Math.pow(2, (n - near) / 12); t = Math.max(t, ctx.currentTime);
    s.buffer = q.b; if (q.loop) { s.loop = true; s.loopStart = q.loop[0]; s.loopEnd = q.loop[1]; }
    if (x.from && !I.drum) { s.playbackRate.setValueAtTime(Math.pow(2, (x.from - near) / 12), t); s.playbackRate.linearRampToValueAtTime(rate, t + 0.09); } else s.playbackRate.value = rate;
    var v = 0.42 * Math.min(1.5, x.loud || 1); g.gain.setValueAtTime(v, t); s.connect(g); g.connect(out); s.start(t, q.at); s.onended = function () { try { g.disconnect(); } catch (e) {} };
    function off(at) { if (done) return; done = true; if (I.drum) return; at = Math.max(at, t + 0.03, ctx.currentTime); var f = I.hold ? 0.18 : 0.3; g.gain.setValueAtTime(v, at); g.gain.linearRampToValueAtTime(v * 0.25, at + f * 0.4); g.gain.linearRampToValueAtTime(0, at + f); s.stop(at + f + 0.02); }
    if (len != null) off(t + len);
    return { off: off, cut: function (at) { at = Math.max(at, ctx.currentTime); g.gain.setTargetAtTime(0, at, 0.012); s.stop(at + 0.1); } };   // cut: a closed hat stops an open one
  }
  window.SonicSamples = { LIST: LIST, find: find, load: load, ready: function (id) { return !!(sets[id] && sets[id].ok); }, note: note, hit: hit, drumName: function (n) { return KIT[hit(n) - 36]; } };
})();

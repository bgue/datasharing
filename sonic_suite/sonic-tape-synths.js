/* ============================================================
   Sonic Suite: what the tape deck needs to know about each synth (sonic-tape-synths.js)
   Loaded on every page with a tape deck, before sonic-tape.js. One entry per page, by file name.

   label, color, program    name on the tape, and the General MIDI sound for other apps
   calls: { fn: ... }       page functions that make one sound. The deck records when they are called and calls them again.
       time     which argument is the audio time (it is taken out of the recording)
       auto     the machine calls it, not a finger, so there is no lag to take off
       hand     a finger calls it, even though it takes a time
       free     never snap it to the beat (true, or a function that says so)
       save / load   turn the arguments into plain numbers and back
       notes    args -> [{ n: midi, v: 0..1, len: seconds, drum }], for the MIDI file
   get / set                everything a slider doesn't cover. Sampled while recording; set() only gets what changed.
   tones                    midi notes sounding right now, for synths that hold a note
   run: { on, btn, auto, lead, reset }   the start button. auto (true, or a function that says so) = start it on the first beat of a recording.
   init                     starts the page's audio (a page function called initAudio when left out)
   gate                     keys in get() that turn a held note on and off. Snap to the beat moves those.
   show(name, args)         light up the page when one of its own layers makes a sound
   first                    calls to make at the start of every pass
   warn                     a reason the tape may not sound the same elsewhere
   These functions read the page's own variables, so each only runs on its own page.
   ============================================================ */
(function () {
  'use strict';
  function m(hz) { return hz > 8 ? Math.round((69 + 12 * Math.log2(hz / 440)) * 100) / 100 : null; }
  function glide(param, v, tc) { if (param) param.setTargetAtTime(v, audioCtx.currentTime, tc || 0.03); }
  function drum(name, v) { return [{ n: window.SonicExport.DRUM[name], v: v == null ? 0.8 : v, len: 0.1, drum: true }]; }
  function pick(from, keys) { var o = {}; keys.forEach(function (k) { o[k] = from[k]; }); return o; }
  function idx(v, list) { return Math.max(0, Math.min(list.length - 1, Math.floor(v))); }

  // Synths built on sonic-core.js. They describe every sound as (voice, a, b), so one entry fits them all.
  //   len    where a held note's length sits in b: 'all' of it, or the 'low' 4 bits (0 = one step)
  //   extra  link settings that only show up sometimes, with what they are otherwise
  //   more   anything else for the entry: a synth with its own state adds get / set / tones there
  function core12(label, color, program, extra, more) {
    var notes = function (a) {
      var o = core.spec, sd = core.stepDur();
      return o.midi(a[0], { step: a[3] || 0, a: a[1], b: a[2] }, a[4] || 0).map(function (x) { return { n: x.drum ? window.SonicExport.DRUM[x.n] || x.n : x.n, v: x.v == null ? 0.8 : x.v, len: (x.len || 1) * sd, late: (x.late || 0) * sd, drum: !!x.drum, p: x.p == null ? (o.midiPrograms || [])[a[0]] : x.p }; });
    };
    var full = function () { return Object.assign({}, extra, core.spec.params ? core.spec.params.get() : {}); }, own = more || {}, me;
    return me = Object.assign({}, own, {
      label: label, color: color, program: program, init: function () { return core.initAudio(); }, long: 40000, snaps: !own.noHits || !!own.gate, clock: true,
      show: function (name, a) { var o = core.spec; if (name === 'sonicPlay' && o.onPlayed && o.voices[a[0]]) o.onPlayed(a[0], { a: a[1], b: a[2], step: a[3] || 0 }, o.voices[a[0]].color); },
      calls: {
        sonicPlay: { time: 5, notes: notes },
        sonicStep: { time: 1, notes: function (a) {
          var o = core.spec; if (!o.midiExtra) return [];
          var n = o.midiSteps(), at = ((a[0] % n) + n) % n, sd = core.stepDur(), out = [];
          o.midiExtra(n).forEach(function (t) { t.notes.forEach(function (x) { if (Math.floor(x.at) === at) out.push({ n: x.n, v: x.v, len: x.len * sd, late: (x.at - at) * sd, drum: !!t.drum, p: t.program }); }); });
          return out; } }
      },
      get: function () { return Object.assign(full(), own.get ? own.get() : {}); },
      set: function (s) {
        var now = full(), link = false; Object.keys(now).forEach(function (k) { if (k in s) { now[k] = s[k]; link = true; } });
        if (link && core.spec.params) { core.spec.params.set(new URLSearchParams(now)); if (core.spec.onLoad) core.spec.onLoad(); }
        if (own.set) own.set(s);
      },
      run: {
        on: function () { return core.isPlaying(); }, start: function (at) { core.play(at); }, stop: function () { core.stop(); }, lead: function () { return 0.25; }   /* early, then it waits for the exact moment, however busy the phone is */,
        // went: the last take was of the page playing by itself, so the next one starts it again
        auto: function () { return core.isPlaying() || !!(me.went && core.spec.selfPlaying && !core.afterTake) || !!(own.auto && own.auto()); }
      }
    });
  }

  // The four classics (sonic-classic-page.js). A finger is scDown and scUp, the arpeggiator scArp and the 303's pattern scStep. Lengths are in 16ths.
  function classic(label, color, program) {
    var run = core12('', '', 0).run;
    return {
      label: label, color: color, program: program, long: 200, snaps: true, init: function () { return scInit(); },
      calls: {
        scDown: { time: 1, hand: true, notes: function () { return []; } }, scUp: { time: 1, hand: true, free: true, after: 'scDown', notes: function () { return []; } }, scAllUp: { time: 0, auto: true, notes: function () { return []; } },
        scArp: { time: 3, auto: true, notes: function (a) { return [{ n: a[0] + scOct(), v: a[1], len: a[2] * core.stepDur() }]; } },
        scStep: { time: 3, auto: true, notes: function (a) { return [{ n: a[0], v: a[1] & 1 ? 1 : 0.7, len: a[2] * core.stepDur() }]; } }
      },
      first: function () { return [['scAllUp']]; }, firstFirst: true, get: function () { return scGet(); }, set: function (s) { scSet(s); }, tones: function () { return scTones(); }, rest: function (t) { scRest(t); },
      run: { on: run.on, start: run.start, stop: run.stop, lead: run.lead, auto: function () { return core.isPlaying(); } }
    };
  }

  window.SonicTapeSynths = {
    big_synth_synth: classic('Big Synth Moog', '#f59e0b', 81),
    cumbia_circle_synth: core12('Cumbia Circle', '#fbbf24', 0),
    water_drum_synth: core12('Water Drum', '#4fd1b5', 116),
    big_sleepy_synth: core12('Big Sleepy', '#b4a5f5', 53),
    sound_bath_synth: core12('Sound Immersion', '#f0b64a', 89),
    drip_cave_synth: core12('Drip Cave', '#7dd3fc', 12),
    house_drums_synth: core12('House Drums 909', '#fb923c', 0),
    squelch_bass_synth: classic('Squelch Bass 303', '#a3e635', 38),
    warm_synth_synth: classic('Warm Synth Juno', '#38bdf8', 89),
    bell_piano_synth: classic('Bell Piano DX7', '#2dd4bf', 5),
    air_drum_kit_synth: core12('Air Drums', '#f97316', 0, { lefty: 0 }),
    beatbox_machine_synth: core12('Beatbox', '#e879f9', 0),
    knock_kit_synth: core12('Knock Kit', '#d97706', 0),
    chip_arcade_synth: core12('Chip Arcade', '#4ade80', 80, {}, { len: 'all' }),
    color_scanner_synth: core12('Colour Beats', '#f43f5e', 12, {}, { auto: function () { return slots.some(Boolean); } }),
    doodle_wave_synth: core12('Doodle Wave', '#facc15', 4, {}, { len: 'low' }),
    hum_harmonizer_synth: core12('Hum Choir', '#38bdf8', 48, {}, { len: 'all' }),
    robot_vocoder_synth: core12('Robot Voice', '#2dd4bf', 54, { say: '' }, { len: 'all', warn: function () { return mic ? 'What you say live isn’t on the tape, only the chords. To put words on a tape, record a clip first.' : ''; } }),
    saber_swing_synth: core12('Glow Stick', '#fbbf24', 12, { ns: 0 }),
    say_it_again_synth: core12('Say It Again', '#fb923c', 54, { snd: '', shz: 0 }, { warn: function () { return custom && !inLink ? 'Your own sound is not on the tape. Tick “Put my sound in the link” and record again to send it.' : ''; } }),
    body_band_synth: core12('Body Band', '#facc15', 81, {}, { auto: function () { return true; } }),
    name_song_synth: core12('Name Song', '#fb923c', 10, {}, { len: 'low' }),
    bottle_band_synth: core12('Bottle Band', '#34d399', 13, {}, { len: 'low' }),
    constellation_synth: core12('Constellation', '#a5b4fc', 98),
    rubber_band_bass_synth: core12('Rubber Band Bass', '#fb7185', 32),
    rain_window_synth: core12('Rain Window', '#7dd3fc', 46),
    pet_monster_choir_synth: core12('Pet Monster Choir', '#a3e635', 52),
    zoetrope_synth: core12('Zoetrope', '#f0abfc', 24),
    story_foley_synth: core12('Story Foley Board', '#fcd34d', 120),
    tide_pool_synth: core12('Tide Pool', '#5eead4', 89),
    night_train_synth: core12('Night Train', '#fbbf24', 89),
    moss_synth: core12('Moss', '#a3e635', 4),
    dusty_crate_synth: core12('Dusty Crate', '#fbbf24', 4),
    blip_synth: core12('Blip', '#e5e7eb', 12),
    wave_bench_synth: core12('Wave Bench', '#facc15', 80, {}, { len: 'all' }),
    long_drone_synth: core12('Long Drone', '#f59e0b', 89, {}, {
      noHits: true, gate: ['on'],
      get: function () { return { on: D.on, lean: Math.round(D.lean * 50) / 50, tip: Math.round(D.tip * 25) / 25, turn: Math.round(D.turn * 10) / 10 % 8, amt: Math.round(D.amt * 20) / 20 }; },
      set: function (s) { if ('on' in s) D.on = s.on ? 1 : 0; ['lean', 'tip'].forEach(function (k) { if (k in s) D[k] = Math.max(-1, Math.min(1, s[k])); }); if ('turn' in s) D.turn = Math.max(0, Math.min(7.99, s.turn)); if ('amt' in s) D.amt = Math.max(0, Math.min(1, s.amt)); shape(); },
      tones: function () { return D.on ? [root(), root() + [0, 7, 12][set.gap]] : []; }
    }),
    singing_bowl_synth: core12('Singing Bowl', '#fcd34d', 92, {}, {
      get: function () { return { voice: core.voice, rub: G.rub }; },
      set: function (s) { if ('voice' in s) P.setVoice(idx(s.voice, BOWLS)); if ('rub' in s) { G.rub = Math.max(0, Math.min(6, s.rub)); rubbing(); } },
      tones: function () { return loud(G.rub) ? [note(core.voice)] : []; }
    }),
    compass_bells_synth: core12('Compass Bells', '#7dd3fc', 14),
    keys_steps_synth: core12('Keys and Steps', '#f9a8d4', 4, { my: '', myn: '', sm: 'piano' }, { len: 'all', get: function () { return window.sonicTapePads ? { pd: window.sonicTapePads() } : {}; } }),
    ambient_eno_synth: core12('Ambient Eno', '#93c5fd', 89),
    // These two change shape while a note is held, so the breath and the face are recorded instead of the finished note.
    windpipe_synth: core12('Windpipe', '#5eead4', 65, {}, {
      noHits: true,
      get: function () { return { voice: core.voice, note: now.midi || 0, breath: now.sounding ? now.breath : 0, bend: Math.round(bendC), tone: Math.round(move.tone * 20) / 20, shake: Math.round(move.shake * 10) / 10, turn: move.quarter }; },
      set: function (s) {
        if ('voice' in s) core.voice = idx(s.voice, VOICES);
        if ('tone' in s) move.tone = Math.max(-1, Math.min(1, s.tone)); if ('shake' in s) move.shake = Math.max(0, Math.min(1, s.shake)); if ('turn' in s) move.quarter = idx(s.turn, [0, 1, 2, 3]);
        if ('note' in s) now.midi = s.note ? Math.max(12, Math.min(120, Math.round(s.note))) : null;
        if ('breath' in s) now.touch = Math.max(0, Math.min(1, s.breath));
        update(); if ('bend' in s) bendC = Math.max(-200, Math.min(200, s.bend)); shape();
      },
      tones: function () { return now.sounding ? [now.midi] : []; }, programs: [65, 73, 56, 81]
    }),
    mouth_wah_synth: core12('Wah Face', '#e879f9', 85, {}, {
      noHits: true, gate: ['on'],
      get: function () { var c = function (x) { return Math.round(x * 50) / 50; }; return { voice: core.voice, on: Array.from(held.values()).map(function (h) { return h.d; }).filter(function (d, i, a) { return a.indexOf(d) === i; }).sort(), open: c(ctl.open), wide: c(ctl.wide), tilt: c(ctl.tilt), brow: c(ctl.brow) }; },
      set: function (s) {
        if ('voice' in s) core.voice = idx(s.voice, VOICES);
        ['open', 'wide', 'tilt', 'brow'].forEach(function (k) { if (k in s) ctl[k] = Math.max(0, Math.min(1, s[k])); });
        if (s.on) { var on = s.on.filter(function (d) { return d >= 0 && d < 16; }).map(Math.floor); Array.from(held.keys()).forEach(function (k) { if (on.indexOf(held.get(k).d) < 0) noteOff(k); }); on.forEach(function (d) { if (!held.has('t' + d)) noteOn('t' + d, d); }); }
        applyAll();
      },
      tones: function () { return Array.from(held.values()).map(function (h) { return degToMidi(h.d) - (core.voice === 2 ? 24 : 0) + (core.voice === 3 ? 12 : 0); }); }, programs: [85, 28, 38, 80]
    }),
    air_harp_synth: {
      label: 'Light Harp', color: '#38bdf8', program: 46,
      calls: { pluckBeam: { free: function () { return state.autoSweep; }, notes: function (a) { var b = beams[a[0]]; return b ? [{ n: b.midi, v: 0.9 - 0.4 * (a[1] == null ? 0.5 : a[1]), len: Math.min(1.5, state.decay) }] : []; } } },
      run: { on: function () { return state.autoSweep; }, btn: 'arpeggioBtn' }
    },
    bounce_box_synth: {
      label: 'Bounce Box', color: '#f472b6', program: 12,
      calls: { playBounceNote: { auto: true, save: function (a) { return [a[0], a[1], a[2], a[3] ? 1 : 0]; }, notes: function (a) {
        var s = MODES[currentMode], i = Math.floor((1 - Math.min(0.99, Math.max(0, a[1]))) * s.length);
        return [{ n: m(rootHz * 2 * s[i % s.length]), v: Math.min(1, 0.4 + a[2] / 900), len: 0.3 }]; } } }
    },
    bow_and_rosin_synth: {
      label: 'Slow Bow', color: '#d97706', program: 42,
      get: function () { return { nodeRatio: nodeRatio, bowSpeed: bowSpeed, bowPressure: bowPressure, bowX: bowX }; },
      set: function (s) { if ('nodeRatio' in s) nodeRatio = s.nodeRatio; if ('bowSpeed' in s) bowSpeed = s.bowSpeed; if ('bowPressure' in s) bowPressure = s.bowPressure; if ('bowX' in s) bowX = s.bowX; updateBowedSound(); },
      tones: function () { return bowSpeed > 0.06 ? [m(rootHz * nodeRatio)] : []; },
      run: { on: function () { return autoBow; }, btn: 'autoBowBtn' }
    },
    brass_slide_mute_synth: {
      label: 'Slide Horn', color: '#f59e0b', program: 57,
      get: function () { return pick(state, ['slidePos', 'plungerOpen', 'breath', 'partialIdx', 'flutter']); },
      set: function (s) { Object.assign(state, s); state.partialIdx = idx(state.partialIdx, PARTIALS); syncBrass(); },
      tones: function () { return state.breath > 0.02 ? [PARTIALS[state.partialIdx].baseMidi - state.slidePos] : []; }
    },
    cellular_groovebox_synth: {
      label: 'Living Dots', color: '#4ade80', program: 38,
      calls: {
        triggerAcidNote: { time: 2, notes: function (a) { return [{ n: m(55 * Math.pow(2, SCALES[scaleMode][ROWS - 1 - a[0]] / 12)), v: 0.8, len: acidDecay }]; } },
        triggerKick: { time: 0, notes: function () { return drum('kick', 0.9); } },
        triggerHat: { time: 0, notes: function () { return drum('hat', 0.5); } }
      },
      run: { on: function () { return isPlaying; }, btn: 'playBtn', auto: true, lead: function () { return 15 / bpm; }, reset: function () { scanCol = 0; } }
    },
    counterpoint_loom_synth: {
      label: 'Tune Weaver', color: '#fb923c', program: 11,
      calls: { playVoice: { time: 3, notes: function (a) { return [{ n: m(rootHz * a[1] * Math.pow(2, SCALES[currentMode][((a[0] % 8) + 8) % 8] / 12)), v: Math.min(1, a[2]), len: 0.35 }]; } } },
      run: { on: function () { return isPlaying; }, btn: 'playBtn', auto: true, lead: function () { return 60 / bpm; }, reset: function () { curStep = 0; } }
    },
    cut_scratch_lab_synth: {
      label: 'Scratch Deck', color: '#f43f5e', program: 120,
      calls: {
        deckRide: { time: 0, hand: true, free: true, notes: function () { return []; } }, deckGo: { time: 0, hand: true, free: true, notes: function () { return []; } }, deckCut: { time: 0, hand: true, free: true, notes: function () { return []; } }, deckMove: { time: 0, hand: true, notes: function () { return []; } },
        beatHit: { time: 2, notes: function (a) { return drum(['kick', 'snare', 'hat', 'openhat'][a[0]], Math.min(1, a[1] * 0.7)); } },
        startPlayback: { free: true, notes: function () { return []; } }, stopSource: { free: true, notes: function () { return []; } }   // tapes from before the record followed the hand
      },
      get: function () { return { cut: state.fader, snd: state.snd, at: state.bpm }; },
      set: function (s) { if ('cut' in s) glide(faderGain && faderGain.gain, s.cut, 0.002); if ('at' in s) state.madeAt = s.at; if ('snd' in s) setRec(idx(s.snd, SonicDeck.LIST), audioCtx.currentTime); },
      rest: function (t) { if (D) { D.clear(t); D.send([[t, 'x', 0, 0], [t, 'c', 1]]); } if (srcNode) stopSource(); },
      first: function () { return [['deckCut', state.mute ? 0 : 1], ['deckGo', Math.round(seen.pos * 1000) / 1000, grab || !state.playing ? 0 : 1 + state.pitchPct / 100]]; },
      run: { on: function () { return beatOn; }, start: function (at) { beatRun(at); }, stop: function () { beatStop(); }, auto: function () { return beatOn; }, lead: function () { return 0.1; } },
      warn: function () { return state.own ? 'Your own sound stays on this phone. The tape plays ' + SonicDeck.LIST[state.snd][1] + ' instead.' : ''; }
    },
    dub_siren_desk_synth: {
      label: 'Dub Siren', color: '#34d399', program: 80, gate: ['firing'],
      calls: { triggerSpringCrash: { notes: function (a) { return drum('crash', Math.min(1, 0.6 * (a[0] == null ? 1 : a[0]))); } }, playSwitchClick: { notes: function () { return []; } } },
      get: function () { return pick(state, ['pitch', 'lfoRate', 'lfoDepth', 'tapeTime', 'tapeFdbk', 'waveIdx', 'firing']); },
      set: function (s) { Object.assign(state, s); state.waveIdx = idx(state.waveIdx, WAVES); syncAudioParams(); },
      tones: function () { return state.firing ? [m(110 * Math.pow(8.5, state.pitch))] : []; }
    },
    euclids_compass_synth: {
      label: 'Orbit Drums', color: '#f59e0b', program: 13,
      calls: { triggerVoice: {
        time: 2, save: function (a) { return [a[0].id, a[1], Math.round(crossModMetric * 100) / 100]; },
        load: function (a) { crossModMetric = +a[2] || 0; return [rings[idx(a[0], rings)], a[1]]; },
        notes: function (a) { var r = rings[a[0]]; if (r.muted) return []; if (drums()) return [{ n: [[43, 37, 36], [62, 62, 63], [70, 70, 70]][a[0]][stroke(r, a[1])], v: r.vol, len: 0.1, drum: true }]; return [{ n: m(rootFreq * (a[0] === 0 ? 1 : a[0] === 1 ? 2 : 4) * JI_RATIOS[(a[1] + a[0] * 2) % JI_RATIOS.length]), v: r.vol, len: r.decay }]; } } },
      get: function () { var o = {}; rings.forEach(function (r, i) { o['r' + i] = [r.sides, r.decay, r.cutoff, r.vol, r.muted ? 1 : 0]; }); return o; },
      set: function (s) { rings.forEach(function (r, i) { var a = s['r' + i]; if (a && a.length === 5) { r.sides = Math.max(1, a[0]); r.decay = Math.max(0.02, a[1]); r.cutoff = Math.max(40, a[2]); r.vol = a[3]; r.muted = !!a[4]; } }); },
      run: { on: function () { return isPlaying; }, btn: 'playBtn', auto: true, reset: function () { rings.forEach(function (r) { r.rotation = -Math.PI / 2; r.lastStep = -1; }); } }
    },
    glass_armonica_synth: {
      label: 'Singing Glass', color: '#67e8f9', program: 92, gate: ['on'],
      calls: { playWaterDip: { notes: function () { return []; } } },
      get: function () {
        var on = []; activePointers.forEach(function (p) { if (p.type === 'bowl' && p.bowlIdx >= 0 && on.indexOf(p.bowlIdx) < 0) on.push(p.bowlIdx); });
        return { on: on.sort(), scaleIdx: state.scaleIdx, moisture: Math.round(state.moisture * 50) / 50, spindleRpm: Math.round(state.spindleRpm * 50) / 50 };
      },
      set: function (s) {
        if (s.on) { activePointers.clear(); s.on.forEach(function (b, i) { if (voices[b]) activePointers.set(i, { type: 'bowl', bowlIdx: b }); }); delete s.on; }
        Object.assign(state, s); state.scaleIdx = idx(state.scaleIdx, SCALES); updateVoicesFromPointers(); retuneBowls();
      },
      tones: function () { return this.get().on.map(function (i) { return m(SCALES[state.scaleIdx].notes[i]); }); }
    },
    lipstick_and_tape_synth: {
      label: 'Thunder Guitar', color: '#ef4444', program: 26,
      calls: { pluckString: { notes: function (a) { return [{ n: m(a[1]), v: 0.85, len: 1.6 }]; } }, kickSpringTank: { notes: function () { return drum('crash', 0.7); } } },
      get: function () { return { capstanMult: capstanMult }; },
      set: function (s) { capstanMult = Math.max(0.35, Math.min(1.85, s.capstanMult)); glide(tapeDelay.delayTime, tapeTime / capstanMult, 0.04); }
    },
    mbira_thumb_piano_synth: {
      label: 'Thumb Piano', color: '#fbbf24', program: 108,
      calls: { pluckTine: {
        save: function (a) { return [tines.indexOf(a[0]), a[1] == null ? 0.85 : a[1]]; }, load: function (a) { return [tines[idx(a[0], tines)], a[1]]; },
        notes: function (a) { return [{ n: m(TUNINGS[state.tuningIdx].notes[tines[a[0]].noteIdx]), v: Math.min(1, a[1]), len: 1.2 }]; } } },
      get: function () { return pick(state, ['tuningIdx', 'buzzOn', 'gourdCup']); },
      set: function (s) { Object.assign(state, s); state.tuningIdx = idx(state.tuningIdx, TUNINGS); updateGourd(); }
    },
    omninote_studio_synth: {
      label: 'Chord Board', color: '#a78bfa', program: 24,
      calls: {
        triggerHarpNote: { save: function (a) { return [a[0]]; }, notes: function (a) { return [{ n: a[0], v: 0.8, len: Math.min(1.5, state.release) }]; } },
        tickGroove: { auto: true, save: function () { return [grooveStep % 2]; }, load: function (a) { grooveStep = a[0] ? 1 : 0; return []; },
          notes: function (a) { var c = getActiveChordNotes(); return [{ n: c[a[0] ? Math.min(2, c.length - 1) : 0] - 12, v: 0.8, len: 0.22 }]; } },
        bandStep: { time: 1, notes: function (a) {
          var n = band.steps(), at = ((a[0] % n) + n) % n, sd = 15 / state.bpm, out = [];
          band.midi(n).forEach(function (t) { t.notes.forEach(function (x) { if (Math.floor(x.at) === at) out.push({ n: x.n, v: x.v, len: x.len * sd, late: (x.at - at) * sd, drum: !!t.drum }); }); });
          return out; } }
      },
      get: function () { return { rootIdx: state.rootIdx, qualId: state.qualId, holdPad: padOscs.length > 0, follow: !!state.follow, style: band ? band.style().id : 'pop4', key: band ? band.key() : 0 }; },
      set: function (s) {
        if (band && ('style' in s || 'key' in s)) band.set('style' in s ? s.style : band.style().id, idx('key' in s ? s.key : band.key(), new Array(12)));
        if ('rootIdx' in s) state.rootIdx = idx(s.rootIdx, ROOTS); if ('qualId' in s) state.qualId = s.qualId; if ('holdPad' in s) state.holdPad = s.holdPad;
        if ('follow' in s) state.follow = s.follow ? band.chord() : null;
        updatePad();
      },
      tones: function () { return padOscs.length ? getActiveChordNotes() : []; /* it starts with the first chord you tap */ },
      run: {   // the band, if it was going when you tapped Record
        on: function () { return !!bandTimer || state.grooveOn; }, auto: function () { return !!bandTimer; },
        start: function () { startBand(); }, stop: function () { stopBand(); stopGroove(); }, lead: function () { return 0.1; }
      }
    },
    pedal_steel_prism_synth: {
      label: 'Glide Strings', color: '#60a5fa', program: 48,
      calls: { strumStrings: { notes: function () { return [0, 1, 2, 3, 4, 5].map(function (i) { return { n: m(rootHz * Math.pow(2, getStringSemitone(i) / 12)), v: 0.85, len: 0.9, late: i * 0.03 }; }); } } },
      get: function () { return { barFret: barFret, pedals: Object.keys(activePedals).map(function (k) { return activePedals[k] ? 1 : 0; }) }; },
      set: function (s) { if ('barFret' in s) barFret = Math.max(0, Math.min(12, s.barFret)); if (s.pedals) Object.keys(activePedals).forEach(function (k, i) { activePedals[k] = !!s.pedals[i]; }); updateStringPitches(); },
      tones: function () { return audioCtx && swellLevel > 0.02 ? [0, 2, 4].map(function (i) { return m(rootHz * Math.pow(2, getStringSemitone(i) / 12)); }) : []; }
    },
    pendulum_phase_loom_synth: {
      label: 'Swing Set', color: '#c084fc', program: 13,
      calls: { triggerGateHit: { auto: true, notes: function (a) {
        var r = MODES[currentMode], hz = a[0] === 0 ? rootHz : a[0] === 1 ? rootHz * r[1] * 2 : rootHz * r[Math.floor(Math.random() * r.length)] * 4;
        return [{ n: m(hz), v: Math.min(1, 0.4 + Math.abs(a[1]) / 7), len: 0.16 + lpgDecay * 0.45 }]; } } },
      run: { on: function () { return !!audioCtx && isRunning; }, btn: 'playBtn', auto: true }
    },
    ratchet_escapement_synth: {
      label: 'Clockwork', color: '#facc15', program: 45,
      calls: { triggerPawlTooth: { auto: true, save: function (a) { return [a[0], a[1], a[2] ? 1 : 0]; }, notes: function (a) {
        var s = MODES[currentMode]; return [{ n: m(rootHz * (a[0] === 0 ? 1 : a[0] === 1 ? 2 : 4) * s[(a[1] + a[0]) % s.length]), v: a[0] === 0 ? 0.9 : 0.6, len: a[2] ? 0.07 : 0.18 }]; } } },
      run: { on: function () { return isRunning; }, btn: 'windBtn', auto: true, reset: function () { gears.forEach(function (g) { g.angle = 0; g.lastTooth = -1; }); } }
    },
    shortwave_heterodyne_synth: {
      label: 'Ghost Radio', color: '#22d3ee', program: 95,
      get: function () { return { isPowered: isPowered, currentFreq: currentFreq }; },
      set: function (s) { if ('currentFreq' in s) currentFreq = Math.max(5, Math.min(15, s.currentFreq)); if ('isPowered' in s) isPowered = s.isPowered; updateRadioTuning(); glide(masterGain.gain, isPowered ? masterVol : 0, 0.06); },
      tones: function () { var s = STATIONS.filter(function (x) { return Math.abs(x.freq - currentFreq) < 0.35; })[0]; return isPowered && s ? [m(s.baseHz)] : []; },
      run: { on: function () { return isPowered; }, btn: 'powerBtn' }
    },
    sonic_clay_v2_synth: {
      label: 'Sound Clay', color: '#fb7185', program: 89,
      calls: {
        triggerTickleExcitation: { save: function (a) { return [a[0] === 'left' ? 0 : 1, a[1], a[2] ? 1 : 0]; }, load: function (a) { return [a[0] ? 'right' : 'left', a[1], !!a[2]]; }, notes: function (a) {
          // the same dice, in the same order, as the page rolls
          var s = MODES[currentMode].scaleRatios, i = a[0] ? 4 + Math.floor(Math.random() * (s.length - 4)) : Math.floor(Math.random() * 6), o = a[0] ? (Math.random() < octaveBellLevel ? 2 : 1) : a[2] ? 1.5 : 1, hz = rootFreq * s[i % s.length] * o;
          if (feel === 'melodic') { var t = currentChord()[1 + Math.floor(Math.random() * 3)]; hz = keyHz() * ET(t + (a[0] ? 12 + (Math.random() < octaveBellLevel ? 12 : 0) : 0)); }
          return [{ n: m(hz), v: Math.min(1, 0.4 + a[1] * 0.5), len: 0.4 }]; } },
        playBell: { auto: true, notes: function (a) { return [{ n: m(a[0]), v: Math.min(1, a[1] * 6), len: a[2] }]; } }
      },
      get: function () { return { active: !!audioCtx && isAudioActive, melodic: feel === 'melodic', chordIdx: chordIdx, geo: [geoMetrics.extrusion, geoMetrics.roughness, geoMetrics.verticality, geoMetrics.asymmetry].map(function (x) { return Math.round(x * 100) / 100; }) }; },
      set: function (s) {
        if (s.geo && s.geo.length === 4) geoMetrics = { extrusion: s.geo[0], roughness: s.geo[1], verticality: s.geo[2], asymmetry: s.geo[3] };
        if ('chordIdx' in s) chordIdx = idx(s.chordIdx, new Array(8)); if ('active' in s) isAudioActive = s.active; if ('melodic' in s) feel = s.melodic ? 'melodic' : 'drone';
        applyFeel(); if ('active' in s) glide(masterGain.gain, isAudioActive ? masterVol : 0, 0.05);
      },
      tones: function () { return !audioCtx || !isAudioActive ? [] : feel === 'melodic' ? currentChord().slice(1).map(function (t) { return m(keyHz() * ET(t)); }) : [m(rootFreq), m(rootFreq * MODES[currentMode].droneRatios[1])]; },
      run: { on: function () { return !!audioCtx && isAudioActive; }, btn: 'audioToggleBtn', auto: true }
    },
    spectral_prism_synth: {
      label: 'Rainbow Pipes', color: '#818cf8', program: 19,
      get: function () { return { isPlaying: isPlaying, stepIndex: stepIndex, partials: partials.map(function (x) { return Math.round(x * 100) / 100; }) }; },
      set: function (s) {
        if (s.partials) s.partials.slice(0, 16).forEach(function (x, i) { partials[i] = Math.max(0, Math.min(1, x)); });
        if ('stepIndex' in s) stepIndex = idx(s.stepIndex, new Array(12)); if ('isPlaying' in s) { isPlaying = s.isPlaying; glide(masterGain.gain, isPlaying ? masterVol : 0, 0.05); }
        updateSpectrum();
      },
      tones: function () { return isPlaying ? [m(rootHz * getStepRatio(stepIndex) * 2)] : []; },
      run: { on: function () { return isPlaying; }, btn: 'organBtn' }
    },
    tape_choir_deck_synth: {
      label: 'Tape Keys', color: '#a3e635', program: 52, gate: ['held'],
      get: function () { return { held: Array.from(voices.keys()).sort(), cartIdx: state.cartIdx, vintageAge: state.vintageAge, tapeSpeed: Math.round(state.tapeSpeed * 200) / 200 }; },
      set: function (s) {
        if ('cartIdx' in s) state.cartIdx = idx(s.cartIdx, CARTRIDGES); if ('vintageAge' in s) state.vintageAge = s.vintageAge; if ('tapeSpeed' in s) state.tapeSpeed = Math.max(0.3, Math.min(1.5, s.tapeSpeed));
        if (s.held) { Array.from(voices.keys()).forEach(function (k) { if (s.held.indexOf(k) < 0) stopKeyVoice(k); }); s.held.forEach(function (k) { if (KEYS[k]) startKeyVoice(k); }); }
        updateTapePitch();
      },
      tones: function () { return Array.from(voices.keys()).map(function (k) { return m(KEYS[k].hz * state.tapeSpeed); }); }
    },
    tape_orchard_synth: {
      label: 'Drift Loops', color: '#84cc16', program: 91,
      calls: { injectNoteIntoReel: { notes: function (a) { var r = MODES[currentMode]; return [{ n: m(rootHz * r[(a[0] + Math.floor(Math.random() * 3)) % r.length] * capstanSpeed * (a[0] >= 2 ? 2 : 1)), v: 0.7, len: 1.2 }]; } } },
      run: { on: function () { return isRunning; }, btn: 'runBtn' }
    },
    tr808_workstation_synth: {
      label: '808 Grid', color: '#f97316', program: 38, get: function () { return { st: stage.get() }; }, set: function (s) { if (s.st != null) stage.set(s.st); },
      calls: {
        playDrum: { time: 3, save: function (a) { return [a[0], a[1], a[2] ? 1 : 0]; }, notes: function (a) { return drum({ kick: 'kick', snare: 'snare', clap: 'clap', ch: 'hat', oh: 'openhat', cow: 'cowbell' }[a[0]], Math.min(1, a[1] * (a[2] ? 1.35 : 1))); } },
        playSynthNote: { time: 2, save: function (a) { return [SYNTH_TRACKS.indexOf(a[0]), a[1]]; }, load: function (a) { return [SYNTH_TRACKS[idx(a[0], SYNTH_TRACKS)], a[1]]; },
          notes: function (a) { if (a[1] < 0) return []; var s = MODES[currentMode] || MODES.fifths, t = SYNTH_TRACKS[a[0]]; return [{ n: m(rootHz * t.oct * s[a[1] % s.length]), v: t.vol, len: 0.25 }]; } }
      },
      run: { on: function () { return isPlaying; }, btn: 'playBtn', auto: true, lead: function () { return 0.05; } }
    },
    vowel_choir_talkbox_synth: {
      label: 'Ooh & Aah', color: '#e879f9', program: 53, gate: ['on'],
      get: function () { return { on: state.playing || state.drone, driverIdx: state.driverIdx, pitchMidi: state.pitchMidi, tongueX: state.tongueX, jawOpen: state.jawOpen }; },
      set: function (s) { if ('on' in s) { state.playing = s.on; state.drone = false; delete s.on; } Object.assign(state, s); state.driverIdx = idx(state.driverIdx, DRIVERS); syncTalkbox(); },
      tones: function () { return state.playing || state.drone ? [state.pitchMidi] : []; },
      run: { on: function () { return state.drone; }, btn: 'holdBtn' }
    },
    wind_harp_canyon_synth: {
      label: 'Wind Harp', color: '#2dd4bf', program: 88,
      get: function () { return { isWindActive: isWindActive, gustBoost: Math.round(gustBoost * 50) / 50, canyonNarrow: canyonNarrow }; },
      set: function (s) { if ('gustBoost' in s) gustBoost = Math.max(0, Math.min(1, s.gustBoost)); if ('canyonNarrow' in s) canyonNarrow = Math.max(0, Math.min(1, s.canyonNarrow)); if ('isWindActive' in s) { isWindActive = s.isWindActive; glide(masterGain.gain, isWindActive ? masterVol : 0, 0.08); } updateAeolianSound(); },
      tones: function () { return isWindActive ? [0, 1, 2].map(function (i) { return m(rootHz * MODES[currentMode][i]); }) : []; },
      run: { on: function () { return isWindActive; }, btn: 'windBtn' }
    },
    handpan_steel_drum_synth: {
      label: 'Handpan', color: '#f59e0b', program: 114,
      calls: { playHit: { time: 2, hand: true, notes: function (a) { return a[1] >= 9 ? [{ n: a[1] === 9 ? 64 : 76, v: a[2], len: 0.1, drum: true }] : [{ n: m(fieldHz(a[1])), v: a[2], len: 0.8 }]; } } },
      show: function (name, a) { if (VOICES[a[0]]) addRipple(a[1], VOICES[a[0]].color, a[2], false); }
    },
    mode_garden_looper_synth: {
      label: 'Note Garden', color: '#a78bfa', program: 14,
      calls: { playNote: { time: 2, hand: true, notes: function (a) { return [{ n: m(degToHz(a[1], [1, 0, 0, -1][a[0]])), v: 0.75, len: Math.max(1, a[2] || 1) * stepDur() }]; } } },
      show: function (name, a) { if (VOICES[a[0]]) flashPad(a[1], VOICES[a[0]].color, false); }
    }
  };

  // ---------- soundstage ----------
  // For synths that don't lay out their own (sonic-page.js does): what the parts are called, and which one each sound is.
  //   parts  their names, from left to right
  //   seat   { page function that makes a sound: its arguments -> [part, 0 low to 1 high, true if it's held a long time] }
  //   wires  sounds that never stop: [node, where it's plugged in, part, high]
  //   only   the one node to do this for, when the others come back through a part of their own
  // One left out here moves as one sound, because it is one: a bow, a horn, a voice.
  var LOW = ['Low', 'Middle', 'High'], S = window.SonicTapeSynths;
  function three(x, held) { x = Math.max(0, Math.min(1, x)); return [Math.min(2, Math.floor(x * 3)), x, held]; }
  function names() { return VOICES.map(function (v) { return v.name.replace(/^[^\w]+/, ''); }); }
  function deg(d) { return d / 14; }
  function on(page, o) { S[page + '_synth'].stage = o; }
  on('air_drum_kit', { parts: function () { return PIECES.map(function (p) { return p.name; }); }, seat: { drum: function (kit, i) { return [i, 0.5]; } } });
  on('beatbox_machine', { parts: function () { return SOUNDS.map(function (p) { return p.name; }); }, seat: { drum: function (kit, i) { return [i, 0.5]; } } });
  on('knock_kit', { parts: function () { return HITS.map(function (p) { return p.nm; }); }, seat: { strike: function (kit, i) { return [i, 0.5]; } } });
  on('chip_arcade', { parts: function () { return CHANS.map(function (v) { return v.name.replace(/^[^\w]+/, ''); }); }, seat: { chip: function (c, i) { return [c, i / 7]; }, liveNote: function (c, i) { return [c, i / 7]; } } });
  on('body_band', { parts: ['Drums', 'Bass', 'Chords', 'Tune'], seat: { sound: function (v, a) { return [Math.min(3, a >> 4), (a & 15) / 7]; } } });
  on('color_scanner', { parts: names, seat: { play: function (v, a) { return [v, v === 3 ? 0.5 : deg(a)]; } } });
  on('doodle_wave', { parts: names, seat: { makeNote: function (v, d) { return [v, deg(d)]; } } });
  on('hum_harmonizer', { parts: names, seat: { makePart: function (v, midi) { return [v, (midi - 48) / 30]; } } });
  on('say_it_again', { parts: function () { return core.spec.voices.map(function (v) { return v.name.replace(/^[^\w]+/, ''); }); }, seat: { playSample: function (v, d) { return [v, deg(d)]; } } });
  on('saber_swing', { parts: function () { return names().concat('Band'); }, seat: { sound: function (v, a) { return [v, (a & 7) / 7]; }, sonicStep: function () { return [4, 0.5]; } } });
  on('windpipe', { parts: ['Pipe', 'Band'], seat: { makeVoice: function () { return [0, 0.5, true]; }, sonicStep: function () { return [1, 0.5]; } } });
  on('air_harp', { parts: LOW, seat: { pluckBeam: function (i) { return three(i / Math.max(1, beams.length - 1)); } } });
  on('bounce_box', { parts: LOW, seat: { playBounceNote: function (x, y) { return three(1 - y); } } });
  on('cellular_groovebox', { parts: ['Kick', 'Notes', 'Hat'], seat: { triggerKick: function () { return [0, 0.5]; }, triggerAcidNote: function (row) { return [1, 1 - row / (ROWS - 1)]; }, triggerHat: function () { return [2, 0.5]; } } });
  on('counterpoint_loom', { parts: ['First tune', 'Second tune'], seat: { playVoice: function (d, oct) { return [oct === 1 ? 0 : 1, (((d % 8) + 8) % 8) / 7]; } } });
  on('euclids_compass', { parts: ['Outer ring', 'Middle ring', 'Inner ring'], seat: { triggerVoice: function (r) { return [r.id, 0.5]; } } });
  on('pendulum_phase_loom', { parts: LOW, seat: { triggerGateHit: function (i) { return [i, 0.5]; } } });
  on('ratchet_escapement', { parts: ['Big gear', 'Middle gear', 'Small gear'], seat: { triggerPawlTooth: function (g, t) { return [g, t / 15]; } } });
  on('handpan_steel_drum', { parts: LOW, seat: { playHit: function (v, f) { return three(f / 8); } } });
  on('mbira_thumb_piano', { parts: LOW, seat: { pluckTine: function (t) { return three(t.noteIdx / Math.max(1, tines.length - 1)); } } });
  on('tape_choir_deck', { parts: LOW, seat: { startKeyVoice: function (k) { return three(k / (KEYS.length - 1)); } } });
  on('lipstick_and_tape', { parts: LOW.concat('Spring'), seat: { pluckString: function (s, hz) { return three(Math.log2(hz / 80) / 3); }, kickSpringTank: function () { return [3, 0.5]; } } });
  on('mode_garden_looper', { parts: function () { return names().concat('Drone'); }, seat: { playNote: function (v, d) { return [v, deg(d)]; }, setDrone: function () { return [4, 0]; } }, wires: function () { return droneNodes ? [[droneNodes.g, preFilter, 4, 0]] : []; } });
  on('omninote_studio', { parts: ['Bass', 'Chords', 'Strings', 'Band'], seat: { tickGroove: function () { return [0, 0]; }, updatePad: function () { return [1, 0.5]; }, triggerHarpNote: function (midi) { return [2, (midi - 48) / 36]; }, bandStep: function () { return [3, 0.5]; } }, wires: function () { return [[padOut, masterGain, 1, 0.5]]; } });
  on('tape_orchard', { parts: ['Reel 1', 'Reel 2', 'Reel 3', 'Reel 4'], only: function () { return compressor; }, seat: { injectNoteIntoReel: function (i) { return [i, 0.5]; } }, wires: function () { return reelNodes.map(function (r, i) { return [r.pan, compressor, i, 0.5]; }); } });
  on('glass_armonica', { parts: LOW, wires: function () { var w = []; voices.forEach(function (v, i) { var t = three(i / 11); [[v.g1, masterGain], [v.g1, reverbIn], [v.g2, masterGain], [v.g2, reverbIn], [v.gs, masterGain]].forEach(function (x) { w.push([x[0], x[1], t[0], t[1]]); }); }); return w; } });
  on('pedal_steel_prism', { parts: LOW, wires: function () { return voices.map(function (v, i) { return [v.g, pickupFilter].concat(three(i / 5)); }); } });
  on('spectral_prism', { parts: LOW, wires: function () { return partialGains.map(function (g, i) { return [g, vowelFilter].concat(three(i / 15)); }); } });
  on('wind_harp_canyon', { parts: LOW.concat('Wind'), wires: function () { var w = [[noiseGain, compressor, 3, 0.5], [noiseGain, delayNode, 3, 0.5]]; wireVoices.forEach(function (v, i) { [compressor, delayNode].forEach(function (to) { w.push([v.g, to].concat(three(i / 5))); }); }); return w; } });
  on('shortwave_heterodyne', { parts: ['Station', 'Static'], wires: function () { return [[stationGain, driveNode, 0, 0.5], [noiseGain, driveNode, 1, 0.5]]; } });
  on('sonic_clay_v2', { parts: ['Left taps', 'Drone', 'Bells', 'Right taps'], seat: { triggerTickleExcitation: function (side) { return [side === 'left' ? 0 : 3, 0.5]; }, playBell: function (hz) { return [2, Math.log2(hz / 200) / 3]; } }, wires: function () { return [compressor, delayNode, reverbConv].map(function (to) { return [pannerNode, to, 1, 0.5]; }); } });
  on('dub_siren_desk', { parts: ['Siren', 'Spring'], seat: { triggerSpringCrash: function () { return [1, 0.5]; } }, wires: function () { return [satNode, delayNode, springInput].map(function (to) { return [sirenGain, to, 0, 0.5]; }); } });
})();

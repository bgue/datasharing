/* sonic-records.js: beats in the style of eight records. New beats, not copies of the real ones.
   Dusty Crate (#52) plays them as they are. 808 Grid (#01) and Keys and Steps (#58) turn them into their own kind of loop:
     SonicRecords.list            the eight records
     SonicRecords.lofi            the four lo-fi beats, last in both lists below
     SonicRecords.crate           those and the lo-fi beats, for Dusty Crate. Only ever add to the end here too
     SonicRecords.all             the eight, then the drum beats (BEATS) for the 808 and the pads. Links hold the place in this list, so only ever add to the end
     SonicRecords.fill(menu)     puts all of them in a menu, in groups. The value is the place in all, from 1
     SonicRecords.key(R)          'A sharp', say
     SonicRecords.grid(R, scale)  two bars for the 808: { drums: [bar][kick, snare, clap, hat, open hat, cowbell][step], notes: [bar][bass, pluck, pad, bell][step] }. scale: the five semitones a square can have
     SonicRecords.loop(R)         four bars for Keys and Steps: { pads: { pad: [kind, note or notes, name, colour, how loud, rings] }, beat: [pad][step], tune: [step] }
   Two bars of drums, four bars of everything else. bass: [step, scale step up from the root, loudness]. tune: [step 0-63, scale step].
   kit: kick [from Hz, to Hz, seconds], snare [Hz, noise Hz, seconds, loudness], hat [Hz, seconds]. In a drum line: x a hit, g a quiet one, o an open hat.
   lazy: how much Swing, 0-10. back: how much Lazy (see sonic-feel.js), 0 when it isn't there.
   clap and bell: two more drum lines. cow: a line the 808 plays on its cowbell, because it has no rim. */
(function () {
  'use strict';
  const RECORDS = [
    { name: 'Massive Attack', bpm: 77, key: 9, scale: 'mixo', stack: [0, 4, 8], v: 0, lazy: 2, dust: 3, echo: 34, ring: 5, gap: 3, lead: 'pluck', leadName: 'Harpsichord',
      kit: { kick: [98, 41, .42], snare: [180, 1500, .2, .4], hat: [6800, .035] },
      kick: ['x.......x.......', 'x......xx.......'], snare: ['....x.......x...', '....x.......x..g'], hat: ['..x...x...x...x.', '..x...x...x.x.x.'], rim: ['..........x.....', '......x.........'],
      roots: [0, 0, 3, 6], bass: [[[0, 0, 27], [6, 0, 18], [11, 2, 20]], [[0, 0, 27], [10, 0, 20], [14, -1, 18]]], chord: [0], tune: [[4, 9], [8, 7], [14, 8], [36, 9], [40, 7], [46, 4], [52, 5]],
      say: 'Slow and heavy, with a bass line that leaves big gaps.', hear: 'Teardrop, 1998' },
    { name: 'Portishead', bpm: 70, key: 9, scale: 'spooky', stack: [0, 2, 4, 8], v: 0, lazy: 4, dust: 9, echo: 22, ring: 3, gap: 4, lead: 'saw', leadName: 'Theremin',
      kit: { kick: [140, 52, .24], snare: [232, 2300, .17, .55], hat: [7200, .05] },
      kick: ['x.....x...x.....', 'x..x......x..x..'], snare: ['....x.......x...', '....x..g....x...'], hat: ['x.x.x.x.x.x.x.x.'], rim: ['................'],
      roots: [0, 3, 0, 4], bass: [[[0, 0, 26], [3, 0, 16], [8, 2, 20], [14, 1, 17]]], chord: [0, 8], tune: [[8, 7], [16, 9], [24, 8], [40, 7], [48, 6], [56, 7]],
      say: 'Like a spy film on a worn-out record. The high wobbly part copies a theremin.', hear: 'Roads, 1994' },
    { name: 'Björk', bpm: 73, key: 1, scale: 'minor', stack: [0, 4, 7, 9], v: 1, lazy: 0, dust: 0, echo: 26, ring: 4, gap: 3, lead: 'bell', leadName: 'Music box',
      kit: { kick: [170, 38, .5], snare: [320, 4200, .07, .5], hat: [9800, .02] },
      kick: ['x..x......x..x..', 'x.....x..x......'], snare: ['....x..g.g..x...', '....x.g.....x.gg'], hat: ['..xx..x...x..xx.', 'x.x...xxx...x...'], rim: ['.x...x.....x....', '...x....x.x...x.'],
      roots: [0, 4, 1, 5], bass: [[[0, 0, 27], [10, 0, 18]]], chord: [0], tune: [[2, 9], [5, 11], [8, 8], [21, 9], [24, 13], [34, 11], [37, 9], [40, 12], [56, 8]],
      say: 'Big warm strings over a small, crunchy, broken-up beat.', hear: 'Jóga, 1997' },
    { name: 'DJ Shadow', bpm: 80, key: 7, scale: 'minor', stack: [0, 2, 4], v: 2, lazy: 3, dust: 8, echo: 20, ring: 3, gap: 3, lead: 'pluck', leadName: 'Plucked strings',
      kit: { kick: [150, 58, .2], snare: [205, 2000, .24, .62], hat: [6400, .07] },
      kick: ['x.x.......xx....', 'x.x....x..x..x..'], snare: ['....x..g.g..x...', '....x..g.g..x.g.'], hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.xxx.x.x.o.'], rim: ['................'],
      roots: [0, 5, 2, 6], bass: [[[0, 0, 26], [2, 0, 18], [10, 4, 21], [13, 2, 18]]], chord: [0, 10], tune: [[0, 7], [6, 9], [12, 11], [32, 7], [38, 9], [44, 8], [50, 6]],
      say: 'Busy, loud drums, the sort you find on old funk records.', hear: 'Midnight in a Perfect World, 1996' },
    { name: 'Air', bpm: 79, key: 11, scale: 'dorian', stack: [0, 2, 4, 6], v: 0, lazy: 3, dust: 2, echo: 28, ring: 4, gap: 4, lead: 'flute', leadName: 'Flute',
      kit: { kick: [118, 50, .2], snare: [190, 1700, .13, .32], hat: [8200, .04] },
      kick: ['x.....x.x.......', 'x.....x.x..x....'], snare: ['....x.......x...'], hat: ['x.xxx.xxx.xxx.xx', 'x.xxx.xxx.xxx.o.'], rim: ['................'],
      roots: [0, 0, 6, 3], bass: [[[0, 0, 27], [3, 4, 19], [6, 7, 20], [8, 0, 24], [11, 2, 18], [14, 4, 19]], [[0, 0, 27], [6, 4, 19], [8, 7, 21], [10, 6, 18], [12, 4, 20]]], chord: [2, 10], tune: [[0, 11], [12, 9], [16, 8], [32, 7], [40, 9], [44, 11], [48, 10]],
      say: 'Soft and sunny. The bass guitar has the tune most of the time.', hear: 'La femme d\'argent, 1998' },
    { name: 'Boards of Canada', bpm: 84, key: 9, scale: 'mixo', stack: [0, 3, 4, 7], v: 1, lazy: 1, dust: 7, echo: 32, ring: 6, gap: 6, lead: 'wobble', leadName: 'Old synth',
      kit: { kick: [130, 48, .26], snare: [210, 1300, .16, .42], hat: [5200, .05] },
      kick: ['x.....x.x.......', 'x..x....x.....x.'], snare: ['....x.......x...'], hat: ['..x...x...x...x.', '..x..xx...x...x.'], rim: ['................'],
      roots: [0, 5, 3, 1], bass: [[[0, 0, 25], [8, 0, 18]]], chord: [0], tune: [[0, 9], [6, 8], [12, 7], [22, 9], [32, 11], [38, 9], [44, 8], [54, 6]],
      say: 'Like the music from an old school science film, a bit out of tune on purpose.', hear: 'Roygbiv, 1998' },
    { name: 'J Dilla', bpm: 94, key: 8, scale: 'major', stack: [2, 4, 6, 8], v: 0, lazy: 9, back: 6, dust: 6, echo: 12, ring: 2, gap: 3, lead: 'horn', leadName: 'Horn',
      kit: { kick: [125, 46, .22], snare: [240, 2100, .13, .6], hat: [7000, .045] },
      kick: ['x..x...x..x.....', 'x......x.xx....x'], snare: ['....x.......x...'], hat: ['x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.xxx.'], rim: ['................', '..............x.'],
      roots: [0, 3, 1, 4], bass: [[[0, 0, 27], [3, 0, 20], [7, 4, 20], [10, 2, 22]], [[0, 0, 27], [7, 0, 21], [9, 2, 19], [11, 4, 20], [15, -1, 17]]], chord: [0, 7], tune: [[4, 9], [7, 8], [10, 7], [36, 11], [42, 9]],
      say: 'The beat trips and catches itself. Turn Swing and Lazy down to 0 to hear it played straight.', hear: 'the album Donuts, 2006' },
    { name: 'Nujabes', bpm: 98, key: 2, scale: 'dorian', stack: [0, 2, 6, 8], v: 0, lazy: 5, dust: 5, echo: 18, ring: 3, gap: 3, lead: 'flute', leadName: 'Flute',
      kit: { kick: [120, 48, .22], snare: [200, 1800, .17, .42], hat: [7400, .04] },
      kick: ['x......x..x.....', 'x..x...x..x.....'], snare: ['....x.......x...', '....x.......x..g'], hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.o.'], rim: ['...x......x.....', '................'],
      roots: [1, 4, 0, 0], bass: [[[0, 0, 26], [7, 4, 18], [10, 0, 22], [14, 2, 18]]], chord: [0, 6, 11], tune: [[0, 7], [3, 8], [6, 9], [12, 11], [18, 9], [24, 7], [38, 8], [44, 9], [50, 7]],
      say: 'Jazz piano and flute over a hip hop beat. A lot of study beats come from here.', hear: 'Aruarian Dance, 2004' }
  ];
  // For the other two pages.  two: the roots of the 808's two bars, picked so their notes are among the five it has.  snd: the sounds on Keys and Steps [chords, tune]
  const MORE = [
    { two: [0, 6], snd: ['sepiano', 'harpsi'] }, { two: [0, 4], snd: ['sepiano', 'v3'] }, { two: [0, 4], snd: ['sstrings', 'musicbox'] }, { two: [0, 5], snd: ['schoir', 'pizz'] },
    { two: [0, 0], snd: ['sepiano', 'flute'] }, { two: [0, 5], snd: ['sstrings', 'v3'] }, { two: [0, 3], snd: ['sepiano', 'trumpet'] }, { two: [0, 4], snd: ['sepiano', 'flute'] }];
  RECORDS.forEach((R, i) => Object.assign(R, MORE[i]));
  const NO = ['................'];
  const BEATS = [
    { name: 'Detroit electro', bpm: 124, key: 9, scale: 'minor', stack: [0, 2, 4], lazy: 0, lead: 'bell', two: [0, 5], snd: ['sstrings', 'v3'],
      kick: ['x.....x...x.....', 'x..x..x...x...x.'], snare: ['....x.......x...'], hat: ['x.xxx.xxx.xxx.xx', 'x.xxx.xxx.xxx.o.'], rim: NO, bell: ['..x..x....x.x...', '..x..x..x...x...'],
      roots: [0, 0, 5, 6], bass: [[[0, 0], [3, 0], [6, 7], [10, 0], [13, 4]]], chord: [0], tune: [[0, 11], [3, 9], [6, 7], [14, 8], [32, 9], [35, 11], [38, 12], [46, 11], [52, 8]],
      say: 'A robot beat. The kick stays off the count nearly all the time.', hear: 'Clear by Cybotron, 1983' },
    { name: 'Chicago house', bpm: 118, key: 9, scale: 'minor', stack: [0, 2, 4, 6], lazy: 2, lead: 'pluck', two: [0, 3], snd: ['sstrings', 'v3'],
      kick: ['x...x...x...x...'], snare: NO, clap: ['....x.......x...', '....x.......x..x'], hat: ['x.o.x.o.x.o.x.o.', 'x.o.x.o.x.o.xxo.'], rim: ['.......x..x.....', '...x......x.....'],
      roots: [0, 0, 3, 3], bass: [[[0, 0], [3, 7], [7, 6], [10, 4]], [[0, 0], [6, 4], [11, 6], [14, 7]]], chord: [0, 7], tune: [[8, 11], [14, 9], [24, 8], [40, 10], [46, 9], [56, 7]],
      say: 'The kick lands on every beat and the open hat answers in between.', hear: 'Can You Feel It by Mr. Fingers, 1986' },
    { name: 'New Orleans funk', bpm: 90, key: 0, scale: 'mixo', stack: [0, 2, 6], lazy: 3, lead: 'pluck', two: [0, 0], snd: ['sepiano', 'trumpet'],
      kick: ['x..x..x....x..x.', 'x..x....x.x.....'], snare: ['....x..g.g..x..g', '.g..x..g...x..g.'], hat: ['x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.x.o.'], rim: NO, bell: ['x...x...x...x...'],
      roots: [0, 0, 0, 3], bass: [[[0, 0], [3, 2], [6, 4], [11, 6], [14, 7]], [[0, 0], [3, 4], [8, 2], [10, 0]]], chord: [6, 14], tune: [[4, 9], [7, 11], [10, 9], [20, 7], [36, 11], [39, 13], [42, 11], [54, 9]],
      say: 'It comes from street parades. The snare has loud hits and quiet ones.', hear: 'Cissy Strut by The Meters, 1969' },
    { name: 'Bossa nova', bpm: 68, key: 2, scale: 'major', stack: [0, 2, 4, 6], lazy: 0, lead: 'flute', two: [0, 4], snd: ['sepiano', 'flute'],
      kick: ['x..xx..xx..xx..x'], snare: NO, hat: ['xxxxxxxxxxxxxxxx'], rim: ['x..x..x...x..x..', 'x..x..x...x..x..'], cow: ['x..x..x...x..x..'],
      roots: [0, 5, 1, 4], bass: [[[0, 0], [3, 4], [8, 4], [11, 0]]], chord: [0, 3, 6, 10], tune: [[2, 9], [6, 8], [10, 7], [18, 9], [24, 11], [34, 10], [40, 9], [50, 8], [56, 7]],
      say: 'Quiet and steady from Brazil, with a clicking part that leans ahead of the beat.', hear: 'Chega de Saudade by João Gilberto, 1958' },
    { name: 'One drop reggae', bpm: 74, key: 9, scale: 'minor', stack: [0, 2, 4], lazy: 4, lead: 'horn', two: [0, 3], snd: ['sepiano', 'trumpet'],
      kick: ['........x.......'], snare: NO, hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.xx'], rim: ['........x.......', '........x..x....'], cow: ['........x.......', '........x..x....'],
      roots: [0, 0, 3, 6], bass: [[[2, 0], [4, 2], [6, 4], [10, 0], [13, 0]], [[2, 0], [6, 2], [8, 0]]], chord: [4, 12], tune: [[6, 9], [8, 8], [12, 7], [38, 11], [40, 9], [44, 8]],
      say: 'Nothing big happens on 1. The kick waits for 3.', hear: 'One Drop by Bob Marley and the Wailers, 1979' },
    { name: 'Motorik', bpm: 158, key: 4, scale: 'major', stack: [0, 2, 4], lazy: 0, lead: 'pluck', two: [0, 0], snd: ['sstrings', 'v3'],
      kick: ['x.x...x.x.x...x.'], snare: ['....x.......x...'], hat: ['x.x.x.x.x.x.x.x.'], rim: NO,
      roots: [0, 0, 0, 3], bass: [[[0, 0], [4, 0], [8, 0], [12, 0]], [[0, 0], [4, 0], [8, 4], [12, 0]]], chord: [0], tune: [[0, 7], [12, 9], [24, 11], [40, 9], [52, 8]],
      say: 'A straight road from Germany. It keeps going and hardly changes.', hear: 'Hallogallo by Neu!, 1972' },
    { name: 'Synth pop', bpm: 128, key: 2, scale: 'minor', stack: [0, 2, 4], lazy: 0, lead: 'bell', two: [0, 5], snd: ['schoir', 'v3'],
      kick: ['x...x...x...x...', 'x...x...x...x.x.'], snare: ['....x.......x...'], clap: ['................', '............x.x.'], hat: ['..x...x...x...x.', '..x...x...x.x.x.'], rim: NO,
      roots: [0, 0, 5, 6], bass: [[[0, 0], [2, 7], [4, 0], [6, 7], [8, 0], [10, 7], [12, 0], [14, 7]]], chord: [0], tune: [[4, 9], [7, 11], [10, 9], [20, 8], [23, 7], [36, 12], [39, 11], [42, 9], [54, 8]],
      say: 'A drum machine that plays like a drum machine, with a bass that jumps up and down an octave.', hear: 'Blue Monday by New Order, 1983' },
    { name: 'Drum and bass', bpm: 172, key: 9, scale: 'minor', stack: [0, 2, 4, 6], lazy: 0, lead: 'flute', two: [0, 5], snd: ['sstrings', 'flute'],
      kick: ['x.........x.....', 'x.x.......x..x..'], snare: ['....x..g.g..x...', '....x..g.g..x..g'], hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.o.'], rim: NO,
      roots: [0, 0, 5, 5], bass: [[[0, 0], [10, 0]], [[6, 4], [10, 2]]], chord: [0], tune: [[0, 11], [16, 9], [24, 8], [32, 9], [48, 7]],
      say: 'Fast drums under slow chords. Count it at half the speed and it feels calm.', hear: 'Horizons by LTJ Bukem, 1995' },
    // low: the bass is played on something else, [sound, name]. pad: another drum on one of the Keys and Steps pads, pad: [drum, name]
    { name: 'Cumbia', bpm: 90, key: 9, scale: 'minor', stack: [0, 2, 4], lazy: 0, lead: 'pluck', two: [0, 4], snd: ['saccord', 'clarinet'], pad: { 2: [44, 'Scraper'], 3: [46, 'Long scrape'], 5: [50, 'Caller drum'] },
      kick: ['x.......x.......', 'x.......x..x....'], snare: NO, hat: ['x.xxx.xxx.xxx.xx'], rim: ['..x...x...x...x.'], cow: ['..x...x...x...x.'],
      roots: [0, 0, 4, 0], bass: [[[0, 0], [4, 2], [6, 4], [8, 0], [12, 2], [14, 4]]], chord: [2, 6, 10, 14], tune: [[0, 11], [3, 11], [6, 10], [8, 9], [12, 8], [14, 9], [32, 8], [35, 8], [38, 9], [40, 10], [44, 8], [48, 7]],
      say: 'From the Caribbean coast of Colombia. The small drum always lands between the beats.', hear: 'El Pescador by Totó la Momposina, 1993' },
    { name: 'Champeta', bpm: 130, key: 7, scale: 'major', stack: [0, 2, 4], lazy: 0, lead: 'pluck', two: [0, 4], snd: ['v1', 'steelgtr'],
      kick: ['x..x..x.x..x..x.', 'x..x..x.x..x.xx.'], snare: ['....x..g....x..g', '....x..g..x.x.x.'], hat: ['x.x.x.x.x.x.x.x.'], rim: ['...x..x....x..x.'],
      roots: [0, 3, 4, 3], bass: [[[0, 0], [3, 0], [6, 2], [8, 4], [11, 4], [14, 2]]], chord: [2, 6, 10, 14], tune: [[0, 9], [2, 11], [4, 12], [6, 11], [8, 9], [10, 11], [16, 10], [18, 12], [20, 14], [22, 12], [32, 11], [34, 13], [36, 11], [38, 10], [48, 10], [52, 9], [56, 7]],
      say: 'Party music from Cartagena, in Colombia. It grew out of records that came in from Africa on ships.', hear: 'the collection Palenque Palenque, 1975 to 1991' },
    { name: 'Afrobeat', bpm: 108, key: 7, scale: 'dorian', stack: [0, 2, 6], lazy: 1, lead: 'horn', two: [0, 0], snd: ['v1', 'sax'],
      kick: ['x.....x.x.....x.', 'x..x....x.x...x.'], snare: ['...g.g..x..g.g..', '.g...g..x..g..x.'], hat: ['x.x.x.x.x.x.x.o.', 'x.xxx.x.x.xxx.o.'], rim: NO,
      roots: [0, 0, 0, 0], bass: [[[0, 0], [3, 0], [6, 2], [10, 4], [12, 3]], [[2, 0], [4, 2], [7, 0], [11, 6], [14, 7]]], chord: [3, 6, 11], tune: [[0, 11], [3, 11], [6, 13], [10, 11], [14, 9], [32, 9], [35, 11], [38, 10], [42, 9], [46, 7]],
      say: 'From Nigeria. The drums keep moving and the snare has quiet hits in the gaps.', hear: 'the album Secret Agent by Tony Allen, 2009' },
    { name: 'Highlife', bpm: 112, key: 0, scale: 'major', stack: [0, 2, 4], lazy: 0, lead: 'pluck', two: [0, 4], snd: ['snylon', 'trumpet'], pad: { 7: [56, 'Bell'] },
      kick: ['x.......x.......', 'x.......x.....x.'], snare: ['......g.......g.'], hat: ['x.xxx.xxx.xxx.xx'], rim: NO, bell: ['x..x..x...x.x...'],
      roots: [0, 3, 4, 0], bass: [[[0, 0], [6, 2], [8, 4], [12, 2]]], chord: [2, 4, 7, 10, 12, 15], tune: [[0, 9], [3, 11], [6, 11], [10, 10], [12, 9], [16, 10], [19, 12], [22, 12], [26, 11], [28, 10], [32, 11], [35, 10], [38, 8], [42, 9], [48, 7]],
      say: 'From Ghana. The bell plays one pattern the whole way and everybody listens to it.', hear: 'All For You by E. T. Mensah and the Tempos' },
    { name: 'Soukous', bpm: 126, key: 2, scale: 'major', stack: [0, 2, 4], lazy: 0, lead: 'pluck', two: [0, 3], snd: ['snylon', 'steelgtr'],
      kick: ['x...x...x...x...'], snare: ['x..x..x...x.x...', 'x..x..x...x.xxx.'], hat: ['x.xxx.xxx.xxx.xx'], rim: NO,
      roots: [0, 3, 4, 3], bass: [[[0, 0], [3, 2], [6, 4], [10, 4], [12, 2], [14, 0]]], chord: [2, 6, 10, 14], tune: [[0, 14], [2, 13], [4, 11], [6, 13], [8, 14], [10, 13], [12, 11], [14, 9], [16, 12], [18, 14], [20, 12], [22, 10], [32, 13], [34, 11], [36, 13], [38, 15], [48, 12], [50, 10], [52, 12], [54, 14]],
      say: 'Fast guitar music from the Congo. The snare plays the pattern that the bell has in Highlife.', hear: 'the album Kwassa Kwassa by Kanda Bongo Man, 1989' },
    { name: 'Amapiano', bpm: 112, key: 5, scale: 'minor', stack: [0, 2, 4, 6], lazy: 3, lead: 'flute', two: [0, 5], snd: ['sepiano', 'flute'], low: ['smarimba', 'Log'],
      kick: ['x...x...x...x...'], snare: NO, hat: ['x.xxx.xxx.xxx.xx'], rim: ['....x..x....x...', '....x..x....x.x.'],
      roots: [0, 0, 5, 4], bass: [[[3, 0], [6, 0], [10, 4], [13, 0]], [[3, 0], [6, 7], [8, 4], [10, 0], [13, 4], [14, 2]]], chord: [0, 7], tune: [[4, 11], [10, 9], [20, 8], [36, 9], [42, 7], [52, 8]],
      say: 'Slow house music from South Africa. The log drum plays the bass line, and it stays away from the count of 1.', hear: 'the album Amukelani by Kelvin Momo, 2022' }
  ];
  // Lo-fi beats, each after somebody whose music lo-fi borrows from. They sit after the drum beats on the other two pages, so old links still find the right beat. Dusty Crate has them after the eight.
  const LOFI = [
    { name: 'Lo-fi Jamal', bpm: 78, key: 3, scale: 'major', stack: [0, 2, 6, 8], v: 0, lazy: 5, back: 4, dust: 6, echo: 14, ring: 3, gap: 3, lead: 'piano', leadName: 'Piano', two: [0, 3], snd: ['sepiano', 'piano'],
      kit: { kick: [105, 44, .24], snare: [195, 1500, .13, .3], hat: [6000, .03] },
      kick: ['x......x..x.....', 'x.....x...x..x..'], snare: ['....x.......x...', '....x.......x..g'], hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.xxx.x.x.x.'], rim: ['................'],
      roots: [1, 4, 0, 5], bass: [[[0, 0, 26], [7, 0, 16], [10, 4, 19]], [[0, 0, 26], [8, 2, 18], [14, 4, 17]]], chord: [0, 10], tune: [[4, 11], [6, 13], [7, 11], [26, 9], [28, 8], [44, 14], [46, 13], [58, 9]],
      say: 'Two or three piano notes, and then a long wait. Good for homework.', hear: 'Poinciana by Ahmad Jamal, 1958' },
    { name: 'Lo-fi Guaraldi', bpm: 88, key: 0, scale: 'mixo', stack: [0, 4, 7, 9], v: 0, lazy: 3, back: 3, dust: 5, echo: 12, ring: 2, gap: 3, lead: 'piano', leadName: 'Piano', two: [0, 6], snd: ['spiano', 'piano'],
      kit: { kick: [112, 47, .2], snare: [215, 1700, .1, .26], hat: [6600, .03] },
      kick: ['x.....x.x.....x.'], snare: ['............x...', '....g.......x...'], hat: ['x.xxx.xxx.xxx.xx', 'x.xxx.xxx.xxx.x.'], rim: ['x..x..x...x..x..', '...x..x...x..x..'],
      roots: [0, 6, 3, 0], bass: [[[0, 0, 26], [6, 4, 19], [8, 4, 22], [14, 0, 18]]], chord: [0, 6, 11], tune: [[2, 9], [4, 11], [7, 12], [10, 11], [18, 13], [22, 11], [34, 9], [36, 11], [39, 10], [42, 7], [54, 8], [56, 7]],
      say: 'Cheerful jazz piano with a bit of Brazil in the drums. He wrote the music for the Peanuts cartoons.', hear: 'Cast Your Fate to the Wind by the Vince Guaraldi Trio, 1962' },
    { name: 'Lo-fi Madlib', bpm: 84, key: 10, scale: 'dorian', stack: [0, 2, 4, 6], v: 3, lazy: 7, back: 6, dust: 9, echo: 16, ring: 3, gap: 3, lead: 'bell', leadName: 'Vibes', two: [0, 3], snd: ['sepiano', 'vibes'],
      kit: { kick: [135, 50, .22], snare: [205, 1600, .18, .5], hat: [5600, .05] },
      kick: ['x.x....x..x.....', 'x..x....x.x....x'], snare: ['....x.......x...', '....x..g....x.g.'], hat: ['x.x.x.x.x.x.x.x.', 'x.x.xxx.x.x.x.o.'], rim: ['................'],
      roots: [0, 0, 3, 3], bass: [[[0, 0, 27], [3, 0, 18], [7, 2, 20], [10, 4, 21]], [[0, 0, 27], [6, 4, 19], [10, 6, 20], [14, 4, 17]]], chord: [0, 7], tune: [[4, 11], [6, 9], [9, 10], [12, 9], [36, 11], [38, 13], [42, 9], [60, 8]],
      say: 'Old jazz records chopped up, with the drums left rough.', hear: 'the album Shades of Blue by Madlib, 2003' },
    { name: 'Lo-fi Hisaishi', bpm: 72, key: 5, scale: 'major', stack: [0, 2, 4, 6], v: 0, lazy: 3, back: 3, dust: 4, echo: 24, ring: 4, gap: 4, lead: 'piano', leadName: 'Piano', two: [3, 4], snd: ['sstrings', 'piano'],
      kit: { kick: [100, 42, .28], snare: [180, 1300, .11, .24], hat: [5800, .025] },
      kick: ['x.........x.....', 'x......x..x.....'], snare: ['....x.......x...'], hat: ['..x...x...x...x.', '..x...x...x.x.x.'], rim: ['................'],
      roots: [3, 4, 2, 5], bass: [[[0, 0, 25], [10, 0, 17]]], chord: [0], tune: [[0, 9], [4, 11], [8, 14], [14, 13], [20, 11], [32, 9], [36, 11], [40, 13], [46, 11], [52, 9], [56, 8]],
      say: 'The chords go up, up, down and up, which you hear in a lot of songs from Japan. He writes the music for the Studio Ghibli films.', hear: 'One Summer\'s Day by Joe Hisaishi, 2001' }
  ];
  const SCALE = { mixo: [0, 2, 4, 5, 7, 9, 10], spooky: [0, 2, 3, 5, 7, 8, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], major: [0, 2, 4, 5, 7, 9, 11] };
  const NAMES = ['C', 'C sharp', 'D', 'E flat', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'B flat', 'B'], on = (list, bar) => list[bar % list.length];
  const semi = (R, d) => { const s = SCALE[R.scale], o = Math.floor(d / 7); return s[d - o * 7] + 12 * o; };   // scale step -> semitones up from the key
  function grid(R, five) {
    const near = (d) => { const x = ((semi(R, d) % 12) + 12) % 12; let best = 0; five.forEach((v, i) => { const q = (y) => { const k = Math.abs(((y % 12) + 12) % 12 - x); return Math.min(k, 12 - k); }; if (q(v) < q(five[best])) best = i; }); return best; };
    const out = { drums: [], notes: [] };
    [0, 1].forEach((bar) => {
      const line = (p, c) => on(p, bar).split('').map((x) => c.indexOf(x) >= 0), none = () => Array(16).fill(-1), bass = none(), tune = none(), pad = none(), root = R.two[bar];
      on(R.bass, bar).forEach(([at, d]) => { bass[at] = near(root + d); }); R.chord.forEach((at) => { pad[at] = near(root + 2); }); R.tune.forEach(([at, d]) => { if (at >> 4 === bar * 2) tune[at & 15] = near(d); });
      out.drums.push([line(R.kick, 'x'), line(R.snare, 'x'), line(R.clap || NO, 'x'), line(R.hat, 'x'), line(R.hat, 'o'), line(R.bell || R.cow || NO, 'x')]); out.notes.push(R.lead === 'bell' || R.lead === 'wobble' ? [bass, none(), pad, tune] : [bass, tune, pad, none()]);
    });
    return out;
  }
  function loop(R) {
    const beat = Array.from({ length: 16 }, () => Array(64).fill(0)), pads = { 0: ['d', 36, 'Kick', 0, 6, 1], 1: ['d', 38, 'Snare', 1, 5, 1], 2: ['d', 42, 'Hat', 2, 2, 1], 3: ['d', 46, 'Open hat', 2, 2, 1], 5: ['d', 37, 'Rim', 1, 2, 1] }, n = 7;
    if (R.snare.join('').indexOf('g') >= 0) pads[4] = ['d', 38, 'Soft snare', 1, 0, 1];
    if (R.clap) pads[6] = ['d', 39, 'Clap', 1, 5, 1]; if (R.bell) pads[7] = ['d', 56, 'Cowbell', 3, 2, 1];
    Object.keys(R.pad || {}).forEach((k) => { pads[k][1] = R.pad[k][0]; pads[k][2] = R.pad[k][1]; }); const under = R.low || ['sbassgtr', 'Bass'];
    for (let i = 0; i < 64; i++) { const bar = i >> 4, s = i & 15, c = (p) => on(p, bar)[s], h = c(R.hat); if (c(R.kick) === 'x') beat[0][i] = 1; if (c(R.snare) === 'x') beat[1][i] = 1; if (c(R.snare) === 'g') beat[4][i] = 1; if (h === 'x') beat[2][i] = s % 4 ? 1 : 2; if (h === 'o') beat[3][i] = 1; if (c(R.rim) === 'x') beat[5][i] = 1; if (R.clap && c(R.clap) === 'x') beat[6][i] = 1; if (R.bell && c(R.bell) === 'x') beat[7][i] = 1; }
    // Four pads of bass: the notes it plays most. One that has no pad goes to the closest.
    let low = 24 + R.key; if (low < 28) low += 12; const hits = [], count = {}; R.roots.forEach((r, bar) => on(R.bass, bar).forEach(([at, d]) => { const x = low + semi(R, r + d < 0 ? r + d + n : r + d); hits.push([bar * 16 + at, x]); count[x] = (count[x] || 0) + 1; }));
    const most = Object.keys(count).map(Number).sort((a, b) => count[b] - count[a]).slice(0, 4); [4, 2, 6, 3].forEach((d) => { const x = low + semi(R, d); if (most.length < 4 && most.indexOf(x) < 0) most.push(x); }); most.sort((a, b) => a - b);
    most.forEach((x, k) => { pads[8 + k] = ['n', [x], under[1] + ' ' + NAMES[x % 12], 4, 3, 4, under[0]]; }); hits.forEach(([at, x]) => { let k = 0; most.forEach((y, j) => { if (Math.abs(y - x) < Math.abs(most[k] - x)) k = j; }); beat[8 + k][at] = 1; });
    // Four pads of chords
    const roots = R.roots.filter((r, k, a) => a.indexOf(r) === k); [4, 3, 5, 1].forEach((r) => { if (roots.length < 4 && roots.indexOf(r) < 0) roots.push(r); });
    roots.forEach((r, k) => { const x = R.key + semi(R, r), third = semi(R, r + 2) - semi(R, r); pads[12 + k] = ['n', R.stack.map((d) => 48 + R.key + semi(R, r + d)).filter((v, j, a) => a.indexOf(v) === j).sort((a, b) => a - b), NAMES[x % 12] + (third === 3 ? ' minor' : ''), 6, 0, R.chord.length > 1 ? 6 : 14, R.snd[0]]; });
    R.roots.forEach((r, bar) => R.chord.forEach((at) => { beat[12 + roots.indexOf(r)][bar * 16 + at] = 1; }));
    const tune = Array(64).fill(0); const top = R.key + Math.max.apply(null, R.tune.map((x) => semi(R, x[1]))), down = top > 26 ? 12 : 0; R.tune.forEach(([at, d], k) => { const next = k + 1 < R.tune.length ? R.tune[k + 1][0] : 64; tune[at] = { n: 60 + R.key + semi(R, d) - down, s: false, a: false }; for (let i = at + 1; i < Math.min(next, at + 6); i++) tune[i] = -1; });
    return { pads, beat, tune };
  }
  const WORLD = { 'Cumbia': 'Colombia', 'Champeta': 'Colombia', 'Afrobeat': 'Nigeria', 'Highlife': 'Ghana', 'Soukous': 'Congo', 'Amapiano': 'South Africa', 'Bossa nova': 'Brazil', 'One drop reggae': 'Jamaica' };
  function fill(sel, value) {   // all of them in a menu, in groups
    const all = RECORDS.concat(BEATS, LOFI), g = {}; ['Around the world', 'Drum beats', 'Lo-fi', 'In the style of'].forEach((w) => { g[w] = document.createElement('optgroup'); g[w].label = w; sel.appendChild(g[w]); });
    Object.keys(WORLD).map((n) => all.find((R) => R.name === n)).concat(all.filter((R) => !WORLD[R.name])).forEach((R) => { const i = all.indexOf(R) + 1, c = WORLD[R.name]; g[c ? 'Around the world' : LOFI.includes(R) ? 'Lo-fi' : i <= RECORDS.length ? 'In the style of' : 'Drum beats'].appendChild(new Option(R.name + (c ? ', ' + c : ''), value ? value(i) : i)); });
  }
  window.SonicRecords = { fill, list: RECORDS, lofi: LOFI, crate: RECORDS.concat(LOFI), all: RECORDS.concat(BEATS, LOFI), key: (R) => NAMES[R.key], grid, loop };
})();

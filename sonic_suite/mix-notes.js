/* mix-notes.js: the liner notes for the Mix Room. mix_room.html opens them over the page. */
(function () {
  'use strict';
  var INK = '#231a08', LO = '#c2410c', MD = '#a16207', HI = '#0e7490';
  function band(y, a, b, c, name) { return '<rect x="' + (70 + a * 2.3) + '" y="' + y + '" width="' + (b - a) * 2.3 + '" height="16" rx="5" fill="' + c + '"/><text x="64" y="' + (y + 12) + '" text-anchor="end">' + name + '</text>'; }
  var WHO = '<svg viewBox="0 0 320 190" role="img" aria-label="Which sounds are low, middle and high" font-family="system-ui,sans-serif" font-size="12" fill="' + INK + '">' + band(8, 0, 34, LO, 'Kick') + band(32, 4, 46, LO, 'Bass') + band(56, 28, 70, MD, 'Chords') + band(80, 36, 78, MD, 'Voice') + band(104, 46, 88, MD, 'Tune') + band(128, 74, 100, HI, 'Hi-hat') +
    '<path d="M70 154H300" stroke="' + INK + '"/><text x="70" y="172">low</text><text x="185" y="172" text-anchor="middle">middle</text><text x="300" y="172" text-anchor="end">high</text></svg>';
  function dot(x, y, c, name, side) { return '<circle cx="' + x + '" cy="' + y + '" r="9" fill="' + c + '"/><text x="' + (x + (side < 0 ? -14 : 14)) + '" y="' + (y + 4) + '" text-anchor="' + (side < 0 ? 'end' : 'start') + '">' + name + '</text>'; }
  var STAGE = '<svg viewBox="0 0 320 170" role="img" aria-label="Kick and bass in the middle, chords left, bells right, pad far away" font-family="system-ui,sans-serif" font-size="12" fill="' + INK + '"><ellipse cx="160" cy="90" rx="150" ry="74" fill="none" stroke="#b9a77c"/><path d="M152 98L160 82L168 98z"/>' + dot(152, 58, LO, 'Kick', -1) + dot(170, 58, LO, 'Bass', 1) + dot(86, 76, MD, 'Chords', -1) + dot(232, 76, HI, 'Bells', 1) + dot(160, 26, MD, 'Pad', 1) + '<text x="160" y="116" text-anchor="middle">you</text></svg>';
  window.MixNotes = [
    ['h2', 'Mix Room'], ['small', 'How to layer tracks and make them fit together'],
    ['h3', 'Where it came from'],
    ['p', 'Les Paul was a guitar player who liked taking machines apart. Around 1950 he and Mary Ford recorded at home by playing along with their own recordings. On “How High the Moon” there are only two people, but you hear a whole band of guitars and a group of singers.'],
    ['p', 'In Jamaica in the 1970s, King Tubby fixed radios and built his own mixing desk. He took finished songs, turned the singing off, left the drums and bass, and threw bits of guitar into a long echo. He did it live with his hands on the desk. That music is called dub.'],
    ['p', 'You can do both here. Layer the tracks on the tape deck first, then come in and mix them.'],
    ['h3', 'Layering: choosing what to record'],
    ['p', 'Start with a beat, then a bass, then chords, then a tune. Four tracks is plenty for a first tape.'],
    ['p', 'Give every track its own job. If you already have a busy tune, the next track should be slow or low or short. Two busy tunes at once is hard to listen to.'],
    ['p', 'Leave holes. If the drums hit on 1 and 3, put a sound on 2 and 4. If the tune stops for a bar, that’s a good bar for bells.'],
    ['p', 'Bring tracks in one at a time. On the tape deck, tap a track and pick the bars it plays on. A tape where everything plays from bar 1 has nowhere to go.'],
    ['h3', 'Low, middle and high'], ['svg', WHO], ['cap', 'Roughly where each sound sits. When two share a spot, one covers up the other.'],
    ['p', 'Only one or two tracks should be really low. Open every other track and turn up Low cut until you just start to miss something, then go back a little. It sounds like nothing on its own, but the whole tape gets clearer.'],
    ['p', 'If you can’t hear the tune, don’t turn it up first. Find what’s covering it, and turn that track’s Middle down 3 or 4.'],
    ['h3', 'Mixing: do it in this order'],
    ['ol', ['Turn every track down. Bring up the drums until they feel right.', 'Bring up the bass until it feels like part of the drums.', 'Add the rest one at a time, the most important first. Stop as soon as you can hear it.', 'Move tracks on the stage.', 'Fix the tone with Low cut, Low, Middle and High.', 'Add a bit of room and echo. This comes last.']],
    ['p', 'Leave the top quarter of the slider alone if you can. If you want one track louder, try turning the others down.'],
    ['h3', 'Placing things'], ['svg', STAGE], ['cap', 'A good place to start: low sounds in the middle, a pair on the sides, one far away.'],
    ['p', 'Keep the kick and the bass in the middle and close. Put things on the sides in pairs, one left and one right, so it doesn’t lean. Then push one track to the back, so there’s something far away.'],
    ['p', 'One moving track is fun. If they all move, nobody can follow it. Try the bells going round every 8 bars.'],
    ['h3', 'Changing it along the way'],
    ['p', 'Tap bar 5 and pull the drums down, then tap bar 7 and put them back up. You just made a quiet part. Jump changes it right on the beat, and Glide gets there slowly.'],
    ['h3', 'What the other sliders do'],
    ['ul', ['Squeeze makes loud notes quieter and brings up the soft ones. Good on bass and hand drums. Too much sounds flat.', 'Width at 0 puts the whole track in one spot. At 200 it spreads out to both sides.', 'Dips for makes a track duck each time another one hits. Set a pad to dip for the kick, and the pad breathes in time.', 'Glue does a little squeeze on everything together. Around 30 is enough.']],
    ['h3', 'Check it'],
    ['p', 'Switch Listen to Phone. If a track disappears, turn it up. Then press Without the mix and see if yours is really better. We match the loudness, because louder always seems better at first. Then take a break and listen again. Your ears get used to anything after ten minutes.'],
    ['h3', 'Try this'],
    ['p', 'Mix a tape using only the level sliders. No places, no echo. When it sounds good that way, everything else is easy.'],
    ['h3', 'Listen to'],
    ['list', [['Les Paul and Mary Ford', 'How High the Moon', '1951'], ['Wendy Carlos', 'Switched-On Bach', '1968'], ['The Beatles', 'Here Comes the Sun', '1969'], ['Augustus Pablo', 'King Tubby Meets Rockers Uptown', '1976']]],
    ['p', 'Wendy Carlos’s synthesizer played one note at a time, so every line on that record was recorded by itself and stacked up. Wear headphones for all four, and point to where each sound is.']
  ];
})();

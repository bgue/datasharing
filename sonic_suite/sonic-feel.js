/* sonic-feel.js: the Lazy slider on the drum pages (808 Grid, House Drums 909, Keys and Steps, Cumbia Circle, Dusty Crate).
   The kick stays on the beat and the rest of the kit sits a little behind it, the snare most of all.
     SonicFeel.lazy(part, amount, stepSeconds)   seconds late. part: 'low' | 'back' (snare, clap) | 'top' (hats and the rest). amount: 0-10
   Swing is separate, and each page does its own: every other sixteenth is late, for all the drums. Lazy never goes past 45 ms, or slow beats fall apart. */
(function () {
  'use strict';
  var HOW = { low: 0, back: 1, top: 0.6 };
  window.SonicFeel = { lazy: function (part, amount, sd) { return (HOW[part] || 0) * Math.min(0.045, amount * 0.022 * sd); } };
})();

/* sonic-space.js: the Reverb and Echo sliders. Load before sonic-core.js, or before a page's own script.
     const S = SonicSpace({ mount: el, rev: 0.25, echo: 0.12, onChange })   // the gains the synth starts with
     S.bind(ctx, reverbGain, echoGain)          a synth that has a reverb and an echo already
     S.add(ctx, from, to, { echoGain })         a synth that has not: builds them between two nodes
     S.get() S.set(URLSearchParams)             what a link carries (nothing while they are where they started) */
(function () {
  'use strict';
  var MAX = { rev: 1, echo: 0.7 };
  function SonicSpace(o) {
    var S = {}, ctx = null, nodes = {}, first = {}, now = {}, inputs = {}, gain0 = { rev: o.rev || 0, echo: o.echo || 0 };
    var KEYS = [['rev', 'rv', 'Reverb', 'spRev'], ['echo', 'ec', 'Echo', 'spEcho']];
    if (!document.getElementById('sp-style')) {
      var st = document.createElement('style'); st.id = 'sp-style';
      st.textContent = '.sp-ctl{display:flex;align-items:center;gap:6px;font:12px system-ui,sans-serif;color:#94a3b8;background:rgba(148,163,184,.10);border:1px solid rgba(203,213,225,.16);border-radius:10px;padding:6px 8px;min-height:34px}.sp-ctl input{width:92px;accent-color:var(--sc-accent,#38bdf8)}.sp-row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;padding:8px 12px}';
      document.head.appendChild(st);
    }
    function level(k) { return now[k] === first[k] ? gain0[k] : now[k] / 100 * MAX[k]; }
    function apply() { if (ctx) KEYS.forEach(function (K) { if (nodes[K[0]]) nodes[K[0]].gain.setTargetAtTime(level(K[0]), ctx.currentTime, 0.04); }); }
    KEYS.forEach(function (K) {
      var k = K[0], l = document.createElement('label'), i = document.createElement('input');
      first[k] = now[k] = Math.round(gain0[k] / MAX[k] * 100); l.className = 'sp-ctl'; l.textContent = K[2] + ' ';
      i.type = 'range'; i.min = 0; i.max = 100; i.value = now[k]; i.id = K[3]; l.appendChild(i); o.mount.appendChild(l); inputs[k] = i;
      i.addEventListener('input', function () { now[k] = +i.value; apply(); if (o.onChange) o.onChange(); });
    });
    S.bind = function (c, rev, echo) { ctx = c; nodes = { rev: rev, echo: echo }; KEYS.forEach(function (K) { if (nodes[K[0]]) nodes[K[0]].gain.value = level(K[0]); }); };
    S.add = function (c, from, to, x) {
      var len = Math.floor(c.sampleRate * 2.8), buf = c.createBuffer(2, len, c.sampleRate), rev = c.createConvolver(), rg = c.createGain(), eg = x && x.echoGain;
      for (var ch = 0; ch < 2; ch++) { var d = buf.getChannelData(ch); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
      rev.buffer = buf; from.connect(rev); rev.connect(rg); rg.connect(to);
      if (!eg) { var dl = c.createDelay(1), fb = c.createGain(), lp = c.createBiquadFilter(); eg = c.createGain(); dl.delayTime.value = 0.36; fb.gain.value = 0.38; lp.type = 'lowpass'; lp.frequency.value = 2400; from.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(eg); eg.connect(to); }
      S.bind(c, rg, eg);
    };
    S.get = function () { var r = {}; KEYS.forEach(function (K) { if (now[K[0]] !== first[K[0]]) r[K[1]] = now[K[0]]; }); return r; };
    S.set = function (p) { KEYS.forEach(function (K) { var v = p.has(K[1]) ? Math.round(+p.get(K[1])) : first[K[0]]; now[K[0]] = v >= 0 && v <= 100 ? v : first[K[0]]; inputs[K[0]].value = now[K[0]]; }); apply(); };
    return S;
  }
  // A row of its own, just above the tape deck
  SonicSpace.row = function () { var r = document.createElement('div'), m = document.querySelector('main'); r.className = 'sp-row'; m.parentNode.insertBefore(r, m.nextSibling); return r; };
  window.SonicSpace = SonicSpace;
})();

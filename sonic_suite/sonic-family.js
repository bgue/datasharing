/* sonic-family.js: the strip across the top of every page, and the big HDVG card.
   Load it straight after <body>, so the strip is there before anything measures the page.
   - "made with love in Alberta" on the left, "Get a fix from Brian" on the right.
   - Tapping the small HDVG Cousins tag beside a page's name opens the big card. */
(function () {
  'use strict';
  try { if (window.parent !== window && /^sonic-tape-\d+$/.test(window.name)) return; } catch (e) {}   // a tape layer: nobody sees it
  var st = document.createElement('style');
  st.textContent = '.hf-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;flex:none;box-sizing:border-box;padding:0 max(12px,env(safe-area-inset-right)) 0 max(12px,env(safe-area-inset-left));background:#07090f;color:#cbd5e1;font:600 12px/1 system-ui,-apple-system,sans-serif;border-bottom:1px solid rgba(203,213,225,.12)}' +
    '.hf-bar span{white-space:nowrap}.hf-bar button{all:unset;box-sizing:border-box;min-height:36px;display:flex;align-items:center;padding:0 2px 0 12px;color:#fde68a;cursor:pointer;white-space:nowrap;touch-action:manipulation}.hf-bar button:focus-visible,.hf-tag:focus-visible{outline:2px solid #38bdf8;border-radius:6px}' +
    ':where(a,button,label,select,summary,[role=button]){touch-action:manipulation}' +   // or a phone waits to see if a tap is a double tap
    '.hf-tag{position:relative;cursor:pointer;touch-action:manipulation}.hf-tag::after{content:"";position:absolute;inset:-14px -8px}' +
    '.hf-card{position:fixed;inset:0;z-index:98;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.75);font-family:system-ui,-apple-system,sans-serif}' +
    '.hf-card>div{box-sizing:border-box;width:100%;max-width:680px;max-height:100%;overflow:auto;padding:clamp(18px,5vmin,44px);border-radius:28px;background:#fbbf24;color:#1c1402;text-align:center}' +
    '.hf-card b{display:block;font-weight:900;font-size:min(27vw,25vh,190px);line-height:.95;letter-spacing:-.05em}.hf-card p{margin:.5em 0 0;font-weight:600;font-size:clamp(17px,3.6vmin,26px);line-height:1.3}.hf-card strong{display:block;font-weight:900;font-size:1.35em;line-height:1.2}.hf-card.hf-notes strong{display:inline;font-size:1em}' +
    '.hf-card button{all:unset;box-sizing:border-box;cursor:pointer;margin-top:22px;padding:13px 34px;border-radius:14px;background:#1c1402;color:#fde68a;font-weight:800;font-size:17px}.hf-card button:focus-visible{outline:3px solid #fff}@media(max-width:480px){.hf-bar button{min-height:32px}}.hf-bar .hf-ln{margin-left:auto;color:#7dd3fc;padding:0 10px;text-decoration:underline;text-underline-offset:3px}@media(min-width:700px){.hf-bar .hf-ln{font-size:15px;padding:0 16px}}@media(max-width:400px){.hf-bar{font-size:11px;padding-left:8px;padding-right:8px}.hf-bar button{padding-left:6px}.hf-bar .hf-ln{padding:0 4px}}@media(max-width:350px){.hf-bar{gap:6px}.hf-bar span{white-space:normal;line-height:1.25}.hf-bar span span{white-space:nowrap}}' +
    '.hf-notes{padding:12px}.hf-notes>div{max-width:560px;text-align:left;padding:18px;border-radius:20px;background:#fdf6e3;color:#231a08;font-size:16px;line-height:1.5}.hf-notes h2{margin:0;font-size:24px;line-height:1.15}.hf-notes small{display:block;margin-top:4px;font-size:14px;color:#6b5524}.hf-notes h3{margin:16px 0 4px;font-size:15px;color:#9a3412}.hf-notes p,.hf-notes li{margin:0 0 8px;font-weight:400;font-size:16px;line-height:1.5}.hf-notes ul{margin:4px 0 0;padding-left:20px}.hf-notes a{color:#9a3412;font-weight:700}.hf-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:14px}.hf-end{position:sticky;bottom:-18px;margin-bottom:-18px;padding:8px 0 16px;background:#fdf6e3}.hf-notes figure{margin:8px auto;max-width:360px}.hf-notes svg{display:block;width:100%;height:auto}.hf-notes .cap{font-size:14px;color:#6b5524}.hf-notes button{margin:0;padding:12px 26px}@media print{.hf-bar{display:none}}';
  document.head.appendChild(st);

  function fix() {
    if (window.SonicFix) { window.SonicFix.ask(); return; }
    var s = document.createElement('script'); s.src = 'sonic-fix.js'; s.onload = function () { window.SonicFix.ask(); }; document.head.appendChild(s);
  }
  function card(from) {
    var c = document.createElement('div'); c.className = 'hf-card'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true'); c.setAttribute('aria-label', 'HDVG Cousins');
    c.innerHTML = '<div><b>HDVG</b><p>For the cousins of the <strong>Hamelin Drouin Vladicka Gue</strong> clan</p><p>I hope you make great tunes together!</p><button type="button">Close</button></div>';
    var b = c.querySelector('button');
    function shut() { c.remove(); document.removeEventListener('keydown', key, true); from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); else if (e.key === 'Tab') { e.preventDefault(); b.focus(); } }   // the letters play notes on some pages
    b.onclick = shut; c.onclick = function (e) { if (e.target === c) shut(); };
    document.body.appendChild(c); document.addEventListener('keydown', key, true); b.focus();
  }
  var bar = document.createElement('div'); bar.className = 'hf-bar';
  bar.innerHTML = '<span>made with <span role="img" aria-label="love">❤️</span> in Alberta</span><button type="button">🔧 Get a fix from Brian</button>';
  bar.querySelector('button').onclick = fix; document.body.insertBefore(bar, document.body.firstChild);
  function tags() {
    Array.prototype.forEach.call(document.querySelectorAll('span[title^="For the cousins"],.clan'), function (t) {
      t.classList.add('hf-tag'); t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-haspopup', 'dialog');
      t.addEventListener('click', function () { card(t); });
      t.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); card(t); } });
    });
  }
  // ---------- this instrument's page of the liner notes, opened over the synth ----------
  var NOTES = { 'tr808_workstation_synth.html': 1, 'cellular_groovebox_synth.html': 8, 'cut_scratch_lab_synth.html': 24, 'beatbox_machine_synth.html': 27, 'keys_steps_synth.html': 58, 'ambient_eno_synth.html': 59, 'big_synth_synth.html': 60, 'squelch_bass_synth.html': 61, 'warm_synth_synth.html': 62, 'bell_piano_synth.html': 63, 'house_drums_synth.html': 64, 'cumbia_circle_synth.html': 65, 'drip_cave_synth.html': 66, 'sound_bath_synth.html': 67, 'water_drum_synth.html': 68, 'big_sleepy_synth.html': 69 }, n = NOTES[location.pathname.split('/').pop()];
  function notes(from) {
    var go = function () {
      var d = LINER.filter(function (x) { return x.n === n; })[0], c = document.createElement('div'), box = document.createElement('div'); c.className = 'hf-card hf-notes'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true'); c.setAttribute('aria-label', 'Liner notes');
      function add(tag, words) { var e = document.createElement(tag); e.textContent = words; box.appendChild(e); return e; }
      function part(head, words) { add('h3', head); [].concat(words).forEach(function (p) { add('p', p); }); }
      add('h2', d.name);
      if (d.locked) add('p', 'This one is locked for now.');
      else {
        add('small', d.who); part('Where it came from', d.from); part('Where you’ll hear it', d.did);
        if (d.here) { add('h3', 'Around here'); var hl = add('ul', ''); d.here.forEach(function (t) { var li = document.createElement('li'); t.split('**').forEach(function (w, i) { var e = i % 2 ? document.createElement('strong') : document.createTextNode(w); if (i % 2) e.textContent = w; li.appendChild(e); }); hl.appendChild(li); }); }
        add('h3', 'The music theory'); var f = add('figure', ''); f.innerHTML = LinerFig.draw(d.fig); add('p', d.fig.cap).className = 'cap'; d.theory.forEach(function (p) { add('p', p); });
        part('Try this', d.tryit); add('h3', 'Listen to'); var ul = add('ul', ''); d.listen.forEach(function (l) { var li = document.createElement('li'), t = document.createElement('strong'); t.textContent = l[0]; li.appendChild(t); li.appendChild(document.createTextNode(', ' + l[1] + ' (' + l[2] + ')')); ul.appendChild(li); });
        if (d.beats) { add('h3', 'The beats in the Beat menu'); add('p', 'We made these up in the style of the records here. The links go to Wikipedia.'); var bl = add('ul', ''); d.beats.forEach(function (t) { var li = document.createElement('li'), w = document.createElement('strong'), a = document.createElement('a'); w.textContent = t[0]; a.textContent = t[2]; a.href = t[3]; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(w); li.appendChild(document.createTextNode('. ' + t[1] + ' ')); li.appendChild(a); bl.appendChild(li); }); }
      }
      var row = add('div', ''), b = document.createElement('button'); row.className = 'hf-row hf-end'; b.type = 'button'; b.textContent = 'Close'; row.appendChild(b); c.appendChild(box);
      function shut() { c.remove(); document.removeEventListener('keydown', key, true); from.focus(); }
      function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }
      b.onclick = shut; c.onclick = function (e) { if (e.target === c) shut(); }; document.body.appendChild(c); document.addEventListener('keydown', key, true); b.focus({ preventScroll: true }); box.scrollTop = 0;
    };
    function load(src, then) { var s = document.createElement('script'); s.src = src; s.onload = then; document.head.appendChild(s); }
    if (typeof LinerFig !== 'undefined') go(); else load('liner-notes.js', function () { load('liner-fig.js', go); });
  }
  function link() { if (!n || bar.querySelector('.hf-ln')) return; var nb = document.createElement('button'); nb.type = 'button'; nb.setAttribute('role', 'link'); nb.className = 'hf-ln'; nb.textContent = 'Liner notes'; nb.onclick = function () { notes(nb); }; bar.insertBefore(nb, bar.lastChild); }
  // A synth earns that button by being used. The server decides every morning at 10 (morning.js), and has the news for the day.
  var here = location.pathname.split('/').pop();
  if (/_synth\.html$/.test(here)) {
    try { n = n || JSON.parse(localStorage.getItem('sonic-notes-open') || '{}')[here]; } catch (e) {}
    link();
    if (window.fetch && /^https?:$/.test(location.protocol)) {
      var h = {}; try { var c = JSON.parse(localStorage.getItem('sonic-card') || 'null'); if (c && c.token) h.Authorization = 'Bearer ' + c.token; } catch (e) {}
      fetch('/api/today', { headers: h }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j) return; n = j.open[here]; if (n) link(); else { var old = bar.querySelector('.hf-ln'); if (old) old.remove(); }
        try { localStorage.setItem('sonic-notes-open', JSON.stringify(j.open)); if (!j.today || /[?&]play\b/.test(location.search) || localStorage.getItem('sonic-news-seen') === (j.today.mark || j.today.day)) return; } catch (e) { return; }
        window.sonicToday = j.today; var nw = document.createElement('script'); nw.src = 'sonic-news.js'; document.head.appendChild(nw);
      }).catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tags); else tags();
  if (!/desk\.html$/.test(location.pathname)) { var log = document.createElement('script'); log.src = 'sonic-log.js'; document.head.appendChild(log); }   // what happened, and prizes
})();

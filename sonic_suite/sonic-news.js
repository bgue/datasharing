/* sonic-news.js: what's new, over the first synth somebody opens on the day. sonic-family.js decides when. */
(function () {
  'use strict';
  var KEY = 'sonic-news-seen', DAY = '2026-12-27', here = location.pathname.split('/').pop();
  try { if (localStorage.getItem(KEY) === DAY) return; } catch (e) { return; }
  var ITEMS = [
    ['Liner notes unlocked!', 'Read where each instrument came from.', 'Read them', 'liner_notes.html'],
    ['A better tape deck.', 'It’s easier to record yourself now. Thanks to Hazel for the request!'],
    ['New sound designer synth.', 'Build your own sound and put it on a pad.', 'Open Wave Bench', 'wave_bench_synth.html?design'],
    ['New minimalist synth.', 'Blip makes beats out of very little.', 'Open Blip', 'blip_synth.html']
  ];
  function el(tag, words) { var e = document.createElement(tag); if (words) e.textContent = words; return e; }
  function show() {
    try { localStorage.setItem(KEY, DAY); } catch (e) {}
    var c = el('div'), box = el('div'), ul = el('ul'), row = el('div'), b = el('button', 'Got it'), from = document.activeElement;
    c.className = 'hf-card hf-notes'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true'); c.setAttribute('aria-label', 'What’s new today'); box.appendChild(el('h2', 'What’s new today'));
    ITEMS.forEach(function (x) { var li = el('li'); li.appendChild(el('strong', x[0])); li.appendChild(document.createTextNode(' ' + x[1])); if (x[2] && x[3].split('?')[0] !== here) { li.appendChild(document.createTextNode(' ')); var a = el('a', x[2]); a.href = x[3]; li.appendChild(a); } ul.appendChild(li); });
    box.appendChild(ul); var hint = el('p'); hint.appendChild(el('strong', 'Try this:')); hint.appendChild(document.createTextNode(' use the BPM slider to slow a synth down big time. How does it sound?')); hint.style.marginTop = '14px'; box.appendChild(hint);
    row.className = 'hf-row'; b.type = 'button'; row.appendChild(b); box.appendChild(row); c.appendChild(box);
    function shut() { c.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }   // the letters play notes on some pages
    b.onclick = shut; c.onclick = function (e) { if (e.target === c) shut(); }; document.body.appendChild(c); document.addEventListener('keydown', key, true); b.focus({ preventScroll: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();

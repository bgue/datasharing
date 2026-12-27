/* sonic-news.js: this morning's news, over the first synth somebody opens that day.
   The server makes it at 10 (morning.js) and sonic-family.js puts it in window.sonicToday. What's new comes from whats-new.json. */
(function () {
  'use strict';
  var KEY = 'sonic-news-seen', d = window.sonicToday, here = location.pathname.split('/').pop(); if (!d) return;
  function el(tag, words) { var e = document.createElement(tag); if (words) e.textContent = words; return e; }
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function show() {
    if (document.querySelector('.hf-card')) return;   // they're already reading something. Next page, then
    try { localStorage.setItem(KEY, d.day); } catch (e) { return; }
    var c = el('div'), box = el('div'), row = el('div'), b = el('button', 'Got it'), from = document.activeElement;
    c.className = 'hf-card hf-notes'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true'); c.setAttribute('aria-label', 'What’s new'); box.appendChild(el('h2', 'What’s new'));
    box.appendChild(el('small', new Date(d.day + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })));
    if (d.unlocked.length) {
      box.appendChild(el('h3', 'Liner notes unlocked!')); var ul = el('ul');
      d.unlocked.slice(0, 6).forEach(function (x) { var li = el('li'), a = el('a', x.name); a.href = x.file; li.appendChild(x.file === here ? el('strong', x.name) : a); if (x.why) li.appendChild(document.createTextNode(', after ' + x.why)); ul.appendChild(li); }); box.appendChild(ul);
      var more = d.unlocked.length - 6; box.appendChild(el('p', (more > 0 ? 'And ' + more + ' more. ' : '') + 'Tap Liner notes at the top of the synth to read them.'));
    }
    if (d.news.length) {
      box.appendChild(el('h3', 'New today'));
      d.news.forEach(function (x) { var p = el('p'); p.appendChild(el('strong', x.title)); p.appendChild(document.createTextNode(' ' + x.words)); if (x.link && x.link.split('?')[0] !== here) { p.appendChild(document.createTextNode(' ')); var a = el('a', x.label); a.href = x.link; p.appendChild(a); } box.appendChild(p); });
    }
    var did = [], n = d.did; if (n.recordings) did.push(many(n.recordings, 'recording', 'recordings')); if (n.saved) did.push(many(n.saved, 'tape saved', 'tapes saved')); if (n.shares) did.push(many(n.shares, 'thing sent', 'things sent')); if (n.loops) did.push(many(n.loops, 'loop finished', 'loops finished'));
    if (did.length || (d.board && d.board.length)) {
      box.appendChild(el('h3', 'What the cousins did'));
      if (did.length) box.appendChild(el('p', 'Since ' + new Date(d.since).toLocaleDateString('en-CA', { weekday: 'long' }) + ': ' + list(did) + '.' + (d.top ? ' The synth opened most was ' + d.top.name + '.' : '')));
      if (d.board && d.board.length) { var ol = el('ol'); ol.style.cssText = 'margin:0;padding-left:24px'; d.board.forEach(function (x) { var li = el('li'); li.appendChild(el('strong', x.name)); li.appendChild(document.createTextNode(' ' + x.points + ' points')); ol.appendChild(li); }); box.appendChild(ol); }
    }
    row.className = 'hf-row'; row.style.cssText = 'position:sticky;bottom:-18px;margin-bottom:-18px;padding:8px 0 16px;background:#fdf6e3'; b.type = 'button'; row.appendChild(b); box.appendChild(row); c.appendChild(box);
    function shut() { c.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus({ preventScroll: true }); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }   // the letters play notes on some pages
    b.onclick = shut; c.onclick = function (e) { if (e.target === c) shut(); }; document.body.appendChild(c); document.addEventListener('keydown', key, true); b.focus({ preventScroll: true }); box.scrollTop = 0;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();

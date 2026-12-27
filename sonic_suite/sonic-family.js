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
    '.hf-card b{display:block;font-weight:900;font-size:min(27vw,25vh,190px);line-height:.95;letter-spacing:-.05em}.hf-card p{margin:.5em 0 0;font-weight:600;font-size:clamp(17px,3.6vmin,26px);line-height:1.3}.hf-card strong{display:block;font-weight:900;font-size:1.35em;line-height:1.2}' +
    '.hf-card button{all:unset;box-sizing:border-box;cursor:pointer;margin-top:22px;padding:13px 34px;border-radius:14px;background:#1c1402;color:#fde68a;font-weight:800;font-size:17px}.hf-card button:focus-visible{outline:3px solid #fff}@media(max-width:480px){.hf-bar button{min-height:32px}}@media print{.hf-bar{display:none}}';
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
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tags); else tags();
  if (!/desk\.html$/.test(location.pathname)) { var log = document.createElement('script'); log.src = 'sonic-log.js'; document.head.appendChild(log); }   // what happened, and prizes
})();

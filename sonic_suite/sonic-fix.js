/* "Get a fix from Brian": a box to say what went wrong, and the list of everything people have asked for.

   SonicFix.ask()       opens the box. It knows which synth it is on, and which tape if one was opened from a link.
   SonicFix.panel(el)   the list, for the main page.
   The server keeps the list (POST and GET /api/fixes). Tick things off with: node admin.js fixed <number> */
(function () {
  'use strict';
  if (window.SonicFix) return;
  var CSS = '.sfx{border:1px solid rgba(203,213,225,.14);border-radius:16px;padding:12px;background:#0d111a;color:#f1f5f9;font:14px/1.45 system-ui,sans-serif}.sfx-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}.sfx h2{margin:0;font-size:16px;font-weight:800}' +
    '.sfx button,.sfx-box button{font:700 14px system-ui,sans-serif;padding:9px 13px;border-radius:12px;border:1px solid rgba(203,213,225,.2);background:#1f2937;color:#f1f5f9;cursor:pointer}.sfx ul{list-style:none;margin:8px 0 0;padding:0}.sfx li{padding:8px 2px;border-top:1px solid rgba(203,213,225,.1);overflow-wrap:anywhere}' +
    '.sfx li small{display:block;color:#a9a9b4;font-size:12px}.sfx li b{color:#facc15}.sfx li.done{color:#a9a9b4}.sfx li.done b{color:#34d399}.sfx p{margin:8px 0 0;font-size:13px;color:#b6b6c2}' +
    '.sfx-box{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:92;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}.sfx-box form{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.2);border-radius:18px;padding:16px;width:100%;max-width:440px;display:flex;flex-direction:column;gap:10px;font:14px/1.5 system-ui,sans-serif}' +
    '.sfx-box b{font-size:16px}.sfx-box p{margin:0;color:#cbd5e1;font-size:13px}.sfx-box textarea,.sfx-box input{font:16px system-ui,sans-serif;background:#07090e;color:#f1f5f9;border:1px solid rgba(203,213,225,.25);border-radius:12px;padding:10px;width:100%;box-sizing:border-box}.sfx-box input{width:5.5em;text-transform:uppercase}' +
    '.sfx li a{display:inline-flex;align-items:center;min-height:40px;box-sizing:border-box;margin:6px 0 4px;padding:0 14px;border-radius:12px;background:#1f2937;border:1px solid rgba(203,213,225,.2);color:#fde68a;font-weight:700;text-decoration:none}.sfx-box .with input{width:22px;height:22px;flex:none;padding:0;accent-color:#2563eb}' +
    '.sfx-box label{display:flex;align-items:center;gap:10px}.sfx-box div{display:flex;gap:10px}.sfx-box div button{flex:1}.sfx-box .go{background:#2563eb;border-color:transparent}.sfx-box button:disabled{opacity:.5}@media (min-width:600px){.sfx-box{align-items:center}}';
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function style() { if (document.getElementById('sfx-css')) return; var s = mk('style', '', CSS); s.id = 'sfx-css'; document.head.appendChild(s); }
  function online() { return !!window.fetch && /^https?:$/.test(location.protocol); }
  function auth() { return window.SonicCard ? window.SonicCard.auth() : {}; }
  function get(k) { try { return JSON.parse(localStorage.getItem(k) || '""') || ''; } catch (e) { return ''; } }
  var reload = null;

  // What goes with the words: the tape on this page, or failing that the page's own link (key, sliders) -> what to upload, or null
  function proof(page) {
    try { var T = window.SonicTape; if (T && T.layers().some(function (L) { return !L.audio; })) return { kind: 'notes', synth: page, tape: T.tape() }; } catch (e) {}
    var h = location.hash.slice(1); return /_synth\.html$/.test(page) && /^(v=\d|patch=[\w+\/=%-]+$)/.test(h) ? { kind: 'link', synth: page, hash: h } : null;
  }
  function keep(it) {   // -> the tape's id, or null: the words still go without it
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 10000);
    var clips = window.SonicExport && window.SonicExport.clips ? window.SonicExport.clips(JSON.stringify(it)) : Promise.resolve();   // its recordings go first
    return clips.then(function () { return fetch('/api/tapes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, auth()), body: JSON.stringify(it), signal: ctl ? ctl.signal : undefined }); })
      .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { clearTimeout(to); return j && j.id || null; }).catch(function () { clearTimeout(to); return null; });
  }

  function ask() {
    style(); if (document.querySelector('.sfx-box')) return;
    var from = document.activeElement, s = mk('div', 'sfx-box'), f = mk('form'), page = location.pathname.split('/').pop() || 'index.html', it = proof(page);
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'Get a fix from Brian');
    f.innerHTML = '<b>Get a fix from Brian</b><p>Say what you were doing and what went wrong. It goes on the fix list on the main page, where anybody can read it.</p>' +
      '<textarea rows="4" maxlength="400" aria-label="What went wrong" placeholder="I tapped Play and it made no sound"></textarea><label>Your initials <input maxlength="3" autocomplete="off" autocapitalize="characters" aria-label="Your initials, if you like" placeholder="ABC"></label>' +
      (it ? '<label class="with"><input type="checkbox" checked> <span>' + (it.kind === 'notes' ? 'Send my tape too, so Brian can hear it' : 'Send this page the way I have it set up') + '</span></label>' : '') +
      '<p class="msg" aria-live="polite"></p><div><button type="button">Cancel</button><button type="submit" class="go">Send it</button></div>';
    var t = f.querySelector('textarea'), who = f.querySelector('input[maxlength]'), tick = f.querySelector('.with input'), msg = f.querySelector('.msg'), b = f.querySelectorAll('button');
    who.value = String(get('sonic-initials')).slice(0, 3);
    who.oninput = function () { who.value = who.value.toUpperCase().replace(/[^A-Z]/g, ''); };
    function shut() { s.remove(); document.removeEventListener('keydown', key, true); if (from && from.focus) from.focus(); }
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') shut(); }   // the letters play notes on some pages
    b[0].onclick = shut; s.onclick = function (e) { if (e.target === s) shut(); };
    f.onsubmit = function (e) {
      e.preventDefault(); if (!t.value.trim()) { msg.textContent = 'Write a few words first.'; t.focus(); return; }
      if (!online()) { msg.textContent = 'This only works on the website.'; return; }
      if (who.value) { try { localStorage.setItem('sonic-initials', JSON.stringify(who.value)); } catch (x) {} }
      b[1].disabled = true; msg.textContent = 'Sending…';
      var send = it && tick.checked, lost = false;
      (send ? keep(it) : Promise.resolve(null)).then(function (id) { lost = send && !id; return fetch('/api/fixes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, auth()), body: JSON.stringify({ synth: page, text: t.value, who: who.value, tape: id || undefined }) }); })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.message); return j; }); })
        .then(function (j) {
          f.innerHTML = ''; f.appendChild(mk('b', '', 'Sent')); f.appendChild(mk('p', '', 'It is number ' + j.n + ' on the fix list on the main page.' + (lost ? ' The ' + (it.kind === 'notes' ? 'tape' : 'page setup') + ' didn’t go through, only your words.' : '')));
          var c = mk('button', 'go', 'OK'); c.type = 'button'; c.onclick = shut; f.appendChild(c); c.focus(); if (reload) reload();
        })
        .catch(function (x) { b[1].disabled = false; msg.textContent = x instanceof TypeError || !x.message ? 'No connection. Your words are still here, so try again in a moment.' : x.message; });
    };
    s.appendChild(f); document.body.appendChild(s); document.addEventListener('keydown', key, true); t.focus();
  }

  function panel(box) {
    if (!box || !online()) return;
    style(); var all = false, list = null;
    function draw() {
      box.innerHTML = ''; var p = mk('section', 'sfx'), top = mk('div', 'sfx-top'), b = mk('button', '', 'Get a fix from Brian'); p.setAttribute('aria-label', 'Fix list');
      b.type = 'button'; b.onclick = ask; top.appendChild(mk('h2', '', '🔧 Fix list')); top.appendChild(b); p.appendChild(top);
      if (!list) p.appendChild(mk('p', '', 'The list is not answering right now.'));
      else if (!list.length) p.appendChild(mk('p', '', 'Nothing on it. If something goes wrong in a synth, tap Get a fix from Brian at the top of it.'));
      else {
        var ul = mk('ul'); (all ? list : list.slice(0, 5)).forEach(function (x) {
          var li = mk('li', x.done ? 'done' : ''); li.appendChild(mk('b', '', (x.done ? 'Fixed · ' : '') + x.name)); li.appendChild(document.createTextNode(' ' + x.text));
          li.appendChild(mk('small', '', '#' + x.n + ' · ' + new Date(x.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + (x.who ? ' · ' + x.who : '')));
          if (x.open) { var a = mk('a', 'go', x.tape === 'notes' ? '▶ Play their tape' : x.tape ? '▶ See it the way they had it' : 'Open ' + x.name); a.href = x.open; li.appendChild(a); } ul.appendChild(li);
        }); p.appendChild(ul);
        if (list.length > 5) { var m = mk('button', '', all ? 'Show fewer' : 'Show all ' + list.length); m.type = 'button'; m.onclick = function () { all = !all; draw(); }; p.appendChild(m); }
      }
      box.appendChild(p);
    }
    reload = function () {
      fetch('/api/fixes', { headers: auth() }).then(function (r) { if (r.status === 401) { box.innerHTML = ''; return; } if (!r.ok) throw 0; return r.json().then(function (j) { list = j.fixes; draw(); }); }).catch(function () { list = null; draw(); });
    };
    reload();
  }
  window.SonicFix = { ask: ask, panel: panel };
})();

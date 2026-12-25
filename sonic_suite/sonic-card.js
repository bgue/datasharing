/* ============================================================
   Sonic Suite: your Sonic card on this phone (sonic-card.js)

   Short links and full tapes are stored on the suite's server, and the server only stores
   them for people with a Sonic trading card. Each printed card has its own code (K7QM-3XPA).
   Scanning the card's QR code, or typing the code once, gives this phone a device token.
   Playing a link someone sent you never needs a card.

   SonicCard.get()            -> { token, card, serial } or null
   SonicCard.auth()           -> { Authorization: 'Bearer …' } or {}
   SonicCard.redeem(code)     -> Promise<{ ok, message }>
   SonicCard.ask(why)         -> Promise<boolean>  (sheet: type the card code; false = "not now")
   SonicCard.forget()         -> drops the token (the server said it no longer works)
   SonicCard.remember(j, synth)   keep a tape's delete token on this phone
   SonicCard.myTapes()        -> [{ id, deleteToken, synth, at }]
   SonicCard.deleteMine()     -> Promise<number deleted>
   SonicCard.reportButton(el) -> adds "Report this loop" when the page was opened from a /t/ link
   SonicCard.panel(el)        -> card status, code entry and "delete my links" (for the home page)
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicCard) return;
  var KEY = 'sonic-card', MINE = 'sonic-my-tapes';
  var CSS = '' +
    '.scd-sheet{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center;z-index:95;padding:16px}' +
    '.scd-card{background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.16);border-radius:18px;padding:16px;width:100%;max-width:420px;display:flex;flex-direction:column;gap:10px;font:14px system-ui,sans-serif}' +
    '.scd-card p{margin:0;color:#94a3b8;font-size:13px;line-height:1.4}' +
    '.scd-in{font:700 22px ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;text-align:center;padding:10px;border-radius:12px;background:#07090e;color:#fde68a;border:1px solid rgba(203,213,225,.25);width:100%;box-sizing:border-box}' +
    '.scd-msg{min-height:1.2em;font-size:12px;color:#fca5a5}' +
    '.scd-btns{display:flex;gap:8px}.scd-btn{flex:1;font:inherit;font-weight:700;cursor:pointer;border-radius:12px;padding:10px 12px;color:#f1f5f9;background:#1f2430;border:1px solid rgba(203,213,225,.16)}' +
    '.scd-go{background:#2563eb;border-color:transparent}.scd-btn:disabled{opacity:.5}' +
    '.scd-link{font:12px system-ui,sans-serif;background:none;border:0;color:#94a3b8;text-decoration:underline;cursor:pointer;padding:4px}' +
    '.scd-panel{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font:12px system-ui,sans-serif;color:#94a3b8}' +
    '.scd-panel b{color:#f1f5f9}.scd-panel .scd-btn{flex:0 0 auto;padding:6px 10px;font-size:12px}';
  function style() {
    if (document.getElementById('scd-style')) return;
    var st = document.createElement('style'); st.id = 'scd-style'; st.textContent = CSS; document.head.appendChild(st);
  }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  function online() { return !!window.fetch && /^https?:$/.test(location.protocol); }
  function load(k, dflt) { try { return JSON.parse(localStorage.getItem(k) || 'null') || dflt; } catch (e) { return dflt; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function get() { var c = load(KEY, null); return c && c.token ? c : null; }
  function auth() { var c = get(); return c ? { Authorization: 'Bearer ' + c.token } : {}; }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) {} }

  function redeem(code) {
    if (!online()) return Promise.resolve({ ok: false, message: 'Cards work on the suite\'s website.' });
    return fetch('/api/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code }) })
      .then(function (r) { return r.json().then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) {
        if (!x.r.ok) return { ok: false, message: x.j.message || 'That code did not work.' };
        store(KEY, { token: x.j.token, card: x.j.card, serial: x.j.serial, at: Date.now() });
        return { ok: true, message: 'Card activated!' };
      })
      .catch(function () { return { ok: false, message: 'No connection. Try again in a moment.' }; });
  }

  // Codes can be switched off on the server (REQUIRE_CARD=0). Then a phone gets its token by asking, and nobody
  // sees the box below. -> 'ok', 'code' (a code is needed) or 'no' (no answer)
  function pass() {
    if (!online()) return Promise.resolve('no');
    return fetch('/api/pass', { method: 'POST' }).then(function (r) {
      if (!r.ok) return r.status === 403 || r.status === 404 ? 'code' : 'no';
      return r.json().then(function (j) { store(KEY, { token: j.token, card: j.card, serial: j.serial, at: Date.now() }); return 'ok'; });
    }).catch(function () { return 'no'; });
  }
  function ask(why) { return pass().then(function (p) { return p === 'code' ? askCode(why) : p === 'ok'; }); }
  function askCode(why) {
    style();
    return new Promise(function (resolve) {
      var s = el('<div class="scd-sheet" role="dialog" aria-modal="true"><div class="scd-card">' +
        '<b>Got a Sonic card?</b><p></p>' +
        '<input class="scd-in" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" aria-label="Card code">' +
        '<div class="scd-msg" aria-live="polite"></div>' +
        '<div class="scd-btns"><button type="button" class="scd-btn">Not now</button><button type="button" class="scd-btn scd-go">Use code</button></div>' +
        '</div></div>');
      s.querySelector('p').textContent = why || 'Short links need the code printed on your Sonic card. You only type it once on this phone.';
      var inp = s.querySelector('input'), msg = s.querySelector('.scd-msg'), b = s.querySelectorAll('button');
      function done(v) { s.remove(); resolve(v); }
      b[0].onclick = function () { done(false); };
      b[1].onclick = function () {
        if (inp.value.replace(/[\s-]/g, '').length !== 8) { msg.textContent = 'Card codes have 8 letters and numbers.'; return; }
        b[1].disabled = true; msg.textContent = '';
        redeem(inp.value).then(function (x) { b[1].disabled = false; if (x.ok) done(true); else msg.textContent = x.message; });
      };
      inp.onkeydown = function (e) { if (e.key === 'Enter') b[1].onclick(); };
      document.body.appendChild(s);
      setTimeout(function () { inp.focus(); }, 50);
    });
  }

  function myTapes() { return load(MINE, []); }
  function remember(j, synth) {
    var mine = myTapes();
    mine.push({ id: j.id, deleteToken: j.deleteToken, synth: synth, at: Date.now() });
    store(MINE, mine.slice(-200));
  }
  function deleteMine() {
    var mine = myTapes(), n = 0;
    if (!online() || !mine.length) return Promise.resolve(0);
    return Promise.all(mine.map(function (t) {
      return fetch('/api/tapes/' + encodeURIComponent(t.id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + t.deleteToken } })
        .then(function (r) { if (r.status === 204 || r.status === 404) { n++; t.gone = true; } })
        .catch(function () {});
    })).then(function () { store(MINE, mine.filter(function (t) { return !t.gone; })); return n; });
  }

  // The /t/<id> landing page leaves the tape's id in sessionStorage for this button.
  function reportButton(container) {
    var id = null;
    try { id = sessionStorage.getItem('sonic-tape'); } catch (e) {}
    if (!id || !online() || !container) return;
    style();
    var b = el('<button type="button" class="scd-link">Report this loop</button>');
    b.onclick = function () {
      var reason = prompt('Report this loop to the Sonic Suite team. What is wrong with it? (optional)');
      if (reason === null) return;
      b.disabled = true;
      fetch('/api/tapes/' + encodeURIComponent(id) + '/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason }) })
        .then(function (r) { b.textContent = r.ok ? 'Reported. Thank you.' : 'Could not send the report.'; })
        .catch(function () { b.textContent = 'Could not send the report.'; });
      try { sessionStorage.removeItem('sonic-tape'); } catch (e) {}
    };
    container.appendChild(b);
  }

  function panel(container) {
    if (!container || !online()) return;
    style();
    var open = false;
    function render() {
      var c = get(), n = myTapes().length;
      container.innerHTML = '';
      if (open && !n) return;
      var p = el('<div class="scd-panel"></div>');
      var label = el('<span></span>');
      if (open) label.textContent = 'Links sent from this phone';
      else if (c) { label.innerHTML = 'Sonic card: <b></b>'; label.querySelector('b').textContent = c.serial || c.card || 'active'; }
      else label.textContent = 'No Sonic card on this phone. You can still play and send long links.';
      p.appendChild(label);
      if (!c && !open) {
        var add = el('<button type="button" class="scd-btn scd-go">Enter card code</button>');
        add.onclick = function () { ask('Type the code printed on your Sonic card. It lets this phone send short links.').then(render); };
        p.appendChild(add);
      }
      if (n) {
        var del = el('<button type="button" class="scd-btn">Delete my ' + n + ' short link' + (n === 1 ? '' : 's') + '</button>');
        del.onclick = function () {
          if (!confirm('Delete every short link this phone has sent? People you sent them to will not be able to open them.')) return;
          del.disabled = true;
          deleteMine().then(function (k) { alert('Deleted ' + k + ' link' + (k === 1 ? '' : 's') + '.'); render(); });
        };
        p.appendChild(del);
      }
      container.appendChild(p);
    }
    fetch('/api/me', { headers: auth() }).then(function (r) {
      if (r.status === 401) { forget(); render(); return; }
      return r.json().then(function (j) { open = !!j.open; render(); });
    }).catch(render);
  }

  window.SonicCard = { get: get, auth: auth, redeem: redeem, ask: ask, forget: forget, remember: remember, myTapes: myTapes, deleteMine: deleteMine, reportButton: reportButton, panel: panel };
})();

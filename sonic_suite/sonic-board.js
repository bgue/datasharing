/* sonic-board.js: the leaderboard on the home page and in Pass the Loop.
   SonicBoard.panel(el)  fills el. The scores come from the suite's server and need a Sonic card to see.
   Opened as a file, with no server, there is nothing to show and el stays empty. */
(function () {
  'use strict';
  var CSS = '.sbd{border:1px solid rgba(203,213,225,.18);border-radius:16px;padding:12px 14px;background:rgba(23,20,31,.85);color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif}' +
    '.sbd h2{margin:0;font-size:16px;font-weight:800}.sbd-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}' +
    '.sbd-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.sbd button{font:700 12px system-ui;padding:8px 11px;min-height:36px;border-radius:10px;border:1px solid rgba(203,213,225,.2);background:#221e2d;color:#f1f5f9;cursor:pointer}' +
    '.sbd button[aria-pressed=true]{background:#facc15;color:#14101c;border-color:transparent}.sbd ol{list-style:none;margin:0;padding:0}' +
    '.sbd li{display:grid;grid-template-columns:28px 64px 1fr auto;gap:8px;align-items:center;padding:6px 4px;border-top:1px solid rgba(203,213,225,.1);font-size:14px}.sbd li.me{background:rgba(250,204,21,.12);border-radius:8px}' +
    '.sbd .rk{color:#a9a9b4;font-weight:700;text-align:right}.sbd .nm{font:800 16px ui-monospace,Menlo,monospace;letter-spacing:.08em;overflow:hidden;text-overflow:ellipsis}.sbd .bar{height:8px;border-radius:4px;background:#facc15;min-width:3px}.sbd .ct{font-variant-numeric:tabular-nums;font-weight:700;text-align:right}.sbd .ct small{color:#a9a9b4;font-weight:500}' +
    '.sbd .why{grid-column:2/-1;font-size:12px;color:#b6b6c2;margin-top:-6px}.sbd p{margin:8px 0 0;font-size:13px;line-height:1.45;color:#b6b6c2}.sbd a{color:#facc15}';
  var TABS = [['points', 'Points'], ['tapes', 'Tapes'], ['1', 'Ear Gym 1'], ['2', 'Ear Gym 2'], ['3', 'Ear Gym 3'], ['4', 'Ear Gym 4'], ['loops', 'Pass the Loop']];
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function panel(box, first) {
    if (!box || !window.fetch || !/^https?:$/.test(location.protocol) || !window.SonicCard) return;
    if (!document.getElementById('sbd-css')) { var st = mk('style'); st.id = 'sbd-css'; st.textContent = CSS; document.head.appendChild(st); }
    var tab = first || null, data = null, note = '', locked = false;
    function rowsOf(k) { return !data ? [] : k === 'loops' || k === 'tapes' || k === 'points' ? data[k] || [] : (data.levels || {})[k] || []; }
    function draw() {
      box.innerHTML = '';
      var p = mk('section', 'sbd'), top = mk('div', 'sbd-top'); p.setAttribute('aria-label', 'Leaderboard');
      top.appendChild(mk('h2', '', '🏆 Leaderboard')); p.appendChild(top);
      if (!data) {
        if (locked) {
          var b = mk('button', '', 'Enter card code'); b.type = 'button';
          b.onclick = function () { window.SonicCard.ask('The leaderboard needs the code printed on your Sonic card. You only type it once on this phone.').then(function (ok) { if (ok) { locked = false; load(); } }); };
          top.appendChild(b); p.appendChild(mk('p', '', 'Type the code from a Sonic card to see who is on top.'));
        } else p.appendChild(mk('p', '', note || 'Fetching the scores…'));
        box.appendChild(p); return;
      }
      var r = mk('button', '', 'Refresh'); r.type = 'button'; r.onclick = load; top.appendChild(r);
      var tabs = mk('div', 'sbd-tabs');
      TABS.forEach(function (t) { var b = mk('button', '', t[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(t[0] === tab)); b.onclick = function () { tab = t[0]; draw(); }; tabs.appendChild(b); });
      p.appendChild(tabs);
      var rows = rowsOf(tab), loops = tab === 'loops', tapes = tab === 'tapes', pts = tab === 'points', ol = mk('ol'), n = function (x) { return pts ? x.points : tapes ? x.tapes : loops ? x.bars : x.fielded; }, max = rows.length ? n(rows[0]) : 1;
      rows.forEach(function (x) {
        var li = mk('li', x.you ? 'me' : ''), bar = mk('span', 'bar'), ct = mk('span', 'ct', n(x) + ' '); bar.style.width = Math.max(2, n(x) / max * 100) + '%';
        ct.appendChild(mk('small', '', pts ? 'points' : tapes ? (x.tapes === 1 ? 'tape' : 'tapes') : loops ? (x.bars === 1 ? 'bar' : 'bars') : 'answered, ' + x.right + ' right'));
        li.appendChild(mk('span', 'rk', x.rank)); li.appendChild(mk('span', 'nm', x.name)); li.appendChild(bar); li.appendChild(ct); if (pts) li.appendChild(mk('span', 'why', (x.prizes || []).join(', '))); ol.appendChild(li);
      });
      p.appendChild(ol);
      if (pts) p.appendChild(mk('p', '', (rows.length ? '' : 'Nobody on this one yet. ') + 'You get 10 points for every tape you save, up to five a day. You get 100 for the first thing you send, 100 for adding to somebody else’s tape and sending it on, and 100 for opening 10 synths. Put your initials in when you save or send something. If you play on more than one phone or tablet, use the same initials on each and it all adds up. If somebody already has yours, add a letter.'));
      else if (tapes) p.appendChild(mk('p', '', (rows.length ? '' : 'Nobody on this one yet. ') + 'Record a tape on any synth, tap Send tape and put your initials on it. Each new tape counts.'));
      else {
      var foot = mk('p', '', rows.length ? '' : 'Nobody on this one yet. '), a = mk('a', '', loops ? 'Start a loop' : 'Open the Ear Gym');
      a.href = loops ? 'pass_the_loop_synth.html' : 'rcm_ear_and_theory_studio.html'; foot.appendChild(a);
      foot.appendChild(document.createTextNode(loops ? '. Bars count once the loop they are in is finished.' : ' and put your initials in to get on here.')); p.appendChild(foot);
      }
      box.appendChild(p);
    }
    function load() {
      note = ''; if (!data) draw();
      fetch('/api/scores', { headers: window.SonicCard.auth() }).then(function (r) {
        if (r.status === 401) { window.SonicCard.forget(); locked = true; data = null; draw(); return; }
        if (!r.ok) throw new Error('scores');
        return r.json().then(function (j) {
          data = j;
          if (!tab) { tab = 'points'; TABS.some(function (t) { if (rowsOf(t[0]).some(function (x) { return x.you; })) { tab = t[0]; return true; } return false; }); if (!rowsOf(tab).length) TABS.some(function (t) { if (rowsOf(t[0]).length) { tab = t[0]; return true; } return false; }); }
          draw();
        });
      }).catch(function () { data = null; note = 'The board is not answering right now. Try again in a minute.'; draw(); });
    }
    load();
    return { reload: load };
  }
  window.SonicBoard = { panel: panel };
})();

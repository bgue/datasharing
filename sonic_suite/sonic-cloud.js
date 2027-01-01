/* ============================================================
   Sonic Suite: long tracks for SoundCloud (sonic-cloud.js)
   Opened from the ⋯ menu on every synth (sonic-export.js loads it then). Two ways to make one mp3:
     - the tape that's open, going round for 1, 3, 5 or 10 minutes
     - whatever the page is playing, from Start to Stop
   The person uploads the file themselves. Nothing is sent to SoundCloud from here.
   ============================================================ */
(function () {
  'use strict';
  if (window.SonicCloud) return;
  var KBPS = 256, LONGEST = 30 * 60, HOLD = 2, busy = false, last = null, X = window.SonicExport, UP = 'https://soundcloud.com/upload';
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function clock(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  function clean(s) { return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); }
  function synth() {   // the page's own name, without the HDVG badge and the line under it
    var h = document.querySelector('h1'), w = h && document.createTreeWalker(h, 4), n, t = ''; while (w && !t && (n = w.nextNode())) t = clean(n.nodeValue);
    return t || clean(document.title.split(/[|·:]/)[0]) || 'Sonic Suite';
  }

  // ---------- the mp3 maker, in a worker when it can be ----------
  function load(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { no(new Error(src)); }; document.head.appendChild(s); }); }
  function here(rate) {
    return (window.lamejs ? Promise.resolve() : load('vendor/lame.js')).then(function () { return window.SonicMp3 ? 0 : load('sonic-mp3.js'); }).then(function () {
      var m = window.SonicMp3(rate, KBPS); return { feed: m.feed, loop: function (c, n, f, g, onto) { return new Promise(function (ok) { m.loop(c, n, f, g, onto, function () { ok(m.end()); }); }); }, end: function () { return Promise.resolve(m.end()); }, stop: function () {} };
    });
  }
  function maker(rate) {
    return new Promise(function (ok, no) {
      var w, up = false, done, bad, tell = function () {}, late = setTimeout(function () { fail(); }, 8000);
      function fail() { clearTimeout(late); if (w) w.terminate(); if (up) { if (bad) bad(new Error('The mp3 maker stopped.')); return; } up = true; here(rate).then(ok, no); }
      try { w = new Worker('sonic-mp3.js'); } catch (e) { return fail(); }
      w.onerror = function (e) { if (e.preventDefault) e.preventDefault(); fail(); };
      w.onmessage = function (e) {
        var d = e.data;
        if (d.ready && !up) { up = true; clearTimeout(late); ok({
          feed: function (l, r) { w.postMessage({ l: l, r: r }, [l.buffer, r.buffer]); },
          loop: function (c, n, f, g, onto) { tell = onto; return new Promise(function (y, z) { done = y; bad = z; w.postMessage({ loop: c, times: n, fade: f, gain: g }); }); },
          end: function () { return new Promise(function (y, z) { done = y; bad = z; w.postMessage({ end: 1 }); }); }, stop: function () { w.terminate(); } }); }
        else if (d.at != null) tell(d.at); else if (d.done) { w.terminate(); done(d.done); }
      };
      w.postMessage({ rate: rate, kbps: KBPS });
    });
  }

  // ---------- sheets ----------
  function css() {
    if (document.getElementById('sc-css')) return; var s = el('style'); s.id = 'sc-css';
    s.textContent = '.sc-bar{position:fixed;z-index:88;left:50%;transform:translateX(-50%);top:calc(8px + env(safe-area-inset-top));display:flex;align-items:center;gap:12px;max-width:calc(100vw - 20px);box-sizing:border-box;padding:6px 6px 6px 16px;border-radius:999px;background:#111827;color:#f1f5f9;border:1px solid rgba(203,213,225,.3);box-shadow:0 6px 24px rgba(0,0,0,.5);font:700 14px system-ui,sans-serif;white-space:nowrap}' +
      '.sc-bar button{min-height:44px;padding:0 18px;border:0;border-radius:999px;background:#ef4444;color:#fff;font:800 14px system-ui,sans-serif;cursor:pointer}.sc-bar.wait button{background:#1f2937}.sc-bar span{overflow:hidden;text-overflow:ellipsis}.sc-sheet p{margin:0;color:#cbd5e1}.sc-sheet audio{width:100%}.sc-sheet .sc-row{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.sc-sheet .sc-row button{text-align:center;padding:12px 4px}.sc-sheet .sc-go{background:#facc15;color:#111;text-align:center}.sc-sheet .sc-two{text-align:center}.sc-sheet button:disabled{opacity:.45}';
    document.head.appendChild(s);
  }
  function sheet(title) {
    X.style(); css(); var from = document.activeElement, s = el('div', 'sx-menu sc-sheet'), c = el('div'), o = { box: c, onshut: null };
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', title); c.appendChild(el('b', '', title)); s.appendChild(c);
    function key(e) { e.stopPropagation(); if (e.key === 'Escape') o.shut(); }   // the letters play notes on some pages
    o.shut = function () { if (!s.parentNode) return; s.remove(); document.removeEventListener('keydown', key, true); if (o.onshut) o.onshut(); if (from && from.focus) from.focus(); };
    o.add = function (t, k, x) { var e = el(t, k, x); c.appendChild(e); return e; };
    o.close = function () { var b = o.add('button', 'sx-close', 'Close'); b.type = 'button'; b.onclick = o.shut; document.body.appendChild(s); document.addEventListener('keydown', key, true); c.querySelector('button').focus(); };
    s.onclick = function (e) { if (e.target === s) o.shut(); }; return o;
  }
  function bar(stop) { css(); var b = el('div', 'sc-bar'), t = el('span', '', ''), x = el('button', '', 'Stop'); b.setAttribute('role', 'status'); x.type = 'button'; x.onclick = stop; b.appendChild(t); b.appendChild(x); document.body.appendChild(b); return { say: function (w) { if (t.textContent !== w) t.textContent = w; }, wait: function (word) { b.classList.add('wait'); x.hidden = !word; x.textContent = word || ''; }, off: function () { b.remove(); } }; }
  function sorry(w) { var s = sheet('That didn’t work'); s.add('p', '', w); s.close(); }

  function ready(r) {
    last = r; var s = sheet('Your mp3 is ready'), url = URL.createObjectURL(r.blob), a = s.add('audio'), lab = s.add('label', 'sx-name', 'Name'), nm = el('input'), go, next;
    a.controls = true; a.src = url; a.preload = 'metadata'; nm.value = r.name; nm.maxLength = 60; lab.appendChild(nm);
    s.add('p', '', clock(r.secs) + ' long, ' + (r.blob.size / 1e6).toFixed(1) + ' MB. ' + (navigator.maxTouchPoints > 0 ? 'Save it to Files first. Then upload it on SoundCloud.' : 'Save it first. Then upload it on SoundCloud.'));
    go = s.add('button', 'sc-go', '1. Save the mp3'); go.type = 'button'; next = s.add('button', 'sc-two', '2. Open SoundCloud'); next.type = 'button';
    s.add('p', '', 'SoundCloud is a public website. Kids, ask a grown-up first. Choose Private there if it’s only for family.');
    go.onclick = function () { a.pause(); r.name = clean(nm.value) || r.name; go.disabled = true; r.blob.arrayBuffer().then(function (b) { return X.saveFile({ name: r.name + '.mp3', type: 'audio/mpeg', bytes: new Uint8Array(b) }); }).then(function (w) { go.disabled = false; if (w !== 'cancelled') go.textContent = '✓ Saved. Save it again'; }, function () { go.disabled = false; }); };
    next.onclick = function () { a.pause(); window.open(UP, '_blank', 'noopener'); };
    s.onshut = function () { a.pause(); a.removeAttribute('src'); a.load(); URL.revokeObjectURL(url); }; s.close();
  }

  // ---------- the tape, going round ----------
  function tape(mins) {
    var T = window.SonicTape, up = window.sonicStayUp, B = bar(null); busy = true; window.sonicStayUp = true; B.wait(''); B.say('Recording the tape once…');
    function off() { busy = false; window.sonicStayUp = up; B.off(); }
    T.loopSound(function (w) { B.say(w); }).then(function (t) {
      return maker(t.rate).then(function (m) {
        var peak = 0; t.chs.forEach(function (c) { for (var i = 0; i < c.length; i++) { var x = Math.abs(c[i]); if (x > peak) peak = x; } });
        if (peak < 0.0005) { m.stop(); throw new Error('The tape was silent.'); }
        var one = t.chs[0].length / t.rate, n = Math.max(1, Math.round(mins * 60 / one)); B.say('Making the mp3… 0%');
        return m.loop(t.chs, n, 6, Math.min(4, 0.9 / peak), function (p) { B.say('Making the mp3… ' + Math.round(p * 100) + '%'); }).then(function (parts) { off(); ready({ name: clean(t.name) || synth(), secs: one * n, blob: new Blob(parts, { type: 'audio/mpeg' }) }); });
      });
    }).catch(function (e) { off(); sorry(e && e.message || 'Could not make the mp3. Try again.'); });
  }

  // ---------- whatever you play ----------
  function play() {
    var list = (window.sonicAudio ? window.sonicAudio() : []).filter(function (c) { return c.state !== 'closed' && c.sonicReal; }), up = window.sonicStayUp;
    busy = true; window.sonicStayUp = true;
    var B = bar(stop), taps = [], m = null, q = [], held = 0, secs = 0, on = null, rate = 0, over = false, timer = setInterval(tick, 250);
    window.addEventListener('beforeunload', leaving); B.say('Play something. It starts when you do.');
    function leaving(e) { e.preventDefault(); e.returnValue = ''; }
    function tick() {
      (window.sonicAudio ? window.sonicAudio() : []).forEach(function (c) { if (c.sonicReal && c.state !== 'closed' && !taps.some(function (t) { return t.c === c; })) tap(c); });   // the first tap on a synth is often what makes its sound
      if (on) { B.say('● ' + clock(secs) + (on.c.state !== 'running' ? ' Paused. Tap the synth.' : '')); if (secs >= LONGEST) stop(); }
    }
    function tap(c) {
      var sp = c.createScriptProcessor(8192, 2, 1), t = { c: c, sp: sp }; taps.push(t); c.sonicOut.connect(sp); sp.connect(c.sonicReal);   // it puts out silence
      sp.onaudioprocess = function (e) {
        if (over || on && on !== t) return; var l = e.inputBuffer.getChannelData(0), r = e.inputBuffer.getChannelData(1), i;
        if (!on) { for (i = 0; i < l.length; i++) if (Math.abs(l[i]) > 0.002 || Math.abs(r[i]) > 0.002) break; if (i === l.length) return; on = t; rate = c.sampleRate; maker(rate).then(function (x) { if (over === 'gone') x.stop(); else { m = x; send(); if (over) finish(); } }, function () { bad(); }); }
        q.push([new Float32Array(l), new Float32Array(r)]); held += l.length; secs += l.length / rate; send();
      };
    }
    // the last two seconds are kept back, so the end can go quiet
    function send() { while (m && q.length && held - q[0][0].length >= HOLD * rate) { var b = q.shift(); held -= b[0].length; m.feed(b[0], b[1]); } }
    function off() { clearInterval(timer); window.removeEventListener('beforeunload', leaving); taps.forEach(function (t) { t.sp.onaudioprocess = null; try { t.c.sonicOut.disconnect(t.sp); } catch (e) {} t.sp.disconnect(); }); window.sonicStayUp = up; }
    function bad() { over = 'gone'; off(); busy = false; B.off(); sorry('Could not make the mp3. Try again.'); }
    function stop() { if (over) return; over = true; off(); if (!on) { busy = false; B.off(); return; } B.wait(''); B.say('Making the mp3…'); if (m) finish(); }
    function finish() {
      send(); var n = held, at = 0, name = synth() + ' ' + new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      q.forEach(function (b) { for (var i = 0; i < b[0].length; i++, at++) { var g = Math.min(1, (n - at) / n * 1.3); b[0][i] *= g; b[1][i] *= g; } m.feed(b[0], b[1]); }); q = [];
      m.end().then(function (parts) { busy = false; B.off(); ready({ name: clean(name), secs: secs, blob: new Blob(parts, { type: 'audio/mpeg' }) }); }, bad);
    }
    list.forEach(tap);
  }

  function open() {
    if (busy) return; var T = window.SonicTape, has = T && T.loopSound && T.hasSound && T.hasSound(), s = sheet('MP3 for SoundCloud'), b;
    if (T && T.recording && T.recording()) { s.add('p', '', 'Stop the tape deck first.'); s.close(); return; }
    s.add('i', '', 'What you play'); b = s.add('button', '', '● Record what I play'); b.type = 'button'; b.appendChild(el('small', '', 'It starts with your first sound and goes on until you tap Stop, up to 30 minutes. Keep this page open.')); b.onclick = function () { s.shut(); play(); };
    if (has) { s.add('i', '', 'This tape, going round'); var row = s.add('div', 'sc-row'); [1, 3, 5, 10].forEach(function (n) { var x = el('button', '', n + ' min'); x.type = 'button'; x.setAttribute('aria-label', 'This tape for about ' + n + (n > 1 ? ' minutes' : ' minute')); x.onclick = function () { s.shut(); tape(n); }; row.appendChild(x); }); s.add('p', '', 'It records one time round, then repeats it and goes quiet at the end.'); }
    if (last) { b = s.add('button', '', 'My last mp3'); b.type = 'button'; b.appendChild(el('small', '', last.name + ', ' + clock(last.secs))); b.onclick = function () { s.shut(); ready(last); }; }
    s.close();
  }
  window.SonicCloud = { open: open, busy: function () { return busy; } };
})();

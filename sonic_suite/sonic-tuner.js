/* sonic-tuner.js: the tuner on Wave Bench (#54).
     const T = SonicTuner(host, { ctx(), out(), canvas: P.canvas, read(buf), ready() })
     read fills a Float32Array with the newest sound and returns false when the mic is off. ready() returns words to show when there's no mic, or ''
     T.go(on)    start or stop listening
   A string or a note counts as in tune within 5 hundredths of a semitone, held for half a second. Then it says so, with a ding.
   Wants sonic-mic.js. */
(function () {
  'use strict';
  var NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  var SETS = [['any', 'Any note'], ['guitar', 'Guitar', 40, 45, 50, 55, 59, 64], ['ukulele', 'Ukulele', 67, 60, 64, 69], ['bass', 'Bass guitar', 28, 33, 38, 43], ['violin', 'Violin', 55, 62, 69, 76], ['viola', 'Viola', 48, 55, 62, 69], ['cello', 'Cello', 36, 43, 50, 57], ['mandolin', 'Mandolin', 55, 62, 69, 76], ['banjo', 'Banjo', 67, 50, 55, 59, 62]];
  var CSS = '.tn canvas{display:block;width:100%;height:clamp(200px,31vh,250px);border-radius:14px;margin-top:10px;background:#070a0e}.tn .tn-say{margin:10px 0 0;min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font:800 20px/1.25 system-ui,sans-serif;color:#f1f5f9}.tn .tn-say.ok{color:#34d399}.tn .tn-say small{font:500 14px system-ui,sans-serif;color:var(--dim)}' +
    '.tn .tn-st{display:flex;gap:6px;margin-top:10px}.tn .tn-st button{flex:1 1 0;min-width:0;min-height:58px;padding:4px 0;border-radius:14px;border:2px solid var(--line);background:var(--panel2);color:#f1f5f9;font:800 19px/1.1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation}.tn .tn-st small{display:block;font:600 12px system-ui,sans-serif;color:var(--dim);margin-top:3px}.tn .tn-st .now{border-color:#facc15}.tn .tn-st .done{background:#065f46;border-color:#34d399}.tn .tn-st .done small{color:#d1fae5}.tn .tn-st [aria-pressed=true]{box-shadow:0 0 0 2px #070a0e,0 0 0 4px #f8fafc}.tn label.t.wide{max-width:none;font-size:15px}@media (min-width:700px){.tn canvas{height:clamp(230px,46vh,440px)}.tn .tn-say{font-size:26px}}@media (max-height:480px) and (min-width:560px){.tn{display:grid;grid-template-columns:1.1fr 1fr;grid-template-rows:auto auto auto auto 1fr;column-gap:14px}.tn>*{grid-column:2}.tn canvas{grid-column:1;grid-row:1/6;height:226px}.tn .tn-say{font-size:20px}}';
  function el(tag, cls, t) { var e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; if (tag === 'button') e.type = 'button'; return e; }
  window.SonicTuner = function (host, o) {
    if (!document.getElementById('tnCss')) { var st = el('style'); st.id = 'tnCss'; st.textContent = CSS; document.head.appendChild(st); }
    var keep = { set: 'any', a: 440, ding: 1 }; try { Object.assign(keep, JSON.parse(localStorage.getItem('sonic-tuner')) || {}); } catch (e) {}
    keep.a = Math.max(430, Math.min(450, +keep.a || 440)); if (!SETS.some(function (s) { return s[0] === keep.set; })) keep.set = 'any';
    var save = function () { try { localStorage.setItem('sonic-tuner', JSON.stringify(keep)); } catch (e) {} };
    var box = el('div', 'tn'), cv = el('canvas'), say = el('div', 'tn-say'), big = el('span'), fine = el('small'), row = el('div', 'tn-st'), top = el('div', 'row'), lab = el('label', 't wide', 'Tune '), pick = el('select'), more = el('details', 'adv'), hint = el('p', 'hint');
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'A needle. Left is too low, right is too high, and the middle is in tune'); big.setAttribute('aria-live', 'polite'); say.append(big, fine);
    SETS.forEach(function (s) { pick.add(new Option(s[1], s[0])); }); pick.value = keep.set; lab.appendChild(pick); top.appendChild(lab);
    more.appendChild(el('summary', '', 'More')); var al = el('label', 'slide'), as = el('input'), av = el('b'), dl = el('label', 't'), db = el('input'); as.type = 'range'; as.min = 430; as.max = 450; as.value = keep.a; av.textContent = keep.a + ' Hz'; av.style.width = '60px'; al.append(el('span', '', 'A is set to'), as, av); db.type = 'checkbox'; db.checked = !!keep.ding; dl.append(db, ' Ding when it’s in tune'); more.append(al, dl, el('p', 'hint', 'Leave A at 440 unless the people you play with use another number.'));
    box.append(top, cv, say, row, hint, more); host.appendChild(box);
    var on = false, timer = 0, buf = new Float32Array(4096), long = new Float32Array(8192), seen = [], hz = 0, at = -9, cents = 0, shown = 0, target = null, lock = null, held = 0, won = {}, wonNow = false, leftAt = -9, deafTo = 0, last = 0, bits = [], glow = 0, all = false, still = matchMedia('(prefers-reduced-motion: reduce)');
    var set = function () { return SETS.filter(function (s) { return s[0] === keep.set; })[0].slice(2); };
    var name = function (m) { return NOTE[m % 12]; }, place = function (h) { return 69 + 12 * Math.log2(h / keep.a); };
    function words(t, small, ok) { if (big.textContent !== t) big.textContent = t; if (fine.textContent !== small) fine.textContent = small || ''; say.classList.toggle('ok', !!ok); }
    function strings() {
      var S = set(); row.innerHTML = ''; row.hidden = !S.length; hint.textContent = S.length ? 'Pluck one string at a time. It works out which one you’re on. If a string is a long way off, tap its button first: you’ll hear the right note, and the tuner stays on that string.' : 'Sing, whistle or play one note and hold it. The needle shows if you’re low or high.';
      S.forEach(function (m, i) { var b = el('button', '', name(m)), s = el('small', '', won[i] ? '✓' : String(S.length - i)); b.appendChild(s); b.setAttribute('aria-pressed', String(lock === i)); b.classList.toggle('done', !!won[i]); b.classList.toggle('now', target && target.i === i); b.setAttribute('aria-label', name(m) + ' string' + (won[i] ? ', in tune' : '') + '. Tap to hear it and tune only this one'); b.onclick = function () { lock = lock === i ? null : i; seen = []; hz = 0; target = lock == null ? null : { m: m, i: i }; held = 0; wonNow = false; if (lock != null) tone(m); strings(); }; row.appendChild(b); });
    }
    // The tuner can hear the speaker, so it covers its ears until its own sound has gone
    function deaf(s) { deafTo = performance.now() + s * 1000; seen = []; }
    function note(f, t, len, loud, type) { var c = o.ctx(), g = c.createGain(), q = c.createOscillator(); q.type = type; q.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + .01); g.gain.exponentialRampToValueAtTime(.0004, t + len); q.connect(g); g.connect(o.out()); q.start(t); q.stop(t + len + .02); q.onended = function () { g.disconnect(); }; }
    function tone(m) { var c = o.ctx(), f = keep.a * Math.pow(2, (m - 69) / 12); note(f, c.currentTime + .02, 1.8, .3, 'triangle'); note(f * 2, c.currentTime + .02, 1.2, .12, 'sine'); note(f * 3, c.currentTime + .02, .8, .05, 'sine'); deaf(2.1); }
    function ding(m, whole) { if (!keep.ding) return; var t = o.ctx().currentTime + .02; while (m < 76) m += 12; (whole ? [0, 4, 7, 12] : [0, 7]).forEach(function (k, i) { note(keep.a * Math.pow(2, (m + k - 69) / 12), t + i * .09, .55, .13, 'sine'); }); deaf(whole ? 1.1 : .85); }
    function win() {
      wonNow = true; var S = set(), n = name(target.m), first = target.i != null && !won[target.i]; if (target.i != null) won[target.i] = 1; var whole = first && S.length === Object.keys(won).length; all = whole; if (navigator.vibrate) try { navigator.vibrate(whole ? [30, 60, 30] : 30); } catch (e) {}
      if (!still.matches) for (var i = 0; i < (whole ? 90 : 34); i++) { var a = Math.random() * 6.283, v = 60 + Math.random() * (whole ? 300 : 170); bits.push({ x: 0, y: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, t: 0, c: ['#34d399', '#facc15', '#7dd3fc', '#f9a8d4'][i & 3] }); }
      glow = 1; ding(target.m, whole); if (target.i != null) strings(); words(whole ? 'All ' + S.length + ' strings are in tune!' : n + ' is in tune!', whole ? 'You’re ready to play.' : S.length ? left() : 'Try holding another one.', true);
    }
    function left() { var S = set(), k = S.length - Object.keys(won).length; return k ? k + (k === 1 ? ' string' : ' strings') + ' to go.' : 'All of them are done.'; }
    function tick() {
      if (!on) return; var now = performance.now(), dt = Math.min(.2, (now - last) / 1000); last = now; if (now < deafTo) return; var S = set(), lo = S.length ? Math.min.apply(null, S) : 33, hi = S.length ? Math.max.apply(null, S) : 100;
      var b = lo < 45 ? long : buf; if (!o.read(b)) { seen = []; hz = 0; held = 0; return; }
      var c = o.ctx(), f = function (m) { return 440 * Math.pow(2, (m - 69) / 12); }, q = SonicMic.tune(b, c.sampleRate, Math.max(30, f(lo - 9)), Math.min(2400, f(hi + 9)));
      if (!q || q.clarity < .8) { if (now - at > 350) { seen = []; held = 0; } if (now - at > 2500) { hz = 0; if (lock == null) { if (target && target.i != null) { target = null; strings(); } target = null; } wonNow = false; } return; }
      if (seen.length && Math.abs(1200 * Math.log2(q.hz / seen[seen.length - 1])) > 70) { seen = []; held = 0; }   // a new note, not a wobble
      if (now - at > 350 && target && target.i != null) wonNow = false; at = now; seen.push(q.hz); if (seen.length > 5) seen.shift(); if (seen.length < 3) return;
      hz = seen.slice().sort(function (a, b) { return a - b; })[seen.length >> 1]; var p = place(hz), t;
      if (S.length) { var i = lock; if (i == null) { i = 0; S.forEach(function (m, k) { if (Math.abs(p - m) < Math.abs(p - S[i])) i = k; }); } t = { m: S[i], i: i }; }
      else t = target && Math.abs(p - target.m) < .6 ? target : { m: Math.round(p) };
      if (!target || target.m !== t.m || target.i !== t.i) { target = t; held = 0; wonNow = false; all = false; strings(); }
      cents = (p - t.m) * 100; var d = Math.abs(cents), wide = S.length ? 0 : 3, small = Math.round(hz * 10) / 10 + ' Hz, ' + (Math.round(cents) ? Math.abs(Math.round(cents)) + (Math.abs(Math.round(cents)) === 1 ? ' cent ' : ' cents ') + (cents < 0 ? 'low' : 'high') : 'right on');
      if (d <= 5 + wide || (d <= 9 + wide && held > 0)) { leftAt = now; held += dt; if (!wonNow && held > .5) return win(); if (wonNow) { if (now - deafTo > 1200 && !all) words(name(t.m) + ' is in tune!', small, true); } else words('In tune. Hold it…', small, true); return; }
      held = 0; if (wonNow && now - leftAt < 400) return; wonNow = false; all = false;
      if (S.length) words(cents > 150 ? 'Much too high. Loosen it.' : cents < -150 ? 'Much too low. Keep tightening.' : cents > 20 ? 'Too high. Loosen it.' : cents < -20 ? 'Too low. Tighten it.' : cents > 0 ? 'Nearly. Loosen it a tiny bit.' : 'Nearly. Tighten it a tiny bit.', cents > 150 ? 'If it feels tight, stop. It could snap.' : small);
      else words(cents > 20 ? 'Too high' : cents < -20 ? 'Too low' : cents > 0 ? 'Nearly. Down a tiny bit.' : 'Nearly. Up a tiny bit.', small);
    }
    // The sound itself, faint, behind the dial. About four waves of the note, lined up on the tallest peak so it holds still
    var pic = new Float32Array(4096), tall = .02;
    function trace(c, w, h, ok) {
      if (!o.read(pic)) return; var n = pic.length, rate = o.ctx().sampleRate, per = hz && performance.now() - at < 600 ? rate / hz : 0, len = Math.min(2600, per ? per * 4 : rate * .025), end = n - Math.ceil(len) - 2, from = Math.max(0, end - Math.round(per ? per * 1.1 : 400)), k, best = from, peak = 0;
      for (k = 0; k < n; k += 2) peak = Math.max(peak, Math.abs(pic[k])); tall += (Math.max(.012, peak * 1.15) - tall) * (peak > tall ? .6 : .08); for (k = from; k < end; k++) if (pic[k] > pic[best]) best = k;
      c.strokeStyle = ok ? '#6ee7b7' : '#facc15'; c.lineJoin = 'round'; c.beginPath(); for (var x = 0; x <= w; x += 1.5) { var p = best + x / w * len, i = Math.floor(p), g = p - i; c.lineTo(x, h / 2 - (pic[i] * (1 - g) + (pic[i + 1] || 0) * g) / tall * h * .42); }
      c.globalAlpha = .07; c.lineWidth = 9; c.stroke(); c.globalAlpha = .26; c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
    }
    o.canvas(cv, function (c, w, h, dt) {
      if (!on) return; var now = performance.now(), live = hz && now - at < 2500, busy = now < deafTo, fresh = now - at < 400 || busy, R = Math.min(w * .44, h * .84), x0 = w / 2, y0 = (h + R * 1.0) / 2, ok = target && live && (held > 0 || wonNow), ang = function (q) { return -Math.PI / 2 + Math.max(-54, Math.min(54, q)) / 50 * 1.05; }, X = function (q, r) { return x0 + Math.cos(ang(q)) * r; }, Y = function (q, r) { return y0 + Math.sin(ang(q)) * r; };
      shown += ((live ? cents : 0) - shown) * (1 - Math.exp(-dt * 12)); glow *= Math.exp(-dt * 1.2); c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      if (ok || glow > .02) { var g = c.createRadialGradient(x0, y0 - R * .4, 10, x0, y0 - R * .4, w * .7); g.addColorStop(0, 'rgba(16,185,129,' + (.22 + glow * .4) + ')'); g.addColorStop(1, 'rgba(16,185,129,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }
      trace(c, w, h, ok); var band = target && target.i == null ? 8 : 5; c.lineCap = 'butt'; c.lineWidth = Math.max(12, R * .07); c.strokeStyle = '#1e2937'; c.beginPath(); c.arc(x0, y0, R, ang(-50), ang(50)); c.stroke(); c.strokeStyle = ok ? '#34d399' : '#0f766e'; c.lineWidth += 8; c.beginPath(); c.arc(x0, y0, R, ang(-band), ang(band)); c.stroke();
      for (var q = -50; q <= 50; q += 10) { c.strokeStyle = q ? '#475569' : '#f8fafc'; c.lineWidth = q ? 2 : 3; c.beginPath(); c.moveTo(X(q, R * (q ? .92 : .9)), Y(q, R * (q ? .92 : .9))); c.lineTo(X(q, R * 1.05), Y(q, R * 1.05)); c.stroke(); }
      c.fillStyle = '#cbd5e1'; c.font = '700 14px system-ui,sans-serif'; c.textAlign = 'left'; c.fillText('◀ Low', 12, h - 12); c.textAlign = 'right'; c.fillText('High ▶', w - 12, h - 12);
      if (live) { c.globalAlpha = fresh ? 1 : .35; c.strokeStyle = c.fillStyle = ok ? '#34d399' : '#facc15'; c.lineWidth = 6; c.lineCap = 'round'; c.beginPath(); c.moveTo(X(shown, R * .62), Y(shown, R * .62)); c.lineTo(X(shown, R * 1.02), Y(shown, R * 1.02)); c.stroke(); c.globalAlpha = 1; }
      var y1 = y0 - R * .27, r = R * .33; c.lineWidth = 6; c.fillStyle = ok ? '#065f46' : '#121821'; c.beginPath(); c.arc(x0, y1, r, 0, 7); c.fill(); c.strokeStyle = '#1e2937'; c.stroke(); var full = wonNow ? 1 : Math.min(1, held / .5); if (full > 0 && live) { c.strokeStyle = '#34d399'; c.beginPath(); c.arc(x0, y1, r, -Math.PI / 2, -Math.PI / 2 + full * 6.2832); c.stroke(); }
      if (target && (live || lock != null)) { var n = name(target.m); c.textAlign = 'center'; c.fillStyle = '#f8fafc'; c.font = '800 ' + Math.round(r * (n.length > 1 ? .95 : 1.15)) + 'px system-ui,sans-serif'; c.fillText(n, x0, y1 + r * .32); c.font = '700 ' + Math.round(Math.max(13, r * .3)) + 'px system-ui,sans-serif'; c.fillStyle = wonNow ? '#6ee7b7' : '#94a3b8'; c.fillText(wonNow ? '✓' : String(Math.floor(target.m / 12) - 1), x0, y1 + r * .76); }
      bits = bits.filter(function (b) { b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 240 * dt; c.globalAlpha = Math.max(0, 1 - b.t / 1.3); c.fillStyle = b.c; c.beginPath(); c.arc(x0 + b.x, y1 + b.y, 4, 0, 7); c.fill(); c.globalAlpha = 1; return b.t < 1.3; });
      var msg = o.ready(); if (msg) words(msg, ''); else if (!live && !busy && !all) words(set().length ? lock != null ? 'Pluck the ' + name(set()[lock]) + ' string' : Object.keys(won).length ? 'Next string' : 'Pluck a string' : 'Sing or play a note', set().length && Object.keys(won).length ? left() : '');
    });
    pick.onchange = function () { keep.set = pick.value; save(); won = {}; lock = target = null; hz = held = 0; seen = []; wonNow = all = false; strings(); }; as.oninput = function () { keep.a = +as.value; av.textContent = keep.a + ' Hz'; save(); }; db.onchange = function () { keep.ding = db.checked ? 1 : 0; save(); };
    strings();
    return { go: function (x) { if (x === on) return; on = x; clearInterval(timer); seen = []; hz = held = 0; wonNow = all = false; if (on) { last = performance.now(); timer = setInterval(tick, 60); } } };
  };
})();

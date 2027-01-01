/* ============================================================
   Sonic Suite: the play screen (sonic-playroom.js). A test, opened with keys_steps_synth.html?play
   It covers Keys and Steps and uses its pads, sounds and clock. Rounds of 4 bars (64 steps). One phone: tap somebody's initials to hand it to them, and what was playing is kept.
   Four jobs: beat, chords, bass, tune. What you play in a round plays back in the next one, in place of what that job played before.
   Keep it locks a part in, so the next one goes on top. Six parts at most, and one bass.
   ============================================================ */
(function () {
  'use strict';
  if (window.sonicRoom || window.__sonicGuest) return;
  const D = window.SonicDancers, ROUND = 64, MOST = 6, COLS = ['#fbbf24', '#5eead4', '#f472b6', '#93c5fd', '#a3e635', '#fb923c', '#c4b5fd', '#f87171'], GREY = '#64748b', calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TRIADS = [['C', [48, 55, 60, 64]], ['G', [43, 55, 59, 62]], ['Am', [45, 57, 60, 64]], ['F', [41, 57, 60, 65]], ['Dm', [50, 57, 62, 65]], ['Em', [52, 55, 59, 64]], ['Am7', [45, 55, 60, 64]], ['Fmaj7', [41, 57, 60, 64]]].map((x) => [x[0], x[1].map((n) => n < 52 ? n + 12 : n)]);   // nothing low: that's for the beat and the bass
  const JOBS = {
    beat: { name: 'Beat', word: 'beat' },
    chords: { name: 'Chords', word: 'chords', tint: 265, pads: TRIADS.map((x) => ({ name: x[0], n: x[1] })) },
    bass: { name: 'Bass', word: 'bass', tint: 20, pads: [33, 36, 38, 40, 41, 43, 45, 48].map((n) => ({ name: NOTE[n % 12], n: [n] })) },
    tune: { name: 'Tune', word: 'tune', tint: 175, pads: [69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96].map((n) => ({ name: NOTE[n % 12], n: [n] })) }
  };
  let job = 'beat', on = true, kept = [], now = {}, takes = {}, past = [], undo = [], settled = 0, shrink = null, tick = true, who = 0, build = { r: -1, ch: null }, ghost = null, wasUp, wl = null, downs = {}, open = true;
  const people = [], my = () => people[who] || { name: '', col: COLS[0] }, tidy = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

  // ---------- sound ----------
  const all = () => kept.concat(Object.keys(now).map((j) => now[j]).filter(Boolean));
  const quieter = () => 1 / Math.sqrt(Math.max(1, all().length * 0.5));   // six parts are about as loud as two
  function play(j, h, t, held) {   // held: a finger is on it, so it rings until it lifts
    const len = held ? null : h.len * core.stepDur() * 0.95, v = (h.loud ? 1.4 : 1) * quieter();
    if (j === 'beat') { const p = pads[h.i]; if (!HAND(p.k)) padSound(Object.assign({}, p, { v: p.v * v }), false, t); return null; }
    const p = JOBS[j].pads[h.i], s = j === 'chords' ? (SS.find('epiano') ? 'sepiano' : 'v0') : j === 'bass' ? 'v2' : 'v5'; seat = j === 'bass' ? 0 : j === 'chords' ? 1 : 2;
    return p.n.map((n) => one(s, n, t, len, { loud: v * (j === 'chords' ? 0.55 : j === 'bass' ? 1 : 0.9) }));
  }
  const lag = () => { const c = core.ctx(); return c ? (c.outputLatency || 0.025) + (c.baseLatency || 0.005) : 0; };   // you play along to what you hear, and that comes out a little late
  function at() { const a = core.nowAbs(); return a == null ? null : a - lag() / core.stepDur(); }
  function press(id, i, loud) {
    const c = core.ctx() || core.initAudio() || core.ctx(), h = { i, loud: !!loud, len: job === 'beat' ? 1 : 2, off: 0 }, a = at();
    if (job === 'bass') Object.keys(downs).forEach((k) => { if (downs[k].j === 'bass') lift(k); });   // one note at a time
    downs[id] = { j: job, v: play(job, h, c.currentTime, true), h, t: c.currentTime, el: $('pg').children[place(i)] }; if (downs[id].el) downs[id].el.classList.add('lit'); P.wake();   // the sound goes first, everything else after
    if (a == null || !on) return; const q = Math.max(0, Math.round(a)), r = Math.floor(q / ROUND); h.at = q % ROUND; h.off = a - q;   // a tap just before the 1 counts as the 1
    if (r < settled) return; const T = takes[r] = takes[r] || {}; if (!T[job]) { T[job] = []; if (now[job] && !told.swap) { told.swap = 1; say('Your new ' + JOBS[job].word + ' takes over. To add on top, tap Keep it first.'); } } h.who = who; T[job].push(h); marks();
  }
  function lift(id) { const d = downs[id]; if (!d) return; delete downs[id]; const t = core.ctx().currentTime; if (d.v) { d.v.forEach((x) => x && x.off && x.off(t)); d.h.len = clamp(Math.round((t - d.t) / core.stepDur()), 1, 16); } if (d.el) d.el.classList.remove('lit'); }
  const told = {};
  const taken = (r, j) => takes[r] && takes[r][j] && takes[r][j].length ? takes[r][j] : null;
  function step(abs, t) {
    if (abs < 0) return; const r = Math.floor(abs / ROUND), i = abs % ROUND, c = core.ctx(), sd = core.stepDur(); let busy = false; if (abs % 2) t += late1() * sd;
    kept.forEach((p) => { busy = true; if (p.job === 'bass' && (taken(r, 'bass') || (r > settled && taken(r - 1, 'bass')))) return; p.hits.forEach((h) => { if (h.at === i) play(p.job, h, t); }); });
    Object.keys(JOBS).forEach((j) => { const src = r > settled && taken(r - 1, j) || (now[j] && now[j].hits); if (!src) return; busy = true; if (!taken(r, j)) src.forEach((h) => { if (h.at === i) play(j, h, t); }); });   // playing that job again quiets the old one straight away
    if (tick && !busy && i % 4 === 0) { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = i % 16 ? 900 : 1350; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.002); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g); g.connect(core.out()); o.start(t); o.stop(t + 0.06); }
    if (i === 0 && r > settled) setTimeout(() => settle(r), Math.max(0, (t - c.currentTime + lag() + 0.6 * sd) * 1000));
  }

  // ---------- parts ----------
  const LOW = [35, 36, 41, 43, 45, 47], MID = [37, 38, 39, 40, 48, 50];
  function look(j, h) {   // how a hit is drawn: low, middle or high, and how loud
    const p = j === 'beat' ? pads[h.i] : null, lv = p ? (p.k !== 'd' ? 2 : LOW.includes(p.n) ? 1 : MID.includes(p.n) ? 2 : 3) : 1 + Math.min(2, Math.floor(h.i / JOBS[j].pads.length * 3));
    return { at: h.at, lv, loud: p ? clamp(p.v / 10 + (h.loud ? 0.3 : 0), 0.2, 1) : 0.6, len: p ? 1 : h.len };
  }
  function part(j, hits) { const o = people[hits[0].who] || my(); return { job: j, hits, dance: { ch: D.make(hits.map((h) => look(j, h)), o.col), name: o.name, now: true } }; }
  function marks() { const r = Math.floor(Math.round(at() || 0) / ROUND), T = takes[r], l = []; if (T) Object.keys(T).forEach((j) => T[j].forEach((h) => l.push(look(j, h)))); build = { r, ch: l.length ? D.make(l, my().col) : null }; }
  function save() { undo.push({ kept: kept.slice(), now: Object.assign({}, now), past: past.slice() }); if (undo.length > 30) undo.shift(); }
  function retire(p) { if (!p) return; past.push(Object.assign({}, p.dance, { now: false, pic: null, key: '' })); while (past.length + all().length > 48) past.shift(); }
  function settle(r) {
    if (build.r !== r) build.ch = null;
    if (!open || r <= settled) return; const T = takes[r - 1] || {}, js = Object.keys(T).filter((j) => T[j].length); settled = r; Object.keys(takes).forEach((k) => { if (+k < r) delete takes[k]; }); shrink = null;
    if (js.length) { save(); js.forEach((j) => { if (j === 'bass') { const old = kept.find((p) => p.job === 'bass'); if (old) { kept = kept.filter((p) => p !== old); retire(old); } } if (!now[j] && all().length >= MOST) { say('Six parts is the most. Tap a dancer to take one out.'); return; } const old = now[j]; now[j] = part(j, T[j]); retire(old); shrink = now[j].dance; }); }
    draw();
  }
  function keep() {
    if (!now[job]) return say('Play a ' + (job === 'chords' ? 'few chords' : JOBS[job].word) + ' first. It loops by itself when the round ends.');
    if (job === 'bass') return say('One bass at a time keeps it clear. This one keeps going until you play another.'); save(); kept.push(now[job]); now[job] = null; say('Kept. What you play next goes on top.'); draw();
  }
  function again() { const r = Math.max(settled, Math.floor((at() || 0) / ROUND)); if (taken(r, job)) { takes[r][job] = []; say('Cleared. Go again.'); return draw(); } if (now[job]) { save(); now[job] = null; say('Gone. Play another, or tap Undo.'); draw(); } else say('Nothing to clear here.'); }
  function turn(i) {   // the next person: what's playing stays, and the pads are theirs
    gone(); if (i !== who) { const l = Object.keys(now).filter((j) => now[j]); if (l.length) { save(); l.forEach((j) => { kept.push(now[j]); now[j] = null; }); } who = i; shrink = null; say(my().name + (kept.length ? ', you’re on. Play something on top.' : ', you’re on.')); } draw();
  }
  function add(v) { v = tidy(v); if (!v) return; const i = people.findIndex((p) => p.name === v); if (i >= 0) return turn(i); if (people.length >= 8) return say('Eight people is the most.'); people.push({ name: v, col: COLS[people.length] }); if (people.length > 1) turn(people.length - 1); else draw(); }
  function out(p) { save(); kept = kept.filter((x) => x !== p); Object.keys(now).forEach((j) => { if (now[j] === p) now[j] = null; }); say((p.dance.name ? p.dance.name + '’s ' : 'That ') + JOBS[p.job].word + (p.job === 'chords' ? ' are out.' : ' is out.') + ' Tap Undo to bring ' + (p.job === 'chords' ? 'them' : 'it') + ' back.'); draw(); }
  function back() { const u = undo.pop(); if (!u) return; kept = u.kept; now = u.now; past = u.past; shrink = null; say('Put back.'); draw(); }

  // ---------- the screen ----------
  const css = document.createElement('style'); css.textContent =
    '#room{position:fixed;inset:0;z-index:80;background:#0a0c11;color:#f1f5f9;font:700 15px system-ui,sans-serif;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}#room canvas{position:absolute;left:0;top:0}body.rooming>.wrap{display:none!important}' +
    '#room button{font:800 15px system-ui,sans-serif;color:#fff;border:0;border-radius:11px;min-height:44px;padding:0 8px;background:#1f2937;cursor:pointer;touch-action:manipulation}#room button:disabled{opacity:.4}' +
    '#rb{position:absolute;left:22px;right:22px;bottom:calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:8px}#rs{min-height:20px;text-align:center;font-weight:600;font-size:14px;color:#e2e8f0;text-shadow:0 0 6px #0a0c11,0 0 6px #0a0c11}' +
    '#pg{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;touch-action:none}#room #pg button{height:var(--ph);min-height:44px;background:var(--c);color:#14101c;font-size:13px;line-height:1.1;padding:2px;overflow:hidden;opacity:.86;touch-action:none}#room #pg button.lit{opacity:1;background:#fff}' +
    '.rr{display:grid;gap:6px;grid-auto-flow:column;grid-auto-columns:1fr}#rj button.has{box-shadow:inset 0 -5px 0 ' + COLS[0] + '}#rj button[aria-pressed=true]{background:#f1f5f9;color:#111}#room #on[aria-pressed=false]{background:' + GREY + '}' +
    '#rt{position:absolute;right:20px;top:calc(20px + env(safe-area-inset-top));display:flex;gap:6px;align-items:center}#ppl{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;max-width:calc(100vw - 250px)}#ppl::-webkit-scrollbar{display:none}#room #ppl button{flex:none;min-width:48px;border:2px solid var(--c);color:var(--c);background:#0a0c11cc}#room #ppl button[aria-pressed=true]{background:var(--c);color:#111}#room.quiet #ppl button[aria-pressed=true]{background:#64748b;border-color:#64748b}#room input.ini{font:800 24px system-ui,sans-serif;width:120px;min-height:52px;box-sizing:border-box;text-align:center;letter-spacing:.1em;color:#fff;background:#1f2937;border:2px solid #475569;border-radius:14px;text-transform:uppercase}#nw{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;background:rgba(10,12,17,.9)}#nw[hidden]{display:none}#nw p{margin:0;font-size:18px}#rt button{min-width:44px;background:#1f2937cc}' +
    '#go0{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:28px;background:rgba(10,12,17,.86)}#go0[hidden]{display:none}#room #go0 button{background:' + COLS[0] + ';color:#111;font-size:22px;min-height:72px;min-width:200px;border-radius:36px}#go0 p{margin:0;max-width:320px;font-weight:500;line-height:1.45;color:#cbd5e1}' +
    '#rm{position:absolute;right:20px;top:calc(72px + env(safe-area-inset-top));width:min(300px,calc(100vw - 40px));box-sizing:border-box;padding:14px;border-radius:16px;background:#111827;border:1px solid #334155;display:flex;flex-direction:column;gap:12px}#rm[hidden]{display:none}#rm label{display:flex;align-items:center;gap:10px}#rm input[type=range]{flex:1;min-width:0;height:36px;accent-color:' + COLS[0] + '}' +
    '@media (orientation:landscape) and (max-height:600px){#rb{left:46%;gap:6px}#room button{min-height:38px}#rs{min-height:18px;font-size:13px}}@media (min-width:700px) and (min-height:601px){#rb{max-width:620px;margin:0 auto}}';
  document.head.appendChild(css);
  const R = document.createElement('div'); R.id = 'room'; R.setAttribute('role', 'dialog'); R.setAttribute('aria-modal', 'true'); R.setAttribute('aria-label', 'Play screen');
  R.innerHTML = '<canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas><div id="rt"><div id="ppl" role="group" aria-label="Who’s playing"></div><button type="button" id="rplus" aria-label="Add somebody">＋</button><button type="button" id="rmB" aria-label="More" aria-expanded="false">⋯</button><button type="button" id="rx" aria-label="Leave">✕</button></div>' +
    '<div id="rb"><div id="rs" role="status"></div><div id="pg" role="group" aria-label="Pads"></div><div class="rr" id="rj" role="group" aria-label="What you’re playing"></div><div class="rr"><button type="button" id="rk">Keep it</button><button type="button" id="ra">Try again</button><button type="button" id="ru">Undo</button></div></div>' +
    '<div id="rm" hidden><label>Slow <input type="range" id="rbpm" min="50" max="140" aria-label="Speed"> Fast</label><button type="button" id="on" aria-pressed="true">Just listen</button><button type="button" id="rtk"></button><button type="button" id="rn">Start again</button></div>' +
    '<div id="nw" hidden><p>Who’s next?</p><input class="ini" id="nwI" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC" aria-label="Their initials"><div class="rr"><button type="button" id="nwX">Cancel</button><button type="button" id="nwGo">They’re on</button></div></div>' +
    '<div id="go0"><input class="ini" id="rme" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC" aria-label="Your initials"><button type="button" id="rgo">▶ Play</button><p>Put your initials in, then tap the pads. A light draws you while you play. When the border closes, it plays back and your drawing dances to it.</p></div>';
  document.body.appendChild(R); const [bg, cv] = R.querySelectorAll('canvas'), g = cv.getContext('2d'), bc = bg.getContext('2d'); document.body.classList.add('rooming'); let drawn = '', rbTop = 0, cw = 0, ch = 0, W = 0, H = 0, sayT = 0;
  Object.keys(JOBS).forEach((j) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = JOBS[j].name; b.onclick = () => { Object.keys(downs).forEach(lift); job = j; lay(); draw(); }; b.dataset.j = j; $('rj').appendChild(b); });
  const place = (i) => { const n = job === 'beat' ? 16 : JOBS[job].pads.length; return n - 4 - (i >> 2) * 4 + (i & 3); };   // low sounds at the bottom
  function say(w) { $('rs').textContent = w; clearTimeout(sayT); sayT = setTimeout(() => { $('rs').textContent = ''; }, 5000); }
  function lay() {   // the pads for this job, and how big they can be
    const box = $('pg'), list = job === 'beat' ? pads : JOBS[job].pads, n = list.length, els = []; box.textContent = ''; W = innerWidth; H = innerHeight;
    list.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; b.dataset.i = i; if (p.name.split(' ').some((w) => w.length > 8)) b.style.fontSize = Math.min(13, (innerWidth > innerHeight ? innerWidth * 0.5 : innerWidth) / 36) + 'px'; b.style.setProperty('--c', job === 'beat' ? COLORS[p.c] : 'hsl(' + (JOBS[job].tint + (i & 3) * 9) + ',75%,' + (62 + (i >> 2) * 6) + '%)'); if (job === 'beat' && HAND(p.k)) b.disabled = true;
      b.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); try { b.releasePointerCapture(e.pointerId); } catch (x) {} press(e.pointerId, i); }; b.oncontextmenu = (e) => e.preventDefault(); b.onclick = (e) => { if (e.detail === 0) { press('c', i); lift('c'); } }; els[place(i)] = b; });
    els.forEach((b) => box.appendChild(b)); const wide = W > H && H <= 600, rows = n / 4, room = wide ? H - 170 : H * 0.36; box.style.setProperty('--ph', Math.round(clamp((room - (rows - 1) * 7) / rows, wide ? 34 : 44, 200)) + 'px');
    rbTop = $('rb').offsetTop; cw = wide ? Math.ceil(W * 0.45) : W; ch = wide ? H : Math.min(H, rbTop + 14);   // the dancers only get the part of the screen they use: a big picture makes the phone slow to notice a finger
    [[cv, Math.min(1.5, devicePixelRatio || 1), cw, ch], [bg, 1, W, H]].forEach((x) => { const w = Math.round(x[2] * x[1]), h = Math.round(x[3] * x[1]); if (x[0].width !== w || x[0].height !== h) { x[0].width = w; x[0].height = h; } x[0].style.width = x[2] + 'px'; x[0].style.height = x[3] + 'px'; }); drawn = '';
  }
  function draw() {
    Array.from($('rj').children).forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.j === job)); const has = !!now[b.dataset.j] || kept.some((p) => p.job === b.dataset.j); b.classList.toggle('has', has); b.setAttribute('aria-label', JOBS[b.dataset.j].name + (has ? ', playing' : '')); });
    $('ru').disabled = !undo.length; marks(); R.classList.toggle('quiet', !on); const box = $('ppl'); box.textContent = ''; people.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; b.style.setProperty('--c', p.col); b.setAttribute('aria-pressed', String(i === who)); b.setAttribute('aria-label', p.name + (i === who ? ', playing now' : ', hand it to them')); b.onclick = () => turn(i); box.appendChild(b); if (i === who) box.scrollLeft = b.offsetLeft - 40; }); $('on').textContent = on ? 'Just listen' : 'Play along'; $('on').setAttribute('aria-pressed', String(on)); $('rtk').textContent = tick ? 'Turn the click off' : 'Turn the click on';
  }
  function frame(ms) {
    if (!open) return; setTimeout(() => requestAnimationFrame(frame), core.isPlaying() ? 32 : 120);   // ask for a picture only when one is due, so the phone is free to notice a finger in between
    if (W !== innerWidth || H !== innerHeight) lay();
    const a = Math.max(0, at() || 0), going = core.isPlaying(), u = going ? (a % ROUND) / ROUND : 0, d = cv.width / cw, col = on ? my().col : GREY, wide = W > H && H <= 600, top = 74, bot = (wide ? H - 20 : rbTop) - 18, sw = wide ? W * 0.45 : W;
    // the border, the glow and the number only change a few times a beat, so they have a picture of their own
    const big = clamp(Math.min(W, H) * 0.2, 54, 110), b16 = Math.floor(u * 16), f = u * 16 % 1, ph = f < 0.16 ? 0 : f < 0.4 ? 0.3 : 0.9, key = [b16, ph, col, going, W, H].join(); if (key !== drawn) {
      drawn = key; const z = bg.width / W, v = going ? (b16 + ph) / 16 : 0; bc.setTransform(z, 0, 0, z, 0, 0); bc.globalAlpha = 1; bc.fillStyle = '#0a0c11'; bc.fillRect(0, 0, W, H); if (going) { D.glow(bc, W, H, v, col); bc.globalAlpha = 1; bc.font = '800 ' + big + 'px system-ui,sans-serif'; bc.textAlign = 'left'; bc.fillStyle = '#fff'; bc.fillText(b16 % 4 + 1, 28, 22 + big * 0.78); } D.border(bc, W, H, v, col);
    }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, cw, ch); const k = Math.min(3, (bot - top) / 145), px = sw / 2, side = Math.max(48, sw / 2 - 42 * k - 16), y0 = Math.max(top, 30 + big * 0.9), t = calm ? 0 : a % ROUND;
    const ds = past.concat(all().map((p) => p.dance)); if (ds.length) D.floor(g, [[16, y0, side, bot + 6 - y0], [sw - 16 - side, y0, side, bot + 6 - y0]], ds, t, clamp(side / 92, 0.3, 0.9), d);
    if (!going) return; if (shrink && u < 0.12 && shrink.spot && !calm) { const s = shrink.spot, e = (1 - u / 0.12) * (1 - u / 0.12); D.draw(g, s[0] + (px - s[0]) * e, s[1] + (bot - s[1]) * e, s[2] + (k - s[2]) * e, shrink.ch, t, {}); }   // last round's drawing goes to the side
    else if (on) { if (!ghost || ghost.col !== col) ghost = D.make([], col); D.draw(g, px, bot, k, build.ch || ghost, t, { upto: a % ROUND }); }
  }
  cv.onpointerdown = (e) => { let best = null, far = 44; all().forEach((p) => { const s = p.dance.spot; if (!s) return; const q = Math.hypot(e.clientX - s[0], e.clientY - (s[1] - 55 * s[2])); if (q < far) { far = q; best = p; } }); if (best) out(best); };
  const up = (e) => lift(e.pointerId); ['pointerup', 'pointercancel'].forEach((n) => addEventListener(n, up)); const gone = () => Object.keys(downs).forEach(lift); addEventListener('blur', gone);
  $('pg').addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  const keys = (e, dn) => { if (!open || /INPUT/.test(e.target.tagName)) return; e.stopPropagation(); const i = 'zxcvasdfqwer1234'.indexOf(e.key.toLowerCase()), n = job === 'beat' ? 16 : JOBS[job].pads.length; if (e.key === 'Escape' && dn) return leave(); if (e.key.length > 1 || i < 0 || i >= n || e.metaKey || e.ctrlKey || e.altKey) return; if (!dn) lift('k' + i); else if (!e.repeat) press('k' + i, i); };
  const kd = (e) => keys(e, true), ku = (e) => keys(e, false); document.addEventListener('keydown', kd, true); document.addEventListener('keyup', ku, true);
  function awake() { if (navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').then((x) => { if (open) wl = x; else x.release(); }, () => {}); }
  const seen = () => { if (!document.hidden && open && core.isPlaying()) awake(); }; document.addEventListener('visibilitychange', seen);
  function fresh() { kept = []; now = {}; takes = {}; past = []; undo = []; settled = 0; shrink = null; }
  function start() { const v = tidy($('rme').value); if (v) try { localStorage.setItem('sonic-initials', v); } catch (e) {} if (!people.length) add(v || 'ME'); $('rme').blur(); P.wake(); core.initAudio(); SS.load(core.ctx(), 'epiano'); wasUp = window.sonicStayUp; window.sonicStayUp = true; if (core.isPlaying()) core.stop(); fresh(); core.play(); settled = Math.floor(Math.max(0, core.nowAbs() || 0) / ROUND); $('go0').hidden = true; awake(); draw(); say('Tap the pads. Everything you play goes in.'); }
  function leave() { open = false; gone(); core.stop(); window.sonicStayUp = wasUp; if (wl) wl.release().catch(() => {}); window.sonicRoom = null; document.body.classList.remove('rooming'); document.removeEventListener('keydown', kd, true); document.removeEventListener('keyup', ku, true); document.removeEventListener('visibilitychange', seen); R.remove(); css.remove(); }
  try { $('rme').value = tidy(localStorage.getItem('sonic-initials')); } catch (e) {}
  const ask = (o) => { $('nw').hidden = !o; if (o) { gone(); $('nwI').value = ''; $('nwI').focus(); } }, yes = () => { const v = $('nwI').value; $('nwI').blur(); ask(false); add(v); }; $('rplus').onclick = () => ask(true); $('nwX').onclick = () => ask(false); $('nwGo').onclick = yes; $('nwI').onkeydown = (e) => { if (e.key === 'Enter') yes(); }; $('rme').onkeydown = (e) => { if (e.key === 'Enter') start(); };
  $('rgo').onclick = start; $('rx').onclick = leave; $('rk').onclick = keep; $('ra').onclick = again; $('ru').onclick = back;
  $('rmB').onclick = () => { const m = $('rm'); m.hidden = !m.hidden; $('rmB').setAttribute('aria-expanded', String(!m.hidden)); $('rbpm').value = core.state.bpm; };
  $('rbpm').oninput = () => core.setTempo(+$('rbpm').value);
  $('on').onclick = () => { on = !on; $('rm').hidden = true; draw(); say(on ? 'You’re on. What you play goes in.' : 'Only you hear this. Nothing goes in until you tap Play along.'); }; $('rtk').onclick = () => { tick = !tick; draw(); };
  $('rn').onclick = () => { $('rm').hidden = true; if (!all().length) return; save(); all().forEach(retire); kept = []; now = {}; say('All clear. Tap Undo to bring it back.'); draw(); };
  window.sonicRoom = { step, leave, state: () => ({ people, who, kept, now, past, takes, settled, at: at() }) };
  lay(); draw(); requestAnimationFrame(frame); $('rgo').focus();
})();

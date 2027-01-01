/* ============================================================
   Sonic Suite: the play screen (sonic-playroom.js). A test, opened with keys_steps_synth.html?play
   It covers Keys and Steps and uses its pads, sounds and clock. Rounds of 4 bars (64 steps). One phone: tap somebody's initials to hand it to them, and what was playing is kept.
   Four jobs: beat, chords, bass, tune. What you play in a round plays back in the next one, in place of what that job played before.
   Keep it locks a part in, so the next one goes on top. Six parts at most, and one bass.
   Key and scale belong to everybody and move every part. The sound, the octave and the kind of chord stay with each part. A beat can come from the menu, and brings its speed, key, swing and lazy.
   ============================================================ */
(function () {
  'use strict';
  if (window.sonicRoom || window.__sonicGuest) return;
  const D = window.SonicDancers, ROUND = 64, MOST = 6, COLS = ['#fbbf24', '#5eead4', '#f472b6', '#93c5fd', '#a3e635', '#fb923c', '#c4b5fd', '#f87171'], GREY = '#64748b', calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Key and scale are for everybody, so moving them moves every part. The sound, how high, and the kind of chord go with the part you play next.
  const SC = SonicPage.SCALES, PARENT = { pent: 'major', majch: 'major', open3: 'major', mpent: 'minor', minch: 'minor', blues: 'minor', hira: 'minor', insen: 'minor' }, KINDS = [['Three notes', [0, 2, 4]], ['Four notes', [0, 2, 4, 6]], ['Floaty', [0, 3, 4]], ['Power', [0, 4, 7]], ['One by one', [0, 2, 4, 7]]], DEG = [0, 4, 5, 3, 1, 2, 6, 7];
  const set = { key: 0, scale: 'pent', kind: 0, snd: { chords: 'sepiano', bass: 'v2', tune: 'v5' }, oct: { bass: 0, tune: 0 }, rec: 0 };
  const scaleOf = (id) => SC.find((x) => x.id === id).s, full = () => scaleOf(PARENT[set.scale] || set.scale), deg = (s, d) => Math.floor(d / s.length) * 12 + s[((d % s.length) + s.length) % s.length];
  function chordAt(i, kind) {   // [name, notes]
    const s = full(), d = DEG[i]; let root = deg(s, d), iv = KINDS[kind][1].map((x) => deg(s, d + x) - root); const has = (...x) => x.every((v) => iv.some((n) => n % 12 === v));
    if (has(3, 6) && !has(7)) { root = deg(s, 4); iv = [0, 5, 7]; } if (kind === 3) iv = [0, 7, 12];   // the sour one is swapped for one that rests
    const nm = NOTE[(root + set.key) % 12] + (has(4, 7, 11) ? 'maj7' : has(4, 7, 10) ? '7' : has(3, 7, 10) ? 'm7' : has(4, 7) ? '' : has(3, 7) ? 'm' : has(3, 6) ? 'dim' : has(4, 8) ? '+' : has(5, 7) ? 'sus' : iv.length === 3 && iv[1] === 7 ? '5' : '*');
    const up = (n, lo) => { while (n < lo) n += 12; while (n >= lo + 12) n -= 12; return n; }; if (kind === 3) { const r = up(root + set.key, 48); return [nm, [r, r + 7, r + 12]]; } if (kind === 4) { const r = up(root + set.key, 52); return [nm, iv.map((x) => r + x)]; }
    return [nm + (d === 7 && i === 7 && kind < 2 ? ' high' : ''), d === 7 ? iv.map((x) => up(root + set.key + x, 60)).sort((a, b) => a - b) : iv.map((x) => up(root + set.key + x, 53)).sort((a, b) => a - b)];   // nothing low: that's for the beat and the bass
  }
  const noteAt = (j, i, oct) => { const s = j === 'bass' ? full() : scaleOf(set.scale), base = j === 'bass' ? 31 + ((set.key + 5) % 12) : 67 + ((set.key + 5) % 12); return base + deg(s, i) + 12 * (oct || 0); };
  const padList = (j) => Array.from({ length: j === 'tune' ? 12 : 8 }, (_, i) => j === 'chords' ? { name: chordAt(i, set.kind)[0] } : { name: NOTE[noteAt(j, i, 0) % 12] });
  const JOBS = {
    beat: { name: 'Beat', word: 'beat' },
    chords: { name: 'Chords', word: 'chords', tint: 265, get pads() { return padList('chords'); } },
    bass: { name: 'Bass', word: 'bass', tint: 20, get pads() { return padList('bass'); } },
    tune: { name: 'Tune', word: 'tune', tint: 175, get pads() { return padList('tune'); } }
  };
  let job = 'beat', on = true, kept = [], now = {}, takes = {}, past = [], undo = [], settled = 0, shrink = null, tick = true, who = 0, build = { r: -1, ch: null }, ghost = null, wasUp, wl = null, downs = {}, open = true;
  const people = [], my = () => people[who] || { name: '', col: COLS[0] }, tidy = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

  // ---------- sound ----------
  const all = () => kept.concat(Object.keys(now).map((j) => now[j]).filter(Boolean));
  const quieter = () => 1 / Math.sqrt(Math.max(1, all().length * 0.5));   // six parts are about as loud as two
  function play(j, h, t, held) {   // held: a finger is on it, so it rings until it lifts
    const len = held ? null : h.len * core.stepDur() * 0.95, v = (h.loud ? 1.4 : 1) * quieter();
    if (j === 'beat') { let p = h.p || pads[h.i]; if (p.key != null && p.key !== set.key) p = Object.assign({}, p, { n: p.n.map((n) => n + (set.key - p.key + 18) % 12 - 6) }); if (!held) t += behind(p); if (!HAND(p.k)) padSound(Object.assign({}, p, { v: p.v * v }), false, t); return null; }
    const s = h.s, notes = j === 'chords' ? chordAt(h.i, h.c)[1] : [noteAt(j, h.i, h.o)], roll = j === 'chords' && h.c === 4 ? 2 * core.stepDur() : 0; seat = j === 'bass' ? 0 : j === 'chords' ? 1 : 2;
    return notes.map((n, k) => one(s, n, t + k * roll, len && Math.max(len - k * roll, core.stepDur()), { loud: v * (j === 'chords' ? 0.55 : j === 'bass' ? 1 : 0.9) }));
  }
  const lag = () => { const c = core.ctx(); return c ? (c.outputLatency || 0.025) + (c.baseLatency || 0.005) : 0; };   // you play along to what you hear, and that comes out a little late
  function at() { const a = core.nowAbs(); return a == null ? null : a - lag() / core.stepDur(); }
  function press(id, i, loud) {
    const c = core.ctx() || core.initAudio() || core.ctx(), h = { i, loud: !!loud, len: job === 'beat' ? 1 : 2, off: 0, s: set.snd[job], o: set.oct[job], c: set.kind }, a = at();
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
    const p = j === 'beat' ? h.p || pads[h.i] : null, lv = p ? (p.k !== 'd' ? 2 : p.k === 'n' || LOW.includes(p.n) ? 1 : MID.includes(p.n) ? 2 : 3) : 1 + Math.min(2, Math.floor(h.i / (j === 'tune' ? 12 : 8) * 3));
    return { at: h.at, lv, loud: p ? clamp(p.v / 10 + (h.loud ? 0.3 : 0), 0.2, 1) : 0.6, len: p ? 1 : h.len };
  }
  function part(j, hits) { const o = people[hits[0].who] || my(); return { job: j, hits, dance: { ch: D.make(hits.map((h) => look(j, h)), o.col), now: true }, who: o.name }; }
  function marks() { const r = Math.floor(Math.round(at() || 0) / ROUND), T = takes[r], l = []; if (T) Object.keys(T).forEach((j) => T[j].forEach((h) => l.push(look(j, h)))); build = { r, ch: l.length ? D.make(l, my().col) : null }; }
  function save() { undo.push({ kept: kept.slice(), now: Object.assign({}, now), past: past.slice(), key: set.key, scale: set.scale, rec: set.rec, bpm: core.state.bpm, swing, lazy }); if (undo.length > 30) undo.shift(); }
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
  function out(p) { save(); kept = kept.filter((x) => x !== p); Object.keys(now).forEach((j) => { if (now[j] === p) now[j] = null; }); say((p.who ? p.who + '’s ' : 'That ') + JOBS[p.job].word + (p.job === 'chords' ? ' are out.' : ' is out.') + ' Tap Undo to bring ' + (p.job === 'chords' ? 'them' : 'it') + ' back.'); draw(); }
  function back() { const u = undo.pop(); if (!u) return; kept = u.kept; now = u.now; past = u.past; set.key = u.key; set.scale = u.scale; set.rec = u.rec; swing = u.swing; lazy = u.lazy; if (core.state.bpm !== u.bpm) core.setTempo(u.bpm); shrink = null; say('Put back.'); tools(); lay(); draw(); }
  function menuBeat(i) {   // a beat from the same list as Keys and Steps. It brings its speed, key, scale, swing and lazy with it
    const X = SonicRecords.all[i - 1]; if (!X) { set.rec = 0; return; } const L = SonicRecords.loop(X), hits = []; L.beat.forEach((row, k) => { const q = L.pads[k] || L.pads[String(k)], p = q ? (q[0] === 'd' ? { k: 'd', n: q[1], name: q[2], c: q[3], v: q[4] } : X.low && k > 7 && k < 12 ? { k: 'n', s: q[6], n: q[1], r: q[5], name: q[2], c: q[3], v: q[4], key: X.key } : null) : pads[k].k === 'd' ? pads[k] : null; if (p) row.forEach((v, n) => { if (v && n < ROUND) hits.push({ i: k, p, at: n, len: 1, loud: v === 2, off: 0, who }); }); });
    if (!hits.length) return; if (!now.beat && all().length >= MOST) { say('Six parts is the most. Tap a dancer to take one out.'); return tools(); } save(); SS.load(core.ctx(), 'drums'); if (X.low) SS.load(core.ctx(), X.low[0].slice(1)); const old = now.beat; now.beat = part('beat', hits); retire(old); set.rec = i; set.key = X.key; set.scale = X.scale; swing = X.lazy || 0; lazy = X.back || 0; core.setTempo(X.bpm); say(X.name + (i > SonicRecords.list.length ? '' : ' style') + '. To hear the real thing, look for ' + X.hear + '.'); tools(); lay(); draw();
  }

  // ---------- the screen ----------
  const css = document.createElement('style'); css.textContent =
    '#room{position:fixed;inset:0;z-index:80;background:#0a0c11;color:#f1f5f9;font:700 15px system-ui,sans-serif;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}#room canvas{position:absolute;left:0;top:0}body.rooming>.wrap{display:none!important}' +
    '#room button{font:800 15px system-ui,sans-serif;color:#fff;border:0;border-radius:11px;min-height:44px;padding:0 8px;background:#1f2937;cursor:pointer;touch-action:manipulation}#room button:disabled{opacity:.4}' +
    '#rb{position:absolute;left:22px;right:22px;bottom:calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:8px}#rs{min-height:20px;text-align:center;font-weight:600;font-size:14px;color:#e2e8f0;text-shadow:0 0 6px #0a0c11,0 0 6px #0a0c11}' +
    '#pg{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;touch-action:none}#room #pg button{height:var(--ph);min-height:44px;background:var(--c);color:#14101c;font-size:13px;line-height:1.1;padding:2px;overflow:hidden;opacity:.86;touch-action:none}#room #pg button.lit{opacity:1;background:#fff}' +
    '#rc{display:flex;gap:6px}#rc label{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px;font:600 11px system-ui,sans-serif;color:#94a3b8}#rc select{width:100%;min-width:0;height:36px;box-sizing:border-box;border:1px solid #334155;border-radius:9px;background:#111827;color:#f1f5f9;font:700 16px system-ui,sans-serif;padding:0 4px;text-overflow:ellipsis}#rc input{width:100%;min-width:0;height:36px;margin:0;accent-color:' + COLS[0] + '}#rc .w{flex:1.7 1 0}' +
    '#rc span{white-space:nowrap}#rz{display:flex;flex-direction:column;gap:8px}.rr{display:grid;gap:6px;grid-auto-flow:column;grid-auto-columns:1fr}#rj button.has{box-shadow:inset 0 -5px 0 ' + COLS[0] + '}#rj button[aria-pressed=true]{background:#f1f5f9;color:#111}#room #on[aria-pressed=false]{background:' + GREY + '}' +
    '#rt{position:absolute;right:20px;top:calc(20px + env(safe-area-inset-top));display:flex;gap:6px;align-items:center}#ppl{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;max-width:calc(100vw - 250px)}#ppl::-webkit-scrollbar{display:none}#room #ppl button{flex:none;min-width:48px;border:2px solid var(--c);color:var(--c);background:#0a0c11cc}#room #ppl button[aria-pressed=true]{background:var(--c);color:#111}#room.quiet #ppl button[aria-pressed=true]{background:#64748b;border-color:#64748b}#room input.ini{font:800 24px system-ui,sans-serif;width:120px;min-height:52px;box-sizing:border-box;text-align:center;letter-spacing:.1em;color:#fff;background:#1f2937;border:2px solid #475569;border-radius:14px;text-transform:uppercase}#nw{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;background:rgba(10,12,17,.9)}#nw[hidden]{display:none}#nw p{margin:0;font-size:18px}#rt button{min-width:44px;background:#1f2937cc}' +
    '#go0{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:28px;background:rgba(10,12,17,.86)}#go0[hidden]{display:none}#room #go0 button{background:' + COLS[0] + ';color:#111;font-size:22px;min-height:72px;min-width:200px;border-radius:36px}#go0 p{margin:0;max-width:320px;font-weight:500;line-height:1.45;color:#cbd5e1}' +
    '#rm{position:absolute;right:20px;top:calc(72px + env(safe-area-inset-top));width:min(300px,calc(100vw - 40px));box-sizing:border-box;padding:14px;border-radius:16px;background:#111827;border:1px solid #334155;display:flex;flex-direction:column;gap:12px}#rm[hidden]{display:none}#rm label{display:flex;align-items:center;gap:10px}#rm input[type=range]{flex:1;min-width:0;height:36px;accent-color:' + COLS[0] + '}' +
    '@media (orientation:landscape) and (max-height:600px){#rb{left:46%;gap:6px}#room button{min-height:38px}#rs{min-height:18px;font-size:13px}#rc span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}#rz{flex-direction:row;gap:6px}#rz .rr{flex:4 1 0}#rz .rr+.rr{flex:3 1 0}#room #rz button{font-size:12px;padding:0 2px}}@media (max-height:620px) and (orientation:portrait){#rb,#rz{gap:6px}#rc span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}@media (min-width:700px) and (min-height:601px){#rb{max-width:620px;margin:0 auto}}';
  document.head.appendChild(css);
  const R = document.createElement('div'); R.id = 'room'; R.setAttribute('role', 'dialog'); R.setAttribute('aria-modal', 'true'); R.setAttribute('aria-label', 'Play screen');
  R.innerHTML = '<canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas><div id="rt"><div id="ppl" role="group" aria-label="Who’s playing"></div><button type="button" id="rplus" aria-label="Add somebody">＋</button><button type="button" id="rmB" aria-label="More" aria-expanded="false">⋯</button><button type="button" id="rx" aria-label="Leave">✕</button></div>' +
    '<div id="rb"><div id="rs" role="status"></div><div id="pg" role="group" aria-label="Pads"></div><div id="rc" role="group" aria-label="Sound"></div><div id="rz"><div class="rr" id="rj" role="group" aria-label="What you’re playing"></div><div class="rr"><button type="button" id="rk">Keep it</button><button type="button" id="ra">Try again</button><button type="button" id="ru">Undo</button></div></div></div>' +
    '<div id="rm" hidden><label>Stick man <input type="range" id="rp" min="0" max="100" aria-label="Stick man to Picasso"> Picasso</label><label>Slow <input type="range" id="rbpm" min="50" max="140" aria-label="Speed"> Fast</label><button type="button" id="on" aria-pressed="true">Just listen</button><button type="button" id="rtk"></button><button type="button" id="rn">Start again</button></div>' +
    '<div id="nw" hidden><p>Who’s next?</p><input class="ini" id="nwI" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC" aria-label="Their initials"><div class="rr"><button type="button" id="nwX">Cancel</button><button type="button" id="nwGo">They’re on</button></div></div>' +
    '<div id="go0"><input class="ini" id="rme" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC" aria-label="Your initials"><button type="button" id="rgo">▶ Play</button><p>Put your initials in, then tap the pads. A light draws you while you play. When the border closes, it plays back and your drawing dances to it.</p></div>';
  document.body.appendChild(R); const [bg, cv] = R.querySelectorAll('canvas'), g = cv.getContext('2d'), bc = bg.getContext('2d'); document.body.classList.add('rooming'); let drawn = '', rbTop = 0, cw = 0, ch = 0, W = 0, H = 0, sayT = 0;
  Object.keys(JOBS).forEach((j) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = JOBS[j].name; b.onclick = () => { Object.keys(downs).forEach(lift); job = j; tools(); lay(); draw(); }; b.dataset.j = j; $('rj').appendChild(b); });
  const place = (i) => { const n = job === 'beat' ? 16 : JOBS[job].pads.length; return n - 4 - (i >> 2) * 4 + (i & 3); };   // low sounds at the bottom
  function say(w) { $('rs').textContent = w; clearTimeout(sayT); sayT = setTimeout(() => { $('rs').textContent = ''; }, 5000); }
  function tools() {   // the row above the pads: what this job can change
    const box = $('rc'); box.textContent = ''; const add = (name, el, w) => { const l = document.createElement('label'), n = document.createElement('span'); n.textContent = name; if (w) l.className = 'w'; l.append(n, el); box.appendChild(l); return el; }, sel = (name, list, v, f, w) => { const s = document.createElement('select'); list.forEach((x, i) => s.add(new Option(x[0], x[1] == null ? i : x[1]))); s.value = v; s.onchange = () => { f(s.value); s.blur(); }; return add(name, s, w); }, slide = (name, v, f) => { const r = document.createElement('input'); r.type = 'range'; r.min = 0; r.max = 10; r.value = v; r.oninput = () => f(+r.value); add(name, r); };
    if (job === 'beat') { const s = sel('Beat', [['My own', 0]], 0, (v) => menuBeat(+v), true); SonicRecords.fill(s); s.value = set.rec; slide('Swing', swing, (v) => { swing = v; }); return slide('Lazy', lazy, (v) => { lazy = v; }); }
    sel('Key', NOTE.map((n) => [n]), set.key, (v) => { set.key = +v; lay(); hear(); }); const sc = document.createElement('select'); SonicPage.scaleMenu(sc); Array.from(sc.querySelectorAll('option')).forEach((o) => { o.value = SC[+o.value].id; }); sc.value = set.scale; sc.onchange = () => { set.scale = sc.value; sc.blur(); lay(); hear(); }; add('Scale', sc, true);
    if (job === 'chords') sel('Chord', KINDS.map((x) => [x[0]]), set.kind, (v) => { set.kind = +v; lay(); hear(); }, true); else sel('Octave', [['Low', -1], ['Mid', 0], ['High', 1]], set.oct[job], (v) => { set.oct[job] = +v; hear(); });
    const s = document.createElement('select'); menu(s, set.snd[job], true); s.onchange = () => { const v = s.value; if (v[0] === 's') { say('Getting the sound…'); SS.load(core.initAudio() || core.ctx(), v.slice(1)).then((ok) => { if (ok === false) return say('That sound didn’t load. Try again.'); say(''); set.snd[job] = v; hear(); }); } else { set.snd[job] = v; hear(); } s.blur(); }; add('Sound', s, true);
  }
  function hear() { if (!core.ctx() || $('go0').hidden === false) return; play(job, { i: 0, s: set.snd[job], o: set.oct[job], c: set.kind, len: 3 }, core.ctx().currentTime); }   // one note, so you know what you picked
  function lay() {   // the pads for this job, and how big they can be
    const box = $('pg'), list = job === 'beat' ? pads : JOBS[job].pads, n = list.length, els = []; box.textContent = ''; W = innerWidth; H = innerHeight;
    list.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; b.dataset.i = i; if (p.name.split(' ').some((w) => w.length > 8)) b.style.fontSize = Math.min(13, (innerWidth > innerHeight ? innerWidth * 0.5 : innerWidth) / 36) + 'px'; b.style.setProperty('--c', job === 'beat' ? COLORS[p.c] : 'hsl(' + (JOBS[job].tint + (i & 3) * 9) + ',75%,' + (62 + (i >> 2) * 6) + '%)'); if (job === 'beat' && HAND(p.k)) b.disabled = true;
      b.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); try { b.releasePointerCapture(e.pointerId); } catch (x) {} press(e.pointerId, i); }; b.oncontextmenu = (e) => e.preventDefault(); b.onclick = (e) => { if (e.detail === 0) { press('c', i); lift('c'); } }; els[place(i)] = b; });
    els.forEach((b) => box.appendChild(b)); const wide = W > H && H <= 600, rows = n / 4, room = wide ? H - 210 : H * (H < 620 ? 0.3 : 0.34); box.style.setProperty('--ph', Math.round(clamp((room - (rows - 1) * 7) / rows, wide ? 34 : 44, 200)) + 'px');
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
    const a = Math.max(0, at() || 0), going = core.isPlaying(), u = going ? (a % ROUND) / ROUND : 0, d = cv.width / cw, col = on ? my().col : GREY, wide = W > H && H <= 600, top = 74, bot = (wide ? H - 20 : rbTop) - 8, sw = wide ? W * 0.45 : W;
    // the border, the glow and the number only change a few times a beat, so they have a picture of their own
    const big = clamp(Math.min(W, H) * 0.2, 54, 110), b16 = Math.floor(u * 16), f = u * 16 % 1, ph = f < 0.16 ? 0 : f < 0.4 ? 0.3 : 0.9, key = [b16, ph, col, going, W, H].join(); if (key !== drawn) {
      drawn = key; const z = bg.width / W, v = going ? (b16 + ph) / 16 : 0; bc.setTransform(z, 0, 0, z, 0, 0); bc.globalAlpha = 1; bc.fillStyle = '#0a0c11'; bc.fillRect(0, 0, W, H); if (going) { D.glow(bc, W, H, v, col); bc.globalAlpha = 1; bc.font = '800 ' + big + 'px system-ui,sans-serif'; bc.textAlign = 'left'; bc.fillStyle = '#fff'; bc.fillText(b16 % 4 + 1, 28, 22 + big * 0.78); } D.border(bc, W, H, v, col);
    }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, cw, ch); const crowd = past.length + all().length, k = Math.min(3, (bot - top) / (crowd ? 168 : 152)), px = sw / 2, t = calm ? 0 : a % ROUND;
    const ds = past.concat(all().map((p) => p.dance)); if (ds.length) { const mine = going && on && !shrink ? build.ch || ghost : null; D.floor(g, { w: sw - 14, h: bot + 6, no: [[0, 0, sw, wide ? 66 : 68], [0, 0, 30 + big * 0.62, 26 + big * 0.85], [0, 0, 16, bot + 6]] }, mine || on && going ? { ch: mine || ghost || (ghost = D.make([], col)), x: px, y: bot, s: k } : null, ds, t, clamp(Math.min(sw / 430, (bot - top) / 300), 0.34, 0.8), d); }
    if (!going) return; if (shrink && u < 0.12 && shrink.spot && !calm) { const s = shrink.spot, e = (1 - u / 0.12) * (1 - u / 0.12); D.draw(g, s[0] + (px - s[0]) * e, s[1] + (bot - s[1]) * e, s[2] + (k - s[2]) * e, shrink.ch, t, { groove: 0.8 }); }   // last round's drawing goes to the side
    else if (on) { if (!ghost || ghost.col !== col) ghost = D.make([], col); D.draw(g, px, bot, k, build.ch || ghost, t, { upto: a % ROUND, groove: calm ? 0 : 1.15 }); }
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
  function leave() { open = false; gone(); core.stop(); window.sonicStayUp = wasUp; kc('sw').value = swing; kc('lz').value = lazy; if (wl) wl.release().catch(() => {}); window.sonicRoom = null; document.body.classList.remove('rooming'); document.removeEventListener('keydown', kd, true); document.removeEventListener('keyup', ku, true); document.removeEventListener('visibilitychange', seen); R.remove(); css.remove(); }
  try { $('rme').value = tidy(localStorage.getItem('sonic-initials')); } catch (e) {}
  const ask = (o) => { $('nw').hidden = !o; if (o) { gone(); $('nwI').value = ''; $('nwI').focus(); } }, yes = () => { const v = $('nwI').value; $('nwI').blur(); ask(false); add(v); }; $('rplus').onclick = () => ask(true); $('nwX').onclick = () => ask(false); $('nwGo').onclick = yes; $('nwI').onkeydown = (e) => { if (e.key === 'Enter') yes(); }; $('rme').onkeydown = (e) => { if (e.key === 'Enter') start(); };
  $('rgo').onclick = start; $('rx').onclick = leave; $('rk').onclick = keep; $('ra').onclick = again; $('ru').onclick = back;
  $('rmB').onclick = () => { const m = $('rm'); m.hidden = !m.hidden; $('rmB').setAttribute('aria-expanded', String(!m.hidden)); $('rbpm').value = core.state.bpm; };
  let pic = 1; try { const v = localStorage.getItem('sonic-picasso'); if (v != null) pic = clamp(+v || 0, 0, 1); } catch (e) {} D.style(pic); $('rp').value = pic * 100; $('rp').oninput = () => { pic = $('rp').value / 100; D.style(pic); try { localStorage.setItem('sonic-picasso', pic); } catch (e) {} };
  $('rbpm').oninput = () => core.setTempo(+$('rbpm').value);
  $('on').onclick = () => { on = !on; $('rm').hidden = true; draw(); say(on ? 'You’re on. What you play goes in.' : 'Only you hear this. Nothing goes in until you tap Play along.'); }; $('rtk').onclick = () => { tick = !tick; draw(); };
  $('rn').onclick = () => { $('rm').hidden = true; if (!all().length) return; save(); all().forEach(retire); kept = []; now = {}; say('All clear. Tap Undo to bring it back.'); draw(); };
  window.sonicRoom = { step, leave, state: () => ({ people, who, kept, now, past, takes, settled, at: at() }) };
  tools(); lay(); draw(); requestAnimationFrame(frame); $('rgo').focus();
})();

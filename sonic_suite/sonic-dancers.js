/* ============================================================
   Sonic Suite: the light drawings and the border (sonic-dancers.js)
   Drawing only. Used by the play screen (sonic-playroom.js).
   A person is one line, as if somebody drew it in the dark with a torch and never lifted it. It takes the whole round to draw: bar 1 the head, bar 2 the arms, bar 3 one leg, bar 4 the other leg and up the back.
   The line goes where the beat goes. A low sound is a big loop, a middle one a swerve, a high one a small curl, each where it falls in time. Where nobody plays, the light goes dim.
   The pose comes from the same hits. When it plays back, each loop lights up on its own sound and the body dances to it.
   make(hits, colour)                      hits: [{ at 0-63, lv 1 low to 3 high, loud 0-1, len }]
   style(m)                                0 stick man to 1 Picasso. It's the same line, so the slider can sit anywhere between
   draw(c, x, y, s, who, t, o)             feet at x, y. t: where we are, in steps. o: { upto: steps drawn so far, dim, groove: how hard it dances to the beat }
   Everybody grooves to the beat, and every couple of bars does one of their own moves: a spin, both hands up, a jump, a clap overhead, a low drop, a kick, a point. Which ones, and when, comes from what was played.
   A drawing keeps the style it was made with. The slider is for the one being drawn. Small ones are lit evenly all over: bright if they're playing, dim if they're from before.
   floor(c, room, big, list, t, size)   room: { w, h, no: [[x, y, w, h]] }. big: { ch, x, y, s }, the drawing in the middle. list: [{ ch, now }]
                                           Small ones go in the gaps round the big one. They stay where they are until it needs the space, then walk somewhere else. They shrink until everybody fits
   glow(c, w, h, u, colour), border(c, w, h, u, colour)   four sides are four bars, a piece for every beat
   ============================================================ */
(function () {
'use strict';
const circ=(x,y,r,a0,a1,n=24)=>Array.from({length:n+1},(_,i)=>{const a=a0+(a1-a0)*i/n;return[x+r*Math.cos(a),y+r*Math.sin(a)]}),H=Math.PI/2;
function even(p,n){const L=[0];for(let i=1;i<p.length;i++)L.push(L[i-1]+Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]));const T=L[L.length-1]||1,o=[];let j=0;for(let k=0;k<n;k++){const t=T*k/(n-1);while(j<L.length-2&&L[j+1]<t)j++;const f=L[j+1]==L[j]?0:(t-L[j])/(L[j+1]-L[j]);o.push([p[j][0]+(p[j+1][0]-p[j][0])*f,p[j][1]+(p[j+1][1]-p[j][1])*f])}return o}
const clampd=(v,a,b)=>Math.max(a,Math.min(b,v)),rnd=n=>{const x=Math.sin(n*127.1+31.7)*43758.5453;return x-Math.floor(x)};
function side(w,h,i,r,n){const W=w-i,T=h-i,q=H/2,arc=(x,y,a,b)=>circ(x,y,r,a,b,6);return[[...arc(i+r,i+r,-3*q,-2*q),...arc(W-r,i+r,-2*q,-q)],[...arc(W-r,i+r,-q,0),...arc(W-r,T-r,0,q)],[...arc(W-r,T-r,q,2*q),...arc(i+r,T-r,2*q,3*q)],[...arc(i+r,T-r,3*q,4*q),...arc(i+r,i+r,4*q,5*q)]][n]}
let PC={};function pieces(w,h,f){if(PC.w!==w||PC.h!==h){PC={w,h,l:[]};cut(w,h,(...a)=>PC.l.push(a))}PC.l.forEach(a=>f(...a))}   // the same border every time, so worked out once
function cut(w,h,f){for(let n=0;n<4;n++){const p=even(side(w,h,9,20,n),201),g=Math.ceil(2.5/((n%2?h:w)/200));for(let q=0;q<4;q++)f(n*4+q,n,p.slice(q*50+(q?g:1),q*50+51-(q<3?g:1)))}}
function glow(c,w,h,u,col){const now=Math.floor(u*16),f=u*16%1;pieces(w,h,(k,n,p)=>{if(k>now)return;const hit=k==now?1-f*.6:0,d=34+hit*34,x0=Math.min(...p.map(z=>z[0])),x1=Math.max(...p.map(z=>z[0])),y0=Math.min(...p.map(z=>z[1])),y1=Math.max(...p.map(z=>z[1])),g=n==0?c.createLinearGradient(0,0,0,d):n==1?c.createLinearGradient(w,0,w-d,0):n==2?c.createLinearGradient(0,h,0,h-d):c.createLinearGradient(0,0,d,0);
 [[0,.5],[.35,.2],[.7,.05],[1,0]].forEach(([t,v])=>{c.globalAlpha=1;g.addColorStop(t,col+Math.round(255*Math.min(1,v*(1+hit*.7))).toString(16).padStart(2,'0'))});c.fillStyle=g;n==0?c.fillRect(x0,0,x1-x0,d):n==1?c.fillRect(w-d,y0,d,y1-y0):n==2?c.fillRect(x0,h-d,x1-x0,d):c.fillRect(0,y0,d,y1-y0)})}
function border(c,w,h,u,col){const now=Math.floor(u*16),f=u*16%1;c.lineCap=c.lineJoin='round';pieces(w,h,(k,n,p)=>{const go=(wd,cl,al)=>{c.lineWidth=wd;c.strokeStyle=cl;c.globalAlpha=al;c.beginPath();p.forEach((z,i)=>i?c.lineTo(...z):c.moveTo(...z));c.stroke()};if(k>now)return go(3,'#475569',.7);const hit=k==now?1-f*.6:0;go(7+hit*4,col,1);if(hit)go(4,'#fff',hit*.9)});c.globalAlpha=1}
const lerp = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2; let M = 1;
function make(hits, col) {
  const bar = [[], [], [], []], count = {}, ch = { col, bar, seed: 7, m: M }; ch.hits = hits.slice().sort((a, b) => a.at - b.at).map((h, k) => { const n = count[h.lv] = (count[h.lv] || 0) + 1, q = Object.assign({}, h, { k, side: n % 2 ? -1 : 1 }); bar[h.at >> 4].push(q); ch.seed = (ch.seed * 31 + h.at * 7 + h.lv * 3) % 9973; return q; });
  const r = (n) => { const v = Math.sin((ch.seed + 1) * (n + 1) * 12.9898) * 43758.5453; return v - Math.floor(v); }, off = ch.hits.filter((h) => h.at % 4).length / (ch.hits.length || 1), mean = (l, d) => l.length ? l.reduce((s, h) => s + h.lv, 0) / l.length : d, half = (l, i) => l.filter((h) => h.at % 16 > 7 === !!i);
  ch.face = r(0) < 0.5 ? -1 : 1; ch.R = 15 + r(1) * 3 - (mean(bar[0], 2) - 2) * 2.5; ch.long = 1 + (mean(bar[0], 2) - 2) * 0.22; ch.fat = 1.25 - (mean(bar[1], 2) - 1.6) * 0.3; ch.lean = (r(2) - 0.5) * 0.35 + off * 0.18 * ch.face;
  // arms: high sounds lift them, each half of the bar has one. Legs: playing off the beat bends and crosses them, low sounds spread them
  ch.arm = [0, 1].map((i) => { const l = half(bar[1], i), a = l.length ? lerp(-1.05, 1.2, (mean(l, 2) - 1) / 2) + (r(3 + i) - 0.5) * 0.7 : -0.9 + r(3 + i) * 0.5; return [a, 0.5 + r(5 + i) * 0.9]; });
  ch.leg = [0, 1].map((i) => { const l = bar[2 + i], low = l.filter((h) => h.lv === 1).length; return [9 + Math.min(4, low) * 4 + r(7 + i) * 6, l.length && off > 0.35 && r(9 + i) > 0.45 ? 14 + r(11) * 20 : 0]; }); if (ch.leg[0][1] && ch.leg[1][1]) ch.leg[1][1] = 0;
  // the moves: three of them, turn about. A busier player who keeps off the beat gets the harder ones
  const pool = ['up', 'spin', 'clap', 'jump', 'point', 'kick', 'low', 'wave'].map((m, i) => [m, r(20 + i) + (m === 'spin' ? 0.25 + off * 0.3 : m === 'up' ? 0.25 : 0)]).sort((a, b) => b[1] - a[1]); ch.moves = pool.slice(0, 3).map((x) => x[0]); ch.late = Math.floor(r(30) * 4) * 2; ch.twice = off > 0.45 || hits.length > 24;
  ch.end = r(12); return ch;
}
function pose(ch, t, live, still, groove) {
  const q = { sq: 0, hip: 0, tilt: 0, nod: 0, arm: [0, 0], lift: [0, 0], e: [] };
  if (!still) ch.hits.forEach((h) => {
    const age = ((t - h.at + 1) % 64 + 64) % 64 - 1, len = Math.min(h.len || 1, 8) - 1; if (age > len + 10 || (live && age < 0)) return; const e = age < 0 ? (age + 1) * (age + 1) * 0.7 : age < len ? 1 : Math.exp(-(age - len) * 0.5), v = e * (0.55 + h.loud * 0.6), i = h.side > 0 ? 1 : 0; q.e[h.k] = age < 0 ? 0 : e;
    if (h.lv === 1) { if (age < 0) q.lift[i] = Math.max(q.lift[i], (age + 1) * 16); else { q.sq += v * 12; q.hip += h.side * v * 4; } } else if (h.lv === 2) { q.tilt += h.side * v * 0.16; q.arm[i] += v * 0.9; } else { q.nod += h.side * v * 0.06; q.arm[i] += v * 0.6; }
  });
  if (groove && !still) {   // the beat everybody hears: down on it, up in between, one side and then the other
    const b = t / 4, n = Math.floor(b), f = b - n, d = n % 2 ? -1 : 1, hit = Math.exp(-f * 3.4), to = Math.cos(f * Math.PI), g = Math.max(0, (f - 0.3) / 0.7), up = Math.pow(g, 0.6) * (1 - Math.pow(g, 7)), foot = (v) => ch.face === v ? 0 : 1, big = n % 4 ? 1 : 1.35;
    q.sq += groove * big * (11 * hit - 2.5 * Math.sin(Math.PI * f)); q.hip += groove * d * to * lerp(17, 14, M); q.tilt -= groove * d * to * 0.13; q.arm[d > 0 ? 1 : 0] += groove * big * hit * 0.85; q.arm[d > 0 ? 0 : 1] -= groove * hit * 0.3; q.lift[foot(-d)] += groove * big * up * 24; q.stomp = [foot(d), d, Math.max(0, 1 - f * 3.2) * groove];   // the hips swing across and that foot comes up, then both land on the beat
  }
  q.spin = 1; q.hop = 0; q.high = [0, 0]; q.wide = 0; q.out = [0, 0]; if (groove && !still) accent(ch, t, live, q);
  q.sq = clampd(q.sq, -4, 20 + (q.deep || 0)); q.hip = clampd(q.hip, -20, 20); q.turn = clampd(q.tilt, -0.3, 0.3); q.tilt = ch.lean + q.turn; q.nod = clampd(q.nod, -0.1, 0.1); q.arm = q.arm.map((v) => Math.min(1.3, v)); return q;
}
function accent(ch, t, live, q) {   // two beats out of every eight (four for hands up). live: the one being drawn only does what you can draw through
  const b = ((t / 4 + (live ? 0 : ch.late)) % 24 + 24) % 24, n = Math.floor(b / 8), m = live ? ['up', 'clap', 'jump'][n] : ch.moves[n], long = m === 'up' || m === 'clap' || m === 'wave' ? 4 : 2, u = b % 8 - (8 - long); if (u < 0) return;
  const ease = (v) => { v = clampd(v, 0, 1); return v * v * (3 - 2 * v); }, e = ease(u / 0.6) * ease((long - u) / 0.6), f = u % 1, hit = Math.exp(-f * 3.4), s = ch.seed % 2 ? 1 : -1;
  if (m === 'up') { q.high = [e, e]; const w = Math.sin(u * Math.PI) * 0.22 * e; q.wave = [w, -w]; q.sq -= e * 4 * Math.sin(Math.PI * f); }
  else if (m === 'clap') { const c = Math.exp(-Math.min(f, 1 - f) * 7); q.high = [e, e]; q.wave = [e * (c * 0.5 - 0.25), e * (c * 0.5 - 0.25)]; }
  else if (m === 'spin') { const v = ease(u / long); q.spin = Math.cos(v * TAU * (ch.twice ? 2 : 1)); q.hop = Math.sin(Math.PI * v) * 5; q.high = [e * 0.75, e * 0.75]; q.sq *= 1 - e * 0.7; q.hip *= 1 - e * 0.8; q.lift = q.lift.map((l) => l * (1 - e)); q.stomp = null; }
  else if (m === 'jump') { const a = Math.sin(Math.PI * clampd((f - 0.25) / 0.7, 0, 1)); q.hop = a * 20 * e; q.lift = q.lift.map((l) => l * (1 - e) + a * 9 * e); q.high = [a * e, a * e]; q.sq += hit * 7 * e; if (a) q.stomp = null; }
  else if (m === 'point') { const i = (u < long / 2) === (s > 0) ? 1 : 0; q.high[i] = e; q.arm[1 - i] -= e * 0.7; q.tilt += (i ? 1 : -1) * ch.face * e * 0.14; q.wave = [0, 0]; q.wave[i] = -e * 0.45; }
  else if (m === 'kick') { const i = Math.floor(u) % 2, a = Math.sin(Math.PI * clampd(f / 0.8, 0, 1)) * e; q.kick = [i, a]; q.lift[1 - i] *= 1 - e; q.lift[i] *= 1 - e; q.arm[0] += a * 0.5; q.arm[1] += a * 0.5; q.stomp = null; }
  else if (m === 'low') { const d = Math.sin(Math.PI * clampd(u / long, 0, 1)); q.sq += d * 20; q.deep = d * 12; q.lift = q.lift.map((l) => l * (1 - e)); q.wide = e; q.out = [0.1 + d * 0.25, 0.1 + d * 0.25]; q.stomp = null; }
  else { const g = u * Math.PI; q.wide = e; q.out = [0.1 + Math.sin(g) * 0.6, 0.1 + Math.sin(g - 1.6) * 0.6]; q.tilt += e * Math.sin(g - 0.8) * 0.12; }   // the wave goes in one arm and out of the other
}
// a joint between two ends: bend says which way it goes
function joint(a, b, l, bend) { const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1, h = Math.sqrt(Math.max(4, l * l - d * d / 4)); return [(a[0] + b[0]) / 2 - dy / d * h * bend, (a[1] + b[1]) / 2 + dx / d * h * bend]; }
function bars(ch, q, t) {   // where the line goes, a list of points for each bar
  const f = ch.face, sway = Math.sin(t * Math.PI / 8 + ch.seed) * 1.5, hp = [q.hip + sway * 0.3, -52 + q.sq], up = (x, y) => { const c = Math.cos(q.tilt), s = Math.sin(q.tilt); return [hp[0] + x * c + y * -s, hp[1] + x * s + y * c]; }, w = 9 * ch.fat * M;
  const R = ch.R, L = R * lerp(1, ch.long, M), ht = ch.lean + q.turn * 0.35, hr = 38 + L, ha = q.nod + ch.lean * 0.6 + q.turn * 0.15, hc = [hp[0] * 0.55 + hr * Math.sin(ht), -52 + q.sq * 0.75 - hr * Math.cos(ht)], cn = Math.cos(ha), sn = Math.sin(ha),   // the head stays fairly still over a body that's moving
    H = (x, y) => { const X = x * R * f, Y = y * L; return [hc[0] + X * cn - Y * sn, hc[1] + X * sn + Y * cn]; };
  const head = [up(f * w * 0.5, -33), H(0.3, 1.15), H(0.72, 0.9), H(0.62, 0.6), H(0.86, 0.48), H(0.72, 0.34), H(1.28, 0.16), H(0.78, -0.26), H(0.42, -0.36), H(0.1, -0.12), H(0.42, 0.04), H(0.62, -0.18), H(0.74, -0.62), H(0.2, -1.08), H(-0.55, -0.95), H(-1, -0.25), H(-0.72, 0.5), H(-0.3, 0.9), up(-f * w * 0.5, -32)];
  if (M < 1) for (let i = 1; i < 18; i++) { const a = (i - 1) / 16 * TAU, z = H(Math.sin(a), Math.cos(a)); head[i] = [lerp(z[0], head[i][0], M), lerp(z[1], head[i][1], M)]; }   // a stick man's head is round
  const arms = []; [0, 1].forEach((i) => {
    const d = i ? f : -f, s = up(d * w * 1.25, -30), hi2 = (q.high || [0, 0])[i], wd = q.wide || 0, a = lerp(lerp(Math.min(ch.arm[i][0] + q.arm[i], 1.05), (q.out || [0, 0])[i], wd), 1.42 + (q.wave || [0, 0])[i], hi2), reach = 30 + 5 * Math.cos(a) + hi2 * 13 + wd * 4, hd = [s[0] + d * Math.cos(a) * reach + (a > 1 ? -d * 3 * (1 - hi2) : 0), s[1] - Math.sin(a) * reach], el = joint(s, hd, 19 + ch.arm[i][1] * 3 + hi2 * 5, a > 0.2 ? d : -d), n = 2.6 * ch.fat * M, nx = hd[0] - s[0], ny = hd[1] - s[1], m = Math.hypot(nx, ny) || 1, px = -ny / m * n * d, py = nx / m * n * d;
    arms.push(s, [el[0] - px, el[1] - py], [hd[0] - px * 0.7, hd[1] - py * 0.7], [hd[0] + nx / m * 6 * M, hd[1] + (ny / m * 6 - 1) * M], [hd[0] + px * 1.3, hd[1] + py * 1.3], [el[0] + px * 1.3, el[1] + py * 1.3], up(d * w * 0.95, -22)); if (!i) arms.push(up(0, -25));
  });
  const leg = (i) => { const d = i ? -f : f, ho = up(d * w * 0.95, -2), hi = [hp[0] + d * 1.5 * M, hp[1] + lerp(-2, 5, M)], raise = ch.leg[i][1] + q.lift[i], kk = q.kick && q.kick[0] === i ? q.kick[1] : 0, ft = [hp[0] * 0.1 + d * (ch.leg[i][0] + raise * 0.3 + kk * 24), -2 - raise - kk * 26], k = joint([(ho[0] + hi[0]) / 2, ho[1]], ft, 27, -d), n = 3.4 * ch.fat * M; return { ho, hi, out: [[k[0] + d * n, k[1]], [ft[0] + d * 2 * M, ft[1] - 7 * M], [ft[0] + d * lerp(6, 12, M), ft[1] - M], [ft[0] + d * 6 * M, ft[1] + 2 * M], [ft[0] - d * 3 * M, ft[1] + M], [ft[0] - d * 2.5 * M, ft[1] - 9 * M], [k[0] - d * n, k[1] + 3]] }; };
  const A = leg(0), B = leg(1); return [head, arms, [up(f * w * 0.8, -18), up(f * w * 0.62, -10), A.ho].concat(A.out, [A.hi]), [A.hi, B.hi].slice(1).concat(B.out.slice().reverse(), [B.ho, up(-f * w * 0.55, -10), up(-f * w * 0.9, -21), up(0, -25 + ch.end * 8), up(f * w * 0.45, -12), up(0, -8), up(-f * w * 0.2, -14)])];
}
let PER = 48, SUB = 6;   // points for each bar. Fewer for the crowd
function line(ch, q, t) {   // the points, with the loops in
  const out = [], parts = bars(ch, q, t); parts.forEach((p, b) => { if (b) p.unshift(parts[b - 1][parts[b - 1].length - 1]); });
  parts.forEach((p, b) => { const before = b ? parts[b - 1][parts[b - 1].length - 2] : p[0], after = b < 3 ? parts[b + 1][1] : p[p.length - 1], P = [before].concat(p, [after]), c = []; for (let i = 1; i < P.length - 2; i++) for (let j = 0; j < SUB; j++) { const u = j / SUB, a = P[i - 1], m = P[i], n = P[i + 1], d = P[i + 2], k = (z) => 0.5 * (2 * m[z] + (n[z] - a[z]) * u + (2 * a[z] - 5 * m[z] + 4 * n[z] - d[z]) * u * u + (3 * m[z] - a[z] - 3 * n[z] + d[z]) * u * u * u); c.push([k(0), k(1)]); } c.push(p[p.length - 1]); const e = even(c, PER + 1); if (b < 3) e.pop(); e.forEach((v) => out.push([v[0], v[1], 0.16, -1])); });
  const few = clampd(1.25 - ch.hits.length / 70, 0.5, 1);
  ch.hits.forEach((h) => {
    const mid = (h.at + 0.5) * PER / 16, big = h.loud * 0.5 + 0.7, r = [0, 6, 4.6, 2.5][h.lv] * big * few * (h.at < 16 ? 0.62 : 1) * (1 + (q.e[h.k] || 0) * (h.at < 16 ? 0.12 : 0.5)) * M, wd = [0, 5.5, 4, 3][h.lv] + Math.min(8, (h.len || 1) - 1) * 1.2, i0 = Math.max(1, Math.ceil(mid - wd)), i1 = Math.min(out.length - 2, Math.floor(mid + wd)), a = out[i0 - 1], z = out[i1 + 1], dx = z[0] - a[0], dy = z[1] - a[1], m = Math.hypot(dx, dy) || 1, ux = dx / m, uy = dy / m, sd = h.side;
    for (let i = i0; i <= i1; i++) { const v = (i - mid + wd) / (2 * wd), o = out[i]; if (h.lv === 2) { const z = Math.sin(Math.PI * clampd(v, 0, 1)), k = r * z * z * 1.3; o[0] += -uy * k * sd; o[1] += ux * k * sd; } else { const g = v * TAU, k = r * Math.min(1, Math.sin(Math.PI * clampd(v, 0, 1)) * 3); o[0] += Math.sin(g) * k * ux - (1 - Math.cos(g)) * k * uy * sd; o[1] += Math.sin(g) * k * uy + (1 - Math.cos(g)) * k * ux * sd; } o[2] = Math.max(o[2], 0.5 + h.loud * 0.35); o[3] = h.k; }
  });
  if (q.spin != null && (q.spin !== 1 || q.hop)) { const k = Math.abs(q.spin) < 0.1 ? 0.1 : q.spin; out.forEach((p) => { p[0] *= k; p[1] -= q.hop; }); }   // turning round: the drawing goes thin, then faces the other way
  return out;
}
function draw(c, x, y, s, ch, t, o) { const was = M; if (o.upto == null && ch.m != null) M = ch.m; try { paint(c, x, y, s, ch, t, o); } finally { M = was; } }
function paint(c, x, y, s, ch, t, o) {
  if (o.even) {   // a small one: the same body and the same moves, lit the same all over. 2 is playing now and brightens on its own sounds, 1 is in the crowd
    PER = 24; SUB = 3; let P, q; try { q = pose(ch, t, false, false, o.groove); P = line(ch, q, t); } finally { PER = 48; SUB = 6; } const thin = clampd(0.62 / s, 1, 1.9); c.save(); c.translate(x, y); c.scale(s, s); c.lineCap = c.lineJoin = 'round'; c.beginPath(); c.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length - 1; i++) c.quadraticCurveTo(P[i][0], P[i][1], (P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2);
    const go = (col, a, w) => { c.strokeStyle = col; c.globalAlpha = a; c.lineWidth = w * thin; c.stroke(); };
    if (o.even > 1) { const e = Math.min(1, q.e.reduce((m, v) => Math.max(m, v || 0), 0)); go(ch.col, 0.1 + e * 0.1, 7); go(ch.col, 0.75, 2.8 + e * 0.6); go('#fff8ea', 0.8 + e * 0.2, 1.1); } else { go(ch.col, 0.25, 2.6); go(ch.col, 0.6, 0.9); } c.restore(); c.globalAlpha = 1; return;
  }
  const q = pose(ch, t, o.upto != null, o.dim, o.groove), P = line(ch, q, o.dim ? 0 : t), n = o.upto == null ? P.length : clampd(Math.ceil(o.upto / 64 * P.length), 0, P.length), lv = [[], [], [], []], base = o.dim ? 0.5 : 1;
  const lit = (i) => { const p = P[i], e = p[3] >= 0 ? q.e[p[3]] || 0 : 0, near = o.upto != null ? Math.max(0, 1 - (n - i) / 26) : 0; return Math.min(1, p[2] + e * 0.6 + near * 0.5); };
  for (let i = 0, was = -1, run; i < n - 1; i++) { const k = Math.min(3, Math.floor(lit(i) * 3.6)); if (k !== was) { run = [i]; lv[k].push(run); was = k; } run.push(i + 1); }
  c.save(); c.translate(x, y); c.scale(s, s); c.lineCap = c.lineJoin = 'round'; c.globalCompositeOperation = 'lighter'; const thin = clampd(0.62 / s, 1, 1.7);   // small ones keep a fine line
  if (n < P.length) { c.beginPath(); for (let i = Math.max(0, n - 1); i < P.length; i++) i === Math.max(0, n - 1) ? c.moveTo(P[i][0], P[i][1]) : c.lineTo(P[i][0], P[i][1]); c.strokeStyle = ch.col; c.globalAlpha = 0.2; c.lineWidth = 1.3; c.stroke(); }   // the part still to draw, very faint, so the whole body can dance from the first beat
  lv.forEach((runs, k) => { if (!runs.length) return; c.beginPath(); runs.forEach((r) => { c.moveTo(P[r[0]][0], P[r[0]][1]); for (let j = 1; j < r.length; j++) { const a = P[r[j]], b = P[Math.min(n - 1, r[j] + 1)]; c.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); } });
    c.strokeStyle = ch.col; if (k && s > 0.45) { c.globalAlpha = base * [0, 0.06, 0.1, 0.16][k]; c.lineWidth = [0, 7, 9, 12][k]; c.stroke(); } c.globalAlpha = base * [0.3, 0.3, 0.36, 0.42][k]; c.lineWidth = [1.8, 3, 3.8, 4.8][k] * thin; c.stroke(); c.strokeStyle = k ? '#fff8ea' : ch.col; c.globalAlpha = base * [0.35, 0.6, 0.85, 1][k]; c.lineWidth = [0.7, 0.9, 1.2, 1.7][k] * thin; c.stroke(); });
  if (q.stomp && q.stomp[2] > 0.05) { const [i, d, v] = q.stomp, x0 = d * (ch.leg[i][0] + ch.leg[i][1] * 0.3) + d * 4, r = 7 + (1 - v) * 12; if (!ch.leg[i][1]) { c.strokeStyle = ch.col; c.globalAlpha = Math.min(1, v * 0.9); c.lineWidth = 2.2 * thin; c.beginPath(); [[-1, 0.05], [-0.75, 0.5], [0.75, 0.5], [1, 0.05]].forEach(([a, b]) => { c.moveTo(x0 + a * r, 1 - b * r * 0.5); c.lineTo(x0 + a * (r + 6), 1 - b * (r + 6) * 0.7); }); c.stroke(); } }   // the stomp
  if (o.upto != null && n) { const p = P[n - 1]; [[9, 0.14], [5, 0.3], [2.3, 1]].forEach((z, i) => { c.globalAlpha = z[1]; c.fillStyle = i > 1 ? '#fff' : ch.col; c.beginPath(); c.arc(p[0], p[1], z[0], 0, 7); c.fill(); }); }   // the torch
  c.restore(); c.globalAlpha = 1;
}
const CELL = 8, WD = 80, HG = 150; let F = { z: 0, sig: '', n: 0 };
function taken(room, big) {   // where the big drawing is or is going to be, as a table of sums so any box can be looked up at once
  const X = Math.ceil(room.w / CELL), Y = Math.ceil(room.h / CELL), o = new Uint8Array(X * Y), put = (x, y, r) => { for (let j = Math.max(0, Math.floor((y - r) / CELL)); j <= Math.min(Y - 1, Math.floor((y + r) / CELL)); j++) for (let i = Math.max(0, Math.floor((x - r) / CELL)); i <= Math.min(X - 1, Math.floor((x + r) / CELL)); i++) o[j * X + i] = 1; };
  if (big) { const hs = big.ch.hits; [0, 4.5].concat([0.1, 0.35, 0.6, 0.9].map((v) => hs.length ? hs[Math.floor(v * hs.length)].at + 0.5 : 2.5)).forEach((t) => { const P = line(big.ch, pose(big.ch, t, false, false, 1.15), t); for (let i = 0; i < P.length; i += 3) put(big.x + P[i][0] * big.s, big.y + P[i][1] * big.s, 5 + 6 * big.s); }); for (let y = -105; y < -4; y += 5) put(big.x, big.y + y * big.s, 7); }
  room.no.forEach(([x, y, w, h]) => { for (let j = y; j < y + h; j += CELL) for (let i = x; i < x + w; i += CELL) put(i, j, 1); });
  const S = new Int32Array((X + 1) * (Y + 1)); for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) S[(j + 1) * (X + 1) + i + 1] = o[j * X + i] + S[j * (X + 1) + i + 1] + S[(j + 1) * (X + 1) + i] - S[j * (X + 1) + i];
  return (x, y, w, h) => { const a = Math.floor(x / CELL), b = Math.floor(y / CELL), p = Math.ceil((x + w) / CELL), q = Math.ceil((y + h) / CELL); return a >= 0 && b >= 0 && p <= X && q <= Y && S[q * (X + 1) + p] - S[b * (X + 1) + p] - S[q * (X + 1) + a] + S[b * (X + 1) + a] === 0; };
}
function seats(free, room, list, z, keep, ov) {   // ov under 1: the crowd may stand in front of each other   // newest first. Null when somebody has no room
  const got = [], mid = room.w / 2; for (let n = list.length - 1; n >= 0; n--) {
    const d = list[n], s = d.now ? Math.max(z * 1.25, Math.min(room.size, 0.42) * (z < 0.2 ? z / 0.2 : 1)) : z, w = WD * s, h = HG * s, ok = (x, y) => free(x - w / 2, y - h, w, h) && !got.some((g) => { const o = d.now || g.d.now ? 1 : ov; return Math.abs(g.x - x) < (g.w + w) / 2 * o && y - h * o < g.y && g.y - g.h * o < y; }); let best = null, low = Infinity;
    if (keep && d.home && ok(d.home[0], d.home[1])) best = d.home; else for (let y = room.h - 2; y > h; y -= CELL) { if ((room.h - y) * 1.2 > low) break; for (let x = w / 2 + 1; x < room.w - w / 2; x += CELL) { const v = (room.h - y) * 1.2 + Math.abs(x - mid) * 0.35 + (got.length % 2 === (x < mid ? 1 : 0) ? 0 : 45); if (v < low && ok(x, y)) { low = v; best = [x, y]; } } }
    if (!best) return null; got.push({ d, x: best[0], y: best[1], w, h, s });
  } return got;
}
function floor(c, room, big, list, t, size, crowd, rest) {   // rest: a finger has just landed, so the crowd can wait
  const sig = [room.w, room.h, big ? [big.x, big.y, big.s, big.ch.seed, big.ch.hits.length] : '', M, list.length, list.filter((d) => d.now).length, size].join(); if (sig !== F.sig || list.some((d) => !d.home)) {
    const free = taken(room, big), more = list.length !== F.n; room.size = size; F.sig = sig; F.n = list.length; let z = more || !F.z ? size : Math.min(size, F.z), got; for (let ov = 1; ;) { got = seats(free, room, list, z, true, ov); if (got || z < 0.1) break; if (z < 0.24 && ov > 0.85) ov -= 0.1; else z *= 0.9; }   // small enough to still see what they're doing, then closer together F.z = z;
    if (got) got.forEach((g) => { g.d.home = [g.x, g.y, g.s]; }); else { const r = Math.ceil(list.length / 2); list.forEach((d, i) => { d.home = d.home || [(i % 2 ? room.w - 16 : 16), room.h - (i >> 1) * (room.h * 0.8 / r), z]; }); }
  }
  list.forEach((d) => { const h = d.home; if (!d.spot) d.spot = h.slice(); else for (let i = 0; i < 3; i++) d.spot[i] += (h[i] - d.spot[i]) * 0.14; });
  // the crowd has a picture of its own, and the more there are, the less often it's drawn: a phone that's busy drawing is slow to notice a finger
  const n = list.filter((d) => !d.now).length, skip = crowd && (F.tick = (F.tick || 0) + 1) % (n > 36 ? 4 : n > 14 ? 3 : n > 4 ? 2 : 1) || crowd && rest; if (crowd && !skip) { const k = crowd.canvas.width / (parseFloat(crowd.canvas.style.width) || crowd.canvas.width); crowd.setTransform(k, 0, 0, k, 0, 0); crowd.clearRect(0, 0, 9999, 9999); }
  list.slice().sort((a, b) => a.spot[1] - b.spot[1]).forEach((d) => { if (!d.now && skip) return; const s = d.spot; draw(!d.now && crowd || c, s[0], s[1], s[2], d.ch, t, { groove: t ? 0.8 : 0, even: d.now ? 2 : 1 }); });
}
window.SonicDancers={make,draw,floor,glow,border,clampd,style:(m)=>{M=clampd(m,0,1)}};
})();

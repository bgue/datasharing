'use strict';
// The four classic engines (sonic_suite/sonic-classic.js), checked against the figures they're modelled on. No browser needed.
const test = require('node:test'), assert = require('node:assert'), path = require('path');
const C = require(path.join(__dirname, '..', 'sonic_suite', 'sonic-classic.js')), R = 48000;
const row = (kind, k) => C.rows[kind].find((r) => r[0] === k), physical = (kind, k, v) => C.val(row(kind, k), v);
function step(kind, k, x) { let best = 0, d = Infinity; const r = row(kind, k); for (let v = 0; v < r[1]; v++) { const e = Math.abs(C.val(r, v) - x); if (e < d) { d = e; best = v; } } return best; }
const sw = (...n) => n.reduce((a, x) => a | 1 << C.SW.indexOf(x), 0), oct = ['LO', '32', '16', '8', '4', '2'], wave = ['tri', 'trisaw', 'saw', 'sq', 'wide', 'narrow'], osc = (f, w) => oct.indexOf(f) * 6 + wave.indexOf(w);
function render(kind, patch, secs, events) {   // events: [time, 'on', key, how hard or accent, tied] [time, 'off', key] [time, 'reset']
  const E = C.engine(kind, R, { seed: 1 }), poly = C.voices[kind], n = Math.ceil(secs * R / 128) * 128, L = new Float32Array(n), Q = new Float32Array(n), p = Object.assign(C.defaults(kind), patch), A = {}, now = { reset: 0, pitch: 60, gate: 0, trig: 0 }, one = {}, voice = {}, held = []; let ei = 0, c = 0;
  for (let i = 0; i < (poly || 0); i++) { now['p' + i] = 60; now['g' + i] = 0; } Object.keys(now).forEach((k) => { A[k] = new Float32Array(128); }); events = events.slice().sort((a, b) => a[0] - b[0]); let t = 0;
  for (let at = 0; at < n; at += 128) {
    for (let i = 0; i < 128; i++) {
      while (ei < events.length && events[ei][0] * R <= at + i) { const e = events[ei++]; if (e[1] === 'reset') { now.reset++; continue; }
        if (poly) { if (e[1] === 'on') { const v = [...Array(poly).keys()].find((x) => !now['g' + x]); voice[e[2]] = v; now['p' + v] = e[2]; now['g' + v] = ++c + (e[3] || 0.8) / 2.01; } else now['g' + voice[e[2]]] = 0; }
        else if (e[1] === 'on') { held.push(e[2]); now.pitch = Math.min(...held); now.gate = e[3] || 1; if (!e[4]) now.trig++; } else { held.splice(held.indexOf(e[2]), 1); if (held.length) now.pitch = Math.min(...held); else now.gate = 0; } }
      for (const k in now) A[k][i] = now[k];
    }
    const t0 = process.hrtime.bigint(); E.process([L.subarray(at, at + 128), Q.subarray(at, at + 128)], (k) => A[k] ? (A[k].every((x) => x === A[k][0]) ? A[k].subarray(0, 1) : A[k]) : (one[k] || (one[k] = Float32Array.of(p[k])))); t += Number(process.hrtime.bigint() - t0);
  }
  L.right = Q; L.E = E; L.cost = t / 1e9 / secs * 100; return L;
}
const peak = (o, a, b) => { let m = 0; for (let i = Math.round((a || 0) * R); i < Math.min(o.length, Math.round((b || 1e9) * R)); i++) m = Math.max(m, Math.abs(o[i])); return m; }, rms = (o, a, b) => { let s = 0; const x = Math.round(a * R), z = Math.min(o.length, Math.round(b * R)); for (let i = x; i < z; i++) s += o[i] * o[i]; return Math.sqrt(s / (z - x)); }, dB = (x) => 20 * Math.log10(x + 1e-12);
function freq(o, from) { let z = 0, a = 0, l = 0; for (let i = Math.round(from * R) + 1; i < o.length; i++) if (o[i - 1] < 0 && o[i] >= 0) { l = i - 1 + o[i - 1] / (o[i - 1] - o[i]); if (!z++) a = l; } return z > 1 ? (z - 1) / (l - a) * R : 0; }
function tone(o, f, a, b) { let re = 0, im = 0; const x = Math.round(a * R), n = Math.round((b - a) * R); for (let i = 0; i < n; i++) { const w = (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) * o[x + i]; re += w * Math.cos(2 * Math.PI * f * i / R); im += w * Math.sin(2 * Math.PI * f * i / R); } return dB(4 * Math.hypot(re, im) / n); }
const cents = (f, n) => 1200 * Math.log2(f / (440 * 2 ** ((n - 69) / 12)));
const open = { o1: osc('8', 'tri'), co: 4095, ca: 0, sw: sw('on1', 'k3', 'out', 'true'), ls: 63 };

test('links: every setting there and back, and nonsense is harmless', () => {
  for (const k of Object.keys(C.rows)) {
    const p = {}; C.rows[k].forEach((r, i) => { p[r[0]] = r[0] === 'pw' ? 2048 : (i * 7919 + 13) % r[1]; }); assert.deepStrictEqual(C.read(k, C.write(k, p)), p); assert.strictEqual(C.read(k, 'z'), null); assert.strictEqual(C.read(k, null), null);
    assert.deepStrictEqual(C.read(k, 'a'), C.defaults(k)); assert.deepStrictEqual(C.read(k, 'a<script>'), Object.assign(C.defaults(k), C.read(k, 'a<script>')));
    assert.strictEqual(new Set(C.rows[k].map((r) => r[0])).size, C.rows[k].length, k + ' has a setting twice');
  }
  assert.strictEqual(C.write('moog', C.defaults('moog')).length, 33); assert.ok(C.write('dx', C.defaults('dx')).length < 110);
});
test('moog: in tune on every key, and the key errors stay under 5 cents', () => {
  for (let n = 41; n <= 84; n += 3) { assert.ok(Math.abs(cents(freq(render('moog', open, 0.7, [[0, 'on', n]]), 0.15), n)) < 1, 'key ' + n); } for (let n = 41; n <= 84; n++) assert.ok(Math.abs(C.err(n, 1)) <= 5);
});
test('moog: the filter drops 24 dB an octave, loses bass to Emphasis, and whistles in tune', () => {
  const at = (n, cut, em) => { const f = 440 * 2 ** ((n - 69) / 12); return tone(render('moog', Object.assign({}, open, { o1: osc('8', 'saw'), l1: 20, co: step('moog', 'co', cut), em: em || 0, vo: 63 }), 0.6, [[0, 'on', n]]), f, 0.3, 0.6); };
  const slope = at(81, 110) - at(93, 110); assert.ok(Math.abs(slope - 24) < 1.5, 'slope ' + slope); const loss = at(33, 2000) - at(33, 2000, Math.round(3.8 / 4.6 * 4095)); assert.ok(Math.abs(loss - 13.6) < 1, 'bass ' + loss);
  for (const hz of [100, 150, 200, 1000, 5000]) { const p = { sw: sw('k3', 'out', 'kc1', 'kc2', 'true', 'onN'), ln: 2, em: 4095, co: step('moog', 'co', hz), ca: 0, ls: 63 }, o = render('moog', p, 1.6, [[0, 'on', 60]]); if (hz < 160) assert.ok(peak(o, 1) < 0.01, 'no whistle at ' + hz); else assert.ok(Math.abs(1200 * Math.log2(freq(o, 0.8) / physical('moog', 'co', p.co))) < 5, 'whistle at ' + hz); }
});
test('moog: fast notes build up, a new attack at the same instant, the lowest key wins', () => {
  const ev = []; for (let i = 0; i < 6; i++) ev.push([i * 0.12, 'on', 60], [i * 0.12 + 0.06, 'off', 60]); const o = render('moog', Object.assign({}, open, { o1: osc('8', 'saw'), sw: sw('on1', 'k3', 'out', 'true', 'ds'), la: step('moog', 'la', 0.15), ld: step('moog', 'ld', 0.6), ls: 40 }), 0.8, ev); let last = 0; for (let i = 0; i < 4; i++) { const p = peak(o, i * 0.12, (i + 1) * 0.12); assert.ok(p > last, 'note ' + i); last = p; }
  const two = render('moog', open, 1.2, [[0, 'on', 60], [0.3, 'on', 72]]); assert.ok(Math.abs(cents(freq(two, 0.6), 60)) < 2);
});
test('303: squelches at full Resonance and never whistles, slides take 60 ms, accents stack', () => {
  for (const c of [0, 300, 600, 1023]) { const o = render('acid', { re: 63, co: c, en: 0 }, 2, [[0, 'on', 45], [0.3, 'off', 45]]); assert.ok(peak(o, 1) < 1e-3, 'still sounding at ' + c); }
  const lin = (k) => { const g = Math.tan(Math.PI * 0.01), x = [1e-3, 0, 0, 0]; let m = 0; for (let i = 0; i < 40000; i++) { const a = 1 + 2 * g, m1 = g / a, r1 = x[0] / a, t2 = a - g * m1, m2 = g / t2, r2 = (x[1] + g * r1) / t2, s2 = g * m1 / t2, t3 = a - g * m2, m3 = g / t3, r3 = (x[2] + g * r2) / t3, s3 = g * s2 / t3, t4 = 1 + g - g * m3, r4 = (x[3] + g * r3) / t4, s4 = g * s3 / t4, u = -k * r4 / (1 + k * s4), y4 = r4 + s4 * u, y3 = r3 + s3 * u + m3 * y4, y2 = r2 + s2 * u + m2 * y3, y1 = r1 + m1 * u + m1 * y2; x[0] = 2 * y1 - x[0]; x[1] = 2 * y2 - x[1]; x[2] = 2 * y3 - x[2]; x[3] = 2 * y4 - x[3]; if (i > 39000) m = Math.max(m, Math.abs(y4)); if (m > 1) break; } return m; };
  assert.ok(lin(C.KTOP) < 1e-6 && lin(C.KTOP * 1.4) > 1e-3, 'the whistle starts above the top of the knob');
  const s = render('acid', { co: 1023, re: 0, en: 0, wv: 1 }, 1, [[0, 'on', 57], [0.3, 'off', 57], [0.3, 'on', 45, 1, true]]); assert.ok(Math.abs(cents(freq(s, 0.42), 45)) < 12); assert.ok(peak(s, 0.3, 0.32) > 0.05, 'no gap in a slide');
  const acc = (a) => { const ev = []; for (let i = 0; i < 4; i++) ev.push([i * 0.11, 'on', 45, a], [i * 0.11 + 0.05, 'off', 45]); return render('acid', { re: 50, co: 300, en: 20, ac: 63 }, 0.5, ev); }, hot = acc(2), cool = acc(1); assert.ok(rms(hot, 0.33, 0.38) > rms(cool, 0.33, 0.38) * 1.2); assert.ok(rms(hot, 0.33, 0.38) > rms(hot, 0, 0.05), 'the fourth accent is bigger than the first');
});
test('juno: in tune, six notes, and the chorus is two different sides', () => {
  const plain = { ch: 0, co: 1023, ve: 0, re: 0, su: 63, vk: 0, sw: 1 | 16 }; for (const n of [36, 60, 84]) assert.ok(Math.abs(cents(freq(render('juno', plain, 0.8, [[0, 'on', n]]), 0.2), n)) < 1, 'key ' + n);
  const six = [48, 55, 60, 64, 67, 71], o = render('juno', plain, 1, six.map((n) => [0, 'on', n])); six.forEach((n) => assert.ok(tone(o, 440 * 2 ** ((n - 69) / 12), 0.3, 0.9) > -45, 'hears ' + n));
  const dry = render('juno', plain, 0.5, [[0, 'on', 60]]), wet = render('juno', Object.assign({}, plain, { ch: 1 }), 0.5, [[0, 'on', 60]]); const diff = (x) => { let s = 0; for (let i = 9600; i < x.length; i++) s = Math.max(s, Math.abs(x[i] - x.right[i])); return s; }; assert.ok(diff(dry) === 0 && diff(wet) > 0.02);
});
test('dx: two waves give the sidebands the sums say, and all 32 ways to connect them work', () => {
  const o = render('dx', { al: 31, fb: 0, l1: 99, w1: 63, x1: 63, y1: 63, b1: 63, e1: 63 }, 0.8, [[0, 'on', 69, 1]]); assert.ok(Math.abs(cents(freq(o, 0.2), 69)) < 1); assert.ok(tone(o, 880, 0.2, 0.7) < tone(o, 440, 0.2, 0.7) - 30, 'one wave is a sine');
  const fm = render('dx', { al: 4, fb: 0, l1: 90, w1: 63, x1: 63, y1: 63, b1: 63, e1: 63, l2: 78, c2: 2, w2: 63, x2: 63, y2: 63, b2: 63, e2: 63, br: 32, ks: 0 }, 0.8, [[0, 'on', 57, 1]]); assert.ok(tone(fm, 660, 0.2, 0.7) > -50, 'a sideband at three times'); assert.ok(tone(fm, 330, 0.2, 0.7) < -70);
  for (let a = 0; a < 32; a++) { const w = C.wires(a); assert.ok(w.out.length >= 1 && w.fb[0] && w.fb[1], 'way ' + (a + 1)); const seen = new Set(w.out), q = w.out.slice(); while (q.length) w.from[q.pop()].forEach((x) => { if (!seen.has(x)) { seen.add(x); q.push(x); } }); assert.strictEqual(seen.size, 6, 'way ' + (a + 1) + ' uses all six'); const p = { al: a }; for (let i = 1; i <= 6; i++) p['l' + i] = 70; const x = render('dx', p, 0.15, [[0, 'on', 60]]); assert.ok(peak(x) > 0.01 && x.every(Number.isFinite)); }
});
test('every engine: goes silent and stops working, the same twice, and every slider at either end stays under the ceiling', () => {
  const chord = { moog: [48], acid: [40], juno: [48, 55, 60, 64, 67, 72], dx: [48, 52, 55, 59, 60, 64, 67, 71] };
  for (const k of Object.keys(C.rows)) {
    const ev = chord[k].map((n) => [0, 'on', n]).concat(chord[k].map((n) => [0.2, 'off', n])), short = k === 'juno' ? { rl: 10 } : {}, a = render(k, short, 3.5, ev), b = render(k, short, 3.5, ev); assert.ok(peak(a) > 0.02, k + ' makes a sound'); assert.ok(a.every((x, i) => x === b[i]), k + ' the same twice'); assert.ok(a.E.idle && a.E.idleBlocks > 100, k + ' rests'); assert.strictEqual(peak(a, 3.3), 0, k + ' is silent');
    const cut = render(k, {}, 0.6, chord[k].map((n) => [0, 'on', n]).concat(chord[k].map((n) => [0.3, 'off', n]), [[0.3, 'reset']])); assert.ok(peak(cut, 0.32) < 0.003, k + ' reset is quiet ' + peak(cut, 0.32));
    C.rows[k].forEach((r) => [0, r[1] - 1].forEach((v) => { const x = render(k, { [r[0]]: v }, 0.12, chord[k].map((n) => [0, 'on', n, 1])); assert.ok(x.every(Number.isFinite) && peak(x) <= 0.92, k + ' ' + r[0] + ' ' + v); }));
  }
});
if (process.env.COST) test('cost', () => { for (const [k, p, n] of [['moog', { l2: 50, l3: 50, sw: sw('on1', 'on2', 'on3', 'k3', 'out') }, [48]], ['acid', {}, [40]], ['juno', { sw: 7 | 16 }, [48, 55, 60, 64, 67, 72]], ['dx', Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => ['l' + i, 80])), [48, 52, 55, 59, 60, 64, 67, 71]]]) console.log(k, render(k, p, 6, n.map((x) => [0, 'on', x])).cost.toFixed(2) + '% of a core, every voice going'); });
module.exports = { render, step, osc, sw, peak, rms, dB, C };

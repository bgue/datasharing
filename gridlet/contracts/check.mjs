// Checks that the contracts agree with each other and with LANGUAGE. Run: node contracts/check.mjs
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8'), json = p => JSON.parse(read(p));
const C1 = json('c1-types.json'), C4 = json('c4-functions.json'), c2 = read('c2-formulas.md'), c1md = read('c1-operations.md'), lang = read('../docs/LANGUAGE.md');
let bad = 0, n = 0; const ok = (good, what) => { n++; if (!good) { bad++; console.log('WRONG', what); } };
delete C1.$note;
const PRIM = { string: v => typeof v === 'string', number: v => Number.isFinite(v), boolean: v => typeof v === 'boolean', u32: v => Number.isInteger(v) && v >= 0 && v < 2 ** 32, u16: v => Number.isInteger(v) && v >= 0 && v < 65536, i32: v => Number.isInteger(v) && v >= -(2 ** 31) && v < 2 ** 31, any: () => true };
// Returns a complaint, or nothing.
export function fits(v, t, at = '') {
  const alts = t.split('|'); if (v === null) return alts.includes('null') ? '' : `${at} is null`;
  const one = p => {
    if (p[0] === "'") return v === p.slice(1, -1) ? '' : `${at} isn't ${p}`;
    if (p.endsWith('[]')) return Array.isArray(v) ? v.map((x, i) => fits(x, p.slice(0, -2), `${at}[${i}]`)).find(Boolean) ?? '' : `${at} isn't a list`;
    if (p.startsWith('map<')) return typeof v === 'object' ? '' : `${at} isn't a map`;
    if (PRIM[p]) return PRIM[p](v) ? '' : `${at} isn't ${p}`;
    const d = C1[p]; if (!d) return `no type ${p}`; if (typeof d === 'string') return fits(v, d, at); if (typeof v !== 'object') return `${at} isn't ${p}`;
    let f = d; const seen = []; if (d.$tag) { f = d[v[d.$tag]]; if (!f) return `${at}: no ${p} called ${v[d.$tag]}`; seen.push(d.$tag); }
    for (const [k, u] of Object.entries(f)) { const name = k.replace('?', ''); seen.push(name); if (v[name] === undefined) { if (!k.endsWith('?')) return `${at}.${name} is missing`; continue; } const e = fits(v[name], u, `${at}.${name}`); if (e) return e; }
    const extra = Object.keys(v).find(k => !seen.includes(k)); return extra ? `${at}.${extra} isn't in ${p}` : '';
  };
  const es = alts.filter(a => a !== 'null').map(one); return es.includes('') ? '' : es[0];
}
// 1. Every type named in C1 exists; every operation, problem and refusal is explained.
const names = new Set([...Object.keys(C1), ...Object.keys(PRIM), 'null']);
const walk = (t, where) => { for (const p of t.replace(/map<(.+)>/, '$1').split('|')) if (p[0] !== "'") ok(names.has(p.replace(/(\[\])+$/, '')), `${where}: no type ${p}`); };
for (const [k, d] of Object.entries(C1)) if (typeof d === 'string') walk(d, k); else for (const [f, t] of Object.entries(d)) if (f !== '$tag') typeof t === 'string' ? walk(t, `${k}.${f}`) : Object.entries(t).forEach(([g, u]) => walk(u, `${k}.${f}.${g}`));
for (const op of Object.keys(C1.Op).slice(1)) ok(c1md.includes(`| \`${op}\` |`), `operation ${op} isn't explained`);
const codes = C1.ProblemCode.split('|').map(x => x.slice(1, -1)); for (const c of codes) ok(c2.includes(`| \`${c}\` |`), `problem ${c} has no sentence`);
for (const c of C1.Refusal.split('|')) ok(c1md.includes('`' + c.slice(1, -1) + '`'), `refusal ${c} isn't explained`);
// 2. Functions.
const src = read('../spikes/grammar-check.mjs'), P = new Function(src.slice(src.indexOf('const T = ['), src.indexOf('let bad = 0')) + '\nreturn P;')();
const parses = s => { try { new P(s).formula(); return ''; } catch (e) { return e.message; } };
const fns = new Set([...C4.functions.map(f => f.name.toLowerCase()), ...Object.keys(C4.alsoCalled)]);
ok(C4.functions.length === new Set(C4.functions.map(f => f.name)).size, 'a function is listed twice');
for (const [a, b] of Object.entries(C4.alsoCalled)) ok(C4.functions.some(f => f.name === b), `${a} stands for ${b}, which isn't there`);
const listed = lang.slice(lang.indexOf('| Group | Plain names |'), lang.indexOf('When `count` is used')); for (const m of listed.matchAll(/`([^`]+)`/g)) if (!/[(:]/.test(m[1]) && m[1] !== 'where') for (const w of m[1].split(/[\s·]+/)) ok(fns.has(w.toLowerCase()), `LANGUAGE lists ${w}, C4 doesn't`);
for (const f of C4.functions) for (const [e, v] of f.examples) { ok(!parses(e), `${e}: ${parses(e)}`); if (v?.problem) ok(codes.includes(v.problem), `${e}: no problem ${v.problem}`); }
// 3. Test cases.
for (const c of json('fixtures/parse.json').cases) { const t = typeof c.text === 'string' ? c.text : c.text.repeat.repeat(c.text.times), e = parses(t); if (['too_long', 'too_big'].includes(c.error?.why) || t.includes('\n') || t.includes(' # ')) continue; ok(!!e === !!c.error, `${t.slice(0, 60)}: ${e || 'was accepted'}`); }
for (const c of json('fixtures/typed.json').cases) ok(!fits(c.gives, 'Content'), JSON.stringify(c));
for (const c of json('fixtures/values.json').cases) ok(!fits(c.gives, 'Value') && (c.gives.code === 'parse' || !parses(c.formula)), JSON.stringify(c));
for (const c of json('fixtures/references.json').cases) ok(!parses(c.formula) && !parses(c.becomes), JSON.stringify(c) + parses(c.formula) + parses(c.becomes));
for (const c of json('fixtures/operations.json').cases) { for (const o of c.ops) ok(!fits(o, 'Op'), `${c.name}: ${fits(o, 'Op')}`); ok(!!c.end !== !!c.refused && (!c.refused || C1.Refusal.includes(`'${c.refused}'`)), c.name); }
// 4. The worked examples in C3.
const f = new DataView(new ArrayBuffer(8)); f.setFloat64(0, 2.5, true); const c3 = read('c3-memory.md');
ok(c3.includes([...new Uint8Array(f.buffer)].map(x => x.toString(16).padStart(2, '0')).join(' ')), 'C3 example of 2.5');
ok(c3.includes('0x' + (BigInt(codes.indexOf('div0')) | 2n << 16n | 5n << 30n).toString(16).padStart(16, '0')), 'C3 example of a problem');
console.log(`${n} checks, ${bad ? bad + ' WRONG' : 'all agree'}`); process.exit(bad ? 1 : 0);

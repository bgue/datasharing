// Cuts the compiled core in two: what every sheet needs, and what only scripts need. The second file is fetched for books
// with scripts, and where questions are switched on. Works on binaryen's text form, one instruction to a line.
//
// The first file keeps a stub for each function that moved and is still called from it. A stub first calls host.rest() if the
// second file isn't there yet, and then goes through the table, where the second file puts its functions. So a
// function that is on the wrong side costs time, never a wrong answer.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Where the script part begins, by the names that the Rust compiler gives. All that is reached only through these moves. */
const DOORS = [
  /6engine4playINt\w*E(12begin_script|13answer_script|10end_script|8seek_due|7play_on)B/,
  /6engine4playINt\w*6script4Book/,
  /6engine9questionsINt/, // only where questions are switched on
  /_RNvNtCs\w+_12gridlet_core6script(7listens|9on_change|5event|7compile|7handler|7nowhere|6parsed|4area)$/,
  /^\$_RNvNtNtCs\w+_12gridlet_core7pattern|^\$_RNvM\w*_NtCs\w+_12gridlet_core7pattern/, // text patterns in checks, and their tables
  /_12gridlet_core6script3run4help$/,
  /6script3runNtB\w*_3Run(4stop|2go|6answer|4give|7done_in|5reply|5start)$/,
];

/** What only functions behind a door read: files that Rust includes as they are. */
const DATA = ['../core/src/pattern/unicode.bin'].map(f => readFileSync(new URL(f, import.meta.url)));

export function split(wat) {
  const lines = wat.split('\n'), funcs = new Map(), rest = [];
  let now = null;
  for (const l of lines) {
    if (/^ \(func /.test(l)) { funcs.set(/^ \(func ([^\s)]+)/.exec(l)[1], now = [l]); if (l.endsWith(')') && depth(l) === 0) now = null; continue; }
    if (/^ \S/.test(l) && !/^ \)/.test(l) || /^\S/.test(l)) now = null;
    if (now) now.push(l); else rest.push(l);
  }
  const called = new Map([...funcs].map(([f, body]) => [f, new Set(body.join('\n').match(/(?<=\((?:return_)?call )[^\s)]+/g))]));
  for (const d of DOORS) if (![...funcs.keys()].some(f => d.test(f))) throw Error(`nothing in the core is called ${d}: see DOORS in split-core.mjs, and strip in Cargo.toml`);
  const door = f => DOORS.some(d => d.test(f)), elem = rest.findIndex(l => /^ \(elem /.test(l)), listed = rest[elem].match(/\$[^\s)]+/g).filter(f => funcs.has(f));
  const outside = rest.filter(l => /^ \(export /.test(l)).map(l => /\(func ([^\s)]+)\)/.exec(l)?.[1]).filter(Boolean);
  const stays = new Set(), look = [...outside, ...listed].filter(f => !door(f));
  while (look.length) { const f = look.pop(); if (stays.has(f) || !funcs.has(f)) continue; stays.add(f); for (const c of called.get(f)) if (!door(c)) look.push(c); }
  const moves = [...funcs.keys()].filter(f => !stays.has(f)), moving = new Set(moves);
  // What one side needs of the other.
  const inTable = new Set(listed), stubs = moves.filter(f => inTable.has(f) || [...stays].some(s => called.get(s).has(f)));
  const wanted = new Set(moves.flatMap(f => [...called.get(f)]).filter(f => !moving.has(f)));

  const types = new Map(rest.filter(l => /^ \(type /.test(l)).map(l => { const m = /^ \(type (\S+) \(func(.*)\)\)$/.exec(l); return [m[2].trim(), m[1]]; }));
  const shape = head => { const p = [...head.matchAll(/\(param (\$\S+) (\w+)\)/g)], r = /\(result ([^)]*)\)/.exec(head)?.[1]; return { params: p.map(m => m[1]), type: types.get([p.length ? `(param ${p.map(m => m[2]).join(' ')})` : '', r ? `(result ${r})` : ''].filter(Boolean).join(' ')) }; };
  const table = rest.findIndex(l => /^ \(table /.test(l)), [, name, size] = /^ \(table (\S+) (\d+) funcref\)$/.exec(rest[table]);
  const key = 'v' + createHash('sha256').update(wat).digest().readUInt32LE(0); // the two files must be from the same core
  const stub = (f, i) => {
    const head = funcs.get(f)[0].replace(/\)$/, m => depth(funcs.get(f)[0]) === 0 ? '' : m), { params, type } = shape(head);
    if (!type) throw Error(`no type for ${head}`);
    return `${head}\n  (if (i32.eqz (global.get $whole)) (then (call $rest)))\n  (call_indirect ${name} (type ${type})${params.map(p => ` (local.get ${p})`).join('')} (i32.const ${+size + i}))\n )`;
  };
  const first = [...rest], moved = [];
  for (const bytes of DATA) {
    let found = 0;
    for (const [i, l] of first.entries()) {
      const m = /^ \(data (\S+) \(i32\.const (\d+)\) "(.*)"\)$/.exec(l); if (!m) continue;
      const all = unquoted(m[3]), at = all.indexOf(bytes); if (at < 0) continue;
      const start = +m[2] + at, end = at + bytes.length, one = (name, from, b) => b.length ? [` (data ${name} (i32.const ${from}) "${[...b].map(x => '\\' + x.toString(16).padStart(2, '0')).join('')}")`] : [];
      for (const f of stays) if (funcs.get(f).some(l => new RegExp(`(i32\\.const |offset=)${start}\\b`).test(l))) throw Error(`${f} stays and reads ${start}, which moves`);
      first[i] = [...one(m[1], m[2], all.subarray(0, at)), ...one(m[1] + '.after', start + bytes.length, all.subarray(end))].join('\n'); moved.push(...one(`$moved${moved.length}`, start, bytes)); found++;
    }
    if (found !== 1) throw Error(`one of DATA is in the core ${found} times`);
  }
 first[table] = ` (table ${name} ${+size + stubs.length} funcref)`;
  const imports = first.filter(l => /^ \(import /.test(l)), globals = first.filter(l => /^ \(global /.test(l)), last = first.findLastIndex(l => /^ \(import /.test(l)), end = first.findLastIndex(l => l === ')');
  const numbered = [...wanted].map((f, i) => [f, `f${i}`]);
  const importOf = new Map(imports.map(l => [/\(func (\S+)/.exec(l)[1].replace(/\)$/, ''), l]));
  first.splice(end, 0, ...[...stays].map(f => funcs.get(f).join('\n')), ...stubs.map(stub), ` (export "${key}" (global $whole))`,
    ...numbered.filter(([f]) => !importOf.has(f)).map(([f, n]) => ` (export "${n}" (func ${f}))`), ...globals.map((g, i) => ` (export "g${i}" (global ${/^ \(global (\S+)/.exec(g)[1]}))`));
  first.splice(last + 1, 0, ' (import "host" "rest" (func $rest))', ' (global $whole (mut i32) (i32.const 0))');

  const sign = f => funcs.get(f)[0].replace(/^ \(func \S+/, '').replace(/\(param \S+ (\w+)\)/g, '(param $1)').replace(/\)$/, m => depth(funcs.get(f)[0]) === 0 ? '' : m);
  const second = ['(module', ...rest.filter(l => /^ \(type /.test(l)), ' (type $none (func))',
    ...numbered.map(([f, n]) => importOf.get(f) ?? ` (import "core" "${n}" (func ${f}${sign(f)}))`),
    ` (import "core" "memory" (memory ${/^ \(memory (\S+)/m.exec(rest.find(l => /^ \(memory /.test(l)))[1]} 0))`, ` (import "core" "__indirect_function_table" (table ${name} 0 funcref))`,
    ` (import "core" "${key}" (global $whole (mut i32)))`,
    ...globals.map((g, i) => { const m = /^ \(global (\S+) (\(mut \w+\)|\w+)/.exec(g); return ` (import "core" "g${i}" (global ${m[1]} ${m[2]}))`; }),
    ` (elem (i32.const ${size}) ${stubs.join(' ')})`, ...moved, ' (start $here)', ' (func $here (global.set $whole (i32.const 1)))', ...moves.map(f => funcs.get(f).join('\n')), ')'];
  return { first: first.join('\n'), second: second.join('\n'), stubs };
}
/** The bytes of a text in quotes. */
const unquoted = s => { const out = []; for (let i = 0; i < s.length; i++) { if (s[i] !== '\\') out.push(s.charCodeAt(i)); else if (/^[0-9a-f]{2}/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else out.push({ t: 9, n: 10, r: 13, '"': 34, '\'': 39, '\\': 92 }[s[++i]]); } return Buffer.from(out); };
const depth = l => { let n = 0; for (const c of l.replace(/"(?:[^"\\]|\\.)*"/g, '')) n += c === '(' ? 1 : c === ')' ? -1 : 0; return n; };

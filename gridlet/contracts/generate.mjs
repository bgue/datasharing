// Prints the C1 types for one language: node contracts/generate.mjs ts | rust
import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync(new URL('c1-types.json', import.meta.url))); delete C.$note;
const words = t => /^'/.test(t.replace('|null', '')) ? t.split('|').filter(w => w !== 'null').map(w => w.slice(1, -1)) : null;
const pascal = s => s.replace(/(^|_)(\w)/g, (_, a, b) => b.toUpperCase());
const NUM = { u32: 'number', i32: 'number', u16: 'number', number: 'number', string: 'string', boolean: 'boolean', any: 'unknown' };
const ts = t => t.split('|').map(p => { const m = /^map<(.+)>$/.exec(p); if (m) return `Record<string, ${ts(m[1])}>`; const b = p.replace(/(\[\])+$/, ''); return (NUM[b] ?? b) + p.slice(b.length); }).join(' | ');
const tsBody = o => Object.entries(o).map(([k, t]) => `${k}: ${ts(t)}`).join('; ');
function typescript() {
  let s = '// Generated from contracts/c1-types.json. Do not edit.\n';
  for (const [n, d] of Object.entries(C)) s += typeof d === 'string' ? `export type ${n} = ${ts(d)};\n` : d.$tag ? `export type ${n} =\n${Object.entries(d).filter(([k]) => k !== '$tag').map(([k, o]) => `  | { ${[`${d.$tag}: '${k}'`, tsBody(o)].filter(Boolean).join('; ')} }`).join('\n')};\n` : `export interface ${n} { ${tsBody(d)} }\n`;
  return s;
}
const R = { u32: 'u32', i32: 'i32', u16: 'u16', number: 'f64', string: 'String', boolean: 'bool', any: 'Any' };
function rust() {
  let s = '// Generated from contracts/c1-types.json. Do not edit.\nuse crate::json::{Any, Json, Named, Tape, Writer};\n\n', extra = '';
  const DER = '#[derive(Clone, Debug, PartialEq)]\n', all = [];
  const json = (n, read, write) => { all.push(n); return `impl Json for ${n} {\n  fn read(t: &Tape, n: u32) -> Self { ${read} }\n  fn write(&self, w: &mut Writer) { ${write} }\n}\n`; };
  const list = ws => `[${ws.map(w => `"${w}"`).join(', ')}]`;
  const en = (n, ws) => { const vs = ws.map(w => pascal(w).replace(/[^A-Za-z0-9]/g, '_').replace(/^(\d)/, 'V$1'));
    return `${DER.replace('Clone', 'Clone, Copy')}pub enum ${n} { ${vs.join(', ')} }\nimpl ${n} { const WORDS: &'static [&'static str] = &${list(ws)}; }\n`
      + json(n, `[${vs.map(v => `${n}::${v}`).join(', ')}][t.choice(n, Self::WORDS)]`, 'w.text(Self::WORDS[*self as usize])'); };
  const rs = (t, hint) => { const nul = t.endsWith('|null'); if (nul) t = t.slice(0, -5); let r; const ws = words(t); if (ws) { extra += en(hint, ws); r = hint; } else if (t.endsWith('[]')) r = `Vec<${rs(t.slice(0, -2), hint)}>`; else if (/^map</.test(t)) r = `Named<${rs(t.slice(4, -1), hint)}>`; else r = R[t] ?? t; return nul ? `Option<${r}>` : r; };
  // Each field: its name in JSON and in Rust, its type, whether it may be left out, and whether it may also be null.
  const fields = (o, hint) => Object.entries(o).map(([k, t]) => { const opt = k.endsWith('?'), name = opt ? k.slice(0, -1) : k; return { name, id: ['do', 'in', 'type', 'move'].includes(name) ? 'r#' + name : name, type: rs(t, hint + pascal(name)), opt, twice: opt && t.endsWith('|null') }; });
  const body = (fs, pub) => fs.map(f => `${pub}${f.id}: ${f.opt ? `Option<${f.type}>` : f.type}`).join(', ');
  const make = (n, fs) => (fs.length ? `let f = t.fields(n, ${list(fs.map(f => f.name))}); ` : '') + `${n} { ${fs.map((f, i) => `${f.id}: ${f.twice ? 't.twice' : 't.get'}(f[${i}])`).join(', ')} }`;
  const put = (fs, self) => fs.map(f => `w.${f.opt ? 'maybe' : 'put'}("${f.name}", ${self ? '&self.' : ''}${f.id}); `).join('');
  for (const [n, d] of Object.entries(C)) { const ws = typeof d === 'string' && words(d);
    if (ws) s += en(n, ws);
    else if (typeof d === 'string') s += `pub type ${n} = ${rs(d, n)};\n`;
    else if (d.$tag) {
      const vs = Object.entries(d).filter(([k]) => k !== '$tag').map(([k, o]) => ({ k, id: pascal(k), fs: fields(o, n + pascal(k)) }));
      s += `${DER}pub enum ${n} {\n${vs.map(v => `  ${v.id} { ${body(v.fs, '')} },`).join('\n')}\n}\n`
        + json(n, `match t.tag(n, "${d.$tag}", &${list(vs.map(v => v.k))}) {\n${vs.map((v, i) => `    ${i === vs.length - 1 ? '_' : i} => { ${make(`${n}::${v.id}`, v.fs)} }`).join('\n')}\n  }`,
          `match self {\n${vs.map(v => `    ${n}::${v.id} { ${v.fs.map(f => f.id).join(', ')} } => { w.open("${d.$tag}", "${v.k}"); ${put(v.fs, false)}}`).join('\n')}\n  } w.close() `.trimEnd());
    } else { const fs = fields(d, n); s += `${DER}pub struct ${n} { ${body(fs, 'pub ')} }\n` + json(n, make(n, fs), `w.open("", ""); ${put(fs, true)}w.close()`); }
  }
  return `${s}${extra}#[cfg(not(target_arch = "wasm32"))]\ncrate::json::for_tests!(${all.join(' ')});\n`;
}
const which = process.argv[2]; if (!['ts', 'rust'].includes(which)) { console.error('Say ts or rust'); process.exit(1); }
process.stdout.write(which === 'ts' ? typescript() : rust());

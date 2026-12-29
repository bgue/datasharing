// Prints the C1 types for one language: node contracts/generate.mjs ts | rust
import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync(new URL('c1-types.json', import.meta.url))); delete C.$note;
const words = t => /^'/.test(t.replace('|null', '')) ? t.split('|').filter(w => w !== 'null').map(w => w.slice(1, -1)) : null;
const pascal = s => s.replace(/(^|_)(\w)/g, (_, a, b) => b.toUpperCase());
const NUM = { u32: 'number', u16: 'number', number: 'number', string: 'string', boolean: 'boolean', any: 'unknown' };
const ts = t => t.split('|').map(p => { const m = /^map<(.+)>$/.exec(p); if (m) return `Record<string, ${ts(m[1])}>`; const b = p.replace(/(\[\])+$/, ''); return (NUM[b] ?? b) + p.slice(b.length); }).join(' | ');
const tsBody = o => Object.entries(o).map(([k, t]) => `${k}: ${ts(t)}`).join('; ');
function typescript() {
  let s = '// Generated from contracts/c1-types.json. Do not edit.\n';
  for (const [n, d] of Object.entries(C)) s += typeof d === 'string' ? `export type ${n} = ${ts(d)};\n` : d.$tag ? `export type ${n} =\n${Object.entries(d).filter(([k]) => k !== '$tag').map(([k, o]) => `  | { ${[`${d.$tag}: '${k}'`, tsBody(o)].filter(Boolean).join('; ')} }`).join('\n')};\n` : `export interface ${n} { ${tsBody(d)} }\n`;
  return s;
}
const R = { u32: 'u32', u16: 'u16', number: 'f64', string: 'String', boolean: 'bool', any: 'serde_json::Value' };
function rust() {
  let s = '// Generated from contracts/c1-types.json. Do not edit.\n#![allow(non_snake_case)]\nuse serde::{Deserialize, Serialize};\nuse std::collections::BTreeMap;\n\n// A field that may be left out, null, or set.\nfn twice<\'de, T: Deserialize<\'de>, D: serde::Deserializer<\'de>>(d: D) -> Result<Option<Option<T>>, D::Error> { Option::<T>::deserialize(d).map(Some) }\n\n', extra = '';
  const DER = '#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]\n';
  const en = (n, ws) => `${DER.replace('Clone', 'Clone, Copy')}pub enum ${n} { ${ws.map(w => `#[serde(rename = "${w}")] ${pascal(w).replace(/[^A-Za-z0-9]/g, '_').replace(/^(\d)/, 'V$1')}`).join(', ')} }\n`;
  const rs = (t, hint) => { const nul = t.endsWith('|null'); if (nul) t = t.slice(0, -5); let r; const ws = words(t); if (ws) { extra += en(hint, ws); r = hint; } else if (t.endsWith('[]')) r = `Vec<${rs(t.slice(0, -2), hint)}>`; else if (/^map</.test(t)) r = `BTreeMap<String, ${rs(t.slice(4, -1), hint)}>`; else r = R[t] ?? t; return nul ? `Option<${r}>` : r; };
  const body = (o, hint, pub) => Object.entries(o).map(([k, t]) => { const opt = k.endsWith('?'), name = opt ? k.slice(0, -1) : k; const r = rs(t, hint + pascal(name)), at = []; if (opt) at.push('default', 'skip_serializing_if = "Option::is_none"'); if (opt && t.endsWith('|null')) at.push('deserialize_with = "twice"'); return `${at.length ? `#[serde(${at.join(', ')})] ` : ''}${pub}${['do', 'in', 'type', 'move'].includes(name) ? 'r#' + name : name}: ${opt ? `Option<${r}>` : r}`; }).join(', ');
  for (const [n, d] of Object.entries(C)) { const ws = typeof d === 'string' && words(d);
    s += ws ? en(n, ws) : typeof d === 'string' ? `pub type ${n} = ${rs(d, n)};\n` : d.$tag ? `${DER}#[serde(tag = "${d.$tag}")]\npub enum ${n} {\n${Object.entries(d).filter(([k]) => k !== '$tag').map(([k, o]) => `  #[serde(rename = "${k}")] ${pascal(k)} { ${body(o, n + pascal(k), '')} },`).join('\n')}\n}\n` : `${DER}pub struct ${n} { ${body(d, n, 'pub ')} }\n`; }
  return s + extra;
}
const which = process.argv[2]; if (!['ts', 'rust'].includes(which)) { console.error('Say ts or rust'); process.exit(1); }
process.stdout.write(which === 'ts' ? typescript() : rust());

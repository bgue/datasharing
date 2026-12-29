// Makes the compiled core smaller, and translates it to JavaScript for browsers without WebAssembly. Used by build.mjs and
// the tests.
// binaryen's wasm2js does the work. What it gets wrong or slow for us is put right before and after; each step
// stops the build if it no longer finds what it should change.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { transform } from 'esbuild';
import { split } from './split-core.mjs';

const tools = join(dirname(createRequire(import.meta.url).resolve('binaryen')), 'bin');
const start = (tool, ...args) => promisify(execFile)(process.execPath, [join(tools, tool), ...args], { maxBuffer: 1 << 26 });
const run = (tool, ...args) => start(tool, '--all-features', ...args);

/** What the Rust compiler uses, and so what browsers must have already. The core must not come to need more. */
const FEATURES = ['--mvp-features', ...['mutable-globals', 'sign-ext', 'nontrapping-float-to-int', 'bulk-memory', 'reference-types', 'multivalue'].map(f => `--enable-${f}`)];
/** The same core, a tenth smaller: whole, and cut in two as split-core.mjs says. Nothing is moved into its callers, as that makes it larger to download. */
async function pack(wasm) {
  const dir = await mkdtemp(join(tmpdir(), 'gridlet-'));
  try {
    const file = n => join(dir, n), from = file('core.wasm'), to = file('packed.wasm'), as = async (name, wat) => {
      await writeFile(file(name + '.wat'), wat); await start('wasm-as', ...FEATURES, file(name + '.wat'), '-o', file(name + '.wasm'));
      await start('wasm-opt', ...FEATURES, '--remove-unused-module-elements', '--reorder-functions', '--strip-debug', file(name + '.wasm'), '-o', to); return readFile(to);
    };
    await writeFile(from, wasm);
    await start('wasm-opt', ...FEATURES, '-O2', '-s', '1', '-ocimfs', '0', '-aimfs', '0', '-fimfs', '0', '-g', from, '-o', to);
    await start('wasm-dis', ...FEATURES, to, '-o', file('all.wat'));
    const all = await readFile(file('all.wat'), 'utf8'), { first, second } = split(all);
    return { whole: await as('whole', all), core: await as('first', first), scripts: await as('second', second) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/*
 * wasm2js treats the conversions that stop at the largest integer (Rust's `as`) like those that are undefined there, so
 * 3e9 would become a negative number. These say it in full. What is left for wasm2js is in range.
 */
const INT = { i32: { s: ['-2147483649', '2147483648', '-2147483648', '2147483647'], u: ['4294967296', '-1'] }, i64: { s: ['-9223372036854777856', '9223372036854775808', '-9223372036854775808', '9223372036854775807'], u: ['18446744073709551616', '-1'] } };
const saturating = (int, from, sign) => {
  const x = from === 'f32' ? '(f64.promote_f32 (local.get 0))' : '(local.get 0)', name = `$sat_${int}_${from}_${sign}`, n = INT[int][sign];
  const give = (test, then) => `(if ${test} (then (return ${then})))`, cut = `(${int}.trunc_f64_${sign} ${x})`;
  return `(func ${name} (param ${from}) (result ${int}) ${sign === 's'
    ? give(`(f64.ne ${x} ${x})`, `(${int}.const 0)`) + give(`(f64.le ${x} (f64.const ${n[0]}))`, `(${int}.const ${n[2]})`) + give(`(f64.ge ${x} (f64.const ${n[1]}))`, `(${int}.const ${n[3]})`)
    : give(`(i32.eqz (f64.ge ${x} (f64.const 1)))`, `(${int}.const 0)`) + give(`(f64.ge ${x} (f64.const ${n[0]}))`, `(${int}.const ${n[1]})`)} ${cut})`;
};

/** On the text form, one instruction to a line. */
function before(wat) {
  const used = new Set();
  if (/\(f32\.convert_i64/.test(wat)) throw Error('the core turns an i64 into an f32, which wasm2js rounds twice');
  wat = wat.replace(/\((i32|i64)\.trunc_sat_(f32|f64)_([su])\b/g, (_, ...how) => { const name = how.slice(0, 3).join('_'); used.add(name); return `(call $sat_${name}`; });
  // A copy of 8 bytes must not pass through a JavaScript number: some engines give every not-a-number the same bits, and
  // a problem's payload can look like one.
  const lines = wat.split('\n'), depth = l => l.length - l.trimStart().length;
  for (let i = 0; i < lines.length; i++) {
    if (!/^ *\(f64\.store\b/.test(lines[i])) continue;
    const d = depth(lines[i]);
    let k = i + 1;
    while (depth(lines[k]) > d && !(depth(lines[k]) === d + 1 && /^ *\(f64\.load\b/.test(lines[k]))) k++;
    if (depth(lines[k]) === d + 1) for (const l of [i, k]) lines[l] = lines[l].replace('(f64.', '(i64.');
  }
  wat = lines.join('\n');
  const end = wat.lastIndexOf(')');
  return wat.slice(0, end) + [...used].map(u => saturating(...u.split('_'))).join('\n') + ')\n';
}

/**
 * Growing copies all of it, and the core asks for 64 KB at a time. So there is room to spare, as much again up to
 * 64 MB. It stops at 2 GB, since wasm2js takes higher addresses for negative ones and would lose what is written there.
 */
const GROW = `function __wasm_memory_grow(more) {
  more = more >>> 0;
  var old = pages, wanted = old + more;
  if (wanted > 32767) return -1;
  if (wanted * 65536 > buffer.byteLength) {
   var made;
   try { made = new ArrayBuffer(Math.min(32767, wanted + Math.min(wanted, 1024)) * 65536); } catch (e) {
    try { made = new ArrayBuffer(wanted * 65536); } catch (e) { return -1; }
   }
   HEAPU8 = new Uint8Array(made);
   HEAPU8.set(new Uint8Array(buffer));
   buffer = made;
   HEAP8 = new Int8Array(made); HEAP16 = new Int16Array(made); HEAP32 = new Int32Array(made);
   HEAPU16 = new Uint16Array(made); HEAPU32 = new Uint32Array(made); HEAPF32 = new Float32Array(made); HEAPF64 = new Float64Array(made);
   bufferView = HEAPU8;
  }
  pages = wanted;
  return old;
 }`;

/** On what wasm2js wrote: makes it a function from the imports to the exports. */
function after(js) {
  const change = (what, to) => { if (!what.test(js)) throw Error(`wasm2js writes something else than ${what}`); js = js.replace(what, () => to); };
  js = js.replace(/^import \* as .*$/gm, '');
  change(/\nvar retasmFunc = [\s\S]*$/, '\n');
  if (/__wasm_memory_grow/.test(js)) {
    change(/function __wasm_memory_size\(\) \{\s*return buffer\.byteLength >> 16;\s*\}/, 'var pages = buffer.byteLength >>> 16;\n function __wasm_memory_size() { return pages; }');
    change(/function __wasm_memory_grow\(pagesToAdd\) \{[\s\S]*?return -1;\s*\}/, GROW);
  }
  // All of it goes inside, as wasm2js keeps some of what belongs to one core outside its function.
  return `export default imports => {\n${js}\nreturn asmFunc(imports);\n};\n`;
}

/** The module as JavaScript text: `export default (imports) => exports`. */
export async function translate(wasm, { level = '-O2', minify = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gridlet-'));
  try {
    const file = n => join(dir, n);
    await writeFile(file('core.wasm'), wasm);
    await run('wasm-dis', file('core.wasm'), '-o', file('core.wat'));
    await writeFile(file('core.wat'), before(await readFile(file('core.wat'), 'utf8')));
    await run('wasm2js', file('core.wat'), level, '-o', file('core.js'));
    const js = after(await readFile(file('core.js'), 'utf8'));
    return minify ? (await transform(js, { minify: true, format: 'esm', target: 'es2022', legalComments: 'none' })).code : js;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Results are kept beside the installed packages, since a core takes about a minute. */
async function kept(wasm, end, make) {
  const hash = createHash('sha256').update(wasm); for (const f of ['build-core-js.mjs', 'split-core.mjs']) hash.update(await readFile(fileURLToPath(new URL(f, import.meta.url))));
  const dir = fileURLToPath(new URL('node_modules/.cache/gridlet/', import.meta.url)), kept = `${dir}${hash.digest('hex').slice(0, 20)}${end}`;
  try { return await readFile(kept); } catch { /* not yet */ }
  const made = await make();
  await mkdir(dir, { recursive: true });
  await writeFile(`${kept}.${process.pid}`, made);
  await rename(`${kept}.${process.pid}`, kept); // two at once must not read half of it
  return Buffer.from(made);
}
/** As `translate`, but kept. */
export const translated = async wasm => String(await kept(wasm, '.js', () => translate(wasm)));
/** What ships: `core` and `scripts`, and both in one as `whole`, for `translated`. */
export async function shipped(wasm) {
  let parts; const part = n => kept(wasm, `.${n}.wasm`, async () => (await (parts ??= pack(wasm)))[n]);
  return { whole: await part('whole'), core: await part('core'), scripts: await part('scripts') };
}

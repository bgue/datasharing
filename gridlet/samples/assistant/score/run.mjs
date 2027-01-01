// How often is a model right? node score/run.mjs model.gguf [--free] [--unseen] [--part 1/5]
// Every fifth request (--part 1/5) was used to write what models are taught. --unseen leaves those out: that is the honest score.
// --free: without the grammar. `check` in place of a model tries the reference scripts.
// The model runs here, through node-llama-cpp, because that is quicker than a browser without a graphics card. Everything else is as in the sample.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { serve } from '../serve.mjs';
import { BOOKS, REQUESTS } from './requests.mjs';
const need = createRequire(process.env.MODEL_TOOLS ?? import.meta.url), { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url)('playwright');
const file = process.argv[2], free = process.argv.includes('--free'), at = process.argv.indexOf('--part'), [part, parts] = at > 0 ? process.argv[at + 1].split('/').map(Number) : [1, 1], unseen = process.argv.includes('--unseen');
const site = await serve(), browser = await chromium.launch(), page = await browser.newPage(); await page.goto(site.url + '/blank.html');

const LONGEST = +(process.env.LONGEST ?? 60) * 1000; // for one answer. Slower counts as wrong
let write = null;
if (file && file !== 'check') {
  const L = await import(pathToFileURL(need.resolve('node-llama-cpp'))), llama = await L.getLlama({ gpu: false, logLevel: L.LlamaLogLevel.error }), model = await llama.loadModel({ modelPath: file }), context = await model.createContext({ contextSize: 4096, threads: +(process.env.THREADS ?? 4) }), sequence = context.getSequence();
  const grammars = new Map();
  write = async (messages, grammar) => {
    let g; if (grammar) { if (!grammars.has(grammar)) grammars.set(grammar, await llama.createGrammar({ grammar })); g = new L.LlamaGrammarEvaluationState({ model, grammar: grammars.get(grammar) }); }
    const text = messages.map(m => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join('') + '<|im_start|>assistant\n', tokens = model.tokenize(text, true), end = model.tokenize('<|im_end|>', true)[0];
    // What is the same as last time needn't be read again.
    const same = await sequence.adaptStateToTokens(tokens, false).then(() => sequence.nextTokenIndex); const out = [], stop = Date.now() + LONGEST;
    for await (const t of sequence.evaluate(tokens.slice(Math.min(same, tokens.length - 1)), { temperature: 0, ...(g ? { grammarEvaluationState: g } : {}) })) { if (t === end || model.isEogToken(t) || out.push(t) > 400 || Date.now() > stop) break; }
    return model.detokenize(out);
  };
}
await page.exposeFunction('modelWrites', (messages, grammar) => write(messages, free ? null : grammar));
await page.evaluate(async ([BOOKS]) => {
  const A = await import('./assistant.js'), { createGridlet } = await import('./gridlet/gridlet.js'); globalThis.A = A; globalThis.books = {};
  for (const [id, sheets] of Object.entries(BOOKS)) {
    const g = await createGridlet(document.createElement('div'), { assetBase: './gridlet/', view: null }); const ops = [];
    Object.entries(sheets).forEach(([name, [head, ...rows]], n) => {
      const sheet = `s${n + 1}`; if (n) ops.push({ op: 'sheet', do: 'add', id: sheet, name, to: n }); else ops.push({ op: 'name', target: { target: 'sheet', sheet }, to: name });
      head.forEach((to, column) => ops.push({ op: 'name', target: { target: 'column', sheet, column }, to }));
      ops.push({ op: 'set', at: { sheet, row: 0, col: 0, rows: rows.length, cols: head.length }, cells: rows.map(r => r.map(v => v === '' ? { t: 'blank' } : { t: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : 'text', v })) });
    });
    await g.apply({ ops }); books[id] = await g.save(); await g.destroy();
  }
}, [BOOKS]);
const results = [], started = Date.now();
for (const [i, r] of REQUESTS.entries()) {
  if (i % parts !== part - 1 || unseen && i % 5 === 0) continue;
  const t = Date.now(), got = await page.evaluate(async ([book, ask, script, mine]) => {
    const want = await A.tryOut(books[book], script, './gridlet/'); if (want.wrong) return { bad: want.wrong };
    if (!mine) return { ok: true, want };
    const got = await A.draft(books[book], ask, { write: (m, { grammar }) => modelWrites(m, grammar) }); return { ...got, want };
  }, [r.book, r.ask, r.script, !!write]).catch(e => ({ wrong: 'threw: ' + e.message.slice(0, 200) }));
  // Money in a computer: a hair's breadth doesn't count.
  const near = x => JSON.stringify(x?.map(s => s.rows.map(l => l.map(v => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v === '' ? null : v)))), said = (got.said ?? []).join('\n'), heard = (got.want?.said ?? []).join('\n');
  const has = (text, s) => s instanceof RegExp ? s.test(text) : text.toLowerCase().includes(s.toLowerCase()), only = r.says.length && !/^tell "I can't"$/.test(r.script) ? said.length < 120 : true;
  if (!write && r.says.some(s => !has(heard, s))) got.bad = `says ${heard}`;
  const ok = !got.bad && !got.wrong && (!write || near(got.after) === near(got.want.after) && r.says.every(s => has(said, s)) && only);
  results.push({ ...r, says: r.says.map(String), ok, script: r.script, got: got.script, said: got.said, wrong: got.wrong ?? got.bad, changes: got.changes?.length, ms: Date.now() - t });
  if (process.env.SHOW) console.log(ok ? 'right' : 'wrong', Date.now() - t, r.ask);
  if (got.bad) console.log('REFERENCE', r.ask, got.bad);
}
const right = results.filter(r => r.ok).length, kind = r => r.wrong ? 'can\'t run' : r.changes ? 'wrong change' : 'wrong or no answer', by = {}; for (const r of results) if (!r.ok) by[kind(r)] = (by[kind(r)] ?? 0) + 1;
console.log(`${Math.round(right / results.length * 100)} out of 100 right (${right} of ${results.length} asked)`, by, `${Math.round((Date.now() - started) / results.length)} ms each`);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
await browser.close(); site.close(); process.exit(0);

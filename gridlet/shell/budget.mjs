// Fails if what people download has grown past its limit. Run after build.mjs: node budget.mjs
import { readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';

const kb = files => files.reduce((n, f) => { const b = readFileSync(new URL('dist/' + f, import.meta.url)); return n + brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length; }, 0) / 1024;
// `goal` is the budget in docs/SPEC.md, section 11. Until it is met, `limit` keeps things from growing. Lower it whenever something gets smaller.
const budgets = [
  { what: 'everyone downloads', files: ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.wasm'], limit: 300, goal: 300 },
  { what: 'sheets with scripts or questions, besides', files: ['gridlet_scripts.wasm'], limit: 67 },
  { what: 'the script editor and dialog builder', files: ['gridlet-writer.js'], limit: 10 },
  { what: 'opening and saving files', files: ['gridlet-files.js'], limit: 11 },
  { what: 'the excel extension', files: ['gridlet-excel.js'], limit: 20 },
  { what: 'the forms extension', files: ['gridlet-forms.js'], limit: 15 },
  { what: 'the questions extension', files: ['gridlet-questions.js'], limit: 3 },
];
for (const { what, files, limit, goal } of budgets) {
  const now = kb(files), over = now > limit;
  console.log(`${over ? 'TOO BIG' : 'fine   '}  ${now.toFixed(1).padStart(6)} KB of ${limit}  ${what}${goal && now > goal ? `, ${(now - goal).toFixed(1)} KB over the goal of ${goal}` : ''}`);
  if (over) process.exitCode = 1;
}

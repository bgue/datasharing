// Says what people download, and warns where it has grown past its limit. It never fails: a limit is a reason to look, not
// to stop. `--strict` makes it fail. Run after build.mjs: node budget.mjs
import { readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';

const kb = files => files.reduce((n, f) => { const b = readFileSync(new URL('dist/' + f, import.meta.url)); return n + brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length; }, 0) / 1024;
// `limit` is what we aim to stay under; docs/SPEC.md, section 11. Lower it whenever something gets clearly smaller.
const budgets = [
  { what: 'everyone downloads', files: ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.wasm'], limit: 270 },
  { what: 'sheets with scripts or questions, besides', files: ['gridlet_scripts.wasm', 'gridlet-windows.js'], limit: 95 },
  { what: 'the script editor and dialog builder', files: ['gridlet-writer.js'], limit: 10 },
  { what: 'the search window', files: ['gridlet-search.js'], limit: 5 },
  { what: 'opening and saving files', files: ['gridlet-files.js'], limit: 11 },
  { what: 'the excel extension', files: ['gridlet-excel.js'], limit: 20 },
  { what: 'the forms extension', files: ['gridlet-forms.js'], limit: 21 },
  { what: 'the questions extension', files: ['gridlet-questions.js'], limit: 3 },
  { what: 'the SurveyJS extension', files: ['gridlet-survey.js'], limit: 12 },
  { what: 'columns beside the sheet', files: ['gridlet-beside.js'], limit: 6 },
  { what: 'a tiny grid, before anything is worked out', files: ['gridlet-tiny.js'], limit: 9 },
  { what: 'the ready-made sheets', files: ['gridlet-starters.js'], limit: 6 },
];
for (const { what, files, limit } of budgets) {
  const now = kb(files), over = now > limit, line = `${now.toFixed(1).padStart(6)} KB of ${limit}  ${what}${over ? `: ${(now - limit).toFixed(1)} KB over` : ''}`;
  console.log(`${over ? 'LOOK' : 'fine'}  ${line}`);
  if (over && process.env.GITHUB_ACTIONS) console.log(`::warning title=Size::${line.trim()}`);
  if (over && process.argv.includes('--strict')) process.exitCode = 1;
}

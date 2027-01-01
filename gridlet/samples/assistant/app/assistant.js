// From a sentence to a script that has been tried out. Nothing here touches the sheet on the screen.
import { createGridlet } from './gridlet/gridlet.js';
import { grammar, place, teach } from './teach.js';

/** The sheets as a model needs them: names, and the first rows. `book`: what grid.save() gives. */
async function look(grid, book) {
  const sheets = [];
  for (const s of book.sheets) {
    const columns = s.columns.filter(c => c.name).map(c => c.name); if (!columns.length) continue;
    const lists = await Promise.all(columns.map(c => grid.read(`${s.name.match(/^\w+$/) ? s.name : `'${s.name.replace(/'/g, "''")}'`}!${place(c)}`)));
    let count = Math.max(0, ...lists.map(l => l.length)); while (count && lists.every(l => (l[count - 1] ?? null) === null)) count--;
    sheets.push({ name: s.name, columns, count, rows: Array.from({ length: count }, (_, i) => lists.map(l => l[i] ?? null)) });
  }
  return sheets;
}
const same = (a, b) => a === b || a instanceof Date && b instanceof Date && +a === +b;

/** Runs a script on a copy, and says what came of it: { said, before, after, changes }, or { wrong } with a sentence. */
export async function tryOut(book, script, assetBase) {
  const copy = await createGridlet(document.createElement('div'), { assetBase, view: null, book, trusted: false });
  try {
    const before = await look(copy, book), named = new Map(before.map(s => [s.name, s.columns])), elsewhere = [];
    // A model may also write to a column without a name, which the preview doesn't show. Then it has to say so.
    copy.on('change', e => { if (!e.cells) elsewhere.push('many cells'); else for (const c of e.cells) if (!named.get(c.sheet)?.includes(c.column)) elsewhere.push(`${c.sheet}, column ${c.column}`); });
    let said, tx; try { ({ said, tx } = await copy.run(script)); } catch (e) { return { wrong: e.message }; }
    const after = await look(copy, await copy.save()), changes = after.map((s, i) => compare(before[i], s)).filter(Boolean);
    return { said, before, after, changes, elsewhere: [...new Set(elsewhere)], any: tx !== undefined };
  } finally { await copy.destroy(); }
}

/** What is different in a sheet: { sheet, columns, added, removed, moved, cells: [{ row, column, from, to }] }. Nothing if all is the same. */
function compare(was, is) {
  const key = r => JSON.stringify(r), left = new Map(); for (const r of is.rows) left.set(key(r), (left.get(key(r)) ?? 0) + 1);
  const removed = was.rows.filter(r => { const n = left.get(key(r)); if (n) left.set(key(r), n - 1); return !n; }), fresh = []; for (const r of [...is.rows].reverse()) { const n = left.get(key(r)); if (n) { left.set(key(r), n - 1); fresh.unshift(r); } }
  const out = { sheet: is.name, columns: is.columns, rows: is.rows, added: [], removed: [], moved: false, cells: [] };
  if (!removed.length && !fresh.length) return was.rows.some((r, i) => key(r) !== key(is.rows[i])) ? { ...out, moved: true } : null;
  const kept = was.rows.filter(r => !removed.includes(r)), stays = is.rows.filter(r => !fresh.includes(r)), moved = kept.some((r, i) => key(r) !== key(stays[i]));
  if (!fresh.length) return { ...out, removed, moved };
  if (!removed.length) return { ...out, added: fresh, moved };
  // Cells of rows that are still in their places.
  if (was.count <= is.count) { is.rows.forEach((r, row) => { const old = was.rows[row]; if (!old) out.added.push(r); else r.forEach((v, c) => { if (!same(v, old[c])) out.cells.push({ row, column: c, from: old[c], to: v }); }); }); return out; }
  return { ...out, added: fresh, removed, moved };
}

/** What came back, without the fences that some models put around it. */
export const plain = text => { const t = text.replace(/<think>[\s\S]*?<\/think>/g, ''); return (/```[\w-]*\n([\s\S]*?)```/.exec(t)?.[1] ?? t).replace(/\r/g, '').trim(); };

/**
 * Asks a model for a script and tries it out. If it can't be run, the model hears why and has one more go.
 * `strict: false` leaves the grammar out, to see what it is worth.
 */
export async function draft(book, request, model, { assetBase = './gridlet/', signal, strict = true, tries = 2 } = {}) {
  const copy = await createGridlet(document.createElement('div'), { assetBase, view: null, book, trusted: false }), sheets = await look(copy, book).finally(() => copy.destroy());
  if (!sheets.length) throw Error('Give the columns names first. The assistant finds its way by them.');
  const messages = [{ role: 'system', content: teach(sheets) }, { role: 'user', content: `Request: ${request}` }]; let script = '', result;
  for (let i = 0; i < tries; i++) {
    script = plain(await model.write(messages, { signal, ...(strict ? { grammar: grammar(sheets) } : {}) })); signal?.throwIfAborted();
    result = script ? await tryOut(book, script, assetBase) : { wrong: 'It wrote nothing.' }; if (!result.wrong) break;
    messages.push({ role: 'assistant', content: script }, { role: 'user', content: `That doesn't run. ${result.wrong}\nWrite the whole script again, put right.` });
  }
  return { script, ...result };
}

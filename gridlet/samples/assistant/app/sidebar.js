// The page: a sheet, and an assistant beside it. Gridlet knows nothing of AI. All it is asked for here is save(), run() and undo().
import { createGridlet } from './gridlet/gridlet.js';
import { draft, tryOut } from './assistant.js';
import { claude, here, MODELS, service } from './models.js';

const $ = id => document.getElementById(id), make = (tag, cls = '', text, more = {}) => Object.assign(document.createElement(tag), { className: cls, ...(text === undefined ? {} : { textContent: text }), ...more });
const assetBase = './gridlet/', grid = await createGridlet($('sheet'), { assetBase, keep: 'assistant-sample', scripts: true, style: 'professional', book: [
  { item: 'Tea', kind: 'drink', price: 2, quantity: 12 }, { item: 'Cake', kind: 'food', price: 3.5, quantity: 4 }, { item: 'Juice', kind: 'drink', price: 1.25, quantity: 0 },
  { item: 'Bread', kind: 'food', price: 2.8, quantity: 20 }, { item: 'Water', kind: 'drink', price: 1, quantity: 45 }, { item: 'Soup', kind: 'food', price: 4.5, quantity: 7 }] });
let now = null, changed = 0, others = 0, mine = ''; // mine: the change that the assistant made last
grid.on('change', e => { changed++; if (e.tx !== mine || e.by === 'undo') others++; });

// ---- who answers

const kept = JSON.parse(localStorage.getItem('assistant-prefs') ?? '{}'), onClaude = !!self.claude, canRun = !onClaude && !!navigator.gpu;
const CHOICES = [
  ...(onClaude ? [{ id: 'claude', name: 'Claude', note: 'Uses your Claude account. Your request, the columns\' names and the first three rows of each sheet go to Claude.' }] : []),
  ...MODELS.map(m => ({ id: m.id, name: `${m.name}, in this browser`, note: `${m.note}. Downloads once and needs about ${m.memory} GB of graphics memory. Nothing leaves this device.`, off: onClaude ? 'Not inside claude.ai, where a page can\'t download models.' : canRun ? '' : 'This browser can\'t run models itself.', here: true })),
  { id: 'service', name: 'My own service', note: 'Any that speaks as OpenAI\'s does, such as Ollama on your own computer.', off: onClaude ? 'Not inside claude.ai, where a page can\'t reach other sites.' : '' },
];
let choice = CHOICES.find(c => c.id === kept.id && !c.off) ?? null, model = null, isReady = false;
const settings = () => ({ url: kept.url ?? '', model: kept.model ?? '', key: sessionStorage.getItem('assistant-key') ?? '' });
const use = () => { model = !choice ? null : choice.id === 'claude' ? claude() : choice.id === 'service' ? service(settings()) : here(choice.id); isReady = false; $('who').textContent = choice ? `Answers come from: ${choice.name}` : 'Nobody has been chosen to answer yet.'; };
use();
for (const c of CHOICES) {
  const input = make('input', '', undefined, { type: 'radio', name: 'model', value: c.id, disabled: !!c.off }), say = make('span', '', c.name); say.append(make('small', '', c.off || c.note));
  const label = make('label'); label.append(input, say); $('models').append(label); input.addEventListener('change', shown);
}
const picked = () => CHOICES.find(c => c.id === $('models').querySelector(':checked')?.value);
function shown() { $('own').hidden = picked()?.id !== 'service'; $('forget').hidden = !picked()?.here; $('wrong').textContent = ''; }
const prefs = () => { const s = settings(); for (const i of $('models').querySelectorAll('input')) i.checked = i.value === choice?.id; for (const k of ['url', 'model', 'key']) $(k).value = s[k]; shown(); $('choose').showModal(); };
$('prefs').onclick = prefs; $('cancel').onclick = () => $('choose').close();
$('forget').onclick = async () => { $('forget').disabled = true; try { await here(picked().id).forget(); $('wrong').textContent = 'Deleted.'; } catch (e) { $('wrong').textContent = e.message; } $('forget').disabled = false; };
$('choose').querySelector('form').onsubmit = async e => {
  e.preventDefault(); const c = picked(); if (!c) { $('wrong').textContent = 'Choose one first.'; return; }
  if (c.id === 'service') { const s = { url: $('url').value.trim(), model: $('model').value.trim(), key: $('key').value }; try { await service(s).ready(); } catch (e) { $('wrong').textContent = e.message; return; } Object.assign(kept, { url: s.url, model: s.model }); sessionStorage.setItem('assistant-key', s.key); }
  choice = c; kept.id = c.id; localStorage.setItem('assistant-prefs', JSON.stringify(kept)); use(); $('choose').close(); $('text').focus();
};

// ---- out of the way

function open(yes) {
  $('side').hidden = !yes; $('show').hidden = yes; document.querySelector('main').classList.toggle('closed', !yes); $('show-text').textContent = now ? 'Thinking…' : 'Ask the sheet';
  kept.hidden = !yes; localStorage.setItem('assistant-prefs', JSON.stringify(kept)); if (yes) $('log').lastElementChild.scrollIntoView({ block: 'end' });
}
$('hide').onclick = () => { open(false); $('show').focus(); };
// On a tablet the keyboard would jump up over what was just opened.
$('show').onclick = () => { open(true); (matchMedia('(pointer:coarse)').matches ? $('hide') : $('text')).focus({ preventScroll: true }); };

// ---- asking

for (const t of ['Take 20% off the drinks', 'What is all our stock worth?', 'Delete everything that is sold out', 'Add coffee, a drink, for 3, we have 30']) { const b = make('button', '', t, { type: 'button' }), li = make('li'); b.onclick = () => { $('text').value = t; $('ask').requestSubmit(); }; li.append(b); $('ideas').append(li); }
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); } };
$('ask').onsubmit = async e => {
  e.preventDefault(); if (now) { now.abort(); return; }
  const text = $('text').value.trim(); if (!text) return; if (!model) { prefs(); return; }
  $('start')?.remove(); $('text').value = ''; $('send').textContent = 'Stop'; now = new AbortController();
  const card = make('article'), say = make('p', 'note', 'Thinking…'); card.append(make('h2', '', text), say); $('log').append(card); card.scrollIntoView({ block: 'end' });
  try {
    if (!isReady) { const bar = make('progress', '', undefined, { max: 1, value: 0 }); await model.ready(n => { if (!bar.isConnected) { say.textContent = 'Getting the model ready. This is slow the first time only.'; say.after(bar); } bar.value = n; }).finally(() => bar.remove()); isReady = true; say.textContent = 'Thinking…'; now.signal.throwIfAborted(); }
    const seen = changed, book = await grid.save(), r = await draft(book, text, model, { assetBase, signal: now.signal });
    say.remove(); await answer(card, r, seen);
  } catch (e) { say.textContent = now?.signal.aborted ? 'Stopped.' : e.message; }
  now = null; $('send').textContent = 'Ask'; $('show-text').textContent = 'Answer ready'; card.scrollIntoView({ block: 'end' });
};

const s = n => n === 1 ? '' : 's';
/** What a change comes to, in words. */
function inWords(c) {
  const names = [...new Set(c.cells.map(x => c.columns[x.column]))], parts = [];
  if (c.cells.length) parts.push(`changes ${c.cells.length} cell${s(c.cells.length)} in ${names.join(' and ')}`); if (c.added.length) parts.push(`adds ${c.added.length} row${s(c.added.length)}`); if (c.removed.length) parts.push(`deletes ${c.removed.length} row${s(c.removed.length)}`); if (c.moved) parts.push('changes the order');
  return `${c.sheet}: ${parts.join(', ')}.`;
}
const MOST = 8, WIDE = 342;
/** The rows it is about, in a small sheet of their own. Changed cells stand beside what is there now. */
async function preview(c) {
  const cols = [...new Set(c.cells.map(x => x.column))].slice(0, 2), first = c.columns.findIndex((_, i) => !cols.includes(i)), hit = [...new Set(c.cells.map(x => x.row))], got = (row, column) => c.cells.find(x => x.row === row && x.column === column);
  // Without changed cells: whole rows, those that go and those that come, or the first ones in their new order.
  const heads = hit.length ? [...first < 0 ? [] : [c.columns[first]], ...cols.flatMap(i => [`${c.columns[i]} now`, 'would be'])] : c.columns, all = hit.length
    ? hit.map(r => ({ cells: [...first < 0 ? [] : [[c.rows[r][first]]], ...cols.flatMap(i => { const x = got(r, i), v = c.rows[r][i]; return [[x ? x.from : v], [v, x && 'new']]; })] }))
    : c.added.length || c.removed.length ? [...c.removed.map(r => ({ cells: r.map(v => [v, 'gone']) })), ...c.added.map(r => ({ cells: r.map(v => [v, 'new']) }))] : c.rows.map(r => ({ cells: r.map(v => [v]) }));
  const list = all.slice(0, MOST), probe = make('i'); document.body.append(probe);
  const fill = name => { probe.style.color = `var(--${name})`; return '#' + getComputedStyle(probe).color.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); }, LOOK = { new: { bold: true, fill: fill('good') }, gone: { strike: true, fill: fill('gone') } }; probe.remove();
  const maker = await createGridlet(make('div'), { assetBase, view: null }), sheet = (await maker.save()).sheets[0].id, cell = v => v === null || v === undefined ? { t: 'blank' } : typeof v === 'number' ? { t: 'number', v } : typeof v === 'boolean' ? { t: 'bool', v } : { t: 'text', v: v instanceof Date ? v.toISOString().slice(0, 10) : String(v) };
  const names = heads.map((h, i) => heads.indexOf(h) === i ? h : `${h} `.padEnd(h.length + i)), px = Math.max(76, Math.floor(WIDE / heads.length));
  await maker.apply({ ops: [{ op: 'size', sheet, axis: 'column', at: 0, count: heads.length, px }, { op: 'set', at: { sheet, row: 0, col: 0, rows: list.length, cols: heads.length }, cells: list.map(r => r.cells.map(([v]) => cell(v))) },
    ...list.flatMap((r, row) => r.cells.flatMap(([, look], col) => look ? [{ op: 'style', at: { sheet, row, col, rows: 1, cols: 1 }, style: LOOK[look] }] : [])), ...names.map((to, column) => ({ op: 'name', target: { target: 'column', sheet, column }, to }))] });
  const book = await maker.save(), show = make('div', 'preview'); await maker.destroy(); show.style.height = `${29 * (list.length + 1) + 2}px`;
  return { show, more: all.length - list.length, mount: () => createGridlet(show, { assetBase, book, readOnly: true, line: false, addresses: false, style: 'professional' }) };
}
async function answer(card, r, seen) {
  const script = make('details'); script.append(make('summary', '', 'Show the script'), make('pre', '', r.script));
  if (r.wrong) { card.append(make('p', '', 'It couldn\'t write a script that works. Try saying it in another way.'), make('p', 'note', r.wrong), script); return; }
  if (r.said?.length) card.append(make('p', 'said', r.said.join('\n')));
  if (!r.any) { if (!r.said?.length) card.append(make('p', '', 'That would change nothing.')); card.append(script); return; }
  const small = []; for (const c of r.changes) { const p = await preview(c); card.append(make('p', 'what', inWords(c)), p.show); if (p.more > 0) card.append(make('p', 'note', `And ${p.more} more row${s(p.more)}.`)); small.push(await p.mount()); }
  if (r.elsewhere.length) card.append(make('p', 'what', `It also changes cells that aren't shown here: ${r.elsewhere.join('; ')}.`)); else if (!r.changes.length) card.append(make('p', 'what', 'It writes the same values that are there already.'));
  const yes = make('button', 'main', 'Do it'), no = make('button', '', 'No'), row = make('div', 'row'); row.append(yes, no); card.append(row, script);
  const over = text => { row.replaceChildren(make('p', 'note', text)); };
  no.onclick = () => over('Nothing was changed.');
  yes.onclick = async () => {
    yes.disabled = no.disabled = true;
    try {
      // Someone may have typed since. Then it is tried out again, and they see what it would do now.
      if (changed !== seen) { const at = changed, again = await tryOut(await grid.save(), r.script, assetBase); for (const g of small) await g.destroy(); while (card.children.length > 1) card.lastChild.remove(); card.append(make('p', 'note', 'The sheet has changed since. This is what it would do now.')); await answer(card, { ...again, script: r.script }, at); return; }
      const { tx } = await grid.run(r.script); mine = tx; others = 0; const undo = make('button', '', 'Undo'); over('Done.'); row.append(undo);
      undo.onclick = async () => { if (mine !== tx || others) { over('More has changed since. Use undo in the sheet.'); return; } await grid.undo(); over('Undone.'); };
    } catch (e) { over(e.message); }
  };
}
if (kept.hidden) open(false);
$('side').inert = false; // now everything in it works

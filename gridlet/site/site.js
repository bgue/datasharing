// The front page. The sheets on it are real ones, each kept on this device under its own name.
import { createGridlet } from './gridlet/gridlet.js';
import { starters } from './gridlet/gridlet-starters.js';
import './gridlet/gridlet-tiny.js';

const SOURCE = 'https://github.com/bgue/datasharing/tree/claude/intelligent-ritchie-tdxv9b/gridlet';
const $ = s => document.querySelector(s), assetBase = new URL('./gridlet/', import.meta.url).href;
const make = (tag, text, more = {}) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text }, more);
for (const a of document.querySelectorAll('.source')) a.href = SOURCE; $('#guide').href = SOURCE + '/guide/README.md';
for (const a of document.querySelectorAll('.source, #guide')) Object.assign(a, { target: '_blank', rel: 'noopener' }); // GitHub won't open inside another page
/** On claude.ai a page may not start downloads by itself, and asks for them this way. */
async function onFile(file) {
  const downloads = await self.claude?.use('downloads').catch(() => null);
  if (downloads) return void await downloads.save({ filename: file.name, data: file }).catch(e => { throw Error(e.code === 'declined' ? 'The file wasn\'t saved.' : e.message); });
  const url = URL.createObjectURL(file); make('a', '', { href: url, download: file.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---- the sheets to try

const shown = new Map(), picks = $('.picks'), live = $('.live');
/** Shows a ready-made sheet. Each is made once, so nothing typed in one is lost by looking at another. */
async function show(id) {
  const s = starters.find(s => s.id === id);
  for (const b of picks.children) b.setAttribute('aria-pressed', b.value === id);
  $('.about').textContent = s.about;
  if (!shown.has(id)) {
    const el = make('div'); live.append(el);
    shown.set(id, { el, ready: createGridlet(el, { assetBase, keep: `front-${id}`, scripts: true, extensions: ['files', 'excel', 'starters'], onFile }).then(async grid => {
      const book = await grid.save(), fresh = book.sheets.length === 1 && !book.sheets[0].cells.length && !book.sheets[0].columns.length;
      if (fresh && grid.status.editing) { await grid.addStarter(id); await grid.load(await grid.save()); } // a loaded book has no history, so nobody undoes the setting up
      return grid;
    }) });
  }
  for (const [k, v] of shown) v.el.hidden = k !== id;
  try { await shown.get(id).ready; $('.wait')?.remove(); } catch (e) { shown.get(id).el.replaceChildren(make('p', `The sheet couldn't start here. ${e.message}`, { className: 'wait' })); }
}
for (const s of starters) { const b = make('button', s.name, { type: 'button', value: s.id }); b.onclick = () => { void show(s.id); b.scrollIntoView({ block: 'nearest', inline: 'center' }); }; picks.append(b); }
await show('bills');
$('#see').onclick = () => { void show('tasks'); picks.querySelector('[value=tasks]').scrollIntoView({ block: 'nearest', inline: 'center' }); $('#try').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); };

// The script as the sheet really has it.
const hidden = await createGridlet(make('div'), { assetBase, view: null }); await hidden.addStarter('tasks');
$('#script').textContent = (await hidden.save()).scripts.find(s => s.source.includes('[Clear what is done]')).source.trim(); await hidden.destroy();

// ---- in your page

const book = [{ item: 'Tea', price: 2, sold: 120 }, { item: 'Cake', price: 3.5, sold: 48 }, { item: 'Juice', price: 1.25, sold: 75 }, { item: 'Soup', price: 4.5, sold: 31 }];
const OPTIONS = [
  ['work', 'Quiet look for work', true, o => { o.style = 'professional'; }], ['plain', 'No row numbers or letters', false, o => { o.addresses = false; }], ['line', 'No line on top', false, o => { o.line = false; }],
  ['read', 'Only for reading', false, o => { o.readOnly = true; }], ['keep', 'Keep changes on the device', false, o => { o.keep = 'my-sheet'; }], ['files', 'Files, Excel too', false, o => { o.extensions = ['files', 'excel']; }],
];
for (const [id, label, on] of OPTIONS) { const l = make('label'); l.append(make('input', undefined, { type: 'checkbox', id: 'o-' + id, checked: on, autocomplete: 'off' }), label); $('#options').append(l); }
const value = v => typeof v === 'string' ? `'${v}'` : Array.isArray(v) ? `[${v.map(value).join(', ')}]` : String(v);
const chosen = () => { const o = {}; for (const [id, , , set] of OPTIONS) if ($('#o-' + id).checked) set(o); return o; };
const write = o => { $('#snippet').textContent = `<div id="sheet" style="height: 300px"></div>
<script type="module">
  import { createGridlet } from '/gridlet/gridlet.js';

  const grid = await createGridlet(document.getElementById('sheet'), {
    book: [{ item: 'Tea', price: 2, sold: 120 }, { item: 'Cake', price: 3.5, sold: 48 }],
${Object.entries(o).map(([k, v]) => `    ${k}: ${value(v)},\n`).join('')}  });
  grid.on('change', ({ cells }) => console.log(cells));
</script>`; };
let yours = null, again = false, busy = false;
/** One at a time, and one more if something was chosen meanwhile. What was typed in it comes along. */
async function draw() {
  again = true; if (busy) return; busy = true;
  try { while (again) { again = false; const o = chosen(); write(o); const was = yours && await yours.save(); await yours?.destroy(); yours = null; yours = await createGridlet($('.yours'), { assetBase, ...o, ...(o.keep ? { keep: 'front-yours' } : {}), book: was ?? book, onFile }); if (o.keep && was) await yours.load(was); } }
  catch (e) { $('.yours').replaceChildren(make('p', e.message, { className: 'wait' })); } finally { busy = false; }
}
$('#options').onchange = () => { void draw(); }; await draw();
$('#copy').onclick = async () => {
  const b = $('#copy'); try { await navigator.clipboard.writeText($('#snippet').textContent); b.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($('#snippet')); b.textContent = 'Selected: now copy it'; }
  setTimeout(() => { b.textContent = 'Copy'; }, 2500);
};
document.documentElement.dataset.ready = '';

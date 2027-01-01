import { ASK, GUARD, NEW, ORDER, PRICES, TIDY } from './scripts.js';
const $ = id => document.getElementById(id), element = () => document.querySelector('#sheet grid-let'), look = () => $('pro').checked ? 'professional' : 'friendly';
const tabs = ['sheet', 'form', 'page', 'quote'], pages = { page: ['order.html', 'An order form with a sheet in it'], quote: ['quote.html', 'A quote with steps and a history'] };
const open = name => {
  for (const t of tabs) { $(t).hidden = t !== name; $('t-' + t).setAttribute('aria-selected', t === name); $('t-' + t).tabIndex = t === name ? 0 : -1; }
  if (name === 'form') shop().catch(e => { $('orders').textContent = e.message; });
  if (pages[name] && !$(name).firstChild) $(name).append(Object.assign(document.createElement('iframe'), { src: pages[name][0], title: pages[name][1] }));
};
for (const t of tabs) {
  $('t-' + t).onclick = () => open(t);
  $('t-' + t).onkeydown = e => { if (/^Arrow(Left|Right)$/.test(e.key)) { const to = tabs[(tabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; open(to); $('t-' + to).focus(); } };
}
/** The pretend shop. It lives in this page, so nothing is sent anywhere, and it remembers every order by its key, as a real one must. */
const orders = () => JSON.parse(localStorage.getItem('tryout-shop') ?? '{}');
const showOrders = () => { const all = Object.values(orders()).reverse(); $('got').replaceChildren(...(all.length ? all.map(o => `${o.quantity} × ${o.item}${o.name ? ` for ${o.name}` : ''}`) : ['Nothing yet.']).map(t => Object.assign(document.createElement('li'), { textContent: t }))); };
async function receive({ id, body }) {
  await new Promise(r => setTimeout(r, 500)); if ($('offline').checked) throw Error('no connection');
  const all = orders(), [row] = JSON.parse(body).rows;
  if (!all[id]) {
    if (row.values.quantity > 40) return { status: 422, body: JSON.stringify({ problems: [{ row: row.id, field: 'quantity', message: 'We only have 40 left.' }] }) };
    all[id] = { ...row.values, number: Object.keys(all).length + 1 }; localStorage.setItem('tryout-shop', JSON.stringify(all)); showOrders();
  }
  return { status: 200, body: JSON.stringify({ rows: [{ id: row.id, values: { answer: `Order ${all[id].number} is in` } }] }) };
}
let shopping, again;
const shop = () => shopping ??= (async () => {
  showOrders(); const { createGridlet } = await import('./gridlet.js');
  const names = ['name', 'item', 'quantity', 'price', 'total', 'day', 'answer'], check = [[1, { check: 'needed' }, { check: 'list', values: ['Lemonade', 'Cookies', 'Muffins', 'Juice'] }], [2, { check: 'needed' }, { check: 'number', min: 1, whole: true }], [5, { check: 'date' }]];
  const options = { assetBase: './', keep: 'tryout-orders', user: 'shop', extensions: ['forms', 'questions'], services: { shop: { url: 'https://shop.example/orders', send: receive } }, forms: { Orders: { service: 'shop', title: 'Order from the stall', given: ['answer'], browse: true } } };
  let grid = await createGridlet($('orders'), { ...options, style: look() });
  if (!(await grid.save()).sheets[0].columns.some(c => c.name)) {
    await grid.apply({ ops: [{ op: 'name', target: { target: 'sheet', sheet: 's1' }, to: 'Orders' }, ...names.map((to, column) => ({ op: 'name', target: { target: 'column', sheet: 's1', column }, to })),
      ...check.map(([column, ...checks]) => ({ op: 'check', sheet: 's1', column, checks })),
      { op: 'rule', sheet: 's1', column: 3, src: { text: 'if(item is "Lemonade", 1.5, if(item is "Cookies", 0.75, if(item is "Muffins", 2, if(item is "Juice", 1.25, 0))))', dialect: 'patter' } }, { op: 'rule', sheet: 's1', column: 4, src: { text: 'price * quantity', dialect: 'patter' } },
      ...[3, 4].map(col => ({ op: 'style', at: { sheet: 's1', row: 0, col, rows: null, cols: 1 }, style: { format: '0.00' } }))] });
    await grid.load(await grid.save());
  }
  $('offline').onchange = () => grid.outbox.hold($('offline').checked); if ($('offline').checked) await grid.outbox.hold(true);
  await grid.openForm('Orders');
  // The same form for a tablet that people share. It starts from a copy without anyone's orders.
  again = $('collect').onchange = async () => {
    $('collect').disabled = true; const on = $('collect').checked, book = await grid.save(); book.sheets[0].cells = []; await grid.destroy();
    grid = await createGridlet($('orders'), on ? { ...options, style: look(), book, forms: { Orders: { ...options.forms.Orders, browse: false, mode: 'collect', clearAfter: 1, clearWarning: 20 } } } : { ...options, style: look() });
    if ($('offline').checked) await grid.outbox.hold(true); if (!on) await grid.openForm('Orders'); $('collect').disabled = false;
  };
  $('collect').disabled = false;
})();
const help = show => { $('help').hidden = !show; $('tips').setAttribute('aria-expanded', show); };
$('tips').onclick = () => help($('help').hidden);
addEventListener('pointerdown', e => { if (!$('help').hidden && !e.composedPath().some(n => n === $('help') || n === $('tips'))) help(false); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('help').hidden) { help(false); $('tips').focus(); } });

const fail = e => {
  const p = document.createElement('p'); p.className = 'fail';
  p.textContent = `The sheet couldn't start on this device. ${e?.message ?? e} (${e?.code ?? 'unknown'}${e?.cause ? ': ' + (e.cause.message ?? e.cause) : ''})`;
  element()?.replaceWith(p); $('state').textContent = 'Not working.';
};
/** Prices from the same pretend shop, a little different each time. */
const priced = async () => {
  await new Promise(r => setTimeout(r, 700)); if ($('offline').checked) throw Error('no connection');
  const near = p => Math.round(p * (0.8 + Math.random() * 0.4) * 20) / 20;
  return { status: 200, body: JSON.stringify({ prices: [['Lemonade', 1.5], ['Cookies', 0.75], ['Muffins', 2], ['Juice', 1.25]].map(([item, p]) => ({ item, price: near(p) })) }) };
};
const settings = { services: { shop: { url: 'https://shop.example', send: priced } }, book: [
  { item: 'Lemonade', price: 1.5, quantity: 12 },
  { item: 'Cookies', price: 0.75, quantity: 20 },
  { item: 'Muffins', price: 2, quantity: 9 },
  { item: 'Juice', price: 1.25, quantity: 6 },
], async onFile(file) {
  // On claude.ai a page may not start downloads by itself, and asks for them this way.
  const downloads = await self.claude?.use('downloads');
  if (downloads) return downloads.save({ filename: file.name, data: file }).then(() => {}, e => { throw Error(e.code === 'declined' ? 'The file wasn\'t saved.' : e.message); });
  const url = URL.createObjectURL(file); Object.assign(document.createElement('a'), { href: url, download: file.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
} };
const begin = el => { el.options = { ...settings, style: look() }; el.addEventListener('problem', e => fail(e.detail)); el.addEventListener('ready', started); };
let sheet;
const started = async ({ detail: grid }) => {
  sheet = grid; $('pro').disabled = false;
  const tell = () => { $('state').textContent = grid.status.storage === 'kept' ? 'Changes are saved on this device only.' : `Changes aren't being saved here: ${grid.status.message}`; };
  tell(); grid.on('status', tell);
  try {
    if (!grid.status.editing) return;
    const fresh = await grid.get('d1') === null, { scripts } = await grid.save();
    if (fresh) await grid.apply({ label: 'Totals', ops: [
      { op: 'name', target: { target: 'column', sheet: 's1', column: 3 }, to: 'total' },
      { op: 'set', at: 'd1:d4', cells: [1, 2, 3, 4].map(r => [{ t: 'formula', src: { text: `b${r} * c${r}`, dialect: 'patter' } }]) },
      ...['b1:b4', 'd1:d4'].map(at => ({ op: 'style', at, style: { format: '0.00' } })),
    ] });
    // Sheets kept from before there were scripts get them too, with everything typed in them left as it is.
    const had = localStorage.getItem('tryout-scripts');
    if (!scripts.length && !had) await grid.apply({ label: 'Add scripts', ops: [
      { op: 'name', target: { target: 'sheet', sheet: 's1' }, to: 'Stall' },
      ...[['prices', 'Change prices', PRICES], ['order', 'Big order', ORDER]].flatMap(([id, label, source]) => [{ op: 'button', sheet: 's1', id, label }, { op: 'script', id, source }]),
    ] });
    // The second pair came later. They look for a sheet called Stall.
    const { sheets, scripts: now } = await grid.save(), stall = sheets.find(s => s.name === 'Stall');
    if (stall && !now.some(s => s.id === 'guard') && (!had || had < '3')) await grid.apply({ label: 'Add scripts', ops: [{ op: 'script', id: 'guard', source: GUARD }] });
    if ((!had || had < '2') && stall && !now.some(s => s.id === 'ask')) await grid.apply({ label: 'Add scripts', ops: [['ask', 'Ask the shop', ASK], ['tidy', 'Tidy up', TIDY]].flatMap(([id, label, source]) => [{ op: 'button', sheet: stall.id, id, label }, { op: 'script', id, source }]) });
    // One rule for the whole column, so that new rows have a total too. Someone's own column is left alone.
    const total = stall?.columns.find(c => c.id === 3);
    if (total?.name === 'total' && !total.rule && (!had || had < '4')) await grid.apply({ label: 'Totals', ops: [
      ...stall.cells.filter(c => c.col === 3 && c.content.src?.text.toLowerCase().replace(/\s/g, '') === `b${c.row + 1}*c${c.row + 1}`).map(c => ({ op: 'set', at: `d${c.row + 1}`, cells: [[{ t: 'blank' }]] })),
      { op: 'rule', sheet: stall.id, column: 3, src: { text: 'price * quantity', dialect: 'patter' } },
      ...[1, 3].map(col => ({ op: 'style', at: { sheet: stall.id, row: 0, col, rows: null, cols: 1 }, style: { format: '0.00' } })),
    ] });
    if (stall && !now.some(s => s.id === 'new') && (!had || had < '4')) await grid.apply({ label: 'Add scripts', ops: [{ op: 'button', sheet: stall.id, id: 'new', label: 'Add something' }, { op: 'script', id: 'new', source: NEW }] });
    localStorage.setItem('tryout-scripts', '4');
    if (fresh) await grid.load(await grid.save()); // a loaded book has no history, so nobody can undo the setting up
  } catch (e) { fail(e); }
};
begin(element());
// The same sheet with the other look.
$('pro').onchange = async () => {
  $('pro').disabled = true; const old = element(), next = old.cloneNode(); await sheet.destroy(); begin(next); old.replaceWith(next); if (shopping) { await shopping; await again(); }
};
// Last, because an element already in the page starts as soon as the package is loaded.
import('./gridlet.js').catch(fail);

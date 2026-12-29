const $ = id => document.getElementById(id), element = document.querySelector('grid-let');
const tabs = ['sheet', 'page'];
const open = name => {
  for (const t of tabs) { $(t).hidden = t !== name; $('t-' + t).setAttribute('aria-selected', t === name); $('t-' + t).tabIndex = t === name ? 0 : -1; }
  if (name === 'page' && !$('page').firstChild) $('page').append(Object.assign(document.createElement('iframe'), { src: 'order.html', title: 'An order form with a sheet in it' }));
};
for (const t of tabs) {
  $('t-' + t).onclick = () => open(t);
  $('t-' + t).onkeydown = e => { if (/^Arrow(Left|Right)$/.test(e.key)) { const to = tabs[1 - tabs.indexOf(t)]; open(to); $('t-' + to).focus(); } };
}
const help = show => { $('help').hidden = !show; $('tips').setAttribute('aria-expanded', show); };
$('tips').onclick = () => help($('help').hidden);
addEventListener('pointerdown', e => { if (!$('help').hidden && !e.composedPath().some(n => n === $('help') || n === $('tips'))) help(false); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('help').hidden) { help(false); $('tips').focus(); } });

const fail = e => {
  const p = document.createElement('p'); p.className = 'fail';
  p.textContent = `The sheet couldn't start on this device. ${e?.message ?? e} (${e?.code ?? 'unknown'}${e?.cause ? ': ' + (e.cause.message ?? e.cause) : ''})`;
  element.replaceWith(p); $('state').textContent = 'Not working.';
};
element.options = { book: [
  { item: 'Lemonade', price: 1.5, quantity: 12 },
  { item: 'Cookies', price: 0.75, quantity: 20 },
  { item: 'Muffins', price: 2, quantity: 9 },
  { item: 'Juice', price: 1.25, quantity: 6 },
] };
element.addEventListener('problem', e => fail(e.detail));
element.addEventListener('ready', async ({ detail: grid }) => {
  const tell = () => { $('state').textContent = grid.status.storage === 'kept' ? 'Changes are saved on this device only.' : `Changes aren't being saved here: ${grid.status.message}`; };
  tell(); grid.on('status', tell);
  try {
    if (await grid.get('d1') !== null || !grid.status.editing) return; // picked up from last time
    await grid.apply({ label: 'Totals', ops: [
      { op: 'name', target: { target: 'column', sheet: 's1', column: 3 }, to: 'total' },
      { op: 'set', at: 'd1:d4', cells: [1, 2, 3, 4].map(r => [{ t: 'formula', src: { text: `b${r} * c${r}`, dialect: 'patter' } }]) },
      ...['b1:b4', 'd1:d4'].map(at => ({ op: 'style', at, style: { format: '0.00' } })),
    ] });
    await grid.load(await grid.save()); // a loaded book has no history, so nobody can undo the setting up
  } catch (e) { fail(e); }
});
// Last, because an element already in the page starts as soon as the package is loaded.
import('./gridlet.js').catch(fail);

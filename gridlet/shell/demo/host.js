// What a host page does: it gives the sheet its data, listens for changes, and sets values from its own controls.
import { createGridlet } from '/gridlet/gridlet.js';

const $ = id => document.getElementById(id);
const LINES = [
  ['F-101', 'Basil', 1.2, 24], ['F-102', 'Flat parsley', 1.1, 18], ['F-103', 'Rosemary', 2.4, 12], ['F-104', 'Thyme', 2.1, 12],
  ['F-105', 'Lavender', 3.25, 30], ['F-106', 'Mint', 1.4, 20], ['F-107', 'Sage', 2.2, 10], ['F-108', 'Chives', 0.95, 25],
].map(([id, plant, price, trays]) => ({ id, plant, price, trays }));

const grid = await createGridlet($('order'), { assetBase: '/gridlet/', book: LINES, rowKey: 'id' });
const last = LINES.length;
await grid.apply({ label: 'Set up', ops: [
  { op: 'name', target: { target: 'column', sheet: 's1', column: 4 }, to: 'total' },
  { op: 'set', at: `e1:e${last}`, cells: LINES.map((_, r) => [{ t: 'formula', src: { text: `c${r + 1} * d${r + 1}`, dialect: 'patter' } }]) },
  { op: 'looks', name: 'Money', style: { format: '0.00' } },
  ...[`c1:c${last}`, `e1:e${last}`].map(at => ({ op: 'style', at, style: { look: 'Money' } })),
  { op: 'size', sheet: 's1', axis: 'column', at: 0, count: 1, px: 84 },
  { op: 'size', sheet: 's1', axis: 'column', at: 1, count: 1, px: 150 },
] });
await grid.load(await grid.save()); // a loaded book has no history, so nobody can undo the setting up

const money = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const show = v => v === null ? 'blank' : typeof v === 'object' ? 'a problem' : String(typeof v === 'number' ? +v.toFixed(2) : v);
async function refresh() {
  const totals = await grid.read('total');
  $('total').textContent = money(totals.reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0));
  const trays = await grid.read('trays'), row = (await grid.read('id')).indexOf('F-101');
  if (document.activeElement !== $('pots')) $('pots').value = trays[row] ?? '';
}
grid.on('change', ({ cells = [], by }) => {
  void refresh();
  // Totals follow from the rest, so they would only be noise here.
  for (const c of cells.filter(c => c.column !== 'total').slice(0, 5)) {
    const line = document.createElement('li');
    line.textContent = `${c.key ?? 'New line'}, ${c.column}: ${show(c.before)} → ${show(c.after)}${by === 'undo' ? ' (undone)' : by === 'api' ? ' (from this panel)' : ''}`;
    $('log').querySelector('.none')?.remove();
    $('log').prepend(line);
    while ($('log').children.length > 6) $('log').lastChild.remove();
  }
});
const setTrays = n => { if (Number.isFinite(n) && n >= 0) void grid.set({ key: 'F-101', column: 'trays' }, n); };
$('less').onclick = () => setTrays(+$('pots').value - 1);
$('more').onclick = () => setTrays(+$('pots').value + 1);
$('pots').onchange = () => setTrays(+$('pots').value);
$('undo').onclick = () => void grid.undo();
$('send').onclick = async () => { $('send').textContent = `Sent ${(await grid.read('id')).filter(Boolean).length} lines`; };
await refresh();

import { createGridlet } from '../files/gridlet.js';

const $ = id => document.getElementById(id);

// 1. Your data. The names become the columns, and `id` says which row is which, wherever it moves.
const LUNCH = [
  { id: 'soup', item: 'Tomato soup', price: 4.5, count: 3 },
  { id: 'roll', item: 'Cheese roll', price: 3.25, count: 5 },
  { id: 'salad', item: 'Green salad', price: 5, count: 2 },
];

// 2. The sheet. A real app would ask its own server for the saved one.
const saved = localStorage.getItem('lunch');
const grid = await createGridlet($('sheet'), { book: saved ? JSON.parse(saved) : LUNCH, rowKey: 'id' });

// 3. The first time: a column that works itself out, and prices with two places.
if (!saved) {
  await grid.apply({ label: 'Set up', ops: [
    { op: 'name', target: { target: 'column', sheet: 's1', column: 4 }, to: 'total' },
    { op: 'rule', sheet: 's1', column: 4, src: { text: 'price * count', dialect: 'patter' } },
    { op: 'style', at: 'c:c', style: { format: '0.00' } },
    { op: 'style', at: 'e:e', style: { format: '0.00' } },
  ] });
  await grid.load(await grid.save()); // a loaded book has nothing to undo, so nobody can undo the setting up
}

// 4. The page follows the sheet.
async function add() {
  const totals = await grid.read('total');
  $('total').textContent = totals.reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0).toFixed(2);
}
grid.on('change', ({ cells = [] }) => {
  void add();
  const c = cells.find(c => c.column !== 'total');
  if (c) $('news').textContent = `${c.key ?? 'A new line'}: ${c.column} was ${c.before ?? 'empty'}, now ${c.after ?? 'empty'}.`;
});
await add();

// 5. The sheet follows the page.
$('more').onclick = async () => {
  const at = { key: 'soup', column: 'count' }, row = (await grid.read('id')).indexOf('soup');
  if (row >= 0) await grid.set(at, Number((await grid.read('count'))[row]) + 1);
};
$('undo').onclick = () => grid.undo();

// 6. Saving, at most once a second. Send it to your server instead, if you have one.
const stop = grid.on('save', async book => localStorage.setItem('lunch', JSON.stringify(await book())));
$('again').onclick = async () => { stop(); await grid.destroy(); localStorage.removeItem('lunch'); location.reload(); };

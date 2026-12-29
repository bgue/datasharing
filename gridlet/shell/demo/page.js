// The sheet by itself. What you type is kept on this device.
const element = document.querySelector('grid-let');
element.options = {
  book: [
    { item: 'Lemonade', price: 1.5, quantity: 12 },
    { item: 'Cookies', price: 0.75, quantity: 20 },
    { item: 'Muffins', price: 2, quantity: 9 },
    { item: 'Juice', price: 1.25, quantity: 6 },
  ],
};
element.addEventListener('ready', async ({ detail: grid }) => {
  if (await grid.get('d1') !== null || !grid.status.editing) return; // picked up from last time
  await grid.apply({ label: 'Totals', ops: [
    { op: 'name', target: { target: 'column', sheet: 's1', column: 3 }, to: 'total' },
    { op: 'set', at: 'd1:d4', cells: [1, 2, 3, 4].map(r => [{ t: 'formula', src: { text: `b${r} * c${r}`, dialect: 'patter' } }]) },
    ...['b1:b4', 'd1:d4'].map(at => ({ op: 'style', at, style: { format: '0.00' } })),
  ] });
  await grid.load(await grid.save()); // a loaded book has no history, so nobody can undo the setting up
});
element.addEventListener('problem', ({ detail }) => { element.replaceWith(detail.message); });
// Last, because an element already in the page starts as soon as the package is loaded.
await import('/gridlet/gridlet.js');

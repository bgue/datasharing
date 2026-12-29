// The sheet by itself. What you type is kept on this device.
const PRICES = `# Asks how much, and changes every price.
on click of [Change prices]
  ask "How much should be added to every price?" as number start 0.25 into more
  if isblank(more) then
    stop
  end
  repeat for each row in Stall
    set row.price to row.price + more
  end
  tell "Everything now costs " & text(more, "0.00") & " more." quietly
end
`;
const ORDER = `# What an order costs. More than 10 of something is cheaper.
to cost(price, many)
  if many > 10 then
    give price * many * 0.9
  end
  give price * many
end

on click of [Big order]
  ask "What would they like?" from Stall.item into what
  if isblank(what) then
    stop
  end
  ask "How many?" as number start 12 into many
  set total to 0
  repeat for each row in Stall
    if row.item is what then
      set total to cost(row.price, many)
    end
  end
  tell many & " " & what & " cost " & text(total, "0.00") & "."
end
`;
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
  const book = await grid.save();
  book.sheets[0].name = 'Stall';
  book.sheets[0].buttons = [{ id: 'prices', label: 'Change prices' }, { id: 'order', label: 'Big order' }];
  book.scripts = [{ id: 'prices', source: PRICES }, { id: 'order', source: ORDER }];
  await grid.load(book); // a loaded book has no history, so nobody can undo the setting up
});
element.addEventListener('problem', ({ detail }) => { element.replaceWith(detail.message); });
// Last, because an element already in the page starts as soon as the package is loaded.
await import('/gridlet/gridlet.js');

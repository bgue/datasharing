// A quote in a small office system: the page around the sheet knows nothing about prices or steps, it only listens.
import { createGridlet } from '/gridlet/gridlet.js';
import { ASKED, DISCOUNT, STEPS } from './quote-scripts.js';

const $ = id => document.getElementById(id);
const sheet = (id, name, names, rows, rules = {}) => ({
  id, name, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 0, frozenRows: 0, frozenCols: 0,
  columns: names.map((n, i) => ({ id: i, name: n, ...rules[n] })), rows: [], hidden: [], whens: [], buttons: [],
  cells: rows.flatMap((r, row) => r.map((v, col) => ({ row, col, content: { t: typeof v === 'number' ? 'number' : 'text', v } }))),
});
// Rules about when, written like formulas. Only the questions extension reads them.
const when = (check, text) => ({ check, when: { text, dialect: 'patter' } }), draft = when('change', 'Quote!b1 is "draft"');
const money = { style: { format: '0.00' } };
const book = () => ({ gridlet: '0.1', name: 'Quote 118', region: 'en-US', names: [], looks: [], scripts: [{ id: 'steps', source: STEPS }], sheets: [
  { ...sheet('lines', 'Lines', ['id', 'item', 'price', 'quantity', 'total'], [['L1', 'Lavender', 3.25, 30], ['L2', 'Rosemary', 2.4, 24], ['L3', 'Compost, bags', 6.5, 12], ['L4', 'Planting, hours', 38, 5]],
    { id: { px: 90 }, item: { px: 170, checks: [draft] }, price: { ...money, checks: [draft] }, quantity: { checks: [draft] }, total: { ...money, rule: { text: 'price * quantity', dialect: 'patter' } } }), buttons: [{ id: 'next', label: 'Next step' }] },
  { ...sheet('delivery', 'Delivery', ['contact', 'date', 'order number'], [['Mrs Okafor, school office']], {
    contact: { px: 220, checks: [{ check: 'question', text: 'Who do we talk to?' }, draft] },
    date: { px: 130, checks: [{ check: 'question', text: 'When should we deliver?', help: 'Agree this with the customer before you send the quote.' }, { check: 'date' }, when('show', 'Quote!b1 is not "draft" and Quote!b1 is not "waiting"'), when('needed', 'Quote!b1 is "approved"'), when('change', 'Quote!b1 is "approved"')] },
    'order number': { px: 130, checks: [{ check: 'question', text: 'What is their order number?', help: 'If the customer gave one.' }, when('show', 'Quote!b1 is "sent" or Quote!b1 is "accepted"')] },
  }), buttons: [{ id: 'next2', label: 'Next step' }] },
  sheet('steps', 'Steps', ['from', 'who', 'action', 'to'], [['draft', 'Ann', 'ask Ben to check it', 'waiting'], ['waiting', 'Ben', 'approve it', 'approved'], ['waiting', 'Ben', 'send it back', 'draft'], ['approved', 'Ann', 'send it to the customer', 'sent'], ['sent', 'Ann', 'the customer said yes', 'accepted'], ['sent', 'Ann', 'the customer wants changes', 'draft']], { action: { px: 220 } }),
  { ...sheet('history', 'History', ['step', 'from', 'to', 'author', 'comment', 'when', 'saved'], [], { comment: { px: 220 }, when: { px: 150 } }), locked: true },
  { ...sheet('quote', 'Quote', ['number', 'state'], [[118, 'draft']]), locked: true },
] });

/** The pretend office system. It keeps its own idea of where the quote is, and checks every step against it. */
const office = { state: 'draft', steps: new Map(), lines: null, delivery: null };
const answer = (status, body) => ({ status, body: JSON.stringify(body) });
async function receive({ id, url, body }) {
  await new Promise(r => setTimeout(r, 400));
  if ($('offline').checked) throw Error('no connection');
  const { rows } = JSON.parse(body);
  if (url.endsWith('/lines')) { office.lines = rows.filter(r => r.values.item).length; show(); return answer(200, {}); }
  if (url.endsWith('/delivery')) { office.delivery = rows[0].values; show(); return answer(200, {}); }
  const [{ id: row, values: v }] = rows;
  if (!office.steps.has(id)) { // the same step may come twice
    if (v.from !== office.state) return answer(422, { problems: [{ row, field: 'from', message: `Here the quote is ${office.state}.` }] });
    office.state = v.to; office.steps.set(id, v); show();
  }
  return answer(200, { rows: [{ id: row, values: { saved: 'yes' } }] });
}

const fill = (id, lines, none) => $(id).replaceChildren(...(lines.length ? lines : [[none]]).map(([text, small, bad]) => {
  const li = document.createElement('li'); li.textContent = text; if (bad) li.className = 'bad';
  if (small) li.append(Object.assign(document.createElement('small'), { textContent: small }));
  return li;
}));
function show() {
  fill('got', [...office.steps.values()].reverse().map(v => [`Step ${v.step}: ${v.to}`, v.to === 'accepted' && office.delivery?.['order number'] ? `their order number is ${office.delivery['order number']}` : v.to === 'sent' ? `with ${office.lines} lines${office.delivery ? `, delivery on ${office.delivery.date}` : ''}` : '']), 'Nothing yet.');
}

const heard = [];
const say = v => v === null ? 'blank' : typeof v === 'object' ? 'a problem' : String(typeof v === 'number' ? +v.toFixed(2) : v);
/** Draws everything around the sheet from what is in it. */
async function refresh() {
  const read = names => Promise.all(names.map(n => grid.read(n)));
  const [totals, from, who, action, to, [state], step, was, now, author, comment, saved] = await read(['Lines.total', 'Steps.from', 'Steps.who', 'Steps.action', 'Steps.to', 'Quote.state', 'History.step', 'History.from', 'History.to', 'History.author', 'History.comment', 'History.saved']);
  $('total').textContent = '$' + totals.reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('chart').replaceChildren(...[...new Set(from.flatMap((f, i) => [f, to[i]]).filter(Boolean))].map(s => {
    const li = document.createElement('li'); li.textContent = s; if (s === state) li.setAttribute('aria-current', 'step'); return li;
  }));
  const open = from.flatMap((f, i) => f === state ? [[who[i], action[i]]] : []), mine = open.filter(([w]) => w === person).map(([, a]) => a);
  $('next').textContent = !open.length ? 'This quote is finished.' : mine.length ? `${person} can press Next step: ${mine.join(', or ')}.` : `Waiting for ${open[0][0]}.`;
  fill('history', step.flatMap((n, i) => n === null ? [] : [[`${was[i]} → ${now[i]}`, `${author[i]}: ${comment[i]}${saved[i] ? '' : ' (not sent yet)'}`]]).reverse(), 'No steps yet.');
}
let drawing = null, stale = false;
/** One drawing at a time, and one more if something changed meanwhile. */
const redraw = () => { stale = true; return drawing ??= (async () => { while (stale) { stale = false; await refresh(); } drawing = null; })(); };

let grid, person = 'Ann';
/** A sheet for whoever is signed in. Scripts know the name as `user()`, and each person's entries wait apart. */
async function signIn(user, book) {
  grid = await createGridlet($('quote'), {
    assetBase: '/gridlet/', book, rowKey: 'id', extensions: ['questions'], user,
    services: { quotes: { url: 'https://office.example/quotes', send: receive } }, forms: { Lines: { title: 'Lines of the quote' }, Delivery: { one: true } },
  });
  await grid.outbox.signOut({ anyway: true }); // what is left from an earlier visit: the pretend office starts afresh too
  if ($('offline').checked) await grid.outbox.hold(true);
  grid.on('change', ({ cells = [], by, label }) => {
    void redraw();
    const seen = cells.filter(c => c.sheet === 'Lines' && c.column !== 'total');
    if (seen.length) heard.unshift([`${seen.slice(0, 3).map(c => `${c.key ?? 'New line'} ${c.column}: ${say(c.before)} → ${say(c.after)}`).join('; ')}${seen.length > 3 ? `; and ${seen.length - 3} more` : ''}`, { user: 'typed', script: `by the script ${label}`, undo: 'undone', api: 'by this page' }[by] ?? '']);
    fill('log', heard.slice(0, 5), 'Change a price or a quantity.');
  });
  grid.on('outbox', ({ waiting, attention }) => {
    $('waiting').textContent = attention ? 'The office system wouldn\'t take a step.' : waiting ? `${waiting} waiting on this device` : '';
  });
  await redraw();
}
$('who').onchange = async () => {
  // Nobody else may take over while something of this person's still waits.
  if (await grid.outbox.signOut()) { $('who').value = person; $('waiting').textContent = `${person} has steps waiting here. Connect again before someone else signs in.`; return; }
  person = $('who').value; $('who').disabled = true;
  const book = await grid.save(); await grid.destroy(); await signIn(person, book); $('who').disabled = false;
};
$('offline').onchange = () => void grid.outbox.hold($('offline').checked);
$('delivery').onclick = () => void grid.openForm('Delivery');
$('form').onclick = () => void grid.openForm('Lines', 1);
$('again').onclick = () => location.reload();
$('asked').textContent = ASKED; $('script').textContent = DISCOUNT;
$('add').onclick = async () => {
  $('add').disabled = true;
  await grid.apply({ label: 'Add Discount', ops: [{ op: 'script', id: 'discount', source: DISCOUNT }, { op: 'button', sheet: 'lines', id: 'discount', label: 'Discount' }] });
  $('add').textContent = 'Added: press Discount above the sheet';
};
fill('log', [], 'Change a price or a quantity.'); show();
await signIn('Ann', book());

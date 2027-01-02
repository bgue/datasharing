// A throwaway prototype for docs/NEXT.md. It uses only Gridlet's public calls, so the columns in the grid can't fold away here.
import { createGridlet } from './gridlet/gridlet.js';
const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)], make = (t, text = '', more = {}) => Object.assign(document.createElement(t), { textContent: text }, more);
const COLS = ['S', 'T', 'U', 'V'], NAMES = ['What this is', 'What to do', 'Who to call', 'Last time'], WIDE = [190, 120, 110, 90];
const day = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
const ROWS = [
  ['House insurance', day(9), 412, 'no', 'Covers the house and what is in it, for one year.', '=if(c1 > 400, "It went up by " & text(c1 - 386, "0.00") & ". Call and ask for a better price before you pay.", "The price is fine. Pay it before the day it is due.")', 'Harbour Insurance\n555-0142\nHave your policy number ready: it is on the blue folder.', 'You paid 386.00.'],
  ['Electricity', day(4), 96.4, 'no', 'Every two months, for what you used.', '=if(d2 = "yes", "Nothing. It is paid.", "Pay " & text(c2, "0.00") & " at the bank or online.")', 'City Power\n555-0177', 'You paid 88.10. Winter is always more.'],
  ['Telephone', day(16), 31, 'yes', 'The phone at home and the internet.', '=if(d3 = "yes", "Nothing. It is paid.", "Pay " & text(c3, "0.00") & ".")', 'https://phone.example/help', ''],
  ['Water', day(28), 54.2, 'no', 'Four times a year.', 'Read the meter first. It is under the stairs, behind the small door.\nWrite the number on the bill.', 'Water office\n555-0119', 'You paid 51.75.'],
  ['Newspaper', day(21), 24, 'no', 'The paper on Saturdays.', 'Cancel it by phone if you no longer read it.', '555-0163', 'You paid 24.00.'],
];
const grid = await createGridlet($('.sheet'), { assetBase: new URL('./gridlet/', import.meta.url).href, book: ROWS.map(r => ({ bill: r[0], due: r[1], amount: r[2], paid: r[3] })) });
for (const [i, c] of COLS.entries()) { await grid.apply({ ops: [{ op: 'name', target: { target: 'column', sheet: (await grid.save()).sheets[0].id, column: 18 + i }, to: NAMES[i] }] }); for (const [r, row] of ROWS.entries()) { const v = row[4 + i]; if (v) await (v[0] === '=' ? grid.type(`${c}${r + 1}`, v) : grid.set(`${c}${r + 1}`, v)); } }
await grid.load(await grid.save());

const aside = $('aside'), text = $('.text'); let row = 0, editing = false;
/** Plain text. Only phone numbers and web addresses become something to tap. */
function written(t) {
  const p = make('p'); let at = 0;
  for (const m of t.matchAll(/https?:\/\/[^\s]+|\b\d{3}-\d{4}\b/g)) { p.append(t.slice(at, m.index), make('a', m[0], m[0].startsWith('http') ? { href: m[0], target: '_blank', rel: 'noopener noreferrer' } : { href: 'tel:' + m[0] })); at = m.index + m[0].length; }
  p.append(t.slice(at)); return p;
}
async function show() {
  if (editing) return; const n = row + 1, [[title]] = await grid.read(`a${n}:a${n}`), [cells] = await grid.read(`s${n}:v${n}`), parts = [];
  parts.push(make('h3', title ? String(title) : 'Nothing in this row yet'));
  cells.forEach((v, i) => {
    if (v === null || v === '') return; const h = make('h4', NAMES[i]), body = written(typeof v === 'object' ? 'This can\'t be worked out.' : String(v)); parts.push(h, body);
    if (!ROWS[row]?.[4 + i]?.startsWith('=')) { const b = make('button', 'Change', { className: 'change', type: 'button' }); b.setAttribute('aria-label', `Change "${NAMES[i]}"`); h.append(b); b.onclick = () => change(body, `${COLS[i]}${n}`, String(v)); }
  });
  if (title && parts.length === 1) parts.push(make('p', 'There is nothing beside this row.'));
  text.replaceChildren(...parts); $('.pull').textContent = title ? `About ${title}` : 'Choose a row'; $('aside footer span').textContent = row < ROWS.length ? `${n} of ${ROWS.length}` : '';
  $('[data-step="-1"]').disabled = row < 1; $('[data-step="1"]').disabled = row >= ROWS.length - 1;
}
function change(p, at, was) {
  editing = true; const t = make('textarea', '', { value: was }), b = make('button', 'Save', { className: 'save', type: 'button' }); t.setAttribute('aria-label', 'The text'); p.replaceWith(t, b); t.focus();
  const over = () => { editing = false; void show(); }; b.onclick = async () => { await grid.set(at, t.value); over(); }; t.onkeydown = e => { if (e.key === 'Escape') over(); };
}
/** There is no public call to move the selection yet, so this presses the cell, as a finger would. */
function mark(r) {
  const root = $('grid-let').shadowRoot, cell = [...root.querySelectorAll('[role=row]')].find(x => x.getAttribute('aria-rowindex') === String(r + 2) || x.querySelector('[role=rowheader]')?.textContent.trim() === String(r + 1))?.querySelector('[role=gridcell]'); if (!cell) return;
  const b = cell.getBoundingClientRect(), o = { bubbles: true, composed: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: b.x + 12, clientY: b.y + 8 };
  try { cell.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 })); cell.dispatchEvent(new PointerEvent('pointerup', o)); } catch { /* only the mark is missing then */ }
}
const to = r => { row = r; editing = false; text.scrollTop = 0; void show(); };
grid.on('select', at => { if (at.row !== row) to(at.row); }); grid.on('change', () => void show());
for (const b of all('[data-step]')) b.onclick = async () => { const r = row + +b.dataset.step; mark(r); to(r); };
$('.pull').onclick = () => { const on = aside.classList.toggle('open'); $('.pull').setAttribute('aria-expanded', on); };
const press = (sel, b) => { for (const x of all(sel)) x.setAttribute('aria-pressed', x === b); };
async function size(px) {
  const el = $('grid-let'), k = px / 15; $('.device').style.setProperty('--t', px + 'px'); el.style.setProperty('--size', px + 'px'); el.style.setProperty('--row-height', Math.round(36 * k) + 'px');
  const sheet = (await grid.save()).sheets[0].id; await grid.apply({ label: 'Text size', ops: WIDE.map((w, at) => ({ op: 'size', sheet, axis: 'column', at, count: 1, px: Math.round(w * k) })) });
}
for (const b of all('[data-size]')) b.onclick = () => { press('[data-size]', b); void size(+b.dataset.size); };
for (const b of all('[data-screen]')) b.onclick = () => { press('[data-screen]', b); $('.device').classList.toggle('phone', b.dataset.screen === 'phone'); };
if (innerWidth < 720) $('[data-screen=phone]').click();
await size(15); to(0); document.documentElement.dataset.ready = '';

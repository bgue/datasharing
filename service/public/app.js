import * as E from '/engine.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const usd = c => '$' + E.money(c);
// Locked amounts are rounded: an exact figure could simply be searched for in the buyer's own file.
const about = (c, digits) => 'About $' + Number((c / 100).toPrecision(digits)).toLocaleString('en-US');
const LEVELS = { strong: 'Strong match', likely: 'Likely match', review: 'Needs your review' };
const PASS = 'paidtwice-pass';

let text = '', rows = [], guess, result, isSample = false, unlocked = false;
let config = { ready: false, price: 14900 };

// ---------- Messages ----------
function say(message) { $('msg').textContent = message || ''; $('msg').hidden = !message; if (message) $('msg').scrollIntoView({ block: 'nearest' }); }

// ---------- Keep the file across the trip to checkout (this browser only) ----------
const db = (mode, fn) => new Promise((ok, bad) => {
  const open = indexedDB.open('paidtwice', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('f');
  open.onerror = () => bad(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('f', mode), req = fn(tx.objectStore('f'));
    tx.oncomplete = () => { open.result.close(); ok(req.result); };
    tx.onerror = tx.onabort = () => { open.result.close(); bad(tx.error); };
  };
});

// ---------- Load ----------
async function readFile(file) {
  if (!file) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b || buf[0] === 0xd0 && buf[1] === 0xcf)
    return say('That is an Excel workbook. In Excel, choose Save As, pick CSV, then drop in the CSV.');
  let t;
  if (buf[0] === 0xff && buf[1] === 0xfe) t = new TextDecoder('utf-16le').decode(buf);
  else try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); }
  load(t, false);
}

function load(t, sample) {
  text = t; isSample = sample; result = null;
  $('results').hidden = true;
  rows = E.parseCSV(t);
  guess = E.guessColumns(rows);
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  if (rows.length < 3 || width < 2) { $('setup').hidden = true; return say('We could not find a table in that file. It needs a header row and at least two payments.'); }
  say('');
  const header = rows[guess.headerRow];
  for (const s of document.querySelectorAll('[data-col]')) {
    const f = s.dataset.col, optional = f === 'invoice' || f === 'date';
    s.replaceChildren(el('option', { value: -1, textContent: optional ? 'Not in this file' : 'Choose a column' }),
      ...Array.from({ length: width }, (_, i) => el('option', { value: i, textContent: header[i] || `Column ${i + 1}` })));
    s.value = guess.map[f];
  }
  const order = setOrder();
  const m = guess.map;
  const sure = Object.values(m).every(i => i >= 0) && order.certain;
  $('setup').hidden = false;
  $('setup-note').textContent = sure ? 'We matched these for you. Change any that are wrong and check again.'
    : m.date >= 0 && !order.certain ? 'The dates could be month first or day first. Pick the right order, then check.'
    : 'Tell us which column holds what. Invoice number and date are optional, but results are much better with them.';
  if (sure) run(); else $('setup').scrollIntoView({ block: 'start' });
}

function setOrder() {
  const i = +document.querySelector('[data-col=date]').value;
  const o = i >= 0 ? E.guessDateOrder(rows.slice(guess.headerRow + 1).map(r => r[i])) : { order: 'mdy', certain: true };
  $('order').value = o.order;
  return o;
}

function run() {
  const map = {};
  for (const s of document.querySelectorAll('[data-col]')) map[s.dataset.col] = +s.value;
  if (map.vendor < 0 || map.amount < 0) return say('Choose the supplier and amount columns first.');
  say('');
  result = E.analyze(rows, { headerRow: guess.headerRow, map, order: $('order').value });
  render();
  $('results').scrollIntoView({ block: 'start' });
  $('headline').focus({ preventScroll: true });
}

// ---------- Results ----------
const open = () => unlocked || isSample;
const kept = () => result.findings.filter(f => !f.off);
const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

function render() {
  const { findings, checked, spend, resolved, skipped, undated } = result;
  const total = kept().reduce((s, f) => s + f.atRisk, 0);
  const all = open() || findings.length < 2;
  $('results').hidden = false;
  $('headline').textContent = !checked ? 'No payments found in those columns'
    : findings.length ? `${all ? usd(total) : about(total, 2)} may have been paid twice` : 'No duplicates found';
  const notes = [`${isSample ? 'Sample ledger. ' : ''}Checked ${plural(checked, 'payment')} worth ${usd(spend)}.`];
  if (findings.length) notes.push(`${plural(kept().length, 'possible duplicate')} to look at.`);
  else if (checked) notes.push('There is nothing to buy.');
  if (resolved) notes.push(`${plural(resolved, 'more duplicate')} had already been credited.`);
  if (skipped) notes.push(`${plural(skipped, 'row')} had no supplier or amount and ${skipped === 1 ? 'was' : 'were'} skipped.`);
  if (undated) notes.push(`${plural(undated, 'payment')} had a date we could not read.`);
  $('summary').textContent = notes.join(' ');

  // Free view: one finding in full, the rest with details held back.
  $('list').replaceChildren(...findings.slice(0, all ? undefined : 12).map((f, i) => card(f, all || i === 0)));
  if (!all && findings.length > 12) $('list').append(el('p', { textContent: `And ${findings.length - 12} more.` }));
  $('tools').hidden = !open() || !findings.length;

  const hidden = findings.length - 1;
  $('pay').hidden = all;
  if (!$('pay').hidden) {
    const rest = total - findings[0].atRisk, worth = rest >= config.price;
    const buy = $('pay').querySelector('.buy');
    $('pay-title').textContent = worth ? `See the other ${hidden === 1 ? 'one' : hidden} in full`
      : `The rest adds up to less than the ${usd(config.price)} report, so we do not suggest buying it`;
    buy.hidden = !worth;
    buy.disabled = !config.ready;
    if (!config.ready) buy.textContent = 'Checkout is not open yet';
  }
}

function card(f, full) {
  if (!full) return el('article', { className: 'finding' },
    el('header', {}, el('h3', { textContent: f.reason }), el('span', { className: 'risk', textContent: about(f.atRisk, 1) })),
    el('p', { className: 'level', textContent: `${LEVELS[f.level]}, ${f.payments.length} payments. Details are in the full report.` }));
  const body = el('tbody', {}, ...f.payments.map(p => el('tr', {},
    ...[p.vendor, p.invoice || 'No number', E.showDate(p.date), `Row ${p.line}`, usd(p.amount)]
      .map(t => el('td', { textContent: t })))));
  const n = el('article', { className: 'finding' + (f.off ? ' off' : '') },
    el('header', {}, el('h3', { textContent: f.reason }), el('span', { className: 'risk', textContent: usd(f.atRisk) })),
    el('p', { className: 'level', textContent: LEVELS[f.level] }),
    el('table', {}, el('thead', {}, el('tr', {}, ...['Supplier', 'Invoice', 'Date', 'In your file', 'Amount'].map(t => el('th', { textContent: t, scope: 'col' })))), body));
  if (open()) {
    const copy = el('button', { type: 'button', className: 'link', textContent: 'Copy refund letter' });
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(E.letter(f)); copy.textContent = 'Letter copied'; }
      catch { n.querySelector('pre')?.remove(); n.append(el('pre', { className: 'wrap', textContent: E.letter(f) })); }
    };
    const off = el('button', { type: 'button', className: 'link', textContent: f.off ? 'Put back in report' : 'Not a duplicate' });
    off.onclick = () => { f.off = !f.off; render(); };
    n.append(el('div', { className: 'actions' }, copy, off));
  }
  return n;
}

// ---------- Paying ----------
async function buy(e) {
  const b = e.currentTarget, label = b.textContent;
  b.disabled = true; b.textContent = 'Opening checkout';
  try {
    await db('readwrite', s => s.put({ text, cols: [...document.querySelectorAll('[data-col]')].map(s => s.value), order: $('order').value }, 'file')).catch(() => {});
    const r = await fetch('/api/checkout', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = d.url;
  } catch (err) {
    db('readwrite', s => s.delete('file')).catch(() => {});
    say(err.message || 'Checkout did not open. You have not been charged. Please try again.');
    b.disabled = false; b.textContent = label;
  }
}

async function start() {
  const q = new URLSearchParams(location.search);
  const fromStripe = q.get('session_id'), returning = fromStripe || q.has('canceled');
  const id = fromStripe || localStorage.getItem(PASS);
  config = await fetch('/api/config').then(r => r.json()).catch(() => config);
  let note = '';
  if (id && config.ready) {
    try {
      const r = await fetch('/api/pass?session_id=' + encodeURIComponent(id));
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      unlocked = d.valid;
      if (d.valid) {
        localStorage.setItem(PASS, id);
        if (fromStripe) note = `Payment received. Your pass runs until ${E.showDate(Math.floor(d.expires / 864e5))}. Bookmark this page to use it in another browser.`;
      } else { if (!fromStripe) localStorage.removeItem(PASS); note = d.reason; }
    } catch { note = 'We could not check your pass just now. Reload this page to try again.'; }
  }
  if (returning) {
    const saved = await db('readonly', s => s.get('file')).catch(() => null);
    if (saved) {
      load(saved.text, false);
      document.querySelectorAll('[data-col]').forEach((s, i) => { s.value = saved.cols[i]; });
      $('order').value = saved.order;
      run();
      // Keep the copy only if the pass check failed, so a reload can still finish the job.
      if (unlocked || !fromStripe) db('readwrite', s => s.delete('file')).catch(() => {});
    } else if (unlocked) note += ' Choose your file again to see the full report.';
    if (q.has('canceled')) history.replaceState(null, '', '/');
  } else if (result) render();
  if (note) say(note);
}

// ---------- Wiring ----------
$('file').onchange = e => { readFile(e.target.files[0]); e.target.value = ''; };
const drop = $('drop');
for (const t of ['dragover', 'drop']) addEventListener(t, e => e.preventDefault());
drop.addEventListener('dragover', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { drop.classList.remove('over'); readFile(e.dataTransfer.files[0]); });
$('sample').onclick = async () => {
  try { const r = await fetch('/sample.csv'); if (!r.ok) throw 0; load(await r.text(), true); }
  catch { say('The sample did not load. Check your connection and try again.'); }
};
document.querySelector('[data-col=date]').onchange = setOrder;
$('run').onclick = run;
$('print').onclick = () => print();
$('csv').onclick = () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([E.toCSV(kept())], { type: 'text/csv' })), download: 'duplicate-payments.csv' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
document.querySelector('.buy').onclick = buy;
start();

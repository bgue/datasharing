const $ = id => document.getElementById(id), make = (tag, text = '', more = {}, ...kids) => { const e = Object.assign(document.createElement(tag), more); if (text) e.textContent = text; e.append(...kids); return e; };
let key = sessionStorage.getItem('key') ?? '', book = null;
const news = (text, bad = false) => { $('news').textContent = text; $('news').className = bad ? 'bad' : ''; };
async function ask(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (r.ok) return r; const { message } = await r.json().catch(() => ({})); if (r.status === 401) out(); throw Error(message ?? 'That didn\'t work.');
}
/** Runs what a button does, and says so if it fails. */
const doing = f => async e => { e?.preventDefault?.(); news(''); try { await f(e); } catch (x) { news(x.message, true); } };
function out() { key = ''; sessionStorage.removeItem('key'); $('inside').hidden = true; $('enter').hidden = false; }
const day = t => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(t), time = t => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(t);

async function show() {
  const { forms } = await (await ask('forms')).json(); $('enter').hidden = true; $('inside').hidden = false;
  $('list').replaceChildren(...forms.map(card)); $('list').style.display = 'grid'; $('list').style.gap = '14px'; $('inside').style.display = $('inside').hidden ? '' : 'grid'; $('inside').style.gap = '22px';
}
function card(f) {
  const link = `${location.origin}/f/${f.id}`, over = f.ends !== null && f.ends < Date.now(), state = f.closed ? 'Closed' : over ? `Ended ${day(f.ends)}` : f.ends === null ? 'Open' : `Open until ${day(f.ends)}`, c = make('section', '', { className: 'card' }), rows = make('div');
  const sure = (label, really, f) => { const b = make('button', label, { type: 'button', className: 'quiet' }); b.onclick = doing(async () => { if (b.textContent === label) { b.textContent = really; return; } await f(); await show(); }); return b; }, act = (label, f) => make('button', label, { type: 'button', onclick: doing(f) });
  c.append(make('h2', f.title), make('p', `${state}. ${f.entries === 1 ? '1 entry' : `${f.entries.toLocaleString()} entries`}${f.latest ? `, the last ${time(f.latest)}` : ''}.`, { className: 'soft' }), make('label', 'Link', {}, make('input', '', { value: link, readOnly: true, onfocus: e => e.target.select() })),
    make('div', '', { className: 'row' }, act('Copy the link', async () => { await navigator.clipboard.writeText(link); news('Copied. Anyone who has the link can fill in the form.'); }), act('See the entries', () => entries(f, rows)), act('Download as CSV', async () => { const url = URL.createObjectURL(await (await ask(`forms/${f.id}/csv`)).blob()); make('a', '', { href: url, download: `${f.title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() || 'entries'}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); })),
    make('div', '', { className: 'row' }, act(f.closed || over ? 'Open it again' : 'Close it', async () => { await ask(`forms/${f.id}`, 'POST', f.closed || over ? { closed: false, ends: null } : { closed: true }); await show(); }), sure('Delete', `Delete it and ${f.entries === 1 ? 'its entry' : `all ${f.entries.toLocaleString()} entries`}?`, () => ask(`forms/${f.id}`, 'DELETE'))), rows);
  return c;
}
/** In a sheet that can be read, sorted and copied. */
async function entries(f, el) {
  if (el.firstChild) return el.replaceChildren();
  const all = []; let questions = f.questions; for (let after = 0; all.length < 20_000;) { const r = await (await ask(`forms/${f.id}/entries?after=${after}`)).json(); questions = r.questions; if (!r.entries.length) break; all.push(...r.entries); after = r.entries.at(-1).n; }
  if (!all.length) return news('Nobody has filled it in yet.');
  const { createGridlet } = await import('/files/gridlet.js'), box = make('div', '', { className: 'sheet' }); el.append(box);
  const names = ['handed in', ...questions], text = v => Array.isArray(v) ? v.join(', ') : v ?? null;
  await createGridlet(box, { assetBase: '/files/', readOnly: true, book: all.flatMap(e => e.rows.map(r => Object.fromEntries(names.map((n, i) => [n, i ? text(r[n]) : time(e.came)])))) });
}

$('enter').onsubmit = doing(async () => { key = $('key').value.trim(); await show(); sessionStorage.setItem('key', key); $('key').value = ''; });
async function look() {
  const r = await (await ask('forms', 'POST', { look: true, book, sheet: $('which').value })).json(); $('title').value = r.title;
  $('look').replaceChildren(make('p', `It asks for: ${r.questions.join(', ')}.`), ...(r.notes.length ? [make('ul', '', {}, ...r.notes.map(n => make('li', n)))] : []), make('p', 'What is already in the sheet stays with you. Anyone who has the link can fill in the form.', { className: 'soft' })); $('share').disabled = false;
}
$('file').onchange = doing(async () => {
  $('more').hidden = true; const f = $('file').files[0]; if (!f) return; try { book = JSON.parse(await f.text()); $('which').replaceChildren(...book.sheets.map(s => make('option', s.name, { value: s.name }))); } catch { throw Error('This isn\'t a file saved by Gridlet. Open it there and choose "Save a copy".'); }
  $('share').disabled = true; $('more').hidden = false; await look();
});
$('which').onchange = doing(async () => { $('share').disabled = true; $('look').replaceChildren(); await look(); });
$('new').onsubmit = doing(async () => {
  const d = $('ends').value, ends = d ? new Date(`${d}T23:59:59`).getTime() : null; await ask('forms', 'POST', { book, sheet: $('which').value, title: $('title').value, ends });
  $('new').reset(); $('more').hidden = true; await show(); news('Your link is ready. Copy it below.');
});
if (key) show().catch(() => out());

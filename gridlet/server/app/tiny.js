import { createTiny } from '/files/gridlet-tiny.js';
const $ = id => document.getElementById(id), note = $('note');
try {
  const asked = new URLSearchParams(location.search), show = asked.get('show') || undefined; if (asked.has('plain')) document.body.classList.add('plain');
  const got = await fetch(location.pathname.replace(/^\/t\/([\w-]+)\/?$/, (_, id) => `/${id.length === 12 ? 'g' : 's'}/${id}.gridlet`)); if (!got.ok) throw Error(got.status === 410 ? 'This isn\'t shared any more.' : got.status === 404 ? 'There is nothing here. Check the link.' : 'It can\'t be opened right now. Try again in a minute.');
  const book = await got.json(); document.title = $('title').textContent = decodeURIComponent(got.headers.get('X-Title'));
  // What was filled in stands behind the #, which browsers never send to a server.
  const values = Object.fromEntries(new URLSearchParams(location.hash.slice(1))), make = values => createTiny($('tiny'), { book, values, show }); let tiny, wrong = '';
  try { tiny = await make(values); } catch (e) { $('tiny').replaceChildren(); wrong = `What the link fills in was left out. ${e.message}`; tiny = await make({}); }
  $('said').textContent = wrong; note.hidden = true; $('copy').hidden = false; tiny.addEventListener('change', () => { $('said').textContent = ''; });
  $('copy').onclick = async () => {
    const { drawn } = await tiny.save(), given = new URLSearchParams(drawn.rows.flat().filter(c => c.in !== undefined && drawn.values[c.n] !== null).map(c => [c.n, drawn.values[c.n]])), link = `${location.origin}${location.pathname}${location.search}#${given}`;
    try { await navigator.clipboard.writeText(link); $('said').textContent = 'Copied. Whoever opens the link sees these numbers.'; } catch { history.replaceState(null, '', link); $('said').textContent = 'The address of this page now has these numbers. Copy it from your browser.'; }
  };
} catch (e) { note.textContent = e instanceof TypeError ? 'There is no connection. Try again when you\'re online.' : e.message; }

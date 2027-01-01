import { createGridlet } from '/files/gridlet.js';
const here = location.pathname.replace(/\/$/, ''), note = document.getElementById('note');
try {
  const got = await fetch(here + '/book'); if (!got.ok) throw Error(got.status === 410 ? 'This form is closed.' : got.status === 404 ? 'There is no form here. Check the link.' : 'The form can\'t be opened right now. Try again in a minute.');
  const { title, sheet, book, browse } = await got.json(), name = book.sheets.find(s => s.id === sheet).name; document.title = title;
  await createGridlet(document.getElementById('form'), { assetBase: '/files/', book, trusted: false, extensions: ['questions'], services: { here: { url: here + '/entries' } }, forms: { [name]: { service: 'here', title, mode: 'collect', browse } } });
  note.hidden = true;
} catch (e) { note.textContent = e instanceof TypeError ? 'There is no connection. Try again when you\'re online.' : e.message; }

const $ = id => document.getElementById(id);
const rows = [...document.querySelectorAll('tbody tr')];
function apply() {
  const a = $('area').value, k = $('kind').value;
  let shown = 0;
  for (const r of rows) { const on = (!a || r.dataset.area === a) && (!k || r.dataset.kind === k); r.hidden = !on; shown += on; }
  $('count').textContent = shown ? `${shown.toLocaleString('en-US')} filing${shown === 1 ? '' : 's'}` : 'No filings match. Try all types or another city.';
  const q = new URLSearchParams(); if (a) q.set('area', a); if (k) q.set('kind', k);
  const url = $('feed').dataset.feed + (q.size ? '?' + q : '');
  $('feed').textContent = `=IMPORTDATA("${url}")`;
  $('csv').href = new URL(url).pathname + (q.size ? '?' + q : '');
  localStorage.setItem('filter', JSON.stringify([a, k]));
}
try { [$('area').value, $('kind').value] = JSON.parse(localStorage.getItem('filter')) || ['', '']; } catch {}
for (const id of ['area', 'kind']) { if ($(id).selectedIndex < 0) $(id).value = ''; $(id).onchange = apply; }
apply();

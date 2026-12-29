/* liner-fig.js: the small drawings in the liner notes (step grids, piano keys, bars). LinerFig.draw(note.fig) -> svg */
const LinerFig = (() => {
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const T = (x, y, s, size, a, w) => `<text x="${x}" y="${y}" font-family="Inter, sans-serif" font-size="${size}" font-weight="${w || 600}" text-anchor="${a || 'middle'}">${esc(s)}</text>`;
function grid(f) {
  const n = Math.max(...f.rows.map((r) => r[1].length)), named = f.rows.some((r) => r[0]), x0 = named ? 52 : 0, W = n <= 5 ? 22 : (320 - x0) / n, H = f.text ? 22 : Math.min(22, Math.max(13, W)), gap = 4;
  let s = '';
  f.rows.forEach((r, j) => {
    const y = j * (H + gap); if (r[0]) s += T(0, y + H / 2 + 4, r[0], 11, 'start');
    if (f.text) {   // words that start at their own step
      s += `<rect x="${x0}" y="${y}" width="${n * W}" height="${H}" fill="none" stroke="#111" stroke-width=".8"/>`;
      const words = r[0] === 'Feels' ? [[0, 'home'], [4, 'open'], [8, 'tense'], [12, 'sad']] : [...r[1].matchAll(/[^.]+/g)].flatMap((m) => /^[A-Ziv]/.test(m[0]) && m[0].length > 1 ? [[m.index, m[0]]] : [...m[0]].map((c, i) => [m.index + i, c]));
      words.forEach(([i, w]) => { s += T(x0 + i * W + (w.length > 1 ? 3 : W / 2), y + 15, w === '>' ? '→' : w === '<' ? '←' : w, 11, w.length > 1 ? 'start' : 'middle', 700); });
      return;
    }
    for (let i = 0; i < r[1].length; i++) s += `<rect x="${(x0 + i * W + .6).toFixed(1)}" y="${y}" width="${(W - 1.2).toFixed(1)}" height="${H}" rx="${Math.min(2, W / 4)}" fill="${r[1][i] === 'x' ? '#111' : n > 12 && i % 8 < 4 ? '#ececec' : '#fff'}" stroke="#111" stroke-width=".7"/>`;
  });
  const w = n <= 5 ? x0 + n * W : 320, pad = (320 - w) / 2;
  return `<svg viewBox="${-pad - 1} -1 322 ${f.rows.length * (H + gap) - gap + 2}">${s}</svg>`;
}
function keys(f) {
  const W = 320 / 7, wh = [0, 2, 4, 5, 7, 9, 11]; let s = '';
  wh.forEach((k, i) => { const l = f.on[k]; s += `<rect x="${i * W}" y="0" width="${W}" height="92" fill="${l ? '#d2d2d2' : '#fff'}" stroke="#111"/>` + (l ? T((i + .5) * W, 84, l, 12, 'middle', 800) : ''); });
  [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]].forEach(([k, i]) => { const l = f.on[k]; s += `<rect x="${i * W - 14}" y="0" width="28" height="56" fill="${l ? '#fff' : '#111'}" stroke="#111" stroke-width="${l ? 2.4 : 1}"/>` + (l ? T(i * W, 48, l, 12, 'middle', 800) : ''); });
  return `<svg viewBox="-1.5 -1.5 323 95">${s}</svg>`;
}
function bars(f) {
  const n = f.v.length, W = 320 / n, w = Math.min(34, W * .62);
  return `<svg viewBox="0 0 320 100"><path d="M0 80.5H320" stroke="#111"/>${f.v.map((v, i) => `<rect x="${(i + .5) * W - w / 2}" y="${80 - v * 76}" width="${w}" height="${v * 76}" fill="#111"/>` + T((i + .5) * W, 95, f.lab[i], 11)).join('')}</svg>`;
}
// where the overtones of a sound fall: one row of marks for each sound
function marks(f) {
  const s = f.rows.map((r, j) => T(0, j * 42 + 22, r[0], 11, 'start') + `<path d="M84 ${j * 42 + 32}H320" stroke="#111" stroke-width=".8"/>` + r[1].map((v, i) => `<rect x="${(86 + (v - 1) / 7.2 * 228).toFixed(1)}" y="${j * 42 + 4 + i * 2}" width="4" height="${28 - i * 2}" fill="#111"/>`).join('')).join('');
  return `<svg viewBox="-1 0 322 ${f.rows.length * 42 - 6}">${s}</svg>`;
}
return { esc, draw: (f) => ({ grid, keys, bars, marks })[f.t](f) };
})();

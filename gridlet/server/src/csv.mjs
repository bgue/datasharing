/** Excel and others take a text that begins like this for a formula. Where lists are written with semicolons, Excel also cuts there, and a tab or a new line may begin a cell too. */
const FORMULA = /(^|[;\t\r\n])([\s"']*)(?=[=+\-@])/g;
const one = v => { let t = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v); if (typeof v !== 'number') t = t.replace(FORMULA, "$1$2'").replace(/^[\t\r]/, "'$&"); return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const line = r => r.map(one).join(',') + '\r\n';
/** Opening the file can't run anything. In pieces, as there may be a lot. */
export function* csv(questions, entries) {
  yield '\ufeff' + line(['handed in', ...questions]);
  for (const e of entries) yield e.rows.map(r => line([new Date(e.came).toISOString(), ...questions.map(q => r[q])])).join('');
}

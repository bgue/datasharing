/** For Excel and others. A text that they would take for a formula gets a quote before it, so opening the file can't run anything. */
export function csv(questions, entries) {
  const one = v => { let t = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
  return '\ufeff' + [['handed in', ...questions], ...entries.flatMap(e => e.rows.map(r => [new Date(e.came).toISOString(), ...questions.map(q => r[q])]))].map(r => r.map(one).join(',') + '\r\n').join('');
}

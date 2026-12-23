// Duplicate-payment detection. Pure functions, no DOM, runs in the browser and in Node tests.

// ---------- CSV ----------
export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const delim = pickDelimiter(text);
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell.trim() === '') { cell = ''; quoted = true; }
    else if (c === delim) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

function pickDelimiter(text) {
  const head = text.slice(0, 5000).replace(/"[^"]*"/g, '');
  return [',', ';', '\t', '|'].map(d => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
}

// ---------- Columns ----------
const HINTS = {
  vendor: [/^(vendor|supplier|payee)( name)?$/i, /vendor.*name|supplier.*name|payee/i, /^(name|contact|contact ?name|paid to)$/i, /vendor|supplier/i],
  invoice: [/^(invoice|inv|bill)[ _.-]*(number|no\.?|num|#|id)?$/i, /invoice.*(no|num|#|ref)/i, /^(ref|reference|num|number|doc(ument)?)([ _.-]*(number|no\.?|num|#))?$/i],
  amount: [/^(amount|total|payment|paid)$/i, /(amount|total).*(paid|payment)|(paid|payment).*(amount|total)/i, /amount|total/i],
  date: [/^(payment|paid|pay)[ _-]*date$|^date[ _-]*paid$/i, /^date$/i, /date/i],
};

export function guessColumns(rows) {
  let best = { score: -1 };
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const used = new Set(), map = {};
    for (const field of ['invoice', 'date', 'amount', 'vendor']) {
      map[field] = -1;
      for (const re of HINTS[field]) {
        const i = rows[r].findIndex((h, n) => !used.has(n) && re.test(h) && !(field === 'vendor' && /id$|code|number/i.test(h)));
        if (i >= 0) { map[field] = i; used.add(i); break; }
      }
    }
    const score = Object.values(map).filter(i => i >= 0).length;
    if (score > best.score) best = { score, headerRow: r, map };
  }
  return best;
}

// ---------- Values ----------
export function parseAmount(raw) {
  let s = String(raw ?? '').trim();
  if (!/\d/.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || /^\D*[-\u2212]/.test(s) || /[-\u2212]$/.test(s) || /\bCR$/i.test(s);
  s = s.replace(/[^\d.,]/g, '').replace(/^[.,]+(?=\d{3})|[.,]+$/g, '');
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  let decimal = '';
  if (dot >= 0 && comma >= 0) decimal = dot > comma ? '.' : ',';
  else if (dot >= 0) decimal = s.indexOf('.') === dot ? '.' : '';
  else if (comma >= 0) decimal = s.indexOf(',') === comma && s.length - comma - 1 !== 3 ? ',' : '';
  if (decimal) {
    const at = s.lastIndexOf(decimal);
    s = s.slice(0, at).replace(/[.,]/g, '') + '.' + s.slice(at + 1);
  } else s = s.replace(/[.,]/g, '');
  const n = Math.round(parseFloat(s) * 100);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function guessDateOrder(values) {
  let first = 0, second = 0;
  for (const v of values) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(v || '');
    if (m && +m[1] > 12) first++;
    if (m && +m[2] > 12) second++;
  }
  if (first > second) return { order: 'dmy', certain: true };
  if (second > first) return { order: 'mdy', certain: true };
  return { order: 'mdy', certain: !values.some(v => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(v || '')) };
}

// Returns days since 1970-01-01, or null.
export function parseDate(raw, order = 'mdy') {
  const s = String(raw ?? '').trim();
  let y, m, d, x;
  if ((x = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/.exec(s))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})/.exec(s))) {
    [m, d] = order === 'dmy' ? [+x[2], +x[1]] : [+x[1], +x[2]];
    y = +x[3];
  } else if ((x = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{4}|\d{2})/i.exec(s))) [d, m, y] = [+x[1], MONTHS.indexOf(x[2].toLowerCase()) + 1, +x[3]];
  else if ((x = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/i.exec(s))) [m, d, y] = [MONTHS.indexOf(x[1].toLowerCase()) + 1, +x[2], +x[3]];
  else return null;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.getTime() / 864e5;
}

export function vendorKey(name) {
  return String(name ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/['.\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(the|incorporated|inc|llc|llp|ltd|limited|corporation|corp|company|co|plc|gmbh|pty|bv|sa)\b/g, ' ')
    .replace(/\s+/g, ' ').trim() || String(name ?? '').trim().toLowerCase();
}

const PLACEHOLDER = /^(NA|NONE|NULL|NIL|TBC|TBD|UNKNOWN|VARIOUS|SEEBELOW|0*)$/;

// Punctuation, case, "INV" prefixes and leading zeros do not make an invoice different.
export function invoiceKey(raw) {
  const s = String(raw ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (PLACEHOLDER.test(s)) return '';
  return s.replace(/^(INVOICE|INV|BILL)(NUMBER|NO)?(?=\d)/, '').replace(/^0+(?=.)/, '');
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

export function vendorsAlike(a, b) {
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length >= 5 && l.startsWith(s + ' ')) return true;
  if (s.length >= 4 && s.replace(/ /g, '') === l.replace(/ /g, '')) return true;
  return l.length >= 6 && 1 - editDistance(a, b) / l.length >= 0.84;
}

// Typing slips only. A changed digit is NOT a slip: 1041 and 1042 are normal consecutive invoices.
export function invoiceSlip(a, b) {
  if (a === b || a.length < 4 || b.length < 4) return null;
  const look = s => s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
  if (look(a) === look(b)) return 'look-alike characters';
  if (a.length === b.length) {
    const diff = [...a].flatMap((c, i) => (c !== b[i] ? [i] : []));
    if (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]) {
      // A swap that is also a tiny step in sequence (1012 / 1021) is weak evidence on short numbers.
      return a.length >= 5 ? 'two digits swapped' : null;
    }
    return null;
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (l.length - s.length === 1) {
    if (l.startsWith(s) && /[A-Z]/.test(l.at(-1))) return 'an extra letter on the end';
    if (s.length >= 5) for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return 'one character missing';
  }
  return null;
}

const digitsSwapped = (a, b) => a !== b && String(a).length === String(b).length &&
  Math.abs(a - b) % 9 === 0 && [...String(a)].sort().join('') === [...String(b)].sort().join('');

// ---------- Detection ----------
const RANK = { strong: 3, likely: 2, review: 1 };

export function analyze(rows, { headerRow, map, order }) {
  const pays = [];
  let skipped = 0;
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some(Boolean)) continue;
    const vendor = r[map.vendor] || '', amount = parseAmount(r[map.amount]);
    if (!vendor || !amount || /^(grand |sub)?total\b/i.test(vendor)) { skipped++; continue; }
    pays.push({
      line: i + 1, vendor, amount,
      invoice: map.invoice >= 0 ? r[map.invoice] || '' : '',
      date: map.date >= 0 ? parseDate(r[map.date], order) : null,
      vk: vendorKey(vendor), ik: map.invoice >= 0 ? invoiceKey(r[map.invoice]) : '',
    });
  }
  // Bank-style exports show money out as negative.
  if (pays.filter(p => p.amount < 0).length > pays.length / 2) for (const p of pays) p.amount = -p.amount;

  // A "number" reused across 3+ months is an account or contract reference, not an invoice.
  for (const g of bucket(pays, p => p.ik && p.amount > 0 && p.vk + '|' + p.ik).values()) {
    const months = new Set(g.filter(p => p.date != null).map(p => new Date(p.date * 864e5).toISOString().slice(0, 7)));
    if (months.size >= 3) for (const p of g) p.ik = '';
  }

  const out = pays.filter(p => p.amount > 0);
  const credits = pays.filter(p => p.amount < 0);
  const parent = new Map(out.map(p => [p, p]));
  const find = p => { while (parent.get(p) !== p) { parent.set(p, parent.get(parent.get(p))); p = parent.get(p); } return p; };
  const links = [];
  const link = (a, b, level, reason) => { links.push({ a, b, level, reason }); parent.set(find(a), find(b)); };

  // Same amount, same invoice number (any supplier).
  for (const g of bucket(out, p => p.ik && p.amount + '|' + p.ik).values()) pairs(g, (a, b) => {
    if (a.vk === b.vk) link(a, b, 'strong', 'Same supplier, invoice number and amount');
    else if (vendorsAlike(a.vk, b.vk)) link(a, b, a.ik.length >= 3 ? 'strong' : 'likely', 'Same invoice, supplier is on file under two names');
    else if (a.ik.length >= 5) link(a, b, 'likely', 'Same invoice number and amount under two different suppliers');
  });
  // Same supplier, same amount, invoice number differs or is missing.
  for (const g of bucket(out, p => p.vk + '|' + p.amount).values()) pairs(g, (a, b) => {
    if (a.ik && b.ik) {
      const slip = invoiceSlip(a.ik, b.ik);
      if (slip) link(a, b, 'likely', `Same supplier and amount, invoice number has ${slip}`);
    } else if (g.length === 2 && a.date != null && b.date != null && Math.abs(a.date - b.date) <= 14)
      link(a, b, 'review', 'Same supplier and amount within two weeks, invoice number missing');
  });
  // Same supplier and invoice, amount typed with digits swapped.
  for (const g of bucket(out, p => p.ik && p.vk + '|' + p.ik).values()) pairs(g, (a, b) => {
    if (digitsSwapped(a.amount, b.amount)) link(a, b, 'likely', 'Same invoice, amount has digits swapped');
  });

  const groups = new Map();
  for (const l of links) {
    const root = find(l.a);
    const g = groups.get(root) || { payments: new Set(), level: 'review', reason: '' };
    g.payments.add(l.a).add(l.b);
    if (!g.reason || RANK[l.level] > RANK[g.level]) { g.level = l.level; g.reason = l.reason; }
    groups.set(root, g);
  }

  const creditPool = bucket(credits, c => c.vk + '|' + -c.amount);
  const findings = [];
  let resolved = 0;
  for (const g of groups.values()) {
    const payments = [...g.payments].sort((a, b) => (a.date ?? 0) - (b.date ?? 0) || a.line - b.line);
    // Keep one payment as genuine (the largest); everything after that is at risk.
    const extra = payments.map(p => p.amount).sort((a, b) => b - a).slice(1);
    for (const p of payments) {
      const pool = creditPool.get(p.vk + '|' + p.amount);
      const at = extra.indexOf(p.amount);
      if (at < 0 || !pool) continue;
      const c = pool.findIndex(c => !c.ik || !p.ik || c.ik.includes(p.ik) || p.ik.includes(c.ik));
      if (c >= 0) { pool.splice(c, 1); extra.splice(at, 1); }
    }
    if (!extra.length) { resolved++; continue; }
    findings.push({ level: g.level, reason: g.reason, payments, atRisk: extra.reduce((s, n) => s + n, 0) });
  }
  findings.sort((a, b) => RANK[b.level] - RANK[a.level] || b.atRisk - a.atRisk);
  return {
    findings, resolved, skipped, checked: out.length,
    spend: out.reduce((s, p) => s + p.amount, 0),
    undated: map.date >= 0 ? out.filter(p => p.date == null).length : 0,
  };
}

function bucket(items, key) {
  const m = new Map();
  for (const it of items) { const k = key(it); if (k) m.has(k) ? m.get(k).push(it) : m.set(k, [it]); }
  return m;
}

// Every pair, capped so one enormous bucket cannot freeze the page.
function pairs(g, fn) {
  if (g.length < 2) return;
  for (let i = 0; i < g.length; i++) for (let j = i + 1; j < Math.min(g.length, i + 200); j++) fn(g[i], g[j]);
}

// ---------- Output ----------
export const money = cents => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const showDate = d => d == null ? 'no date' : new Date(d * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function toCSV(findings) {
  // A leading = + - @ would run as a formula when opened in Excel.
  const q = v => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const rows = [['Finding', 'Confidence', 'Reason', 'Possible overpayment', 'Supplier', 'Invoice', 'Date', 'Amount', 'Row in your file']];
  findings.forEach((f, i) => f.payments.forEach((p, n) => rows.push([
    i + 1, f.level, f.reason, n ? '' : (f.atRisk / 100).toFixed(2), p.vendor, p.invoice, showDate(p.date), (p.amount / 100).toFixed(2), p.line])));
  return '\uFEFF' + rows.map(r => r.map(q).join(',')).join('\r\n');
}

export function letter(f) {
  const lines = f.payments.map(p => `  - ${showDate(p.date)}: ${money(p.amount)}, invoice ${p.invoice || '(no number recorded)'}`);
  return `Subject: Possible duplicate payment, invoice ${f.payments[0].invoice || '(see below)'}

Hello,

While reviewing our payments to ${f.payments[0].vendor}, we found what looks like a duplicate:

${lines.join('\n')}

Could you check these against our account? If ${money(f.atRisk)} was overpaid, please refund it or confirm a credit note. If each payment settles a separate invoice, please send copies so we can correct our records.

Thank you,
`;
}

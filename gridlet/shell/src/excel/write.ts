import type { Book, Cell, Content, Id, Run, Sheet, Source, Style, Value } from '../c1';
import { letters, placer } from '../bridge/places';
import { isCell, sheetRef, shift, toExcel, type Facts } from './formula';
import { Looks } from './look';
import type { Aside, Stuck } from './read';
import { words } from './words';
import { esc } from './xml';
import { zip } from './zip';

/** What a saved book doesn't say: the answers in columns that a rule fills, from the first data row down, and answers that are lists. */
export interface Answers { rules: { sheet: Id; col: number; values: Value[] }[]; lists: { sheet: Id; row: number; col: number; value: Value }[] }
const ERRORS: Record<string, string> = { div0: '#DIV/0!', name: '#NAME?', function: '#NAME?', gone: '#REF!', none: '#N/A', number: '#NUM!', stale: '#N/A' };
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006';
const whole = (order: Run[]) => order.length === 1 && order[0]!.from === 0;

export async function write(book: Book, answers: Answers): Promise<{ bytes: Uint8Array; changed: string[]; left: string[] }> {
  const looks = new Looks(), strings = new Map<string, number>(), changed = new Set<string>(), left: string[] = []; let bare = 0, cut = false, uses = 0;
  const text = (s: string) => { if (s.length > 32767) { s = s.slice(0, 32767); cut = true; } let i = strings.get(s); if (i === undefined) strings.set(s, i = strings.size); uses++; return i; };
  const as: string[] = [];
  for (const s of book.sheets) { const base = s.name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet'; let n = base; for (let i = 2; as.some(o => o.toLowerCase() === n.toLowerCase()); i++) n = `${base.slice(0, 27)} ${i}`; if (n !== s.name) changed.add(words.renamed(s.name, n)); as.push(n); }
  const placed = book.sheets.map(s => {
    const row = placer(s.rowOrder).one, col = placer(s.colOrder).one, columns = s.columns.map(c => ({ ...c, at: col(c.id) })).filter(c => c.at >= 0).sort((a, b) => a.at - b.at);
    const cells = s.cells.map(c => ({ ...c, r: row(c.row), c: col(c.col) })).filter(c => c.r >= 0 && c.c >= 0).sort((a, b) => a.r - b.r || a.c - b.c);
    let last = -1; for (const c of cells) if (c.content && c.content.t !== 'blank') last = c.r;
    return { s, row, columns, cells, last, lower: !s.headings && columns.some(c => c.name) ? 1 : 0 };
  });
  const facts: Facts = { names: new Map(), sheets: placed.map(({ s, columns, last, lower }, i) => ({ name: s.name, as: as[i]!, columns: new Map(columns.filter(c => c.name).map(c => [c.name!.toLowerCase(), c.at])), first: s.headings, last, lower })) };
  const defined: string[] = [];
  for (const { name, at } of book.names) {
    const i = book.sheets.findIndex(s => s.id === at.sheet); if (i < 0) continue;
    const { lower } = facts.sheets[i]!, a = at.row + lower + 1, rows = at.rows === null ? null : a + at.rows - 1, end = at.cols === null ? 16383 : at.col + at.cols - 1;
    const area = `${sheetRef(as[i]!)}!` + (rows === null ? `$${letters(at.col)}:$${letters(end)}` : `$${letters(at.col)}$${a}` + (at.rows === 1 && at.cols === 1 ? '' : `:$${letters(end)}$${rows}`));
    let n = name.replace(/[^\p{L}\d_.]/gu, '_'); if (!/^[\p{L}_]/u.test(n) || isCell(n) || /^[rc]$/i.test(n)) n = '_' + n;
    if (defined.some(d => d.toLowerCase().startsWith(`<definedname name="${n.toLowerCase()}"`))) { facts.names.set(name.toLowerCase(), area); continue; }
    facts.names.set(name.toLowerCase(), n); defined.push(`<definedName name="${esc(n)}">${esc(area)}</definedName>`);
  }
  // Formulas that Excel knows and we don't are put back, as long as nothing has moved.
  const still = book.sheets.every(s => whole(s.rowOrder) && whole(s.colOrder)) && placed.every(p => !p.lower), kept = new Map<string, Stuck>();
  const old = book.ext?.excel as { stuck?: Stuck[]; names?: Aside[]; sheets?: string[] } | undefined;
  if (still && Array.isArray(old?.stuck) && JSON.stringify(old.sheets) === JSON.stringify(book.sheets.map(s => [s.id, s.name]))) {
    for (const k of old.stuck) kept.set(`${k.sheet} ${k.row} ${k.col}`, k);
    if (Array.isArray(old.names)) for (const { name, at, sheet } of old.names) defined.push(`<definedName name="${esc(name)}"${sheet ? ` localSheetId="${esc(sheet)}"` : ''}>${esc(at)}</definedName>`);
  }
  const lists = new Map(answers.lists.map(l => [`${l.sheet} ${l.row} ${l.col}`, l.value]));
  const named = (s?: Style): Style => { if (!s?.look) return s ?? {}; const { look, ...own } = s; return { ...book.looks.find(l => l.name.toLowerCase() === look!.toLowerCase())?.style, ...own }; };

  const sheets = placed.map(({ s, row, columns, cells, last, lower }, n) => {
    const out: string[] = [], tall = new Map(s.rows.map(r => [row(r.id), r])), hidden = new Set<number>(), byCol = new Map(columns.map(c => [c.at, c])), base = named(s.style); let right = 0;
    for (const h of s.hidden) for (let i = 0; i < h.count; i++) hidden.add(row(h.from + i));
    const one = (r: number, c: number, style: Style, v: Value | Content | undefined, formula: string | null): string => {
      const at = letters(c) + (r + 1); right = Math.max(right, c); let num = v?.t === 'date' ? v.v : null;
      const i = looks.of(style, num !== null && !style.format ? num % 1 ? 22 : 14 : 0), open = `<c r="${at}"${i ? ` s="${i}"` : ''}`, f = formula === null ? '' : `<f>${esc(formula)}</f>`;
      if (num !== null && num >= 2 && num < 61) num -= 1;
      if (num !== null && num < 0) { const d = new Date(Math.round((num - 25569) * 864e5)); return `${open} t="str">${f}<v>${Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)}</v></c>`; }
      switch (v?.t) {
        case 'number': case 'date': return `${open}>${f}<v>${num ?? v.v}</v></c>`;
        case 'text': return f ? `${open} t="str">${f}<v>${esc(v.v.slice(0, 32767))}</v></c>` : v.v ? `${open} t="s"><v>${text(v.v)}</v></c>` : `${open}/>`;
        case 'bool': return `${open} t="b">${f}<v>${v.v ? 1 : 0}</v></c>`;
        case 'problem': return `${open} t="e">${f}<v>${ERRORS[v.code] ?? '#VALUE!'}</v></c>`;
        default: return f ? `${open}>${f}</c>` : i ? `${open}/>` : '';
      }
    };
    const lines = new Map<number, Map<number, string>>(), put = (r: number, c: number, x: string) => { if (!x) return; let l = lines.get(r); if (!l) lines.set(r, l = new Map()); l.set(c, x); };
    const styleOf = (r: number, c: number, own?: Style): Style => ({ ...base, ...named(byCol.get(c)?.style), ...named(tall.get(r)?.style), ...named(own) });
    const written = (src: Source, r: number, c: number, down = 0) => toExcel(down ? shift(src.text, down, 0) : src.text, facts, n, r, c);
    const filled = new Set<number>(), spread: { r: number; c: number; v: Value & { t: 'list' }; style: Style }[] = [];
    for (const cell of cells as (Cell & { r: number; c: number })[]) {
      const { r, c, content } = cell, style = styleOf(r, c, cell.style); if (content) filled.add(r * 16384 + c);
      if (content?.t !== 'formula') {
        const k = kept.get(`${s.id} ${cell.row} ${cell.col}`);
        put(r + lower, c, one(r + lower, c, style, content, k && JSON.stringify(k.v) === JSON.stringify(content) ? foreignOut(k.text) : null)); continue;
      }
      const list = lists.get(`${s.id} ${cell.row} ${cell.col}`); if (list?.t === 'list') { bare++; spread.push({ r, c, v: list, style }); continue; }
      const f = written(content.src, r, c); if (f === null) bare++;
      put(r + lower, c, one(r + lower, c, style, cell.last, f));
    }
    for (const { r, c, v, style } of spread) v.v.forEach((x, i) => { const y = r + Math.floor(i / v.cols), z = c + i % v.cols; if (i === 0 || !filled.has(y * 16384 + z)) put(y + lower, z, one(y + lower, z, i ? styleOf(y, z) : style, x, null)); });
    for (const { at: c, rule, total } of columns) {
      const values = answers.rules.find(a => a.sheet === s.id && a.col === c)?.values;
      if (rule) for (let r = s.headings; r <= last; r++) if (!filled.has(r * 16384 + c)) { const f = written(rule, r, c, r - s.headings); if (f === null) bare++; put(r + lower, c, one(r + lower, c, styleOf(r, c), values?.[r - s.headings], f)); }
      if (total && last >= s.headings) { const f = written(total, last + 1, c); if (f === null) bare++; else { put(last + 1 + lower, c, one(last + 1 + lower, c, { ...styleOf(last + 1, c), bold: true, top: { width: 'thin', colour: '#808080' } }, undefined, f)); changed.add(words.totals); } }
    }
    if (lower) { changed.add(words.heads); for (const c of columns) if (c.name) put(0, c.at, one(0, c.at, { ...base, bold: true }, { t: 'text', v: c.name }, null)); } else if (s.headings && columns.some(c => c.name)) changed.add(words.namesGone);
    const rows = new Set(lines.keys()); for (const r of [...tall.keys(), ...hidden]) if (r >= 0) rows.add(r + lower);
    for (const r of [...rows].sort((a, b) => a - b)) {
      const t = tall.get(r - lower), look = t?.style ? looks.of(styleOf(r - lower, -1)) : 0, l = lines.get(r);
      out.push(`<row r="${r + 1}"${look ? ` s="${look}" customFormat="1"` : ''}${t?.px ? ` ht="${t.px * .75}" customHeight="1"` : ''}${hidden.has(r - lower) ? ' hidden="1"' : ''}>${l ? [...l].sort((a, b) => a[0] - b[0]).map(x => x[1]).join('') : ''}</row>`);
    }
    const down = (s.frozenRows ? s.frozenRows : 0) + lower, across = s.frozenCols, plain = looks.of(base), cols = columns.filter(c => c.px || c.style);
    const pane = down || across ? `<pane${across ? ` xSplit="${across}"` : ''}${down ? ` ySplit="${down}"` : ''} topLeftCell="${letters(across)}${down + 1}" activePane="${down && across ? 'bottomRight' : down ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView${n ? '' : ' tabSelected="1"'} workbookViewId="0">${pane ? pane + '</sheetView>' : '</sheetView>'}</sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + (cols.length ? `<cols>${cols.map(c => { const st = c.style ? looks.of({ ...base, ...named(c.style) }) : plain; return `<col min="${c.at + 1}" max="${c.at + 1}" width="${(c.px ?? 64) / 7}"${st ? ` style="${st}"` : ''} customWidth="1"/>`; }).join('')}</cols>` : '')
      + `<sheetData>${out.join('')}</sheetData></worksheet>`;
  });
  if (bare) changed.add(words.values(bare)); if (cut) changed.add(words.cut);
  if (book.scripts.length || book.sheets.some(s => s.buttons.length)) left.push(words.leftOut(words.scripts)); if (book.sheets.some(s => s.whens.length)) left.push(words.leftOut(words.whens)); if (book.sheets.some(s => s.columns.some(c => c.checks?.length))) left.push(words.leftOut(words.checks)); if (book.sheets.some(s => s.columns.some(c => c.beside))) left.push(words.leftOut(words.beside));

  const rel = (id: string, type: string, to: string) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${to}"/>`, rels = (x: string) => `${HEAD}<Relationships xmlns="${PACK}/relationships">${x}</Relationships>`;
  const kind = (p: string, t: string) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`;
  const bytes = await zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${kind('/xl/workbook.xml', 'sheet.main')}${kind('/xl/styles.xml', 'styles')}${kind('/xl/sharedStrings.xml', 'sharedStrings')}${sheets.map((_, i) => kind(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', rels(rel('rId1', 'officeDocument', 'xl/workbook.xml'))],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${as.map((a, i) => `<sheet name="${esc(a)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined.length ? `<definedNames>${defined.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels(sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('') + rel(`rId${sheets.length + 1}`, 'styles', 'styles.xml') + rel(`rId${sheets.length + 2}`, 'sharedStrings', 'sharedStrings.xml'))],
    ['xl/styles.xml', HEAD + looks.xml()],
    ['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${MAIN}" count="${uses}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`],
    ...sheets.map((x, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, x]),
  ]);
  return { bytes, changed: [...changed], left };
}
/** Functions that came after 2007 carry a mark in the file. */
const LATER = /\b(XLOOKUP|XMATCH|FILTER|SORT|SORTBY|UNIQUE|SEQUENCE|RANDARRAY|LET|LAMBDA|TEXTJOIN|CONCAT|IFS|SWITCH|MAXIFS|MINIFS|IFNA|DAYS|TEXTSPLIT|TEXTBEFORE|TEXTAFTER|VSTACK|HSTACK|TOCOL|TOROW|TAKE|DROP|STDEV\.[SP]|VAR\.[SP]|PERCENTILE\.(?:INC|EXC)|RANK\.(?:EQ|AVG)|MODE\.SNGL)(?=\s*\()/gi;
const foreignOut = (t: string) => t.replace(/"(?:[^"]|"")*"|[^"]+/g, p => p[0] === '"' ? p : p.replace(LATER, n => /^(FILTER|SORT)$/i.test(n) ? `_xlfn._xlws.${n}` : `_xlfn.${n}`));

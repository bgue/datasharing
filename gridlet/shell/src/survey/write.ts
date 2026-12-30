import type { Book, Check, Column, Sheet, Value } from '../c1';
import type { Host } from '../files/index';
import type { Report } from '../excel/worker';
import { iso, numeral } from '../forms/plain';
import { Cannot, type Find, type Known, theirs } from './formula';
import { EMAIL, TooMany, WHOLE } from './read';
import { words } from './words';

type Any = Record<string, unknown>;
const find = <K extends Check['check']>(all: Check[], k: K, f: (c: Extract<Check, { check: K }>) => boolean = () => true) => all.find(c => c.check === k && f(c as Extract<Check, { check: K }>)) as Extract<Check, { check: K }> | undefined;
const yesNo = (values: string[]) => values.length === 2 && values[0] === 'true' && values[1] === 'false';
/** One sheet as a SurveyJS form: a question for each column with a name. */
export async function write(host: Host, book: Book, sheet: Sheet): Promise<{ survey: Any; report: Report }> {
  const at = (c: Column) => host.at(book, sheet.id, 'col', c.id), left: string[] = [], groups = new Map<string, string[]>(), add = (k: string, n: string) => { (groups.get(k) ?? groups.set(k, []).get(k)!).push(n); };
  const head = (c: Column) => { if (c.name || !sheet.headings) return c.name; const x = sheet.cells.find(x => x.col === c.id && host.at(book, sheet.id, 'row', x.row) === sheet.headings - 1)?.content; return x?.t === 'text' ? x.v.trim() : undefined; };
  const cols = [...sheet.columns, ...sheet.headings ? [...new Set(sheet.cells.map(x => x.col))].filter(id => !sheet.columns.some(c => c.id === id)).map((id): Column => ({ id })) : []];
  const all = cols.map(c => ({ c, label: head(c), at: at(c), checks: c.checks ?? [] })).filter((x): x is typeof x & { label: string } => !!x.label && x.at >= 0).sort((a, b) => a.at - b.at); if (!all.length) throw new TooMany(words.nothing);
  const nameOf = (x: (typeof all)[number]) => find(x.checks, 'question')?.name ?? x.label;
  const known = new Map<string, Known>(all.map(x => [x.label.toLowerCase(), { to: nameOf(x) }])), look: Find = n => known.get(n.toLowerCase()) ?? null;
  const elements: Any[] = [];
  for (const x of all) {
    const { c, checks } = x, name = nameOf(x), q = find(checks, 'question'), out: Any = { type: 'text', name }; elements.push(out);
    if (q?.text || q?.name && q.name !== x.label) out.title = q?.text ?? x.label; if (q?.help) out.description = q.help;
    const rule = (key: string, src: { text: string; dialect: string } | undefined, never = false) => { if (!src) return; try { if (src.dialect !== 'patter') throw new Cannot(); out[key] = theirs(src.text, look); } catch (e) { if (!(e instanceof Cannot)) throw e; left.push((never ? words.never : words.condition)(key, name, src.text)); } };
    const show = find(checks, 'show')?.when; if (show?.text === 'no') out.visible = false; else rule('visibleIf', show);
    if (c.rule) { out.type = 'expression'; rule('expression', c.rule, true); if (!out.expression) { elements.pop(); left.pop(); add('worked', name); } continue; }
    const change = find(checks, 'change')?.when; if (change?.text === 'no') out.readOnly = true; else rule('enableIf', change);
    if (find(checks, 'needed', c => !c.when)) out.isRequired = true; else rule('requiredIf', find(checks, 'needed')?.when, true);
    if (q?.long) out.type = 'comment'; if (find(checks, 'photo')) { out.type = 'file'; out.acceptedTypes = 'image/*'; }
    const list = find(checks, 'list'), number = find(checks, 'number'), date = find(checks, 'date'), from = find(checks, 'from'), validators: Any[] = [];
    if (list && !list.many && yesNo(list.values)) { out.type = 'boolean'; if (list.texts && list.texts.join() !== 'Yes,No') [out.labelTrue, out.labelFalse] = list.texts; }
    else if (list) { out.type = list.many ? 'checkbox' : list.values.length > 5 ? 'dropdown' : 'radiogroup'; out.choices = list.values.map((v, i) => { const value = numeral(v) ?? v, text = list.texts?.[i]; return text && text !== v ? { value, text } : value; }); }
    else if (from) {
      const s = book.sheets.find(s => s.id === from.sheet), col = s ? host.at(book, s.id, 'col', from.column) : -1, rows = s && col >= 0 ? (await host.read({ sheet: s.id, row: 0, col, rows: null, cols: 1 })).slice(s.headings).map(r => r[0]!) : [];
      const choices = [...new Set(rows.filter((v): v is Value & { v: string | number } => v.t === 'text' && !!v.v || v.t === 'number').map(v => v.v))]; if (choices.length && choices.length <= 10_000) { out.type = 'dropdown'; out.choices = choices; add('frozen', name); } else add('choices', name);
    }
    if (number) { out.inputType = 'number'; if (number.min !== undefined) out.min = number.min; if (number.max !== undefined) out.max = number.max; if (number.whole) validators.push({ type: 'regex', regex: WHOLE }); }
    if (date) { out.inputType = 'date'; if (date.min !== undefined) out.min = iso(Math.floor(date.min)); if (date.max !== undefined) out.max = iso(Math.floor(date.max)); }
    for (const p of checks) if (p.check === 'pattern') {
      const size = /^\(\?s:\.\{(\d+),(\d*)\}\)$/.exec(p.regex), any = /^(\(\?i\))?\(\?s:\.\*\)\(\?:(.*)\)\(\?s:\.\*\)$/s.exec(p.regex), i = p.regex.startsWith('(?i)');
      validators.push(p.regex === EMAIL ? { type: 'email' } : size ? { type: 'text', ...(+size[1]! ? { minLength: +size[1]! } : {}), ...(size[2] ? { maxLength: +size[2] } : {}) } : { type: 'regex', regex: any ? any[2]! : `^(?:${i ? p.regex.slice(4) : p.regex})$`.replace(/^\^\(\?:([^|]*)\)\$$/, '^$1$'), ...(i ? { caseInsensitive: true } : {}) });
    } else if (p.check === 'script') add('script', name);
    if (validators.length) out.validators = validators;
  }
  const group = (k: string, f: (all: string[]) => string) => groups.has(k) ? [f(groups.get(k)!)] : [];
  left.push(...group('worked', words.worked), ...group('script', words.script), ...group('choices', words.choices), ...book.sheets.length > 1 ? [words.sheets(book.sheets.length - 1)] : []);
  return { survey: { title: book.sheets.length === 1 && book.name || sheet.name, pages: [{ name: 'page1', elements }] }, report: { summary: words.saved(elements.length), changed: group('frozen', words.frozen), left } };
}

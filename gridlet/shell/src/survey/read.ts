import type { Book, Check, Column } from '../c1';
import type { Report } from '../excel/worker';
import { COLS, ROWS } from '../bridge/places';
import { goodName, sheetName } from '../files/csv';
import { fromIso, numeral } from '../forms/plain';
import { type Any, is, list } from './is';
import { Cannot, type Find, type Known, ours } from './formula';
import { words } from './words';

const scalar = (v: unknown): v is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof v), num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : undefined;
const MOST = 2000, DEEP = 30, CHOICES = 10_000;
export const EMAIL = '[^\\s@]+@[^\\s@]+\\.[^\\s@]+', WHOLE = '^-?\\d+$';

/** Settings that only change how a form looks or feels; they go together in one line. */
const LOOKS = new Set('width minWidth maxWidth indent rightIndent startWithNewLine titleLocation descriptionLocation hideNumber showNumber number cols colCount rows autoGrow allowResize size placeholder placeHolder optionsCaption state innerIndent questionTitleLocation questionTitleWidth errorLocation showTitle textWrapEnabled itemSize inputSize showProgressBar progressBarType progressBarLocation showQuestionNumbers questionsOnPageMode questionTitlePattern questionStartIndex requiredText requiredMark questionErrorLocation widthMode fitToContainer logo logoWidth logoHeight logoFit logoPosition headerView backgroundImage backgroundOpacity firstPageIsStarted firstPageIsStartPage focusFirstQuestionAutomatic autoFocusFirstQuestion focusOnFirstError autoFocusFirstError goNextPageAutomatic autoAdvanceEnabled showNavigationButtons navigationButtonsVisibility showPrevButton showTOC tocLocation showPreviewBeforeComplete completeText pagePrevText pageNextText startSurveyText showCompletedPage showCompletePage maxTextLength maxOthersLength checkErrorsMode textUpdateMode locale renderAs swapOrder displayMode rateType scaleMode rateColorMode showLabel imageFit imageHeight imageWidth minImageHeight maxImageHeight minImageWidth maxImageWidth searchEnabled searchMode allowClear showClearButton closeOnSelect hideSelectedItems choicesOrder separateSpecialChoices showSelectAllItem hasSelectAll selectAllText displayStyle currency format maximumFractionDigits minimumFractionDigits precision useGrouping autocomplete autoComplete dataList inputFormat step showCharacterCount acceptCarriageReturn progressBarShowPageTitles progressBarShowPageNumbers progressBarShowNavigationText progressBarInheritWidthFrom commentPlaceholder cssClasses useDisplayValuesInTitle useDisplayValuesInDynamicTexts navigationTitle navigationDescription correctAnswer themeVariables theme'.split(' '));
const COMMON = 'type name title description valueName isRequired requiredIf visible visibleIf enableIf readOnly validators requiredErrorText'.split(' ');
const PICK = 'choices choicesMin choicesMax choicesStep showNoneItem hasNone noneText showOtherItem hasOther otherText otherErrorText otherPlaceholder otherPlaceHolder'.split(' ');
const KINDS: Record<string, string[]> = {
  text: ['inputType', 'min', 'max', 'maxLength', 'minErrorText', 'maxErrorText'], comment: ['maxLength'], dropdown: PICK, radiogroup: PICK, checkbox: PICK, tagbox: PICK, imagepicker: [...PICK, 'multiSelect'],
  boolean: ['labelTrue', 'labelFalse', 'valueTrue', 'valueFalse'], rating: ['rateMin', 'rateMax', 'rateStep', 'rateCount', 'rateValues', 'autoGenerate', 'minRateDescription', 'maxRateDescription'], expression: ['expression'], file: ['acceptedTypes', 'storeDataAsText', 'waitForUpload', 'allowMultiple', 'maxSize', 'sourceType', 'allowImagesPreview'],
};
const AS_TEXT = new Set(['datetime-local', 'datetime', 'time', 'month', 'week', 'color', 'password']);

/** JavaScript's way of writing patterns to Rust's, or null for what only the former has. SurveyJS looks anywhere in the text; our checks are about all of it. */
export function pattern(source: string, anyCase = false): string | null {
  if (/\(\?(=|!|<[=!])|\\[1-9]|\\k|\\c/.test(source)) return null;
  try { new RegExp(source.replace(/\\([^\w\s^$\\.*+?()[\]{}|/])/g, (_, c: string) => c === '-' ? '\\x2d' : c), 'u'); } catch { return null; }
  let out = '', within = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!; if (c === '\\') { out += c + (source[++i] ?? ''); continue; }
    if (!within && c === '[') { within = true; out += c; if (source[i + 1] === '^') { out += '^'; i++; } } else if (within && c === ']') { within = false; out += c; }
    else out += within && '[&~'.includes(c) ? '\\' + c : c;
  }
  const whole = /^\^((?:[^|]|\\\|)*[^\\|])\$$/.exec(out); // so that common ones stay readable
  return (anyCase ? '(?i)' : '') + (whole ? whole[1] : `(?s:.*)(?:${out})(?s:.*)`);
}

interface Question { el: Any; name: string; type: string; show: string[]; change: string[]; column: number }
export function read(survey: Any, region: string, file: string): { book: Book; report: Report } {
  const all: Question[] = [], left: string[] = [], changed: string[] = [], groups = new Map<string, string[]>(), settings = new Map<string, string[]>(), looks = new Set<string>(), form = new Set<string>();
  const add = (m: Map<string, string[]>, k: string, name: string) => { const l = m.get(k) ?? m.set(k, []).get(k)!; if (!l.includes(name)) l.push(name); }, told = (k: string) => groups.get(k) ?? [];
  /** A text, or one for each language. */
  const say = (v: unknown): string | undefined => {
    if (is(v)) { const own = region.split('-')[0]!, found = [v[region], v[own], own === 'en' ? undefined : null, v.default, v.en, ...Object.values(v)].find(t => typeof t === 'string' && t); if (Object.values(v).length > 1) add(groups, 'language', ''); return found as string | undefined; }
    return typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined;
  };
  /** Everything an element says that nobody used is told. */
  const rest = (el: Any, used: string[], name: string | null) => { for (const [k, v] of Object.entries(el)) if (!used.includes(k) && v !== false && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) { if (LOOKS.has(k)) looks.add(k); else if (name === null) form.add(k); else add(settings, k, name); } };
  const walk = (elements: unknown, show: string[], change: string[], deep: number) => {
    for (const el of list(elements)) {
      if (!is(el)) continue; const type = typeof el.type === 'string' ? el.type : '', name = typeof el.name === 'string' && el.name.trim() ? el.name.trim() : typeof el.name === 'number' ? String(el.name) : `question${all.length + 1}`;
      const shows = [...show, ...typeof el.visibleIf === 'string' && el.visibleIf.trim() ? [el.visibleIf] : el.visible === false ? ['false'] : []], changes = [...change, ...typeof el.enableIf === 'string' && el.enableIf.trim() ? [el.enableIf] : el.readOnly === true ? ['false'] : []];
      if (type === 'panel' && deep < DEEP) { rest(el, ['type', 'name', 'elements', 'questions', 'visible', 'visibleIf', 'readOnly', 'enableIf', 'title', 'description'], name); if (say(el.title) || say(el.description)) add(groups, 'headings', say(el.title) ?? name); walk(el.elements, shows, changes, deep + 1); continue; }
      if (!Object.hasOwn(KINDS, type) || type === 'file' && !/image|jpe?g/i.test(String(el.acceptedTypes))) { add(settings, `kind:${type || '?'}`, name); continue; }
      const key = typeof el.valueName === 'string' && el.valueName.trim() ? el.valueName.trim() : name;
      if (all.some(q => q.name === key)) { add(groups, 'twice', name); continue; }
      if (all.length >= Math.min(MOST, COLS)) throw new TooMany(words.tooMany);
      all.push({ el, name: key, type, show: shows, change: changes, column: all.length });
    }
  };
  const pages = list(survey.pages).filter(is);
  // A page is a panel, as far as its questions go.
  for (const [i, p] of pages.entries()) walk([{ ...p, type: 'panel', name: say(p.name) ?? `page${i + 1}`, elements: [...list(p.elements), ...list(p.questions)] }], [], [], 0);
  walk(survey.elements, [], [], 0); walk(survey.questions, [], [], 0);
  rest(survey, ['pages', 'elements', 'questions', 'title'], null);
  if (!all.length) throw new TooMany(words.empty([...settings.keys()].filter(k => k.startsWith('kind:')).map(k => k.slice(5))));
  if (pages.length > 1) changed.push(words.pages(pages.length));

  // Names first, because rules may look ahead.
  const taken = new Set<string>(), names = all.map(q => { const n = columnName(q.name, taken); taken.add(n.toLowerCase()); return n; });
  const picks = (q: Question): { values: string[]; texts: string[]; numerals: boolean } => {
    const { el } = q, values: string[] = [], texts: string[] = []; let numerals = false;
    const put = (v: unknown, text?: string) => { if (!scalar(v) || v === '' || values.length >= CHOICES || values.some(o => o.toLowerCase() === String(v).toLowerCase())) return; if (typeof v === 'string' && numeral(v) !== null) numerals = true; values.push(String(v)); texts.push(text ?? String(v)); };
    if (q.type === 'boolean') { const t = scalar(el.valueTrue) ? el.valueTrue : true, f = scalar(el.valueFalse) ? el.valueFalse : false; put(t, say(el.labelTrue) ?? 'Yes'); put(f, say(el.labelFalse) ?? 'No'); }
    else if (q.type === 'rating' && !list(el.rateValues).length) { const from = num(el.rateMin) ?? 1, step = Math.max(num(el.rateStep) ?? 1, 1e-3), to = num(el.rateMax) ?? (num(el.rateCount) !== undefined ? from + (num(el.rateCount)! - 1) * step : 5); for (let i = 0; i < 1000 && from + i * step <= to + 1e-9; i++) put(+(from + i * step).toFixed(6)); }
    else {
      for (const c of list(q.type === 'rating' ? el.rateValues : el.choices)) if (is(c)) { put(c.value, say(c.text)); for (const k of Object.keys(c)) if (!['value', 'text'].includes(k)) add(settings, `choices.${k}`, q.name); } else put(c);
      const from = num(el.choicesMin), to = num(el.choicesMax), step = Math.max(num(el.choicesStep) ?? 1, 1e-3); if (to !== undefined) for (let i = 0; i < 1000 && (from ?? 0) + i * step <= to; i++) put((from ?? 0) + i * step);
      if ((el.showNoneItem || el.hasNone) && values.length) put('none', say(el.noneText) ?? 'None');
      if ((el.showOtherItem || el.hasOther) && values.length) { put('other', say(el.otherText) ?? 'Other'); add(groups, 'other', q.name); }
    }
    // What the ends of a scale mean.
    if (q.type === 'rating' && values.length) for (const [k, i] of [['minRateDescription', 0], ['maxRateDescription', values.length - 1]] as const) { const t = say(el[k]); if (t) texts[i] = `${texts[i]}: ${t}`; }
    return { values, texts, numerals };
  };
  const chosen = all.map(q => Object.hasOwn(KINDS, q.type) && !['text', 'comment', 'expression', 'file'].includes(q.type) ? picks(q) : null), severalOf = (q: Question) => q.type === 'checkbox' || q.type === 'tagbox' || q.type === 'imagepicker' && q.el.multiSelect === true;
  const kept = all.map(q => q.type === 'comment' || list(q.el.validators).some(v => is(v) && ['regex', 'email', 'text'].includes(String(v.type))) || (num(q.el.maxLength) ?? 0) > 0);
  const known = new Map<string, Known>(all.map((q, i) => [q.name.toLowerCase(), { to: names[i]!, ...(severalOf(q) ? { many: chosen[i]!.values } : {}), ...(kept[i] ? { text: true } : {}), ...(q.type === 'boolean' && chosen[i]!.values.join() === 'true,false' ? { yes: true } : {}), ...(q.type === 'text' && q.el.inputType === 'date' ? { date: true } : {}) }]));
  const find: Find = n => known.get(n.toLowerCase()) ?? null;
  const when = (key: string, q: Question, rules: string[], never = false): string | null => {
    const good = rules.filter(r => { if (r !== 'false') try { ours(r, find); } catch (e) { if (!(e instanceof Cannot)) throw e; left.push((never ? words.never : words.condition)(key, q.name, r)); return false; } return true; });
    return !good.length ? null : good.includes('false') ? 'no' : ours(good.map(g => `(${g})`).join(' and '), find);
  };
  const source = (text: string) => ({ text, dialect: 'patter' as const });

  const columns = all.map((q, i): Column => {
    const { el, type, name } = q, checks: Check[] = [], title = say(el.title), help = say(el.description); rest(el, [...COMMON, ...KINDS[type]!], name);
    if ([title, help].some(t => t && /\{[^{}]+\}/.test(t))) add(groups, 'piped', name);
    if (names[i] !== name) changed.push(words.renamed(name, names[i]!));
    if (title && title !== names[i] || help || names[i] !== name || type === 'comment') checks.push({ check: 'question', ...(title && title !== names[i] ? { text: title } : {}), ...(help ? { help } : {}), ...(names[i] !== name ? { name } : {}), ...(type === 'comment' ? { long: true } : {}) });
    const show = when('visibleIf', q, q.show), change = when('enableIf', q, q.change), base = { id: i, name: names[i]! };
    if (show) checks.push({ check: 'show', when: source(show) });
    if (type === 'expression') {
      let rule: string | null = null; if (typeof el.expression === 'string') try { rule = ours(el.expression, find); } catch (e) { if (!(e instanceof Cannot)) throw e; left.push(words.never('expression', name, el.expression)); }
      return { ...base, ...(rule ? { rule: source(rule) } : {}), ...(checks.length ? { checks } : {}) };
    }
    if (type === 'file') { checks.push({ check: 'photo' }); if (el.allowMultiple === true) add(settings, 'allowMultiple', name); }
    if (change) checks.push({ check: 'change', when: source(change) });
    if (el.isRequired === true) checks.push({ check: 'needed' }); else if (typeof el.requiredIf === 'string' && el.requiredIf.trim()) { const w = when('requiredIf', q, [el.requiredIf], true); if (w) checks.push({ check: 'needed', when: source(w) }); }
    if (chosen[i]) {
      const { values, texts, numerals } = chosen[i]!, plain = texts.every((t, k) => t === values[k]); if (values.length) checks.push({ check: 'list', values, ...(plain ? {} : { texts }), ...(severalOf(q) ? { many: true } : {}) });
      if (numerals) add(groups, 'numerals', name); if (['radiogroup', 'rating', 'boolean', 'imagepicker'].includes(type)) add(groups, 'lists', name);
    }
    const input = type === 'text' && typeof el.inputType === 'string' ? el.inputType : '', limit = { number: input === 'number' || input === 'range', min: undefined as number | undefined, max: undefined as number | undefined, whole: false }, patterns: string[] = [];
    const tighter = (min?: number, max?: number) => { if (min !== undefined) limit.min = Math.max(min, limit.min ?? min); if (max !== undefined) limit.max = Math.min(max, limit.max ?? max); };
    if (limit.number) { tighter(num(el.min), num(el.max)); for (const k of ['min', 'max']) if (el[k] !== undefined && num(el[k]) === undefined) add(settings, k, name); }
    else if (input === 'date') {
      const day = (k: string) => { const v = el[k]; if (v === undefined) return {}; const d = typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v) ? fromIso(v.slice(0, 10)) : NaN; if (Number.isNaN(d)) { add(settings, k, name); return {}; } return { [k]: d }; };
      checks.push({ check: 'date', ...day('min'), ...day('max') });
    } else { if (AS_TEXT.has(input)) add(groups, 'asText', name); for (const k of ['min', 'max']) if (el[k] !== undefined) add(settings, k, name); }
    const most = num(el.maxLength) ?? 0; if (most > 0) patterns.push(`(?s:.{0,${Math.min(most, 1000)}})`);
    for (const v of list(el.validators)) {
      if (!is(v)) continue; const t = String(v.type).replace(/validator$/, ''); if (v.text) add(groups, 'ownWords', name);
      const extra = (used: string[]) => { for (const k of Object.keys(v)) if (!['type', 'text', ...used].includes(k) && v[k] !== true && v[k] !== null) add(settings, `validators.${k}`, name); };
      if (t === 'numeric') { limit.number = true; tighter(num(v.minValue), num(v.maxValue)); extra(['minValue', 'maxValue']); }
      else if (t === 'text') { const a = Math.min(1000, Math.max(0, num(v.minLength) ?? 0)), b = num(v.maxLength) ?? 0; if (a || b > 0) patterns.push(`(?s:.{${a},${b > 0 ? Math.min(1000, Math.max(a, b)) : ''}})`); extra(['minLength', 'maxLength']); }
      else if (t === 'email') patterns.push(EMAIL);
      else if (t === 'regex' && typeof v.regex === 'string') { if (limit.number && v.regex === WHOLE) limit.whole = true; else { const p = pattern(v.regex, v.caseInsensitive === true || v.insensitive === true); if (p === null) add(settings, `validators.regex ${v.regex}`, name); else patterns.push(p); } extra(['regex', 'caseInsensitive', 'insensitive']); }
      else add(settings, `validators.${t}`, name);
    }
    if (limit.number) { const { min, max, whole } = limit; checks.push({ check: 'number', ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), ...(whole ? { whole } : {}) }); } else for (const regex of patterns) checks.push({ check: 'pattern', regex });
    return { ...base, ...(checks.length ? { checks } : {}) };
  });

  const title = say(survey.title), group = (k: string, f: (all: string[]) => string) => told(k).length ? [f(told(k))] : [];
  changed.push(...group('lists', words.asLists), ...group('asText', words.asText), ...group('numerals', words.numerals), ...group('ownWords', words.ownWords), ...group('piped', words.piped), ...group('language', () => words.language));
  left.unshift(...[...settings].filter(([k]) => k.startsWith('kind:')).map(([k, l]) => words.kind(k.slice(5), l)), ...group('twice', words.twice));
  left.push(...group('other', words.other), ...group('headings', words.headings), ...[...settings].filter(([k]) => !k.startsWith('kind:')).map(([k, l]) => words.setting(k, l)), ...form.size ? [words.formSettings([...form])] : [], ...looks.size ? [words.looks([...looks])] : []);
  const sheet = sheetName(title ?? file.replace(/\.json$/i, ''));
  return { report: { summary: words.opened(all.length), changed, left }, book: { gridlet: '0.1', name: title ?? sheet, region, names: [], looks: [], scripts: [], sheets: [{ id: 's1', name: sheet, rowOrder: [{ from: 0, count: ROWS }], colOrder: [{ from: 0, count: COLS }], nextRow: ROWS, nextCol: COLS, headings: 0, frozenRows: 0, frozenCols: 0, columns, rows: [], hidden: [], cells: [], whens: [], buttons: [] }] } };
}
export class TooMany extends Error {}

/** A name that a column may have: `q1` is also a cell, so it becomes `q_1`. */
function columnName(name: string, taken: Set<string>): string {
  const cut = (s: string, n: number) => [...s].slice(0, n).join('').trim(); let n = cut(name.replace(/[[\]"!'\s]+/g, ' ').replace(/:/g, ' ').trim(), 90) || 'question';
  if (!goodName(n)) n = /^[a-z]+\d+$/i.test(n) ? n.replace(/\d/, '_$&') : /^\p{N}/u.test(n) ? `q_${n}` : `${n}_`;
  const base = n; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} (${i})`; return n;
}

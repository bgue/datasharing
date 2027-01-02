import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import { type Csv, detect, peek, type Table } from './csv';
import { type Host, type Kind, look, type More, open, type Opening, type Report, save, type Saving } from './index';
import { dateText } from './csv';
import { words } from './words';

export const css = `
.peek{overflow:auto;border:1px solid var(--lines);border-radius:9px}
.peek table{border-collapse:collapse;font-size:calc(15px*var(--times));min-width:100%}
.peek :is(th,td){padding:6px 12px;border-bottom:1px solid var(--lines);text-align:left;white-space:nowrap;max-width:190px;overflow:hidden;text-overflow:ellipsis}
.peek tr:last-child td{border-bottom:0}
.peek :is(th,td).n{text-align:right;font-variant-numeric:tabular-nums}
.how summary{cursor:pointer;min-height:32px;color:var(--soft);font-size:calc(15px*var(--times));text-decoration:underline}
.how>div{display:grid;gap:12px;margin-top:8px}
.how label:not(.tick){display:grid;gap:4px;font-size:calc(15px*var(--times))}
.tick{display:flex;align-items:center;gap:12px;min-height:44px;cursor:pointer}
dialog .tick input{flex:none;width:22px;height:22px;accent-color:var(--ink)}
.sure{display:grid;gap:8px}.sure[hidden]{display:none}.sure b{font-weight:600;font-size:calc(16px*var(--times))}.sure b:empty{display:none}
`;
const styled = new WeakSet<ShadowRoot>();
const PEEK = 5;

/** What the windows need: the grid, a place for them, what files can do, and how a finished file reaches the person. */
export interface Desk { g: Grid; box: HTMLDialogElement; host: Host; give(file: File): Promise<void> }
export function ask({ g, box }: Desk) {
  if (!styled.has(g.root)) { styled.add(g.root); try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); } }
  const close = () => { box.close(); g.focus(); }, text = (t: string, cls = 'hint') => make('p', cls, {}, t), ok = () => button('key', words.ok, close);
  const show = (title: string, body: HTMLElement[], ...buttons: HTMLElement[]) => {
    g.notes.hide();
    box.replaceChildren(make('div', 'ask', {}, make('header', '', {}, make('h2', '', {}, title), cross(words.close, close)), ...body, make('div', 'foot', {}, ...buttons)));
    box.setAttribute('aria-label', title); if (!box.open) box.showModal(); buttons.at(-1)!.focus();
  };
  const list = (title: string, all: string[]) => all.length ? [make('section', 'told', {}, make('h3', '', {}, title), make('ul', '', {}, ...all.map(t => make('li', '', {}, t))))] : [];
  return {
    close, show, text, failed: (e: unknown) => show(words.couldnt, [text((e as Error).message)], ok()),
    report: (title: string, { summary, changed, left }: Report) => {
      if (!changed.length && !left.length) { g.notes.show([title, summary].filter(Boolean).join(' ')); return false; }
      show(title, [...summary ? [text(summary)] : [], ...list(words.changedParts, changed), ...list(words.leftParts, left)], ok()); return true;
    },
  };
}

/** Saves, and gives whether it went well; `quietly` if there was nothing to tell. */
export async function saveFile(desk: Desk, how: Saving): Promise<{ saved: boolean; quietly: boolean }> {
  const { g, host, give } = desk, w = ask(desk);
  g.editor.commit(); g.notes.show(words.saving);
  const finish = async (r: Report & More & { file: File }) => { await give(r.file); return { saved: true, quietly: !w.report(words.fileReady(r.file.name), r) }; };
  try {
    const r = await save(host, how); if (!r.risky || how.safe) return await finish(r);
    // Only a person can say whether that text is dangerous or just looks that way.
    return await new Promise(done => {
      const go = (safe: boolean) => { w.close(); void (safe ? save(host, { ...how, safe }) : Promise.resolve({ ...r, changed: [] })).then(finish).then(done, e => { w.failed(e); done({ saved: false, quietly: false }); }); };
      w.show(words.riskyAsk, [w.text(`${r.changed[0]} ${words.riskyHint}`)], button('key plain', words.asIs, () => go(false)), button('key', words.makeSafe, () => go(true)));
    });
  } catch (e) { w.failed(e); return { saved: false, quietly: false }; }
}

/** Asks what must be asked about a file that was picked, and opens it. `keepAs` is how to save what is open now first, if there is anything. */
export async function openFile(desk: Desk, file: File, keepAs: Saving | null): Promise<void> {
  const { g, host } = desk, w = ask(desk), body: HTMLElement[] = []; let kind: Kind, how: Opening = { name: file.name };
  try { kind = await look(file, file.name, host.refuse); if (kind.is === 'excel' && !host.excel) throw host.refuse('not_on', words.unknown); } catch (e) { return w.failed(e); }
  const go = async () => { if (g.root.querySelector('dialog[open]')) w.close(); g.notes.show(words.opening(file.name)); try { w.report(words.opened, await open(host, file, how, kind)); } catch (e) { w.failed(e); } };
  if (kind.is === 'gridlet' && kind.book.scripts?.length) {
    const tick = make('input', '', { type: 'checkbox' }); tick.addEventListener('change', () => { how = { ...how, trusted: tick.checked }; });
    body.push(w.text(words.scriptsHint), make('label', 'tick', {}, tick, words.runScripts));
  }
  if (kind.is === 'csv') body.push(...asText(kind.text, host.region, csv => { how = { ...how, csv }; }));
  if (!keepAs && !body.length) return go();
  const question = () => w.show(words.openAsk(file.name), [...body, ...keepAs ? [w.text(words.replaceHint)] : []],
    ...keepAs ? [button('quiet', words.saveFirst, () => { w.close(); void saveFile(desk, keepAs).then(r => { if (r.saved && r.quietly) question(); }); })] : [], button('key', words.openIt, () => { void go(); }));
  question();
}

/** The first rows of a text file, and how they were read, which can be put right. */
function asText(text: string, region: string, tell: (csv: Csv) => void): HTMLElement[] {
  let given: Partial<Csv> = {}, { csv, unsure, dated } = detect(text, region);
  const table = make('div', 'peek', { role: 'group', tabindex: '0', 'aria-label': words.preview }), sure = make('div', 'sure how', {});
  const pick = <K extends 'separator' | 'decimal' | 'dates'>(k: K, label: string, all: Record<string, string>) => {
    const s = make('select', '', { 'aria-label': label }, ...Object.entries(all).map(([value, t]) => make('option', '', { value }, t)));
    s.addEventListener('change', () => { given = { ...given, [k]: s.value }; again(); }); return { s, row: make('label', '', {}, label, s) };
  };
  const separator = pick('separator', words.separator, words.separators), decimal = pick('decimal', words.decimal, words.decimals), dates = pick('dates', words.dates, words.orders);
  const names = make('input', '', { type: 'checkbox' }); names.addEventListener('change', () => { given = { ...given, names: names.checked }; again(); });
  const how = make('details', 'how', {}, make('summary', '', {}, words.looksWrong), make('div', '', {}, separator.row, decimal.row, dates.row));
  // What must be asked stands by itself. It is decided once, so that nothing moves away under a finger.
  if (unsure.date || unsure.number) sure.append(make('b', '', {}), (unsure.date ? dates : decimal).row);
  const draw = () => {
    separator.s.value = csv.separator; decimal.s.value = csv.decimal; dates.s.value = csv.dates; names.checked = csv.names; dates.row.hidden = !dated;
    const { date, number } = unsure, [a, b] = (date ?? '').split(/[-/.]/), on = (m: number, d: number) => new Intl.DateTimeFormat(region, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2024, m - 1, d));
    // The likelier one is in the table, so it comes first here too.
    const days = date ? [on(+b!, +a!), on(+a!, +b!)] : [], sizes = number ? ['.', ','].map(d => number.replace(/[.,]/, m => m === d ? new Intl.NumberFormat(region).format(1.5)[1]! : '')) : [];
    if (sure.firstChild) sure.firstChild.textContent = date ? words.unsureDate(date, days[+(csv.dates === 'mdy')]!, days[+(csv.dates !== 'mdy')]!) : number ? words.unsureNumber(number, sizes[+(csv.decimal === ',')]!, sizes[+(csv.decimal !== ',')]!) : '';
    sure.hidden = !sure.firstChild;
    table.replaceChildren(drawn(peek(text, csv, PEEK), region)); tell(csv);
  };
  const again = () => { ({ csv, unsure, dated } = detect(text, region, given)); draw(); };
  draw(); return [table, make('label', 'tick', {}, names, words.names), sure, how];
}
function drawn({ names, rows }: Table, region: string) {
  const wide = Math.min(30, Math.max(names.length, ...rows.map(r => r.length))), all = Array.from({ length: wide }, (_, i) => i), number = new Intl.NumberFormat(region, { maximumFractionDigits: 9 });
  const right = all.map(c => rows.some(r => r[c]?.content.t === 'number' || r[c]?.content.t === 'date'));
  const say = (cell?: Table['rows'][number][number]) => {
    const v = cell?.content; if (!v || v.t === 'blank' || v.t === 'formula') return '';
    if (v.t === 'number') return cell.format?.endsWith('%') ? new Intl.NumberFormat(region, { style: 'percent', maximumFractionDigits: 9 }).format(v.v) : cell.places ? new Intl.NumberFormat(region, { minimumFractionDigits: cell.places }).format(v.v) : number.format(v.v);
    // The month in letters, so that nobody has to wonder which one it is.
    if (v.t === 'date') return v.v < 1 ? dateText(v.v) : new Intl.DateTimeFormat(region, { dateStyle: 'medium', timeZone: 'UTC' }).format((v.v - 25569) * 864e5);
    return String(v.v);
  };
  return make('table', '', {}, ...names.some(n => n) ? [make('thead', '', {}, make('tr', '', {}, ...all.map(c => make('th', right[c] ? 'n' : '', { scope: 'col' }, names[c] ?? ''))))] : [],
    make('tbody', '', {}, ...rows.map(r => make('tr', '', {}, ...all.map(c => make('td', r[c] && 'nd'.includes(r[c].content.t[0]!) ? 'n' : '', {}, say(r[c])))))));
}

// Entry point of gridlet-files.js: fetched when somebody first opens or saves a file, or a host hands over CSV text.
import type { Book, Range, Value } from '../c1';
import type { Report } from '../excel/worker';
import { Bad, type Csv, clean, decode, detect, toBook, write } from './csv';
import { fileName, openExcel, saveExcel } from './excel';
import { isSurvey } from '../survey/is';
import { words } from './words';
export { ask, openFile, saveFile } from './window';
export type { Csv, Report };

/** What the bridge lets files do. */
export interface Host {
  files: string; region: string; excel: boolean;
  /** Fetches what reads and writes SurveyJS forms, where that is switched on. */
  survey?: () => Promise<typeof import('../survey/index')>;
  load(book: Book, trusted: boolean): Promise<unknown>;
  save(): Promise<Book>;
  read(at: Range): Promise<Value[][]>;
  /** The position of a row or column by its id, or -1. */
  at(book: Book, sheet: string, axis: 'row' | 'col', id: number): number;
  refuse(code: 'bad_file' | 'not_on' | 'no_files' | 'unknown', message: string, cause?: unknown): Error;
}
export interface Opening { name?: string; /** How a CSV file is written, for what shouldn't be found out from the file. */ csv?: Partial<Csv>; /** The scripts in a Gridlet file may run. */ trusted?: boolean }
export interface Saving { as?: 'excel' | 'csv' | 'gridlet' | 'survey'; /** For CSV and SurveyJS: the sheet's name. The first one if left out. */ sheet?: string; /** For CSV: puts a ' before text that another spreadsheet may take for a formula. */ safe?: boolean }
/** For CSV: how it was read, and how many texts may be taken for formulas elsewhere. */
export interface More { csv?: Csv; risky?: number }

const BIGGEST = 3e8; // bytes
export type Kind = { is: 'excel' } | { is: 'gridlet'; book: Book } | { is: 'csv'; text: string } | { is: 'survey'; form: Record<string, unknown> };
/** What a file is, by what is in it, because names can be wrong. */
export async function look(file: Blob, name: string, refuse: Host['refuse']): Promise<Kind> {
  if (file.size > BIGGEST) throw refuse('bad_file', words.tooBig);
  const start = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (start[0] === 0x50 && start[1] === 0x4b || start[0] === 0xd0 && start[1] === 0xcf || /\.xls[xmb]?$/i.test(name)) return { is: 'excel' };
  const wide = start[0] === 0xff && start[1] === 0xfe || start[0] === 0xfe && start[1] === 0xff;
  if (!wide && start.includes(0)) throw refuse('bad_file', words.unknown);
  const text = clean(decode(new Uint8Array(await file.arrayBuffer())));
  if (/\.json$/i.test(name) || /^\s*\{\s*"/.test(text.slice(0, 200))) {
    let book: Book | null = null; try { book = JSON.parse(text) as Book; } catch { /* said below */ }
    if (isSurvey(book)) return { is: 'survey', form: book as unknown as Record<string, unknown> };
    if (book?.gridlet !== '0.1' || !Array.isArray(book.sheets) || !book.sheets.length || !book.sheets.every(s => Array.isArray(s?.cells) && Array.isArray(s.columns)) || !Array.isArray(book.names)) throw refuse('bad_file', words.notBook);
    return { is: 'gridlet', book };
  }
  return { is: 'csv', text };
}
const reading = async (text: string, region: string, name: string, refuse: Host['refuse'], given?: Partial<Csv>) => {
  const { csv } = detect(text, region, given);
  try { return { csv, ...await toBook(text, csv, region, name) }; } catch (e) { throw e instanceof Bad ? refuse('bad_file', e.message) : e; }
};
/** CSV text that a host gives as a book. */
export const book = async (text: string, region: string, refuse: Host['refuse']): Promise<Book> => (await reading(clean(text), region, '', refuse)).book;

export async function open(host: Host, file: Blob, { name = '', csv: given, trusted = false }: Opening = {}, kind?: Kind): Promise<Report & More> {
  kind ??= await look(file, name, host.refuse);
  if (kind.is === 'excel') { if (!host.excel) throw host.refuse('not_on', words.notOn); return openExcel(host, file, name); }
  if (kind.is === 'gridlet') { await host.load(kind.book, trusted); return { summary: '', changed: !trusted && kind.book.scripts?.length ? [words.scriptsOff] : [], left: [] }; }
  if (kind.is === 'survey') {
    if (!host.survey) throw host.refuse('not_on', words.surveyOff); const s = await host.survey();
    try { const { book, report } = s.read(kind.form, host.region, name); await host.load(book, true); return report; } catch (e) { throw e instanceof s.TooMany ? host.refuse('bad_file', e.message) : e; }
  }
  const { book, csv, rows, cols, formulas, headingRow } = await reading(kind.text, host.region, name, host.refuse, given);
  await host.load(book, true); // no scripts in it
  return { summary: words.table(rows, cols), changed: [...formulas ? [words.formulas(formulas)] : [], ...headingRow ? [words.headingRow] : []], left: [], csv };
}
export async function save(host: Host, { as = 'excel', sheet: wanted, safe }: Saving = {}): Promise<Report & More & { file: File }> {
  if (as === 'excel') { if (!host.excel) throw host.refuse('not_on', words.notOn); return saveExcel(host); }
  const book = await host.save(), title = book.name || (book.sheets.length === 1 ? book.sheets[0]!.name : '');
  if (as === 'gridlet') return { summary: '', changed: [], left: [], file: new File([JSON.stringify(book)], fileName(title) + '.gridlet.json', { type: 'application/json' }) };
  const s = wanted === undefined ? book.sheets[0]! : book.sheets.find(s => s.name.toLowerCase() === wanted.toLowerCase()); if (!s) throw host.refuse('unknown', words.noSheet(wanted!));
  if (as === 'survey') {
    if (!host.survey) throw host.refuse('not_on', words.surveyOff); const kit = await host.survey();
    try { const { survey, report } = await kit.write(host, book, s); return { ...report, file: new File([JSON.stringify(survey, null, 2)], fileName(s.name) + '.json', { type: 'application/json' }) }; } catch (e) { throw e instanceof kit.TooMany ? host.refuse('unknown', e.message) : e; }
  }
  const rows = await host.read({ sheet: s.id, row: 0, col: 0, rows: null, cols: null }), wide = Math.max(0, ...s.columns.filter(c => c.name).map(c => host.at(book, s.id, 'col', c.id) + 1));
  // Names typed in a row are there already.
  const names = wide && !s.headings ? Array.from({ length: Math.max(wide, rows[0]?.length ?? 0) }, () => '') : null;
  if (names) { for (const c of s.columns) if (c.name) names[host.at(book, s.id, 'col', c.id)] = c.name; for (const r of rows) while (r.length < names.length) r.push({ t: 'blank' }); }
  const { text, risky } = write(names, rows, safe), own = book.sheets.length > 1 || !book.name ? s.name : book.name;
  return { summary: words.csvHolds, changed: risky && !safe ? [words.csvRisky(risky)] : [], left: [], risky, file: new File([text], fileName(own) + '.csv', { type: 'text/csv' }) };
}
/** The browser's own way to save a file. */
export function download(file: File) {
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

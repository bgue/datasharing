import type { Book, Value } from '../c1';
import type { Ask, Report, Told } from '../excel/worker';
import type { Answers } from '../excel/write';
import { GridletError } from './errors';
import { words } from './words';

const PATIENCE = 90_000; // ms
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Works through one file in a worker of its own, so that a bad one can't stop the page, and all its memory is given back. */
async function working<T>(files: string, work: (ask: (q: Ask, pass?: Transferable[]) => Promise<Told>) => Promise<T>): Promise<T> {
  const url = files + 'gridlet-excel.js'; let worker: Worker;
  try { worker = new Worker(url, { type: 'module', name: 'gridlet-excel' }); } catch (cause) { throw new GridletError('no_files', words.noFiles(url), { cause }); }
  try {
    return await work((q, pass = []) => new Promise((ok, no) => {
      const timer = setTimeout(() => no(new GridletError('bad_file', words.slowFile)), PATIENCE);
      worker.onmessage = ({ data }: MessageEvent<Told>) => { clearTimeout(timer); if ('refused' in data) no(new GridletError('bad_file', data.refused)); else ok(data); };
      worker.onerror = e => { e.preventDefault?.(); clearTimeout(timer); no(new GridletError('no_files', words.noFiles(url))); };
      worker.postMessage(q, pass);
    }));
  } finally { worker.terminate(); }
}
export interface Core { region: string; load(book: Book): Promise<unknown>; save(): Promise<Book>; read(sheet: string, row: number, col: number, rows: number): Promise<Value[]>; /** The position of a row or column by its id, or -1. */ at(book: Book, sheet: string, axis: 'row' | 'col', id: number): number }

export const openExcel = (files: string, core: Core, file: Blob, name: string): Promise<Report> => working(files, async ask => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let told = await ask({ do: 'read', bytes, name, region: core.region }, [bytes.buffer]);
  for (;;) {
    if ('report' in told) return told.report;
    await core.load('again' in told ? told.again : (told as { book: Book }).book);
    told = await ask({ do: 'check', book: await core.save() });
  }
});

/** Formulas that may give more than one answer; only `read` tells all of them. */
const SEVERAL = /\b(unique|sorted|split|sort|filter)\s*\(|^\s*[^()\s]*:[^()\s]*\s*$/i;
export const saveExcel = (files: string, core: Core): Promise<Report & { file: File }> => working(files, async ask => {
  const book = await core.save(), answers: Answers = { rules: [], lists: [] };
  for (const s of book.sheets) {
    const rows = Math.max(0, ...s.cells.filter(c => c.content).map(c => c.row < 0 ? 0 : core.at(book, s.id, 'row', c.row) + 1));
    for (const c of s.columns) if (c.rule && rows > s.headings) { const col = core.at(book, s.id, 'col', c.id); answers.rules.push({ sheet: s.id, col, values: await core.read(s.id, s.headings, col, rows - s.headings) }); }
    for (const c of s.cells) if (c.content?.t === 'formula' && SEVERAL.test(c.content.src.text)) {
      const [value] = await core.read(s.id, core.at(book, s.id, 'row', c.row), core.at(book, s.id, 'col', c.col), 1); if (value) answers.lists.push({ sheet: s.id, row: c.row, col: c.col, value });
    }
  }
  const told = await ask({ do: 'write', book, answers }) as { bytes: Uint8Array; report: Report };
  return { ...told.report, file: new File([told.bytes as BlobPart], `${book.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim() || 'Sheet'}.xlsx`, { type: EXCEL }) };
});

/** The browser's own way to save a file. */
export function download(file: File) {
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

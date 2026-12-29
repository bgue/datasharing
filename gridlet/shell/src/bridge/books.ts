import type { Book, Cell, Column, Sheet } from '../c1';
import { GridletError } from './errors';
import { toContent, type Writable } from './values';
import { words } from './words';

const REGIONS = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'ja-JP', 'de-DE', 'es-ES', 'it-IT', 'pt-BR', 'nl-NL', 'fr-FR', 'pl-PL', 'sv-SE'];
/** The nearest region in C1 section 11: the same one, else the same language, else en-US. */
export const nearestRegion = (asked: string) =>
  REGIONS.find(r => r.toLowerCase() === asked.toLowerCase())
  ?? REGIONS.find(r => r.slice(0, 2) === asked.slice(0, 2).toLowerCase()) ?? 'en-US';

const blankSheet = (): Sheet => ({
  id: 's1', name: 'Sheet1', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384,
  headings: 0, frozenRows: 0, frozenCols: 0, columns: [], rows: [], hidden: [], cells: [], whens: [], buttons: [],
});
export const blankBook = (region: string): Book => ({ gridlet: '0.1', name: '', region, sheets: [blankSheet()], names: [], looks: [], scripts: [] });

export type Rows = readonly (readonly Writable[])[] | readonly Readonly<Record<string, Writable>>[];

/** A saved book, or rows: lists of values, or objects whose keys become column names. */
export function toBook(from: Book | Rows | string | undefined, region: string): Book {
  if (from === undefined) return blankBook(region);
  if (typeof from === 'string') throw new GridletError('bad_book', words.noCsv);
  if (!Array.isArray(from)) {
    const b = from as Book;
    // The core checks the rest. This is what the page itself relies on.
    if (b?.gridlet !== '0.1' || !Array.isArray(b.sheets) || !b.sheets.length || !b.sheets.every(s => Array.isArray(s?.cells) && Array.isArray(s.columns)) || !Array.isArray(b.names)) throw new GridletError('bad_book', words.badBook);
    return b;
  }
  const book = blankBook(region), sheet = book.sheets[0]!, columns = new Map<string, number>(), cells: Cell[] = [];
  from.forEach((r: readonly Writable[] | Record<string, Writable>, row) => {
    const list: [number, Writable][] = Array.isArray(r) ? r.map((v, c) => [c, v])
      : Object.entries(r).map(([k, v]) => [columns.get(k) ?? (columns.set(k, columns.size), columns.size - 1), v]);
    for (const [col, v] of list.sort((a, b) => a[0] - b[0])) {
      const content = toContent(v);
      if (content.t !== 'blank') cells.push({ row, col, content });
    }
  });
  sheet.cells = cells;
  sheet.columns = [...columns].map(([name, id]): Column => ({ id, name }));
  return book;
}

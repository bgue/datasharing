// Entry point of gridlet-excel.js: fetched when somebody first opens or saves an Excel file, and ended when that is done.
import type { Book, Cell, Value } from '../c1';
import { type Known, type Opened, read, toContent } from './read';
import { words } from './words';
import { type Answers, write } from './write';
import { Refused } from './zip';

export interface Report { /** What came in, in a few words. */ summary: string; /** Sentences for the person. */ changed: string[]; left: string[] }
export type Ask = { do: 'read'; bytes: Uint8Array; name: string; region: string } | { do: 'check'; book: Book } | { do: 'write'; book: Book; answers: Answers };
export type Told = { book: Book } | { /** Load this one in place of the last, and have it checked again. */ again: Book } | { report: Report } | { bytes: Uint8Array; report: Report } | { refused: string };

/** Problems that mean the core couldn't read the formula, rather than that it had nothing to give. */
const UNREAD = new Set(['parse', 'name', 'function', 'group', 'input', 'limit', 'spill']);
let opened: Opened | null = null, rounds = 0;
const plain = (v?: Value): Known | undefined => !v || v.t === 'list' || v.t === 'waiting' ? undefined : v.t === 'blank' ? null : v.t === 'problem' ? { error: v.code } : v.v;
const same = (a: Known, b: Known) => {
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') return true;
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1e-6, Math.abs(a), Math.abs(b));
  return a === b || (a === null || a === '') && (b === null || b === '' || b === 0);
};
/** Compares our answers with the file's. Where ours is that we can't, the file's stands in, and the formula is kept aside. */
function check(o: Opened, saved: Book): Told {
  let wrong = 0, stopped = 0;
  saved.sheets.forEach((s, i) => {
    const byPlace = new Map<number, Cell>(o.book.sheets[i]!.cells.map(c => [c.row * 16384 + c.col, c]));
    for (const c of s.cells) {
      const key = c.row * 16384 + c.col, was = o.answers[i]!.get(key), now = plain(c.last); if (!was || now === undefined || c.content?.t !== 'formula') continue;
      const { last } = c, own = last?.t === 'problem' && UNREAD.has(last.code) && !(last.from && (last.from.sheet !== s.id || last.from.row !== c.row || last.from.col !== c.col));
      if (own && (was.v === null || typeof was.v !== 'object') && rounds < 4) {
        const cell = byPlace.get(key)!; o.answers[i]!.delete(key); stopped++;
        if (was.v === null) o.blind++;
        cell.content = was.v === null ? { t: 'text', v: '=' + was.text } : toContent(was.v); o.stuck.push({ sheet: s.id, row: c.row, col: c.col, text: was.text, v: cell.content });
      } else if (was.v !== null && !same(was.v, now)) wrong++;
    }
  });
  if (stopped) { rounds++; return { again: finish(o) }; }
  const changed = [...wrong ? [words.differs(wrong, o.today)] : [], ...o.stuck.length > o.blind ? [words.stuck(o.stuck.length - o.blind)] : [], ...o.changed];
  return { report: { summary: words.opened(o.book.sheets.length, o.filled, o.formulas), changed, left: [...o.blind ? [words.noAnswer(o.blind)] : [], ...o.left] } };
}
const finish = (o: Opened): Book => o.stuck.length || o.names.length ? { ...o.book, ext: { excel: { sheets: o.book.sheets.map(s => [s.id, s.name]), stuck: o.stuck, names: o.names } } } : o.book;

export async function answer(q: Ask): Promise<Told> {
  try {
    if (q.do === 'read') { rounds = 0; opened = await read(q.bytes, q.name, q.region); return { book: finish(opened) }; }
    if (q.do === 'check') return check(opened!, q.book);
    const { bytes, ...report } = await write(q.book, q.answers); return { bytes, report: { summary: '', ...report } };
  } catch (e) { if (!(e instanceof Refused)) console.error(e); return { refused: e instanceof Refused ? e.message : words.damaged }; }
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = e => { void answer(e.data as Ask).then(a => (self as unknown as Worker).postMessage(a)); };
declare const WorkerGlobalScope: { new(): unknown; prototype: unknown } & Function;

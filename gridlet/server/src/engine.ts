// A thread of its own, so that a form that takes for ever to work out can be ended without the server noticing.
import { readFile } from 'node:fs/promises';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import { Bad, Engine, outgoing, type RowIn } from './entries';
import type { Book } from '../../shell/src/c1';
import type { Json } from '../../shell/src/forms/plain';

/** A form's book is opened again for every entry, so it must stay small. What is in the sheet already doesn't count. */
const FORM = 4 * 1024 * 1024;
/** So many rows are kept together. The same number is in store.mjs. */
const PART = 2000, BOOK = 30 * 1024 * 1024;
const engine = Engine.start(async f => { const b = await readFile(new URL(f, (workerData as { files: string }).files)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
type Ask = { n: number } & ({ ask: 'share'; book: Book; sheet: string } | { ask: 'copy'; book: Book; sheet: string | null; look?: boolean; rows?: Record<string, Json>[]; now?: number } | { ask: 'fill'; data: Uint8Array; book: Book; now: number } | { ask: 'append'; data: Uint8Array; rows: Record<string, Json>[]; now: number } | { ask: 'check'; book: Book; sheet: string; rows: RowIn[]; now: number });
let line: Promise<void> = Promise.resolve();
parentPort!.on('message', (m: Ask) => {
  line = line.then(async () => {
    try {
      const e = await engine;
      if (m.ask === 'check') return parentPort!.postMessage({ n: m.n, done: await e.check(m.book, m.sheet, m.rows, m.now) });
      const small = (t: string) => brotliCompressSync(t, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
      const whole = (book: Book, t: ReturnType<Engine['table']>, look = false) => {
        // For apps, if it is one sheet: in parts, so that some rows can be read without the others.
        const text = JSON.stringify(book), parts: Uint8Array[] = []; if (t && !look) for (let i = 0; i < t.rows.length; i += PART) parts.push(small(JSON.stringify(t.rows.slice(i, i + PART))));
        return { size: Buffer.byteLength(text), data: small(text), about: t && t.about, parts };
      };
      if (m.ask === 'copy' || m.ask === 'append' || m.ask === 'fill') {
        // `rows` with a copy: those that came in by themselves, to go below the newer file too.
        const made = m.ask === 'copy' ? await e.copy(m.book, m.sheet) : m.ask === 'fill' ? await e.copy(e.fill(JSON.parse(brotliDecompressSync(m.data).toString('utf8')) as Book, m.book, m.now), null) : { book: JSON.parse(brotliDecompressSync(m.data).toString('utf8')) as Book, notes: [] }; let { book } = made, t: ReturnType<Engine['table']>;
        if (m.ask !== 'fill' && m.rows?.length) { const r = e.append(book, m.rows, m.now ?? 0); if ('problems' in r) return parentPort!.postMessage({ n: m.n, done: r }); ({ book, table: t } = r); } else t = book.sheets.length === 1 ? e.table() : null;
        const done = whole(book, t, m.ask === 'copy' && m.look); if (m.ask === 'append' && done.size > BOOK) throw new Bad('This sheet is full. 30 MB is the most.');
        return parentPort!.postMessage({ n: m.n, done: { ...done, title: book.name, notes: made.notes, sheets: book.sheets.length, used: t && t.used } });
      }
      const out = outgoing(m.book, m.sheet); out.book = e.clean(out.book); const questions = await e.questions(out.book, out.sheet); if (!questions.length) throw new Bad('That sheet has no named columns, so there is nothing to ask.'); if (JSON.stringify(out.book).length > FORM) throw new Bad('The other sheets that this form needs are too big. A form may bring 4 MB.');
      parentPort!.postMessage({ n: m.n, done: { ...out, questions } });
    } catch (x) { parentPort!.postMessage({ n: m.n, bad: x instanceof Bad, message: (x as Error).message }); }
  });
});

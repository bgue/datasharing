// A thread of its own, so that a form that takes for ever to work out can be ended without the server noticing.
import { readFile } from 'node:fs/promises';
import { brotliCompressSync, constants } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import { Bad, Engine, outgoing, type RowIn } from './entries';
import type { Book } from '../../shell/src/c1';

/** A form's book is opened again for every entry, so it must stay small. What is in the sheet already doesn't count. */
const FORM = 4 * 1024 * 1024;
/** So many rows are kept together. The same number is in store.mjs. */
const PART = 2000;
const engine = Engine.start(async f => { const b = await readFile(new URL(f, (workerData as { files: string }).files)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
type Ask = { n: number } & ({ ask: 'share'; book: Book; sheet: string } | { ask: 'copy'; book: Book; sheet: string | null; look?: boolean } | { ask: 'check'; book: Book; sheet: string; rows: RowIn[]; now: number });
let line: Promise<void> = Promise.resolve();
parentPort!.on('message', (m: Ask) => {
  line = line.then(async () => {
    try {
      const e = await engine;
      if (m.ask === 'check') return parentPort!.postMessage({ n: m.n, done: await e.check(m.book, m.sheet, m.rows, m.now) });
      if (m.ask === 'copy') { const { book, notes } = await e.copy(m.book, m.sheet), text = JSON.stringify(book), small = (t: string) => brotliCompressSync(t, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
        // For apps, if it is one sheet: in parts, so that some rows can be read without the others.
        const t = book.sheets.length === 1 ? e.table(book) : null, parts: Uint8Array[] = []; if (t && !m.look) for (let i = 0; i < t.rows.length; i += PART) parts.push(small(JSON.stringify(t.rows.slice(i, i + PART))));
        return parentPort!.postMessage({ n: m.n, done: { title: book.name, notes, size: Buffer.byteLength(text), data: small(text), about: t && t.about, parts } });
      }
      const out = outgoing(m.book, m.sheet); out.book = e.clean(out.book); const questions = await e.questions(out.book, out.sheet); if (!questions.length) throw new Bad('That sheet has no named columns, so there is nothing to ask.'); if (JSON.stringify(out.book).length > FORM) throw new Bad('The other sheets that this form needs are too big. A form may bring 4 MB.');
      parentPort!.postMessage({ n: m.n, done: { ...out, questions } });
    } catch (x) { parentPort!.postMessage({ n: m.n, bad: x instanceof Bad, message: (x as Error).message }); }
  });
});

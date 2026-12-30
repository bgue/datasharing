// A thread of its own, so that a form that takes for ever to work out can be ended without the server noticing.
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { Bad, Engine, outgoing, type RowIn } from './entries';
import type { Book } from '../../shell/src/c1';

const engine = Engine.start(async f => { const b = await readFile(new URL(f, (workerData as { files: string }).files)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
type Ask = { n: number } & ({ ask: 'share'; book: Book; sheet: string } | { ask: 'check'; book: Book; sheet: string; rows: RowIn[]; now: number });
let line: Promise<void> = Promise.resolve();
parentPort!.on('message', (m: Ask) => {
  line = line.then(async () => {
    try {
      const e = await engine;
      if (m.ask === 'check') return parentPort!.postMessage({ n: m.n, done: await e.check(m.book, m.sheet, m.rows, m.now) });
      const out = outgoing(m.book, m.sheet), questions = await e.questions(out.book, out.sheet); if (!questions.length) throw new Bad('That sheet has no named columns, so there is nothing to ask.');
      parentPort!.postMessage({ n: m.n, done: { ...out, questions } });
    } catch (x) { parentPort!.postMessage({ n: m.n, bad: x instanceof Bad, message: (x as Error).message }); }
  });
});

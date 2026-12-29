import type { Script } from '../c1';
import type { GridletError } from './errors';

const AROUND = 2; // lines shown on each side
/**
 * What went wrong in a script, for the console: once in words, with the lines around it, and once as JSON on a line of
 * its own, so that tools and agents need not take the words apart. It holds the script's text, but nothing from cells.
 */
export function trace(e: GridletError, scripts: Script[], id: string, handler: string): string | null {
  // `Line 4: …` or `Line 4, in discount: …`, as core/src/engine/words.rs writes it; mistakes in the text come a line each.
  const found = [...e.message.matchAll(/^Line (\d+)(?:, in ([^:\n]+))?: (.*)$/gm)].map(m => ({ line: Number(m[1]), function: m[2] ?? null, message: m[3]! }));
  if (!found.length) return null; // stopped by a person, or not the script's fault
  const head = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase(), want = head('on ' + handler);
  const script = scripts.find(s => s.id === id) ?? scripts.find(s => s.source.split('\n').some(l => head(l.replace(/#.*/, '')) === want));
  const lines = script?.source.split('\n') ?? [], width = String(Math.max(...found.map(f => f.line)) + AROUND).length;
  const parts = found.map(f => {
    const near = lines.map((text, i) => ({ text, n: i + 1 })).filter(l => Math.abs(l.n - f.line) <= AROUND);
    return [f.message, ...f.function ? [`    in ${f.function}, line ${f.line}`] : [], `    ${f.function ? 'started by' : 'at'} "on ${handler}"${f.function ? '' : `, line ${f.line}`}${script ? ` (script ${script.id})` : ''}`,
      ...near.map(l => `${l.n === f.line ? '>' : ' '} ${String(l.n).padStart(width)} | ${l.text}`)].join('\n');
  });
  return `Gridlet script error: ${parts.join('\n\n')}\nNothing was changed: everything this run had done was taken back.\n`
    + JSON.stringify({ gridlet: 'script_error', code: e.code, script: script?.id ?? null, handler, errors: found.map(f => ({ ...f, source: lines[f.line - 1]?.trim() ?? null })) });
}

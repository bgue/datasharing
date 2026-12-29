// Helping with a formula while it is typed. This only looks at the text near the caret; reading formulas is the core's job.
import { letters, type Pos } from '../grid/address';

/** Whether a cell tapped now would make sense at the caret: after `=`, an operator, a bracket, a separator or a joining word. */
export function wantsCell(text: string, caret: number): boolean {
  if (text[0] !== '=') return false;
  const before = text.slice(0, caret);
  if ((before.match(/"/g)?.length ?? 0) % 2) return false; // inside quoted text
  return /(?:[=(,;:+\-*/^&<>]|\b(?:and|or|is|not|if|then|else|otherwise|contains|where|in|give))\s*$/i.test(before);
}

const RESERVED = /^(?:and|or|not|is|if|then|else|otherwise|yes|no|true|false|blank|contains)$/i;
/** A column's name as a formula needs it: in brackets unless it is one plain word that can't be anything else. */
export function columnWord(name: string | undefined, col: number): string {
  if (!name) return `${letters(col)}:${letters(col)}`;
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !RESERVED.test(name) && !/^[a-z]{1,3}\d+$/i.test(name) ? name : `[${name}]`;
}

/** F4: B2, $B$2, B$2, $B2 and round again, for the reference touching the caret. */
export function turnDollars(text: string, caret: number): { text: string; caret: number } | null {
  if (text[0] !== '=') return null;
  for (const t of text.matchAll(/"[^"]*"?|\[[^\]]*\]?|[\w$]+/g)) {
    const end = t.index + t[0].length, m = /^(\$?)([a-z]{1,3})(\$?)(\d{1,7})$/i.exec(t[0]);
    if (!m || t.index > caret || end < caret || text[end] === '(') continue;
    const [c, r] = m[1] && m[3] ? ['', '$'] : m[3] ? ['$', ''] : m[1] ? ['', ''] : ['$', '$'];
    const word = c + m[2]!.toUpperCase() + r + m[4];
    return { text: text.slice(0, t.index) + word + text.slice(end), caret: t.index + word.length };
  }
  return null;
}

/** A reference being put in by tapping or with the arrow keys. It is replaced until something else is typed. */
export interface Pointing { at: number; end: number; from: Pos; to: Pos }

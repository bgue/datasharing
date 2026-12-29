import type { Content, Value } from '../c1';
import { GridletError } from './errors';
import { words } from './words';

const EPOCH = Date.UTC(1899, 11, 30);

/** Days since 1899-12-30 by the clock on the wall here. */
export const localDays = (d: Date) => {
  const wall = new Date(0); // setUTCFullYear, because Date.UTC reads years 0 to 99 as 19xx
  wall.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate());
  wall.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  return (wall.getTime() - EPOCH) / 864e5;
};
export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

/** The other way round. Rounded, because a day fraction can't hold every millisecond exactly. */
export function fromLocalDays(days: number): Date {
  const u = new Date(Math.round(days * 864e5) + EPOCH), d = new Date(0);
  d.setFullYear(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
  d.setHours(u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds(), u.getUTCMilliseconds());
  return d;
}

/** What a host reads. A list is rows of values. */
export type Plain = null | number | string | boolean | Date | { problem: string } | { waiting: true } | Plain[];
/** What a host may write. Text is always text: "=1+1" stays those four characters. */
export type Writable = null | undefined | number | string | boolean | Date;

export function toContent(v: Writable): Content {
  if (v === null || v === undefined) return { t: 'blank' };
  if (typeof v === 'number' && Number.isFinite(v)) return { t: 'number', v };
  if (typeof v === 'string') return { t: 'text', v };
  if (typeof v === 'boolean') return { t: 'bool', v };
  if (v instanceof Date && !Number.isNaN(v.getTime())) return { t: 'date', v: localDays(v) };
  throw new GridletError('bad_value', words.badValue);
}
export function toPlain(v: Value): Plain {
  switch (v.t) {
    case 'blank': return null;
    case 'number': case 'text': case 'bool': return v.v;
    case 'date': return fromLocalDays(v.v);
    case 'problem': return { problem: v.code };
    case 'waiting': return { waiting: true };
    case 'list': return Array.from({ length: v.rows }, (_, r) => v.v.slice(r * v.cols, (r + 1) * v.cols).map(toPlain));
  }
}

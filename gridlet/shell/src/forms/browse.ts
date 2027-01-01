import { readTabs } from '../edit/clipboard';
import { make } from '../grid/rows';
import { box, button, cross } from '../script/parts';
import { called, DATE, type Field, listOf } from './fields';
import type { Kit } from './index';
import type { OutlineSheet } from '../c1';
import { below, fromIso, type Json, real, type Service } from './plain';
import { words } from './words';

/** An entry that was made before. `row`: where it is in the sheet, if it is there. */
interface Found { values: Record<string, unknown>; row?: number; came?: number }
interface Page { rows: Found[]; /** Where to go on, if there is more. */ next?: string | number | null }
type Look = (text: string, from: string | number | undefined, signal: AbortSignal) => Promise<Page>;
const ENOUGH = 25, CHUNK = 500;

/** Those in the sheet, the latest first. */
const here = (kit: Kit, s: OutlineSheet, fields: Field[]): Look => async (text, from = s.dataRows, signal) => {
  const rows: Found[] = [], want = text.toLowerCase(), cols = Math.max(1, ...fields.map(f => f.col + 1)); let end = Number(from);
  while (end > s.headings && rows.length < ENOUGH && !signal.aborted) {
    const row = Math.max(s.headings, end - CHUNK), got = readTabs((await kit.host.ask({ ask: 'text_of', at: { sheet: s.id, row, col: 0, rows: end - row, cols } })).text ?? '');
    for (; end > row && rows.length < ENOUGH; end--) { const r = got[end - 1 - row] ?? [], own = fields.map(f => [f.label, r[f.col] ?? ''] as const); if (own.some(([, v]) => v) && own.some(([, v]) => v.toLowerCase().includes(want))) rows.push({ values: Object.fromEntries(own), row: end - 1 }); }
  }
  return { rows, next: end > s.headings ? end : null };
};
/** Those that the service has. It is asked for a page at a time, and nothing of it is kept. */
const there = (s: Service): Look => async (text, from, signal) => {
  const url = new URL(below(s.url)); if (text) url.searchParams.set('find', text); if (from !== undefined) url.searchParams.set('before', String(from));
  let headers: Record<string, string>; try { headers = { ...await s.headers?.(), Accept: 'application/json' }; } catch { throw Error(words.look.signIn); }
  let status: number, body: string;
  try {
    if (s.send) { const r = await s.send({ url: url.href, id: '', method: 'GET', headers, body: '', signal }); status = r.status; body = r.body ?? ''; }
    else { const r = await fetch(url, { headers, credentials: s.credentials ?? 'same-origin', redirect: 'error', cache: 'no-store', signal }); status = r.status; body = await r.text(); }
  } catch (e) { if (signal.aborted) throw e; throw Error(words.look.offline); }
  if (status === 401) throw Error(words.look.signIn); if (status === 403) throw Error(words.look.no);
  let got: Page; try { got = JSON.parse(body) as Page; } catch { got = null!; } if (status !== 200 || !Array.isArray(got?.rows)) throw Error(words.look.failed);
  return { rows: got.rows.filter(r => r && typeof r.values === 'object' && r.values), next: got.next ?? null };
};

/** Looks through what was handed in. `open`: goes to a row of the sheet. Gives what closes it. */
export async function browseWindow(kit: Kit, sheet: string, over: HTMLElement, service: string | null, open: (row: number) => void, closed: () => void): Promise<() => void> {
  const { outline, sheet: s, fields } = await kit.fields(sheet), region = outline.region, look = service === null ? here(kit, s, fields) : there(kit.host.services[service]!);
  const all: Found[] = []; let next: Page['next'], end = new AbortController(), timer = 0, at = -1;
  const close = () => { clearTimeout(timer); end.abort(); if (!d.isConnected) return; d.close(); d.remove(); closed(); over.querySelector<HTMLElement>('h2')?.focus(); }, d = box(over, '', close);
  const find = make('input', '', { type: 'search', 'aria-label': words.look.find, placeholder: words.look.find, part: 'field', autocomplete: 'off', enterkeyhint: 'search', maxlength: '200' }), list = make('ul', 'queue found'), said = make('p', 'state', { role: 'status' }), more = button('quiet', words.look.more, () => { void go(); });
  const number = new Intl.NumberFormat(region, { maximumFractionDigits: 12 }), day = (v: string) => new Intl.DateTimeFormat(region, { timeZone: 'UTC', dateStyle: 'medium', ...(v.length > 10 ? { timeStyle: 'short' } as const : {}) }).format(Date.UTC(1899, 11, 30) + fromIso(v) * 864e5);
  const say = (v: unknown, f?: Field): string => {
    if (Array.isArray(v)) return v.map(x => say(x, f)).join(', '); if (v === null || v === undefined) return ''; if (typeof v === 'object') return 'name' in v ? words.look.photo : ''; if (typeof v === 'number') return number.format(v); if (typeof v === 'boolean') return v ? words.look.yes : words.look.no_;
    const t = String(v); if (/^photo-[0-9a-f]{32}\.jpg$/.test(t)) return words.look.photo; if (service !== null && DATE.test(t) && real(t)) return day(t); const l = f && listOf(f.checks); return l?.texts?.[l.values.indexOf(t)] ?? t;
  };
  /** What an entry says, in the order of the form. What the form doesn't ask for comes last. */
  const told = (r: Found) => [...fields.flatMap(f => { const k = Object.keys(r.values).find(k => called(f, k)); return k === undefined ? [] : [[f.ask ?? f.label, say(r.values[k] as Json, f)]]; }), ...Object.entries(r.values).filter(([k]) => !fields.some(f => called(f, k))).map(([k, v]) => [k, say(v)])].filter(([, v]) => v) as [string, string][];
  const when = (r: Found) => typeof r.came === 'number' ? new Intl.DateTimeFormat(region, { dateStyle: 'medium', timeStyle: 'short' }).format(r.came) : '';
  const draw = (from: number) => { for (let i = from; i < all.length; i++) { const r = all[i]!, t = told(r), b = button('pick', '', () => { if (r.row === undefined) show(i); else { close(); open(r.row); } }); b.append(make('b', '', {}, t[0]?.[1] ?? words.look.blank), make('small', '', {}, [when(r), ...t.slice(1, 4).map(([, v]) => v)].filter(Boolean).join(' · '))); list.append(make('li', '', {}, b)); } };
  const go = async (fresh = false) => {
    if (fresh) { end.abort(); end = new AbortController(); all.length = 0; next = undefined; list.replaceChildren(); }
    const { signal } = end, from = all.length; more.hidden = true; said.textContent = words.look.looking; said.classList.remove('bad');
    try {
      // A service may look through a part at a time and find nothing in it.
      for (let i = 0; i < 20 && (i === 0 || next !== null && all.length - from < ENOUGH); i++) { const p = await look(find.value.trim(), next ?? undefined, signal); if (signal.aborted) return; const n = all.length, was = next; all.push(...p.rows); next = p.next ?? null; if (next === was) next = null; draw(n); }
      said.textContent = all.length ? '' : next === null ? find.value.trim() ? words.look.none : words.look.empty : words.look.notYet; more.hidden = next === null;
    } catch (e) { if (signal.aborted) return; said.textContent = (e as Error).message; said.classList.add('bad'); more.hidden = false; }
  };
  const head = make('h2', '', { tabindex: '-1' }), back = button('quiet', words.look.back, () => { const was = at; at = -1; page(); list.children[was]?.querySelector('button')?.focus(); }), body = make('div', 'ask');
  const page = () => { head.textContent = words.look.title; d.setAttribute('aria-label', words.look.title); body.replaceChildren(make('header', '', {}, head, cross(words.close, close)), find, list, said, make('div', 'foot', {}, more)); };
  const show = (i: number) => {
    const r = all[i]; if (!r) return; at = i; const step = (label: string, name: string, to: number) => { const b = button('x go', label, () => { show(to); }, { 'aria-label': name, title: name }); b.disabled = !all[to]; return b; }, t = told(r);
    head.textContent = when(r) || t[0]?.[1] || words.look.blank; body.replaceChildren(make('header', '', {}, head, step('‹', words.look.newer, i - 1), step('›', words.look.older, i + 1), cross(words.close, close)), make('dl', 'entry', {}, ...t.flatMap(([k, v]) => [make('dt', '', {}, k), make('dd', '', {}, v)])), make('div', 'foot', {}, back)); d.scrollTop = 0; head.focus();
  };
  find.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => { void go(true); }, 300); }); find.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); void go(true); } });
  page(); d.append(body); d.showModal(); if (matchMedia('(pointer: coarse)').matches) { head.focus(); } else find.focus(); void go(true); return close;
}

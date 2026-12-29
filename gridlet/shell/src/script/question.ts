import type { Range, Value } from '../c1';
import type { Calling } from './call';
import { make } from '../grid/rows';
import { box, button, cross } from './parts';
import { words } from './words';

/** What the core's `pause` wants of a person. C1 leaves its form open; core/src/engine/play.rs makes it. */
export type Wants =
  | { want: 'tell'; text: string }
  | { want: 'note'; text: string }
  | { want: 'run'; script: string; handler: string }
  /** Rows to check and, if there is a service, to send once the script is done. */
  | { want: 'submit'; service?: string; at: Range }
  /** What it has submitted isn't to be sent after all. */
  | { want: 'forget' }
  | { want: 'go'; at: Range }
  | { want: 'progress'; at: number; of: number }
  | Calling
  | { want: 'wait'; seconds: number }
  | { want: 'ask'; text: string; kind: 'text' | 'long text' | 'number' | 'date' | 'yes no'; choices?: Value[]; several?: boolean; start?: Value };
type Asking = Extract<Wants, { want: 'ask' | 'tell' }>;

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
const iso = (days: number) => new Date(EPOCH + Math.floor(days) * DAY).toISOString().slice(0, 10);
const BLANK: Value = { t: 'blank' };
const FEW = 5; // docs/LANGUAGE.md: beyond this a list

/** `tell` and `ask`: one question at a time, over the page. */
export class Question {
  private dialog: HTMLDialogElement;
  private stop: HTMLButtonElement;
  private closing = 0;
  private leave: () => void = () => {};
  /** `answer` gives a sentence if the answer won't do. */
  constructor(within: Element, private answer: (pause: string, v: Value) => Promise<string | null>, stop: () => void, private region: () => string) {
    this.dialog = box(within, '', () => this.leave());
    this.stop = button('quiet', words.stopScript, stop);
  }
  get open() { return this.dialog.open; }
  /** The script has gone on long enough for a way out. */
  mayStop(yes: boolean) { this.stop.hidden = !yes; }

  show(pause: string, w: Asking) {
    clearTimeout(this.closing);
    let sending = false;
    const wrong = make('p', 'wrong', { id: 'wrong', role: 'alert' });
    const send = async (v: Value) => {
      if (sending) return;
      sending = true; wrong.hidden = true;
      const sentence = await this.answer(pause, v);
      sending = false;
      if (sentence === null) return;
      wrong.textContent = sentence; wrong.hidden = false;
      if (field) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'wrong'); field.focus(); field.select(); }
    };
    this.leave = () => { void send(BLANK); };

    const title = make('h2', '', { id: 'question' }, w.text), head = make('header', '', {}, title), foot = make('div', 'foot', {}, this.stop);
    if (w.want === 'ask') head.append(cross(words.close, this.leave));
    const form = make('form', 'ask', { novalidate: '' }, head);
    let field: HTMLInputElement | HTMLTextAreaElement | null = null, first: HTMLElement, value: () => Value = () => BLANK, ok = true;
    if (w.want !== 'ask') first = title;
    else if (w.choices && w.several) {
      const ticks = w.choices.map(c => ({ c, tick: make('input', '', { type: 'checkbox' }) }));
      form.append(make('div', 'many', { role: 'group', 'aria-labelledby': 'question' }, ...ticks.map(({ c, tick }) => make('label', '', {}, tick, this.text(c)))));
      value = () => { const v = ticks.filter(x => x.tick.checked).map(x => x.c); return v.length ? { t: 'list', rows: v.length, cols: 1, v } : BLANK; };
      first = ticks[0]?.tick ?? title;
    } else if (w.choices || w.kind === 'yes no') {
      const choices: [string, Value][] = w.choices ? w.choices.map(c => [this.text(c), c]) : [[words.yes, { t: 'bool', v: true }], [words.no, { t: 'bool', v: false }]];
      const start = JSON.stringify(w.start), few = choices.length <= FEW;
      const all = choices.map(([label, v]) => button((few ? 'key' : '') + (JSON.stringify(v) === start ? ' first' : ''), label, () => { void send(v); }));
      const group = make('div', few ? choices.length % 2 ? 'few' : 'few pairs' : 'many', { role: 'group', 'aria-labelledby': 'question' }, ...all);
      group.addEventListener('keydown', e => {
        const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], i = all.indexOf(e.target as HTMLButtonElement);
        if (by && i >= 0) { e.preventDefault(); all[(i + by + all.length) % all.length]!.focus(); }
      });
      form.append(group);
      first = all.find(b => b.classList.contains('first')) ?? all[0] ?? title;
      ok = !all.length;
    } else {
      field = w.kind === 'long text' ? make('textarea', '', { rows: '4' }) : make('input', '', { type: w.kind === 'date' ? 'date' : 'text', ...(w.kind === 'number' ? { inputmode: 'decimal' } : {}) });
      for (const [k, v] of [['part', 'field'], ['aria-labelledby', 'question'], ['autocomplete', 'off'], ['enterkeyhint', 'done']] as const) field.setAttribute(k, v);
      const f = field;
      if (w.start) f.value = w.kind === 'date' && w.start.t === 'date' ? iso(w.start.v) : w.start.t === 'number' ? this.number(w.start.v, false) : this.text(w.start);
      f.addEventListener('input', () => { f.removeAttribute('aria-invalid'); wrong.hidden = true; });
      f.addEventListener('keydown', (e: Event) => { const k = e as KeyboardEvent; if (k.key === 'Enter' && (k.ctrlKey || k.metaKey)) form.requestSubmit(); });
      value = () => !f.value.trim() ? BLANK : w.kind === 'date' ? { t: 'date', v: (Date.parse(f.value) - EPOCH) / DAY } : { t: 'text', v: f.value };
      form.append(f);
      first = f;
    }
    wrong.hidden = true;
    form.append(wrong, foot);
    if (ok) { const b = make('button', 'key', { type: 'submit', part: 'button' }, words.ok); foot.append(b); if (first === title) first = b; }
    form.addEventListener('submit', e => { e.preventDefault(); void send(value()); });

    this.dialog.replaceChildren(form);
    this.dialog.setAttribute('aria-labelledby', 'question');
    if (!this.dialog.open) this.dialog.showModal();
    first.focus();
    if (field instanceof HTMLInputElement) field.select();
  }
  /** `soon` leaves a moment for the next question, so that the page behind doesn't flash. */
  close(soon = false) {
    clearTimeout(this.closing);
    if (soon) this.closing = window.setTimeout(() => this.close(), 60);
    else if (this.dialog.open) this.dialog.close();
  }

  private number(v: number, groups = true) { return new Intl.NumberFormat(this.region(), { useGrouping: groups, maximumFractionDigits: 12 }).format(v); }
  private text(v: Value): string {
    switch (v.t) {
      case 'number': return this.number(v.v);
      case 'date': return new Intl.DateTimeFormat(this.region(), { timeZone: 'UTC' }).format(EPOCH + v.v * DAY);
      case 'bool': return v.v ? words.yes : words.no;
      case 'text': return v.v;
      default: return '';
    }
  }
}

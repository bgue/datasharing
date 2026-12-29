import type { Value } from '../c1';
import { toPlain, type Plain } from '../bridge/values';

type Kind = 'text' | 'long text' | 'number' | 'date' | 'yes no';
/** A field of a dialog, as the core tells it. `{}` is a part that isn't shown now. */
export interface Field {
  field: string; label: string; kind: Kind; several: boolean; needed: boolean;
  /** Left out if they are as before. */
  choices?: Value[]; /** By their places. Only for a field with choices. */ chosen?: number[];
  /** Left out if it is as the person left it. */
  value?: Value;
}
export type Part = Field | { text: string } | Record<string, never>;
export interface Mark { /** Left out if it is about the whole dialog. */ field?: string; text: string }
/** `fresh`: it wasn't this one that was shown before. */
export interface Dialog { want: 'dialog'; id: number; fresh: boolean; title: string; parts: Part[]; buttons: string[]; marks: Mark[] }

/** Text as typed, a date as `2027-01-05`, and a choice by its place. */
export type Answers = Record<string, string | number | boolean | null | number[]>;
interface Act { do: 'type' | 'change' | 'press' | 'close'; field?: string; button?: number; values(): Answers }

/** What the person does, one thing at a time: the script may be busy with the one before. */
export class Turns {
  private pause = '';
  private todo: Act[] = [];
  /** A button was pressed, and what comes next is about that. */
  private pressed = false;
  constructor(private send: (pause: string, v: Value) => Promise<unknown>) {}
  add(a: Act) {
    if (this.pressed) return;
    if (a.do === 'press' || a.do === 'close') this.pressed = true;
    this.todo = this.todo.filter(t => t.do !== 'type'); // whatever comes now has the same values
    this.todo.push(a);
    this.next();
  }
  /** Something new about this field is on its way. */
  has(field: string) { return this.todo.some(t => t.field === field); }
  /** The script waits for the next. Gives whether this comes after a button. */
  ready(pause: string) { const was = this.pressed && !this.todo.length; if (was) this.pressed = false; this.pause = pause; this.next(); return was; }
  clear() { this.pause = ''; this.todo = []; this.pressed = false; }
  private next() {
    if (!this.pause || !this.todo.length) return;
    const { values, ...a } = this.todo.shift()!, { pause } = this;
    this.pause = '';
    void this.send(pause, { t: 'text', v: JSON.stringify({ ...a, values: values() }) });
  }
}

/** A dialog for a host that shows it in its own way. */
export interface HostDialog {
  title: string;
  /** From top to bottom, only what is to be seen now. */
  parts: ({ text: string } | {
    field: string; label: string; kind: Kind; several: boolean; needed: boolean; choices?: Plain[];
    /** For a field with choices, the place of the chosen one, or a list of places if it takes several. */
    value: Plain | number[];
  })[];
  /** The first is tested, the others aren't. */
  buttons: string[];
  /** What is wrong, after the first button. */
  marks: Mark[];
}
/** How a host says what the person did. `values` are of every field, by name: text as typed, dates as `2027-01-05`, choices by their places. */
export interface HostActs { change(field: string, values: Answers): void; press(button: number, values: Answers): void; close(): void }

/** Keeps what the core tells only once, for the host. */
export class Told {
  private choices = new Map<string, Value[]>();
  private values: Answers | Record<string, Plain> = {};
  private turns: Turns;
  readonly acts: HostActs;
  constructor(send: (pause: string, v: Value) => Promise<unknown>) {
    this.turns = new Turns(send);
    let all: Answers = {};
    const add = (a: Omit<Act, 'values'>, values: Answers = {}) => { this.values = { ...this.values, ...values }; const now = all = { ...all, ...values }; this.turns.add({ ...a, values: () => now }); };
    // The core decides at a change what is to be seen, and only what is seen is tested.
    this.acts = { change: (field, values) => add({ do: 'change', field }, values), press: (button, values) => { add({ do: 'change', field: '' }, values); add({ do: 'press', button }); }, close: () => add({ do: 'close' }) };
  }
  view(d: Dialog): HostDialog {
    const parts: HostDialog['parts'] = [];
    for (const p of d.parts) {
      if ('text' in p) parts.push({ text: p.text as string });
      else if ('field' in p) {
        const { choices, chosen, value, ...f } = p as Field, places = !!chosen;
        if (choices) this.choices.set(f.field, choices);
        if (value) (this.values as Record<string, Plain>)[f.field] = toPlain(value);
        const all = this.choices.get(f.field);
        parts.push({ ...f, ...(places && all ? { choices: all.map(toPlain) } : {}), value: places ? f.several ? chosen : chosen[0] ?? null : this.values[f.field] as Plain ?? null });
      }
    }
    return { title: d.title, parts, buttons: d.buttons, marks: d.marks };
  }
  ready(pause: string) { this.turns.ready(pause); }
}

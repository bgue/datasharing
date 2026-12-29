import type { Value } from '../c1';
import { make } from '../grid/rows';
import { Still } from '../edit/still';
import { box, button, cross } from './parts';
import { FEW, text, typed } from './say';
import { type Answers, type Dialog, type Field, Turns } from './turns';
import { words } from './words';

const TYPING = 120; // ms without a key before the live lines are worked out again
/** One line of the dialog. It is made when it is first seen, and then kept, so that the caret stays where it is. */
interface Row { el: HTMLElement; name: string; says(s: string): void; read?(): Answers[string]; put?(f: Field): void; wrong?: HTMLElement; ask?: () => HTMLElement | null }

/** Shows the dialogs that scripts describe. */
export class Filler {
  private dialog: HTMLDialogElement;
  private stop: HTMLButtonElement;
  private title = make('h2', '', { id: 'fill', tabindex: '-1' });
  private body = make('div', 'entries');
  private wrong = make('p', 'wrong', { role: 'alert' });
  private foot = make('div', 'foot');
  private rows: (Row | null)[] = [];
  private turns: Turns;
  /** Fields with text that hasn't been told as finished. */
  private dirty = new Set<string>();
  private typing = 0;
  private closing = 0;
  private still: Still;
  constructor(within: Element, send: (pause: string, v: Value) => Promise<unknown>, stop: () => void, private region: () => string) {
    this.turns = new Turns(send);
    const leave = () => { clearTimeout(this.typing); this.turns.add({ do: 'close', values: () => ({}) }); };
    this.dialog = box(within, 'asks', leave);
    this.dialog.setAttribute('aria-labelledby', 'fill');
    this.stop = button('quiet', words.stopScript, stop);
    const form = make('form', 'ask', { novalidate: '' }, make('header', '', {}, this.title, cross(words.closeDialog, leave)), this.body, this.wrong, this.foot);
    form.addEventListener('submit', e => { e.preventDefault(); this.press(0); });
    this.dialog.append(form); this.still = new Still(form);
  }
  get open() { return this.dialog.open; }
  mayStop(yes: boolean) { this.stop.hidden = !yes; }
  close(soon = false) {
    clearTimeout(this.closing); clearTimeout(this.typing);
    this.turns.clear(); this.still.forget();
    if (soon) this.closing = window.setTimeout(() => this.close(), 60);
    else if (this.dialog.open) this.dialog.close();
  }

  show(pause: string, d: Dialog) {
    clearTimeout(this.closing);
    if (this.still.busy(() => this.show(pause, d))) return;
    const fresh = d.fresh || !this.dialog.open;
    if (fresh) this.begin(d);
    this.title.textContent = d.title; this.title.hidden = !d.title;
    d.parts.forEach((p, i) => {
      let row = this.rows[i];
      const seen = 'text' in p || 'field' in p;
      if (!row && seen) {
        row = this.rows[i] = 'field' in p ? this.field(p as Field, `${d.id}-${i}`) : this.line();
        this.body.children[i]!.append(row.el);
      }
      (this.body.children[i] as HTMLElement).hidden = !seen;
      if (!row || !seen) return;
      row.says('field' in p ? p.label as string : p.text as string);
      // What the person is busy with counts for more.
      if ('field' in p && !this.dirty.has(row.name) && !this.turns.has(row.name)) row.put!(p as Field);
    });
    const whole = d.marks.find(m => !m.field);
    this.wrong.textContent = whole?.text ?? ''; this.wrong.hidden = !whole;
    let first: Row | undefined;
    for (const r of this.rows) if (r?.wrong) {
      const m = d.marks.find(m => m.field === r.name);
      r.wrong.textContent = m?.text ?? ''; r.wrong.hidden = !m;
      r.el.classList.toggle('amiss', !!m);
      for (const e of r.el.querySelectorAll('input,textarea,select,[role]')) if (m) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid');
      if (m) first ??= r;
    }
    const pressed = this.turns.ready(pause);
    if (fresh) {
      if (!this.dialog.open) this.dialog.showModal();
      this.dialog.scrollTop = 0;
      // A keyboard that comes up by itself would hide half of it.
      const to = matchMedia('(pointer: coarse)').matches ? null : this.rows.find(r => r?.ask)?.ask!();
      (to ?? (this.title.hidden ? this.dialog : this.title)).focus();
      if (to instanceof HTMLInputElement) to.select();
    } else if (pressed && first) { first.ask!()?.focus(); first.el.scrollIntoView({ block: 'nearest' }); }
  }
  private begin(d: Dialog) {
    this.dirty.clear(); this.turns.clear(); clearTimeout(this.typing);
    this.rows = d.parts.map(() => null);
    this.body.replaceChildren(...d.parts.map(() => make('div')));
    // The first is the one that Enter presses. It comes last, where a finished form ends.
    const others = d.buttons.slice(1).map((label, i) => button('key plain', label, () => this.press(i + 1)));
    this.foot.replaceChildren(this.stop, ...others, make('button', 'key', { type: 'submit', part: 'button' }, d.buttons[0]!));
  }
  private values = (): Answers => Object.fromEntries(this.rows.flatMap(r => r?.read ? [[r.name, r.read()]] : []));
  private changed(field: string) { clearTimeout(this.typing); this.dirty.delete(field); this.turns.add({ do: 'change', field, values: this.values }); }
  private press(i: number) {
    clearTimeout(this.typing);
    if (!i) for (const f of [...this.dirty]) this.changed(f); // so that `on change of …` comes first
    this.turns.add({ do: 'press', button: i, values: this.values });
  }

  /** It changes as the person types, so it is read out. */
  private line(): Row { const el = make('p', 'text', { role: 'status' }); return { el, name: '', says: s => { if (el.textContent !== s) el.textContent = s; } }; }
  private field(f: Field, key: string): Row {
    const name = f.field, id = `f${key}`, region = this.region();
    const wrong = make('p', 'wrong', { id: `${id}w` }), said = make('span'), must = f.needed ? [make('span', 'must', {}, ` ${words.needed}`)] : [];
    const says = (s: string) => { if (said.textContent !== s) said.textContent = s; };
    const change = () => this.changed(name);
    if (f.kind === 'yes no' && !f.chosen) {
      const tick = make('input', '', { type: 'checkbox', 'aria-describedby': wrong.id, part: 'field', ...(f.needed ? { 'aria-required': 'true' } : {}) });
      tick.addEventListener('change', change);
      return { el: make('div', 'entry', {}, make('label', 'ticked', {}, tick, said, ...must), wrong), name, says, wrong, read: () => tick.checked, put: f => { if (f.value) tick.checked = f.value.t === 'bool' && f.value.v; }, ask: () => tick };
    }
    if (f.chosen) {
      let inputs: HTMLInputElement[] = [], select: HTMLSelectElement | null = null;
      const place = make('div'), label = make('div', 'called', { id: `${id}n` }, said, ...must);
      const draw = (choices: Value[]) => {
        const all = choices.map(c => text(region, c));
        inputs = []; select = null;
        if (!f.several && all.length > FEW) {
          select = make('select', '', { 'aria-labelledby': label.id, 'aria-describedby': wrong.id, part: 'field' }, make('option', '', { value: '' }), ...all.map((s, i) => make('option', '', { value: String(i) }, s)));
          select.addEventListener('change', change);
          return place.replaceChildren(select);
        }
        inputs = all.map((_, i) => make('input', '', { type: f.several ? 'checkbox' : 'radio', name: id, value: String(i) }));
        const group = make('div', f.several ? 'many' : 'picks', { role: f.several ? 'group' : 'radiogroup', 'aria-labelledby': label.id, 'aria-describedby': wrong.id }, ...inputs.map((x, i) => make('label', '', {}, x, make('span', '', {}, all[i]!))));
        group.addEventListener('change', change);
        place.replaceChildren(group);
      };
      return {
        el: make('div', 'entry', {}, label, place, wrong), name, says, wrong,
        read: () => { const on = inputs.flatMap((x, i) => x.checked ? [i] : []); return select ? select.value === '' ? null : +select.value : f.several ? on : on[0] ?? null; },
        put: f => {
          if (f.choices) draw(f.choices);
          if (select) select.value = String(f.chosen![0] ?? ''); else inputs.forEach((x, i) => { x.checked = f.chosen!.includes(i); });
        },
        ask: () => select ?? inputs.find(x => x.checked) ?? inputs[0] ?? null,
      };
    }
    const date = f.kind === 'date', field = f.kind === 'long text' ? make('textarea', '', { rows: '3' }) : make('input', '', { type: date ? 'date' : 'text', ...(f.kind === 'number' ? { inputmode: 'decimal' } : {}) });
    for (const [k, v] of [['id', id], ['part', 'field'], ['autocomplete', 'off'], ['aria-describedby', wrong.id], ...(f.needed ? [['aria-required', 'true']] : [])] as [string, string][]) field.setAttribute(k, v);
    field.addEventListener('input', () => {
      this.dirty.add(name); wrong.hidden = true; field.removeAttribute('aria-invalid');
      clearTimeout(this.typing); this.typing = window.setTimeout(() => this.turns.add({ do: 'type', field: name, values: this.values }), TYPING);
    });
    field.addEventListener('change', () => { if (this.dirty.has(name)) change(); });
    return { el: make('div', 'entry', {}, make('label', 'called', { for: id }, said, ...must), field, wrong), name, says, wrong, read: () => field.value, put: f => { if (f.value) field.value = typed(region, f.value, date); }, ask: () => field };
  }
}

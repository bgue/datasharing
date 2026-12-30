import type { Op, Outline, OutlineSheet, Script } from '../c1';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { css } from './builder-look';
import { words } from './builder-words';
import { type Asked, type Draft, find, type From, type Kind, type Line, quote, shortName, write } from './dialog-text';
import { box, button, cross } from './parts';
import type { Needs } from './player';

const LOOK = 50; // rows, to see what kind of thing a column holds
interface Target { name: string; columns: { name: string; at: number }[] }
type Row = Line & { /** The column its answer goes in. */ into?: string | undefined; /** Its name in the script is still ours to choose. */ fresh?: boolean };
let ids = 0;
const id = () => crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), 'd');

/** Puts a dialog together by filling in, and writes it as a script, which stays the only thing that is kept. */
export class Builder {
  private dialog: HTMLDialogElement;
  private heading = make('h2', '', { id: 'building', tabindex: '-1' });
  private body = make('div', 'entries');
  private say = make('p', 'say', { role: 'alert' });
  private d!: Draft;
  private rows: Row[] = [];
  private open: Row | null = null;
  private targets: Target[] = [];
  /** Where the answers go, or thanks. */
  private target: Target | null = null;
  /** The script it is in, and the line it begins on. Null for a new one. */
  private at: { script: Script; line: number } | null = null;
  private labels: string[] = [];
  private kept = '';
  private lost = '';

  constructor(private g: Grid, private needs: Needs, private play: (script: string, handler: string, what: string) => void, private show: (script: string, message?: string) => void) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.dialog = box(g.app, 'asks build', () => this.leave());
    this.dialog.setAttribute('aria-labelledby', 'building');
    const form = make('form', 'ask', { novalidate: '' }, make('header', '', {}, this.heading, cross(words.close, () => this.leave())), this.body,
      make('div', 'foot', {}, this.say, button('quiet', words.script, () => { void this.finish(true); }), make('button', 'key', { type: 'submit', part: 'button' }, words.done)));
    form.addEventListener('submit', e => { e.preventDefault(); void this.finish(false); });
    form.addEventListener('input', () => { this.say.textContent = ''; });
    // Enter in a field would otherwise finish everything.
    form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); });
    this.dialog.append(form);
  }

  /** A new one, with a question for every column of this sheet that has a name. */
  async begin() {
    const o = await this.learn(); if (!o) return;
    const now = o.sheets.find(s => s.name === this.needs.sheet() || s.id === this.needs.sheet());
    this.at = null; this.target = this.targets.find(t => t.name === now?.name) ?? null;
    this.rows = this.target && now ? await this.columns(now, this.target) : [];
    this.d = { name: '', title: '', lines: [], then: { button: '', press: '', row: null } };
    if (!this.rows.length) this.rows = [this.question()];
    this.start(this.target ? words.addTo(this.target.name) : words.called1);
  }
  /** One that is in a script. False if it can't be shown here. */
  async change(script: Script, line: number): Promise<boolean> {
    const found = find(script.source, line);
    if (!found || !await this.learn()) return false;
    this.at = { script, line }; this.d = found.draft;
    const row = this.d.then?.row;
    this.target = row ? this.targets.find(t => t.name.toLowerCase() === row.sheet.toLowerCase()) ?? null : null;
    if (row && !this.target) delete this.d.then; // its sheet has gone, so the script is left alone
    this.rows = this.d.lines.map(l => ({ ...l, into: l.is === 'field' ? row?.put.find(p => p.field === l.name)?.column : undefined }));
    this.start(this.d.title ?? '');
    return true;
  }
  private start(title: string) {
    this.open = null; this.lost = this.say.textContent = '';
    this.d.title = title; this.heading.textContent = this.at ? words.change : words.make;
    this.draw(); this.kept = this.state();
    this.dialog.showModal(); this.dialog.scrollTop = 0; this.heading.focus();
  }
  private async learn(): Promise<Outline | null> {
    const [r, got] = await Promise.all([this.needs.ask({ ask: 'outline' }), this.needs.scripts().catch(() => null)]);
    if (r.say !== 'done' || !r.outline || !got) return null;
    this.labels = got.buttons;
    // Columns with a rule work themselves out.
    this.targets = r.outline.sheets.map(s => ({ name: s.name, columns: s.columns.filter(c => c.name && !c.rule && !/[\[\]]/.test(c.name)).map(c => ({ name: c.name!, at: c.at })) })).filter(t => t.columns.length && !/[\[\]]/.test(t.name));
    return r.outline;
  }
  private async columns(s: OutlineSheet, t: Target): Promise<Row[]> {
    const rows = Math.min(LOOK, s.dataRows - s.headings), cols = Math.max(...t.columns.map(c => c.at)) + 1;
    const r = rows > 0 ? await this.needs.ask({ ask: 'read', at: { sheet: s.id, row: s.headings, col: 0, rows, cols } }) : null, values = r?.say === 'done' ? r.values ?? [] : [];
    return t.columns.map(({ name, at }) => {
      const kinds = new Set(values.map(v => v[at]?.t).filter(k => k && k !== 'blank')), [k] = kinds;
      const kind: Kind = kinds.size === 1 ? k === 'number' ? 'number' : k === 'date' ? 'date' : k === 'bool' ? 'yesno' : 'text' : 'text';
      return { ...this.question(kind), fresh: false, label: name[0]!.toUpperCase() + name.slice(1), name: /^(button|dialog)$/i.test(name) ? `${name}_2` : name, into: name };
    });
  }
  private question(kind: Kind = 'text'): Asked & Row { return { is: 'field', name: '', label: '', kind, needed: false, from: { is: 'list', all: [] }, rest: '', fresh: true }; }

  // ---- showing

  private draw() {
    const { d } = this, seen = this.rows.filter(r => r.is !== 'hidden'), called = this.field(this.at ? words.title : words.called, d.title ?? '', v => { d.title = v; });
    const adds = make('div', 'adds', {}, button('quiet', words.addQuestion, () => this.add(this.question())), button('quiet', words.addText, () => this.add({ is: 'says', text: '' })));
    const then = d.then ? this.pick(words.then, [...this.targets.map(t => [t.name, words.addRow(t.name)] as const), ['', words.thanks] as const], this.target?.name ?? '', v => {
      this.target = this.targets.find(t => t.name === v) ?? null;
      for (const r of this.rows) if (r.is === 'field') r.into = this.match(r);
      this.draw();
    }) : make('p', 'hint', {}, words.own);
    this.body.replaceChildren(
      ...this.at && d.title === null ? [] : [make('div', '', {}, called, ...this.at ? [] : [make('p', 'hint', {}, words.calledHint)])],
      make('div', '', {}, make('h3', '', {}, words.asks), make('ol', '', { hidden: '' }, ...seen.map((r, i) => this.row(r, i, seen))), adds), make('div', '', {}, then));
    this.body.querySelector('ol')!.hidden = !seen.length;
  }
  private match(r: Row & Asked) { return this.target?.columns.find(c => [r.name, r.into, r.label].some(n => n?.toLowerCase() === c.name.toLowerCase()))?.name; }
  private field(label: string, value: string, set: (v: string) => void, long = false) {
    const key = `b${++ids}`, f = long ? make('textarea', '', { id: key, part: 'field', rows: '3' }) : make('input', '', { id: key, type: 'text', part: 'field', autocomplete: 'off' });
    f.value = value; f.addEventListener('input', () => set(f.value));
    return make('div', 'entry', {}, make('label', 'called', { for: key }, label), f);
  }
  private pick(label: string, all: (readonly [string, string])[], value: string, set: (v: string) => void) {
    const key = `b${++ids}`, s = make('select', '', { id: key, part: 'field' }, ...all.map(([v, text]) => make('option', '', { value: v }, text)));
    s.value = value; s.addEventListener('change', () => { set(s.value); if (!s.isConnected) this.body.querySelectorAll('select').forEach(x => { if (x.previousElementSibling?.textContent === label) x.focus(); }); });
    return make('div', 'entry', {}, make('label', 'called', { for: key }, label), s);
  }
  private names(r: Row): [string, string] {
    return r.is === 'field' ? [r.label.trim() || words.noLabel, words.kinds[r.kind] + (this.d.then && this.target && !r.into ? words.notKept : '')] : r.is === 'says' ? [r.text.trim() || words.says, words.text] : [r.text.trim().split('\n')[0]!, words.byHand];
  }
  private row(r: Row, i: number, seen: Row[]) {
    const [name, kind] = this.names(r), title = make('b', '', {}, name), kindly = make('span', '', {}, kind), open = this.open === r;
    const fold = button('fold', '', () => { this.open = open ? null : r; this.draw(); this.at_(i)?.focus(); }, { 'aria-expanded': String(open) });
    fold.append(title, kindly);
    if (!open) return make('li', '', {}, fold);
    const retitle = () => { title.textContent = this.names(r)[0]; }, inside: HTMLElement[] = [];
    if (r.is === 'says') inside.push(this.field(words.text, r.text, v => { r.text = v.replace(/\s*\n\s*/g, ' '); retitle(); }));
    else if (r.is !== 'field') inside.push(make('pre', '', {}, r.text));
    else {
      inside.push(this.field(words.question, r.label, v => { r.label = v; retitle(); }),
        this.pick(words.kind, Object.entries(words.kinds), r.kind, v => { r.kind = v as Kind; this.draw(); }));
      if (r.kind === 'one' || r.kind === 'several') inside.push(...this.choices(r));
      const tick = make('input', '', { type: 'checkbox', part: 'field' }); tick.checked = r.needed; tick.addEventListener('change', () => { r.needed = tick.checked; });
      inside.push(make('label', 'ticked', {}, tick, make('span', '', {}, words.needed)));
      if (this.d.then && this.target) inside.push(this.pick(words.goes, [...this.target.columns.map(c => [c.name, c.name] as const), ['', words.nowhere]], r.into ?? '', v => { r.into = v || undefined; kindly.textContent = this.names(r)[1]; }));
    }
    const move = (label: string, by: number) => {
      const to = i + by, other = seen[to], can = !!other;
      return button('quiet', label, () => {
        if (!other) return;
        const a = this.rows.indexOf(r), b = this.rows.indexOf(other); this.rows.splice(a, 1); this.rows.splice(b, 0, r); this.draw();
        [...this.body.querySelectorAll<HTMLElement>('.moves button')].find(b => b.textContent === label)?.focus(); this.at_(to)?.scrollIntoView({ block: 'nearest' });
      }, { 'aria-disabled': String(!can) });
    };
    inside.push(make('div', 'moves', {}, move(words.up, -1), move(words.down, 1), button('quiet', words.remove, () => { this.rows.splice(this.rows.indexOf(r), 1); this.open = null; this.draw(); (this.at_(Math.min(i, seen.length - 2)) ?? this.heading).focus(); })));
    return make('li', '', {}, fold, make('div', 'unfold', {}, ...inside));
  }
  private at_(i: number) { return this.body.querySelectorAll<HTMLElement>('.fold')[i]; }
  private choices(r: Asked): HTMLElement[] {
    const { from } = r, key = (f: From) => f.is === 'column' ? `${f.sheet}\n${f.column}`.toLowerCase() : f.is;
    const columns = this.targets.flatMap(t => t.columns.map(c => ({ is: 'column', sheet: t.name, column: c.name } as const)));
    if (from.is === 'column' && !columns.some(c => key(c) === key(from))) columns.push(from);
    const all: From[] = [from.is === 'list' ? from : { is: 'list', all: [] }, ...columns, ...from.is === 'other' ? [from] : []];
    return [this.pick(words.choices, all.map(f => [key(f), f.is === 'list' ? words.typed : f.is === 'column' ? words.column(f.sheet, f.column) : words.written] as const), key(from), v => { r.from = all.find(f => key(f) === v)!; this.draw(); }),
      ...from.is === 'list' ? [this.field(words.list, from.all.join('\n'), v => { from.all = [...new Set(v.split('\n').map(s => s.trim()).filter(Boolean))]; }, true)] : []];
  }
  private add(r: Row) {
    // Before what is only in the script, as checks come last there.
    this.rows.splice(this.rows.findLastIndex(x => x.is === 'field' || x.is === 'says') + 1, 0, r);
    this.edit(r);
  }
  /** Opens one and puts the caret in it. */
  private edit(r: Row) {
    this.open = r; this.draw();
    const f = this.body.querySelector<HTMLElement>('.unfold input'); f?.focus(); f?.closest('li')!.scrollIntoView({ block: 'nearest' });
  }

  // ---- finishing

  private state() { return JSON.stringify([this.d.title, this.rows, this.target?.name]); }
  private leave() {
    const now = this.state();
    if (now === this.kept || now === this.lost) { this.dialog.close(); return; }
    this.lost = now; this.say.textContent = words.leaveAnyway;
  }
  /** What is missing, and the line it is missing in. */
  private wrong(): [string, Row?] | null {
    const { mistakes } = words, title = this.d.title?.trim(), fields = this.rows.filter(r => r.is === 'field');
    if (!title && !(this.at && this.d.title === null)) return [mistakes.name];
    if (!this.at && /[\[\]]/.test(title!)) return [mistakes.letters];
    if (!fields.length) return [mistakes.none];
    for (const r of this.rows) {
      if (r.is === 'field' && !r.label.trim()) return [mistakes.label, r];
      if (r.is === 'says' && !r.text.trim()) return [mistakes.text, r];
      if (r.is === 'field' && (r.kind === 'one' || r.kind === 'several') && r.from.is === 'list' && !r.from.all.length) return [mistakes.choices, r];
    }
    if (this.d.then && this.target) {
      const into = fields.filter(r => r.into);
      if (!into.length) return [mistakes.where, fields[0]];
      const twice = into.find((r, i) => into.findIndex(x => x.into === r.into) < i); if (twice) return [mistakes.twice, twice];
    }
    return null;
  }
  private text(): { source: string; button: string } {
    const { d } = this, taken = this.rows.flatMap(r => r.is === 'field' && !r.fresh ? [r.name] : []);
    // Text from the builder is on one line, and so are its names.
    for (const r of this.rows) if (r.is === 'field') { r.label = r.label.trim(); if (r.fresh) { r.name = shortName(r.label, taken); taken.push(r.name); r.fresh = false; } }
    d.title = d.title?.trim() ?? null; d.lines = this.rows.map(({ into: _, fresh: _f, ...l }) => l as Line);
    if (d.then) {
      d.then.row = this.target ? { sheet: this.target.name, put: this.rows.flatMap(r => r.is === 'field' && r.into ? [{ column: r.into, field: r.name }] : []) } : null;
      if (!this.at) {
        const has = new Set(this.labels.map(l => l.toLowerCase())); let label = d.title!; for (let i = 2; has.has(label.toLowerCase()); i++) label = `${d.title} ${i}`;
        d.name = d.then.button = label; d.then.press = this.target ? words.add : words.ok; d.lines.push({ is: 'hidden', text: `  buttons ${quote(d.then.press)}, ${quote(words.cancel)}` });
      }
    }
    return { source: this.at ? write(d, this.at.script.source, this.at.line) : write(d), button: d.then?.button ?? '' };
  }
  private async finish(show: boolean) {
    const { g, at } = this, wrong = this.wrong();
    if (wrong) { if (wrong[1]) this.edit(wrong[1]); else this.body.querySelector<HTMLElement>(wrong[0] === words.mistakes.none ? '.adds button' : 'input')?.focus(); this.say.textContent = wrong[0]; return; }
    const { source, button } = this.text(), script = at?.script.id ?? id();
    if (source !== at?.script.source) {
      const ops: Op[] = [{ op: 'script', id: script, source }, ...at ? [] : [{ op: 'button', sheet: this.needs.sheet(), id: id(), label: button } as const]];
      const r = await g.apply(at ? words.labels.change : words.labels.make, ops);
      if (r?.say === 'refused') { this.say.textContent = r.message; return; }
    }
    this.kept = this.state(); this.dialog.close();
    if (show) return this.show(script);
    const checked = await this.needs.ask({ ask: 'run', script, handler: '' });
    if (checked.say === 'refused') return this.show(script, checked.message);
    g.notes.show(at ? words.changed : words.made(button), button ? { label: words.tryIt, run: () => this.play(script, `click of [${button}]`, button) } : undefined);
  }
}

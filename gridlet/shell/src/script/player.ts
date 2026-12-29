import type { Button, Range, Request, Script, Value } from '../c1';
import type { Grid } from '../grid/grid';
import type { Result } from '../grid/port';
import { make } from '../grid/rows';
import { call, type Reach } from './call';
import { Writer } from './writer';
import { css } from './look';
import { button } from './parts';
import { Question, type Wants } from './question';
import { words } from './words';

export interface Needs {
  ask(request: Request): Promise<Result>;
  /** The scripts as they are now, and the labels of every sheet's buttons. */
  scripts(): Promise<{ scripts: Script[]; buttons: string[] }>;
  sheet(): string;
  /** Shows these cells and selects them, on another sheet too. */
  go(at: Range): void;
  /** What scripts may call. */
  reach: Reach;
  region(): string;
  /** Whether people may write scripts. */
  write: boolean;
}
const STOP_AFTER = 1000; // docs/LANGUAGE.md
const LONGEST = 2 ** 31 - 1; // of a timer, ms

/** Runs scripts for a person: the buttons in the line, the questions, Stop, and what went wrong. */
export class Player {
  private keys = make('div', 'buttons', { role: 'group', 'aria-label': words.buttons });
  private list: Button[] = [];
  private busy: { what: string; timer: number; from: Element | null } | null = null;
  private waiting = 0;
  /** Those that start by themselves and wait for their turn. */
  private due: { script: string; handler: string }[] = [];
  private gone = false;
  private online = () => { void this.happened('online'); };
  private offline = () => { void this.happened('offline'); };
  private question: Question;
  /** Calls end with the script. */
  private calls = new AbortController();
  /** The question of our own that is being asked, and the sites that have been allowed. */
  private own: ((yes: boolean) => void) | null = null;
  private allowed = new Set<string>();
  /** How far it says it is. */
  private far = '';
  readonly writer: Writer | null;

  constructor(private g: Grid, private needs: Needs) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    g.line.el.insertBefore(this.keys, g.line.el.querySelector('.do'));
    this.question = new Question(g.app, async (pause, value) => {
      if (this.own) { this.own(value.t === 'bool' && value.v); return null; }
      const r = await needs.ask({ ask: 'answer', pause, value });
      if (r.say === 'refused' && r.why === 'bad_value') return r.message;
      // Anything else means that the script has moved on or gone.
      this.question.close(true);
      return null;
    }, () => this.stop(), needs.region);
    this.writer = needs.write ? new Writer(g, needs, (script, handler, what) => this.run(script, handler, what)) : null;
    this.draw();
    addEventListener('online', this.online); addEventListener('offline', this.offline);
  }
  destroy() { this.gone = true; this.due = []; removeEventListener('online', this.online); removeEventListener('offline', this.offline); this.finished(); }

  /** Runs every script that has a handler for this. */
  async happened(event: 'open' | 'online' | 'offline') {
    const { scripts } = await this.needs.scripts().catch(() => ({ scripts: [] as Script[] })), has = RegExp(`^\\s*on\\s+${event}\\s*(#.*)?$`, 'im');
    for (const s of scripts) if (has.test(s.source)) this.start(s.id, event);
  }
  private start(script: string, handler: string) { this.due.push({ script, handler }); this.next(); }
  private next() {
    if (this.busy || this.gone) return;
    const d = this.due.shift(); if (d) void this.run(d.script, d.handler, '', true);
  }

  buttons(list: Button[]) {
    if (JSON.stringify(list) === JSON.stringify(this.list)) return;
    this.list = list;
    if (!this.busy) this.draw();
  }
  private draw() {
    this.keys.replaceChildren(...this.list.map(b => button('key', b.label, () => { void this.run('', `click of [${b.label}]`, b.label); }, { 'data-id': b.id })));
    this.keys.hidden = !this.list.length;
  }

  /** `alone`: nobody asked for it, so what the person is doing goes on. */
  async run(script: string, handler: string, what: string, alone = false) {
    if (this.busy) return;
    const { g } = this;
    if (!alone) { g.editor.commit(); g.notes.hide(); }
    this.busy = { what, from: g.root.activeElement, timer: window.setTimeout(() => this.offerStop(), STOP_AFTER) };
    if (!alone) for (const b of this.keys.children) b.setAttribute('aria-disabled', 'true');
    this.question.mayStop(false);
    const r = await this.needs.ask({ ask: 'run', script, handler });
    this.finished();
    setTimeout(() => this.next());
    if (this.gone) return;
    if (r.say === 'done') { if (!alone) g.announce(words.finished(what)); return; }
    // `Line 4: …` or `Line 4, in discount: …`, as core/src/engine/words.rs writes it. Mistakes come a line each; the first will do.
    const m = /^Line (\d+)(?:, in ([^:]+))?: (.*)/.exec(r.message);
    if (!m) return g.notes.show(r.message);
    const show = this.writer && { label: words.showMe, run: () => { void this.writer!.open({ script, handler, message: r.message }); } };
    g.notes.show(words.failed(what, m[1]!, m[2] ?? '', m[3]!), show ?? { label: words.hide, run: () => {} }, true);
  }
  private finished() {
    clearTimeout(this.waiting);
    this.calls.abort(); this.calls = new AbortController(); this.own?.(false); this.far = '';
    this.question.close();
    if (!this.busy) return;
    const { timer, from } = this.busy, had = this.keys.contains(this.g.root.activeElement), id = from?.getAttribute('data-id');
    clearTimeout(timer);
    this.busy = null;
    this.draw();
    if (had) { const b = [...this.keys.children].find(b => b.getAttribute('data-id') === id) as HTMLElement | undefined; if (b) b.focus(); else this.g.focus(); }
  }
  private offerStop() {
    this.question.mayStop(true);
    const had = this.keys.contains(this.g.root.activeElement);
    const stop = button('key stop', words.stop, () => this.stop());
    this.keys.replaceChildren(make('span', 'busy', { role: 'status' }, this.far || words.running(this.busy!.what)), stop);
    this.keys.hidden = false;
    if (had && !this.question.open) stop.focus();
  }
  /** Asked once for each site, until the page is closed. */
  private async allow(site: string) {
    if (this.allowed.has(site)) return true;
    const yes = await new Promise<boolean>(ok => { this.own = ok; this.question.show('', { want: 'ask', kind: 'yes no', text: words.mayUse(site) }); });
    this.own = null; this.question.close(true);
    if (yes) this.allowed.add(site);
    return yes;
  }
  private stop() {
    const b = this.keys.querySelector('.stop');
    if (b) { b.textContent = words.stopping; b.setAttribute('aria-disabled', 'true'); }
    void this.needs.ask({ ask: 'stop' });
  }

  /** The script wants something of the outside. */
  pause(pause: string, wants: unknown) {
    const w = wants as Wants;
    if (w.want === 'note') this.g.notes.show(w.text);
    else if (w.want === 'run') this.start(w.script, w.handler);
    else if (w.want === 'go') this.needs.go(w.at);
    else if (w.want === 'progress') {
      const show = (n: number) => new Intl.NumberFormat(this.needs.region(), { maximumFractionDigits: 1 }).format(n);
      this.far = words.progress(this.busy?.what ?? '', show(w.at), show(w.of));
      const line = this.keys.querySelector('.busy'); if (line) line.textContent = this.far;
    } else if (w.want === 'call') {
      this.question.close(true);
      const { signal } = this.calls;
      void call(w, this.needs.reach, site => this.allow(site), signal).then(v => { if (!signal.aborted) void this.needs.ask({ ask: 'answer', pause, value: { t: 'text', v } }); });
    }
    else if (w.want === 'wait') {
      this.question.close();
      const until = performance.now() + w.seconds * 1000;
      const go = () => {
        const left = until - performance.now();
        if (left > 0) this.waiting = window.setTimeout(go, Math.min(left, LONGEST)); else void this.needs.ask({ ask: 'answer', pause, value: { t: 'blank' } as Value });
      };
      go();
    } else this.question.show(pause, w);
  }
}

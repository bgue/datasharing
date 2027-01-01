import type { Button, CellRef, Listen, Range, Request, Script, Value } from '../c1';
import type { Grid } from '../grid/grid';
import type { Result } from '../grid/port';
import { make } from '../grid/rows';
import type { Reach } from './call';
import type { Writer } from './writer';
import { css } from './look';
import { button } from './parts';
import type { Filler } from './filler';
import type { Question, Wants } from './question';
import type { HostActs, HostDialog, Told } from './turns';
import { words } from './words';

export interface Needs {
  ask(request: Request): Promise<Result>;
  /** The scripts as they are now, and the labels of every sheet's buttons. */
  scripts(): Promise<{ scripts: Script[]; buttons: string[] }>;
  sheet(): string;
  /** Shows these cells and selects them, on another sheet too. */
  go(at: Range): void;
  /** Checks rows, and holds them to be sent if there is a service. What is wrong, or nothing. */
  hold?(at: Range, service?: string): Promise<string>;
  /** The script is over, and its changes were kept or not. */
  settle?(kept: boolean): void;
  /** Offers a dialog to the host. Gives what to tell it from then on, if it shows the dialog itself. */
  dialog?(d: HostDialog, acts: HostActs): ((d: HostDialog | null) => void) | undefined;
  /** What scripts may call. */
  reach: Reach;
  region(): string;
  /** Fetches what a running script shows. */
  windows(): Promise<Windows>;
  /** Fetches the script editor, where people may write scripts. */
  writer?(): Promise<typeof import('./writer')>;
}
type Windows = typeof import('./windows');
/** What a run came back with. */
export interface Wrong { script: string; handler: string; message: string }
interface Start { script: string; handler: string; at?: CellRef; with?: string }
const SETTLED = 150; // ms without moving, for `on select of …`
const STOP_AFTER = 1000; // docs/LANGUAGE.md
const LONGEST = 2 ** 31 - 1; // of a timer, ms

/** Runs scripts for a person: the buttons in the line, the questions, Stop, and what went wrong. */
export class Player {
  private sizes: ResizeObserver;
  private keys = make('div', 'buttons', { role: 'group', 'aria-label': words.buttons });
  private list: Button[] = [];
  private busy: { what: string; timer: number; from: Element | null } | null = null;
  private waiting = 0;
  /** Those that start by themselves and wait for their turn. */
  private due: Start[] = [];
  /** The handlers that start by themselves. */
  private listens: Listen[] = [];
  private moved = 0;
  /** The script took back what started it, and with it what it submitted. */
  private forgotten = false;
  private gone = false;
  private online = () => { this.happened('online'); };
  private offline = () => { this.happened('offline'); };
  /** Not there before the first run. */
  private windows: Windows | null = null;
  private question: Question | null = null;
  private filler: Filler | null = null;
  /** The host shows this dialog. */
  private theirs: { told: Told; show(d: HostDialog | null): void } | null = null;
  /** Calls end with the script. */
  private calls = new AbortController();
  /** The question of our own that is being asked, and the sites that have been allowed. */
  private own: ((yes: boolean) => void) | null = null;
  private allowed = new Set<string>();
  /** How far it says it is. */
  private far = '';
  private writer: Writer | null = null;

  constructor(private g: Grid, private needs: Needs) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    g.line.el.insertBefore(this.keys, g.line.el.querySelector('.do'));
    // A fade says that there are more.
    const cut = () => { const k = this.keys; k.classList.toggle('cut', k.scrollLeft + k.clientWidth < k.scrollWidth - 2); }; this.keys.addEventListener('scroll', cut, { passive: true }); this.sizes = new ResizeObserver(cut); this.sizes.observe(this.keys);
    this.draw();
    addEventListener('online', this.online); addEventListener('offline', this.offline);
  }
  /** The windows, fetched when they are first needed. */
  private async ready() {
    const { g, needs } = this, w = await needs.windows(); if (this.windows || this.gone) return;
    this.windows = w;
    this.question = new w.Question(g.app, async (pause, value) => {
      if (this.own) { this.own(value.t === 'bool' && value.v); return null; }
      const r = await needs.ask({ ask: 'answer', pause, value });
      if (r.say === 'refused' && r.why === 'bad_value') return r.message;
      // Anything else means that the script has moved on or gone.
      this.question!.close(true);
      return null;
    }, () => this.stop(), needs.region);
    this.filler = new w.Filler(g.app, this.reply, () => this.stop(), needs.region);
  }
  /** There will be something to run, so they can come now. */
  private soon() { if (!this.windows) this.ready().catch(() => {}); }
  destroy() { this.gone = true; this.sizes.disconnect(); this.due = []; clearTimeout(this.moved); removeEventListener('online', this.online); removeEventListener('offline', this.offline); this.finished(); }

  /** Opens the script editor, at a mistake if there is one. */
  async write(wrong?: Wrong) { await (await this.tools())?.open(wrong); }
  /** Opens a window to put a dialog together. */
  async build() { await (await this.tools())?.build(); }
  private async tools() {
    const { g, needs } = this;
    if (!this.writer) {
      let made; try { made = await needs.writer!(); } catch (e) { if (!this.gone) g.notes.show((e as Error).message); return null; }
      if (this.gone) return null;
      this.writer ??= new made.Writer(g, needs, (script, handler, what) => this.run(script, handler, what)); // two taps
    }
    return this.writer;
  }

  /** Runs every script that has a handler for this. */
  happened(event: 'open' | 'online' | 'offline') { for (const l of this.listens) if (l.handler === event) this.start(l); }
  hears(list: Listen[]) { this.listens = list; if (list.length) this.soon(); }
  /** The person is somewhere else. Only where they stay counts. */
  selected(at: CellRef) {
    clearTimeout(this.moved);
    const all = this.listens.filter(l => l.handler.startsWith('select ')); if (!all.length) return;
    this.moved = window.setTimeout(() => { this.due = this.due.filter(d => !d.handler.startsWith('select ')); for (const { script, handler } of all) this.start({ script, handler, at }); }, SETTLED);
  }
  start(s: Start) { this.due.push(s); this.next(); }
  private next() {
    if (this.busy || this.gone) return;
    const d = this.due.shift(); if (d) void this.run(d.script, d.handler, '', d);
  }

  buttons(list: Button[]) {
    if (JSON.stringify(list) === JSON.stringify(this.list)) return;
    this.list = list; if (list.length) this.soon();
    if (!this.busy) this.draw();
  }
  private draw() {
    this.keys.replaceChildren(...this.list.map(b => button('key', b.label, () => { void this.run('', `click of [${b.label}]`, b.label); }, { 'data-id': b.id })));
    this.keys.hidden = !this.list.length;
  }

  /** `alone`: nobody asked for it, so what the person is doing goes on. */
  async run(script: string, handler: string, what: string, alone?: Start) {
    if (this.busy) return;
    const { g } = this;
    if (!alone) { g.editor.commit(); g.notes.hide(); }
    this.busy = { what, from: g.root.activeElement, timer: window.setTimeout(() => this.offerStop(), STOP_AFTER) };
    if (!alone) for (const b of this.keys.children) b.setAttribute('aria-disabled', 'true');
    if (!this.windows) try { await this.ready(); } catch (e) { this.finished(); g.notes.show((e as Error).message); return; }
    if (this.gone) return;
    this.question!.mayStop(false); this.filler!.mayStop(false);
    this.forgotten = false;
    const { row, col } = g.sel.active, at = alone ? alone.at : { sheet: this.needs.sheet(), row, col };
    const r = await this.needs.ask({ ask: 'run', script, handler, ...(at ? { at } : {}), ...(alone?.with === undefined ? {} : { with: alone.with }) });
    this.needs.settle?.(r.say === 'done' && !this.forgotten);
    this.finished();
    setTimeout(() => this.next());
    if (this.gone) return;
    if (r.say === 'done') { if (!alone) g.announce(words.finished(what)); return; }
    // `Line 4: …` or `Line 4, in discount: …`, as core/src/engine/words.rs writes it. Mistakes come a line each; the first will do.
    const m = /^Line (\d+)(?:, in ([^:]+))?: (.*)/.exec(r.message);
    if (!m) return g.notes.show(r.message);
    const show = this.needs.writer && { label: words.showMe, run: () => { void this.write({ script, handler, message: r.message }); } };
    g.notes.show(words.failed(what, m[1]!, m[2] ?? '', m[3]!), show ?? { label: words.hide, run: () => {} }, true);
  }
  /** A script of the host's: `go` starts it, and whoever asked hears how it went. */
  async host<T>(go: () => Promise<T>, what: string): Promise<T> {
    const { g } = this;
    while (this.busy) await new Promise(r => setTimeout(r, 50)); // at most one at a time
    g.editor.commit(); g.notes.hide();
    this.busy = { what, from: g.root.activeElement, timer: window.setTimeout(() => this.offerStop(), STOP_AFTER) };
    for (const b of this.keys.children) b.setAttribute('aria-disabled', 'true');
    try { if (!this.windows) await this.ready(); this.question?.mayStop(false); this.filler?.mayStop(false); this.forgotten = false; const r = await go(); this.needs.settle?.(!this.forgotten); return r; }
    catch (e) { this.needs.settle?.(false); throw e; }
    finally { this.finished(); setTimeout(() => this.next()); }
  }
  private reply = (pause: string, value: Value) => this.needs.ask({ ask: 'answer', pause, value });
  private dialog(pause: string, d: Extract<Wants, { want: 'dialog' }>) {
    if (d.fresh) {
      this.shut();
      const told = new this.windows!.Told(this.reply), view = told.view(d), show = this.needs.dialog?.(view, told.acts);
      if (show) { this.theirs = { told, show }; this.filler!.close(); }
      else return this.filler!.show(pause, d);
      told.ready(pause);
    } else if (this.theirs) { const { told, show } = this.theirs; show(told.view(d)); told.ready(pause); }
    else this.filler!.show(pause, d);
  }
  private shut() { const t = this.theirs; this.theirs = null; t?.show(null); }
  private finished() {
    clearTimeout(this.waiting);
    this.calls.abort(); this.calls = new AbortController(); this.own?.(false); this.far = '';
    this.question?.close(); this.filler?.close(); this.shut();
    if (!this.busy) return;
    const { timer, from } = this.busy, id = from?.getAttribute('data-id');
    // The button may have made way for Stop meanwhile. Then a question that closes has nowhere to give the focus back to.
    const now = this.g.root.activeElement, lost = id && !from!.isConnected && (now ? now.closest('dialog:not([open])') : (document.activeElement ?? document.body) === document.body), had = lost || this.keys.contains(now);
    clearTimeout(timer);
    this.busy = null;
    this.draw();
    if (had) { const b = [...this.keys.children].find(b => b.getAttribute('data-id') === id) as HTMLElement | undefined; if (b) b.focus(); else this.g.focus(); }
  }
  private offerStop() {
    this.question?.mayStop(true); this.filler?.mayStop(true);
    const had = this.keys.contains(this.g.root.activeElement);
    const stop = button('key stop', words.stop, () => this.stop());
    this.keys.replaceChildren(make('span', 'busy', { role: 'status' }, this.far || words.running(this.busy!.what)), stop);
    this.keys.hidden = false;
    if (had && !this.question?.open && !this.filler?.open) stop.focus();
  }
  /** Asked once for each site, until the page is closed. */
  private async allow(site: string) {
    if (this.allowed.has(site)) return true;
    const yes = await new Promise<boolean>(ok => { this.own = ok; this.question!.show('', { want: 'ask', kind: 'yes no', text: words.mayUse(site) }); });
    this.own = null; this.question!.close(true);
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
    else if (w.want === 'run') this.start({ script: w.script, handler: w.handler });
    else if (w.want === 'forget') this.forgotten = true;
    else if (w.want === 'submit') {
      this.question!.close(true);
      const { signal } = this.calls;
      void (this.needs.hold?.(w.at, w.service) ?? Promise.resolve(words.noForms)).then(v => { if (!signal.aborted) void this.needs.ask({ ask: 'answer', pause, value: v ? { t: 'text', v } : { t: 'blank' } }); });
    }
    else if (w.want === 'go') this.needs.go(w.at);
    else if (w.want === 'dialog') { this.question!.close(true); this.dialog(pause, w); }
    else if (w.want === 'shut') { this.shut(); this.filler!.close(true); }
    else if (w.want === 'progress') {
      const show = (n: number) => new Intl.NumberFormat(this.needs.region(), { maximumFractionDigits: 1 }).format(n);
      this.far = words.progress(this.busy?.what ?? '', show(w.at), show(w.of));
      const line = this.keys.querySelector('.busy'); if (line) line.textContent = this.far;
    } else if (w.want === 'call') {
      this.question!.close(true);
      const { signal } = this.calls;
      void this.windows!.call(w, this.needs.reach, site => this.allow(site), signal).then(v => { if (!signal.aborted) void this.needs.ask({ ask: 'answer', pause, value: { t: 'text', v } }); });
    }
    else if (w.want === 'wait') {
      this.question!.close();
      const until = performance.now() + w.seconds * 1000;
      const go = () => {
        const left = until - performance.now();
        if (left > 0) this.waiting = window.setTimeout(go, Math.min(left, LONGEST)); else void this.needs.ask({ ask: 'answer', pause, value: { t: 'blank' } as Value });
      };
      go();
    } else this.question!.show(pause, w);
  }
}

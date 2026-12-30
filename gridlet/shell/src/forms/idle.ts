import { make } from '../grid/rows';
import { box, button } from '../script/parts';
import { words } from './words';

/**
 * Clears a form that someone has left. It goes by the clock and not by a timer alone, because timers stand still while a tablet sleeps.
 * `ready`: `no` when there is nothing to clear, `ask` when someone may still want it, `go` when nobody will miss it.
 */
export class Idle {
  private last = Date.now();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: HTMLDialogElement | null = null;
  private end = new AbortController();
  private warn: number;

  constructor(private el: HTMLElement, private after: number, warning: number, private ready: () => 'no' | 'ask' | 'go', private clear: () => void) {
    this.warn = Math.min(warning, after / 2);
    const { signal } = this.end, touched = () => { if (!this.asking) this.last = Date.now(); };
    for (const e of ['pointerdown', 'pointermove', 'keydown', 'input', 'scroll', 'wheel']) el.addEventListener(e, touched, { signal, capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.look(); }, { signal }); addEventListener('pageshow', () => this.look(), { signal });
    this.look();
  }
  /** Another form begins. */
  restart() { this.last = Date.now(); this.hide(); this.look(); }
  close() { clearTimeout(this.timer); this.end.abort(); this.hide(); }
  private hide() { this.asking?.close(); this.asking?.remove(); this.asking = null; }
  private look() {
    clearTimeout(this.timer); if (this.end.signal.aborted) return;
    const left = this.last + this.after - Date.now(), ready = this.ready(), next = (ms: number) => { this.timer = setTimeout(() => this.look(), ms); };
    if (ready === 'no') { this.hide(); return next(Math.min(1000, this.warn)); }
    if (left <= 0) { this.last = Date.now(); this.hide(); this.clear(); return next(1000); }
    if (ready === 'go' || left > this.warn) return next(Math.max(20, ready === 'go' ? left : left - this.warn));
    this.ask(Math.ceil(left / 1000)); next(left % 1000 || 1000);
  }
  private ask(seconds: number) {
    if (!this.asking) {
      const stay = () => this.restart(), d = this.asking = box(this.el, '', stay), said = make('p', '', { id: 'idle-said' });
      d.setAttribute('role', 'alertdialog'); d.setAttribute('aria-labelledby', 'idle-title'); d.setAttribute('aria-describedby', 'idle-said');
      // Any tap or key is an answer, and does nothing else.
      d.addEventListener('click', stay); d.addEventListener('keydown', e => { e.preventDefault(); stay(); });
      d.append(make('div', 'ask', {}, make('header', '', {}, make('h2', '', { id: 'idle-title' }, words.there)), said, make('div', 'foot', {}, button('key', words.here, stay))));
      d.showModal(); d.querySelector<HTMLElement>('.key')!.focus();
    }
    this.asking.querySelector('#idle-said')!.textContent = words.soon(seconds);
  }
}

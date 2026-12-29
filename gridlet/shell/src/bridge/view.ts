import type { Book, Range, Request } from '../c1';
import type { Shown } from './shown';

export { Flag, Shown } from './shown';

/** Whether changes are being kept, and whether this tab may make any. */
export interface Status {
  /** `kept`: everything reported as done is on this device. `off`: the host didn't ask for that. The rest are failures. */
  storage: 'kept' | 'off' | 'blocked' | 'full' | 'failed';
  editing: boolean;
  /** Why not, if `editing` is false. With `other_tab`, offer `takeOver`. */
  why?: 'host' | 'other_tab';
  /** One sentence for the person. */
  message: string;
}
export interface Finished { /** Left out if nothing changed. */ tx?: string; /** On this device. False when storage is off or failing. */ saved: boolean }
export type News = { news: 'status'; status: Status } | { news: 'outline' } | { news: 'problem'; message: string }
  /** A script is asking something. Answer with the request `answer`. */
  | { news: 'pause'; pause: string; wants: unknown };

/** What a view can do. It never holds the book, and never changes anything except by asking. */
export interface Stage {
  /**
   * Sends a request. It resolves when the change is done and, if storage is on, on the device; it rejects with a
   * `GridletError`, whose message is a sentence to show. Ask for a `window` whenever the visible cells change; the last
   * one is asked for again by itself after a restart. Views come through `show`, not here.
   */
  ask(request: Request): Promise<Finished>;
  /** Tells the host what is selected. */
  select(at: Range): void;
  /**
   * The book with `cells` and `rows` left out: sheets, column names and widths, headings, frozen rows and hidden rows. Ask again
   * after `outline` news. In a big book this is slow after structural changes, so don't wait for it before drawing.
   */
  outline(): Promise<Book>;
  status(): Status;
  /** Moves editing here from another tab. */
  takeOver(): Promise<void>;
}
/** The part that people see. The bridge calls `mount` once, when the core is ready, and `destroy` once, last. */
export interface View {
  /** Build inside `root`. Page policies may forbid style attributes and elements: use `adoptedStyleSheets` and `.style`. */
  mount(root: ShadowRoot, stage: Stage): void;
  /** `shown` is only good until the next `show` returns. */
  show(shown: Shown): void;
  tell?(news: News): void;
  destroy(): void;
}

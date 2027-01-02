import type { Reach } from '../script/call';
import type { HostActs, HostDialog } from '../script/turns';
import type { Outline, Range, Reply, Request, Run } from '../c1';
import type { Shown } from './shown';

import type { Host, Report } from '../files/index';
import type { Files } from './files';
import type { Kit } from '../forms/index';
export { Flag, Shown } from './shown';
export type { Report };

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
/** What a request brought back besides: `text`, `cell`, `summary`, `outline`, `values` or `book`, as C1 section 9 says. */
export type Answered = Finished & Omit<Extract<Reply, { say: 'done' }>, 'say' | 'tx'>;
/** What the outline leaves out about rows, by position. */
export interface RowFacts { hidden: Run[]; /** Rows with a height of their own. */ heights: { row: number; px: number }[] }
export type News = { news: 'status'; status: Status }
  /** Something the outline tells may have changed. */
  | { news: 'outline' }
  /** `set_aside`: something was left out. `crashed`: Gridlet has stopped for good. */
  | { news: 'problem'; code: 'set_aside' | 'crashed'; message: string }
  /** The worker had to be replaced, and nothing was left out. */
  | { news: 'restarted'; message: string }
  /** A script is asking something. Answer with the request `answer`. */
  | { news: 'pause'; pause: string; wants: unknown };

/** What a view can do. It never holds the book, and never changes anything except by asking. */
export interface Stage {
  /**
   * Sends a request. It resolves when the change is done and, if storage is on, on the device; it rejects with a
   * `GridletError`, whose message is a sentence to show. Ask for a `window` whenever the visible cells change; the last
   * one is asked for again by itself after a restart. Views come through `show`, not here.
   */
  ask(request: Request): Promise<Answered>;
  /** Tells the host what is selected. */
  select(at: Range): void;
  /**
   * Sheets, column names and widths, headings, and how far the data goes. Quick for any size of book. Ask again after
   * `outline` news, which comes with every change.
   */
  outline(): Promise<Outline>;
  /** Hidden rows and row heights. */
  rows(sheet: string): Promise<RowFacts>;
  status(): Status;
  /** Moves editing here from another tab. */
  takeOver(): Promise<void>;
  /** Offers a script's dialog to the host. Gives what to tell it from then on, if it shows the dialog itself. */
  dialog?(d: HostDialog, acts: HostActs): ((d: HostDialog | null) => void) | undefined;
  /** What scripts may call. */
  reach: Reach;
  /** Fetches what a running script shows. */
  windows: () => Promise<typeof import('../script/windows')>;
  /** Fetches the window of ready-made sheets, with the `starters` extension only. */
  starters?: () => Promise<typeof import('../starters/index')>;
  addStarter?: (id: string) => Promise<unknown>;
  /** Fetches the window for searching, unless the host has left that out. */
  search?: () => Promise<typeof import('../menu/search')>;
  /** Fetches what shows columns beside the sheet, and which those are if the host says so. Not there if the host has left it out. */
  beside?: { load: () => Promise<typeof import('../beside/index')>; columns?: readonly string[] };
  /** Fetches the script editor, with the `scripts` option only. */
  writer?: () => Promise<typeof import('../script/writer')>;
  /** With the `forms` extension only. Fetched when first asked for. */
  forms?: () => Promise<Kit>;
  /** With the `files` or `excel` extension only. */
  files?: { /** Not only Excel's. */ own: boolean; host: Host; load(): Promise<Files>; /** Hands a finished file to the person. */ give(file: File): Promise<void> };
}
/** The part that people see. The bridge calls `mount` once, when the core is ready, and `destroy` once, last. */
export interface View {
  /** Build inside `root`. The grid counts as ready once this is done. Page policies may forbid style
   *  attributes and elements: use `adoptedStyleSheets` and `.style`. */
  mount(root: ShadowRoot, stage: Stage): void | Promise<void>;
  /** `shown` is only good until the next `show` returns. */
  show(shown: Shown): void;
  tell?(news: News): void;
  /** Runs one of the host's own scripts, showing what it asks. Without this it can ask nothing. */
  run?(go: () => Promise<Answered>, label: string): Promise<Answered>;
  /** Shows another sheet. */
  go?(sheet: string): Promise<void>;
  /** Selects cells, on whichever sheet they are. */
  point?(at: Range): Promise<void>;
  /** The grid is about to be closed: send whatever is still being typed. */
  finish?(): void;
  destroy(): void;
}

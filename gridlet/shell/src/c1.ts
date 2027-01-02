// Generated from contracts/c1-types.json. Do not edit.
export type Id = string;
export type RowId = number;
export type ColId = number;
export interface Run { from: number; count: number }
export interface Range { sheet: Id; row: number; col: number; rows: number | null; cols: number | null }
export interface CellRef { sheet: Id; row: number; col: number }
export interface Source { text: string; dialect: 'patter' | 'excel' | 'sheets' | 'ods' }
export type Content =
  | { t: 'blank' }
  | { t: 'number'; v: number }
  | { t: 'text'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'date'; v: number }
  | { t: 'formula'; src: Source };
export type Value =
  | { t: 'blank' }
  | { t: 'number'; v: number }
  | { t: 'text'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'date'; v: number }
  | { t: 'problem'; code: ProblemCode; from?: CellRef; parts?: string[] }
  | { t: 'waiting' }
  | { t: 'list'; rows: number; cols: number; v: Value[] };
export type ProblemCode = 'div0' | 'not_number' | 'not_yes_no' | 'not_date' | 'group' | 'name' | 'gone' | 'none' | 'number' | 'loop' | 'spill' | 'input' | 'parse' | 'function' | 'limit' | 'stale';
export interface Edge { width: 'thin' | 'thick' | 'double'; colour: string }
export interface Style { look?: string | null; font?: string | null; size?: number | null; bold?: boolean | null; italic?: boolean | null; underline?: boolean | null; strike?: boolean | null; ink?: string | null; fill?: string | null; align?: 'left' | 'centre' | 'right' | null; valign?: 'top' | 'middle' | 'bottom' | null; wrap?: boolean | null; format?: string | null; locked?: boolean | null; top?: Edge | null; right?: Edge | null; bottom?: Edge | null; left?: Edge | null }
export type Condition =
  | { is: 'one_of'; values: Content[] }
  | { is: 'equal'; to: Content }
  | { is: 'not_equal'; to: Content }
  | { is: 'more'; than: Content }
  | { is: 'less'; than: Content }
  | { is: 'at_least'; than: Content }
  | { is: 'at_most'; than: Content }
  | { is: 'between'; low: Content; high: Content }
  | { is: 'contains'; text: string }
  | { is: 'blank' }
  | { is: 'not_blank' }
  | { is: 'problem' }
  | { is: 'formula'; src: Source };
export type Check =
  | { check: 'needed'; when?: Source }
  | { check: 'number'; min?: number; max?: number; whole?: boolean }
  | { check: 'date'; min?: number; max?: number }
  | { check: 'list'; values: string[]; texts?: string[]; many?: boolean }
  | { check: 'pattern'; regex: string }
  | { check: 'script'; event: string }
  | { check: 'from'; sheet: Id; column: ColId }
  | { check: 'show'; when: Source }
  | { check: 'change'; when: Source }
  | { check: 'question'; text?: string; help?: string; name?: string; long?: boolean }
  | { check: 'photo' };
export interface SortKey { column: ColId; down?: boolean }
export type Target =
  | { target: 'sheet'; sheet: Id }
  | { target: 'column'; sheet: Id; column: ColId }
  | { target: 'range'; name: string; at?: Range };
export type Op =
  | { op: 'set'; at: Range; cells: Content[][] }
  | { op: 'clear'; at: Range; what: 'content' | 'style' | 'all' }
  | { op: 'style'; at: Range; style: Style }
  | { op: 'rule'; sheet: Id; column: ColId; src: Source | null }
  | { op: 'total'; sheet: Id; column: ColId; src: Source | null }
  | { op: 'name'; target: Target; to: string | null }
  | { op: 'insert'; sheet: Id; axis: 'row' | 'column'; at: number; count: number; ids: Run[] }
  | { op: 'delete'; sheet: Id; axis: 'row' | 'column'; at: number; count: number; ids: Run[] }
  | { op: 'move'; from: Range; to: CellRef }
  | { op: 'sort'; sheet: Id; by: SortKey[]; order: Run[] }
  | { op: 'filter'; sheet: Id; column: ColId; keep: Condition | null; hidden: Run[] }
  | { op: 'find'; sheet: Id; src: Source | null; hidden: Run[] }
  | { op: 'freeze'; sheet: Id; rows: number; cols: number }
  | { op: 'headings'; sheet: Id; rows: number }
  | { op: 'lock'; sheet: Id; on: boolean }
  | { op: 'size'; sheet: Id; axis: 'row' | 'column'; at: number; count: number; px: number | null }
  | { op: 'beside'; sheet: Id; at: number; count: number; how: 'folded' | 'open' | null }
  | { op: 'sheet'; do: 'add' | 'remove' | 'reorder'; id: Id; name?: string; to?: number }
  | { op: 'looks'; name: string; style: Style | null }
  | { op: 'when'; id: Id; at?: Range; test?: Condition; style: Style | null }
  | { op: 'check'; sheet: Id; column: ColId; checks: Check[] }
  | { op: 'button'; sheet: Id; id: Id; label: string | null; to?: number }
  | { op: 'script'; id: Id; source: string | null }
  | { op: 'setting'; key: 'name' | 'region'; value: string };
export type By = 'user' | 'api' | 'script' | 'extension';
export interface Transaction { id: string; by: By; label: string; ops: Op[]; now: number; seed: number }
export type JournalEntry =
  | { j: 'do'; tx: Transaction }
  | { j: 'undo'; tx: string }
  | { j: 'redo'; tx: string };
export interface Cell { row: RowId; col: ColId; content?: Content; style?: Style; last?: Value }
export interface Column { id: ColId; name?: string; px?: number; style?: Style; rule?: Source; total?: Source; checks?: Check[]; keep?: Condition; beside?: 'folded' | 'open' }
export interface Row { id: RowId; px?: number; style?: Style }
export interface When { id: Id; at: Range; test: Condition; style: Style }
export interface Button { id: Id; label: string }
export interface Sheet { id: Id; name: string; rowOrder: Run[]; colOrder: Run[]; nextRow: number; nextCol: number; headings: number; frozenRows: number; frozenCols: number; find?: Source; locked?: boolean; style?: Style; columns: Column[]; rows: Row[]; hidden: Run[]; cells: Cell[]; whens: When[]; buttons: Button[] }
export interface NamedRange { name: string; at: Range }
export interface NamedStyle { name: string; style: Style }
export interface Script { id: Id; source: string }
export interface Book { gridlet: '0.1'; name: string; region: string; sheets: Sheet[]; names: NamedRange[]; looks: NamedStyle[]; scripts: Script[]; ext?: Record<string, unknown> }
export type Refusal = 'bad_range' | 'shape' | 'bad_name' | 'name_taken' | 'not_blank' | 'unknown' | 'limit' | 'waiting' | 'locked' | 'read_only' | 'bad_value';
export type Request =
  | { ask: 'load'; book: Book; journal: JournalEntry[]; trusted: boolean; user?: string; questions?: boolean }
  | { ask: 'apply'; tx: Transaction }
  | { ask: 'type'; at: CellRef; text: string }
  | { ask: 'type_all'; at: Range[]; from: CellRef; text: string }
  | { ask: 'fill'; from: Range; to: Range }
  | { ask: 'copy'; from: Range; to: CellRef; what: 'content' | 'style' | 'all' }
  | { ask: 'sort_by'; sheet: Id; by: SortKey[] }
  | { ask: 'filter_by'; sheet: Id; column: ColId; keep: Condition | null }
  | { ask: 'find_by'; sheet: Id; src: Source | null }
  | { ask: 'undo' }
  | { ask: 'redo' }
  | { ask: 'window'; sheet: Id; row: number; col: number; rows: number; cols: number; above?: number; before?: number }
  | { ask: 'read'; at: Range }
  | { ask: 'save' }
  | { ask: 'outline' }
  | { ask: 'source'; at: CellRef }
  | { ask: 'summary'; at: Range[] }
  | { ask: 'edge'; from: CellRef; down: number; right: number }
  | { ask: 'text_of'; at: Range }
  | { ask: 'paste'; at: CellRef; cells: string[][] }
  | { ask: 'run'; script: Id; handler: string; at?: CellRef; with?: string; source?: string }
  | { ask: 'answer'; pause: string; value: Value }
  | { ask: 'stop' }
  | { ask: 'check'; at: Range }
  | { ask: 'find_rows'; sheet: Id; ids: RowId[] };
export interface Mark { row: number; col?: number; text: string }
export interface Failed { row: number; col: number; check: Check }
export interface Asked { row: number; col: number; is: 'hidden' | 'fixed' | 'needed' }
export interface Change { sheet: Id; row: RowId; col: ColId; before: Value; after: Value }
export interface OutlineColumn { at: number; id: ColId; name?: string; px?: number; rule?: Source; total?: Source; checks?: Check[]; keep?: Condition; beside?: 'folded' | 'open' }
export interface RowHeight { at: number; px: number }
export interface OutlineSheet { id: Id; name: string; headings: number; frozenRows: number; frozenCols: number; dataRows: number; shownRows: number; nextRow: number; nextCol: number; hidden: Run[]; heights: RowHeight[]; usedRows: number; usedCols: number; find?: Source; locked?: boolean; open?: boolean; columns: OutlineColumn[]; buttons: Button[] }
export interface Outline { name: string; region: string; sheets: OutlineSheet[]; names: NamedRange[]; looks: string[]; canUndo: boolean; canRedo: boolean; listens?: Listen[] }
export interface Listen { script: Id; handler: string }
export interface Summary { count: number; numbers: number; sum?: string; average?: string }
export type Reply =
  | { say: 'done'; tx?: string; changes?: Change[]; book?: Book; outline?: Outline; values?: Value[][]; text?: string; summary?: Summary; cell?: CellRef; failed?: Failed[]; asked?: Asked[]; rows?: Run[]; places?: number[]; marks?: Mark[] }
  | { say: 'refused'; why: Refusal; op?: number; message: string }
  | { say: 'journal'; entry: JournalEntry }
  | { say: 'pause'; pause: string; wants: unknown }
  | { say: 'view'; sheet: Id; row: number; col: number; rows: number; cols: number; above?: number; before?: number }
  | { say: 'crashed'; message: string };
export interface Message { n: number; request: Request }
export interface Answer { n: number | null; reply: Reply }

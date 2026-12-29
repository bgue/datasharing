// Generated from contracts/c1-types.json. Do not edit.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// A field that may be left out, null, or set.
fn twice<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> { Option::<T>::deserialize(d).map(Some) }

pub type Id = String;
pub type RowId = u32;
pub type ColId = u32;
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Run { pub from: u32, pub count: u32 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Range { pub sheet: Id, pub row: u32, pub col: u32, pub rows: Option<u32>, pub cols: Option<u32> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CellRef { pub sheet: Id, pub row: u32, pub col: u32 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Source { pub text: String, pub dialect: SourceDialect }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t")]
pub enum Content {
  #[serde(rename = "blank")] Blank {  },
  #[serde(rename = "number")] Number { v: f64 },
  #[serde(rename = "text")] Text { v: String },
  #[serde(rename = "bool")] Bool { v: bool },
  #[serde(rename = "date")] Date { v: f64 },
  #[serde(rename = "formula")] Formula { src: Source },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t")]
pub enum Value {
  #[serde(rename = "blank")] Blank {  },
  #[serde(rename = "number")] Number { v: f64 },
  #[serde(rename = "text")] Text { v: String },
  #[serde(rename = "bool")] Bool { v: bool },
  #[serde(rename = "date")] Date { v: f64 },
  #[serde(rename = "problem")] Problem { code: ProblemCode, #[serde(default, skip_serializing_if = "Option::is_none")] from: Option<CellRef>, #[serde(default, skip_serializing_if = "Option::is_none")] parts: Option<Vec<String>> },
  #[serde(rename = "waiting")] Waiting {  },
  #[serde(rename = "list")] List { rows: u32, cols: u32, v: Vec<Value> },
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum ProblemCode { #[serde(rename = "div0")] Div0, #[serde(rename = "not_number")] NotNumber, #[serde(rename = "not_yes_no")] NotYesNo, #[serde(rename = "not_date")] NotDate, #[serde(rename = "group")] Group, #[serde(rename = "name")] Name, #[serde(rename = "gone")] Gone, #[serde(rename = "none")] None, #[serde(rename = "number")] Number, #[serde(rename = "loop")] Loop, #[serde(rename = "spill")] Spill, #[serde(rename = "input")] Input, #[serde(rename = "parse")] Parse, #[serde(rename = "function")] Function, #[serde(rename = "limit")] Limit, #[serde(rename = "stale")] Stale }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Edge { pub width: EdgeWidth, pub colour: String }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Style { #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub look: Option<Option<String>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub font: Option<Option<String>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub size: Option<Option<f64>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub bold: Option<Option<bool>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub italic: Option<Option<bool>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub underline: Option<Option<bool>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub strike: Option<Option<bool>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub ink: Option<Option<String>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub fill: Option<Option<String>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub align: Option<Option<StyleAlign>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub valign: Option<Option<StyleValign>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub wrap: Option<Option<bool>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub format: Option<Option<String>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub top: Option<Option<Edge>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub right: Option<Option<Edge>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub bottom: Option<Option<Edge>>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "twice")] pub left: Option<Option<Edge>> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "is")]
pub enum Condition {
  #[serde(rename = "one_of")] OneOf { values: Vec<Content> },
  #[serde(rename = "equal")] Equal { to: Content },
  #[serde(rename = "not_equal")] NotEqual { to: Content },
  #[serde(rename = "more")] More { than: Content },
  #[serde(rename = "less")] Less { than: Content },
  #[serde(rename = "at_least")] AtLeast { than: Content },
  #[serde(rename = "at_most")] AtMost { than: Content },
  #[serde(rename = "between")] Between { low: Content, high: Content },
  #[serde(rename = "contains")] Contains { text: String },
  #[serde(rename = "blank")] Blank {  },
  #[serde(rename = "not_blank")] NotBlank {  },
  #[serde(rename = "problem")] Problem {  },
  #[serde(rename = "formula")] Formula { src: Source },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "check")]
pub enum Check {
  #[serde(rename = "needed")] Needed {  },
  #[serde(rename = "number")] Number { #[serde(default, skip_serializing_if = "Option::is_none")] min: Option<f64>, #[serde(default, skip_serializing_if = "Option::is_none")] max: Option<f64>, #[serde(default, skip_serializing_if = "Option::is_none")] whole: Option<bool> },
  #[serde(rename = "date")] Date { #[serde(default, skip_serializing_if = "Option::is_none")] min: Option<f64>, #[serde(default, skip_serializing_if = "Option::is_none")] max: Option<f64> },
  #[serde(rename = "list")] List { values: Vec<String> },
  #[serde(rename = "pattern")] Pattern { regex: String },
  #[serde(rename = "script")] Script { event: String },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SortKey { pub column: ColId, #[serde(default, skip_serializing_if = "Option::is_none")] pub down: Option<bool> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "target")]
pub enum Target {
  #[serde(rename = "sheet")] Sheet { sheet: Id },
  #[serde(rename = "column")] Column { sheet: Id, column: ColId },
  #[serde(rename = "range")] Range { name: String, #[serde(default, skip_serializing_if = "Option::is_none")] at: Option<Range> },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op")]
pub enum Op {
  #[serde(rename = "set")] Set { at: Range, cells: Vec<Vec<Content>> },
  #[serde(rename = "clear")] Clear { at: Range, what: OpClearWhat },
  #[serde(rename = "style")] Style { at: Range, style: Style },
  #[serde(rename = "rule")] Rule { sheet: Id, column: ColId, src: Option<Source> },
  #[serde(rename = "total")] Total { sheet: Id, column: ColId, src: Option<Source> },
  #[serde(rename = "name")] Name { target: Target, to: Option<String> },
  #[serde(rename = "insert")] Insert { sheet: Id, axis: OpInsertAxis, at: u32, count: u32, ids: Vec<Run> },
  #[serde(rename = "delete")] Delete { sheet: Id, axis: OpDeleteAxis, at: u32, count: u32, ids: Vec<Run> },
  #[serde(rename = "move")] Move { from: Range, to: CellRef },
  #[serde(rename = "sort")] Sort { sheet: Id, by: Vec<SortKey>, order: Vec<Run> },
  #[serde(rename = "filter")] Filter { sheet: Id, column: ColId, keep: Option<Condition>, hidden: Vec<Run> },
  #[serde(rename = "freeze")] Freeze { sheet: Id, rows: u32, cols: u32 },
  #[serde(rename = "headings")] Headings { sheet: Id, rows: u32 },
  #[serde(rename = "size")] Size { sheet: Id, axis: OpSizeAxis, at: u32, count: u32, px: Option<u32> },
  #[serde(rename = "sheet")] Sheet { r#do: OpSheetDo, id: Id, #[serde(default, skip_serializing_if = "Option::is_none")] name: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] to: Option<u32> },
  #[serde(rename = "looks")] Looks { name: String, style: Option<Style> },
  #[serde(rename = "when")] When { id: Id, #[serde(default, skip_serializing_if = "Option::is_none")] at: Option<Range>, #[serde(default, skip_serializing_if = "Option::is_none")] test: Option<Condition>, style: Option<Style> },
  #[serde(rename = "check")] Check { sheet: Id, column: ColId, checks: Vec<Check> },
  #[serde(rename = "button")] Button { sheet: Id, id: Id, label: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] to: Option<u32> },
  #[serde(rename = "script")] Script { id: Id, source: Option<String> },
  #[serde(rename = "setting")] Setting { key: OpSettingKey, value: String },
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum By { #[serde(rename = "user")] User, #[serde(rename = "api")] Api, #[serde(rename = "script")] Script, #[serde(rename = "extension")] Extension }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Transaction { pub id: String, pub by: By, pub label: String, pub ops: Vec<Op>, pub now: f64, pub seed: u32 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "j")]
pub enum JournalEntry {
  #[serde(rename = "do")] Do { tx: Transaction },
  #[serde(rename = "undo")] Undo { tx: String },
  #[serde(rename = "redo")] Redo { tx: String },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cell { pub row: RowId, pub col: ColId, #[serde(default, skip_serializing_if = "Option::is_none")] pub content: Option<Content>, #[serde(default, skip_serializing_if = "Option::is_none")] pub style: Option<Style>, #[serde(default, skip_serializing_if = "Option::is_none")] pub last: Option<Value> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Column { pub id: ColId, #[serde(default, skip_serializing_if = "Option::is_none")] pub name: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] pub px: Option<u32>, #[serde(default, skip_serializing_if = "Option::is_none")] pub style: Option<Style>, #[serde(default, skip_serializing_if = "Option::is_none")] pub rule: Option<Source>, #[serde(default, skip_serializing_if = "Option::is_none")] pub total: Option<Source>, #[serde(default, skip_serializing_if = "Option::is_none")] pub checks: Option<Vec<Check>>, #[serde(default, skip_serializing_if = "Option::is_none")] pub keep: Option<Condition> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Row { pub id: RowId, #[serde(default, skip_serializing_if = "Option::is_none")] pub px: Option<u32>, #[serde(default, skip_serializing_if = "Option::is_none")] pub style: Option<Style> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct When { pub id: Id, pub at: Range, pub test: Condition, pub style: Style }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Button { pub id: Id, pub label: String }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sheet { pub id: Id, pub name: String, pub rowOrder: Vec<Run>, pub colOrder: Vec<Run>, pub nextRow: u32, pub nextCol: u32, pub headings: u32, pub frozenRows: u32, pub frozenCols: u32, #[serde(default, skip_serializing_if = "Option::is_none")] pub style: Option<Style>, pub columns: Vec<Column>, pub rows: Vec<Row>, pub hidden: Vec<Run>, pub cells: Vec<Cell>, pub whens: Vec<When>, pub buttons: Vec<Button> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NamedRange { pub name: String, pub at: Range }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NamedStyle { pub name: String, pub style: Style }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Script { pub id: Id, pub source: String }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Book { pub gridlet: BookGridlet, pub name: String, pub region: String, pub sheets: Vec<Sheet>, pub names: Vec<NamedRange>, pub looks: Vec<NamedStyle>, pub scripts: Vec<Script>, #[serde(default, skip_serializing_if = "Option::is_none")] pub ext: Option<BTreeMap<String, serde_json::Value>> }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Refusal { #[serde(rename = "bad_range")] BadRange, #[serde(rename = "shape")] Shape, #[serde(rename = "bad_name")] BadName, #[serde(rename = "name_taken")] NameTaken, #[serde(rename = "not_blank")] NotBlank, #[serde(rename = "unknown")] Unknown, #[serde(rename = "limit")] Limit, #[serde(rename = "waiting")] Waiting, #[serde(rename = "locked")] Locked, #[serde(rename = "read_only")] ReadOnly, #[serde(rename = "bad_value")] BadValue }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "ask")]
pub enum Request {
  #[serde(rename = "load")] Load { book: Book, journal: Vec<JournalEntry>, trusted: bool },
  #[serde(rename = "apply")] Apply { tx: Transaction },
  #[serde(rename = "type")] Type { at: CellRef, text: String },
  #[serde(rename = "type_all")] TypeAll { at: Vec<Range>, from: CellRef, text: String },
  #[serde(rename = "fill")] Fill { from: Range, to: Range },
  #[serde(rename = "copy")] Copy { from: Range, to: CellRef, what: RequestCopyWhat },
  #[serde(rename = "sort_by")] SortBy { sheet: Id, by: Vec<SortKey> },
  #[serde(rename = "filter_by")] FilterBy { sheet: Id, column: ColId, keep: Option<Condition> },
  #[serde(rename = "undo")] Undo {  },
  #[serde(rename = "redo")] Redo {  },
  #[serde(rename = "window")] Window { sheet: Id, row: u32, col: u32, rows: u32, cols: u32 },
  #[serde(rename = "read")] Read { at: Range },
  #[serde(rename = "save")] Save {  },
  #[serde(rename = "outline")] Outline {  },
  #[serde(rename = "source")] Source { at: CellRef },
  #[serde(rename = "summary")] Summary { at: Vec<Range> },
  #[serde(rename = "edge")] Edge { from: CellRef, down: i32, right: i32 },
  #[serde(rename = "text_of")] TextOf { at: Range },
  #[serde(rename = "paste")] Paste { at: CellRef, cells: Vec<Vec<String>> },
  #[serde(rename = "run")] Run { script: Id, handler: String },
  #[serde(rename = "answer")] Answer { pause: String, value: Value },
  #[serde(rename = "stop")] Stop {  },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Change { pub sheet: Id, pub row: RowId, pub col: ColId, pub before: Value, pub after: Value }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OutlineColumn { pub at: u32, pub id: ColId, #[serde(default, skip_serializing_if = "Option::is_none")] pub name: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] pub px: Option<u32>, #[serde(default, skip_serializing_if = "Option::is_none")] pub rule: Option<Source>, #[serde(default, skip_serializing_if = "Option::is_none")] pub total: Option<Source>, #[serde(default, skip_serializing_if = "Option::is_none")] pub keep: Option<Condition> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RowHeight { pub at: u32, pub px: u32 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OutlineSheet { pub id: Id, pub name: String, pub headings: u32, pub frozenRows: u32, pub frozenCols: u32, pub dataRows: u32, pub shownRows: u32, pub nextRow: u32, pub nextCol: u32, pub hidden: Vec<Run>, pub heights: Vec<RowHeight>, pub usedRows: u32, pub usedCols: u32, pub columns: Vec<OutlineColumn>, pub buttons: Vec<Button> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outline { pub name: String, pub region: String, pub sheets: Vec<OutlineSheet>, pub names: Vec<NamedRange>, pub looks: Vec<String>, pub canUndo: bool, pub canRedo: bool }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Summary { pub count: u32, pub numbers: u32, #[serde(default, skip_serializing_if = "Option::is_none")] pub sum: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] pub average: Option<String> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "say")]
pub enum Reply {
  #[serde(rename = "done")] Done { #[serde(default, skip_serializing_if = "Option::is_none")] tx: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] changes: Option<Vec<Change>>, #[serde(default, skip_serializing_if = "Option::is_none")] book: Option<Book>, #[serde(default, skip_serializing_if = "Option::is_none")] outline: Option<Outline>, #[serde(default, skip_serializing_if = "Option::is_none")] values: Option<Vec<Vec<Value>>>, #[serde(default, skip_serializing_if = "Option::is_none")] text: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] summary: Option<Summary>, #[serde(default, skip_serializing_if = "Option::is_none")] cell: Option<CellRef> },
  #[serde(rename = "refused")] Refused { why: Refusal, #[serde(default, skip_serializing_if = "Option::is_none")] op: Option<u32>, message: String },
  #[serde(rename = "journal")] Journal { entry: JournalEntry },
  #[serde(rename = "pause")] Pause { pause: String, wants: serde_json::Value },
  #[serde(rename = "view")] View { sheet: Id, row: u32, col: u32, rows: u32, cols: u32 },
  #[serde(rename = "crashed")] Crashed { message: String },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Message { pub n: u32, pub request: Request }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Answer { pub n: Option<u32>, pub reply: Reply }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum SourceDialect { #[serde(rename = "patter")] Patter, #[serde(rename = "excel")] Excel, #[serde(rename = "sheets")] Sheets, #[serde(rename = "ods")] Ods }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum EdgeWidth { #[serde(rename = "thin")] Thin, #[serde(rename = "thick")] Thick, #[serde(rename = "double")] Double }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum StyleAlign { #[serde(rename = "left")] Left, #[serde(rename = "centre")] Centre, #[serde(rename = "right")] Right }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum StyleValign { #[serde(rename = "top")] Top, #[serde(rename = "middle")] Middle, #[serde(rename = "bottom")] Bottom }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpClearWhat { #[serde(rename = "content")] Content, #[serde(rename = "style")] Style, #[serde(rename = "all")] All }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpInsertAxis { #[serde(rename = "row")] Row, #[serde(rename = "column")] Column }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpDeleteAxis { #[serde(rename = "row")] Row, #[serde(rename = "column")] Column }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpSizeAxis { #[serde(rename = "row")] Row, #[serde(rename = "column")] Column }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpSheetDo { #[serde(rename = "add")] Add, #[serde(rename = "remove")] Remove, #[serde(rename = "reorder")] Reorder }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum OpSettingKey { #[serde(rename = "name")] Name, #[serde(rename = "region")] Region }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum BookGridlet { #[serde(rename = "0.1")] V0_1 }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum RequestCopyWhat { #[serde(rename = "content")] Content, #[serde(rename = "style")] Style, #[serde(rename = "all")] All }

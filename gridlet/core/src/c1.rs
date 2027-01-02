// Generated from contracts/c1-types.json. Do not edit.
use crate::json::{Any, Json, Named, Tape, Writer};

pub type Id = String;
pub type RowId = u32;
pub type ColId = u32;
#[derive(Clone, Debug, PartialEq)]
pub struct Run { pub from: u32, pub count: u32 }
impl Json for Run {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["from", "count"]); Run { from: t.get(f[0]), count: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("from", &self.from); w.put("count", &self.count); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Range { pub sheet: Id, pub row: u32, pub col: u32, pub rows: Option<u32>, pub cols: Option<u32> }
impl Json for Range {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["sheet", "row", "col", "rows", "cols"]); Range { sheet: t.get(f[0]), row: t.get(f[1]), col: t.get(f[2]), rows: t.get(f[3]), cols: t.get(f[4]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("sheet", &self.sheet); w.put("row", &self.row); w.put("col", &self.col); w.put("rows", &self.rows); w.put("cols", &self.cols); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct CellRef { pub sheet: Id, pub row: u32, pub col: u32 }
impl Json for CellRef {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["sheet", "row", "col"]); CellRef { sheet: t.get(f[0]), row: t.get(f[1]), col: t.get(f[2]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("sheet", &self.sheet); w.put("row", &self.row); w.put("col", &self.col); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Source { pub text: String, pub dialect: SourceDialect }
impl Json for Source {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["text", "dialect"]); Source { text: t.get(f[0]), dialect: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("text", &self.text); w.put("dialect", &self.dialect); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Content {
  Blank {  },
  Number { v: f64 },
  Text { v: String },
  Bool { v: bool },
  Date { v: f64 },
  Formula { src: Source },
}
impl Json for Content {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "t", &["blank", "number", "text", "bool", "date", "formula"]) {
    0 => { Content::Blank {  } }
    1 => { let f = t.fields(n, ["v"]); Content::Number { v: t.get(f[0]) } }
    2 => { let f = t.fields(n, ["v"]); Content::Text { v: t.get(f[0]) } }
    3 => { let f = t.fields(n, ["v"]); Content::Bool { v: t.get(f[0]) } }
    4 => { let f = t.fields(n, ["v"]); Content::Date { v: t.get(f[0]) } }
    _ => { let f = t.fields(n, ["src"]); Content::Formula { src: t.get(f[0]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Content::Blank {  } => { w.open("t", "blank"); }
    Content::Number { v } => { w.open("t", "number"); w.put("v", v); }
    Content::Text { v } => { w.open("t", "text"); w.put("v", v); }
    Content::Bool { v } => { w.open("t", "bool"); w.put("v", v); }
    Content::Date { v } => { w.open("t", "date"); w.put("v", v); }
    Content::Formula { src } => { w.open("t", "formula"); w.put("src", src); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
  Blank {  },
  Number { v: f64 },
  Text { v: String },
  Bool { v: bool },
  Date { v: f64 },
  Problem { code: ProblemCode, from: Option<CellRef>, parts: Option<Vec<String>> },
  Waiting {  },
  List { rows: u32, cols: u32, v: Vec<Value> },
}
impl Json for Value {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "t", &["blank", "number", "text", "bool", "date", "problem", "waiting", "list"]) {
    0 => { Value::Blank {  } }
    1 => { let f = t.fields(n, ["v"]); Value::Number { v: t.get(f[0]) } }
    2 => { let f = t.fields(n, ["v"]); Value::Text { v: t.get(f[0]) } }
    3 => { let f = t.fields(n, ["v"]); Value::Bool { v: t.get(f[0]) } }
    4 => { let f = t.fields(n, ["v"]); Value::Date { v: t.get(f[0]) } }
    5 => { let f = t.fields(n, ["code", "from", "parts"]); Value::Problem { code: t.get(f[0]), from: t.get(f[1]), parts: t.get(f[2]) } }
    6 => { Value::Waiting {  } }
    _ => { let f = t.fields(n, ["rows", "cols", "v"]); Value::List { rows: t.get(f[0]), cols: t.get(f[1]), v: t.get(f[2]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Value::Blank {  } => { w.open("t", "blank"); }
    Value::Number { v } => { w.open("t", "number"); w.put("v", v); }
    Value::Text { v } => { w.open("t", "text"); w.put("v", v); }
    Value::Bool { v } => { w.open("t", "bool"); w.put("v", v); }
    Value::Date { v } => { w.open("t", "date"); w.put("v", v); }
    Value::Problem { code, from, parts } => { w.open("t", "problem"); w.put("code", code); w.maybe("from", from); w.maybe("parts", parts); }
    Value::Waiting {  } => { w.open("t", "waiting"); }
    Value::List { rows, cols, v } => { w.open("t", "list"); w.put("rows", rows); w.put("cols", cols); w.put("v", v); }
  } w.close() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ProblemCode { Div0, NotNumber, NotYesNo, NotDate, Group, Name, Gone, None, Number, Loop, Spill, Input, Parse, Function, Limit, Stale }
impl ProblemCode { const WORDS: &'static [&'static str] = &["div0", "not_number", "not_yes_no", "not_date", "group", "name", "gone", "none", "number", "loop", "spill", "input", "parse", "function", "limit", "stale"]; }
impl Json for ProblemCode {
  fn read(t: &Tape, n: u32) -> Self { [ProblemCode::Div0, ProblemCode::NotNumber, ProblemCode::NotYesNo, ProblemCode::NotDate, ProblemCode::Group, ProblemCode::Name, ProblemCode::Gone, ProblemCode::None, ProblemCode::Number, ProblemCode::Loop, ProblemCode::Spill, ProblemCode::Input, ProblemCode::Parse, ProblemCode::Function, ProblemCode::Limit, ProblemCode::Stale][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Edge { pub width: EdgeWidth, pub colour: String }
impl Json for Edge {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["width", "colour"]); Edge { width: t.get(f[0]), colour: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("width", &self.width); w.put("colour", &self.colour); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Style { pub look: Option<Option<String>>, pub font: Option<Option<String>>, pub size: Option<Option<f64>>, pub bold: Option<Option<bool>>, pub italic: Option<Option<bool>>, pub underline: Option<Option<bool>>, pub strike: Option<Option<bool>>, pub ink: Option<Option<String>>, pub fill: Option<Option<String>>, pub align: Option<Option<StyleAlign>>, pub valign: Option<Option<StyleValign>>, pub wrap: Option<Option<bool>>, pub format: Option<Option<String>>, pub locked: Option<Option<bool>>, pub top: Option<Option<Edge>>, pub right: Option<Option<Edge>>, pub bottom: Option<Option<Edge>>, pub left: Option<Option<Edge>> }
impl Json for Style {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["look", "font", "size", "bold", "italic", "underline", "strike", "ink", "fill", "align", "valign", "wrap", "format", "locked", "top", "right", "bottom", "left"]); Style { look: t.twice(f[0]), font: t.twice(f[1]), size: t.twice(f[2]), bold: t.twice(f[3]), italic: t.twice(f[4]), underline: t.twice(f[5]), strike: t.twice(f[6]), ink: t.twice(f[7]), fill: t.twice(f[8]), align: t.twice(f[9]), valign: t.twice(f[10]), wrap: t.twice(f[11]), format: t.twice(f[12]), locked: t.twice(f[13]), top: t.twice(f[14]), right: t.twice(f[15]), bottom: t.twice(f[16]), left: t.twice(f[17]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.maybe("look", &self.look); w.maybe("font", &self.font); w.maybe("size", &self.size); w.maybe("bold", &self.bold); w.maybe("italic", &self.italic); w.maybe("underline", &self.underline); w.maybe("strike", &self.strike); w.maybe("ink", &self.ink); w.maybe("fill", &self.fill); w.maybe("align", &self.align); w.maybe("valign", &self.valign); w.maybe("wrap", &self.wrap); w.maybe("format", &self.format); w.maybe("locked", &self.locked); w.maybe("top", &self.top); w.maybe("right", &self.right); w.maybe("bottom", &self.bottom); w.maybe("left", &self.left); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Condition {
  OneOf { values: Vec<Content> },
  Equal { to: Content },
  NotEqual { to: Content },
  More { than: Content },
  Less { than: Content },
  AtLeast { than: Content },
  AtMost { than: Content },
  Between { low: Content, high: Content },
  Contains { text: String },
  Blank {  },
  NotBlank {  },
  Problem {  },
  Formula { src: Source },
}
impl Json for Condition {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "is", &["one_of", "equal", "not_equal", "more", "less", "at_least", "at_most", "between", "contains", "blank", "not_blank", "problem", "formula"]) {
    0 => { let f = t.fields(n, ["values"]); Condition::OneOf { values: t.get(f[0]) } }
    1 => { let f = t.fields(n, ["to"]); Condition::Equal { to: t.get(f[0]) } }
    2 => { let f = t.fields(n, ["to"]); Condition::NotEqual { to: t.get(f[0]) } }
    3 => { let f = t.fields(n, ["than"]); Condition::More { than: t.get(f[0]) } }
    4 => { let f = t.fields(n, ["than"]); Condition::Less { than: t.get(f[0]) } }
    5 => { let f = t.fields(n, ["than"]); Condition::AtLeast { than: t.get(f[0]) } }
    6 => { let f = t.fields(n, ["than"]); Condition::AtMost { than: t.get(f[0]) } }
    7 => { let f = t.fields(n, ["low", "high"]); Condition::Between { low: t.get(f[0]), high: t.get(f[1]) } }
    8 => { let f = t.fields(n, ["text"]); Condition::Contains { text: t.get(f[0]) } }
    9 => { Condition::Blank {  } }
    10 => { Condition::NotBlank {  } }
    11 => { Condition::Problem {  } }
    _ => { let f = t.fields(n, ["src"]); Condition::Formula { src: t.get(f[0]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Condition::OneOf { values } => { w.open("is", "one_of"); w.put("values", values); }
    Condition::Equal { to } => { w.open("is", "equal"); w.put("to", to); }
    Condition::NotEqual { to } => { w.open("is", "not_equal"); w.put("to", to); }
    Condition::More { than } => { w.open("is", "more"); w.put("than", than); }
    Condition::Less { than } => { w.open("is", "less"); w.put("than", than); }
    Condition::AtLeast { than } => { w.open("is", "at_least"); w.put("than", than); }
    Condition::AtMost { than } => { w.open("is", "at_most"); w.put("than", than); }
    Condition::Between { low, high } => { w.open("is", "between"); w.put("low", low); w.put("high", high); }
    Condition::Contains { text } => { w.open("is", "contains"); w.put("text", text); }
    Condition::Blank {  } => { w.open("is", "blank"); }
    Condition::NotBlank {  } => { w.open("is", "not_blank"); }
    Condition::Problem {  } => { w.open("is", "problem"); }
    Condition::Formula { src } => { w.open("is", "formula"); w.put("src", src); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Check {
  Needed { when: Option<Source> },
  Number { min: Option<f64>, max: Option<f64>, whole: Option<bool> },
  Date { min: Option<f64>, max: Option<f64> },
  List { values: Vec<String>, texts: Option<Vec<String>>, many: Option<bool> },
  Pattern { regex: String },
  Script { event: String },
  From { sheet: Id, column: ColId },
  Show { when: Source },
  Change { when: Source },
  Question { text: Option<String>, help: Option<String>, name: Option<String>, long: Option<bool> },
  Photo {  },
}
impl Json for Check {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "check", &["needed", "number", "date", "list", "pattern", "script", "from", "show", "change", "question", "photo"]) {
    0 => { let f = t.fields(n, ["when"]); Check::Needed { when: t.get(f[0]) } }
    1 => { let f = t.fields(n, ["min", "max", "whole"]); Check::Number { min: t.get(f[0]), max: t.get(f[1]), whole: t.get(f[2]) } }
    2 => { let f = t.fields(n, ["min", "max"]); Check::Date { min: t.get(f[0]), max: t.get(f[1]) } }
    3 => { let f = t.fields(n, ["values", "texts", "many"]); Check::List { values: t.get(f[0]), texts: t.get(f[1]), many: t.get(f[2]) } }
    4 => { let f = t.fields(n, ["regex"]); Check::Pattern { regex: t.get(f[0]) } }
    5 => { let f = t.fields(n, ["event"]); Check::Script { event: t.get(f[0]) } }
    6 => { let f = t.fields(n, ["sheet", "column"]); Check::From { sheet: t.get(f[0]), column: t.get(f[1]) } }
    7 => { let f = t.fields(n, ["when"]); Check::Show { when: t.get(f[0]) } }
    8 => { let f = t.fields(n, ["when"]); Check::Change { when: t.get(f[0]) } }
    9 => { let f = t.fields(n, ["text", "help", "name", "long"]); Check::Question { text: t.get(f[0]), help: t.get(f[1]), name: t.get(f[2]), long: t.get(f[3]) } }
    _ => { Check::Photo {  } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Check::Needed { when } => { w.open("check", "needed"); w.maybe("when", when); }
    Check::Number { min, max, whole } => { w.open("check", "number"); w.maybe("min", min); w.maybe("max", max); w.maybe("whole", whole); }
    Check::Date { min, max } => { w.open("check", "date"); w.maybe("min", min); w.maybe("max", max); }
    Check::List { values, texts, many } => { w.open("check", "list"); w.put("values", values); w.maybe("texts", texts); w.maybe("many", many); }
    Check::Pattern { regex } => { w.open("check", "pattern"); w.put("regex", regex); }
    Check::Script { event } => { w.open("check", "script"); w.put("event", event); }
    Check::From { sheet, column } => { w.open("check", "from"); w.put("sheet", sheet); w.put("column", column); }
    Check::Show { when } => { w.open("check", "show"); w.put("when", when); }
    Check::Change { when } => { w.open("check", "change"); w.put("when", when); }
    Check::Question { text, help, name, long } => { w.open("check", "question"); w.maybe("text", text); w.maybe("help", help); w.maybe("name", name); w.maybe("long", long); }
    Check::Photo {  } => { w.open("check", "photo"); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct SortKey { pub column: ColId, pub down: Option<bool> }
impl Json for SortKey {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["column", "down"]); SortKey { column: t.get(f[0]), down: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("column", &self.column); w.maybe("down", &self.down); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
  Sheet { sheet: Id },
  Column { sheet: Id, column: ColId },
  Range { name: String, at: Option<Range> },
}
impl Json for Target {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "target", &["sheet", "column", "range"]) {
    0 => { let f = t.fields(n, ["sheet"]); Target::Sheet { sheet: t.get(f[0]) } }
    1 => { let f = t.fields(n, ["sheet", "column"]); Target::Column { sheet: t.get(f[0]), column: t.get(f[1]) } }
    _ => { let f = t.fields(n, ["name", "at"]); Target::Range { name: t.get(f[0]), at: t.get(f[1]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Target::Sheet { sheet } => { w.open("target", "sheet"); w.put("sheet", sheet); }
    Target::Column { sheet, column } => { w.open("target", "column"); w.put("sheet", sheet); w.put("column", column); }
    Target::Range { name, at } => { w.open("target", "range"); w.put("name", name); w.maybe("at", at); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
  Set { at: Range, cells: Vec<Vec<Content>> },
  Clear { at: Range, what: OpClearWhat },
  Style { at: Range, style: Style },
  Rule { sheet: Id, column: ColId, src: Option<Source> },
  Total { sheet: Id, column: ColId, src: Option<Source> },
  Name { target: Target, to: Option<String> },
  Insert { sheet: Id, axis: OpInsertAxis, at: u32, count: u32, ids: Vec<Run> },
  Delete { sheet: Id, axis: OpDeleteAxis, at: u32, count: u32, ids: Vec<Run> },
  Move { from: Range, to: CellRef },
  Sort { sheet: Id, by: Vec<SortKey>, order: Vec<Run> },
  Filter { sheet: Id, column: ColId, keep: Option<Condition>, hidden: Vec<Run> },
  Find { sheet: Id, src: Option<Source>, hidden: Vec<Run> },
  Freeze { sheet: Id, rows: u32, cols: u32 },
  Headings { sheet: Id, rows: u32 },
  Lock { sheet: Id, on: bool },
  Size { sheet: Id, axis: OpSizeAxis, at: u32, count: u32, px: Option<u32> },
  Beside { sheet: Id, at: u32, count: u32, how: Option<OpBesideHow> },
  Sheet { r#do: OpSheetDo, id: Id, name: Option<String>, to: Option<u32> },
  Looks { name: String, style: Option<Style> },
  When { id: Id, at: Option<Range>, test: Option<Condition>, style: Option<Style> },
  Check { sheet: Id, column: ColId, checks: Vec<Check> },
  Button { sheet: Id, id: Id, label: Option<String>, to: Option<u32> },
  Script { id: Id, source: Option<String> },
  Setting { key: OpSettingKey, value: String },
}
impl Json for Op {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "op", &["set", "clear", "style", "rule", "total", "name", "insert", "delete", "move", "sort", "filter", "find", "freeze", "headings", "lock", "size", "beside", "sheet", "looks", "when", "check", "button", "script", "setting"]) {
    0 => { let f = t.fields(n, ["at", "cells"]); Op::Set { at: t.get(f[0]), cells: t.get(f[1]) } }
    1 => { let f = t.fields(n, ["at", "what"]); Op::Clear { at: t.get(f[0]), what: t.get(f[1]) } }
    2 => { let f = t.fields(n, ["at", "style"]); Op::Style { at: t.get(f[0]), style: t.get(f[1]) } }
    3 => { let f = t.fields(n, ["sheet", "column", "src"]); Op::Rule { sheet: t.get(f[0]), column: t.get(f[1]), src: t.get(f[2]) } }
    4 => { let f = t.fields(n, ["sheet", "column", "src"]); Op::Total { sheet: t.get(f[0]), column: t.get(f[1]), src: t.get(f[2]) } }
    5 => { let f = t.fields(n, ["target", "to"]); Op::Name { target: t.get(f[0]), to: t.get(f[1]) } }
    6 => { let f = t.fields(n, ["sheet", "axis", "at", "count", "ids"]); Op::Insert { sheet: t.get(f[0]), axis: t.get(f[1]), at: t.get(f[2]), count: t.get(f[3]), ids: t.get(f[4]) } }
    7 => { let f = t.fields(n, ["sheet", "axis", "at", "count", "ids"]); Op::Delete { sheet: t.get(f[0]), axis: t.get(f[1]), at: t.get(f[2]), count: t.get(f[3]), ids: t.get(f[4]) } }
    8 => { let f = t.fields(n, ["from", "to"]); Op::Move { from: t.get(f[0]), to: t.get(f[1]) } }
    9 => { let f = t.fields(n, ["sheet", "by", "order"]); Op::Sort { sheet: t.get(f[0]), by: t.get(f[1]), order: t.get(f[2]) } }
    10 => { let f = t.fields(n, ["sheet", "column", "keep", "hidden"]); Op::Filter { sheet: t.get(f[0]), column: t.get(f[1]), keep: t.get(f[2]), hidden: t.get(f[3]) } }
    11 => { let f = t.fields(n, ["sheet", "src", "hidden"]); Op::Find { sheet: t.get(f[0]), src: t.get(f[1]), hidden: t.get(f[2]) } }
    12 => { let f = t.fields(n, ["sheet", "rows", "cols"]); Op::Freeze { sheet: t.get(f[0]), rows: t.get(f[1]), cols: t.get(f[2]) } }
    13 => { let f = t.fields(n, ["sheet", "rows"]); Op::Headings { sheet: t.get(f[0]), rows: t.get(f[1]) } }
    14 => { let f = t.fields(n, ["sheet", "on"]); Op::Lock { sheet: t.get(f[0]), on: t.get(f[1]) } }
    15 => { let f = t.fields(n, ["sheet", "axis", "at", "count", "px"]); Op::Size { sheet: t.get(f[0]), axis: t.get(f[1]), at: t.get(f[2]), count: t.get(f[3]), px: t.get(f[4]) } }
    16 => { let f = t.fields(n, ["sheet", "at", "count", "how"]); Op::Beside { sheet: t.get(f[0]), at: t.get(f[1]), count: t.get(f[2]), how: t.get(f[3]) } }
    17 => { let f = t.fields(n, ["do", "id", "name", "to"]); Op::Sheet { r#do: t.get(f[0]), id: t.get(f[1]), name: t.get(f[2]), to: t.get(f[3]) } }
    18 => { let f = t.fields(n, ["name", "style"]); Op::Looks { name: t.get(f[0]), style: t.get(f[1]) } }
    19 => { let f = t.fields(n, ["id", "at", "test", "style"]); Op::When { id: t.get(f[0]), at: t.get(f[1]), test: t.get(f[2]), style: t.get(f[3]) } }
    20 => { let f = t.fields(n, ["sheet", "column", "checks"]); Op::Check { sheet: t.get(f[0]), column: t.get(f[1]), checks: t.get(f[2]) } }
    21 => { let f = t.fields(n, ["sheet", "id", "label", "to"]); Op::Button { sheet: t.get(f[0]), id: t.get(f[1]), label: t.get(f[2]), to: t.get(f[3]) } }
    22 => { let f = t.fields(n, ["id", "source"]); Op::Script { id: t.get(f[0]), source: t.get(f[1]) } }
    _ => { let f = t.fields(n, ["key", "value"]); Op::Setting { key: t.get(f[0]), value: t.get(f[1]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Op::Set { at, cells } => { w.open("op", "set"); w.put("at", at); w.put("cells", cells); }
    Op::Clear { at, what } => { w.open("op", "clear"); w.put("at", at); w.put("what", what); }
    Op::Style { at, style } => { w.open("op", "style"); w.put("at", at); w.put("style", style); }
    Op::Rule { sheet, column, src } => { w.open("op", "rule"); w.put("sheet", sheet); w.put("column", column); w.put("src", src); }
    Op::Total { sheet, column, src } => { w.open("op", "total"); w.put("sheet", sheet); w.put("column", column); w.put("src", src); }
    Op::Name { target, to } => { w.open("op", "name"); w.put("target", target); w.put("to", to); }
    Op::Insert { sheet, axis, at, count, ids } => { w.open("op", "insert"); w.put("sheet", sheet); w.put("axis", axis); w.put("at", at); w.put("count", count); w.put("ids", ids); }
    Op::Delete { sheet, axis, at, count, ids } => { w.open("op", "delete"); w.put("sheet", sheet); w.put("axis", axis); w.put("at", at); w.put("count", count); w.put("ids", ids); }
    Op::Move { from, to } => { w.open("op", "move"); w.put("from", from); w.put("to", to); }
    Op::Sort { sheet, by, order } => { w.open("op", "sort"); w.put("sheet", sheet); w.put("by", by); w.put("order", order); }
    Op::Filter { sheet, column, keep, hidden } => { w.open("op", "filter"); w.put("sheet", sheet); w.put("column", column); w.put("keep", keep); w.put("hidden", hidden); }
    Op::Find { sheet, src, hidden } => { w.open("op", "find"); w.put("sheet", sheet); w.put("src", src); w.put("hidden", hidden); }
    Op::Freeze { sheet, rows, cols } => { w.open("op", "freeze"); w.put("sheet", sheet); w.put("rows", rows); w.put("cols", cols); }
    Op::Headings { sheet, rows } => { w.open("op", "headings"); w.put("sheet", sheet); w.put("rows", rows); }
    Op::Lock { sheet, on } => { w.open("op", "lock"); w.put("sheet", sheet); w.put("on", on); }
    Op::Size { sheet, axis, at, count, px } => { w.open("op", "size"); w.put("sheet", sheet); w.put("axis", axis); w.put("at", at); w.put("count", count); w.put("px", px); }
    Op::Beside { sheet, at, count, how } => { w.open("op", "beside"); w.put("sheet", sheet); w.put("at", at); w.put("count", count); w.put("how", how); }
    Op::Sheet { r#do, id, name, to } => { w.open("op", "sheet"); w.put("do", r#do); w.put("id", id); w.maybe("name", name); w.maybe("to", to); }
    Op::Looks { name, style } => { w.open("op", "looks"); w.put("name", name); w.put("style", style); }
    Op::When { id, at, test, style } => { w.open("op", "when"); w.put("id", id); w.maybe("at", at); w.maybe("test", test); w.put("style", style); }
    Op::Check { sheet, column, checks } => { w.open("op", "check"); w.put("sheet", sheet); w.put("column", column); w.put("checks", checks); }
    Op::Button { sheet, id, label, to } => { w.open("op", "button"); w.put("sheet", sheet); w.put("id", id); w.put("label", label); w.maybe("to", to); }
    Op::Script { id, source } => { w.open("op", "script"); w.put("id", id); w.put("source", source); }
    Op::Setting { key, value } => { w.open("op", "setting"); w.put("key", key); w.put("value", value); }
  } w.close() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum By { User, Api, Script, Extension }
impl By { const WORDS: &'static [&'static str] = &["user", "api", "script", "extension"]; }
impl Json for By {
  fn read(t: &Tape, n: u32) -> Self { [By::User, By::Api, By::Script, By::Extension][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Transaction { pub id: String, pub by: By, pub label: String, pub ops: Vec<Op>, pub now: f64, pub seed: u32 }
impl Json for Transaction {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "by", "label", "ops", "now", "seed"]); Transaction { id: t.get(f[0]), by: t.get(f[1]), label: t.get(f[2]), ops: t.get(f[3]), now: t.get(f[4]), seed: t.get(f[5]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("by", &self.by); w.put("label", &self.label); w.put("ops", &self.ops); w.put("now", &self.now); w.put("seed", &self.seed); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum JournalEntry {
  Do { tx: Transaction },
  Undo { tx: String },
  Redo { tx: String },
}
impl Json for JournalEntry {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "j", &["do", "undo", "redo"]) {
    0 => { let f = t.fields(n, ["tx"]); JournalEntry::Do { tx: t.get(f[0]) } }
    1 => { let f = t.fields(n, ["tx"]); JournalEntry::Undo { tx: t.get(f[0]) } }
    _ => { let f = t.fields(n, ["tx"]); JournalEntry::Redo { tx: t.get(f[0]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    JournalEntry::Do { tx } => { w.open("j", "do"); w.put("tx", tx); }
    JournalEntry::Undo { tx } => { w.open("j", "undo"); w.put("tx", tx); }
    JournalEntry::Redo { tx } => { w.open("j", "redo"); w.put("tx", tx); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Cell { pub row: RowId, pub col: ColId, pub content: Option<Content>, pub style: Option<Style>, pub last: Option<Value> }
impl Json for Cell {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["row", "col", "content", "style", "last"]); Cell { row: t.get(f[0]), col: t.get(f[1]), content: t.get(f[2]), style: t.get(f[3]), last: t.get(f[4]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("row", &self.row); w.put("col", &self.col); w.maybe("content", &self.content); w.maybe("style", &self.style); w.maybe("last", &self.last); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Column { pub id: ColId, pub name: Option<String>, pub px: Option<u32>, pub style: Option<Style>, pub rule: Option<Source>, pub total: Option<Source>, pub checks: Option<Vec<Check>>, pub keep: Option<Condition>, pub beside: Option<ColumnBeside> }
impl Json for Column {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "name", "px", "style", "rule", "total", "checks", "keep", "beside"]); Column { id: t.get(f[0]), name: t.get(f[1]), px: t.get(f[2]), style: t.get(f[3]), rule: t.get(f[4]), total: t.get(f[5]), checks: t.get(f[6]), keep: t.get(f[7]), beside: t.get(f[8]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.maybe("name", &self.name); w.maybe("px", &self.px); w.maybe("style", &self.style); w.maybe("rule", &self.rule); w.maybe("total", &self.total); w.maybe("checks", &self.checks); w.maybe("keep", &self.keep); w.maybe("beside", &self.beside); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Row { pub id: RowId, pub px: Option<u32>, pub style: Option<Style> }
impl Json for Row {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "px", "style"]); Row { id: t.get(f[0]), px: t.get(f[1]), style: t.get(f[2]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.maybe("px", &self.px); w.maybe("style", &self.style); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct When { pub id: Id, pub at: Range, pub test: Condition, pub style: Style }
impl Json for When {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "at", "test", "style"]); When { id: t.get(f[0]), at: t.get(f[1]), test: t.get(f[2]), style: t.get(f[3]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("at", &self.at); w.put("test", &self.test); w.put("style", &self.style); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Button { pub id: Id, pub label: String }
impl Json for Button {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "label"]); Button { id: t.get(f[0]), label: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("label", &self.label); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Sheet { pub id: Id, pub name: String, pub rowOrder: Vec<Run>, pub colOrder: Vec<Run>, pub nextRow: u32, pub nextCol: u32, pub headings: u32, pub frozenRows: u32, pub frozenCols: u32, pub find: Option<Source>, pub locked: Option<bool>, pub style: Option<Style>, pub columns: Vec<Column>, pub rows: Vec<Row>, pub hidden: Vec<Run>, pub cells: Vec<Cell>, pub whens: Vec<When>, pub buttons: Vec<Button> }
impl Json for Sheet {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "name", "rowOrder", "colOrder", "nextRow", "nextCol", "headings", "frozenRows", "frozenCols", "find", "locked", "style", "columns", "rows", "hidden", "cells", "whens", "buttons"]); Sheet { id: t.get(f[0]), name: t.get(f[1]), rowOrder: t.get(f[2]), colOrder: t.get(f[3]), nextRow: t.get(f[4]), nextCol: t.get(f[5]), headings: t.get(f[6]), frozenRows: t.get(f[7]), frozenCols: t.get(f[8]), find: t.get(f[9]), locked: t.get(f[10]), style: t.get(f[11]), columns: t.get(f[12]), rows: t.get(f[13]), hidden: t.get(f[14]), cells: t.get(f[15]), whens: t.get(f[16]), buttons: t.get(f[17]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("name", &self.name); w.put("rowOrder", &self.rowOrder); w.put("colOrder", &self.colOrder); w.put("nextRow", &self.nextRow); w.put("nextCol", &self.nextCol); w.put("headings", &self.headings); w.put("frozenRows", &self.frozenRows); w.put("frozenCols", &self.frozenCols); w.maybe("find", &self.find); w.maybe("locked", &self.locked); w.maybe("style", &self.style); w.put("columns", &self.columns); w.put("rows", &self.rows); w.put("hidden", &self.hidden); w.put("cells", &self.cells); w.put("whens", &self.whens); w.put("buttons", &self.buttons); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct NamedRange { pub name: String, pub at: Range }
impl Json for NamedRange {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["name", "at"]); NamedRange { name: t.get(f[0]), at: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("name", &self.name); w.put("at", &self.at); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct NamedStyle { pub name: String, pub style: Style }
impl Json for NamedStyle {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["name", "style"]); NamedStyle { name: t.get(f[0]), style: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("name", &self.name); w.put("style", &self.style); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Script { pub id: Id, pub source: String }
impl Json for Script {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "source"]); Script { id: t.get(f[0]), source: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("source", &self.source); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Book { pub gridlet: BookGridlet, pub name: String, pub region: String, pub sheets: Vec<Sheet>, pub names: Vec<NamedRange>, pub looks: Vec<NamedStyle>, pub scripts: Vec<Script>, pub ext: Option<Named<Any>> }
impl Json for Book {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["gridlet", "name", "region", "sheets", "names", "looks", "scripts", "ext"]); Book { gridlet: t.get(f[0]), name: t.get(f[1]), region: t.get(f[2]), sheets: t.get(f[3]), names: t.get(f[4]), looks: t.get(f[5]), scripts: t.get(f[6]), ext: t.get(f[7]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("gridlet", &self.gridlet); w.put("name", &self.name); w.put("region", &self.region); w.put("sheets", &self.sheets); w.put("names", &self.names); w.put("looks", &self.looks); w.put("scripts", &self.scripts); w.maybe("ext", &self.ext); w.close() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Refusal { BadRange, Shape, BadName, NameTaken, NotBlank, Unknown, Limit, Waiting, Locked, ReadOnly, BadValue }
impl Refusal { const WORDS: &'static [&'static str] = &["bad_range", "shape", "bad_name", "name_taken", "not_blank", "unknown", "limit", "waiting", "locked", "read_only", "bad_value"]; }
impl Json for Refusal {
  fn read(t: &Tape, n: u32) -> Self { [Refusal::BadRange, Refusal::Shape, Refusal::BadName, Refusal::NameTaken, Refusal::NotBlank, Refusal::Unknown, Refusal::Limit, Refusal::Waiting, Refusal::Locked, Refusal::ReadOnly, Refusal::BadValue][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Request {
  Load { book: Book, journal: Vec<JournalEntry>, trusted: bool, user: Option<String>, questions: Option<bool> },
  Apply { tx: Transaction },
  Type { at: CellRef, text: String },
  TypeAll { at: Vec<Range>, from: CellRef, text: String },
  Fill { from: Range, to: Range },
  Copy { from: Range, to: CellRef, what: RequestCopyWhat },
  SortBy { sheet: Id, by: Vec<SortKey> },
  FilterBy { sheet: Id, column: ColId, keep: Option<Condition> },
  FindBy { sheet: Id, src: Option<Source> },
  Undo {  },
  Redo {  },
  Window { sheet: Id, row: u32, col: u32, rows: u32, cols: u32, above: Option<u32>, before: Option<u32> },
  Read { at: Range },
  Save {  },
  Outline {  },
  Source { at: CellRef },
  Summary { at: Vec<Range> },
  Edge { from: CellRef, down: i32, right: i32 },
  TextOf { at: Range },
  Paste { at: CellRef, cells: Vec<Vec<String>> },
  Run { script: Id, handler: String, at: Option<CellRef>, with: Option<String>, source: Option<String> },
  Answer { pause: String, value: Value },
  Stop {  },
  Check { at: Range },
  FindRows { sheet: Id, ids: Vec<RowId> },
}
impl Json for Request {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "ask", &["load", "apply", "type", "type_all", "fill", "copy", "sort_by", "filter_by", "find_by", "undo", "redo", "window", "read", "save", "outline", "source", "summary", "edge", "text_of", "paste", "run", "answer", "stop", "check", "find_rows"]) {
    0 => { let f = t.fields(n, ["book", "journal", "trusted", "user", "questions"]); Request::Load { book: t.get(f[0]), journal: t.get(f[1]), trusted: t.get(f[2]), user: t.get(f[3]), questions: t.get(f[4]) } }
    1 => { let f = t.fields(n, ["tx"]); Request::Apply { tx: t.get(f[0]) } }
    2 => { let f = t.fields(n, ["at", "text"]); Request::Type { at: t.get(f[0]), text: t.get(f[1]) } }
    3 => { let f = t.fields(n, ["at", "from", "text"]); Request::TypeAll { at: t.get(f[0]), from: t.get(f[1]), text: t.get(f[2]) } }
    4 => { let f = t.fields(n, ["from", "to"]); Request::Fill { from: t.get(f[0]), to: t.get(f[1]) } }
    5 => { let f = t.fields(n, ["from", "to", "what"]); Request::Copy { from: t.get(f[0]), to: t.get(f[1]), what: t.get(f[2]) } }
    6 => { let f = t.fields(n, ["sheet", "by"]); Request::SortBy { sheet: t.get(f[0]), by: t.get(f[1]) } }
    7 => { let f = t.fields(n, ["sheet", "column", "keep"]); Request::FilterBy { sheet: t.get(f[0]), column: t.get(f[1]), keep: t.get(f[2]) } }
    8 => { let f = t.fields(n, ["sheet", "src"]); Request::FindBy { sheet: t.get(f[0]), src: t.get(f[1]) } }
    9 => { Request::Undo {  } }
    10 => { Request::Redo {  } }
    11 => { let f = t.fields(n, ["sheet", "row", "col", "rows", "cols", "above", "before"]); Request::Window { sheet: t.get(f[0]), row: t.get(f[1]), col: t.get(f[2]), rows: t.get(f[3]), cols: t.get(f[4]), above: t.get(f[5]), before: t.get(f[6]) } }
    12 => { let f = t.fields(n, ["at"]); Request::Read { at: t.get(f[0]) } }
    13 => { Request::Save {  } }
    14 => { Request::Outline {  } }
    15 => { let f = t.fields(n, ["at"]); Request::Source { at: t.get(f[0]) } }
    16 => { let f = t.fields(n, ["at"]); Request::Summary { at: t.get(f[0]) } }
    17 => { let f = t.fields(n, ["from", "down", "right"]); Request::Edge { from: t.get(f[0]), down: t.get(f[1]), right: t.get(f[2]) } }
    18 => { let f = t.fields(n, ["at"]); Request::TextOf { at: t.get(f[0]) } }
    19 => { let f = t.fields(n, ["at", "cells"]); Request::Paste { at: t.get(f[0]), cells: t.get(f[1]) } }
    20 => { let f = t.fields(n, ["script", "handler", "at", "with", "source"]); Request::Run { script: t.get(f[0]), handler: t.get(f[1]), at: t.get(f[2]), with: t.get(f[3]), source: t.get(f[4]) } }
    21 => { let f = t.fields(n, ["pause", "value"]); Request::Answer { pause: t.get(f[0]), value: t.get(f[1]) } }
    22 => { Request::Stop {  } }
    23 => { let f = t.fields(n, ["at"]); Request::Check { at: t.get(f[0]) } }
    _ => { let f = t.fields(n, ["sheet", "ids"]); Request::FindRows { sheet: t.get(f[0]), ids: t.get(f[1]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Request::Load { book, journal, trusted, user, questions } => { w.open("ask", "load"); w.put("book", book); w.put("journal", journal); w.put("trusted", trusted); w.maybe("user", user); w.maybe("questions", questions); }
    Request::Apply { tx } => { w.open("ask", "apply"); w.put("tx", tx); }
    Request::Type { at, text } => { w.open("ask", "type"); w.put("at", at); w.put("text", text); }
    Request::TypeAll { at, from, text } => { w.open("ask", "type_all"); w.put("at", at); w.put("from", from); w.put("text", text); }
    Request::Fill { from, to } => { w.open("ask", "fill"); w.put("from", from); w.put("to", to); }
    Request::Copy { from, to, what } => { w.open("ask", "copy"); w.put("from", from); w.put("to", to); w.put("what", what); }
    Request::SortBy { sheet, by } => { w.open("ask", "sort_by"); w.put("sheet", sheet); w.put("by", by); }
    Request::FilterBy { sheet, column, keep } => { w.open("ask", "filter_by"); w.put("sheet", sheet); w.put("column", column); w.put("keep", keep); }
    Request::FindBy { sheet, src } => { w.open("ask", "find_by"); w.put("sheet", sheet); w.put("src", src); }
    Request::Undo {  } => { w.open("ask", "undo"); }
    Request::Redo {  } => { w.open("ask", "redo"); }
    Request::Window { sheet, row, col, rows, cols, above, before } => { w.open("ask", "window"); w.put("sheet", sheet); w.put("row", row); w.put("col", col); w.put("rows", rows); w.put("cols", cols); w.maybe("above", above); w.maybe("before", before); }
    Request::Read { at } => { w.open("ask", "read"); w.put("at", at); }
    Request::Save {  } => { w.open("ask", "save"); }
    Request::Outline {  } => { w.open("ask", "outline"); }
    Request::Source { at } => { w.open("ask", "source"); w.put("at", at); }
    Request::Summary { at } => { w.open("ask", "summary"); w.put("at", at); }
    Request::Edge { from, down, right } => { w.open("ask", "edge"); w.put("from", from); w.put("down", down); w.put("right", right); }
    Request::TextOf { at } => { w.open("ask", "text_of"); w.put("at", at); }
    Request::Paste { at, cells } => { w.open("ask", "paste"); w.put("at", at); w.put("cells", cells); }
    Request::Run { script, handler, at, with, source } => { w.open("ask", "run"); w.put("script", script); w.put("handler", handler); w.maybe("at", at); w.maybe("with", with); w.maybe("source", source); }
    Request::Answer { pause, value } => { w.open("ask", "answer"); w.put("pause", pause); w.put("value", value); }
    Request::Stop {  } => { w.open("ask", "stop"); }
    Request::Check { at } => { w.open("ask", "check"); w.put("at", at); }
    Request::FindRows { sheet, ids } => { w.open("ask", "find_rows"); w.put("sheet", sheet); w.put("ids", ids); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Mark { pub row: u32, pub col: Option<u32>, pub text: String }
impl Json for Mark {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["row", "col", "text"]); Mark { row: t.get(f[0]), col: t.get(f[1]), text: t.get(f[2]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("row", &self.row); w.maybe("col", &self.col); w.put("text", &self.text); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Failed { pub row: u32, pub col: u32, pub check: Check }
impl Json for Failed {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["row", "col", "check"]); Failed { row: t.get(f[0]), col: t.get(f[1]), check: t.get(f[2]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("row", &self.row); w.put("col", &self.col); w.put("check", &self.check); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Asked { pub row: u32, pub col: u32, pub is: AskedIs }
impl Json for Asked {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["row", "col", "is"]); Asked { row: t.get(f[0]), col: t.get(f[1]), is: t.get(f[2]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("row", &self.row); w.put("col", &self.col); w.put("is", &self.is); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Change { pub sheet: Id, pub row: RowId, pub col: ColId, pub before: Value, pub after: Value }
impl Json for Change {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["sheet", "row", "col", "before", "after"]); Change { sheet: t.get(f[0]), row: t.get(f[1]), col: t.get(f[2]), before: t.get(f[3]), after: t.get(f[4]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("sheet", &self.sheet); w.put("row", &self.row); w.put("col", &self.col); w.put("before", &self.before); w.put("after", &self.after); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct OutlineColumn { pub at: u32, pub id: ColId, pub name: Option<String>, pub px: Option<u32>, pub rule: Option<Source>, pub total: Option<Source>, pub checks: Option<Vec<Check>>, pub keep: Option<Condition>, pub beside: Option<OutlineColumnBeside> }
impl Json for OutlineColumn {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["at", "id", "name", "px", "rule", "total", "checks", "keep", "beside"]); OutlineColumn { at: t.get(f[0]), id: t.get(f[1]), name: t.get(f[2]), px: t.get(f[3]), rule: t.get(f[4]), total: t.get(f[5]), checks: t.get(f[6]), keep: t.get(f[7]), beside: t.get(f[8]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("at", &self.at); w.put("id", &self.id); w.maybe("name", &self.name); w.maybe("px", &self.px); w.maybe("rule", &self.rule); w.maybe("total", &self.total); w.maybe("checks", &self.checks); w.maybe("keep", &self.keep); w.maybe("beside", &self.beside); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct RowHeight { pub at: u32, pub px: u32 }
impl Json for RowHeight {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["at", "px"]); RowHeight { at: t.get(f[0]), px: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("at", &self.at); w.put("px", &self.px); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct OutlineSheet { pub id: Id, pub name: String, pub headings: u32, pub frozenRows: u32, pub frozenCols: u32, pub dataRows: u32, pub shownRows: u32, pub nextRow: u32, pub nextCol: u32, pub hidden: Vec<Run>, pub heights: Vec<RowHeight>, pub usedRows: u32, pub usedCols: u32, pub find: Option<Source>, pub locked: Option<bool>, pub open: Option<bool>, pub columns: Vec<OutlineColumn>, pub buttons: Vec<Button> }
impl Json for OutlineSheet {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["id", "name", "headings", "frozenRows", "frozenCols", "dataRows", "shownRows", "nextRow", "nextCol", "hidden", "heights", "usedRows", "usedCols", "find", "locked", "open", "columns", "buttons"]); OutlineSheet { id: t.get(f[0]), name: t.get(f[1]), headings: t.get(f[2]), frozenRows: t.get(f[3]), frozenCols: t.get(f[4]), dataRows: t.get(f[5]), shownRows: t.get(f[6]), nextRow: t.get(f[7]), nextCol: t.get(f[8]), hidden: t.get(f[9]), heights: t.get(f[10]), usedRows: t.get(f[11]), usedCols: t.get(f[12]), find: t.get(f[13]), locked: t.get(f[14]), open: t.get(f[15]), columns: t.get(f[16]), buttons: t.get(f[17]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("id", &self.id); w.put("name", &self.name); w.put("headings", &self.headings); w.put("frozenRows", &self.frozenRows); w.put("frozenCols", &self.frozenCols); w.put("dataRows", &self.dataRows); w.put("shownRows", &self.shownRows); w.put("nextRow", &self.nextRow); w.put("nextCol", &self.nextCol); w.put("hidden", &self.hidden); w.put("heights", &self.heights); w.put("usedRows", &self.usedRows); w.put("usedCols", &self.usedCols); w.maybe("find", &self.find); w.maybe("locked", &self.locked); w.maybe("open", &self.open); w.put("columns", &self.columns); w.put("buttons", &self.buttons); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Outline { pub name: String, pub region: String, pub sheets: Vec<OutlineSheet>, pub names: Vec<NamedRange>, pub looks: Vec<String>, pub canUndo: bool, pub canRedo: bool, pub listens: Option<Vec<Listen>> }
impl Json for Outline {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["name", "region", "sheets", "names", "looks", "canUndo", "canRedo", "listens"]); Outline { name: t.get(f[0]), region: t.get(f[1]), sheets: t.get(f[2]), names: t.get(f[3]), looks: t.get(f[4]), canUndo: t.get(f[5]), canRedo: t.get(f[6]), listens: t.get(f[7]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("name", &self.name); w.put("region", &self.region); w.put("sheets", &self.sheets); w.put("names", &self.names); w.put("looks", &self.looks); w.put("canUndo", &self.canUndo); w.put("canRedo", &self.canRedo); w.maybe("listens", &self.listens); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Listen { pub script: Id, pub handler: String }
impl Json for Listen {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["script", "handler"]); Listen { script: t.get(f[0]), handler: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("script", &self.script); w.put("handler", &self.handler); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Summary { pub count: u32, pub numbers: u32, pub sum: Option<String>, pub average: Option<String> }
impl Json for Summary {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["count", "numbers", "sum", "average"]); Summary { count: t.get(f[0]), numbers: t.get(f[1]), sum: t.get(f[2]), average: t.get(f[3]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("count", &self.count); w.put("numbers", &self.numbers); w.maybe("sum", &self.sum); w.maybe("average", &self.average); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Reply {
  Done { tx: Option<String>, changes: Option<Vec<Change>>, book: Option<Book>, outline: Option<Outline>, values: Option<Vec<Vec<Value>>>, text: Option<String>, summary: Option<Summary>, cell: Option<CellRef>, failed: Option<Vec<Failed>>, asked: Option<Vec<Asked>>, rows: Option<Vec<Run>>, places: Option<Vec<i32>>, marks: Option<Vec<Mark>> },
  Refused { why: Refusal, op: Option<u32>, message: String },
  Journal { entry: JournalEntry },
  Pause { pause: String, wants: Any },
  View { sheet: Id, row: u32, col: u32, rows: u32, cols: u32, above: Option<u32>, before: Option<u32> },
  Crashed { message: String },
}
impl Json for Reply {
  fn read(t: &Tape, n: u32) -> Self { match t.tag(n, "say", &["done", "refused", "journal", "pause", "view", "crashed"]) {
    0 => { let f = t.fields(n, ["tx", "changes", "book", "outline", "values", "text", "summary", "cell", "failed", "asked", "rows", "places", "marks"]); Reply::Done { tx: t.get(f[0]), changes: t.get(f[1]), book: t.get(f[2]), outline: t.get(f[3]), values: t.get(f[4]), text: t.get(f[5]), summary: t.get(f[6]), cell: t.get(f[7]), failed: t.get(f[8]), asked: t.get(f[9]), rows: t.get(f[10]), places: t.get(f[11]), marks: t.get(f[12]) } }
    1 => { let f = t.fields(n, ["why", "op", "message"]); Reply::Refused { why: t.get(f[0]), op: t.get(f[1]), message: t.get(f[2]) } }
    2 => { let f = t.fields(n, ["entry"]); Reply::Journal { entry: t.get(f[0]) } }
    3 => { let f = t.fields(n, ["pause", "wants"]); Reply::Pause { pause: t.get(f[0]), wants: t.get(f[1]) } }
    4 => { let f = t.fields(n, ["sheet", "row", "col", "rows", "cols", "above", "before"]); Reply::View { sheet: t.get(f[0]), row: t.get(f[1]), col: t.get(f[2]), rows: t.get(f[3]), cols: t.get(f[4]), above: t.get(f[5]), before: t.get(f[6]) } }
    _ => { let f = t.fields(n, ["message"]); Reply::Crashed { message: t.get(f[0]) } }
  } }
  fn write(&self, w: &mut Writer) { match self {
    Reply::Done { tx, changes, book, outline, values, text, summary, cell, failed, asked, rows, places, marks } => { w.open("say", "done"); w.maybe("tx", tx); w.maybe("changes", changes); w.maybe("book", book); w.maybe("outline", outline); w.maybe("values", values); w.maybe("text", text); w.maybe("summary", summary); w.maybe("cell", cell); w.maybe("failed", failed); w.maybe("asked", asked); w.maybe("rows", rows); w.maybe("places", places); w.maybe("marks", marks); }
    Reply::Refused { why, op, message } => { w.open("say", "refused"); w.put("why", why); w.maybe("op", op); w.put("message", message); }
    Reply::Journal { entry } => { w.open("say", "journal"); w.put("entry", entry); }
    Reply::Pause { pause, wants } => { w.open("say", "pause"); w.put("pause", pause); w.put("wants", wants); }
    Reply::View { sheet, row, col, rows, cols, above, before } => { w.open("say", "view"); w.put("sheet", sheet); w.put("row", row); w.put("col", col); w.put("rows", rows); w.put("cols", cols); w.maybe("above", above); w.maybe("before", before); }
    Reply::Crashed { message } => { w.open("say", "crashed"); w.put("message", message); }
  } w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Message { pub n: u32, pub request: Request }
impl Json for Message {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["n", "request"]); Message { n: t.get(f[0]), request: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("n", &self.n); w.put("request", &self.request); w.close() }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Answer { pub n: Option<u32>, pub reply: Reply }
impl Json for Answer {
  fn read(t: &Tape, n: u32) -> Self { let f = t.fields(n, ["n", "reply"]); Answer { n: t.get(f[0]), reply: t.get(f[1]) } }
  fn write(&self, w: &mut Writer) { w.open("", ""); w.put("n", &self.n); w.put("reply", &self.reply); w.close() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SourceDialect { Patter, Excel, Sheets, Ods }
impl SourceDialect { const WORDS: &'static [&'static str] = &["patter", "excel", "sheets", "ods"]; }
impl Json for SourceDialect {
  fn read(t: &Tape, n: u32) -> Self { [SourceDialect::Patter, SourceDialect::Excel, SourceDialect::Sheets, SourceDialect::Ods][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum EdgeWidth { Thin, Thick, Double }
impl EdgeWidth { const WORDS: &'static [&'static str] = &["thin", "thick", "double"]; }
impl Json for EdgeWidth {
  fn read(t: &Tape, n: u32) -> Self { [EdgeWidth::Thin, EdgeWidth::Thick, EdgeWidth::Double][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum StyleAlign { Left, Centre, Right }
impl StyleAlign { const WORDS: &'static [&'static str] = &["left", "centre", "right"]; }
impl Json for StyleAlign {
  fn read(t: &Tape, n: u32) -> Self { [StyleAlign::Left, StyleAlign::Centre, StyleAlign::Right][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum StyleValign { Top, Middle, Bottom }
impl StyleValign { const WORDS: &'static [&'static str] = &["top", "middle", "bottom"]; }
impl Json for StyleValign {
  fn read(t: &Tape, n: u32) -> Self { [StyleValign::Top, StyleValign::Middle, StyleValign::Bottom][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpClearWhat { Content, Style, All }
impl OpClearWhat { const WORDS: &'static [&'static str] = &["content", "style", "all"]; }
impl Json for OpClearWhat {
  fn read(t: &Tape, n: u32) -> Self { [OpClearWhat::Content, OpClearWhat::Style, OpClearWhat::All][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpInsertAxis { Row, Column }
impl OpInsertAxis { const WORDS: &'static [&'static str] = &["row", "column"]; }
impl Json for OpInsertAxis {
  fn read(t: &Tape, n: u32) -> Self { [OpInsertAxis::Row, OpInsertAxis::Column][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpDeleteAxis { Row, Column }
impl OpDeleteAxis { const WORDS: &'static [&'static str] = &["row", "column"]; }
impl Json for OpDeleteAxis {
  fn read(t: &Tape, n: u32) -> Self { [OpDeleteAxis::Row, OpDeleteAxis::Column][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpSizeAxis { Row, Column }
impl OpSizeAxis { const WORDS: &'static [&'static str] = &["row", "column"]; }
impl Json for OpSizeAxis {
  fn read(t: &Tape, n: u32) -> Self { [OpSizeAxis::Row, OpSizeAxis::Column][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpBesideHow { Folded, Open }
impl OpBesideHow { const WORDS: &'static [&'static str] = &["folded", "open"]; }
impl Json for OpBesideHow {
  fn read(t: &Tape, n: u32) -> Self { [OpBesideHow::Folded, OpBesideHow::Open][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpSheetDo { Add, Remove, Reorder }
impl OpSheetDo { const WORDS: &'static [&'static str] = &["add", "remove", "reorder"]; }
impl Json for OpSheetDo {
  fn read(t: &Tape, n: u32) -> Self { [OpSheetDo::Add, OpSheetDo::Remove, OpSheetDo::Reorder][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpSettingKey { Name, Region }
impl OpSettingKey { const WORDS: &'static [&'static str] = &["name", "region"]; }
impl Json for OpSettingKey {
  fn read(t: &Tape, n: u32) -> Self { [OpSettingKey::Name, OpSettingKey::Region][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ColumnBeside { Folded, Open }
impl ColumnBeside { const WORDS: &'static [&'static str] = &["folded", "open"]; }
impl Json for ColumnBeside {
  fn read(t: &Tape, n: u32) -> Self { [ColumnBeside::Folded, ColumnBeside::Open][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum BookGridlet { V0_1 }
impl BookGridlet { const WORDS: &'static [&'static str] = &["0.1"]; }
impl Json for BookGridlet {
  fn read(t: &Tape, n: u32) -> Self { [BookGridlet::V0_1][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RequestCopyWhat { Content, Style, All }
impl RequestCopyWhat { const WORDS: &'static [&'static str] = &["content", "style", "all"]; }
impl Json for RequestCopyWhat {
  fn read(t: &Tape, n: u32) -> Self { [RequestCopyWhat::Content, RequestCopyWhat::Style, RequestCopyWhat::All][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AskedIs { Hidden, Fixed, Needed }
impl AskedIs { const WORDS: &'static [&'static str] = &["hidden", "fixed", "needed"]; }
impl Json for AskedIs {
  fn read(t: &Tape, n: u32) -> Self { [AskedIs::Hidden, AskedIs::Fixed, AskedIs::Needed][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OutlineColumnBeside { Folded, Open }
impl OutlineColumnBeside { const WORDS: &'static [&'static str] = &["folded", "open"]; }
impl Json for OutlineColumnBeside {
  fn read(t: &Tape, n: u32) -> Self { [OutlineColumnBeside::Folded, OutlineColumnBeside::Open][t.choice(n, Self::WORDS)] }
  fn write(&self, w: &mut Writer) { w.text(Self::WORDS[*self as usize]) }
}
#[cfg(not(target_arch = "wasm32"))]
crate::json::for_tests!(Run Range CellRef SourceDialect Source Content Value ProblemCode EdgeWidth Edge StyleAlign StyleValign Style Condition Check SortKey Target OpClearWhat OpInsertAxis OpDeleteAxis OpSizeAxis OpBesideHow OpSheetDo OpSettingKey Op By Transaction JournalEntry Cell ColumnBeside Column Row When Button Sheet NamedRange NamedStyle Script BookGridlet Book Refusal RequestCopyWhat Request Mark Failed AskedIs Asked Change OutlineColumnBeside OutlineColumn RowHeight OutlineSheet Outline Listen Summary Reply Message Answer);

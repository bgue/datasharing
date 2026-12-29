//! The functions of contracts/c4-functions.json, in its order.
use super::{Function, Kind, Kind::*, Takes};

const fn one(name: &'static str, kind: Kind) -> Takes { Takes { name, kind, optional: false, repeats: false } }
/// May be left out.
const fn opt(name: &'static str, kind: Kind) -> Takes { Takes { name, kind, optional: true, repeats: false } }
/// Any number of times, at least once.
const fn many(name: &'static str, kind: Kind) -> Takes { Takes { name, kind, optional: false, repeats: true } }
const fn f(name: &'static str, takes: &'static [Takes], gives: Kind) -> Function { Function { name, takes, gives, can_where: false } }
/// Marked "where".
const fn w(name: &'static str, takes: &'static [Takes], gives: Kind) -> Function { Function { name, takes, gives, can_where: true } }

const ITEMS: &[Takes] = &[many("items", List)];
const TESTS: &[Takes] = &[many("tests", YesNo)];
const VALUE: &[Takes] = &[one("value", Any)];
const NUMBER: &[Takes] = &[one("value", Number)];
const ROUNDING: &[Takes] = &[one("value", Number), opt("digits", Number)];
const AVERAGING: &[Takes] = &[one("where", List), one("test", Criterion), opt("items", List)];
const TEXT: &[Takes] = &[one("text", Text)];
const FROM_END: &[Takes] = &[one("text", Text), opt("count", Number)];
const FINDING: &[Takes] = &[one("look", Text), one("text", Text), opt("start", Number)];
const OF_DATE: &[Takes] = &[one("date", Date)];
const FALLBACK: &[Takes] = &[one("value", Any), one("other", Lazy)];

pub(super) static FUNCTIONS: [Function; 77] = [
    w("SUM", ITEMS, Number),
    w("AVERAGE", ITEMS, Number),
    w("COUNT", ITEMS, Number),
    w("COUNTA", ITEMS, Number),
    f("COUNTBLANK", &[one("items", List)], Number),
    w("MIN", ITEMS, Number),
    w("MAX", ITEMS, Number),
    w("MEDIAN", ITEMS, Number),
    w("PRODUCT", ITEMS, Number),
    w("STDEV", ITEMS, Number),
    f("SUMIF", AVERAGING, Number),
    f("SUMIFS", &[one("items", List), many("where", List), many("test", Criterion)], Number),
    f("COUNTIF", &[one("where", List), one("test", Criterion)], Number),
    f("COUNTIFS", &[many("where", List), many("test", Criterion)], Number),
    f("AVERAGEIF", AVERAGING, Number),
    f("IF", &[one("test", YesNo), one("yes", Lazy), opt("no", Lazy)], Any),
    f("IFS", &[many("test", YesNo), many("answer", Lazy)], Any),
    f("SWITCH", &[one("value", Any), many("match", Any), many("answer", Lazy), opt("other", Lazy)], Any),
    f("AND", TESTS, YesNo),
    f("OR", TESTS, YesNo),
    f("NOT", &[one("test", YesNo)], YesNo),
    f("TRUE", &[], YesNo),
    f("FALSE", &[], YesNo),
    f("IFERROR", FALLBACK, Any),
    f("IFNA", FALLBACK, Any),
    f("ROUND", ROUNDING, Number),
    f("ROUNDUP", ROUNDING, Number),
    f("ROUNDDOWN", ROUNDING, Number),
    f("INT", NUMBER, Number),
    f("MOD", &[one("value", Number), one("by", Number)], Number),
    f("ABS", NUMBER, Number),
    f("SQRT", NUMBER, Number),
    f("POWER", &[one("value", Number), one("to", Number)], Number),
    f("RAND", &[], Number),
    f("RANDBETWEEN", &[one("low", Number), one("high", Number)], Number),
    f("VLOOKUP", &[one("value", Any), one("table", Table), one("column", Number), opt("near", YesNo)], Any),
    f("HLOOKUP", &[one("value", Any), one("table", Table), one("row", Number), opt("near", YesNo)], Any),
    f("XLOOKUP", &[one("value", Any), one("where", List), one("give", List), opt("other", Lazy)], Any),
    f("INDEX", &[one("table", Table), one("row", Number), opt("column", Number)], Any),
    f("MATCH", &[one("value", Any), one("where", List), opt("how", Number)], Number),
    f("CHOOSE", &[one("which", Number), many("answers", Lazy)], Any),
    f("LEFT", FROM_END, Text),
    f("RIGHT", FROM_END, Text),
    f("MID", &[one("text", Text), one("start", Number), one("count", Number)], Text),
    f("LEN", TEXT, Number),
    f("TRIM", TEXT, Text),
    f("UPPER", TEXT, Text),
    f("LOWER", TEXT, Text),
    f("PROPER", TEXT, Text),
    f("SUBSTITUTE", &[one("text", Text), one("old", Text), one("new", Text), opt("which", Number)], Text),
    f("FIND", FINDING, Number),
    f("SEARCH", FINDING, Number),
    f("CONCAT", ITEMS, Text),
    f("TEXTJOIN", &[one("between", Text), one("skip", YesNo), many("items", List)], Text),
    f("TEXT", &[one("value", Any), one("format", Text)], Text),
    f("VALUE", TEXT, Number),
    f("TODAY", &[], Date),
    f("NOW", &[], Date),
    f("DATE", &[one("year", Number), one("month", Number), one("day", Number)], Date),
    f("YEAR", OF_DATE, Number),
    f("MONTH", OF_DATE, Number),
    f("DAY", OF_DATE, Number),
    f("WEEKDAY", &[one("date", Date), opt("how", Number)], Number),
    f("DAYS", &[one("end", Date), one("start", Date)], Number),
    f("ISBLANK", VALUE, YesNo),
    f("ISNUMBER", VALUE, YesNo),
    f("ISTEXT", VALUE, YesNo),
    f("ISERROR", VALUE, YesNo),
    f("RANDOM", &[opt("low", Number), opt("high", Number)], Number),
    f("SEEK", &[one("value", Any), one("in", List), one("give", List)], Any),
    f("POSITION", &[one("value", Any), one("in", List)], Number),
    f("ITEM", &[one("items", List), one("place", Number)], Any),
    f("UNIQUE", &[one("items", List)], List),
    f("SORTED", &[one("items", List), opt("down", YesNo)], List),
    f("SPLIT", &[one("text", Text), one("at", Text)], List),
    f("JOIN", &[one("items", List), opt("between", Text)], Text),
    f("ISDATE", VALUE, YesNo),
];

pub(super) const ALSO_CALLED: [(&str, &str); 13] = [
    ("howmany", "COUNTA"), ("smallest", "MIN"), ("biggest", "MAX"), ("middle", "MEDIAN"), ("whole", "INT"), ("remainder", "MOD"),
    ("root", "SQRT"), ("length", "LEN"), ("first", "LEFT"), ("last", "RIGHT"), ("part", "MID"), ("swap", "SUBSTITUTE"),
    ("isproblem", "ISERROR"),
];

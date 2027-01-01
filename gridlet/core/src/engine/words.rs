//! Everything in this packet that a person can see.
pub(super) fn fixed(name: Option<&str>) -> String { format!("{} can't be changed at the moment.", name.unwrap_or("This column")) }
pub(super) fn unread(part: &str) -> String { format!("Gridlet doesn't understand {part} here. Use the names of columns, such as state is \"new\".") }
pub(super) const NOTHING_OPEN: &str = "No book is open.";
pub(super) const UNREADABLE: &str = "That request couldn't be read.";
pub(super) const WAITING: &str = "Some values aren't ready yet.";
pub(super) const UNKNOWN: &str = "That isn't there any more.";
pub(super) const OFF_SHEET: &str = "That reaches outside the sheet.";
pub(super) const TOO_MUCH: &str = "That is more than Gridlet can do at once.";
pub(super) const STAYS: &str = "This can't be undone, because it changed a sheet that keeps its history.";
// Scripts
pub(super) const IN_USE: &str = "A script is using this sheet. Wait until it's done, or press Stop.";
pub(super) const STOPPED: &str = "Stopped. Everything is as it was before.";
pub(super) const NOT_TRUSTED: &str = "This book came from someone else, so its scripts are off.";
pub(super) const NO_SCRIPT: &str = "That script isn't there any more.";
pub(super) const NO_ANSWER: &str = "The answer to a call is a record, sent as JSON text.";
pub(super) const TOO_MANY_ROWS: &str = "That changed too many rows at once, so no script was run for them.";
pub(super) const NOTHING_CHANGED: &str = "Nothing has changed there for this script.";
pub(super) const CHANGED_SINCE: &str = "It has been changed again, so the script couldn't take it back.";
pub(super) const NOT_ASKED: &str = "That question isn't being asked any more.";
pub(super) const TOO_BIG: &str = "This script is too long. Split it into functions.";
pub(super) const LONG_TEXT: &str = "This text is too long for one cell.";
// What the undo list calls each step.
pub(super) const TYPE: &str = "Typing";
pub(super) const FILL: &str = "Fill";
pub(super) const COPY: &str = "Copy";
pub(super) const PASTE: &str = "Paste";
pub(super) const SORT: &str = "Sort";
pub(super) const FILTER: &str = "Filter";
pub(super) const FIND: &str = "Search";
/// A script that wasn't run from a button.
pub(super) const SCRIPT: &str = "Script";

pub(super) fn no_handler(what: &str) -> String { format!("No script says what to do on {what}. Write one that starts with this line: on {what}") }
/// A line for each. The page finds the line's number by its form, `Line 4:` or `Line 4, in discount:`.
pub(super) fn mistakes(list: &[crate::script::Mistake]) -> String { list.iter().map(|m| failed(m.line, "", &m.sentence)).collect::<Vec<_>>().join("\n") }
pub(super) fn failed(line: u32, function: &str, sentence: &str) -> String {
    match (line, function) { (0, _) => sentence.into(), (n, "") => format!("Line {n}: {sentence}"), (n, f) => format!("Line {n}, in {f}: {sentence}") }
}

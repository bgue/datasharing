//! Every word of packet S that a person can see, so that it can be replaced.
use crate::patter::{ParseError, Why};

pub(super) const MANY_DEEP: &str = "This is nested too deeply.";
pub(super) const TOO_LONG: &str = "This part is too long. Split it into functions.";
pub(super) const OUTSIDE: &str = "Only on … end and to … end can stand here. Put this inside one of them.";
pub(super) const THEN: &str = "Put then after the question, at the end of the line.";
pub(super) const AFTER_THEN: &str = "Start a new line after then.";
pub(super) const IN: &str = "Write this as: repeat for each row in Orders.";
pub(super) const TIMES: &str = "Write this as repeat 3 times, repeat while … or repeat for each … in ….";
pub(super) const SET_TO: &str = "Write this as: set b2 to 5.";
pub(super) const INTO: &str = "Say where the answer goes: into, and then a name.";
pub(super) const SECONDS: &str = "Write this as: wait 2 seconds.";
pub(super) const NO_OTHERWISE: &str = "A try needs an otherwise part before its end.";
pub(super) const EVENT: &str = "Say when this runs, for example: on click of [My button], on change of Orders.price, or on open.";
pub(super) const HEADER: &str = "Write this as: to discount(price, rate: 0.1).";
pub(super) const KIND: &str = "The kinds are text, long text, number, date and yes no.";
pub(super) const SEVERAL: &str = "as several needs choices: write from, and then a list or a column.";
pub(super) const TWICE: &str = "This is said twice.";
pub(super) const A_NAME: &str = "A name is needed here. It can't look like a cell, such as b2, or be a word like is or not.";
pub(super) const DO_WHAT: &str = "Write this as: do tidy(row).";
pub(super) const CANT_SET: &str = "This can't be changed. Give a name, a cell such as b2, or row.price.";
pub(super) const SET_COLUMN: &str = "This is a whole column. Say which cell, for example row.price inside repeat for each row in ….";
pub(super) const SET_GROUP: &str = "Changing a whole group of cells at once comes in a later version. Use a repeat.";
pub(super) const LOOKS: &str = "Changing colours and fonts comes in a later version.";
pub(super) const GROUP: &str = "This is a whole group of cells. Wrap it in something like sum( ).";
pub(super) const ROW_BY_ROW: &str = "where comes to scripts in a later version. Use repeat for each row in ….";
pub(super) const WHOLE_ROW: &str = "This is a whole row. Say which column, for example row.price.";
pub(super) const WHOLE_RECORD: &str = "This is a whole record. Say which part, for example person.name.";
pub(super) const NO_PARTS: &str = "This is one value, so it has no parts. Only rows, records and answers do.";
pub(super) const NOT_A_RECORD: &str = "This has no parts to set. Make it a record first: set person to record(name: \"Ana\").";
pub(super) const NOT_A_LIST: &str = "This isn't a list. Make one first: set names to list(\"Ana\", \"Ben\").";
pub(super) const RECORD_INPUTS: &str = "Give each part a name: record(name: \"Ana\", age: 9).";
pub(super) const ADD_TO: &str = "Write this as: add 1 to total.";
pub(super) const REMOVE_FROM: &str = "Write this as: remove \"Ana\" from names.";
pub(super) const INSERT_ROW: &str = "Write this as: insert row in Orders with item: \"Tea\", quantity: 2.";
pub(super) const WITH: &str = "After with, give each part a name: with item: \"Tea\", quantity: 2.";
pub(super) const SORT_BY: &str = "Write this as: sort Orders by total, with down at the end for the biggest first.";
pub(super) const DELETE_ROW: &str = "A script can delete a row, such as row inside repeat for each row in …. Columns and sheets come later.";
pub(super) const ROW_GONE: &str = "This row has been deleted.";
pub(super) const GO_WHERE: &str = "Say where to go: a cell such as b2, a column, a row or a sheet.";
pub(super) const PROGRESS_OF: &str = "Write this as: progress 3 of 10.";
pub(super) const CALL_WHAT: &str = "Say which service, for example: call stock.price with item: \"Tea\" into answer.";
pub(super) const USING: &str = "After using comes \"GET\", \"POST\", \"PUT\", \"PATCH\" or \"DELETE\".";
pub(super) const WITHIN: &str = "Write this as: within 60 seconds.";
pub(super) const FULL: &str = "The sheet is full.";
pub(super) const LOOP_ROW: &str = "This is the row the repeat is at, so it can't be set. Use another name.";
pub(super) const SAME_TURN: &str = "The repeat around this one uses the same name. Choose another.";
pub(super) const GIVE_WHERE: &str = "give only works in a function: to … end.";
pub(super) const LEAVE_WHERE: &str = "There's no repeat here to stop.";
pub(super) const PROBLEM_WHERE: &str = "problem only means something after otherwise, as problem.message.";
pub(super) const GONE: &str = "This used a cell that has been deleted.";
pub(super) const LAZY_CALL: &str = "Your own function can't be used inside this one. Put its answer in a name first, with set.";
pub(super) const CHAIN: &str = "There are too many parts here. Split it up.";
// While running
pub(super) const TOO_DEEP: &str = "Functions are calling each other more than 150 deep. Does one call itself without end?";
pub(super) const WAITING: &str = "Some values aren't ready yet.";
pub(super) const AFTER_UNDO: &str = "undo ends the script, so this never runs. Put it before undo.";
pub(super) const UNDO: &str = "undo is only for on change of …, where it takes back that change.";
pub(super) const SUBMIT_TO: &str = "Say which service it goes to, such as submit row to orders.";
pub(super) const ROWS_WHAT: &str = "This needs rows: row, a sheet such as Orders, or rows such as 2:5.";
pub(super) const AFTER_SORT: &str = "Rows can't be sent or checked after the same script has sorted. Do it before sort.";
pub(super) const TOO_MANY_ROWS: &str = "That is more than 1,000 rows. Send them in smaller parts.";
pub(super) const MARK_WITH: &str = "Say what is wrong, such as mark row.quantity with \"Too many.\"";
pub(super) const MARK_WHAT: &str = "mark needs row, or a column of it such as row.quantity.";
pub(super) const MARK_FIELD: &str = "In a dialog, mark needs dialog, or a field of it such as dialog.quantity.";
pub(super) const MARK_WHERE: &str = "mark is only for on check of ….";
pub(super) const LOOKING: &str = "on check only looks and marks. It can't change cells, ask, or call.";
pub(super) const DIALOG_NAME: &str = "Give the dialog a name, such as dialog [New order].";
pub(super) const DIALOG_LINE: &str = "In a dialog a line starts with title, field, text, buttons or on. For example: field name \"What is your name?\"";
pub(super) const DIALOG_ON: &str = "A dialog can have on check, and on change of one of its fields.";
pub(super) const NO_FIELDS: &str = "This dialog is empty. Give it a field, such as field name \"What is your name?\"";
pub(super) const BUTTONS: &str = "Give each button its own words in quotes, such as buttons \"Add\", \"Cancel\".";
pub(super) const BUTTON_FIELD: &str = "A field can't be called button. That is where the answer says which button was pressed.";
pub(super) const OPEN_WHAT: &str = "Say which dialog, such as open [New order] into answer.";
pub(super) const DIALOG_WHERE: &str = "dialog only means something inside a dialog, as dialog.name.";
pub(super) const FILL_IN: &str = "Fill this in.";
pub(super) const TICK: &str = "Tick this.";
pub(super) const CHOOSE: &str = "Choose one.";
pub(super) const NO_ROW: &str = "There's no row here. Select one first, or use repeat for each row in ….";
pub(super) const TOO_MANY_CHANGES: &str = "This changes more cells than one script can.";
pub(super) const TOO_MANY_ITEMS: &str = "This list is too long.";
pub(super) const CRASHED: &str = "Something went wrong inside Gridlet, so the script was stopped.";
pub(super) const NOT_A_CHOICE: &str = "That isn't one of the choices.";

pub(super) fn no_end(word: &str) -> String { format!("This {word} has no end. Add a line that says end.") }
pub(super) fn stray(word: &str) -> String { format!("There's nothing open here for this {word}.") }
pub(super) fn alone(word: &str) -> String { format!("{word} stands on a line of its own.") }
pub(super) fn brackets(name: &str) -> String { format!("A name of more than one word goes in brackets: [{name}].") }
pub(super) fn field(name: &str) -> String { format!("{name} is a field of this dialog. Write dialog.{name}.") }
pub(super) fn extra(found: &str) -> String { format!("I don't understand \"{found}\" here.") }
pub(super) fn unknown_word(word: &str) -> String { format!("I don't know the word \"{word}\". A line starts with a word like set, if, repeat or tell.") }
pub(super) fn use_set(name: &str) -> String { format!("To change something, write: set {name} to ….") }
pub(super) fn nowhere(place: &str) -> String { format!("There are no cells called {place} here.") }
pub(super) fn no_field(name: &str) -> String { format!("This dialog has no field called {name}.") }
pub(super) fn no_dialog(name: &str) -> String { format!("There is no dialog called {name} in this script.") }
pub(super) fn later(word: &str) -> String { format!("\"{word}\" comes to scripts in a later version.") }
pub(super) fn unknown(name: &str) -> String { format!("Nothing here is called \"{name}\". Set it first. For a column, write row.{name}, or the sheet's name before it.") }
pub(super) fn no_sheet(name: &str) -> String { format!("I don't know a sheet or a name called \"{name}\".") }
pub(super) fn no_column(name: &str) -> String { format!("There's no column called \"{name}\" there.") }
pub(super) fn not_there(n: f64, count: u32) -> String { format!("There's no item {n}. The list has {count}.") }
pub(super) fn no_function(name: &str) -> String { format!("There's no function called \"{name}\".") }
pub(super) fn bad_inputs(name: &str) -> String { format!("{name} can't work with what it was given.") }
pub(super) fn needs(function: &str, input: &str) -> String { format!("{function} needs its {input}.") }
pub(super) fn too_many(function: &str, most: usize) -> String { match most { 0 => format!("{function} takes nothing in its brackets."), 1 => format!("{function} takes one thing."), n => format!("{function} takes at most {n} things.") } }
pub(super) fn no_input(function: &str, input: &str) -> String { format!("{function} has no input called \"{input}\".") }
pub(super) fn built_in(name: &str) -> String { format!("{name} is already a function in Gridlet. Choose another name.") }
pub(super) fn same_name(name: &str) -> String { format!("There are two called \"{name}\".") }

pub(super) fn parse(e: &ParseError, near: &str) -> String {
    match e.why {
        Why::Ended => "This line stops too soon.".into(),
        Why::Character if near.starts_with(['"', '\u{201c}', '\u{201d}']) => "This text has no closing quote mark.".into(),
        Why::Character if near.starts_with('[') => "This name has no closing ].".into(),
        Why::Unexpected | Why::Character => format!("I can't read this. Look near \"{}\".", near.chars().take(40).collect::<String>()),
        Why::TooLong => "This line is too long.".into(),
        Why::TooDeep => MANY_DEEP.into(),
        Why::TooBig => "This number is too big.".into(),
    }
}

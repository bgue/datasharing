//! What counts as a name, a cell, a column or a row.
use super::{Cell, Line};

pub const MAX_ROWS: u32 = 1_048_576;
pub const MAX_COLS: u32 = 16_384;

const RESERVED: [&str; 14] = ["and", "or", "not", "is", "if", "then", "else", "otherwise", "yes", "no", "true", "false", "blank", "contains"];

pub fn reserved(word: &str) -> bool { RESERVED.iter().any(|r| r.eq_ignore_ascii_case(word)) }

/// Capitals don't count in names.
pub fn same(a: &str, b: &str) -> bool { a.chars().flat_map(char::to_lowercase).eq(b.chars().flat_map(char::to_lowercase)) }

fn mark(c: char) -> bool {
    // std can't tell combining marks apart; names in Hindi, Thai and decomposed accents need them.
    // Kept apart from the tables of src/pattern, which few sheets need: distances between the places where the marks
    // begin and end in turn, seven bits to a byte.
    static MARK: std::sync::OnceLock<Vec<u32>> = std::sync::OnceLock::new();
    !c.is_ascii() && MARK.get_or_init(|| {
        let (mut out, mut last, mut n, mut shift) = (vec![], 0, 0, 0);
        for &b in include_bytes!("marks.bin") { n |= u32::from(b & 127) << shift; shift += 7; if b < 128 { last += n; out.push(last); (n, shift) = (0, 0) } }
        out
    }).partition_point(|&x| x <= u32::from(c)) % 2 == 1
}
pub fn word_start(c: char) -> bool { c.is_alphabetic() && !mark(c) }
pub fn word_char(c: char) -> bool { c.is_alphabetic() || c.is_ascii_digit() || c == '_' || mark(c) }

fn dollar(s: &str) -> (bool, &str) { match s.strip_prefix('$') { Some(rest) => (true, rest), None => (false, s) } }

fn column_number(letters: &str) -> Option<u32> {
    if letters.is_empty() || letters.len() > 3 || !letters.bytes().all(|b| b.is_ascii_alphabetic()) { return None; }
    let n = letters.bytes().fold(0, |n, b| n * 26 + u32::from(b.to_ascii_uppercase() - b'A') + 1);
    (n <= MAX_COLS).then(|| n - 1)
}
pub fn column_letters(col: u32) -> String {
    let (mut n, mut out) = (u64::from(col) + 1, Vec::new());
    while n > 0 { out.push(b'A' + ((n - 1) % 26) as u8); n = (n - 1) / 26; }
    out.iter().rev().map(|&b| b as char).collect()
}
fn row_number(digits: &str) -> Option<u32> {
    // A leading zero makes a name, not an address.
    if digits.is_empty() || digits.starts_with('0') || !digits.bytes().all(|b| b.is_ascii_digit()) { return None; }
    digits.parse::<u32>().ok().filter(|&r| r <= MAX_ROWS).map(|r| r - 1)
}
pub fn cell_of(s: &str) -> Option<Cell> {
    let (fixed_col, s) = dollar(s);
    let split = s.find(|c: char| !c.is_ascii_alphabetic())?;
    let (fixed_row, digits) = dollar(&s[split..]);
    Some(Cell { col: column_number(&s[..split])?, row: row_number(digits)?, fixed_col, fixed_row })
}
pub fn col_of(s: &str) -> Option<Line> { let (fixed, s) = dollar(s); Some(Line { at: column_number(s)?, fixed }) }
pub fn row_of(s: &str) -> Option<Line> { let (fixed, s) = dollar(s); Some(Line { at: row_number(s)?, fixed }) }

fn looks_like_address(name: &str) -> bool {
    if cell_of(name).is_some() { return true; }
    name.split_once(':').is_some_and(|(a, b)| col_of(a).is_some() && col_of(b).is_some() || row_of(a).is_some() && row_of(b).is_some())
}

/// Whether a name can stand in a formula without brackets or quotes.
pub fn plain(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(word_start) && chars.all(word_char) && !reserved(name) && !looks_like_address(name)
}

pub fn good_name(name: &str) -> bool {
    let n = name.chars().count();
    (1..=100).contains(&n)
        && !name.contains(['[', ']', '"', '!', '\'', '\n', '\r', '\u{2028}', '\u{2029}'])
        && name.trim() == name
        && !name.starts_with(|c: char| c.is_numeric())
        && !reserved(name)
        && !looks_like_address(name)
}
pub fn write_name(name: &str) -> String { if plain(name) { name.to_string() } else { format!("[{name}]") } }
/// A sheet's name before `!`, where quotes rather than brackets are usual.
pub fn write_sheet_bang(name: &str) -> String { if plain(name) { name.to_string() } else { format!("'{}'", name.replace('\'', "''")) } }

#[cfg(test)]
mod tests {
    use crate::pattern::unicode;
    /// marks.bin says what the tables of src/pattern say. MARKS=1 makes it again.
    #[test]
    fn marks() {
        let set = unicode::property(None, "m").unwrap();
        if std::env::var("MARKS").is_ok() {
            let (mut out, mut last) = (vec![], 0);
            for x in &set { let mut n = x - last; last = *x; while n > 127 { out.push(n as u8 | 128); n >>= 7 } out.push(n as u8) }
            std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/src/patter/marks.bin"), out).unwrap();
            return
        }
        for c in char::MIN..=char::MAX { assert_eq!(super::mark(c), unicode::has(&set, c.into()), "{c:?}") }
    }
}

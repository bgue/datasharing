//! Reading messages. A book's cells are read apart from the rest: serde would keep a whole tree of each cell before
//! making it, and a cell with room for every style, which for a big book is most of the time and memory of opening it.
use crate::book::Filled;
use crate::c1::*;
use serde::de::{self, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};

/// The message, and if it holds a book, the cells of each of its sheets. Or its number, if only that can be read.
pub(super) fn read(bytes: &[u8]) -> Result<(Message, Vec<Vec<Filled>>), Option<u32>> {
    // Small messages aren't worth a second look.
    if bytes.len() > 1 << 14 {
        if let Some((rest, cells)) = apart(bytes) { if let Ok(m) = serde_json::from_slice(&rest) { return Ok((m, cells)) } }
    }
    serde_json::from_slice(bytes).map(|m| (m, vec![])).map_err(|_| {
        #[derive(Deserialize)]
        struct Number { n: u32 }
        serde_json::from_slice::<Number>(bytes).ok().map(|m| m.n)
    })
}

/// Takes `request.book.sheets[…].cells` out, leaving empty lists. None if there is anything unusual, for serde to judge.
fn apart(bytes: &[u8]) -> Option<(Vec<u8>, Vec<Vec<Filled>>)> {
    let (mut rest, mut found) = (vec![], vec![]);
    // Where the part not copied yet begins, and the key that each open bracket stands behind.
    let (mut from, mut i) = (0, 0);
    let mut open: Vec<&[u8]> = vec![];
    let mut key: &[u8] = b"";
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                let start = i + 1;
                i = start;
                while *bytes.get(i)? != b'"' { i += if bytes[i] == b'\\' { 2 } else { 1 } }
                let word = &bytes[start..i];
                i += 1;
                let colon = i + bytes.get(i..)?.iter().position(|b| !b.is_ascii_whitespace())?;
                if bytes[colon] != b':' { continue }
                i = colon + 1;
                key = word;
                // Message, request, book, list of sheets, sheet.
                if open.len() == 5 && word == b"cells" && open[1..4] == [&b"request"[..], b"book", b"sheets"] {
                    let mut stream = serde_json::Deserializer::from_slice(&bytes[i..]).into_iter::<Vec<Bare>>();
                    let cells = stream.next()?.ok()?;
                    found.push(cells.into_iter().map(|b| b.0).collect());
                    rest.extend_from_slice(&bytes[from..i]);
                    rest.extend_from_slice(b"[]");
                    i += stream.byte_offset();
                    from = i;
                }
                continue;
            }
            b'{' | b'[' => { open.push(key); key = b""; }
            b'}' | b']' => { open.pop()?; }
            _ => {}
        }
        i += 1;
    }
    if found.is_empty() { return None }
    rest.extend_from_slice(&bytes[from..]);
    Some((rest, found))
}

#[repr(transparent)]
struct Bare(Filled);
impl<'de> Deserialize<'de> for Bare {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Bare, D::Error> {
        struct Cells;
        impl<'de> Visitor<'de> for Cells {
            type Value = Bare;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("a cell") }
            fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Bare, A::Error> {
                let (mut row, mut col, mut content, mut style) = (None, None, None, None);
                while let Some(k) = m.next_key::<&str>()? {
                    match k {
                        "row" => row = Some(m.next_value()?),
                        "col" => col = Some(m.next_value()?),
                        "content" => content = m.next_value::<Option<Inside>>()?.map(|c| c.0),
                        "style" => style = m.next_value::<Option<Style>>()?,
                        _ => { m.next_value::<IgnoredAny>()?; }
                    }
                }
                let missing = || de::Error::missing_field("row or col");
                Ok(Bare(Filled { row: row.ok_or_else(missing)?, col: col.ok_or_else(missing)?, content, style: style.map(Box::new) }))
            }
        }
        d.deserialize_map(Cells)
    }
}
struct Inside(Content);
impl<'de> Deserialize<'de> for Inside {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Inside, D::Error> {
        struct Contents;
        impl<'de> Visitor<'de> for Contents {
            type Value = Inside;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("content") }
            fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Inside, A::Error> {
                // Other orders are allowed but rare, and are left to serde.
                if m.next_key::<&str>()? != Some("t") { return Err(de::Error::custom("not in the usual order")) }
                let kind = m.next_value::<&str>()?;
                if kind != "blank" && m.next_key::<&str>()? != Some(if kind == "formula" { "src" } else { "v" }) { return Err(de::Error::custom("not in the usual order")) }
                let content = match kind {
                    "blank" => Content::Blank {},
                    "number" => Content::Number { v: m.next_value()? },
                    "text" => Content::Text { v: m.next_value()? },
                    "bool" => Content::Bool { v: m.next_value()? },
                    "date" => Content::Date { v: m.next_value()? },
                    "formula" => Content::Formula { src: m.next_value()? },
                    _ => return Err(de::Error::custom("no such content")),
                };
                while m.next_key::<&str>()?.is_some() { m.next_value::<IgnoredAny>()?; }
                Ok(Inside(content))
            }
        }
        d.deserialize_map(Contents)
    }
}

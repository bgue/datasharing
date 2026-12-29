//! Records and lists as values: what a service answers, and what a script puts together itself. They never change; a
//! script that changes one gets a new one, so that two names never share.
use crate::json::{Json, Tape, Writer};
use crate::values::Out;
use std::rc::Rc;

/// Names as they were written. Capitals don't matter when one is looked up.
pub type Record = Vec<(String, Item)>;
#[derive(Clone, Debug, PartialEq)]
pub enum Item { One(Out), Record(Rc<Record>), List(Rc<Vec<Item>>) }

pub fn find<'r>(r: &'r Record, name: &str) -> Option<&'r Item> { let name = name.to_lowercase(); r.iter().find(|(n, _)| n.to_lowercase() == name).map(|(_, v)| v) }
/// The record with the field at the end of this path set.
pub fn with(r: &Record, path: &[String], v: Item) -> Option<Record> {
    let (first, rest) = path.split_first()?;
    let mut r = r.clone();
    let name = first.to_lowercase();
    let at = r.iter().position(|(n, _)| n.to_lowercase() == name);
    let v = if rest.is_empty() { v } else {
        let Some(Item::Record(inner)) = at.map(|i| &r[i].1) else { return None };
        Item::Record(Rc::new(with(inner, rest, v)?))
    };
    match at { Some(i) => r[i].1 = v, None => r.push((first.clone(), v)) }
    Some(r)
}

impl Json for Item {
    /// Ordinary JSON.
    fn read(t: &Tape, n: u32) -> Item {
        match t.kind(n) {
            b'{' => {
                let mut r: Record = vec![];
                t.each(n, b'{', &mut |k| r.push((t.get(k), t.get(k + 1))));
                Item::Record(Rc::new(r))
            }
            b'[' => { let mut l = vec![]; t.each(n, b'[', &mut |k| l.push(t.get(k))); Item::List(Rc::new(l)) }
            b'"' => Item::One(Out::Text(t.get(n))),
            b't' | b'f' => Item::One(Out::YesNo(t.get(n))),
            b'n' | 0 => Item::One(Out::Blank),
            _ => Item::One(Out::Number(t.get(n))),
        }
    }
    /// As a C1 value, with `record` as one more kind.
    fn write(&self, w: &mut Writer) {
        let of = |w: &mut Writer, kind: &str| w.open("t", kind);
        match self {
            Item::One(Out::Number(v)) => { of(w, "number"); w.put("v", v) }
            Item::One(Out::Text(v)) => { of(w, "text"); w.put("v", v) }
            Item::One(Out::YesNo(v)) => { of(w, "bool"); w.put("v", v) }
            Item::One(Out::Date(v)) => { of(w, "date"); w.put("v", v) }
            Item::One(_) => of(w, "blank"),
            Item::Record(r) => { of(w, "record"); w.name("v"); fields(r, w) }
            Item::List(l) => { of(w, "list"); w.put("v", &**l) }
        }
        w.close()
    }
}
pub fn fields(r: &Record, w: &mut Writer) {
    w.raw("{");
    for (i, (name, v)) in r.iter().enumerate() { if i > 0 { w.raw(",") } w.text(name); w.raw(":"); v.write(w) }
    w.raw("}");
}

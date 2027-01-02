//! Styles: merging the given fields, and what counts as empty.
use crate::c1::Style;

macro_rules! fields {
    ($with:ident) => { $with!{look, font, size, bold, italic, underline, strike, ink, fill, align, valign, wrap, format, locked, top, right, bottom, left} };
}
macro_rules! make {
    ($($f:ident),*) => {
        pub(super) fn empty() -> Style { Style { $($f: None),* } }
        /// The given fields replace those of `into`; `null` removes.
        pub(super) fn merge(into: &mut Style, with: &Style) {
            $(match &with.$f { Some(None) => into.$f = None, Some(v) => into.$f = Some(v.clone()), None => {} })*
        }
        /// Removes every field that `named` mentions, whatever it says.
        pub(super) fn strip(into: &mut Style, named: &Style) {
            $(if named.$f.is_some() { into.$f = None; })*
        }
        /// The fields of `from` that `set` gives a value, where `held` also sets them: what a crossing cell must store.
        pub(super) fn crossing(set: &Style, held: &Style) -> Option<Style> {
            let mut out = empty();
            $(if matches!(set.$f, Some(Some(_))) && matches!(held.$f, Some(Some(_))) { out.$f = set.$f.clone(); })*
            (!is_empty(&out)).then_some(out)
        }
        pub(super) fn is_empty(s: &Style) -> bool { true $(&& s.$f.is_none())* }
        /// Without `null`s, as a book holds it.
        pub(super) fn clean(s: &Style) -> Style {
            let mut out = empty();
            merge(&mut out, s);
            out
        }
    };
}
fields!(make);
/// Whether it says nothing but these: a lock, or how a number is written.
pub(super) fn only_lock(s: &Style) -> bool { s.locked.is_some() && is_empty(&Style { locked: None, ..s.clone() }) }
pub(super) fn only_format(s: &Style) -> bool { is_empty(&Style { format: None, ..s.clone() }) }

/// A stored style after `change` is made to it. None when nothing is left.
pub(super) fn changed(old: Option<&Style>, change: impl FnOnce(&mut Style)) -> Option<Style> {
    let mut s = old.cloned().unwrap_or_else(empty);
    change(&mut s);
    (!is_empty(&s)).then_some(s)
}

//! C1 section 11. An unknown region is read as en-US.

#[derive(Clone, Copy)]
pub(super) enum Order { Mdy, Dmy, Ymd }
pub(super) struct Region { pub language: &'static str, pub decimal: char, pub group: char, pub order: Order, /** Between the parts of a date. */ pub between: char }

pub(super) fn region(name: &str) -> Region {
    use Order::*;
    let r = |language, decimal, group, order, between| Region { language, decimal, group, order, between };
    match name {
        "en-GB" | "en-AU" => r("en", '.', ',', Dmy, '/'),
        "en-CA" => r("en", '.', ',', Ymd, '-'),
        "ja-JP" => r("ja", '.', ',', Ymd, '/'),
        "de-DE" => r("de", ',', '.', Dmy, '.'),
        "es-ES" => r("es", ',', '.', Dmy, '/'),
        "it-IT" => r("it", ',', '.', Dmy, '/'),
        "pt-BR" => r("pt", ',', '.', Dmy, '/'),
        "nl-NL" => r("nl", ',', '.', Dmy, '-'),
        "fr-FR" => r("fr", ',', '\u{a0}', Dmy, '/'),
        "pl-PL" => r("pl", ',', '\u{a0}', Dmy, '.'),
        "sv-SE" => r("sv", ',', '\u{a0}', Ymd, '-'),
        _ => r("en", '.', ',', Mdy, '/'),
    }
}

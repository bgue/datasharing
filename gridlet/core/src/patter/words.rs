//! Month names that typed dates may use, C2 section 1. Three letters of each also work.

pub const ENGLISH: &str = "january february march april may june july august september october november december";

/// Names in a region's language. Polish dates use a second form of each name, so it has two lists.
pub fn months(language: &str) -> &'static [&'static str] {
    match language {
        "de" => &["januar februar märz april mai juni juli august september oktober november dezember"],
        "es" => &["enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre"],
        "it" => &["gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre"],
        "pt" => &["janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro"],
        "nl" => &["januari februari maart april mei juni juli augustus september oktober november december"],
        "fr" => &["janvier février mars avril mai juin juillet août septembre octobre novembre décembre"],
        "pl" => &[
            "styczeń luty marzec kwiecień maj czerwiec lipiec sierpień wrzesień październik listopad grudzień",
            "stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia",
        ],
        "sv" => &["januari februari mars april maj juni juli augusti september oktober november december"],
        _ => &[],
    }
}

//! Everything in this packet that a person can see.
use crate::c1::Refusal;

pub(super) fn sentence(why: Refusal) -> &'static str {
    match why {
        Refusal::BadRange => "That reaches outside the sheet.",
        Refusal::Shape => "The values don't match the shape of the cells.",
        Refusal::BadName => "That name can't be used.",
        Refusal::NameTaken => "That name is already in use.",
        Refusal::NotBlank => "That would push things off the end of the sheet.",
        Refusal::Unknown => "That isn't there any more.",
        Refusal::Limit => "That is more than Gridlet can do at once.",
        Refusal::Waiting => "Some values aren't ready yet.",
        Refusal::Locked => "That has been switched off here.",
        Refusal::ReadOnly => "Nothing here can be changed now.",
        Refusal::BadValue => "That value isn't allowed.",
    }
}
pub(super) const LOCKED_CELLS: &str = "Some of these cells are locked.";
pub(super) const LOCKED_CELL: &str = "This cell is locked.";
pub(super) const LOCKED: &str = "Only buttons and scripts can change this sheet.";
pub(super) const LOOKS_LIKE_A_CELL: &str = "That name can't be used. A name that looks like a cell can be written with a space in it.";

/// Names that a fill continues, for one language: full days, short days, full months, short months.
pub(super) struct Calendar { pub lists: [&'static str; 4] }

/// By the first two letters of the region.
pub(super) fn calendar(region: &str) -> Calendar {
    let lists = match region.get(..2).unwrap_or("en") {
        "de" => ["Montag Dienstag Mittwoch Donnerstag Freitag Samstag Sonntag", "Mo Di Mi Do Fr Sa So",
            "Januar Februar März April Mai Juni Juli August September Oktober November Dezember", "Jan Feb Mär Apr Mai Jun Jul Aug Sep Okt Nov Dez"],
        "es" => ["lunes martes miércoles jueves viernes sábado domingo", "lun mar mié jue vie sáb dom",
            "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre", "ene feb mar abr may jun jul ago sep oct nov dic"],
        "fr" => ["lundi mardi mercredi jeudi vendredi samedi dimanche", "lun mar mer jeu ven sam dim",
            "janvier février mars avril mai juin juillet août septembre octobre novembre décembre", "janv févr mars avr mai juin juil août sept oct nov déc"],
        "it" => ["lunedì martedì mercoledì giovedì venerdì sabato domenica", "lun mar mer gio ven sab dom",
            "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre", "gen feb mar apr mag giu lug ago set ott nov dic"],
        "ja" => ["月曜日 火曜日 水曜日 木曜日 金曜日 土曜日 日曜日", "月 火 水 木 金 土 日",
            "1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月", "1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月"],
        "nl" => ["maandag dinsdag woensdag donderdag vrijdag zaterdag zondag", "ma di wo do vr za zo",
            "januari februari maart april mei juni juli augustus september oktober november december", "jan feb mrt apr mei jun jul aug sep okt nov dec"],
        "pl" => ["poniedziałek wtorek środa czwartek piątek sobota niedziela", "pon wt śr czw pt sob niedz",
            "styczeń luty marzec kwiecień maj czerwiec lipiec sierpień wrzesień październik listopad grudzień", "sty lut mar kwi maj cze lip sie wrz paź lis gru"],
        "pt" => ["segunda-feira terça-feira quarta-feira quinta-feira sexta-feira sábado domingo", "seg ter qua qui sex sáb dom",
            "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro", "jan fev mar abr mai jun jul ago set out nov dez"],
        "sv" => ["måndag tisdag onsdag torsdag fredag lördag söndag", "mån tis ons tors fre lör sön",
            "januari februari mars april maj juni juli augusti september oktober november december", "jan feb mar apr maj jun jul aug sep okt nov dec"],
        _ => ["Monday Tuesday Wednesday Thursday Friday Saturday Sunday", "Mon Tue Wed Thu Fri Sat Sun",
            "January February March April May June July August September October November December", "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"],
    };
    Calendar { lists }
}

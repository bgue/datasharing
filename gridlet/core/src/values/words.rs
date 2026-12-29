//! Every word of packet C that a person can see, so that it can be replaced. Sentences: C2 section 5.
use crate::c1::ProblemCode;

pub(super) fn template(code: ProblemCode) -> &'static str {
    use ProblemCode::*;
    match code {
        Div0 => "Can't divide by zero.",
        NotNumber => "Can't use \"{0}\" as a number.",
        NotYesNo => "\"{0}\" isn't yes or no.",
        NotDate => "\"{0}\" isn't a date.",
        Group => "This is a whole group of cells. Wrap it in something like sum( ).",
        Name => "I don't know the name \"{0}\".",
        Function => "There's no function called \"{0}\".",
        Gone => "This used a cell that has been deleted.",
        None => "Couldn't find \"{0}\".",
        Number => "This number is too big, or can't be worked out.",
        Loop => "This goes round in a circle: {0}.",
        Spill => "There isn't room for the whole answer.",
        Input => "{0} can't work with what it was given.",
        Parse => "I can't read this formula. Look near \"{0}\".",
        Limit => "This takes too long to work out.",
        Stale => "This can't be worked out again here, so it may be out of date.",
    }
}

pub(super) const TRUE: &str = "TRUE";
pub(super) const FALSE: &str = "FALSE";
pub(super) const WAITING: &str = "…";
pub(super) const AM: &str = "AM";
pub(super) const PM: &str = "PM";

/// Month and day names for number formats. Days start at Sunday.
pub(super) struct Names {
    pub months: [&'static str; 12],
    pub short_months: [&'static str; 12],
    /// The form used beside a day of the month, where the language has one.
    pub of_months: Option<[&'static str; 12]>,
    pub days: [&'static str; 7],
    pub short_days: [&'static str; 7],
}

pub(super) fn names(language: &str) -> &'static Names {
    match language {
        "de" => &DE, "es" => &ES, "it" => &IT, "pt" => &PT, "nl" => &NL, "fr" => &FR, "pl" => &PL, "sv" => &SV, "ja" => &JA,
        _ => &EN,
    }
}

static EN: Names = Names {
    months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short_months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    of_months: None,
    days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    short_days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
};
static DE: Names = Names {
    months: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
    short_months: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
    of_months: None,
    days: ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"],
    short_days: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"],
};
static ES: Names = Names {
    months: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
    short_months: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
    of_months: None,
    days: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
    short_days: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
};
static IT: Names = Names {
    months: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
    short_months: ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
    of_months: None,
    days: ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"],
    short_days: ["dom", "lun", "mar", "mer", "gio", "ven", "sab"],
};
static PT: Names = Names {
    months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    short_months: ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
    of_months: None,
    days: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
    short_days: ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"],
};
static NL: Names = Names {
    months: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
    short_months: ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
    of_months: None,
    days: ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"],
    short_days: ["zo", "ma", "di", "wo", "do", "vr", "za"],
};
static FR: Names = Names {
    months: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    short_months: ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"],
    of_months: None,
    days: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
    short_days: ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"],
};
static PL: Names = Names {
    months: ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"],
    short_months: ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"],
    of_months: Some(["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"]),
    days: ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"],
    short_days: ["niedz", "pon", "wt", "śr", "czw", "pt", "sob"],
};
static SV: Names = Names {
    months: ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"],
    short_months: ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
    of_months: None,
    days: ["söndag", "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag"],
    short_days: ["sön", "mån", "tis", "ons", "tors", "fre", "lör"],
};
static JA: Names = Names {
    months: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"],
    short_months: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"],
    of_months: None,
    days: ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"],
    short_days: ["日", "月", "火", "水", "木", "金", "土"],
};

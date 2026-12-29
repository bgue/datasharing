//! Dates are days since 1899-12-30. Only years 1 to 9999 can be shown or taken apart.
use super::region::{region, Order};

const UNIX: i64 = 25_569;
pub(super) const FIRST: f64 = -693_593.0;
pub(super) const LAST: f64 = 2_958_465.0;

/// Days since 1899-12-30 of a day in the proleptic Gregorian calendar (H. Hinnant's method). `m` is 1 to 12.
pub(super) fn serial(y: i64, m: i64, d: i64) -> i64 {
    let y = y - (m <= 2) as i64;
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468 + UNIX
}

fn civil(serial: i64) -> (i64, u32, u32) {
    let z = serial - UNIX + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + (m <= 2) as i64, m, d)
}

pub(super) struct Parts { pub year: i64, pub month: u32, pub day: u32, /** 0 is Sunday. */ pub weekday: u32, pub seconds: u32 }

/// None outside years 1 to 9999. The time is to the nearest second.
pub(super) fn parts(x: f64) -> Option<Parts> {
    if !(FIRST..LAST + 1.0).contains(&x) { return None; }
    let mut day = x.floor() as i64;
    let mut seconds = ((x - x.floor()) * 86_400.0).round() as u32;
    if seconds >= 86_400 {
        if day as f64 >= LAST { seconds = 86_399 } else { day += 1; seconds = 0 }
    }
    let (year, month, dd) = civil(day);
    Some(Parts { year, month, day: dd, weekday: (day + 6).rem_euclid(7) as u32, seconds })
}

/// The region's short form, with the time if there is one.
pub(super) fn short(x: f64, region_name: &str) -> Option<String> {
    let (p, r) = (parts(x)?, region(region_name));
    let (y, m, d, s) = (p.year, p.month, p.day, r.between);
    let mut out = match r.order {
        Order::Mdy => format!("{m}{s}{d}{s}{y}"),
        Order::Dmy => format!("{d}{s}{m}{s}{y}"),
        Order::Ymd => format!("{y}{s}{m:02}{s}{d:02}"),
    };
    if p.seconds != 0 {
        out += &format!(" {}:{:02}", p.seconds / 3600, p.seconds / 60 % 60);
        if p.seconds % 60 != 0 { out += &format!(":{:02}", p.seconds % 60); }
    }
    Some(out)
}

fn digits(s: &str, least: usize, most: usize) -> Option<i64> {
    if s.len() < least || s.len() > most || !s.bytes().all(|b| b.is_ascii_digit()) { return None; }
    s.parse().ok()
}

fn day(s: &str) -> Option<f64> {
    let mut it = s.split('-');
    let (y, m, d) = (digits(it.next()?, 4, 4)?, digits(it.next()?, 1, 2)?, digits(it.next()?, 1, 2)?);
    if it.next().is_some() || y < 1 || !(1..=12).contains(&m) || d < 1 { return None; }
    let n = serial(y, m, d);
    (civil(n) == (y, m as u32, d as u32)).then_some(n as f64)
}

fn time(s: &str) -> Option<f64> {
    let mut it = s.split(':');
    let (h, m) = (digits(it.next()?, 1, 2)?, digits(it.next()?, 2, 2)?);
    let sec = match it.next() { Some(t) => digits(t, 2, 2)?, None => 0 };
    if it.next().is_some() || h > 23 || m > 59 || sec > 59 { return None; }
    Some((h * 3600 + m * 60 + sec) as f64 / 86_400.0)
}

/// `2026-12-28`, `12:30`, or both.
pub(super) fn read(s: &str) -> Option<f64> {
    let mut it = s.split_whitespace();
    let first = it.next()?;
    let second = it.next();
    if it.next().is_some() { return None; }
    match second {
        Some(t) => Some(day(first)? + time(t)?),
        None => day(first).or_else(|| time(first)),
    }
}

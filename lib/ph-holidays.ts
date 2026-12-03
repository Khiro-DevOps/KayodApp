export type PhilippineHolidayCategory = "regular" | "special_non_working";

export interface PhilippineHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  category: PhilippineHolidayCategory;
}

/**
 * Computes fixed + standard DOLE Regular & Special Non-Working Holidays
 * for a given year (Philippines), sorted chronologically.
 */
export function getPhilippineHolidaysForYear(year: number): PhilippineHoliday[] {
  // Last Monday of August (National Heroes Day)
  const aug31 = new Date(Date.UTC(year, 7, 31));
  const augDay = aug31.getUTCDay(); // 0=Sun, 1=Mon
  const diffToMon = (augDay + 6) % 7;
  const heroesDayDate = new Date(Date.UTC(year, 7, 31 - diffToMon));
  const heroesIso = heroesDayDate.toISOString().slice(0, 10);

  // Easter Sunday (Anonymous Gregorian algorithm) for Maundy Thursday / Good Friday / Black Saturday
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=Mar, 4=Apr
  const day = ((h + l - 7 * m + 114) % 31) + 1;

  const easterUtc = new Date(Date.UTC(year, month - 1, day));
  const addDaysIso = (base: Date, delta: number) => {
    const dt = new Date(base.getTime());
    dt.setUTCDate(dt.getUTCDate() + delta);
    return dt.toISOString().slice(0, 10);
  };

  const pad = (n: number) => String(n).padStart(2, "0");

  const holidays: PhilippineHoliday[] = [
    { date: `${year}-01-01`, name: "New Year's Day", category: "regular" },
    { date: `${year}-02-25`, name: "EDSA People Power Anniversary", category: "special_non_working" },
    { date: addDaysIso(easterUtc, -3), name: "Maundy Thursday", category: "regular" },
    { date: addDaysIso(easterUtc, -2), name: "Good Friday", category: "regular" },
    { date: addDaysIso(easterUtc, -1), name: "Black Saturday", category: "special_non_working" },
    { date: `${year}-04-09`, name: "Araw ng Kagitingan", category: "regular" },
    { date: `${year}-05-01`, name: "Labor Day", category: "regular" },
    { date: `${year}-06-12`, name: "Independence Day", category: "regular" },
    { date: `${year}-08-21`, name: "Ninoy Aquino Day", category: "special_non_working" },
    { date: heroesIso, name: "National Heroes Day", category: "regular" },
    { date: `${year}-11-01`, name: "All Saints' Day", category: "special_non_working" },
    { date: `${year}-11-02`, name: "All Souls' Day", category: "special_non_working" },
    { date: `${year}-11-30`, name: "Bonifacio Day", category: "regular" },
    { date: `${year}-12-08`, name: "Feast of the Immaculate Conception", category: "special_non_working" },
    { date: `${year}-12-24`, name: "Christmas Eve", category: "special_non_working" },
    { date: `${year}-12-25`, name: "Christmas Day", category: "regular" },
    { date: `${year}-12-30`, name: "Rizal Day", category: "regular" },
    { date: `${year}-12-31`, name: "Last Day of the Year", category: "special_non_working" },
  ];

  // Ensure proper sorting by YYYY-MM-DD
  void pad;
  return holidays.sort((x, y) => x.date.localeCompare(y.date));
}

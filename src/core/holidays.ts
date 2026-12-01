/**
 * Public holidays, computed algorithmically for any year (no network, always
 * current). Holidays are LOCAL calendar dates, like work days.
 */

export type HolidayRegion = 'none' | 'AT';

export const HOLIDAY_REGIONS: readonly HolidayRegion[] = ['none', 'AT'];

/** Stable ids of the Austrian public holidays (names are translated by the caller). */
export type HolidayId =
  | 'newYear'
  | 'epiphany'
  | 'easterMonday'
  | 'labourDay'
  | 'ascension'
  | 'whitMonday'
  | 'corpusChristi'
  | 'assumption'
  | 'nationalDay'
  | 'allSaints'
  | 'immaculateConception'
  | 'christmas'
  | 'stStephen';

/** Normalises a configured value: only known regions, anything else is "none". */
export function holidayRegion(v: unknown): HolidayRegion {
  return v === 'AT' ? 'AT' : 'none';
}

/**
 * Easter Sunday of a Gregorian year (Anonymous Gregorian / Meeus–Jones–Butcher
 * algorithm). Returns month (1-based) and day.
 */
export function easterSunday(year: number): { month: number; day: number } {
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
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD of a calendar date (handles day overflow, e.g. 35 March → 4 April). */
function isoDate(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * Austrian public holidays of a year (Karfreitag is not a public holiday
 * since 2019), sorted by date.
 */
export function austrianHolidays(year: number): { date: string; id: HolidayId }[] {
  const e = easterSunday(year);
  const easter = (offset: number) => isoDate(year, e.month, e.day + offset);
  const list: { date: string; id: HolidayId }[] = [
    { date: isoDate(year, 1, 1), id: 'newYear' },
    { date: isoDate(year, 1, 6), id: 'epiphany' },
    { date: easter(1), id: 'easterMonday' },
    { date: isoDate(year, 5, 1), id: 'labourDay' },
    { date: easter(39), id: 'ascension' },
    { date: easter(50), id: 'whitMonday' },
    { date: easter(60), id: 'corpusChristi' },
    { date: isoDate(year, 8, 15), id: 'assumption' },
    { date: isoDate(year, 10, 26), id: 'nationalDay' },
    { date: isoDate(year, 11, 1), id: 'allSaints' },
    { date: isoDate(year, 12, 8), id: 'immaculateConception' },
    { date: isoDate(year, 12, 25), id: 'christmas' },
    { date: isoDate(year, 12, 26), id: 'stStephen' },
  ];
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

const cache = new Map<string, Map<string, HolidayId>>();

function holidaysOf(region: HolidayRegion, year: number): Map<string, HolidayId> {
  const key = `${region}:${year}`;
  let m = cache.get(key);
  if (!m) {
    m = new Map(region === 'AT' ? austrianHolidays(year).map((h) => [h.date, h.id]) : []);
    cache.set(key, m);
  }
  return m;
}

/** The holiday on the LOCAL day containing t, if any. */
export function holidayAt(t: number, region: HolidayRegion | undefined): HolidayId | undefined {
  if (!region || region === 'none') {
    return undefined;
  }
  const d = new Date(t);
  const y = d.getFullYear();
  return holidaysOf(region, y).get(`${y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
}

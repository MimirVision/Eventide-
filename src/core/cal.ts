/**
 * Civil calendar maths on plain day numbers (days since 1970-01-01).
 * No Date objects and no time zones here, so nothing can drift by an hour.
 */
export type Day = number;

export interface YMD {
  y: number;
  m: number; // 1..12
  d: number; // 1..31
}

export function toDay(y: number, m: number, d: number): Day {
  // Normalise month overflow so callers can say month 13 or month 0.
  y += Math.floor((m - 1) / 12);
  m = ((((m - 1) % 12) + 12) % 12) + 1;
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromDay(n: Day): YMD {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

/** Weekday with Monday = 0 … Sunday = 6. */
export const dow = (n: Day): number => (((n + 3) % 7) + 7) % 7;

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export const daysInMonth = (y: number, m: number): number => toDay(y, m + 1, 1) - toDay(y, m, 1);

/** Months counted from year 0, handy as a scroll index. */
export const monthIndex = (n: Day): number => {
  const { y, m } = fromDay(n);
  return y * 12 + (m - 1);
};
export const monthStart = (index: number): Day => toDay(Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, 1);

/** Add months, clamping to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(n: Day, months: number): Day {
  const { y, m, d } = fromDay(n);
  const first = toDay(y, m + months, 1);
  const f = fromDay(first);
  return first + Math.min(d, daysInMonth(f.y, f.m)) - 1;
}

export const startOfWeek = (n: Day, first: number): Day => n - ((dow(n) - first + 7) % 7);

export function isoWeek(n: Day): { year: number; week: number } {
  const thursday = n - dow(n) + 3;
  const { y } = fromDay(thursday);
  return { year: y, week: Math.floor((thursday - toDay(y, 1, 1)) / 7) + 1 };
}

/**
 * The number of the week that holds this day. Weeks that start on Monday count the ISO way;
 * where they start on Saturday or Sunday, week 1 is the one with 1 January in it.
 */
export function weekNumber(n: Day, first: number): number {
  if (first === 0) return isoWeek(n).week;
  const start = startOfWeek(n, first);
  return (start - startOfWeek(toDay(fromDay(start + 6).y, 1, 1), first)) / 7 + 1;
}

export const DAY_MS = 86_400_000;

export const isoDate = (n: Day): string => {
  const { y, m, d } = fromDay(n);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export function parseIsoDate(s: string): Day | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? toDay(+m[1], +m[2], +m[3]) : null;
}

/** "19:30", as a time field has it, and back. */
export const isoTime = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export function parseIsoTime(s: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(s);
  return m ? +m[1] * 60 + +m[2] : null;
}

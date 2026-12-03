/**
 * Europe/Rome wall time ↔ UTC instants, with Intl only (no tz library; browser and server).
 * A "day key" is a calendar date `YYYY-MM-DD` in Europe/Rome. Events are stored as UTC instants
 * and converted here at the edges (forms, views, ICS).
 */
export const TZ = "Europe/Rome";

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export type RomeParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

/** Calendar fields of instant `d` in Europe/Rome. */
export function romeParts(d: Date): RomeParts {
  const p: Record<string, number> = {};
  for (const x of partsFmt.formatToParts(d)) if (x.type !== "literal") p[x.type] = Number(x.value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour === 24 ? 0 : p.hour, minute: p.minute, second: p.second };
}

/** Rome UTC offset (ms) at instant `t`. */
function offsetAt(t: number): number {
  const base = Math.floor(t / 1000) * 1000;
  const p = romeParts(new Date(base));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - base;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function keyOf(y: number, m: number, d: number): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** "2026-12-02" → [2026, 12, 2] (no validation). */
export function splitKey(key: string): [number, number, number] {
  const [y, m, d] = key.split("-").map(Number);
  return [y, m, d];
}

const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A real calendar date in `YYYY-MM-DD` form. */
export function isDateKey(s: unknown): s is string {
  if (typeof s !== "string" || !KEY_RE.test(s)) return false;
  const [y, m, d] = splitKey(s);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** `HH:mm`, 00:00–23:59. */
export function isTime(s: unknown): s is string {
  return typeof s === "string" && TIME_RE.test(s);
}

/** Rome calendar date of instant `d`. */
export function romeDateKey(d: Date): string {
  const p = romeParts(d);
  return keyOf(p.year, p.month, p.day);
}

/** Rome wall time `HH:mm` of instant `d`. */
export function romeTime(d: Date): string {
  const p = romeParts(d);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Wall-clock minutes since Rome midnight (10:00 → 600 on DST change days too). */
export function minutesOfRomeDay(d: Date): number {
  const p = romeParts(d);
  return p.hour * 60 + p.minute;
}

/**
 * The UTC instant of Rome wall time `time` on day `key`. A time skipped by the March change
 * (02:00–02:59) moves forward one hour; a repeated October time resolves to one of the two.
 */
export function romeToUtc(key: string, time = "00:00"): Date {
  const [y, m, d] = splitKey(key);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = offsetAt(wall);
  let t = wall - off1;
  const off2 = offsetAt(t);
  if (off2 !== off1) t = wall - off2;
  return new Date(t);
}

/** Calendar arithmetic on day keys (DST-proof). */
export function addDaysKey(key: string, n: number): string {
  const [y, m, d] = splitKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** First day of the month `n` months after the month of `key`. */
export function addMonthsKey(key: string, n: number): string {
  const [y, m] = splitKey(key);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(key: string): number {
  const [y, m, d] = splitKey(key);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function startOfWeekKey(key: string): string {
  return addDaysKey(key, -weekdayIndex(key));
}

export function monthStartKey(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

/** Whole days from `a` to `b` (both day keys). */
export function daysBetweenKeys(a: string, b: string): number {
  const [y1, m1, d1] = splitKey(a);
  const [y2, m2, d2] = splitKey(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** Calendar days in Europe/Rome from instant `from` to `now`, never negative (23:59 → 00:01 is 1 day). */
export function romeDaysSince(from: Date, now: Date): number {
  return Math.max(0, daysBetweenKeys(romeDateKey(from), romeDateKey(now)));
}

/** A local Date with the key's calendar fields, for date-fns label formatting only (timezone-free). */
export function keyToLocalDate(key: string): Date {
  const [y, m, d] = splitKey(key);
  return new Date(y, m - 1, d, 12);
}

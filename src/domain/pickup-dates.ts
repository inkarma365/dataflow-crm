/**
 * Pickup days (pure, client and server): the chips of "Cambia data", the validity of a chosen
 * pickup against the first one Paccofacile offers, and the date labels of UX §12
 * ("mer 9 dic" in lists, "mercoledì 9 dicembre" in sentences). Day keys are Rome `YYYY-MM-DD`.
 */
import { addDaysKey, romeDateKey, splitKey, weekdayIndex } from "./rome-time";
import type { PickupRange } from "./shipping-types";

export type PickupSlot = { date: string; range: PickupRange };

/** Easter Sunday (anonymous Gregorian algorithm), as a day key. */
export function easterKey(year: number): string {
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
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** National holidays (no courier pickups). 4 October is national again from 2026 (L. 151/2025). */
const FIXED_HOLIDAYS = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"];

export function isItalianHoliday(key: string): boolean {
  const [y] = splitKey(key);
  const md = key.slice(5);
  if (FIXED_HOLIDAYS.includes(md)) return true;
  if (md === "10-04" && y >= 2026) return true;
  return key === addDaysKey(easterKey(y), 1); // Pasquetta
}

/** Monday to Friday, holidays excluded. */
export function isWorkingDay(key: string): boolean {
  return weekdayIndex(key) <= 4 && !isItalianHoliday(key);
}

/**
 * "Cambia data" chips: `days` working days starting from the first pickup offered (included),
 * morning and afternoon; on the first day only from its first slot (a PM first slot has no AM).
 */
export function pickupChoices(first: PickupSlot, days = 5): PickupSlot[] {
  const out: PickupSlot[] = [];
  let key = first.date;
  let count = 0;
  for (let guard = 0; count < days && guard < 60; guard++) {
    if (key === first.date || isWorkingDay(key)) {
      if (!(key === first.date && first.range === "PM")) out.push({ date: key, range: "AM" });
      out.push({ date: key, range: "PM" });
      count++;
    }
    key = addDaysKey(key, 1);
  }
  return out;
}

const slotKey = (s: PickupSlot) => `${s.date}${s.range === "PM" ? "1" : "0"}`;

/**
 * A chosen pickup is still bookable when it is not in the past (Rome) and not before the first
 * slot Paccofacile offers now for that service.
 */
export function pickupStillValid(chosen: PickupSlot, first: PickupSlot | null, now: Date): boolean {
  if (chosen.date < romeDateKey(now)) return false;
  if (!first) return true;
  return slotKey(chosen) >= slotKey(first);
}

/** The stored pickup day is today or past: before paying, check it again with a fresh quote. */
export function pickupNeedsCheck(pickupDate: string | null, now: Date): boolean {
  return !pickupDate || pickupDate <= romeDateKey(now);
}

const at = (key: string) => {
  const [y, m, d] = splitKey(key);
  return new Date(Date.UTC(y, m - 1, d, 12));
};
const shortFmt = new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const longFmt = new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

/** "mer 9 dic" (lists, chips). */
export function shortDay(key: string): string {
  return shortFmt.format(at(key)).replace(/\./g, "").replace(",", "");
}

/** "mercoledì 9 dicembre" (sentences). */
export function longDay(key: string): string {
  return longFmt.format(at(key)).replace(",", "");
}

/** Time slot in a sentence: "in mattinata" / "nel pomeriggio". */
export const RANGE_IN_SENTENCE: Record<PickupRange, string> = { AM: "in mattinata", PM: "nel pomeriggio" };

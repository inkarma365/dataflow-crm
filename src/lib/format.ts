const TZ = "Europe/Rome";
const dateFmt = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

/** dd/MM/yyyy in Europe/Rome. */
export function formatDate(d: Date | string): string {
  return dateFmt.format(new Date(d));
}

/** HH:mm in Europe/Rome. */
export function formatTime(d: Date | string): string {
  return timeFmt.format(new Date(d));
}

/** "02/12/2026 alle 10:00" (Europe/Rome), for sentences. */
export function formatWhen(d: Date | string): string {
  return `${formatDate(d)} alle ${formatTime(d)}`;
}

/** dd/MM/yyyy HH:mm in Europe/Rome. */
export function formatDateTime(d: Date | string): string {
  const x = new Date(d);
  return `${dateFmt.format(x)} ${timeFmt.format(x)}`;
}

// useGrouping "always": it-IT's ICU data only groups from 10.000 up (minimumGroupingDigits 2),
// which would print "1250,50 €". Engines without Intl.NumberFormat v3 read it as `true`.
const euroFmt = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });

/** Amount in cents → "1.234,50 €" (it-IT, thousands always grouped). */
export function formatEuro(cents: number): string {
  return euroFmt.format(cents / 100);
}

/** Whole days elapsed from `from` to `now` (never negative). */
export function daysSince(from: Date | string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / 86_400_000));
}

/** "Mario Rossi" → "MR" (avatar fallback). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

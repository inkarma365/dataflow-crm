/**
 * Pure rules of the shipments list (UX §5.6): expected delivery, which tab a shipment belongs to,
 * the chores shown on "Oggi", the day groups and the monthly CSV.
 */
import { isWorkingDay } from "./pickup-dates";
import { addDaysKey, daysBetweenKeys, isDateKey, romeDateKey, startOfWeekKey } from "./rome-time";
import { displayStatus, type DisplayStatus } from "./shipping";
import type { ShipmentDirection, ShipmentStatus } from "./shipping-types";

export const SHIPMENT_TABS = ["da-fare", "in-viaggio", "problemi", "tutte"] as const;
export type ShipmentTab = (typeof SHIPMENT_TABS)[number];
export const SHIPMENT_TAB_LABELS: Record<ShipmentTab, string> = {
  "da-fare": "Da fare",
  "in-viaggio": "In viaggio",
  problemi: "Problemi",
  tutte: "Tutte",
};

export const parseShipmentTab = (v: unknown): ShipmentTab => SHIPMENT_TABS.find((t) => t === v) ?? "da-fare";

/** Paid for this long without a label: something to check. */
export const LABEL_LATE_MS = 30 * 60_000;
/** Working days past the expected delivery before a shipment in transit counts as a problem. */
export const DELIVERY_GRACE_DAYS = 2;

export function addWorkingDays(key: string, n: number): string {
  let day = key;
  for (let left = n, guard = 0; left > 0 && guard < 90; guard++) {
    day = addDaysKey(day, 1);
    if (isWorkingDay(day)) left--;
  }
  return day;
}

/**
 * Expected delivery day, from the chosen service as quoted (`delivery_date` of Paccofacile) and the
 * pickup actually booked: pickup + delivery working days, else the quoted first delivery day.
 */
export function expectedDelivery(pickupDate: string | null, quoteSnapshot: unknown): string | null {
  const quoted = (quoteSnapshot as { delivery_date?: { delivery_days?: unknown; first_delivery_date?: unknown } } | null)?.delivery_date;
  if (!quoted) return null;
  const days = Number(quoted.delivery_days);
  if (pickupDate && quoted.delivery_days != null && Number.isInteger(days) && days >= 0 && days <= 30) return addWorkingDays(pickupDate, days);
  return isDateKey(quoted.first_delivery_date) ? quoted.first_delivery_date : null;
}

export type ListedShipment = {
  direction: ShipmentDirection;
  status: ShipmentStatus;
  pickupDate: string | null;
  trackingNumbers: string[];
  quoteSnapshot: unknown;
  purchasedAt: Date | null;
  printerRequired: boolean;
  customerLabelSentAt: Date | null;
};

export type ShipmentFlags = {
  display: DisplayStatus;
  /** Why it is in "Da fare", or null. */
  todo: string | null;
  inTransit: boolean;
  /** Why it is in "Problemi", or null. */
  problem: string | null;
  expected: string | null;
  /** "Consegna prevista ieri" for a parcel in transit past its day. */
  late: string | null;
};

export function shipmentFlags(s: ListedShipment, now: Date, jobClosed = false): ShipmentFlags {
  const today = romeDateKey(now);
  const tomorrow = addDaysKey(today, 1);
  const display = displayStatus(s, now);
  const inTransit = display === "in_transito";
  const expected = expectedDelivery(s.pickupDate, s.quoteSnapshot);
  const daysLate = inTransit && expected && expected < today ? daysBetweenKeys(expected, today) : 0;
  const late = daysLate === 0 ? null : daysLate === 1 ? "Consegna prevista ieri" : `Consegna prevista ${daysLate} giorni fa`;

  const courierAtLab =
    s.direction === "ritorno" && (display === "pagata" || display === "etichetta_pronta")
      ? s.pickupDate === today
        ? "Corriere in laboratorio oggi"
        : s.pickupDate === tomorrow
          ? "Corriere in laboratorio domani"
          : null
      : null;
  let todo: string | null = null;
  if (display === "bozza") todo = jobClosed ? null : "Richiesta da completare";
  else if (display === "creata") todo = jobClosed ? null : "Da pagare";
  else if (courierAtLab) todo = courierAtLab;
  else if (display === "etichetta_pronta" && s.direction === "ritorno") todo = "Etichetta da stampare";
  else if (display === "etichetta_pronta" && s.printerRequired && !s.customerLabelSentAt) todo = "Etichetta da inviare al cliente";

  let problem: string | null = null;
  if (display === "errore") problem = "Da controllare su Paccofacile";
  else if (display === "pagata" && s.purchasedAt && now.getTime() - s.purchasedAt.getTime() > LABEL_LATE_MS) problem = "Etichetta non ancora arrivata";
  else if (inTransit && expected && today >= addWorkingDays(expected, DELIVERY_GRACE_DAYS)) problem = "Consegna in ritardo";

  return { display, todo, inTransit, problem, expected, late };
}

export const CHORE_PRINT = "Etichetta da stampare";
export const CHORE_COURIER = "Corriere in laboratorio oggi";
export const CHORE_CHECK = "Spedizione da controllare";

/** What a shipment asks of the lab today (the "Oggi" rows), most urgent first. */
export function shipmentChores(s: ListedShipment, now: Date): string[] {
  const f = shipmentFlags(s, now);
  const out: string[] = [];
  if (f.todo === CHORE_COURIER) out.push(CHORE_COURIER);
  if (s.direction === "ritorno" && f.display === "etichetta_pronta") out.push(CHORE_PRINT);
  if (f.problem) out.push(CHORE_CHECK);
  return out;
}

export type DayGroup = "Oggi" | "Domani" | "Questa settimana" | "Più avanti" | "Senza data";

/** Group of "Da fare" by pickup day (a past day is still something for today). */
export function dayGroup(pickupDate: string | null, now: Date): DayGroup {
  if (!pickupDate) return "Senza data";
  const today = romeDateKey(now);
  if (pickupDate <= today) return "Oggi";
  if (pickupDate === addDaysKey(today, 1)) return "Domani";
  return pickupDate <= addDaysKey(startOfWeekKey(today), 6) ? "Questa settimana" : "Più avanti";
}

/** "2026-12", or null when it is not a month. */
export function parseMonth(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null;
}

export type CsvShipment = {
  /** Purchase date, already formatted (Europe/Rome). */
  date: string;
  jobCode: string;
  direction: string;
  carrier: string | null;
  pfShipmentId: number | null;
  costCents: number | null;
  customerPriceCents: number;
  status: string;
};

export const CSV_HEADER = ["Data", "Pratica", "Direzione", "Corriere", "ID Paccofacile", "Costo", "Prezzo al cliente", "Margine", "Stato"];

const csvAmount = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","));

/** Text cell: quoted when needed; a leading formula character is disarmed (the carrier name comes from the API). */
function csvText(v: string): string {
  const safe = /^[=+\-@\t]/.test(v) ? `'${v}` : v;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The month's shipments for the check against the Paccofacile invoice: `;` and decimal commas (Italian Excel). */
export function shipmentsCsv(rows: CsvShipment[]): string {
  const lines = rows.map((r) =>
    [
      r.date,
      csvText(r.jobCode),
      csvText(r.direction),
      csvText(r.carrier ?? ""),
      r.pfShipmentId === null ? "" : String(r.pfShipmentId),
      csvAmount(r.costCents),
      csvAmount(r.customerPriceCents),
      csvAmount(r.costCents === null ? null : r.customerPriceCents - r.costCents),
      csvText(r.status),
    ].join(";"),
  );
  return [CSV_HEADER.join(";"), ...lines].join("\r\n") + "\r\n";
}

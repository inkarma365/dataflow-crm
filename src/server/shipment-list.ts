/**
 * The global shipments list (/spedizioni) and its monthly costs. One joined query per view (no
 * per-row reads). Costs and margins are internal: operator pages only.
 */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, shipment } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { addMonthsKey, romeDateKey, romeToUtc, splitKey } from "@/domain/rome-time";
import {
  dayGroup,
  shipmentChores,
  shipmentFlags,
  shipmentsCsv,
  type DayGroup,
  type ShipmentTab,
} from "@/domain/shipment-list";
import { DIRECTION_LABELS, SHIPMENT_STATUSES, type DisplayStatus, type ShipmentDirection } from "@/domain/shipping";
import type { PickupRange, ShippingEnvironment } from "@/domain/shipping-types";
import { isTerminal } from "@/domain/status";
import { trackingUrl } from "@/domain/tracking-links";

export const SHIPMENT_PAGE_SIZE = 30;
const AVERAGE_SAMPLES = 10;

export type ShipmentListRow = {
  id: string;
  jobId: string;
  code: string;
  workspace: Workspace;
  customer: string;
  direction: ShipmentDirection;
  display: DisplayStatus;
  environment: ShippingEnvironment;
  carrier: string | null;
  pickupDate: string | null;
  pickupRange: PickupRange | null;
  trackingNumbers: string[];
  trackingUrl: string | null;
  costCents: number | null;
  customerPriceCents: number;
  /** Why it is listed in this tab ("Etichetta da stampare", "Consegna in ritardo"). */
  reason: string | null;
  /** "Consegna prevista ieri". */
  late: string | null;
  expected: string | null;
  /** Day group of "Da fare", else null. */
  group: DayGroup | null;
  /** The label PDF to print (returns). */
  printUrl: string | null;
};

export type ShipmentList = {
  rows: ShipmentListRow[];
  counts: Record<Exclude<ShipmentTab, "tutte">, number>;
  /** Of "Tutte" only. */
  page: number;
  pages: number;
};

const COLUMNS = {
  s: shipment,
  code: job.code,
  workspace: job.workspace,
  jobStatus: job.status,
  kind: customer.kind,
  name: customer.name,
  companyName: customer.companyName,
};

function joined(db: Db) {
  return db.select(COLUMNS).from(shipment).innerJoin(job, eq(job.id, shipment.jobId)).innerJoin(customer, eq(customer.id, job.customerId));
}
type Joined = ReturnType<ReturnType<typeof joined>["all"]>[number];

const customerLabel = (r: Joined) => (r.kind === "azienda" && r.companyName ? r.companyName : r.name);

function toRow(r: Joined, now: Date, tab: ShipmentTab): ShipmentListRow {
  const f = shipmentFlags(r.s, now, isTerminal(r.jobStatus));
  const hasLabel = r.s.labelFiles.length > 0 && !r.s.labelPurgedAt;
  return {
    id: r.s.id,
    jobId: r.s.jobId,
    code: r.code,
    workspace: r.workspace,
    customer: customerLabel(r),
    direction: r.s.direction,
    display: f.display,
    environment: r.s.environment,
    carrier: r.s.carrier,
    pickupDate: r.s.pickupDate,
    pickupRange: r.s.pickupRange,
    trackingNumbers: r.s.trackingNumbers,
    trackingUrl: trackingUrl(r.s.carrier, r.s.trackingNumbers[0]),
    costCents: r.s.costCents,
    customerPriceCents: r.s.customerPriceCents,
    reason: tab === "problemi" ? f.problem : tab === "in-viaggio" ? null : (f.problem ?? f.todo),
    late: f.late,
    expected: f.expected,
    group: tab === "da-fare" ? dayGroup(r.s.pickupDate, now) : null,
    printUrl: r.s.direction === "ritorno" && f.display === "etichetta_pronta" && hasLabel ? `/api/spedizioni/${r.s.id}/etichetta` : null,
  };
}

const compact = (v: string) => v.toLowerCase().replace(/\s+/g, "");

function matches(r: Joined, q: string): boolean {
  const text = [r.code, r.name, r.companyName ?? "", r.s.carrier ?? ""].join(" ").toLowerCase();
  return text.includes(q.toLowerCase()) || r.s.trackingNumbers.some((n) => compact(n).includes(compact(q)));
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** SQL twin of `matches`, for the paginated "Tutte". */
function searchCondition(q: string): SQL {
  const like = (col: SQL, term: string) => sql`${col} like ${`%${escapeLike(term)}%`} escape '\\'`;
  return or(
    like(sql`${job.code}`, q),
    like(sql`${customer.name}`, q),
    like(sql`${customer.companyName}`, q),
    like(sql`${shipment.carrier}`, q),
    sql`exists (select 1 from json_each(${shipment.trackingNumbers}) as t where t.value like ${`%${escapeLike(q.replace(/\s+/g, ""))}%`} escape '\\')`,
  )!;
}

const byDay = (a: string | null, b: string | null) => (a ?? "9999").localeCompare(b ?? "9999");

/**
 * The rows of a tab and the counts of the three working tabs. "Da fare" by pickup day, "In viaggio"
 * by expected delivery, "Problemi" oldest first, "Tutte" newest first and paginated.
 */
export function listShipments(db: Db, input: { tab: ShipmentTab; q?: string; page?: number }, now: Date): ShipmentList {
  const q = (input.q ?? "").trim().slice(0, 100);
  // consegnata and annullata never belong to a working tab: few rows, classified here
  const open = joined(db)
    .where(notInArray(shipment.status, ["consegnata", "annullata"]))
    .orderBy(asc(shipment.createdAt))
    .all()
    .filter((r) => !q || matches(r, q))
    .map((r) => ({ r, f: shipmentFlags(r.s, now, isTerminal(r.jobStatus)) }));
  const todo = open.filter((x) => x.f.todo).sort((a, b) => byDay(a.r.s.pickupDate, b.r.s.pickupDate));
  const transit = open.filter((x) => x.f.inTransit).sort((a, b) => byDay(a.f.expected, b.f.expected));
  const problems = open.filter((x) => x.f.problem).sort((a, b) => a.r.s.updatedAt.getTime() - b.r.s.updatedAt.getTime());
  const counts = { "da-fare": todo.length, "in-viaggio": transit.length, problemi: problems.length };

  if (input.tab !== "tutte") {
    const picked = input.tab === "da-fare" ? todo : input.tab === "in-viaggio" ? transit : problems;
    return { rows: picked.map((x) => toRow(x.r, now, input.tab)), counts, page: 1, pages: 1 };
  }
  const where = q ? searchCondition(q) : undefined;
  const total = db
    .select({ n: count() })
    .from(shipment)
    .innerJoin(job, eq(job.id, shipment.jobId))
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(where)
    .get()!.n;
  const pages = Math.max(1, Math.ceil(total / SHIPMENT_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(input.page ?? 1) || 1));
  const rows = joined(db)
    .where(where)
    .orderBy(desc(shipment.createdAt), desc(sql`${shipment}.rowid`))
    .limit(SHIPMENT_PAGE_SIZE)
    .offset((page - 1) * SHIPMENT_PAGE_SIZE)
    .all()
    .map((r) => toRow(r, now, "tutte"));
  return { rows, counts, page, pages };
}

export function hasShipments(db: Db): boolean {
  return !!db.select({ id: shipment.id }).from(shipment).limit(1).get();
}

/** Purchases of the Rome month `YYYY-MM` in one environment. */
function boughtIn(month: string, environment: ShippingEnvironment): SQL {
  const first = `${month}-01`;
  return and(
    eq(shipment.environment, environment),
    gte(shipment.purchasedAt, romeToUtc(first)),
    lt(shipment.purchasedAt, romeToUtc(addMonthsKey(first, 1))),
  )!;
}

export type MonthSummary = {
  count: number;
  costCents: number;
  chargedCents: number;
  marginCents: number;
  /** Bought and then cancelled: out of the totals, listed in the CSV (a refund to check). */
  cancelled: { count: number; costCents: number };
};

export function monthSummary(db: Db, month: string, environment: ShippingEnvironment): MonthSummary {
  const rows = db
    .select({ status: shipment.status, cost: shipment.costCents, price: shipment.customerPriceCents })
    .from(shipment)
    .where(boughtIn(month, environment))
    .all();
  const out: MonthSummary = { count: 0, costCents: 0, chargedCents: 0, marginCents: 0, cancelled: { count: 0, costCents: 0 } };
  for (const r of rows) {
    if (r.status === "annullata") {
      out.cancelled.count++;
      out.cancelled.costCents += r.cost ?? 0;
      continue;
    }
    out.count++;
    out.costCents += r.cost ?? 0;
    out.chargedCents += r.price;
  }
  out.marginCents = out.chargedCents - out.costCents;
  return out;
}

/** Mean of the last real costs, for "Credito basso" and "Basta per circa N spedizioni". */
export function averageCost(db: Db, environment: ShippingEnvironment): { cents: number; samples: number } | null {
  const rows = db
    .select({ cost: shipment.costCents })
    .from(shipment)
    .where(and(eq(shipment.environment, environment), isNotNull(shipment.purchasedAt), isNotNull(shipment.costCents), ne(shipment.status, "annullata")))
    .orderBy(desc(shipment.purchasedAt))
    .limit(AVERAGE_SAMPLES)
    .all();
  if (rows.length === 0) return null;
  return { cents: Math.round(rows.reduce((sum, r) => sum + r.cost!, 0) / rows.length), samples: rows.length };
}

const csvDate = (d: Date) => {
  const [y, m, day] = splitKey(romeDateKey(d));
  return `${String(day).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};

export function monthCsv(db: Db, month: string, environment: ShippingEnvironment): string {
  const rows = db
    .select({ s: shipment, code: job.code })
    .from(shipment)
    .innerJoin(job, eq(job.id, shipment.jobId))
    .where(boughtIn(month, environment))
    .orderBy(asc(shipment.purchasedAt))
    .all();
  return shipmentsCsv(
    rows.map(({ s, code }) => ({
      date: csvDate(s.purchasedAt!),
      jobCode: code,
      direction: DIRECTION_LABELS[s.direction],
      carrier: s.carrier,
      pfShipmentId: s.pfShipmentId,
      costCents: s.costCents,
      customerPriceCents: s.customerPriceCents,
      status: SHIPMENT_STATUSES[s.status].label,
    })),
  );
}

/** Today's lab chores on shipments, per job (the "Oggi" list). */
export function shipmentChoresByJob(db: Db, jobIds: string[], now: Date): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (jobIds.length === 0) return out;
  const rows = db
    .select()
    .from(shipment)
    .where(and(inArray(shipment.jobId, jobIds), inArray(shipment.status, ["pagata", "etichetta_pronta", "errore"])))
    .all();
  for (const s of rows) {
    const chores = shipmentChores(s, now);
    if (chores.length) out.set(s.jobId, [...new Set([...(out.get(s.jobId) ?? []), ...chores])]);
  }
  return out;
}

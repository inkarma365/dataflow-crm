import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, event, eventAssignee, job, user } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { EVENT_KINDS, eventWhenLabel, type EventKind } from "@/domain/calendar";
import { buildIcs } from "@/domain/ics";
import { addDaysKey, isDateKey, isTime, romeDateKey, romeToUtc } from "@/domain/rome-time";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fireNotify } from "@/server/jobs";

/** Calendar event as the views, the job page and the ICS feed use it. */
export type CalendarEvent = {
  id: string;
  title: string;
  kind: EventKind;
  startsAt: Date;
  /** Exclusive end; for all-day events the Rome midnight after the last day. */
  endsAt: Date | null;
  allDay: boolean;
  /** null = both workspaces. */
  workspace: Workspace | null;
  /** `customer`: display name for the CRM views (never put in the ICS feed). */
  job: { id: string; code: string; customer: string } | null;
  assignees: { id: string; name: string }[];
  createdById: string;
};
/** Name used by the brief. */
export type EventWithJob = CalendarEvent;

export const EVENT_NOT_FOUND = "Appuntamento non trovato";
const TITLE_MAX = 120;

const timeField = z.string({ error: "Ora non valida" }).refine(isTime, "Ora non valida");

/**
 * Dialog input: Rome wall time. Timed events have start and end on `date`; all-day events take
 * the whole Rome day (date-only semantics, end = the next Rome midnight).
 */
export const eventInput = z
  .object({
    title: z
      .string({ error: "Scrivi un titolo" })
      .trim()
      .min(1, "Scrivi un titolo")
      .max(TITLE_MAX, `Titolo: al massimo ${TITLE_MAX} caratteri`),
    kind: z.enum(EVENT_KINDS, { error: "Tipo di appuntamento non valido" }),
    allDay: z.boolean({ error: "Richiesta non valida" }),
    date: z
      .string({ error: "Data non valida" })
      .refine((d) => isDateKey(d) && d >= "2000-01-01" && d <= "2099-12-31", "Data non valida"),
    startTime: timeField.optional(),
    endTime: timeField.optional(),
    workspace: z.enum(["rd", "re"], { error: "Workspace non valido" }).nullable(),
    jobId: z.string().min(1).max(100).nullable(),
    assigneeIds: z
      .array(z.string().min(1).max(100), { error: "Scegli almeno una persona" })
      .min(1, "Scegli almeno una persona")
      .max(20, "Troppe persone"),
  })
  .superRefine((v, ctx) => {
    if (v.allDay) return;
    if (!v.startTime) ctx.addIssue({ code: "custom", path: ["startTime"], message: "Indica l'ora di inizio" });
    if (!v.endTime) ctx.addIssue({ code: "custom", path: ["endTime"], message: "Indica l'ora di fine" });
    if (v.startTime && v.endTime && romeToUtc(v.date, v.endTime) <= romeToUtc(v.date, v.startTime)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "L'ora di fine deve essere dopo l'inizio" });
    }
  });
export type EventInput = z.input<typeof eventInput>;

/** A transaction exposes the same query API as Db (sync driver). */
function asDb(tx: unknown): Db {
  return tx as Db;
}

function instants(v: z.output<typeof eventInput>): { startsAt: Date; endsAt: Date } {
  if (v.allDay) return { startsAt: romeToUtc(v.date), endsAt: romeToUtc(addDaysKey(v.date, 1)) };
  return { startsAt: romeToUtc(v.date, v.startTime), endsAt: romeToUtc(v.date, v.endTime) };
}

function assertAssignees(tx: Db, ids: string[]) {
  const ok = tx
    .select({ id: user.id })
    .from(user)
    .where(and(inArray(user.id, ids), sql`coalesce(${user.banned}, 0) = 0`))
    .all();
  if (ok.length !== ids.length) throw new UserError("Persona non trovata o disattivata");
}

function jobWorkspace(tx: Db, jobId: string): Workspace {
  const j = tx.select({ workspace: job.workspace }).from(job).where(eq(job.id, jobId)).get();
  if (!j) throw new UserError("Pratica non trovata");
  return j.workspace;
}

const baseSelect = (db: Db) =>
  db
    .select({
      event,
      jobCode: job.code,
      custKind: customer.kind,
      custName: customer.name,
      custCompany: customer.companyName,
    })
    .from(event)
    .leftJoin(job, eq(job.id, event.jobId))
    .leftJoin(customer, eq(customer.id, job.customerId));

type BaseRow = Awaited<ReturnType<ReturnType<typeof baseSelect>["all"]>>[number];

function hydrate(db: Db, rows: BaseRow[]): CalendarEvent[] {
  const ids = rows.map((r) => r.event.id);
  const people = ids.length
    ? db
        .select({ eventId: eventAssignee.eventId, id: user.id, name: user.name })
        .from(eventAssignee)
        .innerJoin(user, eq(user.id, eventAssignee.userId))
        .where(inArray(eventAssignee.eventId, ids))
        .orderBy(asc(user.name))
        .all()
    : [];
  return rows.map(({ event: e, jobCode, custKind, custName, custCompany }) => ({
    id: e.id,
    title: e.title,
    kind: e.kind,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    allDay: e.allDay,
    workspace: e.workspace,
    job:
      e.jobId && jobCode
        ? { id: e.jobId, code: jobCode, customer: (custKind === "azienda" && custCompany) || custName || "" }
        : null,
    assignees: people.filter((p) => p.eventId === e.id).map((p) => ({ id: p.id, name: p.name })),
    createdById: e.createdById,
  }));
}

export function getEvent(db: Db, id: string): CalendarEvent | null {
  const row = baseSelect(db).where(eq(event.id, id)).get();
  return row ? hydrate(db, [row])[0] : null;
}

function notifyUrl(e: CalendarEvent): string {
  return e.job ? `/pratiche/${e.job.id}` : `/calendario?d=${romeDateKey(e.startsAt)}`;
}

function notifyBody(e: CalendarEvent): string {
  return `${eventWhenLabel(e)}${e.job ? ` · ${e.job.code}` : ""}`;
}

/** Creates the event; assignees other than the creator get "Nuovo appuntamento · <titolo>". */
export function createEvent(db: Db, raw: EventInput, byUserId: string, deps: Deps): CalendarEvent {
  const v = eventInput.parse(raw);
  const assigneeIds = [...new Set(v.assigneeIds)];
  const id = crypto.randomUUID();
  db.transaction((txn) => {
    const tx = asDb(txn);
    const workspace = v.jobId ? jobWorkspace(tx, v.jobId) : v.workspace;
    assertAssignees(tx, assigneeIds);
    tx.insert(event)
      .values({ id, title: v.title, kind: v.kind, ...instants(v), allDay: v.allDay, workspace, jobId: v.jobId, createdById: byUserId })
      .run();
    tx.insert(eventAssignee).values(assigneeIds.map((userId) => ({ eventId: id, userId }))).run();
  });
  const created = getEvent(db, id)!;
  fireNotify(deps, {
    userIds: assigneeIds.filter((u) => u !== byUserId),
    title: `Nuovo appuntamento · ${created.title}`,
    body: notifyBody(created),
    url: notifyUrl(created),
  });
  return created;
}

/**
 * Updates an event. The job link never changes (a job event keeps the job's workspace). Notifies,
 * never the editor: newly assigned people ("Nuovo appuntamento"), and on a time change the people
 * who were already assigned ("Appuntamento spostato").
 */
export function updateEvent(db: Db, id: string, raw: EventInput, byUserId: string, deps: Deps): CalendarEvent {
  const v = eventInput.parse(raw);
  const assigneeIds = [...new Set(v.assigneeIds)];
  const { before, oldIds } = db.transaction((txn) => {
    const tx = asDb(txn);
    const prev = tx.select().from(event).where(eq(event.id, id)).get();
    if (!prev) throw new UserError(EVENT_NOT_FOUND);
    const prevIds = tx
      .select({ userId: eventAssignee.userId })
      .from(eventAssignee)
      .where(eq(eventAssignee.eventId, id))
      .all()
      .map((r) => r.userId);
    const added = assigneeIds.filter((u) => !prevIds.includes(u));
    if (added.length) assertAssignees(tx, added);
    const workspace = prev.jobId ? jobWorkspace(tx, prev.jobId) : v.workspace;
    tx.update(event)
      .set({ title: v.title, kind: v.kind, ...instants(v), allDay: v.allDay, workspace })
      .where(eq(event.id, id))
      .run();
    tx.delete(eventAssignee).where(eq(eventAssignee.eventId, id)).run();
    tx.insert(eventAssignee).values(assigneeIds.map((userId) => ({ eventId: id, userId }))).run();
    return { before: prev, oldIds: prevIds };
  });
  const updated = getEvent(db, id)!;
  const added = assigneeIds.filter((u) => !oldIds.includes(u) && u !== byUserId);
  fireNotify(deps, {
    userIds: added,
    title: `Nuovo appuntamento · ${updated.title}`,
    body: notifyBody(updated),
    url: notifyUrl(updated),
  });
  const moved =
    before.allDay !== updated.allDay ||
    before.startsAt.getTime() !== updated.startsAt.getTime() ||
    (before.endsAt?.getTime() ?? null) !== (updated.endsAt?.getTime() ?? null);
  if (moved) {
    fireNotify(deps, {
      userIds: assigneeIds.filter((u) => oldIds.includes(u) && u !== byUserId),
      title: `Appuntamento spostato · ${updated.title}`,
      body: notifyBody(updated),
      url: notifyUrl(updated),
    });
  }
  return updated;
}

/** Deletes the event; returns what to revalidate. */
export function deleteEvent(db: Db, id: string): { jobId: string | null; date: string } {
  return db.transaction((txn) => {
    const tx = asDb(txn);
    const prev = tx.select().from(event).where(eq(event.id, id)).get();
    if (!prev) throw new UserError(EVENT_NOT_FOUND);
    tx.delete(eventAssignee).where(eq(eventAssignee.eventId, id)).run();
    tx.delete(event).where(eq(event.id, id)).run();
    return { jobId: prev.jobId, date: romeDateKey(prev.startsAt) };
  });
}

/**
 * Events overlapping [from, to), ordered by start. Without filters: every workspace, including
 * events without one. `workspace`: that workspace plus events without one (they belong to both).
 * `userId`: only events assigned to that user.
 */
export function listEvents(
  db: Db,
  f: { from: Date; to: Date; workspace?: Workspace; userId?: string },
): CalendarEvent[] {
  const conds = [
    lt(event.startsAt, f.to),
    or(gt(event.endsAt, f.from), and(isNull(event.endsAt), gte(event.startsAt, f.from))),
  ];
  if (f.workspace) conds.push(or(isNull(event.workspace), eq(event.workspace, f.workspace)));
  if (f.userId) {
    conds.push(
      sql`exists (select 1 from ${eventAssignee} where ${eventAssignee.eventId} = ${event.id} and ${eventAssignee.userId} = ${f.userId})`,
    );
  }
  const rows = baseSelect(db)
    .where(and(...conds))
    .orderBy(asc(event.startsAt), asc(event.id))
    .all();
  return hydrate(db, rows);
}

/** All events of a job, by start (job page card). */
export function listJobEvents(db: Db, jobId: string): CalendarEvent[] {
  return hydrate(db, baseSelect(db).where(eq(event.jobId, jobId)).orderBy(asc(event.startsAt), asc(event.id)).all());
}

export type NextJobEvent = { id: string; kind: EventKind; startsAt: Date; allDay: boolean };
const DUE_KINDS = ["consegna", "ritiro", "scadenza"] as const;

/**
 * The next consegna / ritiro / scadenza of each job (Task 15b "scadenza della pratica"). Events
 * of today's Rome day count even when already over (a deadline at 10:00 is still "oggi" at 15:00);
 * earlier days do not. Jobs without one are absent from the map.
 */
export function nextEventByJob(db: Db, jobIds: string[], now: Date): Map<string, NextJobEvent> {
  const out = new Map<string, NextJobEvent>();
  if (jobIds.length === 0) return out;
  const todayStart = romeToUtc(romeDateKey(now));
  const rows = db
    .select({ id: event.id, jobId: event.jobId, kind: event.kind, startsAt: event.startsAt, allDay: event.allDay })
    .from(event)
    .where(
      and(
        inArray(event.jobId, [...new Set(jobIds)]),
        inArray(event.kind, [...DUE_KINDS]),
        or(gte(event.startsAt, todayStart), gt(event.endsAt, now)),
      ),
    )
    .orderBy(asc(event.startsAt), asc(event.id))
    .all();
  for (const r of rows) {
    if (r.jobId && !out.has(r.jobId)) out.set(r.jobId, { id: r.id, kind: r.kind, startsAt: r.startsAt, allDay: r.allDay });
  }
  return out;
}

// --- ICS feed ---

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const newToken = () => randomBytes(32).toString("base64url");

/** The user's ICS token, created on first use (profile page). */
export function ensureIcalToken(db: Db, userId: string): string {
  const u = db.select({ token: user.icalToken }).from(user).where(eq(user.id, userId)).get();
  if (!u) throw new UserError("Utente non trovato");
  if (u.token) return u.token;
  return regenerateIcalToken(db, userId);
}

/** New token: subscriptions with the old link stop working. */
export function regenerateIcalToken(db: Db, userId: string): string {
  const token = newToken();
  const r = db.update(user).set({ icalToken: token }).where(eq(user.id, userId)).returning({ id: user.id }).get();
  if (!r) throw new UserError("Utente non trovato");
  return token;
}

/** Subscription URL for a token. */
export function icsFeedUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/calendar/${token}`;
}

export const FEED_PAST_DAYS = 30;
export const FEED_FUTURE_DAYS = 180;

const FEED_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

/**
 * GET /api/calendar/<token>[.ics]: the token is the only authorization (exact match on
 * `user.icalToken`; unknown or banned → 404). Events assigned to the user from −30 to +180 days.
 */
export function calendarFeedResponse(db: Db, rawToken: string, deps: Pick<Deps, "now" | "baseUrl">): Response {
  const token = rawToken.endsWith(".ics") ? rawToken.slice(0, -4) : rawToken;
  const notFound = () =>
    new Response("Calendario non trovato", { status: 404, headers: { ...FEED_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
  if (!TOKEN_RE.test(token)) return notFound();
  const u = db
    .select({ id: user.id, name: user.name, banned: user.banned })
    .from(user)
    .where(eq(user.icalToken, token))
    .get();
  if (!u || u.banned) return notFound();
  const now = deps.now();
  const today = romeDateKey(now);
  const events = listEvents(db, {
    from: romeToUtc(addDaysKey(today, -FEED_PAST_DAYS)),
    to: romeToUtc(addDaysKey(today, FEED_FUTURE_DAYS + 1)),
    userId: u.id,
  });
  const body = buildIcs(
    events.map((e) => ({ ...e, job: e.job ? { id: e.job.id, code: e.job.code } : null })),
    `Dataflow CRM · ${u.name}`,
    { baseUrl: deps.baseUrl, now },
  );
  return new Response(body, {
    status: 200,
    headers: {
      ...FEED_HEADERS,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="dataflow-crm.ics"',
    },
  });
}

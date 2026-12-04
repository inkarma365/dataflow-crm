import { and, asc, count, eq, inArray, isNull, max } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, jobAssignee, task, todoPin, user } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { labelCustomerName } from "@/domain/documents";
import { displayPersonName } from "@/domain/person-name";
import {
  badgeCount,
  rankTodo,
  WAITING_STATUSES,
  type Pin,
  type PinDirection,
  type PinKind,
  type Ranked,
  type TodoItem,
  type TodoJob,
  type TodoTask,
} from "@/domain/priority";
import { addDaysKey, romeDateKey, romeToUtc } from "@/domain/rome-time";
import { isTerminal, suggestedNext } from "@/domain/status";
import { UserError } from "@/server/errors";
import { jobDueByJob, listEvents, type CalendarEvent } from "@/server/events";
import { listJobs } from "@/server/job-list";
import { shipmentChoresByJob } from "@/server/shipment-list";
import { currentStatusWhatsAppUrls } from "@/server/status";

export const PIN_NOT_FOUND = "Voce fissata non trovata";
export const PIN_INVALID = "Questa voce non è più nella tua lista";

export type TodoData = {
  /** My calendar events of today (Rome). */
  todayEvents: CalendarEvent[];
  pinned: Ranked[];
  todo: Ranked[];
  waiting: Ranked[];
  /** My open jobs per workspace (header chips). */
  counts: Record<Workspace, number>;
  /** App icon badge: overdue, due today or emergency items in pinned + todo. */
  badgeCount: number;
};

/** "Mario R." for people, the company name for companies; line breaks and invisible fillers dropped. */
function shortCustomer(c: { kind: string; name: string; companyName: string | null }): string {
  return labelCustomerName({
    kind: c.kind,
    name: displayPersonName(c.name),
    companyName: c.companyName ? displayPersonName(c.companyName) : null,
  });
}

/** My list: open jobs assigned to me, my open tasks (tasks of closed jobs are frozen: left out). */
function myItems(db: Db, userId: string, now: Date, baseUrl?: string): { items: TodoItem[]; jobs: TodoJob[] } {
  // every open job of mine (no list cap: a dropped job would vanish from the home and the badge)
  const rows = listJobs(db, { assigneeId: userId, status: "aperte" }, null);
  const jobIds = rows.map((r) => r.id);
  // a past consegna / ritiro / appuntamento is history: only a missed "scadenza" makes a job overdue
  const due = jobDueByJob(db, jobIds, now, { overdueKinds: ["scadenza"] });
  const waitingUrls = baseUrl
    ? currentStatusWhatsAppUrls(db, rows.filter((r) => WAITING_STATUSES.includes(r.status)).map((r) => r.id), baseUrl)
    : null;
  const openTasks = new Map(
    jobIds.length
      ? db
          .select({ jobId: task.jobId, n: count() })
          .from(task)
          .where(and(inArray(task.jobId, jobIds), isNull(task.doneAt)))
          .groupBy(task.jobId)
          .all()
          .map((r) => [r.jobId!, r.n])
      : [],
  );
  const chores = shipmentChoresByJob(db, jobIds, now);
  const jobs: TodoJob[] = rows.map((r) => {
    const d = due.get(r.id);
    return {
      kind: "job",
      id: r.id,
      code: r.code,
      workspace: r.workspace,
      status: r.status,
      urgency: r.urgency,
      statusChangedAt: r.statusChangedAt,
      dueDay: d ? romeDateKey(d.startsAt) : null,
      customer: shortCustomer(r.customer),
      devices: r.devices,
      next: suggestedNext(r.status),
      openTasks: openTasks.get(r.id) ?? 0,
      ...(waitingUrls?.has(r.id) ? { whatsappUrl: waitingUrls.get(r.id) ?? null } : {}),
      ...(chores.has(r.id) ? { shipping: chores.get(r.id) } : {}),
    };
  });

  const taskRows = db
    .select({
      task,
      jobCode: job.code,
      jobWorkspace: job.workspace,
      jobUrgency: job.urgency,
      jobStatus: job.status,
      creator: user.name,
    })
    .from(task)
    .leftJoin(job, eq(job.id, task.jobId))
    .leftJoin(user, eq(user.id, task.createdById))
    .where(and(eq(task.assigneeId, userId), isNull(task.doneAt)))
    .orderBy(asc(task.createdAt))
    .all();
  const tasks: TodoTask[] = taskRows
    .filter((r) => !r.jobStatus || !isTerminal(r.jobStatus))
    .map(({ task: t, jobCode, jobWorkspace, jobUrgency, creator }) => ({
      kind: "task",
      id: t.id,
      title: t.title,
      dueDate: t.dueDate,
      createdAt: t.createdAt,
      createdById: t.createdById,
      assigneeId: t.assigneeId,
      assignedBy: t.createdById !== userId ? (creator ?? "Utente rimosso") : null,
      job: t.jobId && jobCode && jobWorkspace && jobUrgency ? { id: t.jobId, code: jobCode, workspace: jobWorkspace, urgency: jobUrgency } : null,
    }));
  return { items: [...jobs, ...tasks], jobs };
}

function userPins(db: Db, userId: string): Pin[] {
  return db
    .select({ id: todoPin.id, kind: todoPin.kind, refId: todoPin.refId, position: todoPin.position })
    .from(todoPin)
    .where(eq(todoPin.userId, userId))
    .orderBy(asc(todoPin.position), asc(todoPin.id))
    .all();
}

/**
 * The home list of `userId`. Pins whose item left the list (closed or unassigned job, completed or
 * deleted task) are ignored, not deleted: reopening brings the item back where it was pinned.
 * `baseUrl` adds the WhatsApp reminder link to the jobs waiting on the customer.
 */
export function getTodo(db: Db, userId: string, now: Date, opts: { baseUrl?: string } = {}): TodoData {
  const { items, jobs } = myItems(db, userId, now, opts.baseUrl);
  const ranked = rankTodo(items, userPins(db, userId), now);
  const today = romeDateKey(now);
  const counts: Record<Workspace, number> = { rd: 0, re: 0 };
  for (const j of jobs) counts[j.workspace]++;
  return {
    todayEvents: listEvents(db, { from: romeToUtc(today), to: romeToUtc(addDaysKey(today, 1)), userId }),
    ...ranked,
    counts,
    badgeCount: badgeCount(ranked),
  };
}

/** Is the item in `userId`'s list right now? */
function inMyList(db: Db, userId: string, kind: PinKind, refId: string): boolean {
  if (kind === "job") {
    const r = db
      .select({ status: job.status })
      .from(job)
      .innerJoin(jobAssignee, and(eq(jobAssignee.jobId, job.id), eq(jobAssignee.userId, userId)))
      .where(eq(job.id, refId))
      .get();
    return !!r && !isTerminal(r.status);
  }
  const r = db
    .select({ doneAt: task.doneAt, assigneeId: task.assigneeId, jobStatus: job.status })
    .from(task)
    .leftJoin(job, eq(job.id, task.jobId))
    .where(eq(task.id, refId))
    .get();
  return !!r && !r.doneAt && r.assigneeId === userId && (!r.jobStatus || !isTerminal(r.jobStatus));
}

/** Pins at the end of the pinned list; pinning twice changes nothing. */
export function pinItem(db: Db, userId: string, kind: PinKind, refId: string): Pin {
  return db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const existing = tx
      .select()
      .from(todoPin)
      .where(and(eq(todoPin.userId, userId), eq(todoPin.kind, kind), eq(todoPin.refId, refId)))
      .get();
    if (existing) return existing;
    if (!inMyList(tx, userId, kind, refId)) throw new UserError(PIN_INVALID);
    const last = tx.select({ p: max(todoPin.position) }).from(todoPin).where(eq(todoPin.userId, userId)).get()?.p;
    return tx
      .insert(todoPin)
      .values({ id: crypto.randomUUID(), userId, kind, refId, position: (last ?? -1) + 1 })
      .returning()
      .get();
  });
}

export function unpinItem(db: Db, userId: string, kind: PinKind, refId: string): void {
  db.delete(todoPin).where(and(eq(todoPin.userId, userId), eq(todoPin.kind, kind), eq(todoPin.refId, refId))).run();
}

/** Swaps the pin with its visible neighbour (pins of items no longer in the list are skipped). */
export function movePin(db: Db, userId: string, pinId: string, dir: PinDirection): void {
  db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const visible = userPins(tx, userId).filter((p) => p.id === pinId || inMyList(tx, userId, p.kind, p.refId));
    const i = visible.findIndex((p) => p.id === pinId);
    if (i === -1) throw new UserError(PIN_NOT_FOUND);
    const other = visible[dir === "up" ? i - 1 : i + 1];
    if (!other) return;
    const me = visible[i];
    tx.update(todoPin).set({ position: other.position }).where(eq(todoPin.id, me.id)).run();
    tx.update(todoPin).set({ position: me.position }).where(eq(todoPin.id, other.id)).run();
  });
}

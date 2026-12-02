import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobAssignee, jobDevice, note, statusEvent, user } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import type { Status } from "@/domain/status";
import { listAttachments } from "@/server/attachments";
import { getSettings } from "@/server/settings";
import { statusWhatsAppUrl, type EmailStatus } from "@/server/status";

export type LinkedJob = { id: string; code: string; workspace: Workspace; status: Status; createdAt: Date };

export type TimelineItem =
  | { kind: "note"; id: string; at: Date; author: string; body: string }
  | {
      kind: "status";
      id: string;
      at: Date;
      from: Status | null;
      to: Status;
      by: string;
      emailStatus: EmailStatus;
      whatsappClickedAt: Date | null;
      /** Only on the latest status event: the WhatsApp message for the current status. */
      whatsappUrl?: string | null;
    };

/**
 * Everything the job page renders, as plain data. The RD secret is reduced to `hasSecret`;
 * nothing here is sent to the customer.
 */
export function loadJobPage(db: Db, id: string, baseUrl: string) {
  const row = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, id))
    .get();
  if (!row) return null;
  const j = row.job;
  const users = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((u) => [u.id, u.name]));
  const nameOf = (uid: string | null) => (uid ? (users.get(uid) ?? "Utente rimosso") : "");

  const devices = db
    .select({
      id: device.id,
      type: device.type,
      brand: device.brand,
      model: device.model,
      capacity: device.capacity,
      serial: device.serial,
      serialGenerated: device.serialGenerated,
      printedSerial: device.printedSerial,
      position: jobDevice.position,
    })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, id))
    .orderBy(asc(jobDevice.position))
    .all();
  const deviceIds = devices.map((d) => d.id);
  const history = deviceIds.length
    ? db
        .select({ deviceId: jobDevice.deviceId, id: job.id, code: job.code, status: job.status, createdAt: job.createdAt })
        .from(jobDevice)
        .innerJoin(job, eq(job.id, jobDevice.jobId))
        .where(and(inArray(jobDevice.deviceId, deviceIds), ne(job.id, id)))
        .orderBy(desc(job.createdAt))
        .all()
    : [];

  const linkedConds = [eq(job.linkedJobId, id)];
  if (j.linkedJobId) linkedConds.push(eq(job.id, j.linkedJobId));
  const linked: LinkedJob[] = db
    .select({ id: job.id, code: job.code, workspace: job.workspace, status: job.status, createdAt: job.createdAt })
    .from(job)
    .where(or(...linkedConds))
    .orderBy(asc(job.createdAt))
    .all();

  const assignees = db
    .select({ id: user.id, name: user.name })
    .from(jobAssignee)
    .innerJoin(user, eq(user.id, jobAssignee.userId))
    .where(eq(jobAssignee.jobId, id))
    .orderBy(asc(user.name))
    .all();

  const events = db.select().from(statusEvent).where(eq(statusEvent.jobId, id)).orderBy(desc(statusEvent.at)).all();
  const notes = db.select().from(note).where(eq(note.jobId, id)).orderBy(desc(note.createdAt)).all();
  const latestEventId = events[0]?.id;
  const timeline: TimelineItem[] = [
    ...notes.map((n) => ({ kind: "note" as const, id: n.id, at: n.createdAt, author: nameOf(n.authorId), body: n.body })),
    ...events.map((e) => ({
      kind: "status" as const,
      id: e.id,
      at: e.at,
      from: e.from,
      to: e.to,
      by: e.byCustomer ? "Cliente" : nameOf(e.byUserId),
      emailStatus: e.emailStatus,
      whatsappClickedAt: e.whatsappClickedAt,
      ...(e.id === latestEventId && e.to === j.status ? { whatsappUrl: statusWhatsAppUrl(db, id, e.to, baseUrl) } : {}),
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const photos = listAttachments(db, id, "foto").map((a) => ({ id: a.id, createdAt: a.createdAt }));
  const settings = getSettings(db);
  const emailEnabled = Object.fromEntries(
    Object.entries(settings.templates).map(([k, t]) => [k, t.emailEnabled]),
  ) as Record<Status, boolean>;

  const { secretEnc, publicToken, signToken, ...safeJob } = j;
  void publicToken;
  void signToken;
  return {
    job: { ...safeJob, hasSecret: !!secretEnc },
    customer: row.customer,
    devices: devices.map((d) => ({ ...d, otherJobs: history.filter((h) => h.deviceId === d.id) })),
    linked,
    assignees,
    createdBy: nameOf(j.createdById),
    timeline,
    photos,
    emailEnabled,
    staleDays: settings.staleDays,
  };
}

export type JobPageData = NonNullable<ReturnType<typeof loadJobPage>>;

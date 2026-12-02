import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, job, jobAssignee, note, user } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { describeJobChanges } from "@/domain/job-changes";
import type { Status } from "@/domain/status";
import type { Deps, NotifyPayload } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fireNotify, getActiveUserIds, IntakeFieldError, updateJobDetails, type Job } from "@/server/jobs";
import { STALE_STATUS } from "@/server/status";

/**
 * Job page edits (Task 12b, I4): "Modifica pratica" for the non-device fields and the
 * "Assegnatari" card. Device identity, the RD secret and the category are not edited here.
 */

export const ASSIGNEE_LAST = "Deve restare almeno un assegnatario";
export const ASSIGNEE_INACTIVE = "Utente non attivo: non può essere assegnato";

const text = z.string().trim().max(5000, "Testo troppo lungo (massimo 5000 caratteri)").nullable();

/** Fields "Modifica pratica" may send (strict: the secret, category and devices are refused). */
export const jobEditPatch = z
  .object({
    urgency: z.enum(["standard", "priorita", "emergenza"]),
    symptoms: z.array(z.string().trim().min(1).max(100)).max(50),
    description: z.string().trim().min(3, "Descrivi il problema (almeno 3 caratteri)").max(5000),
    accessories: text,
    visualCondition: text,
    intakeMode: z.enum(["banco", "corriere"]),
    tracking: z.string().trim().max(100).nullable(),
    priorityData: text,
    destinationMedia: text,
    linkedJobId: z.string().max(100).nullable(),
  })
  .partial()
  .strict();
export type JobEditPatch = z.input<typeof jobEditPatch>;

type Tx = Db;
const asTx = (t: unknown) => t as Tx;

function userName(tx: Tx, id: string): string {
  return tx.select({ name: user.name }).from(user).where(eq(user.id, id)).get()?.name ?? "utente rimosso";
}

/**
 * Edits the job (via updateJobDetails) only if `expectedUpdatedAt` is still the job's updatedAt:
 * check and write happen in one synchronous transaction, otherwise STALE_STATUS and nothing is
 * written. updatedAt then strictly increases. A timeline note lists the changes ("Urgenza:
 * Standard → Emergenza", …, "Assegnata a … (regole di assegnazione)"). Re-evaluating the rules
 * follows updateJobDetails; its notifications go out only after commit.
 */
export function editJob(
  db: Db,
  jobId: string,
  rawPatch: JobEditPatch,
  opts: { byUserId: string; expectedUpdatedAt: number },
  deps: Deps,
): { job: Job; addedAssigneeIds: string[]; changes: string[] } {
  const patch = jobEditPatch.parse(rawPatch);
  const queued: NotifyPayload[] = [];
  const out = db.transaction((t) => {
    const tx = asTx(t);
    const prev = tx.select().from(job).where(eq(job.id, jobId)).get();
    if (!prev) throw new UserError("Pratica non trovata");
    if (prev.updatedAt.getTime() !== opts.expectedUpdatedAt) throw new UserError(STALE_STATUS);
    const at = new Date(Math.max(deps.now().getTime(), prev.updatedAt.getTime() + 1));
    let r: ReturnType<typeof updateJobDetails>;
    try {
      // nested call: a savepoint inside this transaction; notify deferred until commit
      r = updateJobDetails(tx, jobId, patch, opts.byUserId, {
        ...deps,
        now: () => at,
        notify: async (p) => {
          queued.push(p);
        },
      });
    } catch (e) {
      if (e instanceof IntakeFieldError) throw new UserError(e.message);
      throw e;
    }
    const codeOf = (id: string) => tx.select({ code: job.code }).from(job).where(eq(job.id, id)).get()?.code ?? id;
    const changes = describeJobChanges(prev, r.job, codeOf);
    if (r.addedAssigneeIds.length) {
      changes.push(`Assegnata a ${r.addedAssigneeIds.map((id) => userName(tx, id)).join(", ")} (regole di assegnazione)`);
    }
    if (changes.length) {
      tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: opts.byUserId, body: changes.join("\n"), createdAt: at }).run();
    }
    return { job: r.job, addedAssigneeIds: r.addedAssigneeIds, changes };
  });
  for (const p of queued) fireNotify(deps, p);
  return out;
}

/** Jobs "Modifica pratica" may link: same customer, the other workspace (recupero ↔ riparazione). */
export type LinkCandidate = { id: string; code: string; workspace: Workspace; status: Status };

export function linkCandidates(db: Db, jobId: string): LinkCandidate[] {
  const j = db.select({ customerId: job.customerId, workspace: job.workspace }).from(job).where(eq(job.id, jobId)).get();
  if (!j) return [];
  return db
    .select({ id: job.id, code: job.code, workspace: job.workspace, status: job.status })
    .from(job)
    .where(and(eq(job.customerId, j.customerId), ne(job.workspace, j.workspace), ne(job.id, jobId)))
    .orderBy(asc(job.createdAt))
    .all();
}

/** Users that can be assigned (active, not banned), by name. */
export function assignableUsers(db: Db): { id: string; name: string }[] {
  const ids = getActiveUserIds(db);
  if (ids.length === 0) return [];
  return db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)).orderBy(asc(user.name)).all();
}

/**
 * Manual assignment. Adds `userId` (an active user) to the job's assignees with a timeline note
 * "Assegnata a <nome>" and notifies only that user ("Pratica assegnata · <code>"), unless they
 * assigned themselves. Already assigned: nothing written, `added: false`.
 */
export function addAssignee(db: Db, jobId: string, userId: string, byUserId: string, deps: Deps): { added: boolean } {
  const now = deps.now();
  const out = db.transaction((t) => {
    const tx = asTx(t);
    const row = tx
      .select({ code: job.code, kind: customer.kind, name: customer.name, companyName: customer.companyName })
      .from(job)
      .innerJoin(customer, eq(customer.id, job.customerId))
      .where(eq(job.id, jobId))
      .get();
    if (!row) throw new UserError("Pratica non trovata");
    if (!getActiveUserIds(tx).includes(userId)) throw new UserError(ASSIGNEE_INACTIVE);
    const exists = tx.select().from(jobAssignee).where(and(eq(jobAssignee.jobId, jobId), eq(jobAssignee.userId, userId))).get();
    if (exists) return null;
    tx.insert(jobAssignee).values({ jobId, userId }).run();
    tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body: `Assegnata a ${userName(tx, userId)}`, createdAt: now }).run();
    const customerName = row.kind === "azienda" && row.companyName ? row.companyName : row.name;
    return { code: row.code, customerName, actor: userName(tx, byUserId) };
  });
  if (!out) return { added: false };
  if (userId !== byUserId) {
    fireNotify(deps, {
      userIds: [userId],
      title: `Pratica assegnata · ${out.code}`,
      body: `${out.customerName} · assegnata da ${out.actor}`,
      url: `/pratiche/${jobId}`,
    });
  }
  return { added: true };
}

/** Removes `userId` from the assignees (note "Rimossa l'assegnazione a <nome>"); the last one stays: ASSIGNEE_LAST. */
export function removeAssignee(db: Db, jobId: string, userId: string, byUserId: string, now: Date = new Date()): { removed: boolean } {
  return db.transaction((t) => {
    const tx = asTx(t);
    if (!tx.select({ id: job.id }).from(job).where(eq(job.id, jobId)).get()) throw new UserError("Pratica non trovata");
    const current = tx.select().from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId);
    if (!current.includes(userId)) return { removed: false };
    if (current.length <= 1) throw new UserError(ASSIGNEE_LAST);
    tx.delete(jobAssignee).where(and(eq(jobAssignee.jobId, jobId), eq(jobAssignee.userId, userId))).run();
    tx.insert(note)
      .values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body: `Rimossa l'assegnazione a ${userName(tx, userId)}`, createdAt: now })
      .run();
    return { removed: true };
  });
}

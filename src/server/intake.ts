import { desc, eq, and, inArray } from "drizzle-orm";
import { ZodError } from "zod";
import type { Db } from "@/db/client";
import { device, job, jobDevice } from "@/db/schema";
import { DEVICE_TYPES } from "@/domain/catalog";
import {
  fieldErrorsFromIssues,
  intakeTarget,
  isIntakeId,
  type CustomerOption,
  type FieldErrors,
  type IntakeAfter,
  type LinkableJob,
  type SerialCandidate,
  type SerialCheckDto,
} from "@/domain/intake";
import { createCustomer, customerInput, type Customer } from "@/server/customers";
import type { Deps } from "@/server/deps";
import { checkSerial, DuplicateSerialError, InvalidSerialError, type SerialCheck } from "@/server/devices";
import { createJob, IntakeFieldError, intakeInput } from "@/server/jobs";

/** Server glue for the intake form: maps service results/errors to plain, Italian, JSON-safe results. */

export type IntakeResult =
  | { ok: true; jobId: string; code: string; url: string }
  | {
      ok: false;
      fieldErrors?: FieldErrors;
      formError?: string;
      duplicate?: { deviceIndex: number; existing: SerialCheckDto };
    };

export type CustomerResult = { ok: true; customer: CustomerOption } | { ok: false; fieldErrors: FieldErrors };

const GENERIC = "Salvataggio non riuscito. Riprova tra poco.";

function candidate(h: NonNullable<SerialCheck["existing"]>): SerialCandidate {
  const { id, type, brand, model, serial } = h.device;
  return {
    device: { id, type, brand, model, serial },
    jobs: h.jobs.map((j) => ({ id: j.id, code: j.code, createdAt: j.createdAt.toISOString(), status: j.status })),
  };
}

export function toSerialCheckDto(c: SerialCheck): SerialCheckDto {
  return {
    normalized: c.normalized,
    noSerial: c.noSerial,
    existing: c.existing ? candidate(c.existing) : null,
    printedMatches: c.printedMatches.map(candidate),
  };
}

export function toCustomerOption(c: Customer): CustomerOption {
  return {
    id: c.id,
    kind: c.kind,
    name: c.name,
    companyName: c.companyName,
    phone: c.phone,
    email: c.email,
    addressParts: c.addressParts ?? null,
    addressText: c.address ?? null,
  };
}

/**
 * Submit idempotency without a schema change: the jobs created for recent client intakeIds
 * (per user), kept in memory for ~10 minutes; past 500 entries the oldest are dropped.
 * A save whose response got lost is retried with the same intakeId (it lives in the draft) and
 * gets the job already created back, never a second one.
 * Assumes the single-process deploy (pm2, one instance): with several processes, or across a
 * restart, the memory isn't shared and a retry could still create a duplicate.
 */
const RECENT_TTL_MS = 10 * 60_000;
const RECENT_MAX = 500;
const recentIntakes = new Map<string, { jobId: string; code: string; at: number }>();

function recentIntake(db: Db, key: string, now: number): { jobId: string; code: string } | null {
  for (const [k, v] of recentIntakes) {
    if (now - v.at <= RECENT_TTL_MS) break; // insertion order ≈ age: the rest is newer
    recentIntakes.delete(k);
  }
  const hit = recentIntakes.get(key);
  if (!hit || now - hit.at > RECENT_TTL_MS) return null;
  if (!db.select({ id: job.id }).from(job).where(eq(job.id, hit.jobId)).get()) {
    recentIntakes.delete(key);
    return null;
  }
  return hit;
}

function rememberIntake(key: string, jobId: string, code: string, now: number) {
  recentIntakes.delete(key);
  recentIntakes.set(key, { jobId, code, at: now });
  while (recentIntakes.size > RECENT_MAX) recentIntakes.delete(recentIntakes.keys().next().value!);
}

/**
 * Validates and creates the job; never throws for user errors. With an `intakeId` already used by
 * the same user in the last ~10 minutes, returns that job instead of creating a second one.
 */
export function submitIntake(
  db: Db,
  raw: unknown,
  after: IntakeAfter,
  byUserId: string,
  deps: Deps,
  intakeId?: unknown,
): IntakeResult {
  const key = isIntakeId(intakeId) ? `${byUserId}:${intakeId.toLowerCase()}` : null;
  const now = deps.now().getTime();
  const done = key ? recentIntake(db, key, now) : null;
  if (done) return { ok: true, jobId: done.jobId, code: done.code, url: intakeTarget(done.jobId, after) };
  const parsed = intakeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFromIssues(parsed.error.issues) };
  try {
    const { job: row } = createJob(db, parsed.data, byUserId, deps);
    if (key) rememberIntake(key, row.id, row.code, now);
    return { ok: true, jobId: row.id, code: row.code, url: intakeTarget(row.id, after) };
  } catch (e) {
    if (e instanceof DuplicateSerialError) {
      const serial = parsed.data.devices[e.deviceIndex]?.serial ?? "";
      return { ok: false, duplicate: { deviceIndex: e.deviceIndex, existing: toSerialCheckDto(checkSerial(db, serial)) } };
    }
    if (e instanceof InvalidSerialError) {
      return e.deviceIndex >= 0
        ? { ok: false, fieldErrors: { [`devices.${e.deviceIndex}.serial`]: e.message } }
        : { ok: false, formError: e.message };
    }
    if (e instanceof IntakeFieldError) {
      return e.field ? { ok: false, fieldErrors: { [e.field]: e.message } } : { ok: false, formError: e.message };
    }
    if (e instanceof ZodError) return { ok: false, fieldErrors: fieldErrorsFromIssues(e.issues) };
    console.error("[intake] createJob failed", e);
    return { ok: false, formError: GENERIC };
  }
}

export function submitCustomer(db: Db, raw: unknown, now: Date): CustomerResult {
  const parsed = customerInput.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFromIssues(parsed.error.issues) };
  return { ok: true, customer: toCustomerOption(createCustomer(db, parsed.data, now)) };
}

/** Recovery (RD) jobs of a customer, newest first, for "Collega a pratica di recupero". */
export function linkableRecoveryJobs(db: Db, customerId: string, limit = 30): LinkableJob[] {
  const rows = db
    .select({ id: job.id, code: job.code, createdAt: job.createdAt, status: job.status })
    .from(job)
    .where(and(eq(job.customerId, customerId), eq(job.workspace, "rd")))
    .orderBy(desc(job.createdAt))
    .limit(limit)
    .all();
  if (!rows.length) return [];
  const devs = db
    .select({ jobId: jobDevice.jobId, type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(inArray(jobDevice.jobId, rows.map((r) => r.id)))
    .all();
  const label = (t: string) => DEVICE_TYPES.rd.find((x) => x.key === t)?.label ?? t;
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    createdAt: r.createdAt.toISOString(),
    status: r.status,
    devices: devs
      .filter((d) => d.jobId === r.id)
      .map((d) => [label(d.type), d.brand, d.model].filter(Boolean).join(" "))
      .join(", "),
  }));
}

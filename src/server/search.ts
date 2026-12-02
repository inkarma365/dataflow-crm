import { asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobDevice } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { normalizeSerial } from "@/domain/serial";
import type { Status } from "@/domain/status";
import { describeDevices } from "@/server/status";

export type SearchJob = {
  id: string;
  code: string;
  customer: string;
  status: Status;
  workspace: Workspace;
  /** Short device description, e.g. "HDD WD Blue". */
  devices: string;
};
export type SearchResult = { jobs: SearchJob[]; customers: { id: string; name: string }[] };

export const SEARCH_MAX = 20;
const MAX_CUSTOMERS = 5;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const like = (col: SQL | typeof job.code, term: string) => sql`${col} like ${`%${escapeLike(term)}%`} escape '\\'`;

/** Phone column with the usual separators stripped (" +-/.()"). */
const phoneDigits = [" ", "+", "-", "/", ".", "(", ")"].reduce(
  (acc, ch) => sql`replace(${acc}, ${ch}, '')`,
  sql`${customer.phone}`,
);

/**
 * Global search (⌘K): job code, device serial / printedSerial, customer name, company,
 * email and phone digits (only for phone-like queries with at least 4 digits).
 * Jobs matched directly come first, then the jobs of matching customers. At most 20 results.
 */
export function searchAll(db: Db, rawQ: string): SearchResult {
  const q = (rawQ ?? "").trim().slice(0, 100);
  if (q.length < 2) return { jobs: [], customers: [] };

  // customers
  const custConds: SQL[] = [
    like(sql`${customer.name}`, q),
    like(sql`${customer.companyName}`, q),
    like(sql`${customer.email}`, q),
  ];
  const digits = q.replace(/\D/g, "");
  if (/^[\d\s+\-/.()]+$/.test(q) && digits.length >= 4) {
    custConds.push(sql`${phoneDigits} like ${`%${digits}%`}`);
  }
  const custRows = db
    .select({ id: customer.id, name: customer.name })
    .from(customer)
    .where(or(...custConds))
    .orderBy(asc(customer.name))
    .limit(50)
    .all();

  // jobs: by code or device serial
  const serial = normalizeSerial(q);
  const direct = db
    .selectDistinct({ id: job.id, createdAt: job.createdAt })
    .from(job)
    .leftJoin(jobDevice, eq(jobDevice.jobId, job.id))
    .leftJoin(device, eq(device.id, jobDevice.deviceId))
    .where(or(like(job.code, q), like(sql`${device.serial}`, serial), like(sql`${device.printedSerial}`, serial)))
    .orderBy(desc(job.createdAt))
    .limit(SEARCH_MAX)
    .all()
    .map((r) => r.id);
  const viaCustomer = custRows.length
    ? db
        .select({ id: job.id })
        .from(job)
        .where(
          inArray(
            job.customerId,
            custRows.map((c) => c.id),
          ),
        )
        .orderBy(desc(job.createdAt))
        .limit(SEARCH_MAX)
        .all()
        .map((r) => r.id)
    : [];

  const customers = custRows.slice(0, MAX_CUSTOMERS);
  const jobIds = [...new Set([...direct, ...viaCustomer])].slice(0, SEARCH_MAX - customers.length);
  if (jobIds.length === 0) return { jobs: [], customers };

  const rows = db
    .select({ id: job.id, code: job.code, status: job.status, workspace: job.workspace, customer: customer.name })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(inArray(job.id, jobIds))
    .all();
  const devs = db
    .select({ jobId: jobDevice.jobId, type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(inArray(jobDevice.jobId, jobIds))
    .orderBy(asc(jobDevice.position))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const jobs = jobIds.map((id) => {
    const r = byId.get(id)!;
    return { ...r, devices: describeDevices(devs.filter((d) => d.jobId === id)) };
  });
  return { jobs, customers };
}

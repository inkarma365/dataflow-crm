import { z } from "@/lib/zod-it";
import { count, desc, eq, inArray, max, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job } from "@/db/schema";
import { UserError } from "@/server/errors";

export type Customer = typeof customer.$inferSelect;

const opt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

export const customerInput = z
  .object({
    kind: z.enum(["privato", "azienda"]).default("privato"),
    name: z.string().trim().min(1, "Il nome è obbligatorio"),
    companyName: opt,
    taxCode: opt,
    phone: opt,
    email: z
      .union([z.literal(""), z.string().trim().email("Email non valida")])
      .optional()
      .transform((v) => (v ? v : undefined)),
    address: opt,
    notes: opt,
    privacyAccepted: z.boolean().optional(),
  })
  .refine((v) => !!v.phone || !!v.email, {
    message: "Inserisci almeno telefono o email",
    path: ["phone"],
  })
  .refine((v) => v.kind !== "azienda" || !!v.companyName, {
    message: "Inserisci la ragione sociale",
    path: ["companyName"],
  });
export type CustomerInput = z.input<typeof customerInput>;
export type ParsedCustomerInput = z.output<typeof customerInput>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * The "Modifica cliente" payload from the browser (untrusted): only known fields, only strings, and
 * `privacyAccepted` only when it is a real boolean. The dialog sends it only when the operator
 * changed the checkbox, so a form opened before the customer signed never revokes the consent
 * recorded meanwhile (absent = keep, see updateCustomer).
 */
export function customerFormInput(raw: unknown): CustomerInput {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const input: CustomerInput = { kind: r.kind === "azienda" ? "azienda" : "privato", name: str(r.name) ?? "" };
  for (const k of ["companyName", "taxCode", "phone", "email", "address", "notes"] as const) {
    const v = str(r[k]);
    if (v !== undefined) input[k] = v;
  }
  if (typeof r.privacyAccepted === "boolean") input.privacyAccepted = r.privacyAccepted;
  return input;
}

function toRow(i: ParsedCustomerInput) {
  return {
    kind: i.kind,
    name: i.name,
    companyName: i.companyName ?? null,
    taxCode: i.taxCode ?? null,
    phone: i.phone ?? null,
    email: i.email ?? null,
    address: i.address ?? null,
    notes: i.notes ?? null,
  };
}

export function createCustomer(db: Db, input: CustomerInput, now: Date = new Date()): Customer {
  const i = customerInput.parse(input);
  return db
    .insert(customer)
    .values({
      id: crypto.randomUUID(),
      ...toRow(i),
      privacyAcceptedAt: i.privacyAccepted ? now : null,
      createdAt: now,
    })
    .returning()
    .get();
}

export function updateCustomer(db: Db, id: string, input: CustomerInput, now: Date = new Date()): Customer {
  const i = customerInput.parse(input);
  const prev = db.select().from(customer).where(eq(customer.id, id)).get();
  if (!prev) throw new UserError("Cliente non trovato");
  const row = db
    .update(customer)
    .set({
      ...toRow(i),
      privacyAcceptedAt: i.privacyAccepted === undefined ? prev.privacyAcceptedAt : i.privacyAccepted ? (prev.privacyAcceptedAt ?? now) : null,
    })
    .where(eq(customer.id, id))
    .returning()
    .get();
  if (!row) throw new UserError("Cliente non trovato");
  return row;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Search by name, company name, email and phone digits. */
export function findCustomers(db: Db, q: string, limit = 10): Customer[] {
  const term = q.trim();
  if (!term) return [];
  const pat = `%${escapeLike(term)}%`;
  const conds = [
    sql`${customer.name} like ${pat} escape '\\'`,
    sql`${customer.companyName} like ${pat} escape '\\'`,
    sql`${customer.email} like ${pat} escape '\\'`,
  ];
  const digits = term.replace(/\D/g, "");
  if (digits.length >= 3) {
    const stripped = [" ", "+", "-", "/", ".", "(", ")"].reduce(
      (acc, ch) => sql`replace(${acc}, ${ch}, '')`,
      sql`${customer.phone}`,
    );
    conds.push(sql`${stripped} like ${`%${digits}%`}`);
  }
  return db
    .select()
    .from(customer)
    .where(or(...conds))
    .orderBy(desc(customer.createdAt), customer.name)
    .limit(limit)
    .all();
}

export type CustomerListRow = Customer & { jobCount: number; openJobs: number; lastJobAt: Date | null };

/**
 * Customers page: the most recent customers (or the `findCustomers` matches for `q`)
 * with job counts across both workspaces.
 */
export function listCustomers(db: Db, q = "", limit = 100): CustomerListRow[] {
  const list = q.trim()
    ? findCustomers(db, q, limit)
    : db.select().from(customer).orderBy(desc(customer.createdAt), customer.name).limit(limit).all();
  if (list.length === 0) return [];
  const stats = db
    .select({
      customerId: job.customerId,
      jobCount: count(),
      openJobs: sql<number>`sum(case when ${job.status} in ('riconsegnato', 'annullato') then 0 else 1 end)`,
      lastJobAt: max(job.createdAt),
    })
    .from(job)
    .where(
      inArray(
        job.customerId,
        list.map((c) => c.id),
      ),
    )
    .groupBy(job.customerId)
    .all();
  const by = new Map(stats.map((s) => [s.customerId, s]));
  return list.map((c) => {
    const s = by.get(c.id);
    return { ...c, jobCount: s?.jobCount ?? 0, openJobs: Number(s?.openJobs ?? 0), lastJobAt: s?.lastJobAt ?? null };
  });
}

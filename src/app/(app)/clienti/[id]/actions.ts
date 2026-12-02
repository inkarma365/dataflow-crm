"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { customerFormInput, updateCustomer, type CustomerInput } from "@/server/customers";
import { userMessage } from "@/server/errors";

export type CustomerFormField =
  | "kind"
  | "name"
  | "companyName"
  | "taxCode"
  | "phone"
  | "email"
  | "address"
  | "notes"
  | "privacyAccepted";

export type UpdateCustomerResult = { ok: true } | { ok: false; error: string; field: CustomerFormField | null };

const FIELDS = new Set<string>(["kind", "name", "companyName", "taxCode", "phone", "email", "address", "notes", "privacyAccepted"]);

/**
 * "Modifica cliente" (customer page and job header). Every field of the customer, Italian
 * validation from customerInput; the privacy checkbox, when changed, sets the consent date (kept
 * if already set) or revokes it. Messages already sent are not touched: a new email or phone is used from
 * the next message on.
 */
export async function updateCustomerAction(customerId: string, raw: CustomerInput): Promise<UpdateCustomerResult> {
  await requireUser();
  if (typeof customerId !== "string" || !customerId || customerId.length > 100 || typeof raw !== "object" || raw === null) {
    return { ok: false, error: "Richiesta non valida", field: null };
  }
  // only known fields, only strings / boolean: the client object is untrusted; privacyAccepted
  // absent (checkbox untouched) keeps whatever consent is recorded now
  const input = customerFormInput(raw);
  try {
    updateCustomer(getDb(), customerId, input);
  } catch (e) {
    const path = e instanceof ZodError ? String(e.issues[0]?.path[0] ?? "") : "";
    return { ok: false, error: userMessage(e, "updateCustomer"), field: FIELDS.has(path) ? (path as CustomerFormField) : null };
  }
  revalidatePath(`/clienti/${customerId}`);
  revalidatePath("/clienti");
  revalidatePath("/pratiche/[id]", "page"); // job headers show the contacts
  return { ok: true };
}

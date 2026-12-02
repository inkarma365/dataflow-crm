import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, secretReveal } from "@/db/schema";
import { decryptSecret } from "@/domain/crypto";
import { UserError } from "@/server/errors";

/** Base64 AES key from SECRETS_KEY; throws a clear error if missing/invalid. */
export function getSecretsKey(): string {
  const k = process.env.SECRETS_KEY;
  if (!k) throw new Error("SECRETS_KEY non configurata (32 byte in base64)");
  if (Buffer.from(k, "base64").length !== 32) {
    throw new Error("SECRETS_KEY non valida: deve essere di 32 byte in base64");
  }
  return k;
}

/**
 * Decrypts the customer's password/encryption key of a job and logs the reveal in
 * `secret_reveal`. Returns null (and logs nothing) when the job has no secret.
 */
export function revealSecret(db: Db, jobId: string, userId: string, now: Date = new Date()): string | null {
  const row = db.select({ secretEnc: job.secretEnc }).from(job).where(eq(job.id, jobId)).get();
  if (!row) throw new UserError("Pratica non trovata");
  if (!row.secretEnc) return null;
  const value = decryptSecret(row.secretEnc, getSecretsKey(), jobId); // v2: bound to this job (AAD)
  db.insert(secretReveal).values({ jobId, userId, at: now }).run();
  return value;
}

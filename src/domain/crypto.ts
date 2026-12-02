import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyBuf(keyB64: string): Buffer {
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) throw new Error("Encryption key must decode to 32 bytes (base64)");
  return key;
}

/**
 * AES-256-GCM. Token format: `<v>.<iv>.<tag>.<ct>` (base64url segments).
 * - `v2`: with `aad` (the job id) as additional authenticated data, so a ciphertext copied to
 *   another job no longer decrypts;
 * - `v1`: no AAD (values written before Task 12b, or when no `aad` is given).
 */
export function encryptSecret(plain: string, keyB64: string, aad?: string): string {
  const key = keyBuf(keyB64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [aad ? "v2" : "v1", iv, tag, ct].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

/** Decrypts v1 (AAD ignored: backward compatible) and v2 (requires the same `aad`) tokens. */
export function decryptSecret(token: string, keyB64: string, aad?: string): string {
  const key = keyBuf(keyB64);
  const parts = token.split(".");
  if (parts.length !== 4) throw new Error("Malformed secret token");
  const version = parts[0];
  if (version !== "v1" && version !== "v2") throw new Error(`Unsupported secret token version: ${version}`);
  if (version === "v2" && !aad) throw new Error("Secret token bound to a job: job id required");
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const ct = Buffer.from(parts[3], "base64url");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Malformed secret token");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  if (version === "v2") decipher.setAAD(Buffer.from(aad!, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

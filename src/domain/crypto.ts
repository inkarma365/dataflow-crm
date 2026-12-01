import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyBuf(keyB64: string): Buffer {
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) throw new Error("Encryption key must decode to 32 bytes (base64)");
  return key;
}

/** AES-256-GCM. Token format: v1.<iv>.<tag>.<ct> (base64url segments). */
export function encryptSecret(plain: string, keyB64: string): string {
  const key = keyBuf(keyB64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv, tag, ct].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decryptSecret(token: string, keyB64: string): string {
  const key = keyBuf(keyB64);
  const parts = token.split(".");
  if (parts.length !== 4) throw new Error("Malformed secret token");
  if (parts[0] !== "v1") throw new Error(`Unsupported secret token version: ${parts[0]}`);
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const ct = Buffer.from(parts[3], "base64url");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Malformed secret token");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

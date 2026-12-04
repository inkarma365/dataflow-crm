import { eq } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import { getSecretsKey } from "./secrets";

/**
 * Paccofacile credentials, in their own `setting` row, outside the `Settings` type: `getSettings`
 * never returns them (server/settings.ts reads only the `Settings` keys) and the browser only ever
 * sees the last 4 characters. Token and API key are encrypted with SECRETS_KEY, each bound to its
 * own AAD so the two ciphertexts cannot be swapped.
 */
export const SHIPPING_SECRETS_KEY = "shippingSecrets";
const AAD_TOKEN = "shipping.token";
const AAD_API_KEY = "shipping.apiKey";

type StoredSecrets = { accountNumber: string; tokenEnc: string | null; apiKeyEnc: string | null };

export type ShippingCredentials = { accountNumber: string; token: string; apiKey: string };

/** What an admin page may show: the account number, never the secrets (last 4 characters only). */
export type ShippingSecretsView = {
  accountNumber: string | null;
  tokenLast4: string | null;
  apiKeyLast4: string | null;
  /** All three values are present. */
  configured: boolean;
};

const secretInput = z.string().trim().min(1, "Valore mancante").max(4096, "Valore troppo lungo");

/** Patch from the settings form: only the values being replaced. */
export const shippingSecretsPatchSchema = z
  .object({
    accountNumber: z.string().trim().min(1, "Account number mancante").max(50, "Account number troppo lungo"),
    token: secretInput,
    apiKey: secretInput,
  })
  .partial()
  .strict();

export type ShippingSecretsPatch = z.input<typeof shippingSecretsPatchSchema>;

function readStored(db: Db): StoredSecrets | null {
  const row = db.select().from(setting).where(eq(setting.key, SHIPPING_SECRETS_KEY)).get();
  if (!row || typeof row.value !== "object" || row.value === null) return null;
  const v = row.value as Partial<StoredSecrets>;
  return {
    accountNumber: typeof v.accountNumber === "string" ? v.accountNumber : "",
    tokenEnc: typeof v.tokenEnc === "string" ? v.tokenEnc : null,
    apiKeyEnc: typeof v.apiKeyEnc === "string" ? v.apiKeyEnc : null,
  };
}

const last4 = (s: string) => s.slice(-4);

/** Decrypted credentials for the Paccofacile client, or null when any of the three is missing. */
export function getShippingCredentials(db: Db): ShippingCredentials | null {
  const s = readStored(db);
  if (!s || !s.accountNumber || !s.tokenEnc || !s.apiKeyEnc) return null;
  const key = getSecretsKey();
  return {
    accountNumber: s.accountNumber,
    token: decryptSecret(s.tokenEnc, key, AAD_TOKEN),
    apiKey: decryptSecret(s.apiKeyEnc, key, AAD_API_KEY),
  };
}

/** Safe view for the browser (admin settings page). */
export function getShippingSecretsView(db: Db): ShippingSecretsView {
  const s = readStored(db);
  if (!s) return { accountNumber: null, tokenLast4: null, apiKeyLast4: null, configured: false };
  const key = s.tokenEnc || s.apiKeyEnc ? getSecretsKey() : "";
  const tokenLast4 = s.tokenEnc ? last4(decryptSecret(s.tokenEnc, key, AAD_TOKEN)) : null;
  const apiKeyLast4 = s.apiKeyEnc ? last4(decryptSecret(s.apiKeyEnc, key, AAD_API_KEY)) : null;
  return {
    accountNumber: s.accountNumber || null,
    tokenLast4,
    apiKeyLast4,
    configured: Boolean(s.accountNumber && tokenLast4 && apiKeyLast4),
  };
}

/**
 * Replaces the given values (the others are kept) and returns the safe view. A replaced secret is
 * never sent back: the form sends a new value or nothing.
 */
export function setShippingSecrets(db: Db, patch: ShippingSecretsPatch): ShippingSecretsView {
  const p = shippingSecretsPatchSchema.parse(patch);
  const key = getSecretsKey();
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const cur = readStored(t) ?? { accountNumber: "", tokenEnc: null, apiKeyEnc: null };
    const next: StoredSecrets = {
      accountNumber: p.accountNumber ?? cur.accountNumber,
      tokenEnc: p.token !== undefined ? encryptSecret(p.token, key, AAD_TOKEN) : cur.tokenEnc,
      apiKeyEnc: p.apiKey !== undefined ? encryptSecret(p.apiKey, key, AAD_API_KEY) : cur.apiKeyEnc,
    };
    t.insert(setting)
      .values({ key: SHIPPING_SECRETS_KEY, value: next })
      .onConflictDoUpdate({ target: setting.key, set: { value: next } })
      .run();
  });
  return getShippingSecretsView(db);
}

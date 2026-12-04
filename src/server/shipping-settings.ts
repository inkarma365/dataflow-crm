import { eq } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import type { ShippingSettings } from "@/domain/shipping-types";
import { billingComplete } from "@/domain/parcel-presets";
import type { Deps } from "./deps";
import { UserError } from "./errors";
import { PaccofacileError, paccofacileUserMessage } from "./paccofacile/errors";
import type { PaccofacileClient } from "./paccofacile/types";
import { getSecretsKey } from "./secrets";
import { getSettings, updateSettings } from "./settings";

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

// ---------------------------------------------------------------------------
// Impostazioni › Spedizioni (UX §9)
// ---------------------------------------------------------------------------

/** Company data offered by "Usa i dati di Azienda" (already public: receipts, emails). */
export type CompanyContact = { name: string; phone: string; email: string; address: string };

/** Everything the settings page needs. Never a secret: last 4 characters only. */
export type ShippingSettingsView = {
  shipping: ShippingSettings;
  secrets: ShippingSecretsView;
  company: CompanyContact;
  /** PACCOFACILE_TRANSPORT=fake: the fake client answers without credentials (dev, e2e). */
  fakeTransport: boolean;
};

export function getShippingSettingsView(db: Db, env: Record<string, string | undefined> = process.env): ShippingSettingsView {
  const s = getSettings(db);
  return {
    shipping: s.shipping,
    secrets: getShippingSecretsView(db),
    company: { name: s.company.name, phone: s.company.phone, email: s.company.email, address: s.company.address },
    fakeTransport: env.PACCOFACILE_TRANSPORT === "fake",
  };
}

export const BILLING_REQUIRED_FOR_LIVE = "Scegli documento d'acquisto e frequenza prima di passare a Reale.";

export type SaveShippingInput = { shipping: ShippingSettings; secrets?: ShippingSecretsPatch };

/**
 * Saves the section: the replaced secrets (only the values sent) and the `shipping` settings.
 * Reale needs the purchase document chosen first (no silent default on money). The settings are
 * validated before anything is written, so a rejected save leaves the secrets untouched.
 */
export function saveShippingSettings(db: Db, input: SaveShippingInput): ShippingSecretsView {
  if (typeof input !== "object" || input === null || typeof input.shipping !== "object" || input.shipping === null) {
    throw new UserError("Richiesta non valida");
  }
  const { shipping } = input;
  if (shipping.environment === "live" && !billingComplete(shipping.billing ?? { type: null, date: null })) {
    throw new UserError(BILLING_REQUIRED_FOR_LIVE);
  }
  const secrets = input.secrets && Object.keys(input.secrets).length ? shippingSecretsPatchSchema.parse(input.secrets) : null;
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    updateSettings(t, { shipping });
    if (secrets) setShippingSecrets(t, secrets);
  });
  creditCache.clear();
  return getShippingSecretsView(db);
}

// ---------------------------------------------------------------------------
// Live reads: connection check, credit, carriers
// ---------------------------------------------------------------------------

export const NOT_CONFIGURED = "Inserisci account number, token e API key, poi salva.";

const WRONG_ENVIRONMENT: Record<ShippingSettings["environment"], string> = {
  sandbox: "Le credenziali non funzionano in Prova. Sono chiavi di Reale?",
  live: "Le credenziali non funzionano in Reale. Sono chiavi di Prova?",
};

/** Italian message for a failed read; the 500-with-no-message of the wrong environment gets UX §12.6. */
export function connectionErrorMessage(e: unknown, environment: ShippingSettings["environment"]): string {
  if (e instanceof PaccofacileError) {
    if (e.messages.includes("LIVE_BLOCKED")) return e.message;
    if (e.kind === "credenziali") return WRONG_ENVIRONMENT[environment];
    return paccofacileUserMessage(e);
  }
  if (e instanceof UserError) return e.message;
  console.error("[shipping-settings] Paccofacile read failed", e instanceof Error ? e.name : typeof e);
  return "Paccofacile non risponde. Riprova tra poco.";
}

function clientOrNull(db: Db, deps: Pick<Deps, "shipping">): PaccofacileClient | null {
  return deps.shipping(db);
}

export type ConnectionResult =
  | { ok: true; accountName: string; creditCents: number; environment: ShippingSettings["environment"] }
  | { ok: false; error: string };

/** "Verifica collegamento": account + credit with the saved credentials and environment. */
export async function verifyShippingConnection(db: Db, deps: Pick<Deps, "shipping">): Promise<ConnectionResult> {
  const environment = getSettings(db).shipping.environment;
  try {
    const client = clientOrNull(db, deps);
    if (!client) return { ok: false, error: NOT_CONFIGURED };
    const [account, credit] = await Promise.all([client.account(), client.credit()]);
    creditCache.set(cacheKey(db, environment), { at: Date.now(), creditCents: credit.creditCents });
    const person = [account.firstname, account.lastname].filter(Boolean).join(" ").trim();
    return { ok: true, accountName: account.company?.trim() || person || account.customerId, creditCents: credit.creditCents, environment };
  } catch (e) {
    return { ok: false, error: connectionErrorMessage(e, environment) };
  }
}

/** Credit is read when the list, the sheet and the settings open: 60 s server cache (UX §5.7). */
const CREDIT_TTL_MS = 60_000;
const creditCache = new Map<string, { at: number; creditCents: number }>();

function cacheKey(db: Db, environment: string): string {
  return `${environment}:${readStored(db)?.accountNumber ?? ""}`;
}

export type CreditResult =
  | { ok: true; creditCents: number; environment: ShippingSettings["environment"] }
  | { ok: false; error: string; notConfigured?: true };

/** Credit for the indicator; `fresh` skips the cache ("Aggiorna credito"). */
export async function readShippingCredit(
  db: Db,
  deps: Pick<Deps, "shipping">,
  opts: { fresh?: boolean; now?: number } = {},
): Promise<CreditResult> {
  const environment = getSettings(db).shipping.environment;
  const now = opts.now ?? Date.now();
  const key = cacheKey(db, environment);
  const hit = creditCache.get(key);
  if (!opts.fresh && hit && now - hit.at < CREDIT_TTL_MS) return { ok: true, creditCents: hit.creditCents, environment };
  try {
    const client = clientOrNull(db, deps);
    if (!client) return { ok: false, error: NOT_CONFIGURED, notConfigured: true };
    const { creditCents } = await client.credit();
    creditCache.set(key, { at: now, creditCents });
    return { ok: true, creditCents, environment };
  } catch (e) {
    return { ok: false, error: connectionErrorMessage(e, environment) };
  }
}

export type CarrierOption = { serviceId: number; label: string };

export type CarriersResult = { ok: true; carriers: CarrierOption[] } | { ok: false; error: string; notConfigured?: true };

/** National services (`dove = 1`) for "Corriere preferito", sorted by carrier then service. */
export async function nationalCarriers(db: Db, deps: Pick<Deps, "shipping">): Promise<CarriersResult> {
  const environment = getSettings(db).shipping.environment;
  try {
    const client = clientOrNull(db, deps);
    if (!client) return { ok: false, error: NOT_CONFIGURED, notConfigured: true };
    const seen = new Set<number>();
    const carriers = (await client.carriers())
      .filter((c) => c.dove === 1 && !seen.has(c.serviceId) && seen.add(c.serviceId))
      .map((c) => ({ serviceId: c.serviceId, label: [c.carrierName, c.serviceName].filter(Boolean).join(" · ") }))
      .sort((a, b) => a.label.localeCompare(b.label, "it"));
    return { ok: true, carriers };
  } catch (e) {
    return { ok: false, error: connectionErrorMessage(e, environment) };
  }
}

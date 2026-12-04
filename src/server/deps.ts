import { type Db, getDb } from "@/db/client";
import { UserError } from "./errors";
import { getMailer } from "./mailer";
import { notify } from "./notify";
import { createPaccofacileClient } from "./paccofacile/client";
import { createFakePaccofacileClient, getFakeState } from "./paccofacile/fake";
import type { PaccofacileClient } from "./paccofacile/types";
import { placesClient, type PlacesClient } from "./places";
import { sendPush } from "./push";
import { getSettings } from "./settings";
import { getShippingCredentials } from "./shipping-settings";

export type Mailer = {
  send(msg: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    attachments?: { filename: string; content: Buffer }[];
  }): Promise<void>;
};

export type NotifyPayload = {
  userIds: string[];
  title: string;
  body: string;
  /** App path ("/pratiche/<id>"): push click target and, absolute, the email link. */
  url: string;
  /** Optional app icon badge count for the push (0 clears it). Computed by the caller. */
  badge?: number;
  /** Push notification tag (a newer one with the same tag replaces it); default: the url. */
  tag?: string;
};

export type Deps = {
  now: () => Date;
  mailer: Mailer;
  notify: (p: NotifyPayload) => Promise<void>;
  baseUrl: string;
  /**
   * Paccofacile client for the configured environment, or null when the credentials are missing
   * (shipping off). With PACCOFACILE_TRANSPORT=fake: the in-memory fake, always configured.
   * May throw a PaccofacileError (live environment outside production, see client.ts).
   */
  shipping: (db: Db) => PaccofacileClient | null;
  /** Google Places (address suggestions), or null without a key: the address stays manual. */
  places: PlacesClient | null;
};

const DEV_BASE_URL = "http://localhost:3000";

export const PUBLIC_BASE_URL_MISSING =
  "Indirizzo pubblico del CRM non configurato (PUBLIC_BASE_URL): impossibile stampare codici QR validi. Avvisa l'amministratore.";

/** `PUBLIC_BASE_URL` without trailing slash (links in emails, QR codes); localhost when unset. */
export function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL?.trim() || DEV_BASE_URL).replace(/\/+$/, "");
}

/**
 * Base URL for printed documents. QR codes on paper are permanent, so in production a missing
 * `PUBLIC_BASE_URL` is an error (Italian UserError → 422 from the PDF routes) instead of silently
 * printing localhost links. Dev, tests and e2e keep the localhost fallback.
 */
export function requirePublicBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const v = env.PUBLIC_BASE_URL?.trim();
  if (v) return v.replace(/\/+$/, "");
  if (env.NODE_ENV === "production") throw new UserError(PUBLIC_BASE_URL_MISSING);
  return DEV_BASE_URL;
}

/** The Paccofacile client from the settings and the encrypted credentials (see `Deps.shipping`). */
export function shippingClient(db: Db, env: Record<string, string | undefined> = process.env): PaccofacileClient | null {
  const environment = getSettings(db).shipping.environment;
  if (env.PACCOFACILE_TRANSPORT === "fake") return createFakePaccofacileClient(getFakeState(env), environment);
  const creds = getShippingCredentials(db);
  if (!creds) return null;
  return createPaccofacileClient({ environment, ...creds }, undefined, { env });
}

/** Real dependencies. `notify` sends web-push + email to the team (never throws, see notify.ts). */
export function getDeps(): Deps {
  const mailer = getMailer();
  const baseUrl = publicBaseUrl();
  return {
    now: () => new Date(),
    mailer,
    notify: (p) => notify(getDb(), p, { sendPush, mailer, baseUrl }),
    baseUrl,
    shipping: (db) => shippingClient(db),
    places: placesClient(),
  };
}

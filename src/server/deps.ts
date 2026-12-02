import { UserError } from "./errors";
import { getMailer } from "./mailer";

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
  url: string;
};

export type Deps = {
  now: () => Date;
  mailer: Mailer;
  notify: (p: NotifyPayload) => Promise<void>;
  baseUrl: string;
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

/** Real dependencies. `notify` is a logging stub until Task 13. */
export function getDeps(): Deps {
  return {
    now: () => new Date(),
    mailer: getMailer(),
    notify: async (p) => {
      console.log(`[notify:stub] ${p.userIds.join(",")} ${p.title}`);
    },
    baseUrl: publicBaseUrl(),
  };
}

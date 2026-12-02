import { eq } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { job, jobAssignee, type QuoteResponse } from "@/db/schema";
import { isTerminal, type Status } from "@/domain/status";
import { formatEuro } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fireNotify, type Job } from "@/server/jobs";
import { getSettings } from "@/server/settings";
import { changeStatus, STALE_STATUS, type ChangeStatusResult } from "@/server/status";

export type QuoteDecision = "approve" | "reject";
export type QuoteChannel = "telefono" | "email" | "di_persona";
export const QUOTE_CHANNELS: { key: QuoteChannel; label: string }[] = [
  { key: "telefono", label: "Telefono" },
  { key: "email", label: "Email" },
  { key: "di_persona", label: "Di persona" },
];
/** Lower-case channel wording for sentences ("via telefono"). */
export const CHANNEL_TEXT: Record<QuoteResponse["channel"], string> = {
  link: "link",
  telefono: "telefono",
  email: "email",
  di_persona: "di persona",
};

const DECISION_STATUS = { approve: "approvato", reject: "rifiutato" } as const;

export const QUOTE_MAX_CENTS = 100_000_000; // 1.000.000,00 €
export const QUOTE_DESCRIPTION_MAX = 2000;
export const QUOTE_NAME_MIN = 2;
export const QUOTE_NO_PENDING = "Nessun preventivo in attesa di risposta";
export const QUOTE_VIA_DIALOG =
  "Per passare a «Preventivo inviato» usa «Invia preventivo»: servono importo e descrizione";

/**
 * Routing rule: "preventivo_inviato" is reached only through sendQuote (amount + description),
 * never through a generic status change. Returns the reason, or null when the change is allowed.
 */
export function manualStatusError(to: Status): string | null {
  return to === "preventivo_inviato" ? QUOTE_VIA_DIALOG : null;
}

/** Throws UserError with the Italian message; returns the trimmed description. */
export function validateQuote(amountCents: number, description: string): string {
  if (!Number.isSafeInteger(amountCents)) throw new UserError("Importo non valido");
  if (amountCents <= 0) throw new UserError("L'importo deve essere maggiore di zero");
  if (amountCents > QUOTE_MAX_CENTS) throw new UserError(`L'importo non può superare ${formatEuro(QUOTE_MAX_CENTS)}`);
  const d = (typeof description === "string" ? description : "").trim();
  if (!d) throw new UserError("Scrivi la descrizione del preventivo");
  if (d.length > QUOTE_DESCRIPTION_MAX) {
    throw new UserError(`La descrizione può contenere al massimo ${QUOTE_DESCRIPTION_MAX} caratteri`);
  }
  return d;
}

function assigneeIds(db: Db, jobId: string): string[] {
  return db.select({ userId: jobAssignee.userId }).from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId);
}

function reload(db: Db, jobId: string): Job {
  return db.select().from(job).where(eq(job.id, jobId)).get()!;
}

// ---------------------------------------------------------------------------------------------
// Operator: send / revise
// ---------------------------------------------------------------------------------------------

export type SendQuoteInput = {
  jobId: string;
  amountCents: number;
  description: string;
  byUserId: string;
  /** Status the operator saw (stale page → STALE_STATUS, nothing written). */
  expectedFrom?: Status;
};
export type SendQuoteResult = ChangeStatusResult & { version: number };

/**
 * Sends (or revises) the quote: quoteVersion + 1, amount, description, quoteSentAt, previous
 * response cleared, status → preventivo_inviato, and the `quoteTemplate` email ({{importo}},
 * {{preventivo}}, {{link}}). All job writes happen in one transaction with the status event.
 *
 * Revision while already in preventivo_inviato: recorded as a same-status event
 * (from = to = preventivo_inviato; the job page labels it "Preventivo aggiornato"), with its own email.
 * Older versions are then answered with "stale" by respondToQuote.
 */
export async function sendQuote(db: Db, input: SendQuoteInput, deps: Deps): Promise<SendQuoteResult> {
  const description = validateQuote(input.amountCents, input.description);
  const now = deps.now();
  let version = 0;
  const r = await changeStatus(
    db,
    {
      jobId: input.jobId,
      to: "preventivo_inviato",
      byUserId: input.byUserId,
      sendEmail: true,
      expectedFrom: input.expectedFrom,
      allowSame: true,
      emailOverride: getSettings(db).quoteTemplate,
      inTransaction: (_tx, current) => {
        if (isTerminal(current.status)) throw new UserError("La pratica è chiusa: non si può inviare un preventivo");
        version = current.quoteVersion + 1;
        return {
          quoteAmountCents: input.amountCents,
          quoteDescription: description,
          quoteVersion: version,
          quoteSentAt: now,
          quoteResponse: null,
        };
      },
    },
    deps,
  );
  return { ...r, version };
}

// ---------------------------------------------------------------------------------------------
// Customer: public link
// ---------------------------------------------------------------------------------------------

export type RespondInput = {
  token: string;
  version: number;
  decision: QuoteDecision;
  name: string;
  ip: string | null;
  userAgent?: string | null;
};
/**
 * `closed` (beyond the brief's four): the quote is no longer awaiting an answer although nobody
 * answered this version (no quote yet, or the status was moved on, e.g. annullato). Nothing is written.
 */
export type RespondResultKind = "ok" | "already" | "stale" | "closed" | "not_found";
export type RespondResult = { result: RespondResultKind; job: Job | null };

const respondSchema = z.object({
  token: z.string().min(1).max(200),
  version: z.number().int().min(1),
  decision: z.enum(["approve", "reject"]),
  name: z
    .string()
    .trim()
    .min(QUOTE_NAME_MIN, "Inserisci nome e cognome (almeno 2 caratteri)")
    .max(120, "Nome e cognome: al massimo 120 caratteri"),
  ip: z.string().max(100).nullable(),
  userAgent: z.string().nullish(),
});

/** Why `version` cannot be answered now, or null when it can. */
function blocked(j: Job, version: number): Exclude<RespondResultKind, "ok" | "not_found"> | null {
  if (j.quoteVersion === 0) return "closed";
  if (version !== j.quoteVersion) return "stale";
  if (j.quoteResponse && j.quoteResponse.version === j.quoteVersion) return "already";
  if (j.status !== "preventivo_inviato") return "closed";
  return null;
}

class QuoteBlocked extends Error {
  constructor(readonly kind: Exclude<RespondResultKind, "ok" | "not_found">) {
    super(kind);
  }
}

/**
 * The customer approves or rejects quote `version` from `/s/<token>` (no session: the token and
 * the version are the authorisation). `ok` writes quoteResponse {decision, name, ip, at,
 * channel: "link", version}, moves the job to approvato | rifiutato (byCustomer; the customer
 * email follows the status template's emailEnabled) and notifies the assignees. A second answer
 * is `already` (the recorded outcome is returned, nothing written or notified). The checks are
 * repeated inside the status transaction, so two concurrent answers cannot both succeed.
 */
export async function respondToQuote(db: Db, rawInput: RespondInput, deps: Deps): Promise<RespondResult> {
  const input = respondSchema.parse(rawInput);
  const found = db.select().from(job).where(eq(job.publicToken, input.token)).get();
  if (!found) return { result: "not_found", job: null };
  const early = blocked(found, input.version);
  if (early) return { result: early, job: found };

  const decision = DECISION_STATUS[input.decision];
  const at = deps.now().getTime();
  try {
    await changeStatus(
      db,
      {
        jobId: found.id,
        to: decision,
        byUserId: null,
        byCustomer: true,
        sendEmail: true,
        inTransaction: (_tx, current) => {
          const kind = blocked(current, input.version);
          if (kind) throw new QuoteBlocked(kind);
          const response: QuoteResponse = { decision, name: input.name, at, channel: "link", version: input.version };
          if (input.ip) response.ip = input.ip;
          if (input.userAgent) response.userAgent = input.userAgent.slice(0, 300);
          return { quoteResponse: response };
        },
      },
      deps,
    );
  } catch (e) {
    if (e instanceof QuoteBlocked) return { result: e.kind, job: reload(db, found.id) };
    throw e;
  }

  const amount = found.quoteAmountCents == null ? "" : ` · ${formatEuro(found.quoteAmountCents)}`;
  fireNotify(deps, {
    userIds: assigneeIds(db, found.id),
    title: `Preventivo ${decision} · ${found.code}`,
    body: `${input.name}, dalla pagina pubblica${amount}`,
    url: `/pratiche/${found.id}`,
  });
  return { result: "ok", job: reload(db, found.id) };
}

// ---------------------------------------------------------------------------------------------
// Operator: answer received by phone / email / in person
// ---------------------------------------------------------------------------------------------

export type RecordQuoteResponseInput = {
  jobId: string;
  decision: QuoteDecision;
  channel: QuoteChannel;
  byUserId: string;
  /** Default true; the status template's emailEnabled still applies. */
  sendEmail?: boolean;
  /** Quote version the operator saw; a newer one meanwhile → STALE_STATUS. */
  version?: number;
};

const recordSchema = z.object({
  jobId: z.string().min(1),
  decision: z.enum(["approve", "reject"], { error: "Scegli approvato o rifiutato" }),
  channel: z.enum(["telefono", "email", "di_persona"], { error: "Scegli il canale della risposta" }),
  byUserId: z.string().min(1),
  sendEmail: z.boolean().optional(),
  version: z.number().int().min(1).optional(),
});

/**
 * Records the customer's answer received outside the link: quoteResponse {decision, channel,
 * at, version, byUserId}, status → approvato | rifiutato by the operator; the other assignees are
 * notified. Requires a quote awaiting an answer.
 */
export async function recordQuoteResponse(
  db: Db,
  rawInput: RecordQuoteResponseInput,
  deps: Deps,
): Promise<ChangeStatusResult> {
  const input = recordSchema.parse(rawInput);
  const decision = DECISION_STATUS[input.decision];
  const at = deps.now().getTime();
  const seen = { code: "", amount: null as number | null }; // filled inside the transaction
  const r = await changeStatus(
    db,
    {
      jobId: input.jobId,
      to: decision,
      byUserId: input.byUserId,
      sendEmail: input.sendEmail ?? true,
      inTransaction: (_tx, current) => {
        if (input.version !== undefined && current.quoteVersion !== input.version) throw new UserError(STALE_STATUS);
        const kind = blocked(current, current.quoteVersion);
        if (kind === "already") throw new UserError("La risposta a questo preventivo è già registrata");
        if (kind) throw new UserError(QUOTE_NO_PENDING);
        seen.code = current.code;
        seen.amount = current.quoteAmountCents;
        return {
          quoteResponse: { decision, channel: input.channel, at, version: current.quoteVersion, byUserId: input.byUserId },
        };
      },
    },
    deps,
  );
  fireNotify(deps, {
    userIds: assigneeIds(db, input.jobId).filter((u) => u !== input.byUserId),
    title: `Preventivo ${decision} · ${seen.code}`,
    body: `Risposta ricevuta via ${CHANNEL_TEXT[input.channel]}${seen.amount == null ? "" : ` · ${formatEuro(seen.amount)}`}`,
    url: `/pratiche/${input.jobId}`,
  });
  return r;
}

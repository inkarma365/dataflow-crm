import { createHash, randomBytes } from "node:crypto";
import { unlinkSync } from "node:fs";
import path from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { attachment, device, job, jobAssignee, jobDevice, note, user, type JobSignature, type SignatureMode } from "@/db/schema";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { receiptFilename } from "@/domain/documents";
import { deviceTypeLabel } from "@/domain/intake";
import { cleanPersonName, NAME_ERROR, personNameError } from "@/domain/person-name";
import { buildWhatsAppUrl } from "@/domain/phone";
import { renderTemplate } from "@/domain/templates";
import { formatDate, formatWhen } from "@/lib/format";
import { renderReceipt } from "@/pdf/receipt";
import { saveAttachment, uploadsDir, type Attachment } from "@/server/attachments";
import { requirePublicBaseUrl, type Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fireNotify, type Job } from "@/server/jobs";
import { SMTP_MISSING } from "@/server/mailer";
import { addNote } from "@/server/notes";
import { inspectPng } from "@/server/png";
import { isPublicToken } from "@/server/public-job";
import { getSettings, type Settings } from "@/server/settings";
import { jobMessageContext } from "@/server/status";

/** Largest accepted signature image, decoded. */
export const SIGNATURE_MAX_BYTES = 300 * 1024;
/** A remote sign link is valid for 14 days from its creation. */
export const SIGN_LINK_DAYS = 14;
/** Random bytes in a sign token (base64url: 43 characters). */
export const SIGN_TOKEN_BYTES = 32;
/**
 * Actor id recorded when the customer acts through the link (attachment.createdById, note.authorId
 * of the archive note). The job page shows it as "Cliente".
 */
export const CUSTOMER_ACTOR = "cliente";

export const SIGNATURE_NOT_PNG = "Firma non valida: serve un'immagine PNG. Cancella e firma di nuovo";
export const SIGNATURE_TOO_LARGE = "Firma troppo grande (massimo 300 KB): cancella e firma di nuovo";
export const ALREADY_SIGNED = "La ricevuta è già firmata: conferma la sostituzione della firma";
export const SIGN_LINK_EMAIL_FAILED = "Invio dell'email non riuscito: copia il link o invialo su WhatsApp";

const DAY_MS = 86_400_000;
const PNG_PREFIX = "data:image/png;base64,";
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** "sullo schermo" / "online" / "su carta", for sentences ("Firmata sullo schermo da …"). */
export const SIGNATURE_MODE_TEXT: Record<SignatureMode, string> = {
  schermo: "sullo schermo",
  link: "online",
  carta: "su carta",
};

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

/**
 * Accepts only `data:image/png;base64,…` whose decoded bytes are at most 300 KB and form a
 * well-formed PNG (inspectPng: magic bytes, chunk CRCs, pixel data). Returns the bytes.
 */
export function decodeSignaturePng(dataUrl: unknown): Buffer {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(PNG_PREFIX)) throw new UserError(SIGNATURE_NOT_PNG);
  const b64 = dataUrl.slice(PNG_PREFIX.length);
  // checked before decoding, so an oversized string is never decoded
  if (b64.length > Math.ceil(SIGNATURE_MAX_BYTES / 3) * 4) throw new UserError(SIGNATURE_TOO_LARGE);
  if (b64.length % 4 !== 0 || !BASE64.test(b64)) throw new UserError(SIGNATURE_NOT_PNG);
  const buf = Buffer.from(b64, "base64");
  if (buf.length > SIGNATURE_MAX_BYTES) throw new UserError(SIGNATURE_TOO_LARGE);
  if (!inspectPng(buf)) throw new UserError(SIGNATURE_NOT_PNG);
  return buf;
}

/** The signer's name, cleaned (person-name rules: at least 2 letters, Italian errors). */
function signerNameOf(raw: unknown): string {
  const err = typeof raw === "string" ? personNameError(raw) : NAME_ERROR;
  if (err) throw new UserError(err);
  return cleanPersonName(raw as string);
}

/** Never stored: only its hash, so a used link can answer "already signed". */
export function signLinkHash(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

// ---------------------------------------------------------------------------------------------
// Writing a signature
// ---------------------------------------------------------------------------------------------

/** Internal note text archiving a signature before it is replaced (who, how, when). */
export function archivedSignatureText(sig: JobSignature, recordedBy: string | null): string {
  const details = [
    `firmata ${SIGNATURE_MODE_TEXT[sig.mode] ?? sig.mode}${sig.name ? ` da ${sig.name}` : ""} il ${formatWhen(new Date(sig.signedAt))}`,
    sig.ip ? `IP ${sig.ip}` : null,
    recordedBy ? `registrata da ${recordedBy}` : null,
    sig.scanAttachmentId ? "con scansione allegata" : null,
  ].filter(Boolean);
  return `Firma precedente sostituita: ${details.join(", ")}. L'immagine resta tra gli allegati della pratica.`;
}

type Tx = Db;

/**
 * Inside a transaction: refuses to overwrite an existing signature unless `replace`, archives
 * the previous one as a note (same transaction), closes any open sign link (its hash is kept on
 * the new signature so the link answers "already signed") and writes `job.signature`.
 */
function writeSignature(tx: Tx, current: Job, sig: JobSignature, o: { replace: boolean; actorId: string; now: Date }) {
  const previous = current.signature;
  if (previous && !o.replace) throw new UserError(ALREADY_SIGNED);
  if (previous) {
    const recordedBy = previous.byUserId
      ? (tx.select({ name: user.name }).from(user).where(eq(user.id, previous.byUserId)).get()?.name ?? "utente rimosso")
      : null;
    tx.insert(note)
      .values({
        id: crypto.randomUUID(),
        jobId: current.id,
        authorId: o.actorId,
        body: archivedSignatureText(previous, recordedBy),
        createdAt: o.now,
      })
      .run();
  }
  if (current.signToken) sig.linkHash = signLinkHash(current.signToken);
  tx.update(job)
    .set({ signature: sig, signToken: null, signTokenExpiresAt: null, updatedAt: o.now })
    .where(eq(job.id, current.id))
    .run();
}

/**
 * Runs `fn` in one synchronous transaction. A file written by saveAttachment inside it is removed
 * again when the transaction fails (the row is rolled back, the file would be orphaned).
 */
function inTransaction<T>(db: Db, fn: (tx: Tx, track: (a: Attachment) => Attachment) => T): T {
  const written: Attachment[] = [];
  try {
    // `fn` is synchronous (node:sqlite driver); the cast only satisfies drizzle's async guard type
    return db.transaction((tx) => fn(tx as unknown as Tx, (a) => (written.push(a), a)) as never) as T;
  } catch (e) {
    for (const a of written) {
      try {
        unlinkSync(/*turbopackIgnore: true*/ path.join(uploadsDir(), ...a.path.split("/")));
      } catch {}
    }
    throw e;
  }
}

const getJob = (db: Db, id: string): Job | undefined => db.select().from(job).where(eq(job.id, id)).get();

export type ScreenSignatureInput = {
  jobId: string;
  pngDataUrl: string;
  signerName: string;
  /** The operator confirmed that the existing signature is replaced. */
  replace?: boolean;
};

/**
 * Signature drawn on screen at the counter: attachment "firma" (PNG) and
 * `job.signature = {mode: "schermo", name, dataUrl, attachmentId, signedAt, byUserId}`.
 */
export function saveScreenSignature(
  db: Db,
  input: ScreenSignatureInput,
  byUserId: string | null,
  now: Date = new Date(),
): JobSignature {
  const png = decodeSignaturePng(input.pngDataUrl);
  const name = signerNameOf(input.signerName);
  return inTransaction(db, (tx, track) => {
    const current = getJob(tx, input.jobId);
    if (!current) throw new UserError("Pratica non trovata");
    if (current.signature && !input.replace) throw new UserError(ALREADY_SIGNED);
    const a = track(saveAttachment(tx, { jobId: current.id, kind: "firma", file: { buffer: png, mime: "image/png" } }, byUserId ?? CUSTOMER_ACTOR, now));
    const sig: JobSignature = {
      mode: "schermo",
      name,
      dataUrl: input.pngDataUrl,
      attachmentId: a.id,
      signedAt: now.getTime(),
      byUserId,
    };
    writeSignature(tx, current, sig, { replace: !!input.replace, actorId: byUserId ?? CUSTOMER_ACTOR, now });
    return sig;
  });
}

export type PaperSignatureInput = {
  jobId: string;
  /** An attachment "scansione_firma" of this job. */
  scanAttachmentId?: string;
  replace?: boolean;
};

/** The customer signed the printed receipt: `job.signature = {mode: "carta", scanAttachmentId?, signedAt, byUserId}`. */
export function markPaperSigned(db: Db, input: PaperSignatureInput, byUserId: string, now: Date = new Date()): JobSignature {
  return inTransaction(db, (tx) => writePaper(tx, input, byUserId, now));
}

function writePaper(tx: Tx, input: PaperSignatureInput, byUserId: string, now: Date): JobSignature {
  const current = getJob(tx, input.jobId);
  if (!current) throw new UserError("Pratica non trovata");
  if (input.scanAttachmentId) {
    const scan = tx.select().from(attachment).where(eq(attachment.id, input.scanAttachmentId)).get();
    if (!scan || scan.jobId !== current.id || scan.kind !== "scansione_firma") {
      throw new UserError("Scansione della firma non trovata: caricala di nuovo");
    }
  }
  const sig: JobSignature = {
    mode: "carta",
    ...(input.scanAttachmentId ? { scanAttachmentId: input.scanAttachmentId } : {}),
    signedAt: now.getTime(),
    byUserId,
  };
  writeSignature(tx, current, sig, { replace: !!input.replace, actorId: byUserId, now });
  return sig;
}

/**
 * Paper signature with an optional scan file (image or PDF), stored and recorded in one transaction:
 * if the signature cannot be written (e.g. already signed), the scan is not kept either.
 */
export function markPaperSignedWithScan(
  db: Db,
  input: { jobId: string; scan?: { buffer: Buffer; mime: string } | null; replace?: boolean },
  byUserId: string,
  now: Date = new Date(),
): JobSignature {
  return inTransaction(db, (tx, track) => {
    const current = getJob(tx, input.jobId);
    if (!current) throw new UserError("Pratica non trovata");
    // checked before the file is written
    if (current.signature && !input.replace) throw new UserError(ALREADY_SIGNED);
    const scan = input.scan
      ? track(saveAttachment(tx, { jobId: input.jobId, kind: "scansione_firma", file: input.scan }, byUserId, now))
      : null;
    return writePaper(tx, { jobId: input.jobId, scanAttachmentId: scan?.id, replace: input.replace }, byUserId, now);
  });
}

// ---------------------------------------------------------------------------------------------
// Remote link
// ---------------------------------------------------------------------------------------------

export type SignLinkResult = {
  token: string;
  /** `${baseUrl}/firma/<token>` */
  url: string;
  expiresAt: Date;
  /** The address the email went to; null when the customer has no email or the send failed. */
  emailedTo: string | null;
  /** Italian reason when the customer has an email but it could not be sent. */
  emailError: string | null;
  /** wa.me link with a short Italian text and the URL; null when the phone is missing/invalid. */
  whatsappUrl: string | null;
};

/**
 * Creates (or replaces) the remote sign link: a 32-byte `signToken` valid 14 days, then emails it
 * to the customer with the customer copy of the receipt attached. With no email (or a failed send)
 * the link still exists: the operator copies it or sends it on WhatsApp. A timeline note records it.
 * An already signed job needs `replace` (the old signature is archived when the new one arrives).
 */
export async function createSignLink(
  db: Db,
  jobId: string,
  deps: Deps,
  opts: { byUserId: string; replace?: boolean },
): Promise<SignLinkResult> {
  const ctx = jobMessageContext(db, jobId, deps.baseUrl);
  if (!ctx) throw new UserError("Pratica non trovata");
  if (ctx.job.signature && !opts.replace) throw new UserError(ALREADY_SIGNED);
  requirePublicBaseUrl(); // production without PUBLIC_BASE_URL: never send a localhost link

  const now = deps.now();
  const token = randomBytes(SIGN_TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now.getTime() + SIGN_LINK_DAYS * DAY_MS);
  db.update(job).set({ signToken: token, signTokenExpiresAt: expiresAt, updatedAt: now }).where(eq(job.id, jobId)).run();

  const { vars } = ctx;
  const url = `${deps.baseUrl.replace(/\/+$/, "")}/firma/${token}`;
  const until = formatDate(expiresAt);
  const email = ctx.customer.email?.trim() || null;
  let emailedTo: string | null = null;
  let emailError: string | null = null;
  if (email) {
    try {
      const pdf = await renderReceipt(db, jobId, { copies: "cliente", baseUrl: deps.baseUrl, now });
      await deps.mailer.send({
        to: email,
        subject: `Firma la ricevuta — pratica ${vars.codice}`,
        text:
          `Gentile ${vars.cliente},\n\n` +
          `per completare la presa in carico del suo ${vars.dispositivo} (pratica ${vars.codice}) ` +
          `le chiediamo di leggere le condizioni di servizio e firmare la ricevuta online:\n\n${url}\n\n` +
          `Il link è personale e valido fino al ${until}. In allegato trova la ricevuta con le condizioni.\n\n` +
          `Un cordiale saluto,\n${vars.azienda}`,
        attachments: [{ filename: receiptFilename(vars.codice), content: pdf }],
      });
      emailedTo = email;
    } catch (e) {
      console.error("[createSignLink]", e);
      emailError = e instanceof Error && e.message === SMTP_MISSING ? SMTP_MISSING : SIGN_LINK_EMAIL_FAILED;
    }
  }
  const whatsappUrl = buildWhatsAppUrl(
    ctx.customer.phone,
    `Buongiorno ${vars.cliente}, per completare la presa in carico della pratica ${vars.codice} ` +
      `la invitiamo a firmare la ricevuta qui: ${url} (link valido fino al ${until}). ${vars.azienda}`,
  );
  addNote(
    db,
    {
      jobId,
      authorId: opts.byUserId,
      body: emailedTo
        ? `Link per la firma inviato a ${emailedTo} (valido fino al ${until})`
        : `Link per la firma creato (valido fino al ${until}): ${email ? "invio dell'email non riuscito" : "il cliente non ha un'email"}`,
    },
    now,
  );
  return { token, url, expiresAt, emailedTo, emailError, whatsappUrl };
}

export type SignByTokenInput = {
  token: string;
  pngDataUrl: string;
  signerName: string;
  ip: string | null;
  userAgent?: string | null;
};
export type SignByTokenResult = "ok" | "expired" | "used" | "not_found";

/** Job whose current signature was recorded while the link `token` was open. */
function jobSignedWithLink(db: Db, token: string): Job | undefined {
  return db
    .select()
    .from(job)
    .where(sql`json_extract(${job.signature}, '$.linkHash') = ${signLinkHash(token)}`)
    .get();
}

/**
 * The customer signs from `/firma/<token>` (no session: the token is the authorisation).
 * `ok` stores the attachment "firma" and `job.signature = {mode: "link", name, dataUrl, attachmentId,
 * signedAt, ip, userAgent, byUserId: null}`, clears the token and notifies the assignees. The check
 * and the write happen in one synchronous transaction, so a double submit gets `used` and writes
 * nothing. Invalid name or image → UserError (nothing written, the link stays valid).
 */
export function signByToken(db: Db, input: SignByTokenInput, deps: Deps): SignByTokenResult {
  if (typeof input.token !== "string" || !isPublicToken(input.token)) return "not_found";
  const png = decodeSignaturePng(input.pngDataUrl);
  const name = signerNameOf(input.signerName);
  const now = deps.now();

  const out = inTransaction(db, (tx, track): { kind: SignByTokenResult; job?: Job } => {
    const current = tx.select().from(job).where(eq(job.signToken, input.token)).get();
    if (!current) return { kind: jobSignedWithLink(tx, input.token) ? "used" : "not_found" };
    if (!current.signTokenExpiresAt || current.signTokenExpiresAt.getTime() < now.getTime()) return { kind: "expired" };
    const a = track(
      saveAttachment(tx, { jobId: current.id, kind: "firma", file: { buffer: png, mime: "image/png" } }, CUSTOMER_ACTOR, now),
    );
    const sig: JobSignature = {
      mode: "link",
      name,
      dataUrl: input.pngDataUrl,
      attachmentId: a.id,
      signedAt: now.getTime(),
      byUserId: null,
    };
    if (input.ip) sig.ip = input.ip.slice(0, 64);
    if (input.userAgent) sig.userAgent = input.userAgent.slice(0, 300);
    // the operator confirmed the replacement when creating this link
    writeSignature(tx, current, sig, { replace: true, actorId: CUSTOMER_ACTOR, now });
    return { kind: "ok", job: current };
  });

  if (out.kind === "ok" && out.job) {
    const userIds = db
      .select({ userId: jobAssignee.userId })
      .from(jobAssignee)
      .where(eq(jobAssignee.jobId, out.job.id))
      .all()
      .map((r) => r.userId);
    fireNotify(deps, {
      userIds,
      title: `Ricevuta firmata · ${out.job.code}`,
      body: `${name} ha firmato online la ricevuta di presa in carico`,
      url: `/pratiche/${out.job.id}`,
    });
  }
  return out.kind;
}

// ---------------------------------------------------------------------------------------------
// Public page data
// ---------------------------------------------------------------------------------------------

type SignPageCompany = Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
type SignPageBase = { code: string; workspace: Workspace; workspaceLabel: string; company: SignPageCompany };
export type SignPageDevice = {
  type: string;
  brand: string | null;
  model: string | null;
  capacity: string | null;
  /** Serial or DF- code (what the customer finds on the receipt and the label). */
  identifier: string;
};

/**
 * What `/firma/<token>` may show: code, workspace, intake date, devices with their identifiers,
 * the workspace conditions and the company contacts. Never the secret, notes, problem description,
 * customer contacts or operator names.
 */
export type SignPage =
  | { state: "not_found"; company: SignPageCompany }
  | (SignPageBase & { state: "used"; signedAt: Date })
  | (SignPageBase & { state: "expired"; expiredAt: Date })
  | (SignPageBase & {
      state: "active";
      createdAt: Date;
      expiresAt: Date;
      devices: SignPageDevice[];
      /** Workspace conditions with {{custodyDays}} / {{workCopyDays}} filled in. */
      conditions: string;
    });

export function loadSignPage(db: Db, token: string, now: Date = new Date()): SignPage {
  const settings = getSettings(db);
  const c = settings.company;
  const company: SignPageCompany = {
    name: c.name,
    legalName: c.legalName,
    vat: c.vat,
    address: c.address,
    phone: c.phone,
    email: c.email,
    website: c.website,
  };
  if (!isPublicToken(token)) return { state: "not_found", company };
  const base = (j: Job): SignPageBase => ({ code: j.code, workspace: j.workspace, workspaceLabel: WORKSPACES[j.workspace].label, company });

  const j = db.select().from(job).where(eq(job.signToken, token)).get();
  if (!j) {
    const signed = jobSignedWithLink(db, token);
    return signed?.signature ? { ...base(signed), state: "used", signedAt: new Date(signed.signature.signedAt) } : { state: "not_found", company };
  }
  if (!j.signTokenExpiresAt || j.signTokenExpiresAt.getTime() < now.getTime()) {
    return { ...base(j), state: "expired", expiredAt: j.signTokenExpiresAt ?? now };
  }
  const devices = db
    .select({ type: device.type, brand: device.brand, model: device.model, capacity: device.capacity, serial: device.serial })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, j.id))
    .orderBy(asc(jobDevice.position))
    .all()
    .map((d) => ({ type: deviceTypeLabel(d.type), brand: d.brand, model: d.model, capacity: d.capacity, identifier: d.serial }));
  return {
    ...base(j),
    state: "active",
    createdAt: j.createdAt,
    expiresAt: j.signTokenExpiresAt,
    devices,
    conditions: renderTemplate(settings.conditions[j.workspace], {
      custodyDays: String(settings.custodyDays),
      workCopyDays: String(settings.workCopyDays),
    }),
  };
}

/** Attachment of this job and kind, or null (job page links to /api/files/<id>). */
export function signatureAttachment(db: Db, jobId: string, id: string | undefined, kind: "firma" | "scansione_firma") {
  if (!id) return null;
  return db
    .select({ id: attachment.id, mime: attachment.mime })
    .from(attachment)
    .where(and(eq(attachment.id, id), eq(attachment.jobId, jobId), eq(attachment.kind, kind)))
    .get() ?? null;
}

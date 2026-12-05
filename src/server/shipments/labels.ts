/** Label PDFs and tracking: download with backoff, storage, the label email, manual and worker retries. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import type { LabelFile } from "@/domain/shipping";
import { uploadsDir } from "@/server/attachments";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import type { PaccofacileClient } from "@/server/paccofacile/types";
import { addSystemNote, isShipmentBusy, load, loadJob, logSafe, NOTE_SUBJECT, OF_SHIPMENT, recoverInterrupted, requireClient, sameOrigin, SYSTEM_ACTOR, update, withLock, type Shipment } from "./core";
import { idInput } from "./inputs";
import { sendShipmentEmail } from "./messages";
import { viewOf, type ShipmentResult } from "./view";

/** Label retry delays in minutes: 1, 2, 5, 10, then every 30; stops 24 h after the purchase. */
export const LABEL_BACKOFF_MINUTES = [1, 2, 5, 10, 30] as const;
export const LABEL_GIVE_UP_MS = 24 * 60 * 60_000;

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

/** Next attempt after `attempts` failed ones, or null once 24 h have passed since the purchase. */
export function nextLabelAttempt(attempts: number, purchasedAt: Date | null, now: Date): Date | null {
  if (purchasedAt && now.getTime() - purchasedAt.getTime() >= LABEL_GIVE_UP_MS) return null;
  const minutes = LABEL_BACKOFF_MINUTES[Math.min(Math.max(attempts, 1), LABEL_BACKOFF_MINUTES.length) - 1];
  return new Date(now.getTime() + minutes * 60_000);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "documento";

/** Writes the PDFs under `${DATA_DIR}/uploads/<jobId>/spedizioni/`; paths stored relative to the uploads dir. */
function writeLabelFiles(s: Shipment, docs: { kind: string; format: string; content: Buffer }[]): LabelFile[] {
  const pdfs = docs.filter((d) => d.content.toString("latin1", 0, 5) === "%PDF-");
  if (pdfs.length === 0) return [];
  const rel = path.posix.join(s.jobId, "spedizioni");
  const dir = path.join(uploadsDir(), rel);
  mkdirSync(dir, { recursive: true });
  return pdfs.map((d, i) => {
    const name = `${s.id}-${i + 1}-${slug(d.kind)}.pdf`;
    writeFileSync(path.join(dir, name), d.content);
    return { kind: d.kind, path: path.posix.join(rel, name) };
  });
}

type LabelStepResult = { shipment: Shipment; emailSent: boolean };

/**
 * One label attempt (lock held). For `pagata`: `label` → PDFs saved → `detail` for the tracking →
 * `etichetta_pronta`. For `etichetta_pronta` without tracking: `detail` only. Not ready / failed:
 * backoff (never an error); after 24 h the automatic retries stop (status unchanged, UI notice).
 * Jobs cancelled (`annullato`): nothing downloaded or written.
 * Emails, once each: pickup with `printerRequired` → "Ecco l'etichetta" with the PDF
 * (`customerLabelSentAt`); return with its first tracking → "In viaggio" (`customerNotifiedAt`).
 */
export async function labelStep(db: Db, id: string, client: PaccofacileClient, actor: string, deps: Deps): Promise<LabelStepResult> {
  let s = load(db, id);
  const j = loadJob(db, s.jobId);
  if (j.status === "annullato" || s.labelPurgedAt || !s.pfShipmentId) return { shipment: s, emailSent: false };
  const needLabel = s.status === "pagata";
  const needTracking = s.status === "etichetta_pronta" && s.trackingNumbers.length === 0;
  const labelEmailDue = s.direction === "ritiro" && s.printerRequired && !s.customerLabelSentAt && s.labelFiles.length > 0 && s.status === "etichetta_pronta";
  if (!needLabel && !needTracking && !labelEmailDue) return { shipment: s, emailSent: false };
  const now = deps.now();
  const attempts = s.labelAttempts + 1;

  const retryLater = () => {
    const next = nextLabelAttempt(attempts, s.purchasedAt, now);
    if (next === null && s.labelNextAttemptAt !== null && needLabel) {
      addSystemNote(db, s.jobId, actor, "Paccofacile non ha ancora preparato l'etichetta dopo 24 ore: aprila da Paccofacile.", now);
    }
    return update(db, s.id, { labelAttempts: attempts, labelNextAttemptAt: next, updatedAt: now });
  };

  // saved in the other environment (Prova / Reale) or by another account: its id means nothing to this client
  if ((needLabel || needTracking) && !sameOrigin(s, client)) return { shipment: retryLater(), emailSent: false };
  let files: LabelFile[] | null = null;
  if (needLabel) {
    try {
      const res = await client.label(s.pfShipmentId);
      if (res.ready) files = writeLabelFiles(s, res.documents);
    } catch (e) {
      console.error(`[shipments] etichetta non disponibile per ${s.id}:`, logSafe(e));
    }
    if (!files || files.length === 0) return { shipment: retryLater(), emailSent: false };
  }

  let tracking = s.trackingNumbers;
  if (needLabel || needTracking) {
    try {
      const d = await client.detail(s.pfShipmentId);
      if (d.trackingNumbers.length) tracking = d.trackingNumbers;
    } catch (e) {
      console.error(`[shipments] dettaglio non disponibile per ${s.id}:`, logSafe(e));
    }
    const firstTracking = s.trackingNumbers.length === 0 && tracking.length > 0;
    // the job may have moved on during the calls (riconsegnato → consegnata, annullata): keep that
    const moved = load(db, s.id).status !== s.status;
    s = update(db, s.id, {
      ...(files ? { labelFiles: files, ...(moved ? {} : { status: "etichetta_pronta" as const }) } : {}),
      trackingNumbers: tracking,
      labelAttempts: attempts,
      labelNextAttemptAt: tracking.length ? null : nextLabelAttempt(attempts, s.purchasedAt, now),
      updatedAt: now,
    });
    if (files) addSystemNote(db, s.jobId, actor, `Etichetta pronta: ${NOTE_SUBJECT[s.direction].toLowerCase()} con ${s.carrier ?? "il corriere"}${tracking.length ? `, tracking ${tracking.join(", ")}` : ""}`, now);
    else if (firstTracking) addSystemNote(db, s.jobId, actor, `Tracking ${OF_SHIPMENT[s.direction]}: ${tracking.join(", ")}`, now);

    if (s.direction === "ritorno" && firstTracking && !s.customerNotifiedAt) {
      if (await sendShipmentEmail(db, s, "in_viaggio", deps, actor)) {
        s = update(db, s.id, { customerNotifiedAt: deps.now() });
        addSystemNote(db, s.jobId, actor, "Email «In viaggio» inviata al cliente", deps.now());
        return { shipment: s, emailSent: true };
      }
      return { shipment: s, emailSent: false };
    }
  }

  if (s.direction === "ritiro" && s.printerRequired && !s.customerLabelSentAt && s.labelFiles.length > 0) {
    const docs = labelAttachments(s, loadJob(db, s.jobId).code);
    if (docs.length && (await sendShipmentEmail(db, s, "etichetta", deps, actor, docs))) {
      s = update(db, s.id, { customerLabelSentAt: deps.now() });
      addSystemNote(db, s.jobId, actor, "Etichetta inviata al cliente via email", deps.now());
      return { shipment: s, emailSent: true };
    }
  }
  return { shipment: s, emailSent: false };
}

/** The stored label PDFs as email attachments (missing files are skipped). */
export function labelAttachments(s: Shipment, code: string): { filename: string; content: Buffer }[] {
  const out: { filename: string; content: Buffer }[] = [];
  s.labelFiles.forEach((f, i) => {
    const abs = labelAbsPath(f);
    if (!abs) return;
    try {
      out.push({ filename: `etichetta-${code}${s.labelFiles.length > 1 ? `-${i + 1}` : ""}.pdf`, content: readFileSync(abs) });
    } catch {
      // file removed meanwhile: nothing to attach
    }
  });
  return out;
}

/** Absolute path of a stored label, or null when it would leave the uploads dir. */
export function labelAbsPath(f: LabelFile): string | null {
  const root = uploadsDir();
  const abs = path.resolve(/*turbopackIgnore: true*/ root, f.path);
  return abs.startsWith(root + path.sep) ? abs : null;
}

const refreshInput = z.object({ shipmentId: idInput }).strict();
export type RefreshLabelInput = z.input<typeof refreshInput>;

/** "Riprova ora" (and every opening of the card): one label / tracking attempt now. */
export async function refreshLabel(db: Db, raw: RefreshLabelInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = refreshInput.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = recoverInterrupted(db, load(db, v.shipmentId), deps.now(), byUserId);
    if (loadJob(db, s.jobId).status === "annullato") throw new UserError("La pratica è annullata: l'etichetta non si scarica più.");
    const client = requireClient(db, deps);
    const r = await labelStep(db, s.id, client, byUserId, deps);
    return { shipment: viewOf(db, r.shipment, deps), emailSent: r.emailSent, creditCents: null };
  });
}

/**
 * Worker: one attempt for a due shipment, unless a request on it is running (then it is left for
 * the next tick). Returns whether an attempt was made.
 */
export async function workerLabelAttempt(db: Db, id: string, client: PaccofacileClient, deps: Deps): Promise<boolean> {
  if (isShipmentBusy(id)) return false;
  await withLock(id, () => labelStep(db, id, client, SYSTEM_ACTOR, deps));
  return true;
}

/** After the purchase: the customer email on request, delivered, cancelled and the way out of `errore`. */
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { SHIPPING_TEMPLATE_LABELS } from "@/domain/defaults";
import { errorResolutions, type ErrorResolution } from "@/domain/shipping";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { addSystemNote, done, load, loadJob, logSafe, NOTE_SUBJECT, recoverInterrupted, subjectDone, update, withLock } from "./core";
import { idInput, idOnly } from "./inputs";
import { labelAttachments, labelStep } from "./labels";
import { sendShipmentEmail } from "./messages";
import { createReturnEvent } from "./purchase";
import { toShipmentView, viewOf, type ShipmentResult, type ShipmentView } from "./view";

export const NO_SHIPMENT_EMAIL = "Per questa spedizione non c'è un'email da inviare ora.";
export const CUSTOMER_WITHOUT_EMAIL = "Il cliente non ha un'email.";

/**
 * "Invia etichetta al cliente" / "Invia di nuovo l'email": the email that fits the shipment now
 * (`customerEmailKind`), the label PDF attached only to the label one. A failed send is an error.
 */
export async function sendShipmentNotice(db: Db, raw: { shipmentId: string }, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    const j = loadJob(db, s.jobId);
    if (j.status === "annullato") throw new UserError("La pratica è annullata.");
    const kind = toShipmentView(s, deps.now()).emailKind;
    if (!kind) throw new UserError(NO_SHIPMENT_EMAIL);
    if (!j.customer.email?.trim()) throw new UserError(CUSTOMER_WITHOUT_EMAIL);
    const docs = kind === "etichetta" ? labelAttachments(s, j.code) : undefined;
    if (docs && docs.length === 0) throw new UserError("Il file dell'etichetta non c'è più: scaricala da Paccofacile.");
    if (!(await sendShipmentEmail(db, s, kind, deps, byUserId, docs))) throw new UserError("Email non inviata. Riprova tra poco.");
    const at = deps.now();
    const row = update(db, s.id, kind === "etichetta" ? { customerLabelSentAt: at } : { customerNotifiedAt: at });
    addSystemNote(db, s.jobId, byUserId, `Email «${SHIPPING_TEMPLATE_LABELS[kind]}» inviata al cliente`, at);
    return { shipment: viewOf(db, row, deps), emailSent: true, creditCents: null };
  });
}

// ---------------------------------------------------------------------------------------------
// Delivered / cancelled
// ---------------------------------------------------------------------------------------------

/** "Pacco arrivato" / "Segna come consegnata": only a paid shipment (UX §5.4). */
export async function markDelivered(db: Db, raw: { shipmentId: string }, byUserId: string, deps: Deps): Promise<ShipmentView> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    if (s.status === "consegnata") throw new UserError("La spedizione è già consegnata.");
    if (!s.purchasedAt || s.status === "annullata") throw new UserError("Si può segnare come consegnata solo una spedizione pagata.");
    const now = deps.now();
    const row = update(db, s.id, { status: "consegnata", deliveredAt: now, labelNextAttemptAt: null, updatedAt: now });
    addSystemNote(db, s.jobId, byUserId, s.direction === "ritiro" ? "Ritiro consegnato: pacco arrivato in laboratorio" : "Spedizione al cliente consegnata", now);
    return viewOf(db, row, deps);
  });
}

/**
 * Cancels the shipment here (Paccofacile has no cancellation API). Before the purchase nothing was
 * charged; after it the refund is asked on Paccofacile (`refundOnPaccofacile`).
 */
export async function cancelShipment(
  db: Db,
  raw: { shipmentId: string },
  byUserId: string,
  deps: Deps,
): Promise<{ shipment: ShipmentView; refundOnPaccofacile: boolean }> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const now = deps.now();
    // a `buy` interrupted by a restart (worker not passed yet) may have been charged: as `errore`
    // it counts as paid below, so the note asks for the refund on Paccofacile
    const s = recoverInterrupted(db, load(db, v.shipmentId), now, byUserId);
    if (s.status === "consegnata" || s.status === "annullata") throw new UserError("La spedizione è conclusa.");
    const row = update(db, s.id, { status: "annullata", labelNextAttemptAt: null, updatedAt: now });
    const paid = !!s.purchasedAt || (!!s.buyStartedAt && s.status === "errore");
    addSystemNote(
      db,
      s.jobId,
      byUserId,
      paid ? `${subjectDone(s.direction, "annullato")} qui: per il rimborso chiedi l'annullamento su Paccofacile` : subjectDone(s.direction, "annullato"),
      now,
    );
    return { shipment: viewOf(db, row, deps), refundOnPaccofacile: paid };
  });
}

const resolveInput = z.object({ shipmentId: idInput, outcome: z.enum(["non_creata", "non_pagata", "pagata"]) }).strict();
export type ResolveShipmentErrorInput = z.input<typeof resolveInput>;

/**
 * Way out of `errore` after the operator checked the shipment on Paccofacile (never automatic):
 * - "non_creata" (no Paccofacile id): back to `bozza`, the request can be sent again;
 * - "non_pagata" (with an id): `creata`, so "Paga" buys it (no second save);
 * - "pagata" (with an id): `pagata`, purchase recorded and the label fetched (worker and now).
 * "Annulla qui" is `cancelShipment`. Each choice writes a timeline note.
 */
export async function resolveShipmentError(db: Db, raw: ResolveShipmentErrorInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = resolveInput.parse(raw);
  const outcome: ErrorResolution = v.outcome;
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    if (s.status !== "errore") throw new UserError("La spedizione non è più da controllare: aggiorna la pagina.");
    if (!errorResolutions(s).includes(outcome)) {
      throw new UserError(
        outcome === "non_creata"
          ? "Questa spedizione ha già un numero Paccofacile: indica se risulta pagata o no."
          : "Questa spedizione non ha un numero Paccofacile: non può risultare creata o pagata qui.",
      );
    }
    const now = deps.now();
    const d = s.direction;
    const subject = NOTE_SUBJECT[d];
    if (outcome === "non_creata") {
      const row = update(db, s.id, { status: "bozza", saveStartedAt: null, buyStartedAt: null, lastError: null, updatedAt: now });
      addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} non ${done(d, "creato")}. Torna in bozza: si può richiedere di nuovo.`, now);
      return { shipment: viewOf(db, row, deps), emailSent: false, creditCents: null };
    }
    if (outcome === "non_pagata") {
      const row = update(db, s.id, { status: "creata", buyStartedAt: null, lastError: null, updatedAt: now });
      addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} ${done(d, "creato")} ma non ${done(d, "pagato")}. Da pagare.`, now);
      return { shipment: viewOf(db, row, deps), emailSent: false, creditCents: null };
    }
    let row = update(db, s.id, {
      status: "pagata",
      purchasedAt: s.buyStartedAt ?? now,
      labelAttempts: 0,
      labelNextAttemptAt: now,
      lastError: null,
      updatedAt: now,
    });
    addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} ${done(d, "pagato")}. Recupero l'etichetta.`, now);
    if (row.direction === "ritorno") createReturnEvent(db, row, byUserId, deps);
    let emailSent = false;
    const client = deps.shipping(db);
    if (client && client.environment === row.environment) {
      try {
        const r = await labelStep(db, row.id, client, byUserId, deps);
        row = r.shipment;
        emailSent = r.emailSent;
      } catch (e) {
        console.error(`[shipments] etichetta non scaricata dopo la verifica per ${row.id}:`, logSafe(e));
      }
    }
    return { shipment: viewOf(db, row, deps), emailSent, creditCents: null };
  });
}

/** Customer messages about a shipment: the WhatsApp link and the shipping emails. */
import type { Db } from "@/db/client";
import type { ShippingTemplateKey } from "@/domain/defaults";
import { buildWhatsAppUrl } from "@/domain/phone";
import { RANGE_IN_SENTENCE } from "@/domain/pickup-dates";
import { displayStatus } from "@/domain/shipping";
import { renderTemplate } from "@/domain/templates";
import { trackingUrl } from "@/domain/tracking-links";
import type { Deps } from "@/server/deps";
import { getSettings } from "@/server/settings";
import { jobMessageContext } from "@/server/status";
import { addSystemNote, logSafe, longPickupDate, type Shipment } from "./core";

// ---------------------------------------------------------------------------------------------
// Emails and WhatsApp
// ---------------------------------------------------------------------------------------------

/**
 * "Avvisa su WhatsApp": date and time slot of a booked pickup, or the departure and tracking of a
 * return ("in arrivo" until the carrier gives one). Null otherwise, or without a valid phone.
 */
export function shipmentWhatsAppUrl(db: Db, s: Shipment, baseUrl: string, now: Date): string | null {
  if (s.status !== "pagata" && s.status !== "etichetta_pronta") return null;
  if (s.direction === "ritiro" && displayStatus(s, now) === "in_transito") return null;
  const text = getSettings(db).shippingTemplates[s.direction === "ritiro" ? "ritiro_prenotato" : "in_viaggio"].whatsapp;
  const ctx = jobMessageContext(db, s.jobId, baseUrl);
  if (!text || !ctx) return null;
  const vars = { ...ctx.vars, ...shippingVars(s, ctx.vars.link) };
  return buildWhatsAppUrl(ctx.customer.phone, renderTemplate(text, { ...vars, tracking: vars.tracking || "in arrivo" }));
}

/** Shipping placeholders: never cost or margin. `{{link_tracking}}` falls back to the public page. */
export function shippingVars(s: Pick<Shipment, "carrier" | "pickupDate" | "pickupRange" | "trackingNumbers">, publicLink: string): Record<string, string> {
  return {
    corriere: s.carrier ?? "",
    data_ritiro: s.pickupDate ? longPickupDate(s.pickupDate) : "",
    fascia: s.pickupRange ? RANGE_IN_SENTENCE[s.pickupRange] : "",
    tracking: s.trackingNumbers.join(", "),
    link_tracking: trackingUrl(s.carrier, s.trackingNumbers[0]) ?? publicLink,
  };
}

/**
 * Sends a shipping template to the customer (no email → false). A failed send is logged and leaves
 * a timeline note; it never fails the shipment step.
 */
export async function sendShipmentEmail(
  db: Db,
  s: Shipment,
  key: ShippingTemplateKey,
  deps: Deps,
  actor: string,
  attachments?: { filename: string; content: Buffer }[],
): Promise<boolean> {
  const ctx = jobMessageContext(db, s.jobId, deps.baseUrl);
  const to = ctx?.customer.email?.trim();
  if (!ctx || !to) return false;
  const tpl = getSettings(db).shippingTemplates[key];
  const vars = { ...ctx.vars, ...shippingVars(s, ctx.vars.link) };
  try {
    await deps.mailer.send({ to, subject: renderTemplate(tpl.subject, vars), text: renderTemplate(tpl.body, vars), ...(attachments ? { attachments } : {}) });
    return true;
  } catch (e) {
    console.error(`[shipments] email "${key}" non inviata per ${ctx.job.code}:`, logSafe(e));
    addSystemNote(db, s.jobId, actor, `Email al cliente non inviata (${key === "etichetta" ? "etichetta" : key === "in_viaggio" ? "spedizione in viaggio" : "ritiro prenotato"}): riprova più tardi.`, deps.now());
    return false;
  }
}

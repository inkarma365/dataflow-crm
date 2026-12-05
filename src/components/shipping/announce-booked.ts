import { toast } from "sonner";
import { longDay, RANGE_IN_SENTENCE } from "@/domain/pickup-dates";
import { PICKUP_RANGE_LABELS } from "@/domain/shipping";
import type { ShipmentView } from "@/server/shipments";

/**
 * Outcome toast of a confirmation or payment (UX §12.3): "Ritiro prenotato: GLS, mercoledì 9
 * dicembre in mattinata." / "Spedizione prenotata: BRT passa in laboratorio lunedì 14 dicembre,
 * pomeriggio." [Stampa etichetta]; a shipment left to pay says so.
 */
export function announceBooked(s: ShipmentView, payLater = false): void {
  if (s.status === "creata") {
    toast(payLater ? "Spedizione salvata: da pagare." : "Credito insufficiente: spedizione salvata, da pagare.");
    return;
  }
  const wa = s.whatsappUrl;
  const whatsapp = wa ? { label: "Avvisa su WhatsApp", onClick: () => window.open(wa, "_blank", "noopener") } : undefined;
  if (s.direction === "ritiro") {
    const when = s.pickupDate ? `, ${longDay(s.pickupDate)}${s.pickupRange ? ` ${RANGE_IN_SENTENCE[s.pickupRange]}` : ""}` : "";
    toast.success(`Ritiro prenotato: ${s.carrier ?? "corriere"}${when}.`, { action: whatsapp });
    return;
  }
  const day = s.pickupDate ? ` ${longDay(s.pickupDate)}${s.pickupRange ? `, ${PICKUP_RANGE_LABELS[s.pickupRange]}` : ""}` : "";
  const label = s.labelUrl;
  toast.success(`Spedizione prenotata: ${s.carrier ?? "il corriere"} passa in laboratorio${day}.`, {
    // printing comes first; WhatsApp stays in the card's menu
    action: label ? { label: "Stampa etichetta", onClick: () => window.open(label, "_blank", "noopener") } : whatsapp,
  });
}

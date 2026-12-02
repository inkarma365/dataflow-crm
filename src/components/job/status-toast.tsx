"use client";

import { toast } from "sonner";
import type { EmailStatus } from "@/server/status";
import { WHATSAPP_UNAVAILABLE, WhatsAppButton } from "./whatsapp-button";

const EMAIL_RESULT: Record<EmailStatus, string> = {
  inviata: "Email inviata al cliente.",
  non_inviata_no_email: "Email non inviata: il cliente non ha un'email.",
  disattivata: "Email al cliente non inviata.",
  errore: "Invio dell'email non riuscito: avvisa il cliente in altro modo.",
};

/** Success toast after a status change (or a quote): email outcome + "Avvisa su WhatsApp". */
export function showStatusToast(
  r: { eventId: string; label: string; emailStatus: EmailStatus; whatsappUrl: string | null },
  title = `Stato: ${r.label}`,
) {
  const emailLine = EMAIL_RESULT[r.emailStatus];
  const id = toast.success(title, {
    description: r.whatsappUrl ? emailLine : `${emailLine} WhatsApp: ${WHATSAPP_UNAVAILABLE.toLowerCase()}.`,
    duration: 12_000,
    action: (
      <WhatsAppButton url={r.whatsappUrl} eventId={r.eventId} size="sm" className="ml-auto" onDone={() => toast.dismiss(id)} />
    ),
  });
}

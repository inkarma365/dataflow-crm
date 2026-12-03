"use client";

import { CalendarPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { EmailStatus } from "@/server/status";
import { WHATSAPP_UNAVAILABLE, WhatsAppButton } from "./whatsapp-button";

const EMAIL_RESULT: Record<EmailStatus, string> = {
  inviata: "Email inviata al cliente.",
  non_inviata_no_email: "Email non inviata: il cliente non ha un'email.",
  disattivata: "Email al cliente non inviata.",
  errore: "Invio dell'email non riuscito: avvisa il cliente in altro modo.",
};

/** A second action next to WhatsApp, e.g. "Fissa il ritiro" after Pronto. */
export type StatusToastFollowUp = { label: string; onClick: () => void };

/** Success toast after a status change (or a quote): email outcome + "Avvisa su WhatsApp". */
export function showStatusToast(
  r: { eventId: string; label: string; emailStatus: EmailStatus; whatsappUrl: string | null },
  title = `Stato: ${r.label}`,
  followUp?: StatusToastFollowUp,
) {
  const emailLine = EMAIL_RESULT[r.emailStatus];
  const id = toast.success(title, {
    description: r.whatsappUrl ? emailLine : `${emailLine} WhatsApp: ${WHATSAPP_UNAVAILABLE.toLowerCase()}.`,
    duration: 12_000,
    action: followUp ? (
      <div className="ml-auto flex shrink-0 flex-col items-stretch gap-1.5">
        <WhatsAppButton url={r.whatsappUrl} eventId={r.eventId} size="sm" onDone={() => toast.dismiss(id)} />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-11 md:h-7"
          onClick={() => {
            toast.dismiss(id);
            followUp.onClick();
          }}
        >
          <CalendarPlus aria-hidden />
          {followUp.label}
        </Button>
      </div>
    ) : (
      <WhatsAppButton url={r.whatsappUrl} eventId={r.eventId} size="sm" className="ml-auto" onDone={() => toast.dismiss(id)} />
    ),
  });
}

"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { PACCOFACILE_TOPUP_URL } from "@/components/shipping/credit-indicator";
import { requoteText } from "@/components/shipping/requote-text";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ErrorResolution } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import type { PickupProposal } from "@/server/shipments";

/** "Apri su Paccofacile": the operator's area (shipments are found there by number). */
export const PACCOFACILE_AREA_URL = PACCOFACILE_TOPUP_URL;

export const RESOLUTION: Record<ErrorResolution, { label: string; title: string; text: string; confirm: string }> = {
  non_creata: {
    label: "Non risulta creata, riprova",
    title: "La spedizione non risulta su Paccofacile?",
    text: "Torna in bozza: potrai richiederla di nuovo. Nella cronologia resta una nota.",
    confirm: "Torna in bozza",
  },
  non_pagata: {
    label: "Non risulta pagata",
    title: "Su Paccofacile la spedizione non è pagata?",
    text: "Diventa «Da pagare»: con «Paga» si acquista senza crearla di nuovo. Nella cronologia resta una nota.",
    confirm: "Segna da pagare",
  },
  pagata: {
    label: "Risulta pagata",
    title: "Su Paccofacile la spedizione risulta pagata?",
    text: "Si segna come pagata e si recupera l'etichetta. Nessun nuovo addebito. Nella cronologia resta una nota.",
    confirm: "Segna come pagata",
  },
};

/** "Paga" when the saved pickup day is gone: confirm the new day and price before paying. */
export function RequoteDialog({
  requote,
  onClose,
  busy,
  onPay,
}: {
  requote: PickupProposal | null;
  onClose: () => void;
  busy: string | null;
  onPay: (next: PickupProposal["next"]) => void;
}) {
  return (
    <AlertDialog open={requote !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>La data di ritiro non è più disponibile</AlertDialogTitle>
          <AlertDialogDescription>{requote && requoteText(requote, true)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">Indietro</AlertDialogCancel>
          <AlertDialogAction
            className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9"
            disabled={busy !== null}
            onClick={(e) => {
              e.preventDefault();
              if (requote) onPay(requote.next);
            }}
          >
            {busy === "pay" && <Loader2 className="animate-spin" aria-hidden />}
            {requote ? `Paga ${formatEuro(requote.next.costCents)} e prenota` : "Paga e prenota"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "Annulla spedizione": what happens to the money, and Paccofacile for the refund. */
export function CancelShipmentDialog({
  open,
  onOpenChange,
  paid,
  uncertain,
  onPaccofacile,
  busy,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  paid: boolean;
  /** `errore` with a Paccofacile number: it may have been paid. */
  uncertain: boolean;
  /** The shipment exists on Paccofacile: "Apri su Paccofacile". */
  onPaccofacile: boolean;
  busy: string | null;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Annullare la spedizione?</AlertDialogTitle>
          <AlertDialogDescription>
            {paid
              ? "È già pagata: per il rimborso chiedi l'annullamento anche su Paccofacile."
              : uncertain
                ? "Se su Paccofacile risulta pagata, chiedi l'annullamento anche lì per il rimborso."
                : "Non è stata pagata: nessun costo."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">Indietro</AlertDialogCancel>
          {onPaccofacile && (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <a href={PACCOFACILE_AREA_URL} target="_blank" rel="noopener noreferrer">
                Apri su Paccofacile
                <ExternalLink aria-hidden />
              </a>
            </Button>
          )}
          <AlertDialogAction
            variant="destructive"
            className="h-11 md:h-9"
            disabled={busy !== null}
            onClick={(e) => {
              e.preventDefault();
              onCancel();
            }}
          >
            {busy === "cancel" && <Loader2 className="animate-spin" aria-hidden />}
            {paid ? "Segna come annullata" : "Annulla spedizione"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Way out of `errore` after checking on Paccofacile: one confirmation per outcome. */
export function ResolveErrorDialog({
  resolve,
  onClose,
  busy,
  onConfirm,
}: {
  resolve: ErrorResolution | null;
  onClose: () => void;
  busy: string | null;
  onConfirm: (outcome: ErrorResolution) => void;
}) {
  return (
    <AlertDialog open={resolve !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{resolve && RESOLUTION[resolve].title}</AlertDialogTitle>
          <AlertDialogDescription>{resolve && RESOLUTION[resolve].text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">Indietro</AlertDialogCancel>
          <AlertDialogAction
            className="h-11 md:h-9"
            disabled={busy !== null}
            onClick={(e) => {
              e.preventDefault();
              if (resolve) onConfirm(resolve);
            }}
          >
            {busy === "resolve" && <Loader2 className="animate-spin" aria-hidden />}
            {resolve && RESOLUTION[resolve].confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

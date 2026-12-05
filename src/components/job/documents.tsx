"use client";

import { FileText, Loader2, Mail, Printer, Tags, X } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { sendReceiptEmailAction } from "@/app/(app)/pratiche/[id]/actions";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { COPIES_LABELS, labelsPath, NO_EMAIL, RECEIPT_COPIES, receiptPath, type ReceiptCopies } from "@/domain/documents";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * "Documenti" card: receipt (choice of copies) and labels open as PDFs in a new tab; the customer
 * copy of the receipt can be emailed (disabled, with the reason, when the customer has no email).
 */
export function DocumentsCard({ jobId, customerEmail }: { jobId: string; customerEmail: string | null }) {
  const hydrated = useHydrated();
  const [copies, setCopies] = useState<ReceiptCopies>("entrambe");
  const [pending, start] = useTransition();
  const copiesId = useId();
  const reasonId = useId();

  function sendEmail() {
    start(async () => {
      const r = await sendReceiptEmailAction(jobId);
      if (r.ok) toast.success(`Ricevuta inviata a ${r.email}`);
      else toast.error(r.error);
    });
  }

  return (
    <div className="space-y-4" data-hydrated={hydrated}>
      <div className="space-y-2">
        <p id={copiesId} className="text-xs font-medium text-muted-foreground">
          Copie della ricevuta
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={copies}
          onValueChange={(v) => v && setCopies(v as ReceiptCopies)}
          aria-labelledby={copiesId}
          className="w-full"
        >
          {RECEIPT_COPIES.map((c) => (
            <ToggleGroupItem
              key={c}
              value={c}
              className="h-11 flex-1 px-2 text-xs text-muted-foreground data-[state=on]:font-semibold data-[state=on]:text-foreground md:h-8"
            >
              {COPIES_LABELS[c]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button asChild className="h-11 w-full md:h-9">
          <a href={receiptPath(jobId, copies)} target="_blank" rel="noopener">
            <Printer aria-hidden />
            Stampa ricevuta
          </a>
        </Button>
      </div>
      <Button asChild variant="outline" className="h-11 w-full md:h-9">
        <a href={labelsPath(jobId)} target="_blank" rel="noopener">
          <Tags aria-hidden />
          Stampa etichette
        </a>
      </Button>
      <div className="space-y-1">
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full md:h-9"
          disabled={!customerEmail || pending || !hydrated}
          aria-describedby={customerEmail ? undefined : reasonId}
          onClick={sendEmail}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />}
          Invia ricevuta via email
        </Button>
        {!customerEmail && (
          <p id={reasonId} className="text-xs text-muted-foreground">
            {NO_EMAIL}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * After "Salva e stampa" (`?stampa=1`): browsers block window.open without a click, so a prominent
 * banner offers the receipt (and the labels when a DF- code was assigned) one click away. The query
 * parameter is removed at once (history.replaceState, no refetch), so a reload does not show it again.
 */
export function PrintPrompt({ jobId, code, open, hasGeneratedCodes }: { jobId: string; code: string; open: boolean; hasGeneratedCodes: boolean }) {
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    if (!open) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("stampa")) return;
    url.searchParams.delete("stampa");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [open]);

  if (!visible) return null;
  return (
    <section
      aria-label="Stampa documenti"
      // the customer is waiting for the receipt: the "Novità" window comes at the next page
      data-news-wait
      className="mb-6 flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center"
    >
      <FileText className="hidden size-6 shrink-0 text-primary sm:block" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Pratica {code} salvata</p>
        <p className="text-sm text-muted-foreground">
          Stampa la ricevuta da far firmare al cliente{hasGeneratedCodes ? " e le etichette con i codici DF- da applicare ai dispositivi" : ""}.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild className="h-11 md:h-9">
          <a href={receiptPath(jobId)} target="_blank" rel="noopener">
            <Printer aria-hidden />
            Apri ricevuta
          </a>
        </Button>
        {hasGeneratedCodes && (
          <Button asChild variant="outline" className="h-11 md:h-9">
            <a href={labelsPath(jobId)} target="_blank" rel="noopener">
              <Tags aria-hidden />
              Stampa etichette
            </a>
          </Button>
        )}
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setVisible(false)}>
          <X aria-hidden />
          Chiudi
        </Button>
      </div>
    </section>
  );
}

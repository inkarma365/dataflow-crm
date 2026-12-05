"use client";

import { AlertTriangle, ChevronDown, Copy, ExternalLink, Loader2, Mail, MessageCircle, MoreHorizontal, Printer, ReceiptText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  cancelShipmentAction,
  markDeliveredAction,
  payShipmentAction,
  resolveShipmentErrorAction,
  sendShipmentEmailAction,
} from "@/app/(app)/pratiche/[id]/actions";
import { LabelStatus } from "@/components/shipping/label-status";
import { ShipmentRoute } from "@/components/shipping/shipment-route";
import { announceBooked } from "@/components/shipping/announce-booked";
import { ShipmentStatusBadge } from "@/components/shipping/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { shortDay } from "@/domain/pickup-dates";
import { errorResolutions, PICKUP_RANGE_LABELS, type ErrorResolution } from "@/domain/shipping";
import type { ShipmentQuoteState } from "@/domain/quote-shipping";
import { formatDate, formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PickupProposal, ShipmentView } from "@/server/shipments";
import { CancelShipmentDialog, PACCOFACILE_AREA_URL, RequoteDialog, ResolveErrorDialog, RESOLUTION } from "./shipment-dialogs";

const PAID = new Set(["pagata", "etichetta_pronta", "consegnata"]);

export type ItemProps = {
  s: ShipmentView;
  canEmail: boolean;
  closed: boolean;
  onComplete: () => void;
  onLabelReady: () => void;
  arrived: boolean;
  quoteState: ShipmentQuoteState;
  onAddToQuote: () => void;
};

/** Delivered or cancelled: one line (mini route, type, status) that expands with a tap. */
export function ConcludedItem(p: ItemProps) {
  const { s } = p;
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-3 text-left text-sm" aria-label={`${s.directionLabel}: ${s.statusLabel}. ${open ? "Comprimi" : "Espandi"}`}>
        <ShipmentRoute direction={s.direction} status={s.displayStatus} purchased={!!s.purchasedAt} variant="mini" />
        <span className="min-w-0 flex-1 truncate font-medium">{s.directionLabel}</span>
        <ShipmentStatusBadge status={s.displayStatus} />
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">
        <ShipmentItem {...p} hideHeader />
      </CollapsibleContent>
    </Collapsible>
  );
}

function pickupText(s: ShipmentView): string | null {
  if (!s.carrier) return null;
  if (s.status === "consegnata" && s.deliveredAt) return `${s.carrier}, arrivata il ${formatDate(s.deliveredAt)}`;
  if (!s.pickupDate) return s.carrier;
  const when = `${shortDay(s.pickupDate)}${s.pickupRange ? ` ${PICKUP_RANGE_LABELS[s.pickupRange]}` : ""}`;
  return s.direction === "ritorno" ? `${s.carrier}, ritiro in laboratorio ${when}` : `${s.carrier}, ritiro ${when}`;
}

function costText(s: ShipmentView): string | null {
  if (s.costCents === null) return null;
  const customer = s.customerPriceCents === 0 ? "gratis" : formatEuro(s.customerPriceCents);
  return `Costo ${formatEuro(s.costCents)}, al cliente ${customer}`;
}

export function ShipmentItem({ s, canEmail, closed, onComplete, onLabelReady, arrived, quoteState, onAddToQuote, hideHeader }: ItemProps & { hideHeader?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [requote, setRequote] = useState<PickupProposal | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [resolve, setResolve] = useState<ErrorResolution | null>(null);
  const paid = PAID.has(s.status) || !!s.purchasedAt;
  const where = pickupText(s);
  const cost = costText(s);
  const action = s.nextAction;

  async function run<T>(key: string, call: () => Promise<({ ok: true } & T) | { ok: false; error: string }>, ok: (r: T) => void, failed?: () => void) {
    if (busy) return;
    setBusy(key);
    try {
      const r = await call();
      if (!r.ok) {
        failed?.();
        toast.error(r.error);
        router.refresh();
        return;
      }
      ok(r);
      router.refresh();
    } catch {
      toast.error("Connessione non riuscita. Riprova tra poco.");
    } finally {
      setBusy(null);
    }
  }

  const pay = (accept?: PickupProposal["next"]) =>
    run(
      "pay",
      () =>
        payShipmentAction({
          shipmentId: s.id,
          notifyCustomer: s.direction === "ritiro" && canEmail,
          accept: accept ? { pickupDate: accept.pickupDate, pickupRange: accept.pickupRange, costCents: accept.costCents } : undefined,
          expectedCostCents: s.costCents,
        }),
      (r: { shipment: ShipmentView; requote?: PickupProposal }) => {
        if (r.requote) return setRequote(r.requote);
        setRequote(null);
        announceBooked(r.shipment);
      },
      // the proposal on screen is no longer good: close it, the reason is in the toast and on the card
      () => setRequote(null),
    );

  const delivered = () => run("delivered", () => markDeliveredAction(s.id), () => toast.success(s.direction === "ritiro" ? "Pacco arrivato in laboratorio." : "Spedizione consegnata."));
  const cancel = () =>
    run("cancel", () => cancelShipmentAction(s.id), () => {
      setCancelOpen(false);
      toast("Spedizione annullata.");
    });
  const doResolve = (outcome: ErrorResolution) =>
    run("resolve", () => resolveShipmentErrorAction({ shipmentId: s.id, outcome }), () => {
      setResolve(null);
      toast.success(outcome === "pagata" ? "Segnata come pagata. Recupero l'etichetta." : outcome === "non_pagata" ? "Spedizione da pagare." : "Spedizione tornata in bozza.");
    });

  const sendEmail = () =>
    run("email", () => sendShipmentEmailAction(s.id), () => toast.success(s.emailKind === "etichetta" ? "Etichetta inviata al cliente." : "Email inviata al cliente."));

  const copyTracking = async (n: string) => {
    try {
      await navigator.clipboard.writeText(n);
      toast.success("Tracking copiato.");
    } catch {
      toast.error("Copia non riuscita.");
    }
  };

  const canCancel = !closed && s.status !== "consegnata" && s.status !== "annullata";
  const canDeliver = !closed && (s.status === "pagata" || s.status === "etichetta_pronta");
  // the customer has to print the label and has not received it: that is the next thing to do
  const labelDue = !closed && s.emailKind === "etichetta" && s.printerRequired && !s.customerLabelSentAt;
  const resend = !closed && canEmail && s.emailKind !== null && !labelDue;
  const sentBefore = !!(s.emailKind === "etichetta" ? s.customerLabelSentAt : s.customerNotifiedAt);
  const whatsapp = closed ? null : s.whatsappUrl;
  const labelPrimary = s.status === "etichetta_pronta" && !(labelDue && canEmail);
  const menu = canCancel || canDeliver || resend || whatsapp !== null || s.pfShipmentId !== null;

  return (
    <div className="grid gap-3">
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{s.directionLabel}</h3>
          <ShipmentStatusBadge status={s.displayStatus} />
        </div>
      )}
      <ShipmentRoute direction={s.direction} status={s.displayStatus} purchased={!!s.purchasedAt} />

      {(where || s.trackingNumbers.length > 0) && (
        <div className="grid gap-1 text-sm">
          {where && <p>{where}</p>}
          {s.trackingNumbers.map((n) => (
            <p key={n} className="flex flex-wrap items-center gap-x-2">
              <span className="text-muted-foreground">Tracking</span>
              <span className="font-mono break-all" aria-label={`Tracking ${n.replace(/(.{4})/g, "$1 ").trim()}`}>
                {n}
              </span>
              <Button type="button" variant="ghost" size="icon" className="size-11 md:size-7" aria-label="Copia tracking" onClick={() => void copyTracking(n)}>
                <Copy aria-hidden />
              </Button>
            </p>
          ))}
        </div>
      )}

      {s.status === "pagata" && !closed && <LabelStatus shipment={s} onReady={onLabelReady} />}

      {s.status === "errore" && (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden />
          <AlertTitle>Da controllare su Paccofacile</AlertTitle>
          <AlertDescription>
            <p>
              {s.lastError ?? "Non so se la richiesta è andata a buon fine."}
              {s.pfShipmentId ? ` Spedizione Paccofacile n. ${s.pfShipmentId}.` : ""}
            </p>
            {!closed && (
              <div className="mt-2 flex flex-wrap gap-2">
                {errorResolutions(s).map((o) => (
                  <Button key={o} type="button" variant="outline" className="h-11 md:h-8" onClick={() => setResolve(o)} disabled={busy !== null}>
                    {RESOLUTION[o].label}
                  </Button>
                ))}
                <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => setCancelOpen(true)} disabled={busy !== null}>
                  Annulla qui
                </Button>
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      {s.lastError && s.status !== "errore" && (s.status === "bozza" || s.status === "creata") && (
        <p className="flex items-start gap-1.5 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {s.lastError}
        </p>
      )}

      {arrived && !closed && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-2 pl-3 text-sm">
          <span className="flex-1">Segnare il ritiro come consegnato?</span>
          <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={() => void delivered()} disabled={busy !== null}>
            {busy === "delivered" && <Loader2 className="animate-spin" aria-hidden />}
            Sì
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!closed && action?.key === "completa" && (
          <Button type="button" className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9" onClick={onComplete}>
            {action.label}
          </Button>
        )}
        {!closed && action?.key === "paga" && (
          <Button
            type="button"
            className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9"
            onClick={() => void pay()}
            disabled={busy !== null}
            aria-busy={busy === "pay" || undefined}
          >
            {busy === "pay" && <Loader2 className="animate-spin" aria-hidden />}
            {action.label}
          </Button>
        )}
        {labelDue && canEmail && (
          <Button
            type="button"
            className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9"
            onClick={() => void sendEmail()}
            disabled={busy !== null}
            aria-busy={busy === "email" || undefined}
          >
            {busy === "email" ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />}
            Invia etichetta al cliente
          </Button>
        )}
        {s.labelUrl && (
          <Button asChild variant={labelPrimary ? "default" : "outline"} className={cn("h-11 md:h-9", labelPrimary && "bg-brand text-brand-foreground hover:bg-brand/90")}>
            <a href={s.labelUrl} target="_blank" rel="noopener noreferrer">
              <Printer aria-hidden />
              Etichetta
              <span className="sr-only">(PDF, si apre in una nuova scheda)</span>
            </a>
          </Button>
        )}
        {s.trackingUrl && (
          <Button asChild variant="outline" className="h-11 md:h-9">
            <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden />
              Traccia
              <span className="sr-only">(si apre in una nuova scheda)</span>
            </a>
          </Button>
        )}
        {menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="size-11 md:size-9" aria-label={`Altre azioni: ${s.directionLabel}`}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              {canDeliver && (
                <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => void delivered()}>
                  {s.direction === "ritiro" ? "Pacco arrivato" : "Segna come consegnata"}
                </DropdownMenuItem>
              )}
              {resend && (
                <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => void sendEmail()}>
                  {sentBefore ? "Invia di nuovo l'email" : "Invia email al cliente"}
                  <Mail className="ml-auto" aria-hidden />
                </DropdownMenuItem>
              )}
              {whatsapp && (
                <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                    Avvisa su WhatsApp
                    <MessageCircle className="ml-auto" aria-hidden />
                  </a>
                </DropdownMenuItem>
              )}
              {s.pfShipmentId !== null && (
                <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
                  <a href={PACCOFACILE_AREA_URL} target="_blank" rel="noopener noreferrer">
                    Apri su Paccofacile
                    <ExternalLink className="ml-auto" aria-hidden />
                  </a>
                </DropdownMenuItem>
              )}
              {canCancel && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-8" onSelect={() => setCancelOpen(true)}>
                    Annulla spedizione
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {s.customerLabelSentAt && <p className="text-xs text-muted-foreground">Etichetta inviata al cliente il {formatDate(s.customerLabelSentAt)}.</p>}
      {labelDue && !canEmail && (
        <p className="text-xs text-muted-foreground">Il cliente deve stampare l&apos;etichetta ma non ha un&apos;email: fagliela avere tu.</p>
      )}

      {cost && <p className="text-xs text-muted-foreground tabular-nums">{cost}</p>}
      {quoteState?.kind === "inclusa" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <ReceiptText className="size-3.5 shrink-0" aria-hidden />
          Già nel preventivo: {formatEuro(quoteState.cents)}
        </p>
      )}
      {quoteState?.kind === "aggiungibile" && (
        <Button type="button" variant="outline" className="h-11 justify-self-start md:h-8" onClick={onAddToQuote}>
          <ReceiptText aria-hidden />
          Aggiungi al preventivo
        </Button>
      )}

      <RequoteDialog requote={requote} onClose={() => setRequote(null)} busy={busy} onPay={(next) => void pay(next)} />
      <CancelShipmentDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        paid={paid}
        uncertain={s.status === "errore" && !!s.pfShipmentId}
        onPaccofacile={paid || s.pfShipmentId !== null}
        busy={busy}
        onCancel={() => void cancel()}
      />
      <ResolveErrorDialog resolve={resolve} onClose={() => setResolve(null)} busy={busy} onConfirm={(o) => void doResolve(o)} />
    </div>
  );
}

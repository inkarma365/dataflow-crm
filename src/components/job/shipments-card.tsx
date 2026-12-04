"use client";

import { AlertTriangle, ChevronDown, Copy, ExternalLink, Loader2, Mail, MessageCircle, MoreHorizontal, Plus, Printer, ReceiptText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  cancelShipmentAction,
  markDeliveredAction,
  payShipmentAction,
  resolveShipmentErrorAction,
  sendShipmentEmailAction,
} from "@/app/(app)/pratiche/[id]/actions";
import { QuoteDialog } from "@/components/job/quote-card";
import type { QuoteShippingSource } from "@/components/job/quote-shipping-rows";
import { LabelStatus } from "@/components/shipping/label-status";
import { PACCOFACILE_TOPUP_URL } from "@/components/shipping/credit-indicator";
import { useShipmentSheetRequests } from "@/components/shipping/open-sheet";
import { ShipmentRoute } from "@/components/shipping/shipment-route";
import { announceBooked, ShipmentSheet } from "@/components/shipping/shipment-sheet";
import { ShipmentStatusBadge } from "@/components/shipping/status-badge";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { shortDay, longDay } from "@/domain/pickup-dates";
import {
  arrivedProposal,
  DIRECTION_LABELS,
  errorResolutions,
  PICKUP_RANGE_LABELS,
  type ErrorResolution,
  type Parcel,
  type PricingMode,
  type ShipmentDirection,
} from "@/domain/shipping";
import { quotedReturnCents, shipmentQuoteState, type ShipmentQuoteState } from "@/domain/quote-shipping";
import type { Status } from "@/domain/status";
import { formatDate, formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JobQuote } from "@/server/job-page";
import type { PickupProposal, ShipmentView } from "@/server/shipments";

const PAID = new Set(["pagata", "etichetta_pronta", "consegnata"]);

/** "Apri su Paccofacile": the operator's area (shipments are found there by number). */
const PACCOFACILE_AREA_URL = PACCOFACILE_TOPUP_URL;

const RESOLUTION: Record<ErrorResolution, { label: string; title: string; text: string; confirm: string }> = {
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

export type ShipmentsCardProps = {
  jobId: string;
  jobStatus: Status;
  /** "corriere" shows the pickup empty state. */
  intakeMode: string;
  dataRecovery: boolean;
  closed: boolean;
  /** Paccofacile configured: new shipments allowed. */
  configured: boolean;
  canEmail: boolean;
  shipments: ShipmentView[];
  defaultParcels: Record<ShipmentDirection, Parcel[]>;
  defaultPricing: Record<ShipmentDirection, PricingMode>;
  /** `?spedizione=ritiro|ritorno`: open the sheet once, then drop the parameter. */
  openOnLoad: ShipmentDirection | null;
  /** The current quote and its shipping rows, for "Aggiungi al preventivo" / "Già nel preventivo". */
  quote: JobQuote | null;
  quoteShipping: QuoteShippingSource | null;
  customerEmail: string | null;
};

/**
 * "Spedizioni" card of the job page (UX §5.1): each shipment with its status, the route, carrier
 * and pickup, tracking, its next action and a ⋯ menu; concluded ones collapse to one line. Cost
 * and margin are internal (this page only). The sheet opens from "Nuova", from a draft's
 * "Completa la richiesta", from `?spedizione=` and from `requestShipmentSheet` (status toast).
 */
export function ShipmentsCard(props: ShipmentsCardProps) {
  const { jobId, shipments, configured, closed } = props;
  const router = useRouter();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [sheet, setSheet] = useState<{ direction: ShipmentDirection; fromUrl: boolean } | null>(null);
  const [live, setLive] = useState("");
  /** Shipment being added to the quote (the quote dialog is open). */
  const [adding, setAdding] = useState<string | null>(null);
  const quoteLines = props.quote?.shippingLines ?? [];

  const canCreate = configured && !closed;
  const open = useCallback(
    (direction: ShipmentDirection, fromUrl = false) => {
      if (canCreate) setSheet({ direction, fromUrl });
    },
    [canCreate],
  );
  useShipmentSheetRequests((d) => open(d));

  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || !props.openOnLoad) return;
    handled.current = true;
    open(props.openOnLoad, true);
    const url = new URL(window.location.href);
    url.searchParams.delete("spedizione");
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }, [props.openOnLoad, open, router]);

  const draftFor = (d: ShipmentDirection) => shipments.find((s) => s.direction === d && s.status === "bozza") ?? null;
  /** A shipment already on Paccofacile in that direction: the server refuses a second one (ALREADY_ACTIVE). */
  const activeFor = (d: ShipmentDirection) =>
    shipments.some((s) => s.direction === d && (s.status === "creata" || s.status === "pagata" || s.status === "etichetta_pronta" || s.status === "errore"));
  const quoteStateOf = (s: ShipmentView) => shipmentQuoteState(s.id, shipments, quoteLines, closed);
  const arrivedId = arrivedProposal(props.jobStatus, shipments);
  const onLabelReady = useCallback(() => {
    setLive("Etichetta pronta.");
    router.refresh();
  }, [router]);

  return (
    <Card role="region" aria-labelledby="spedizioni">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="font-semibold">
          <h2 id="spedizioni" ref={titleRef} tabIndex={-1} className="outline-none">
            Spedizioni
          </h2>
        </CardTitle>
        {canCreate && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-11 md:h-8">
                <Plus aria-hidden />
                <span className="sm:hidden">Nuova</span>
                <span className="hidden sm:inline">Nuova spedizione</span>
                <ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem className="min-h-11 md:min-h-8" disabled={activeFor("ritiro")} onSelect={() => open("ritiro")}>
                {DIRECTION_LABELS.ritiro}
                {activeFor("ritiro") && <span className="ml-auto text-xs text-muted-foreground">già in corso</span>}
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 md:min-h-8" disabled={activeFor("ritorno")} onSelect={() => open("ritorno")}>
                {DIRECTION_LABELS.ritorno}
                {activeFor("ritorno") && <span className="ml-auto text-xs text-muted-foreground">già in corso</span>}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </CardHeader>
      <CardContent>
        {shipments.length === 0 ? (
          <Empty className="p-4 md:p-6">
            <EmptyHeader>
              <EmptyDescription>
                {props.intakeMode === "corriere" && canCreate ? "Nessuna spedizione. Richiedi il ritiro: il corriere passa dal cliente." : "Nessuna spedizione."}
              </EmptyDescription>
            </EmptyHeader>
            {props.intakeMode === "corriere" && canCreate && (
              <EmptyContent>
                <Button className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9" onClick={() => open("ritiro")}>
                  Richiedi ritiro
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <ul className="divide-y">
            {shipments.map((s) => (
              <li key={s.id} className="py-4 first:pt-0 last:pb-0">
                {s.status === "consegnata" || s.status === "annullata" ? (
                  <ConcludedItem s={s} {...props} onComplete={() => open(s.direction)} onLabelReady={onLabelReady} arrived={false} quoteState={quoteStateOf(s)} onAddToQuote={() => setAdding(s.id)} />
                ) : (
                  <ShipmentItem s={s} {...props} onComplete={() => open(s.direction)} onLabelReady={onLabelReady} arrived={arrivedId === s.id} quoteState={quoteStateOf(s)} onAddToQuote={() => setAdding(s.id)} />
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="sr-only" aria-live="polite">
          {live}
        </p>
      </CardContent>
      {sheet && (
        <ShipmentSheet
          open
          onOpenChange={(o) => !o && setSheet(null)}
          jobId={jobId}
          direction={sheet.direction}
          draft={draftFor(sheet.direction)}
          defaultParcels={props.defaultParcels[sheet.direction]}
          defaultPricing={props.defaultPricing[sheet.direction]}
          dataRecovery={props.dataRecovery}
          canEmail={props.canEmail}
          quotedCents={sheet.direction === "ritorno" ? quotedReturnCents(shipments, quoteLines, draftFor("ritorno")?.id ?? null) : null}
          returnFocus={sheet.fromUrl ? () => titleRef.current?.focus() : undefined}
        />
      )}
      <QuoteDialog
        open={adding !== null}
        onOpenChange={(o) => !o && setAdding(null)}
        jobId={jobId}
        status={props.jobStatus}
        current={props.quote}
        customerEmail={props.customerEmail}
        shipping={props.quoteShipping}
        preselect={adding}
      />
    </Card>
  );
}

type ItemProps = ShipmentsCardProps & {
  s: ShipmentView;
  onComplete: () => void;
  onLabelReady: () => void;
  arrived: boolean;
  quoteState: ShipmentQuoteState;
  onAddToQuote: () => void;
};

/** Delivered or cancelled: one line (mini route, type, status) that expands with a tap. */
function ConcludedItem(p: ItemProps) {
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

function ShipmentItem({ s, canEmail, closed, onComplete, onLabelReady, arrived, quoteState, onAddToQuote, hideHeader }: ItemProps & { hideHeader?: boolean }) {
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

      {/* "Paga" when the saved pickup day is gone: confirm the new day and price before paying */}
      <AlertDialog open={requote !== null} onOpenChange={(o) => !o && setRequote(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>La data di ritiro non è più disponibile</AlertDialogTitle>
            <AlertDialogDescription>
              {requote &&
                `Primo ritiro: ${longDay(requote.next.pickupDate)}, ${PICKUP_RANGE_LABELS[requote.next.pickupRange]}. ${
                  requote.previous.costCents !== null && requote.previous.costCents !== requote.next.costCents
                    ? `Il prezzo è cambiato: ora ${formatEuro(requote.next.costCents)} (prima ${formatEuro(requote.previous.costCents)}).`
                    : `Prezzo ${formatEuro(requote.next.costCents)}.`
                }`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9">Indietro</AlertDialogCancel>
            <AlertDialogAction
              className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9"
              disabled={busy !== null}
              onClick={(e) => {
                e.preventDefault();
                if (requote) void pay(requote.next);
              }}
            >
              {busy === "pay" && <Loader2 className="animate-spin" aria-hidden />}
              {requote ? `Paga ${formatEuro(requote.next.costCents)} e prenota` : "Paga e prenota"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Annullare la spedizione?</AlertDialogTitle>
            <AlertDialogDescription>
              {paid
                ? "È già pagata: per il rimborso chiedi l'annullamento anche su Paccofacile."
                : s.status === "errore" && s.pfShipmentId
                  ? "Se su Paccofacile risulta pagata, chiedi l'annullamento anche lì per il rimborso."
                  : "Non è stata pagata: nessun costo."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9">Indietro</AlertDialogCancel>
            {(paid || s.pfShipmentId !== null) && (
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
                void cancel();
              }}
            >
              {busy === "cancel" && <Loader2 className="animate-spin" aria-hidden />}
              {paid ? "Segna come annullata" : "Annulla spedizione"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resolve !== null} onOpenChange={(o) => !o && setResolve(null)}>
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
                if (resolve) void doResolve(resolve);
              }}
            >
              {busy === "resolve" && <Loader2 className="animate-spin" aria-hidden />}
              {resolve && RESOLUTION[resolve].confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

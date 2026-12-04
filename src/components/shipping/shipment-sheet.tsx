"use client";

import { AlertTriangle, CalendarDays, ChevronDown, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { confirmShipmentAction, createDraftAction, quoteShipmentAction } from "@/app/(app)/pratiche/[id]/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parcelsForQuote, parcelsSummary } from "@/domain/parcel-presets";
import { longDay, pickupChoices, RANGE_IN_SENTENCE, shortDay, type PickupSlot } from "@/domain/pickup-dates";
import { PICKUP_RANGE_LABELS, type Parcel, type PricingMode, type ShipmentDirection } from "@/domain/shipping";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PickupProposal, QuotedService, ShipmentQuote, ShipmentView } from "@/server/shipments";
import { CarrierList } from "./carrier-list";
import { PACCOFACILE_TOPUP_URL, CreditIndicator, useShippingCredit } from "./credit-indicator";
import { InsuranceField, insuranceCents, insuranceSummary, type InsuranceValue } from "./insurance-field";
import { ParcelEditor } from "./parcel-editor";
import { PricingPicker, pricingSummary, type PricingValue } from "./pricing-picker";

/** Re-quote this long after the last change to parcels or insurance (UX §3.3). */
export const REQUOTE_DEBOUNCE_MS = 600;

const TITLE: Record<ShipmentDirection, string> = { ritiro: "Richiedi ritiro", ritorno: "Spedisci al cliente" };
const DOWN = "Paccofacile non risponde";

export type ShipmentSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  direction: ShipmentDirection;
  /** The `bozza` to complete (its parcels, insurance, pricing and carrier are the starting values). */
  draft: ShipmentView | null;
  /** Parcels when there is no draft: the pickup's for a return, else from the devices' presets. */
  defaultParcels: Parcel[];
  defaultPricing: PricingMode;
  /** RD workspace: the insurance helper mentions the data. */
  dataRecovery: boolean;
  /** The customer has an email ("Invia email al cliente" for pickups). */
  canEmail: boolean;
  /** What the quote already charges for this return ("Già nel preventivo"), or null. */
  quotedCents?: number | null;
  /** Focus target after closing when the sheet opened by itself (redirect): the card title. */
  returnFocus?: () => void;
};

/**
 * "Richiedi ritiro" / "Spedisci al cliente" (UX §3.3, §4.2): bottom sheet on mobile (up to 92 dvh,
 * footer above the safe area), dialog `sm:max-w-lg` on desktop. Mounted fresh at each opening.
 */
export function ShipmentSheet(props: ShipmentSheetProps) {
  const isMobile = useIsMobile();
  const title = useRef<HTMLHeadingElement>(null);
  const focusTitle = (e: Event) => {
    e.preventDefault();
    title.current?.focus();
  };
  const closeFocus = (e: Event) => {
    if (props.returnFocus) {
      e.preventDefault();
      props.returnFocus();
    }
  };
  if (isMobile) {
    return (
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent
          side="bottom"
          className="max-h-[92dvh] gap-0 rounded-t-xl p-0"
          onOpenAutoFocus={focusTitle}
          onCloseAutoFocus={closeFocus}
        >
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/25" aria-hidden />
          {props.open && <SheetBody {...props} titleRef={title} mobile />}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-lg" onOpenAutoFocus={focusTitle} onCloseAutoFocus={closeFocus}>
        {props.open && <SheetBody {...props} titleRef={title} mobile={false} />}
      </DialogContent>
    </Dialog>
  );
}

type Section = "collo" | "assicurazione" | "cliente" | null;
type QuoteState =
  | { kind: "loading" }
  | { kind: "ok"; quote: ShipmentQuote }
  | { kind: "error"; message: string; down: boolean; fields: boolean };

const slotOf = (s: QuotedService | undefined): PickupSlot | null =>
  s?.pickupDate && s.pickupRange ? { date: s.pickupDate, range: s.pickupRange } : null;
const sameSlot = (a: PickupSlot | null, b: PickupSlot | null) => !!a && !!b && a.date === b.date && a.range === b.range;

function SheetBody({
  jobId,
  direction,
  draft,
  defaultParcels,
  defaultPricing,
  dataRecovery,
  canEmail,
  quotedCents = null,
  onOpenChange,
  titleRef,
  mobile,
}: ShipmentSheetProps & { titleRef: React.RefObject<HTMLHeadingElement | null>; mobile: boolean }) {
  const router = useRouter();
  const id = useId();
  const [parcels, setParcels] = useState<Parcel[]>(() => (draft?.parcels.length ? draft.parcels : defaultParcels));
  const [insurance, setInsurance] = useState<InsuranceValue>(() => ({ enabled: !!draft?.insuranceCents, valueCents: draft?.insuranceCents ?? null }));
  const [pricing, setPricing] = useState<PricingValue>(() =>
    // the quote already settled the customer's price: the real cost becomes margin
    quotedCents !== null
      ? { mode: "libero", freeCents: quotedCents }
      : { mode: draft?.pricingMode ?? defaultPricing, freeCents: draft?.pricingMode === "libero" ? draft.customerPriceCents : null },
  );
  const [section, setSection] = useState<Section>(null);
  const [state, setState] = useState<QuoteState>({ kind: "loading" });
  const [serviceId, setServiceId] = useState<number | null>(draft?.serviceId ?? null);
  const [slot, setSlot] = useState<PickupSlot | null>(null);
  const [showDates, setShowDates] = useState(false);
  const [notify, setNotify] = useState(canEmail);
  const [busy, setBusy] = useState<"pay" | "later" | "draft" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [requote, setRequote] = useState<PickupProposal | null>(null);
  const [announce, setAnnounce] = useState("");
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [refreshingQuote, setRefreshingQuote] = useState(true);
  const [uninsuredTotal, setUninsuredTotal] = useState<number | null>(null);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const immediate = useRef(true);
  const selection = useRef(serviceId);
  const { credit, refreshing, refresh } = useShippingCredit(true);

  const insured = insuranceCents(insurance);
  const quoteParcels = parcelsForQuote(parcels);
  // a blocking parcel issue is shown inline; an insurance without value waits for the amount
  const blocked = quoteParcels === null || (insurance.enabled && insured === null);
  const request = blocked ? null : JSON.stringify({ parcels: quoteParcels, insuranceCents: insured });

  useEffect(() => {
    selection.current = serviceId;
  }, [serviceId]);

  // Quote 600 ms after the last change (at once on opening and on "Riprova"). A newer request
  // makes the older answer stale: server actions cannot be aborted, their result is ignored.
  useEffect(() => {
    if (request === null) return;
    let stale = false;
    const delay = immediate.current ? 0 : REQUOTE_DEBOUNCE_MS;
    immediate.current = false;
    const timer = window.setTimeout(async () => {
      setRefreshingQuote(true);
      const body = JSON.parse(request) as { parcels: Parcel[]; insuranceCents: number | null };
      try {
        const r = await quoteShipmentAction({ jobId, direction, parcels: body.parcels, insuranceCents: body.insuranceCents });
        if (stale) return;
        if (!r.ok) {
          setState({ kind: "error", message: r.error, down: r.error.startsWith(DOWN), fields: !!r.fieldErrors });
          return;
        }
        if (body.insuranceCents === null) setUninsuredTotal(r.quote.services.length);
        setState({ kind: "ok", quote: r.quote });
        // keep the selection when still offered; else the preferred one, else the cheapest (announced)
        const offered = r.quote.services;
        const current = selection.current;
        if (offered.length > 0 && (current === null || !offered.some((x) => x.serviceId === current))) {
          const pick = offered.find((x) => x.preferred) ?? offered[0];
          if (current !== null) setAnnounce(`Il corriere scelto non è più disponibile: selezionato ${pick.carrier}, ${formatEuro(pick.priceTotalCents)}.`);
          selection.current = pick.serviceId;
          setServiceId(pick.serviceId);
          setSlot(null);
        }
      } catch {
        if (!stale) setState({ kind: "error", message: `${DOWN}. Riprova tra poco.`, down: true, fields: false });
      } finally {
        if (!stale) setRefreshingQuote(false);
      }
    }, delay);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [jobId, direction, request, quoteNonce]);

  function requoteNow() {
    immediate.current = true;
    setQuoteNonce((n) => n + 1);
  }

  const services = state.kind === "ok" ? state.quote.services : [];
  const selected = services.find((s) => s.serviceId === serviceId);

  // the pickup follows the selected service unless a later chip was chosen and is still allowed
  const firstSlot = slotOf(selected);
  const chosenSlot = slot && firstSlot && `${slot.date}${slot.range}` >= `${firstSlot.date}${firstSlot.range}` ? slot : firstSlot;
  const choices = firstSlot ? pickupChoices(firstSlot) : [];

  const cost = selected?.priceTotalCents ?? null;
  const creditCents = credit?.ok ? credit.creditCents : null;
  const short = cost !== null && creditCents !== null && creditCents < cost;
  const quote = state.kind === "ok" ? state.quote : null;
  const sandbox = quote ? quote.environment === "sandbox" : credit?.ok ? credit.environment === "sandbox" : false;
  const quoting = request !== null && (refreshingQuote || state.kind === "loading");

  function close() {
    onOpenChange(false);
  }

  function pricingInput() {
    if (pricing.mode === "libero" && pricing.freeCents === null) {
      setPricingError("Indica il prezzo al cliente");
      setSection("cliente");
      return null;
    }
    setPricingError(null);
    return { pricingMode: pricing.mode, customerPriceCents: pricing.mode === "libero" ? pricing.freeCents : null };
  }

  /** The draft to confirm: the given one, else a new/reused `bozza` with the sheet's values. */
  async function ensureDraft(p: { pricingMode: PricingMode; customerPriceCents: number | null }): Promise<string | null> {
    if (draft && draft.status === "bozza") return draft.id;
    const r = await createDraftAction({ jobId, direction, parcels: quoteParcels ?? undefined, insuranceCents: insured, ...p });
    if (!r.ok) {
      setFailure(r.error);
      return null;
    }
    return r.shipment.id;
  }

  async function confirm(payLater: boolean) {
    if (!selected || cost === null || busy) return;
    const p = pricingInput();
    if (!p) return;
    setBusy(payLater ? "later" : "pay");
    setFailure(null);
    setRequote(null);
    try {
      const shipmentId = await ensureDraft(p);
      if (!shipmentId) return;
      const r = await confirmShipmentAction({
        shipmentId,
        serviceId: selected.serviceId,
        pickupDate: chosenSlot?.date ?? null,
        pickupRange: chosenSlot?.range ?? null,
        ...p,
        parcels: quoteParcels ?? undefined,
        insuranceCents: insured,
        expectedCostCents: cost,
        notifyCustomer: direction === "ritiro" ? notify : false,
        payLater,
      });
      if (!r.ok) {
        setFailure(r.error);
        requoteNow(); // the price or the services may have changed
        router.refresh();
        return;
      }
      if (r.requote) {
        setRequote(r.requote);
        requoteNow();
        return;
      }
      done(r.shipment, payLater);
    } catch {
      setFailure(`${DOWN}. Riprova tra poco.`);
    } finally {
      setBusy(null);
    }
  }

  function done(s: ShipmentView, payLater: boolean) {
    close();
    router.refresh();
    announceBooked(s, payLater);
  }

  async function later() {
    if (busy) return;
    const p = pricingInput();
    if (!p) return;
    setBusy("draft");
    try {
      const r = await createDraftAction({ jobId, direction, parcels: quoteParcels ?? undefined, insuranceCents: insured, ...p });
      if (!r.ok) return setFailure(r.error);
      close();
      router.refresh();
      toast("Bozza salvata nella pratica.");
    } catch {
      setFailure(`${DOWN}. Riprova tra poco.`);
    } finally {
      setBusy(null);
    }
  }

  function acceptRequote(rq: PickupProposal) {
    setServiceId(rq.next.serviceId);
    setSlot({ date: rq.next.pickupDate, range: rq.next.pickupRange });
    setRequote(null);
  }

  const TitleTag = mobile ? SheetTitle : DialogTitle;
  const DescTag = mobile ? SheetDescription : DialogDescription;
  const listLabel = `${id}-list`;
  const coverage = insured !== null && uninsuredTotal !== null && state.kind === "ok" ? { insured: services.length, total: uninsuredTotal } : null;

  const row = (key: Exclude<Section, null>, label: string, summary: string, body: React.ReactNode) => (
    <div className="border-b last:border-b-0">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-sm"
        aria-expanded={section === key}
        aria-controls={`${id}-${key}`}
        onClick={() => setSection(section === key ? null : key)}
      >
        <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{summary}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", section === key && "rotate-180")} aria-hidden />
      </button>
      {section === key && (
        <div id={`${id}-${key}`} className="pb-4">
          {body}
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="flex items-start gap-3 px-4 pt-4 pb-3 pr-14 md:pr-12">
        <div className="grid min-w-0 gap-1">
          <TitleTag ref={titleRef} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold outline-none">
            {TITLE[direction]}
            {sandbox && <span className="inline-flex h-5 items-center rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">Prova</span>}
          </TitleTag>
          <DescTag className="text-sm text-muted-foreground">
            {quote ? `Da ${quote.from.name}, ${quote.from.city}, a ${quote.to.name}, ${quote.to.city}` : "Mittente e destinatario dalla pratica"}
          </DescTag>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        <div className="mb-4 border-y">
          {row(
            "collo",
            "Collo",
            parcelsSummary(parcels),
            <ParcelEditor parcels={parcels} onChange={setParcels} />,
          )}
          {row("assicurazione", "Assicurazione", insuranceSummary(insurance), <InsuranceField value={insurance} onChange={setInsurance} coverage={coverage} dataRecovery={dataRecovery} />)}
          {quotedCents !== null ? (
            <div className="flex min-h-11 items-center gap-3 py-2 text-sm">
              <span className="w-24 shrink-0 text-muted-foreground">Al cliente</span>
              <span className="min-w-0 flex-1 font-medium tabular-nums">Già nel preventivo: {formatEuro(quotedCents)}</span>
            </div>
          ) : (
            row("cliente", "Al cliente", pricingSummary(pricing, cost), <PricingPicker value={pricing} onChange={(v) => { setPricing(v); setPricingError(null); }} costCents={cost} error={pricingError} />)
          )}
        </div>

        <h3 id={listLabel} className="mb-2 text-sm font-medium">
          Scegli il corriere
        </h3>
        {state.kind === "error" ? (
          <Alert variant={state.down ? "default" : "destructive"}>
            <AlertTriangle aria-hidden />
            <AlertTitle>{state.down ? DOWN : state.fields ? "Indirizzo da completare" : "Prezzi non disponibili"}</AlertTitle>
            <AlertDescription>
              <p>{state.down ? "Non riesco a calcolare i prezzi. La pratica è salvata: puoi richiedere il ritiro più tardi." : state.message}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => requoteNow()}>
                  <RefreshCw aria-hidden />
                  Riprova
                </Button>
                <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => void later()} disabled={busy !== null}>
                  Chiudi, lo faccio dopo
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : state.kind === "ok" && services.length === 0 && !quoting ? (
          <Empty className="border p-6">
            <EmptyHeader>
              <EmptyTitle>Nessun corriere per questa spedizione</EmptyTitle>
              <EmptyDescription>
                {insured !== null ? "Con l'assicurazione i corrieri disponibili sono meno." : "Controlla il collo, oppure CAP e città del cliente."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center">
              {insured !== null && (
                <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setInsurance({ enabled: false, valueCents: insurance.valueCents })}>
                  Togli l&apos;assicurazione
                </Button>
              )}
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setSection("collo")}>
                Modifica il collo
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <CarrierList
            services={services}
            value={serviceId}
            onChange={(v) => {
              setServiceId(v);
              setSlot(null);
            }}
            loading={quoting}
            showPrinter={direction === "ritiro"}
            labelledBy={listLabel}
          />
        )}

        {selected && firstSlot && (
          <div className="mt-3 grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                Ritiro <span className="font-medium">{longDay(chosenSlot!.date)}</span>, {PICKUP_RANGE_LABELS[chosenSlot!.range]}
              </span>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-1 font-medium text-brand underline-offset-4 hover:underline md:min-h-8"
                aria-expanded={showDates}
                onClick={() => setShowDates(!showDates)}
              >
                <CalendarDays className="size-4" aria-hidden />
                Cambia data
              </button>
            </div>
            {showDates && (
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={chosenSlot ? `${chosenSlot.date}|${chosenSlot.range}` : ""}
                onValueChange={(v) => {
                  if (!v) return;
                  const [date, range] = v.split("|");
                  setSlot({ date, range: range as PickupSlot["range"] });
                }}
                aria-label="Data di ritiro"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              >
                {choices.map((c) => (
                  <ToggleGroupItem key={`${c.date}|${c.range}`} value={`${c.date}|${c.range}`} className="h-11 justify-start px-2 md:h-8">
                    {shortDay(c.date)}, {PICKUP_RANGE_LABELS[c.range]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            {direction === "ritorno" && chosenSlot && (
              <p className="text-sm text-muted-foreground">
                Prepara il pacco per {longDay(chosenSlot.date)}, {PICKUP_RANGE_LABELS[chosenSlot.range]}. Lo trovi anche in Oggi.
              </p>
            )}
            {!sameSlot(chosenSlot, firstSlot) && (
              <p className="text-xs text-muted-foreground">Una data diversa dalla prima disponibile si conferma con Paccofacile al momento del pagamento.</p>
            )}
          </div>
        )}

        {direction === "ritiro" && (
          <div className="mt-4 flex min-h-11 items-center justify-between gap-3">
            <Label htmlFor={`${id}-notify`} className={cn(!canEmail && "text-muted-foreground")}>
              Invia email al cliente
            </Label>
            <Switch id={`${id}-notify`} checked={notify && canEmail} disabled={!canEmail} onCheckedChange={setNotify} />
          </div>
        )}
        {direction === "ritiro" && !canEmail && <p className="text-xs text-muted-foreground">Il cliente non ha un&apos;email.</p>}
        {direction === "ritiro" && canEmail && !notify && (
          <p className="text-xs text-muted-foreground">Se il cliente deve stampare l&apos;etichetta, la riceve comunque via email.</p>
        )}

        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      </div>

      <div className="grid gap-3 border-t bg-popover px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {requote && (
          <Alert>
            <CalendarDays aria-hidden />
            <AlertTitle>La data di ritiro non è più disponibile</AlertTitle>
            <AlertDescription>
              <p>
                Primo ritiro: {longDay(requote.next.pickupDate)}, {PICKUP_RANGE_LABELS[requote.next.pickupRange]}
                {requote.previous.costCents !== null && requote.previous.costCents !== requote.next.costCents
                  ? `. Il prezzo è cambiato: ora ${formatEuro(requote.next.costCents)} (prima ${formatEuro(requote.previous.costCents)}).`
                  : "."}
              </p>
              <Button type="button" variant="outline" className="mt-2 h-11 md:h-8" disabled={quoting} onClick={() => acceptRequote(requote)}>
                Usa questa data
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {failure && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden />
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        {short && cost !== null && creditCents !== null ? (
          <>
            <Alert variant="destructive">
              <AlertTriangle aria-hidden />
              <AlertTitle>Credito insufficiente</AlertTitle>
              <AlertDescription>
                <p>
                  Hai {formatEuro(creditCents)}, servono {formatEuro(cost)}. La data di ritiro non è garantita finché non paghi.
                </p>
                <a href={PACCOFACILE_TOPUP_URL} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 font-medium underline underline-offset-4 md:min-h-0">
                  Ricarica su Paccofacile
                  <ExternalLink className="size-3.5" aria-hidden />
                  <span className="sr-only">(si apre in una nuova scheda)</span>
                </a>
              </AlertDescription>
            </Alert>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-12 flex-1" onClick={refresh} disabled={refreshing} aria-busy={refreshing || undefined}>
                {refreshing ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
                Aggiorna credito
              </Button>
              <Button
                type="button"
                className="h-12 flex-[1.4] bg-brand text-brand-foreground hover:bg-brand/90"
                disabled={!selected || busy !== null || quoting || blocked}
                aria-busy={busy === "later" || undefined}
                onClick={() => void confirm(true)}
              >
                {busy === "later" && <Loader2 className="animate-spin" aria-hidden />}
                Salva e paga dopo
              </Button>
            </div>
          </>
        ) : (
          <>
            <CreditIndicator credit={credit} compact className="text-xs" />
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="ghost" className="h-11 sm:h-12 sm:flex-1" onClick={() => void later()} disabled={busy !== null}>
                {busy === "draft" && <Loader2 className="animate-spin" aria-hidden />}
                Chiudi, lo faccio dopo
              </Button>
              <Button
                type="button"
                className="h-12 bg-brand sm:flex-[1.4] text-brand-foreground hover:bg-brand/90"
                disabled={!selected || cost === null || busy !== null || quoting || blocked || !!requote}
                aria-busy={busy === "pay" || undefined}
                onClick={() => void confirm(false)}
              >
                {busy === "pay" && <Loader2 className="animate-spin" aria-hidden />}
                {cost !== null ? `Paga ${formatEuro(cost)} e prenota` : "Paga e prenota"}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}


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

"use client";

import { ChevronDown, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { QuoteDialog } from "@/components/job/quote-card";
import type { QuoteShippingSource } from "@/components/job/quote-shipping-rows";
import { useShipmentSheetRequests } from "@/components/shipping/open-sheet";
import { ShipmentSheet } from "@/components/shipping/shipment-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { arrivedProposal, DIRECTION_LABELS, type Parcel, type PricingMode, type ShipmentDirection } from "@/domain/shipping";
import { quotedReturnCents, shipmentQuoteState } from "@/domain/quote-shipping";
import type { Status } from "@/domain/status";
import type { JobQuote } from "@/server/job-page";
import type { ShipmentView } from "@/server/shipments";
import { ConcludedItem, ShipmentItem } from "./shipment-item";

type ShipmentsCardProps = {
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
                  <ConcludedItem s={s} canEmail={props.canEmail} closed={closed} onComplete={() => open(s.direction)} onLabelReady={onLabelReady} arrived={false} quoteState={quoteStateOf(s)} onAddToQuote={() => setAdding(s.id)} />
                ) : (
                  <ShipmentItem s={s} canEmail={props.canEmail} closed={closed} onComplete={() => open(s.direction)} onLabelReady={onLabelReady} arrived={arrivedId === s.id} quoteState={quoteStateOf(s)} onAddToQuote={() => setAdding(s.id)} />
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

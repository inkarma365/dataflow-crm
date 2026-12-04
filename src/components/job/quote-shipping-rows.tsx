"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { estimateReturnShippingAction } from "@/app/(app)/pratiche/[id]/actions";
import { EuroField } from "@/components/shipping/euro-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  quoteShippingRows,
  RETURN_ESTIMATE_KEY,
  type QuotableShipment,
  type QuoteShippingLine,
  type QuoteShippingRow,
} from "@/domain/quote-shipping";
import type { PricingMode } from "@/domain/shipping-types";

/** What the quote dialog needs to propose the shipping rows (null: no shipping on this job). */
export type QuoteShippingSource = {
  shipments: QuotableShipment[];
  /** The device goes back by courier. */
  byCourier: boolean;
  /** Paccofacile configured and job open. */
  canEstimate: boolean;
  /** Settings' default pricing of the return: "costo" quotes the courier when the dialog opens. */
  estimateMode: PricingMode;
};

export type QuoteShippingState = {
  rows: QuoteShippingRow[];
  /** The courier is being quoted for the return estimate. */
  estimating: boolean;
  note: string | null;
  change: (key: string, patch: Partial<Pick<QuoteShippingRow, "cents" | "checked">>) => void;
};

/** Shipping rows of one opening of the dialog; the return estimate is quoted on opening. */
export function useQuoteShipping(
  jobId: string,
  source: QuoteShippingSource | null,
  currentLines: QuoteShippingLine[] | null,
  preselect: string | null,
): QuoteShippingState {
  const [rows, setRows] = useState<QuoteShippingRow[]>(() =>
    source
      ? quoteShippingRows({
          shipments: source.shipments,
          byCourier: source.byCourier,
          canEstimate: source.canEstimate,
          current: currentLines,
          preselect,
        })
      : [],
  );
  const [wanted] = useState(
    () => !!source?.canEstimate && source.estimateMode === "costo" && rows.some((r) => r.key === RETURN_ESTIMATE_KEY && r.cents === null),
  );
  // the first quote takes the estimate in; a revision only offers it
  const [first] = useState(currentLines === null);
  const [estimating, setEstimating] = useState(wanted);
  const [note, setNote] = useState<string | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    estimateReturnShippingAction(jobId)
      .then((r) => {
        if (stale) return;
        if (!r.ok) return setNote(`Stima non disponibile: ${r.error}`);
        setRows((all) =>
          all.map((x) =>
            x.key === RETURN_ESTIMATE_KEY && x.cents === null ? { ...x, cents: r.cents, checked: x.checked || (first && !touched.current) } : x,
          ),
        );
        setNote(`Stima del ritorno: quotazione ${r.carrier} di oggi.`);
      })
      .catch(() => {
        if (!stale) setNote("Stima non disponibile: scrivi l'importo.");
      })
      .finally(() => {
        if (!stale) setEstimating(false);
      });
    return () => {
      stale = true;
    };
  }, [jobId, wanted, first]);

  return {
    rows,
    estimating,
    note,
    change(key, patch) {
      if (key === RETURN_ESTIMATE_KEY) touched.current = true;
      setRows((all) => all.map((x) => (x.key === key ? { ...x, ...patch } : x)));
    },
  };
}

/** One row per shipment: checkbox, name, amount charged to the customer. */
export function QuoteShippingRows({ state, disabled, invalidKey }: { state: QuoteShippingState; disabled: boolean; invalidKey: string | null }) {
  const id = useId();
  return (
    <fieldset className="grid gap-1" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Spedizioni</legend>
      {state.rows.map((r) => {
        const waiting = state.estimating && r.key === RETURN_ESTIMATE_KEY;
        return (
          <div key={r.key} className="flex items-center gap-3">
            <Checkbox
              id={`${id}-${r.key}`}
              checked={r.checked}
              onCheckedChange={(v) => state.change(r.key, { checked: v === true })}
              disabled={disabled}
            />
            <Label htmlFor={`${id}-${r.key}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 leading-snug font-normal md:min-h-9">
              <span className="min-w-0">{r.label}</span>
              {waiting && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
            </Label>
            <div className="w-28 shrink-0">
              <Label htmlFor={`${id}-${r.key}-eur`} className="sr-only">
                Importo {r.label}
              </Label>
              <EuroField
                id={`${id}-${r.key}-eur`}
                cents={r.cents}
                onChange={(cents) => state.change(r.key, { cents, checked: r.checked || cents !== null })}
                invalid={invalidKey === r.key}
                placeholder={waiting ? "…" : "0,00"}
              />
            </div>
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {state.estimating ? "Calcolo la stima del ritorno…" : state.note}
      </p>
    </fieldset>
  );
}

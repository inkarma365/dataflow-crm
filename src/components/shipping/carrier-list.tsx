"use client";

import { Printer } from "lucide-react";
import { useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { longDay, shortDay } from "@/domain/pickup-dates";
import { deliveryText, PICKUP_RANGE_LABELS, serviceSpokenName } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { QuotedService } from "@/server/shipments";

/** Paccofacile accessory id of the insurance (price shown as "di cui assicurazione"). */
const INSURANCE_ACCESSORY_ID = 7;
const VISIBLE = 3;

const BADGE_TONE: Record<string, string> = {
  Preferito: "bg-brand/12 text-brand",
  "Più economico": "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  "Ritiro prima": "bg-sky-500/12 text-sky-700 dark:text-sky-300",
};

function insurancePart(s: QuotedService): number | null {
  const a = s.accessories.find((x) => x.accessoryId === INSURANCE_ACCESSORY_ID);
  return a ? a.priceCents : null;
}

/**
 * "Scegli il corriere" (UX §3.3, §13): a radio group in price order, the first 3 and "Mostra altri
 * N"; one badge per row; in a pickup the printer note and the "Solo senza stampa" filter. While a
 * new quote runs the rows become skeletons (`aria-busy`, "Calcolo i prezzi…") without emptying the
 * selection. The selected row stays visible even when it is past the first 3 or filtered out.
 */
export function CarrierList({
  services,
  value,
  onChange,
  loading,
  showPrinter,
  labelledBy,
}: {
  services: QuotedService[];
  value: number | null;
  onChange: (serviceId: number) => void;
  loading: boolean;
  /** Pickups: the customer prints the label. */
  showPrinter: boolean;
  labelledBy: string;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [noPrinter, setNoPrinter] = useState(false);
  const canFilter = showPrinter && services.some((s) => !s.printerRequired) && services.some((s) => s.printerRequired);
  const filtered = canFilter && noPrinter ? services.filter((s) => !s.printerRequired || s.serviceId === value) : services;
  const shown = expanded ? filtered : filtered.filter((s, i) => i < VISIBLE || s.serviceId === value);
  const hidden = filtered.length - shown.length;

  if (loading && services.length === 0) {
    return (
      <div className="grid gap-2" aria-busy="true">
        <span className="sr-only">Calcolo i prezzi…</span>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      {canFilter && (
        <div className="flex min-h-11 items-center justify-end gap-2 md:min-h-8">
          <Label htmlFor={`${id}-np`} className="text-sm font-normal text-muted-foreground">
            Solo senza stampa
          </Label>
          <Switch id={`${id}-np`} checked={noPrinter} onCheckedChange={setNoPrinter} size="sm" />
        </div>
      )}
      <div className="relative" aria-busy={loading || undefined}>
        {loading && <span className="sr-only">Calcolo i prezzi…</span>}
        <RadioGroup
          value={value === null ? "" : String(value)}
          onValueChange={(v) => onChange(Number(v))}
          aria-labelledby={labelledBy}
          className="gap-0 overflow-hidden rounded-lg border"
        >
          {shown.map((s) => {
            const rid = `${id}-${s.serviceId}`;
            const insured = insurancePart(s);
            const checked = s.serviceId === value;
            return (
              <label
                key={s.serviceId}
                htmlFor={rid}
                className={cn(
                  "flex min-h-16 cursor-pointer items-center gap-3 border-b px-3 py-2 last:border-b-0 has-focus-visible:bg-muted/60",
                  checked ? "bg-brand/5" : "hover:bg-muted/40",
                )}
              >
                <RadioGroupItem id={rid} value={String(s.serviceId)} aria-label={serviceSpokenName(s, longDay)} />
                <span className="grid w-[4.5rem] shrink-0 text-sm leading-tight" aria-hidden>
                  {loading ? (
                    <Skeleton className="h-8 w-16" />
                  ) : (
                    <>
                      <span className="font-medium">{s.pickupDate ? shortDay(s.pickupDate) : "—"}</span>
                      <span className="text-xs text-muted-foreground">{s.pickupRange ? PICKUP_RANGE_LABELS[s.pickupRange] : ""}</span>
                    </>
                  )}
                </span>
                <span className="grid min-w-0 flex-1 text-sm leading-tight" aria-hidden>
                  <span className="truncate font-medium">
                    {s.carrier}
                    {s.name && s.name !== s.carrier && <span className="font-normal text-muted-foreground"> {s.name}</span>}
                  </span>
                  {s.deliveryDays ? <span className="text-xs text-muted-foreground">{deliveryText(s.deliveryDays)}</span> : null}
                  {insured !== null && !loading && (
                    <span className="text-xs text-muted-foreground tabular-nums">di cui assicurazione {formatEuro(insured)}</span>
                  )}
                  {showPrinter && s.printerRequired && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Printer className="size-3" />
                      Il cliente stampa l&apos;etichetta
                    </span>
                  )}
                </span>
                <span className="grid shrink-0 justify-items-end gap-0.5 text-right leading-tight" aria-hidden>
                  {loading ? (
                    <Skeleton className="h-5 w-14" />
                  ) : (
                    <span className="text-sm font-semibold tabular-nums">{formatEuro(s.priceTotalCents)}</span>
                  )}
                  {s.badge && <span className={cn("rounded-full px-1.5 py-0.5 text-[11px] font-medium", BADGE_TONE[s.badge])}>{s.badge}</span>}
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </div>
      {(hidden > 0 || expanded) && filtered.length > VISIBLE && (
        <button
          type="button"
          className="min-h-11 rounded-md text-sm font-medium text-brand underline-offset-4 hover:underline md:min-h-8"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Mostra meno" : `Mostra ${hidden === 1 ? "un altro corriere" : `altri ${hidden} corrieri`}`}
        </button>
      )}
    </div>
  );
}

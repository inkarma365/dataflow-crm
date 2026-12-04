"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PRICING_LABELS } from "@/domain/parcel-presets";
import { customerPrice, PRICING_MODES, pricingLine, type PricingMode } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EuroField } from "./euro-field";

export type PricingValue = { mode: PricingMode; freeCents: number | null };

/** "Gratis" / "Al costo, 6,79 €" / "10,00 €": the closed summary row of the sheet. */
export function pricingSummary(v: PricingValue, costCents: number | null): string {
  if (v.mode === "gratis") return PRICING_LABELS.gratis;
  if (v.mode === "costo") return costCents === null ? PRICING_LABELS.costo : `${PRICING_LABELS.costo}, ${formatEuro(costCents)}`;
  return v.freeCents === null ? PRICING_LABELS.libero : formatEuro(v.freeCents);
}

/**
 * What the customer pays (UX §6.1): Gratis / Al costo / Prezzo libero, the price input only for
 * "Prezzo libero", and the operator-only line with cost and margin (negative in destructive, with
 * "margine negativo" for screen readers). `costCents` is the selected service's price (null while
 * quoting). Internal data: never on public pages or in emails.
 */
export function PricingPicker({
  value,
  onChange,
  costCents,
  error,
}: {
  value: PricingValue;
  onChange: (v: PricingValue) => void;
  costCents: number | null;
  error?: string | null;
}) {
  const id = useId();
  const line = costCents === null ? null : pricingLine(value.mode, costCents, customerPrice(value.mode, costCents, value.freeCents), formatEuro);
  return (
    <div className="grid gap-3">
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={0}
        value={value.mode}
        onValueChange={(m) => m && onChange({ ...value, mode: m as PricingMode })}
        aria-label="Quanto paga il cliente"
        className="w-full"
      >
        {PRICING_MODES.map((m) => (
          <ToggleGroupItem key={m} value={m} className="h-11 flex-1 px-2 md:h-9">
            {PRICING_LABELS[m]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {value.mode === "libero" && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-price`}>Prezzo al cliente</Label>
          <EuroField
            id={`${id}-price`}
            cents={value.freeCents}
            onChange={(freeCents) => onChange({ ...value, freeCents })}
            invalid={!!error}
            describedBy={error ? `${id}-err` : undefined}
            placeholder="10,00"
          />
          {error && (
            <p id={`${id}-err`} className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      {line && (
        <p className="text-sm text-muted-foreground tabular-nums">
          {line.text}
          {line.margin && (
            <>
              {" "}
              <span className={cn(line.negative && "font-medium text-destructive")}>{line.margin}</span>
              {line.negative && <span className="sr-only"> (margine negativo)</span>}.
            </>
          )}
        </p>
      )}
    </div>
  );
}

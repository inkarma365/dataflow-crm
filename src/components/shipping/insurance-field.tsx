"use client";

import { useEffect, useId, useRef } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatEuro } from "@/lib/format";
import { EuroField } from "./euro-field";

export type InsuranceValue = { enabled: boolean; valueCents: number | null };

/** The insured value sent to a quote: null when off or not a positive amount yet. */
export function insuranceCents(v: InsuranceValue): number | null {
  return v.enabled && v.valueCents !== null && v.valueCents > 0 ? v.valueCents : null;
}

/** "Sì, 300,00 €" / "No": the closed summary row of the sheet. */
export function insuranceSummary(v: InsuranceValue): string {
  const c = insuranceCents(v);
  return c === null ? "No" : `Sì, ${formatEuro(c)}`;
}

/**
 * "Assicura il contenuto" (UX §7): off by default; on → "Valore assicurato" in € (focus goes there,
 * the sheet re-quotes 600 ms after the last digit). `coverage` (insured services / services of the
 * last quote without insurance) shows "Solo N corrieri su M assicurano questa spedizione." when
 * some carriers drop out. The data sentence of the helper is only for the RD workspace.
 */
export function InsuranceField({
  value,
  onChange,
  coverage,
  dataRecovery,
}: {
  value: InsuranceValue;
  onChange: (v: InsuranceValue) => void;
  coverage: { insured: number; total: number } | null;
  dataRecovery: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const wasOn = useRef(value.enabled);
  useEffect(() => {
    if (value.enabled && !wasOn.current) input.current?.focus();
    wasOn.current = value.enabled;
  }, [value.enabled]);
  const missing = value.enabled && (value.valueCents === null || value.valueCents <= 0);
  return (
    <div className="grid gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Label htmlFor={`${id}-on`}>Assicura il contenuto</Label>
        <Switch id={`${id}-on`} checked={value.enabled} onCheckedChange={(enabled) => onChange({ ...value, enabled })} />
      </div>
      {value.enabled && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-value`}>Valore assicurato</Label>
          <EuroField
            ref={input}
            id={`${id}-value`}
            cents={value.valueCents}
            onChange={(valueCents) => onChange({ ...value, valueCents })}
            describedBy={`${id}-help`}
            invalid={missing && value.valueCents !== null}
            placeholder="300,00"
          />
          <p id={`${id}-help`} className="text-sm text-muted-foreground">
            Indica il valore del dispositivo. Il rimborso segue le condizioni del corriere
            {dataRecovery ? " e non copre il valore dei dati." : "."}
          </p>
        </div>
      )}
      {value.enabled && coverage && coverage.insured > 0 && coverage.insured < coverage.total && (
        <p className="text-sm text-muted-foreground">
          Solo {coverage.insured} {coverage.insured === 1 ? "corriere" : "corrieri"} su {coverage.total} {coverage.insured === 1 ? "assicura" : "assicurano"} questa spedizione.
        </p>
      )}
    </div>
  );
}

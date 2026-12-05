"use client";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CarriersResult } from "@/server/shipping-settings";

const NO_CARRIER = "none";

/** "Corriere preferito": the carriers of the connected account (null while loading). */
export function ShippingCarrierField({
  configured,
  carriers,
  onRetry,
  value,
  onChange,
  pending,
}: {
  configured: boolean;
  carriers: CarriersResult | null;
  onRetry: () => void;
  value: number | null;
  onChange: (serviceId: number | null) => void;
  pending: boolean;
}) {
  const carrierOptions = carriers?.ok ? carriers.carriers : [];
  const preferredMissing = value !== null && !carrierOptions.some((c) => c.serviceId === value);
  return (
    <Field>
      <FieldLabel htmlFor="ship-carrier">Corriere preferito</FieldLabel>
      {!configured ? (
        <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
          Collega Paccofacile qui sopra per scegliere il corriere preferito.
        </p>
      ) : carriers && !carriers.ok ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-destructive">{carriers.error}</span>
          <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onRetry}>
            Riprova
          </Button>
        </div>
      ) : (
        <Select
          value={value === null ? NO_CARRIER : String(value)}
          onValueChange={(v) => onChange(v === NO_CARRIER ? null : Number(v))}
          disabled={pending || carriers === null}
        >
          <SelectTrigger id="ship-carrier" className="h-11! w-full min-w-0 sm:max-w-sm md:h-9!" aria-busy={carriers === null || undefined}>
            <SelectValue placeholder={carriers === null ? "Carico i corrieri…" : "Nessuno"} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_CARRIER}>Nessuno</SelectItem>
            {preferredMissing && <SelectItem value={String(value)}>Servizio {value}</SelectItem>}
            {carrierOptions.map((c) => (
              <SelectItem key={c.serviceId} value={String(c.serviceId)}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <FieldDescription>Viene preselezionato ed etichettato «Preferito». Non cambia l&apos;ordine per prezzo.</FieldDescription>
    </Field>
  );
}

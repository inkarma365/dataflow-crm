"use client";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BILLING_DATE_LABELS, BILLING_TYPE_LABELS } from "@/domain/parcel-presets";
import type { ShippingBilling } from "@/domain/shipping-types";

const UNSET = "unset";

/** Paccofacile's purchase document and invoice frequency: required before using Reale. */
export function ShippingBillingFields({
  billing,
  error,
  pending,
  onChange,
}: {
  billing: ShippingBilling;
  error: string | undefined;
  pending: boolean;
  onChange: (billing: ShippingBilling) => void;
}) {
  return (
    <div className="grid gap-5 sm:grid-cols-2" role="group" aria-labelledby="ship-billing-label">
      <p id="ship-billing-label" className="sr-only">
        Documento d&apos;acquisto Paccofacile
      </p>
      <BillingSelect
        id="ship-billing-type"
        label="Documento d'acquisto"
        value={billing.type}
        options={[2, 1]}
        labels={BILLING_TYPE_LABELS}
        invalid={!!error}
        disabled={pending}
        onChange={(type) => onChange({ ...billing, type })}
      />
      <BillingSelect
        id="ship-billing-date"
        label="Frequenza fattura"
        value={billing.date}
        options={[1, 2]}
        labels={BILLING_DATE_LABELS}
        invalid={!!error}
        disabled={pending}
        onChange={(date) => onChange({ ...billing, date })}
      />
      <div className="sm:col-span-2">
        {error ? (
          <FieldError>{error}</FieldError>
        ) : (
          <FieldDescription>
            Come Paccofacile documenta ogni acquisto. Obbligatorio prima di usare l&apos;ambiente Reale.
          </FieldDescription>
        )}
      </div>
    </div>
  );
}

function BillingSelect({
  id,
  label,
  value,
  options,
  labels,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: 1 | 2 | null;
  options: (1 | 2)[];
  labels: Record<1 | 2, string>;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: 1 | 2 | null) => void;
}) {
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value === null ? UNSET : String(value)} onValueChange={(v) => onChange(v === UNSET ? null : (Number(v) as 1 | 2))} disabled={disabled}>
        <SelectTrigger id={id} className="h-11! w-full min-w-0 md:h-9!" aria-invalid={invalid || undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNSET}>Da scegliere</SelectItem>
          {options.map((t) => (
            <SelectItem key={t} value={String(t)}>
              {labels[t]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

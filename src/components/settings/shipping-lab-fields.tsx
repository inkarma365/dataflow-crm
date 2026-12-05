"use client";

import { AddressField, type AddressFieldErrors } from "@/components/address/address-field";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { AddressParts, ShipmentParty } from "@/domain/address";

export type LabContact = "name" | "phone" | "email";

/** Id prefix of the lab address inputs (the form focuses the first invalid one). */
export const LAB_ADDRESS_ID = "ship-lab-addr";

/** The lab's name, contacts and address: sender of returns, recipient of pickups. */
export function ShippingLabFields({
  lab,
  labAddress,
  errors,
  pending,
  setLab,
}: {
  lab: ShipmentParty;
  labAddress: AddressParts;
  errors: { lab?: Partial<Record<LabContact, string>>; address?: AddressFieldErrors };
  pending: boolean;
  setLab: (p: Partial<ShipmentParty>) => void;
}) {
  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        {(
          [
            { key: "name", label: "Nome sul pacco", props: { autoComplete: "organization", maxLength: 50 } },
            { key: "phone", label: "Telefono", props: { type: "tel", inputMode: "tel", autoComplete: "tel" } },
            { key: "email", label: "Email", props: { type: "email", inputMode: "email", autoComplete: "email" }, wide: true },
          ] as const
        ).map((f) => (
          <Field key={f.key} data-invalid={!!errors.lab?.[f.key] || undefined} className={"wide" in f ? "sm:col-span-2" : undefined}>
            <FieldLabel htmlFor={`ship-lab-${f.key}`}>{f.label}</FieldLabel>
            <Input
              id={`ship-lab-${f.key}`}
              className="h-11 md:h-9"
              value={lab[f.key] ?? ""}
              aria-invalid={!!errors.lab?.[f.key] || undefined}
              disabled={pending}
              onChange={(e) => setLab({ [f.key]: f.key === "email" ? e.target.value || null : e.target.value })}
              {...f.props}
            />
            {errors.lab?.[f.key] && <FieldError>{errors.lab[f.key]}</FieldError>}
          </Field>
        ))}
      </div>
      <AddressField
        idPrefix={LAB_ADDRESS_ID}
        value={labAddress}
        onChange={(a) => setLab(a)}
        errors={errors.address}
        disabled={pending}
      />
    </>
  );
}

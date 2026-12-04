"use client";

import { ChevronDown, Truck } from "lucide-react";
import { useEffect, useState } from "react";
import { quotePreviewAction } from "@/app/(app)/w/[ws]/nuova/actions";
import { AddressField, type AddressFieldErrors } from "@/components/address/address-field";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { addressLines, emptyAddressParts, type AddressParts } from "@/domain/address";
import { pickupAddress, pickupAddressErrors, visibleDevices, type DraftPickup, type IntakeDraft } from "@/domain/intake";
import { parcelsSummary, PRICING_LABELS } from "@/domain/parcel-presets";
import { shortDay } from "@/domain/pickup-dates";
import { PICKUP_RANGE_LABELS, parcelsForJob, type Parcel, type ParcelPreset, type PricingMode } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import type { QuotedService } from "@/server/shipments";

/** Intake pickup settings from the server: presets and default pricing (Impostazioni › Spedizioni). */
export type IntakeShipping = { parcelPresets: Record<string, ParcelPreset>; pricing: PricingMode };

/** Preview quotes kept for 10 minutes per locality and parcels (module memory, this tab only). */
export const PREVIEW_TTL_MS = 10 * 60_000;
const previewCache = new Map<string, { at: number; services: QuotedService[] }>();

/** Cached preview for `key` when younger than 10 minutes. */
export function cachedPreview(key: string, now: number): QuotedService[] | null {
  const hit = previewCache.get(key);
  if (!hit || now - hit.at > PREVIEW_TTL_MS) return null;
  return hit.services;
}

/** The parcels of the intake: as edited, else from the devices' presets. */
export function intakeParcels(d: IntakeDraft, presets: Record<string, ParcelPreset>): Parcel[] {
  if (d.pickup.parcels?.length) return d.pickup.parcels;
  if (!d.deviceType) return [];
  return parcelsForJob(visibleDevices(d).map(() => ({ type: d.deviceType })), presets);
}

type Preview = { kind: "idle" } | { kind: "loading" } | { kind: "ok"; best: QuotedService | null } | { kind: "error" };

/**
 * "Ritiro dal cliente" in the intake (UX §3.2): a read-only summary (parcel from the devices,
 * the customer's locality, the default customer price) with an indicative quote in the background
 * (`quotePreviewAction`, localities and parcels only, cached 10 minutes). Parcel and carrier are
 * chosen in the sheet after saving. A missing or incomplete address is completed here
 * (`AddressField`), and saved on the customer with the job. Switch off: the customer ships by
 * themselves (the tracking field). With the switch on the tracking stays under "Ho già un tracking".
 * `onPreferred` gets the carrier to preselect in the sheet (preferred, else the cheapest).
 */
export function PickupBlock({
  draft,
  shipping,
  onPickup,
  onTracking,
  onPreferred,
  addressErrors,
}: {
  draft: IntakeDraft;
  shipping: IntakeShipping;
  onPickup: (p: DraftPickup) => void;
  onTracking: (t: string) => void;
  onPreferred: (serviceId: number | null) => void;
  /** Shown after a save attempt (UX §8.4). */
  addressErrors: AddressFieldErrors | null;
}) {
  const p = draft.pickup;
  const parcels = intakeParcels(draft, shipping.parcelPresets);
  const address = pickupAddress(draft);
  const missing = Object.keys(pickupAddressErrors(draft)).length > 0;
  // the address completed here stays editable even once it is complete
  const [editAddress, setEditAddress] = useState(missing);
  // another customer: the block opens or folds on that customer's address (state from props)
  const customerId = draft.customer?.id ?? null;
  const [editFor, setEditFor] = useState(customerId);
  if (editFor !== customerId) {
    setEditFor(customerId);
    setEditAddress(missing);
  }
  const [preview, setPreview] = useState<Preview>({ kind: "idle" });
  const [trackingOpen, setTrackingOpen] = useState(!!draft.tracking.trim());

  const locality = !missing && address ? { postalCode: address.postalCode, city: address.city, province: address.province, country: address.country || "IT" } : null;
  const key = p.requested && locality && parcels.length ? JSON.stringify({ locality, parcels, insurance: p.insuranceCents }) : null;

  useEffect(() => {
    if (!key) return;
    let stale = false;
    const { locality: from, parcels: list, insurance } = JSON.parse(key) as { locality: NonNullable<typeof locality>; parcels: Parcel[]; insurance: number | null };
    const pick = (services: QuotedService[]) => {
      const best = services.find((s) => s.preferred) ?? services[0] ?? null;
      setPreview({ kind: "ok", best });
      onPreferred(best?.serviceId ?? null);
    };
    const timer = window.setTimeout(async () => {
      const cached = cachedPreview(key, Date.now());
      if (cached) return pick(cached);
      setPreview({ kind: "loading" });
      try {
        const r = await quotePreviewAction({ fromLocality: from, parcels: list, insuranceCents: insurance });
        if (stale) return;
        if (!r.ok) {
          setPreview({ kind: "error" });
          onPreferred(null);
          return;
        }
        previewCache.set(key, { at: Date.now(), services: r.services });
        pick(r.services);
      } catch {
        if (!stale) setPreview({ kind: "error" });
      }
    }, 400);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [key, onPreferred]);

  const tracking = (
    <Field>
      <FieldLabel htmlFor="tracking">Tracking</FieldLabel>
      <Input
        id="tracking"
        value={draft.tracking}
        onChange={(e) => onTracking(e.target.value)}
        placeholder="Numero di spedizione"
        autoComplete="off"
        className="h-11 font-mono placeholder:font-sans md:h-9"
      />
    </Field>
  );

  const [line1, line2] = address ? addressLines(address) : ["", ""];
  const summary = parcelsSummary(parcels);
  const one = parcels.length === 1 ? parcels[0] : null;
  const parcelText = one?.type === "pacco" && !summary.includes("×") ? `${summary}, ${one.lengthCm}×${one.heightCm}×${one.depthCm} cm` : summary;

  return (
    <div className="grid gap-3">
      <div className="rounded-lg border">
        <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
          <Label htmlFor="pickup-on" className="flex items-center gap-2 font-medium">
            <Truck className="size-4 text-muted-foreground" aria-hidden />
            Ritiro dal cliente
          </Label>
          <Switch
            id="pickup-on"
            checked={p.requested}
            onCheckedChange={(requested) => onPickup({ ...p, requested })}
            aria-describedby={p.requested ? "pickup-help" : undefined}
          />
        </div>
        {p.requested && (
          <div className="grid gap-2 border-t px-3 py-3 text-sm">
            <p>
              {parcels.length ? (
                parcelText
              ) : (
                <span className="text-muted-foreground">Scegli il tipo di dispositivo per il collo.</span>
              )}
            </p>
            {editAddress || missing ? (
              <div className="grid gap-2" data-invalid={addressErrors ? "true" : undefined}>
                <AddressField
                  label="Indirizzo di ritiro"
                  idPrefix="pickup-address"
                  value={address ?? emptyAddressParts()}
                  onChange={(a: AddressParts) => onPickup({ ...p, address: a })}
                  errors={addressErrors ?? undefined}
                  legacyText={draft.customer && !draft.customer.addressParts ? draft.customer.addressText : null}
                />
                {addressErrors && <p className="text-sm text-destructive">Serve l&apos;indirizzo completo per richiedere il ritiro.</p>}
              </div>
            ) : (
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span>
                  Da {line1}
                  {line2 ? `, ${line2}` : ""}
                </span>
                <button type="button" className="min-h-11 text-sm font-medium text-brand underline-offset-4 hover:underline md:min-h-0" onClick={() => setEditAddress(true)}>
                  Modifica
                </button>
              </p>
            )}
            <p>
              <span className="text-muted-foreground">Costo al cliente:</span> {PRICING_LABELS[shipping.pricing]}
            </p>
            <p className="text-muted-foreground" aria-live="polite">
              {preview.kind === "loading"
                ? "Calcolo i prezzi…"
                : preview.kind === "ok" && preview.best
                  ? `Indicativo: ${preview.best.carrier} ${formatEuro(preview.best.priceTotalCents)}${
                      preview.best.pickupDate ? `, ritiro ${shortDay(preview.best.pickupDate)}${preview.best.pickupRange ? ` ${PICKUP_RANGE_LABELS[preview.best.pickupRange]}` : ""}` : ""
                    }. `
                  : preview.kind === "ok"
                    ? "Nessun corriere per questa località. "
                    : preview.kind === "error"
                      ? "Prezzi non disponibili ora: la pratica si salva lo stesso. "
                      : ""}
              Scegli il corriere dopo il salvataggio.
            </p>
          </div>
        )}
      </div>
      {p.requested && (
        <p id="pickup-help" className="text-xs text-muted-foreground">
          Il cliente spedisce da solo? Spegni e inserisci il tracking.
        </p>
      )}
      {p.requested ? (
        <Collapsible open={trackingOpen} onOpenChange={setTrackingOpen}>
          <CollapsibleTrigger className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground md:min-h-8">
            Ho già un tracking
            <ChevronDown className={trackingOpen ? "size-4 rotate-180 transition-transform motion-reduce:transition-none" : "size-4 transition-transform motion-reduce:transition-none"} aria-hidden />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">{tracking}</CollapsibleContent>
        </Collapsible>
      ) : (
        tracking
      )}
    </div>
  );
}

// Explicit .ts extensions: imported by src/db/schema.ts, which also runs under plain node (scripts).
import type { ShipmentParty } from "./address.ts";

/** ritiro = customer → lab (pickup at the customer's), ritorno = lab → customer. */
export const SHIPMENT_DIRECTIONS = ["ritiro", "ritorno"] as const;
export type ShipmentDirection = (typeof SHIPMENT_DIRECTIONS)[number];

/** Stored states. "In viaggio" is derived (see `displayStatus` in shipping.ts), never stored. */
export const SHIPMENT_STATUS_KEYS = ["bozza", "creata", "pagata", "etichetta_pronta", "consegnata", "errore", "annullata"] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUS_KEYS)[number];

export const SHIPPING_ENVIRONMENTS = ["sandbox", "live"] as const;
export type ShippingEnvironment = (typeof SHIPPING_ENVIRONMENTS)[number];

/** gratis: customer pays 0; costo: customer pays the real cost; libero: a price typed by the operator. */
export const PRICING_MODES = ["gratis", "costo", "libero"] as const;
export type PricingMode = (typeof PRICING_MODES)[number];

export const PICKUP_RANGES = ["AM", "PM"] as const;
export type PickupRange = (typeof PICKUP_RANGES)[number];

/** Paccofacile envelope sizes (shipment_type 5). */
export const ENVELOPE_SIZES = ["LETTERA", "PICCOLA", "MEDIA"] as const;
export type EnvelopeSize = (typeof ENVELOPE_SIZES)[number];

/**
 * One parcel. Weight in grams (integer, Paccofacile wants kg with min 1 kg), dimensions in whole cm
 * (min 2 cm): length = dim1, height = dim2, depth = dim3 (Paccofacile order).
 */
export type Parcel =
  | { type: "pacco"; weightGrams: number; lengthCm: number; heightCm: number; depthCm: number }
  | { type: "busta"; size: EnvelopeSize };

export const PARCEL_PRESET_KEYS = ["busta_piccola", "busta_media", "pacco_piccolo", "pacco_medio", "su_misura"] as const;
export type ParcelPresetKey = (typeof PARCEL_PRESET_KEYS)[number];

/**
 * Default parcel of a device type (Impostazioni › Spedizioni). For multi-disk types (NAS, RAID,
 * server) `perDiskGrams` is added to the weight for each disk.
 */
export type ParcelPreset = { preset: ParcelPresetKey; parcel: Parcel; perDiskGrams: number | null };

/** A label document saved under `${DATA_DIR}/uploads/<jobId>/spedizioni/`. */
export type LabelFile = { kind: string; path: string };

/** `buy` billing: type 1 = ricevuta, 2 = fattura; date 1 = mensile, 2 = singola. null = not chosen yet. */
export type ShippingBilling = { type: 1 | 2 | null; date: 1 | 2 | null };

/** Settings key `shipping` (credentials live in a separate row, see server/shipping-settings.ts). */
export type ShippingSettings = {
  environment: ShippingEnvironment;
  /** Sender of returns and recipient of pickups. Empty until an admin fills it in. */
  lab: ShipmentParty;
  /** Device type key (catalog.ts DEVICE_TYPES, both workspaces) → default parcel. */
  parcelPresets: Record<string, ParcelPreset>;
  /** Paccofacile service_id preselected and tagged "Preferito"; it does not change the order. */
  preferredServiceId: number | null;
  defaultPricing: Record<ShipmentDirection, PricingMode>;
  billing: ShippingBilling;
};

/**
 * A shipment's share of the quote total ("di cui spedizione"). `shipmentId` null: the estimate of a
 * return not requested yet ("Spedizione al cliente (stima)").
 */
export type QuoteShippingLine = { shipmentId: string | null; direction: ShipmentDirection; cents: number };

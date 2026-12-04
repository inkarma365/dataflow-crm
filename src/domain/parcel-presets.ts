import { DEVICE_TYPES, WORKSPACES, type Workspace } from "./catalog";
import type { Parcel, ParcelPreset, ParcelPresetKey, PricingMode, ShippingBilling } from "./shipping-types";

/** Impostazioni › Spedizioni: labels and starting values of the parcel presets (UX §9). */
export const PARCEL_PRESET_LABELS: Record<ParcelPresetKey, string> = {
  busta_piccola: "Busta piccola",
  busta_media: "Busta media",
  pacco_piccolo: "Pacco piccolo",
  pacco_medio: "Pacco medio",
  su_misura: "Su misura",
};

/** The parcel a preset starts from when chosen in the editor (sizes stay editable for boxes). */
export const PARCEL_PRESET_START: Record<ParcelPresetKey, Parcel> = {
  busta_piccola: { type: "busta", size: "PICCOLA" },
  busta_media: { type: "busta", size: "MEDIA" },
  pacco_piccolo: { type: "pacco", weightGrams: 1000, lengthCm: 25, heightCm: 20, depthCm: 12 },
  pacco_medio: { type: "pacco", weightGrams: 3000, lengthCm: 40, heightCm: 30, depthCm: 30 },
  su_misura: { type: "pacco", weightGrams: 5000, lengthCm: 50, heightCm: 40, depthCm: 30 },
};

export const PRICING_LABELS: Record<PricingMode, string> = { gratis: "Gratis", costo: "Al costo", libero: "Prezzo libero" };

export const BILLING_TYPE_LABELS: Record<1 | 2, string> = { 2: "Fattura", 1: "Ricevuta" };
export const BILLING_DATE_LABELS: Record<1 | 2, string> = { 1: "Mensile", 2: "Singola" };

/** Both billing choices are made: required before the first purchase in Reale (UX §9). */
export function billingComplete(b: ShippingBilling): boolean {
  return b.type !== null && b.date !== null;
}

/** "1 kg", "0,7 kg", "15 kg" (grams in, Italian decimal comma, at most one decimal). */
export function formatKg(grams: number): string {
  const kg = Math.round(grams / 100) / 10;
  return `${kg.toLocaleString("it-IT", { maximumFractionDigits: 1 })} kg`;
}

/** "2,5" / "2.5" / "3" → grams; null when not a positive number. */
export function parseKg(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const grams = Math.round(Number(t) * 1000);
  return grams > 0 ? grams : null;
}

/** One line per preset: "Pacco piccolo · 1 kg · 25×20×12 cm", "Pacco medio · 3 kg + 0,7 kg per disco · …". */
export function describePreset(p: ParcelPreset): string {
  const name = PARCEL_PRESET_LABELS[p.preset];
  if (p.parcel.type === "busta") return name;
  const weight = p.perDiskGrams ? `${formatKg(p.parcel.weightGrams)} + ${formatKg(p.perDiskGrams)} per disco` : formatKg(p.parcel.weightGrams);
  return `${name} · ${weight} · ${p.parcel.lengthCm}×${p.parcel.heightCm}×${p.parcel.depthCm} cm`;
}

/** Device types of both workspaces, in catalog order, grouped for the presets editor. */
export const PRESET_GROUPS: { workspace: Workspace; label: string; types: { key: string; label: string; multiDisk: boolean }[] }[] = (
  Object.keys(DEVICE_TYPES) as Workspace[]
).map((ws) => ({
  workspace: ws,
  label: WORKSPACES[ws].label,
  types: DEVICE_TYPES[ws].map((t) => ({ key: t.key, label: t.label, multiDisk: !!t.multiDisk })),
}));

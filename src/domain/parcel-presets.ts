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

/** Saving Reale without both billing choices (server check and settings form). */
export const BILLING_REQUIRED_FOR_LIVE = "Scegli documento d'acquisto e frequenza prima di passare a Reale.";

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

// ---------------------------------------------------------------------------
// Shipment sheet (UX §3.3, §6.1): parcels and pricing summaries
// ---------------------------------------------------------------------------

/** Most parcels in one shipment from the sheet. */
export const MAX_PARCELS = 10;

/** The preset a parcel looks like: an envelope by size, a box by its starting values, else "su_misura". */
export function presetOfParcel(p: Parcel): ParcelPresetKey {
  if (p.type === "busta") return p.size === "MEDIA" ? "busta_media" : "busta_piccola";
  for (const key of ["pacco_piccolo", "pacco_medio"] as const) {
    const s = PARCEL_PRESET_START[key];
    if (s.type === "pacco" && s.weightGrams === p.weightGrams && s.lengthCm === p.lengthCm && s.heightCm === p.heightCm && s.depthCm === p.depthCm) return key;
  }
  return "su_misura";
}

/** "Pacco piccolo, 1 kg" / "Busta media" / "Su misura, 2,5 kg, 30×20×10 cm". */
export function parcelLine(p: Parcel): string {
  const preset = presetOfParcel(p);
  if (p.type === "busta") return PARCEL_PRESET_LABELS[preset];
  const base = `${PARCEL_PRESET_LABELS[preset]}, ${formatKg(Math.max(p.weightGrams, 1000))}`;
  return preset === "su_misura" ? `${base}, ${p.lengthCm}×${p.heightCm}×${p.depthCm} cm` : base;
}

/** Summary row of the sheet: one parcel as `parcelLine`, more as "2 colli, 4 kg" (envelopes count 0 kg). */
export function parcelsSummary(parcels: Parcel[]): string {
  if (parcels.length === 0) return "Nessun collo";
  if (parcels.length === 1) return parcelLine(parcels[0]);
  const grams = parcels.reduce((t, p) => t + (p.type === "pacco" ? Math.max(p.weightGrams, 1000) : 0), 0);
  return grams > 0 ? `${parcels.length} colli, ${formatKg(grams)}` : `${parcels.length} colli`;
}

/**
 * What is wrong with a typed parcel, in Italian (UX §12.3), or null. Under 1 kg is only a notice
 * (`warning`): the courier bills 1 kg anyway and the quote uses 1 kg. Sides under 2 cm block.
 */
export function parcelIssue(p: Parcel): { message: string; blocking: boolean } | null {
  if (p.type === "busta") return null;
  if ([p.lengthCm, p.heightCm, p.depthCm].some((d) => !Number.isInteger(d) || d < 2)) return { message: "Minimo 2 cm per lato.", blocking: true };
  if (!Number.isFinite(p.weightGrams) || p.weightGrams <= 0) return { message: "Indica il peso in kg.", blocking: true };
  if (p.weightGrams < 1000) return { message: "Minimo 1 kg: il corriere fattura comunque 1 kg.", blocking: false };
  return null;
}

/** Parcels as sent to a quote (weights raised to 1 kg, whole grams), or null while one blocks. */
export function parcelsForQuote(parcels: Parcel[]): Parcel[] | null {
  if (parcels.length === 0 || parcels.length > MAX_PARCELS) return null;
  if (parcels.some((p) => parcelIssue(p)?.blocking)) return null;
  return parcels.map((p) => (p.type === "pacco" ? { ...p, weightGrams: Math.max(1000, Math.round(p.weightGrams)) } : p));
}

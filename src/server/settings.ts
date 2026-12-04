import { z } from "zod";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { DEFAULT_SETTINGS, SHIPPING_TEMPLATE_KEYS, type DeepPartial, type Settings } from "@/domain/defaults";
import {
  BODY_MAX,
  companyFields,
  CONDITION_KEYS,
  CONDITIONS_MAX,
  daysField,
  MESSAGE_KEYS,
  SUBJECT_MAX,
  templateText,
  WHATSAPP_MAX,
} from "@/domain/settings-validation";
import { STATUSES } from "@/domain/status";
import { shipmentPartySchema } from "@/domain/address";
import { DEVICE_TYPES } from "@/domain/catalog";
import { ENVELOPE_SIZES, PARCEL_PRESET_KEYS, PRICING_MODES, SHIPPING_ENVIRONMENTS } from "@/domain/shipping-types";

export type { Settings, DeepPartial };

const subject = templateText(MESSAGE_KEYS, SUBJECT_MAX);
const body = templateText(MESSAGE_KEYS, BODY_MAX);
const conditionsText = templateText(CONDITION_KEYS, CONDITIONS_MAX);

const templateSchema = z
  .object({ emailEnabled: z.boolean(), subject, body, whatsapp: templateText(MESSAGE_KEYS, WHATSAPP_MAX) })
  .partial()
  .strict();

const DEVICE_TYPE_KEYS = [...new Set(Object.values(DEVICE_TYPES).flatMap((list) => list.map((t) => t.key)))];

const int = (min: number, max: number) => z.number().int().min(min).max(max);

/** Paccofacile minimums: 1 kg, 2 cm per side. Upper bounds only catch typos. */
export const parcelSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("pacco"),
      weightGrams: int(1000, 1_000_000),
      lengthCm: int(2, 1000),
      heightCm: int(2, 1000),
      depthCm: int(2, 1000),
    })
    .strict(),
  z.object({ type: z.literal("busta"), size: z.enum(ENVELOPE_SIZES) }).strict(),
]);

const parcelPresetSchema = z
  .object({ preset: z.enum(PARCEL_PRESET_KEYS), parcel: parcelSchema, perDiskGrams: int(0, 100_000).nullable() })
  .strict();

const shippingPatchSchema = z
  .object({
    environment: z.enum(SHIPPING_ENVIRONMENTS),
    lab: shipmentPartySchema,
    parcelPresets: z.partialRecord(z.enum(DEVICE_TYPE_KEYS as [string, ...string[]]), parcelPresetSchema),
    preferredServiceId: z.number().int().positive().nullable(),
    defaultPricing: z.object({ ritiro: z.enum(PRICING_MODES), ritorno: z.enum(PRICING_MODES) }).partial().strict(),
    billing: z
      .object({ type: z.union([z.literal(1), z.literal(2)]).nullable(), date: z.union([z.literal(1), z.literal(2)]).nullable() })
      .partial()
      .strict(),
  })
  .partial()
  .strict();

const patchSchema = z
  .object({
    company: z.object(companyFields).partial().strict(),
    conditions: z.object({ rd: conditionsText, re: conditionsText }).partial().strict(),
    templates: z
      .object(Object.fromEntries(STATUSES.map((s) => [s.key, templateSchema.optional()])))
      .strict(),
    quoteTemplate: z.object({ subject, body }).partial().strict(),
    staleDays: daysField("staleDays"),
    custodyDays: daysField("custodyDays"),
    workCopyDays: daysField("workCopyDays"),
    shipping: shippingPatchSchema,
    shippingTemplates: z
      .object(Object.fromEntries(SHIPPING_TEMPLATE_KEYS.map((k) => [k, z.object({ subject, body, whatsapp: templateText(MESSAGE_KEYS, WHATSAPP_MAX) }).partial().strict().optional()])))
      .strict(),
  })
  .partial()
  .strict();

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Values replaced as a whole instead of merged key by key: a parcel preset switching from "pacco"
 * to "busta" must not keep the old weight and sizes, and the lab is always saved complete.
 */
const WHOLE_VALUES = [/^shipping\.lab$/, /^shipping\.parcelPresets\.[^.]+$/];

function deepMerge(base: unknown, over: unknown, path = ""): unknown {
  if (!isObj(base) || !isObj(over) || WHOLE_VALUES.some((re) => re.test(path))) return over === undefined ? base : over;
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v, path ? `${path}.${k}` : k);
  return out;
}

/**
 * Stored overrides of the `Settings` keys only. Other rows of `setting` (e.g. the encrypted
 * `shippingSecrets`, read only by server/shipping-settings.ts) never reach `getSettings`.
 */
function readStored(db: Db): Json {
  const out: Json = {};
  for (const row of db.select().from(setting).all()) {
    if (Object.hasOwn(DEFAULT_SETTINGS, row.key)) out[row.key] = row.value;
  }
  return out;
}

/** Defaults deep-merged with the stored overrides. */
export function getSettings(db: Db): Settings {
  return deepMerge(DEFAULT_SETTINGS, readStored(db)) as Settings;
}

/**
 * Validates the patch (Italian messages: company fields, known placeholders only, day bounds),
 * merges it into the stored values in one transaction and returns the full settings.
 */
export function updateSettings(db: Db, patch: DeepPartial<Settings>): Settings {
  const parsed = patchSchema.parse(patch) as Json;
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const stored = readStored(t);
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      const next = deepMerge(stored[key], value, key);
      t.insert(setting)
        .values({ key, value: next })
        .onConflictDoUpdate({ target: setting.key, set: { value: next } })
        .run();
    }
  });
  return getSettings(db);
}

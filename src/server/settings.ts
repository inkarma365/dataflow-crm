import { z } from "zod";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { DEFAULT_SETTINGS, type DeepPartial, type Settings } from "@/domain/defaults";
import { STATUSES } from "@/domain/status";

export type { Settings, DeepPartial };

const str = z.string();
const days = z.number().int().positive();

const templateSchema = z
  .object({ emailEnabled: z.boolean(), subject: str, body: str, whatsapp: str })
  .partial()
  .strict();

const patchSchema = z
  .object({
    company: z
      .object({
        name: str,
        legalName: str,
        vat: str,
        rea: str,
        address: str,
        phone: str,
        email: str,
        pec: str,
        website: str,
      })
      .partial()
      .strict(),
    conditions: z.object({ rd: str, re: str }).partial().strict(),
    templates: z
      .object(Object.fromEntries(STATUSES.map((s) => [s.key, templateSchema.optional()])))
      .strict(),
    quoteTemplate: z.object({ subject: str, body: str }).partial().strict(),
    staleDays: days,
    custodyDays: days,
    workCopyDays: days,
  })
  .partial()
  .strict();

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v);
  return out;
}

function readStored(db: Db): Json {
  const out: Json = {};
  for (const row of db.select().from(setting).all()) out[row.key] = row.value;
  return out;
}

/** Defaults deep-merged with the stored overrides. */
export function getSettings(db: Db): Settings {
  return deepMerge(DEFAULT_SETTINGS, readStored(db)) as Settings;
}

/** Validates the patch, merges it into the stored values and returns the full settings. */
export function updateSettings(db: Db, patch: DeepPartial<Settings>): Settings {
  const parsed = patchSchema.parse(patch) as Json;
  const stored = readStored(db);
  for (const [key, value] of Object.entries(parsed)) {
    if (value === undefined) continue;
    const next = deepMerge(stored[key], value);
    db.insert(setting)
      .values({ key, value: next })
      .onConflictDoUpdate({ target: setting.key, set: { value: next } })
      .run();
  }
  return getSettings(db);
}

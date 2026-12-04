"use client";

import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  describePreset,
  PARCEL_PRESET_LABELS,
  PARCEL_PRESET_START,
  parseKg,
  PRESET_GROUPS,
} from "@/domain/parcel-presets";
import { PARCEL_PRESET_KEYS, type ParcelPreset, type ParcelPresetKey } from "@/domain/shipping-types";
import { cn } from "@/lib/utils";

/** Device type → Italian message of its first invalid value. */
export type PresetErrors = Record<string, string>;

/** Paccofacile minimums: 1 kg, 2 cm per side, whole centimetres. */
export function presetErrors(presets: Record<string, ParcelPreset>): PresetErrors {
  const out: PresetErrors = {};
  for (const [type, p] of Object.entries(presets)) {
    if (p.parcel.type !== "pacco") continue;
    const { weightGrams, lengthCm, heightCm, depthCm } = p.parcel;
    if (!Number.isFinite(weightGrams) || weightGrams < 1000) out[type] = "Il peso minimo è 1 kg.";
    else if ([lengthCm, heightCm, depthCm].some((d) => !Number.isInteger(d) || d < 2)) out[type] = "Ogni lato misura almeno 2 cm, in centimetri interi.";
    else if (p.perDiskGrams !== null && (!Number.isFinite(p.perDiskGrams) || p.perDiskGrams < 0)) out[type] = "Il peso per disco non è valido.";
  }
  return out;
}

const kgText = (grams: number | null) =>
  grams === null || !Number.isFinite(grams) || grams === 0 ? "" : (grams / 1000).toLocaleString("it-IT", { maximumFractionDigits: 3 });

/** Kilograms typed with a comma or a dot; `grams` null/0 shows empty. Keeps what is typed. */
function KgInput({
  id,
  grams,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  grams: number | null;
  onChange: (grams: number | null) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [text, setText] = useState(() => kgText(grams));
  const [seen, setSeen] = useState(grams);
  if (grams !== seen) {
    // changed from outside (preset switch, "Annulla"): show it unless it is what was typed
    setSeen(grams);
    if ((parseKg(text) ?? null) !== (grams || null)) setText(kgText(grams));
  }
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="decimal"
        className="h-11 pr-9 tabular-nums md:h-9"
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          const g = parseKg(e.target.value);
          setSeen(g);
          onChange(g);
        }}
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground" aria-hidden>
        kg
      </span>
    </div>
  );
}

function CmInput({ id, label, value, onChange, invalid }: { id: string; label: string; value: number; onChange: (v: number) => void; invalid?: boolean }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={2}
        step={1}
        className="h-11 tabular-nums md:h-9"
        value={Number.isFinite(value) && value > 0 ? String(value) : ""}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      />
    </div>
  );
}

function PresetEditor({
  idPrefix,
  multiDisk,
  value,
  onChange,
  error,
}: {
  idPrefix: string;
  multiDisk: boolean;
  value: ParcelPreset;
  onChange: (p: ParcelPreset) => void;
  error?: string;
}) {
  const parcel = value.parcel;
  const errorId = `${idPrefix}-error`;
  function choose(preset: ParcelPresetKey) {
    const start = PARCEL_PRESET_START[preset];
    // a box keeps the sizes typed so far when only the name changes ("Su misura" ↔ "Pacco medio")
    const next = start.type === "pacco" && parcel.type === "pacco" && preset === "su_misura" ? parcel : start;
    onChange({ preset, parcel: next, perDiskGrams: next.type === "pacco" && multiDisk ? (value.perDiskGrams ?? 700) : null });
  }
  return (
    <div className="grid gap-3 border-t bg-muted/20 px-3 pt-3 pb-4">
      <div className="grid gap-1.5 sm:max-w-64">
        <Label htmlFor={`${idPrefix}-preset`} className="text-xs font-normal text-muted-foreground">
          Collo
        </Label>
        <Select value={value.preset} onValueChange={(v) => choose(v as ParcelPresetKey)}>
          <SelectTrigger id={`${idPrefix}-preset`} className="h-11! w-full min-w-0 md:h-9!">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PARCEL_PRESET_KEYS.map((k) => (
              <SelectItem key={k} value={k}>
                {PARCEL_PRESET_LABELS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {parcel.type === "busta" ? (
        <p className="text-sm text-muted-foreground">Busta Paccofacile {parcel.size === "PICCOLA" ? "piccola, fino a 1 kg" : "media"}: peso e misure non servono.</p>
      ) : (
        <>
          <div className={cn("grid gap-3", multiDisk ? "grid-cols-2 sm:max-w-md" : "grid-cols-2 sm:max-w-xs sm:grid-cols-1")}>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={`${idPrefix}-weight`} className="text-xs font-normal text-muted-foreground">
                {multiDisk ? "Peso base" : "Peso"}
              </Label>
              <KgInput
                id={`${idPrefix}-weight`}
                grams={parcel.weightGrams}
                invalid={!!error}
                describedBy={error ? errorId : undefined}
                onChange={(g) => onChange({ ...value, parcel: { ...parcel, weightGrams: g ?? 0 } })}
              />
            </div>
            {multiDisk && (
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor={`${idPrefix}-perdisk`} className="text-xs font-normal text-muted-foreground">
                  kg in più per disco
                </Label>
                <KgInput id={`${idPrefix}-perdisk`} grams={value.perDiskGrams} onChange={(g) => onChange({ ...value, perDiskGrams: g })} />
              </div>
            )}
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-xs text-muted-foreground">Misure in cm (L × A × P)</legend>
            <div className="grid grid-cols-3 gap-2 sm:max-w-md">
              <CmInput id={`${idPrefix}-l`} label="Lunghezza" value={parcel.lengthCm} invalid={!!error} onChange={(v) => onChange({ ...value, parcel: { ...parcel, lengthCm: v } })} />
              <CmInput id={`${idPrefix}-h`} label="Altezza" value={parcel.heightCm} invalid={!!error} onChange={(v) => onChange({ ...value, parcel: { ...parcel, heightCm: v } })} />
              <CmInput id={`${idPrefix}-d`} label="Profondità" value={parcel.depthCm} invalid={!!error} onChange={(v) => onChange({ ...value, parcel: { ...parcel, depthCm: v } })} />
            </div>
          </fieldset>
        </>
      )}
      {error && (
        <FieldError id={errorId} className="text-sm">
          {error}
        </FieldError>
      )}
    </div>
  );
}

/**
 * Colli per tipo di dispositivo (UX §9): the device types of both workspaces, one row each with
 * the preset summary; a row opens a small editor (preset, weight, L×A×P; for multi-disk types
 * "Peso base" + "kg in più per disco"). Rows with an error open by themselves.
 */
export function ParcelPresetsEditor({
  value,
  onChange,
  errors = {},
}: {
  value: Record<string, ParcelPreset>;
  onChange: (next: Record<string, ParcelPreset>) => void;
  errors?: PresetErrors;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <div className="grid gap-5">
      {PRESET_GROUPS.map((g) => (
        <section key={g.workspace} aria-labelledby={`${uid}-${g.workspace}`}>
          <h3 id={`${uid}-${g.workspace}`} className="mb-2 text-sm font-medium text-muted-foreground">
            {g.label}
          </h3>
          <ul className="divide-y overflow-hidden rounded-lg border">
            {g.types.map((t) => {
              const preset = value[t.key];
              if (!preset) return null;
              const open = openKey === t.key || !!errors[t.key];
              const panelId = `${uid}-${t.key}-panel`;
              return (
                <li key={t.key}>
                  <button
                    type="button"
                    className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset md:min-h-11"
                    aria-expanded={open}
                    aria-controls={open ? panelId : undefined}
                    onClick={() => setOpenKey(open && openKey === t.key ? null : t.key)}
                  >
                    <span className="w-28 shrink-0 text-sm font-medium sm:w-40">{t.label}</span>
                    <span className={cn("min-w-0 flex-1 text-sm text-muted-foreground", errors[t.key] && "text-destructive")}>
                      {describePreset(preset)}
                    </span>
                    <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
                  </button>
                  {open && (
                    <div id={panelId}>
                      <PresetEditor
                        idPrefix={`${uid}-${t.key}`}
                        multiDisk={t.multiDisk}
                        value={preset}
                        error={errors[t.key]}
                        onChange={(p) => onChange({ ...value, [t.key]: p })}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

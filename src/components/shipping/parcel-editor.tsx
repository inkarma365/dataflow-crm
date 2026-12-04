"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  MAX_PARCELS,
  PARCEL_PRESET_LABELS,
  PARCEL_PRESET_START,
  parcelIssue,
  parseKg,
  presetOfParcel,
} from "@/domain/parcel-presets";
import { PARCEL_PRESET_KEYS, type Parcel, type ParcelPresetKey } from "@/domain/shipping-types";
import { cn } from "@/lib/utils";

const kgText = (grams: number) => (grams > 0 ? (grams / 1000).toLocaleString("it-IT", { maximumFractionDigits: 3 }) : "");

/** Kilograms typed with comma or dot; keeps the text while it is being typed. */
function KgField({ id, grams, onChange, describedBy, invalid }: { id: string; grams: number; onChange: (g: number) => void; describedBy?: string; invalid?: boolean }) {
  const [text, setText] = useState(() => kgText(grams));
  const [seen, setSeen] = useState(grams);
  if (grams !== seen) {
    setSeen(grams);
    if ((parseKg(text) ?? 0) !== grams) setText(kgText(grams));
  }
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        className="h-11 pr-9 tabular-nums md:h-9"
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          setText(e.target.value);
          const g = parseKg(e.target.value) ?? 0;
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

/** Whole centimetres; empty or not a number is 0 (blocked by `parcelIssue`). */
function CmField({ id, label, value, onChange, describedBy, invalid }: { id: string; label: string; value: number; onChange: (n: number) => void; describedBy?: string; invalid?: boolean }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          className="h-11 pr-9 tabular-nums md:h-9"
          value={value > 0 ? String(value) : ""}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
            onChange(digits ? Number(digits) : 0);
          }}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground" aria-hidden>
          cm
        </span>
      </div>
    </div>
  );
}

function ParcelRow({
  parcel,
  index,
  count,
  onChange,
  onRemove,
}: {
  parcel: Parcel;
  index: number;
  count: number;
  onChange: (p: Parcel) => void;
  onRemove: () => void;
}) {
  const id = useId();
  // "Su misura" stays chosen even when the typed values match a preset
  const [custom, setCustom] = useState(() => presetOfParcel(parcel) === "su_misura");
  const preset: ParcelPresetKey = custom ? "su_misura" : presetOfParcel(parcel);
  const issue = parcelIssue(parcel);
  const issueId = `${id}-issue`;

  function choose(key: ParcelPresetKey) {
    setCustom(key === "su_misura");
    if (key === "su_misura") {
      if (parcel.type === "busta") onChange(PARCEL_PRESET_START.su_misura);
      return;
    }
    onChange(PARCEL_PRESET_START[key]);
  }

  return (
    <div className="grid gap-3" role="group" aria-label={count > 1 ? `Collo ${index + 1}` : "Collo"}>
      {count > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Collo {index + 1}</span>
          <Button type="button" variant="ghost" size="sm" className="h-11 text-muted-foreground md:h-8" onClick={onRemove}>
            <Trash2 aria-hidden />
            Rimuovi
            <span className="sr-only"> il collo {index + 1}</span>
          </Button>
        </div>
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={preset}
        onValueChange={(v) => v && choose(v as ParcelPresetKey)}
        aria-label="Tipo di collo"
        className="flex flex-wrap justify-start"
      >
        {PARCEL_PRESET_KEYS.map((k) => (
          <ToggleGroupItem key={k} value={k} className="h-11 px-3 md:h-8">
            {PARCEL_PRESET_LABELS[k]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {parcel.type === "pacco" && preset === "su_misura" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-kg`} className="text-xs text-muted-foreground">
              Peso
            </Label>
            <KgField
              id={`${id}-kg`}
              grams={parcel.weightGrams}
              onChange={(weightGrams) => onChange({ ...parcel, weightGrams })}
              describedBy={issue ? issueId : undefined}
              invalid={issue?.blocking && issue.message.startsWith("Indica")}
            />
          </div>
          {(
            [
              ["lengthCm", "Lunghezza"],
              ["heightCm", "Altezza"],
              ["depthCm", "Profondità"],
            ] as const
          ).map(([key, label]) => (
            <CmField
              key={key}
              id={`${id}-${key}`}
              label={label}
              value={parcel[key]}
              onChange={(n) => onChange({ ...parcel, [key]: n })}
              describedBy={issue ? issueId : undefined}
              invalid={issue?.blocking && parcel[key] < 2}
            />
          ))}
        </div>
      )}
      {issue && (
        <p id={issueId} className={cn("text-sm", issue.blocking ? "text-destructive" : "text-muted-foreground")}>
          {issue.message}
        </p>
      )}
    </div>
  );
}

/**
 * Parcels of a shipment (UX §3.3): preset chips per parcel (Busta piccola … Su misura), weight and
 * sides only for "Su misura", the Paccofacile minimums as you type, "Aggiungi un collo" / "Rimuovi".
 * Keys are positional: rows are only appended or removed.
 */
export function ParcelEditor({ parcels, onChange }: { parcels: Parcel[]; onChange: (parcels: Parcel[]) => void }) {
  const [keys, setKeys] = useState(() => parcels.map((_, i) => i));
  const [next, setNext] = useState(parcels.length);
  const rowKeys = keys.length === parcels.length ? keys : parcels.map((_, i) => i);
  return (
    <div className="grid gap-4">
      {parcels.map((p, i) => (
        <ParcelRow
          key={rowKeys[i]}
          parcel={p}
          index={i}
          count={parcels.length}
          onChange={(np) => onChange(parcels.map((x, j) => (j === i ? np : x)))}
          onRemove={() => {
            setKeys(rowKeys.filter((_, j) => j !== i));
            onChange(parcels.filter((_, j) => j !== i));
          }}
        />
      ))}
      {parcels.length < MAX_PARCELS && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 justify-self-start text-brand md:h-8"
          onClick={() => {
            setKeys([...rowKeys, next]);
            setNext(next + 1);
            onChange([...parcels, parcels[parcels.length - 1] ?? PARCEL_PRESET_START.pacco_piccolo]);
          }}
        >
          <Plus aria-hidden />
          Aggiungi un collo
        </Button>
      )}
    </div>
  );
}

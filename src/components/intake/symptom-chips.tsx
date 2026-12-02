"use client";

import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { symptomsFor } from "@/domain/catalog";

/** Multi-select chips with the common symptoms of a device type. */
export function SymptomChips({
  type,
  value,
  onChange,
  labelledBy,
}: {
  type: string;
  value: string[];
  onChange: (v: string[]) => void;
  labelledBy?: string;
}) {
  const options = symptomsFor(type);
  if (!options.length) return null;
  return (
    <ToggleGroup
      type="multiple"
      variant="outline"
      value={value}
      onValueChange={onChange}
      aria-labelledby={labelledBy}
      className="w-full flex-wrap gap-2"
    >
      {options.map((s) => (
        <ToggleGroupItem
          key={s}
          value={s}
          className="h-11 rounded-full px-3.5 text-sm font-normal data-[state=on]:border-foreground/70 data-[state=on]:bg-foreground data-[state=on]:font-medium data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90 data-[state=on]:hover:text-background md:h-9"
        >
          {value.includes(s) && <Check className="-ml-0.5" aria-hidden />}
          {s}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

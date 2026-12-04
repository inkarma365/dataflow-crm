"use client";

import { forwardRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { centsToInput, parseEuro } from "@/domain/money";

/**
 * Amount in euro typed the Italian way ("10", "10,50", "1.250,00") → cents via `parseEuro`
 * (null when empty or invalid). Keeps the typed text; a value changed from outside is shown.
 */
export const EuroField = forwardRef<
  HTMLInputElement,
  {
    id: string;
    cents: number | null;
    onChange: (cents: number | null) => void;
    invalid?: boolean;
    describedBy?: string;
    placeholder?: string;
  }
>(function EuroField({ id, cents, onChange, invalid, describedBy, placeholder }, ref) {
  const [text, setText] = useState(() => (cents === null ? "" : centsToInput(cents)));
  const [seen, setSeen] = useState(cents);
  if (cents !== seen) {
    setSeen(cents);
    if (parseEuro(text) !== cents) setText(cents === null ? "" : centsToInput(cents));
  }
  return (
    <div className="relative">
      <Input
        ref={ref}
        id={id}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        className="h-11 pr-8 tabular-nums md:h-9"
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          setText(e.target.value);
          const c = e.target.value.trim() ? parseEuro(e.target.value) : null;
          setSeen(c);
          onChange(c);
        }}
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground" aria-hidden>
        €
      </span>
    </div>
  );
});

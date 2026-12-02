"use client";

import { Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generatePassword } from "@/domain/users";

/**
 * Visible temporary password with "Genera" and "Copia" (the admin hands it over in person).
 * `readOnly` (the final handover step) keeps only "Copia".
 */
export function TempPasswordField({
  id,
  value,
  onChange,
  invalid,
  readOnly,
}: {
  id: string;
  value: string;
  onChange?: (v: string) => void;
  invalid?: boolean;
  readOnly?: boolean;
}) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Password copiata");
    } catch {
      toast.error("Copia non riuscita: seleziona e copia a mano");
    }
  }
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        className="h-11 min-w-0 flex-1 tracking-wide tabular-nums md:h-9"
        autoComplete="off"
        spellCheck={false}
        value={value}
        aria-invalid={invalid}
        readOnly={readOnly}
        onFocus={readOnly ? (e) => e.currentTarget.select() : undefined}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {!readOnly && (
        <Button
          type="button"
          variant="outline"
          className="size-11 md:size-9"
          aria-label="Genera un'altra password"
          title="Genera un'altra password"
          onClick={() => onChange?.(generatePassword())}
        >
          <RefreshCw aria-hidden />
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        className="size-11 md:size-9"
        aria-label="Copia password"
        title="Copia password"
        disabled={!value}
        onClick={copy}
      >
        <Copy aria-hidden />
      </Button>
    </div>
  );
}

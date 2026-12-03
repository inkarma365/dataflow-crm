"use client";

import { Loader2 } from "lucide-react";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * The page's single "Salva": a bar stuck to the bottom of the viewport (above the mobile
 * bottom nav). Disabled when nothing changed; "Annulla modifiche" restores the saved values.
 */
export function SaveBar({
  dirty,
  pending,
  onSave,
  onReset,
  hint,
}: {
  dirty: boolean;
  pending: boolean;
  onSave: () => void;
  onReset: () => void;
  /** Overrides the status text (e.g. a validation problem). */
  hint?: string | null;
}) {
  const hydrated = useHydrated();
  return (
    <>
      <UnsavedGuard dirty={dirty} />
      <div
        data-hydrated={hydrated}
        className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 mt-6 md:bottom-4"
      >
        <div
          className={cn(
            "flex items-center gap-2 rounded-xl border bg-background/95 p-2 pl-4 shadow-lg backdrop-blur transition-colors",
            dirty && "border-brand/40",
          )}
        >
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground" role="status">
            {hint ?? (dirty ? "Modifiche non salvate" : "Nessuna modifica da salvare")}
          </p>
          {dirty && (
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onReset} disabled={pending}>
              Annulla
            </Button>
          )}
          <Button type="button" className="h-11 min-w-24 md:h-8" onClick={onSave} disabled={!hydrated || !dirty || pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Salva
          </Button>
        </div>
      </div>
    </>
  );
}

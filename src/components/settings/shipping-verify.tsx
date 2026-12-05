"use client";

import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatEuro } from "@/lib/format";
import type { ConnectionResult } from "@/server/shipping-settings";

/** "Verifica collegamento" and its outcome (saved credentials only). */
export function ShippingVerify({
  hydrated,
  verifying,
  pending,
  connectionDirty,
  configured,
  verify,
  onVerify,
}: {
  hydrated: boolean;
  verifying: boolean;
  pending: boolean;
  /** Environment or credentials changed and not saved yet. */
  connectionDirty: boolean;
  configured: boolean;
  verify: ConnectionResult | null;
  onVerify: () => void;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-11 md:h-9"
          disabled={!hydrated || verifying || pending || connectionDirty || !configured}
          aria-describedby="ship-verify-hint"
          onClick={onVerify}
        >
          {verifying ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          Verifica collegamento
        </Button>
        <span id="ship-verify-hint" className="text-sm text-muted-foreground">
          {connectionDirty ? "Salva le modifiche per verificarle." : !configured ? "Inserisci account number, token e API key, poi salva." : ""}
        </span>
      </div>
      <div role="status" aria-live="polite" className="text-sm">
        {verify?.ok && (
          <p className="flex items-start gap-2 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Collegato come {verify.accountName}. Credito <span className="tabular-nums">{formatEuro(verify.creditCents)}</span>.
            </span>
          </p>
        )}
        {verify && !verify.ok && (
          <p className="flex items-start gap-2 text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{verify.error}</span>
          </p>
        )}
      </div>
    </div>
  );
}

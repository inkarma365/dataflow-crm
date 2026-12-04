"use client";

import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readCreditAction } from "@/app/(app)/spedizioni/actions";
import { Button } from "@/components/ui/button";
import { creditLevel } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CreditResult } from "@/server/shipping-settings";

/** Paccofacile top-up area. TODO(task0): verificare l'URL esatto dell'area ricarica. */
export const PACCOFACILE_TOPUP_URL = "https://www.paccofacile.it/";

/**
 * Loads the credit once on mount (server cache 60 s) and on `refresh()` (fresh read).
 * `enabled: false` (shipping not configured) skips the call. `set` lets a caller push a credit it
 * already has (e.g. "Verifica collegamento").
 */
export function useShippingCredit(enabled = true) {
  const [credit, setCredit] = useState<CreditResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // each read gets a number: an older answer arriving late (the cached first read) is dropped
  const seq = useRef(0);
  const load = useCallback(async (fresh: boolean) => {
    const n = ++seq.current;
    setRefreshing(true);
    try {
      const r = await readCreditAction({ fresh });
      if (n === seq.current) setCredit(r);
    } catch {
      if (n === seq.current) setCredit({ ok: false, error: "Credito non disponibile. Riprova tra poco." });
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const n = ++seq.current;
    const apply = (r: CreditResult) => alive && n === seq.current && setCredit(r);
    readCreditAction()
      .then(apply)
      .catch(() => apply({ ok: false, error: "Credito non disponibile. Riprova tra poco." }));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return { credit, refreshing, refresh: () => load(true), set: setCredit };
}

/**
 * "Credito Paccofacile 24,50 €" with the thresholds of UX §5.7: amber "Credito basso" under
 * 3 × the average cost, destructive "Credito esaurito" at 0, "Basta per circa N spedizioni." with
 * at least 3 costs. Internal data: operator UI only, never on public pages or in emails.
 * - `credit`: a `readCreditAction` result, null while loading;
 * - `average`: mean of the last real costs (`samples` = how many), when known;
 * - `onRefresh`: shows "Aggiorna credito"; `refreshing` spins it;
 * - `compact`: amount and state only (lists), no top-up link or estimate.
 */
export function CreditIndicator({
  credit,
  average = null,
  onRefresh,
  refreshing = false,
  compact = false,
  topUpUrl = PACCOFACILE_TOPUP_URL,
  className,
}: {
  credit: CreditResult | null;
  average?: { cents: number; samples: number } | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  compact?: boolean;
  topUpUrl?: string;
  className?: string;
}) {
  if (credit === null) {
    return (
      <p className={cn("inline-flex min-h-6 items-center gap-1.5 text-sm text-muted-foreground", className)} aria-busy="true">
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        Leggo il credito…
      </p>
    );
  }
  if (!credit.ok) {
    return (
      <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground", className)}>
        <span>{credit.notConfigured ? "Credito non disponibile" : credit.error}</span>
        {onRefresh && !credit.notConfigured && <RefreshButton onRefresh={onRefresh} refreshing={refreshing} />}
      </div>
    );
  }
  const { level, shipmentsLeft } = creditLevel(credit.creditCents, average);
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-sm", className)} data-level={level}>
      <span className="inline-flex items-center gap-1.5">
        <span className="text-muted-foreground">Credito Paccofacile</span>
        <span className={cn("font-medium tabular-nums", level === "esaurito" && "text-destructive")}>{formatEuro(credit.creditCents)}</span>
        {credit.environment === "sandbox" && (
          <span className="inline-flex h-5 items-center rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">Prova</span>
        )}
      </span>
      {level !== "ok" && (
        <span
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium",
            level === "esaurito" ? "bg-destructive/10 text-destructive" : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
          )}
        >
          <AlertTriangle className="size-3.5" aria-hidden />
          {level === "esaurito" ? "Credito esaurito" : "Credito basso"}
        </span>
      )}
      {!compact && shipmentsLeft !== null && shipmentsLeft > 0 && (
        <span className="text-muted-foreground">
          Basta per circa {shipmentsLeft} {shipmentsLeft === 1 ? "spedizione" : "spedizioni"}.
        </span>
      )}
      {!compact && (
        <a
          href={topUpUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1 text-brand underline-offset-4 hover:underline md:min-h-0"
        >
          Ricarica
          <ExternalLink className="size-3.5" aria-hidden />
          <span className="sr-only">(si apre in una nuova scheda)</span>
        </a>
      )}
      {onRefresh && <RefreshButton onRefresh={onRefresh} refreshing={refreshing} />}
    </div>
  );
}

function RefreshButton({ onRefresh, refreshing }: { onRefresh: () => void; refreshing: boolean }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11 text-muted-foreground md:size-7"
      aria-label="Aggiorna credito"
      title="Aggiorna credito"
      disabled={refreshing}
      onClick={onRefresh}
    >
      <RefreshCw className={cn(refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden />
    </Button>
  );
}

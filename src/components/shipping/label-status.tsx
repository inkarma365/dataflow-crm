"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { refreshLabelAction } from "@/app/(app)/pratiche/[id]/actions";
import { Button } from "@/components/ui/button";
import type { ShipmentView } from "@/server/job-page";

/** Seconds between client checks (UX §5.5): 30, 30, 60, 60, then every 120, for 10 minutes. */
export const LABEL_POLL_SECONDS = [30, 30, 60, 60, 120] as const;
export const LABEL_POLL_WINDOW_MS = 10 * 60_000;

/** Delay before check number `n` (0-based). */
export function labelPollDelay(n: number): number {
  return LABEL_POLL_SECONDS[Math.min(n, LABEL_POLL_SECONDS.length - 1)] * 1000;
}

const SLOW =
  "Paccofacile non ha ancora preparato l'etichetta. Di solito serve qualche minuto. Riprova più tardi o aprila da Paccofacile.";

/**
 * Waiting for the label of a paid shipment (UX §5.5): never an error. While the card is open the
 * client asks again with backoff for 10 minutes; "Riprova ora" forces a check. The countdown is
 * visual only (no live region ticking every second): `onReady` lets the card announce
 * "Etichetta pronta." once, then the page is refreshed by the caller.
 */
export function LabelStatus({ shipment, onReady }: { shipment: ShipmentView; onReady: (s: ShipmentView) => void }) {
  const [startedAt] = useState(() => Date.now());
  const [nextAt, setNextAt] = useState<number | null>(() => (shipment.labelStalled ? null : Date.now() + labelPollDelay(0)));
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(shipment.labelStalled);
  const attempts = useRef(0);
  const running = useRef(false);
  // the card may close while a check is out: its answer then changes nothing (no toast, no refresh)
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const check = useCallback(
    async (manual: boolean) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        const r = await refreshLabelAction(shipment.id);
        if (!mounted.current) return;
        if (r.ok && r.shipment.status !== "pagata") {
          setNextAt(null);
          onReady(r.shipment);
          return;
        }
        if (!r.ok && manual) toast.error(r.error);
        if (r.ok && r.shipment.labelStalled) {
          setSlow(true);
          setNextAt(null);
          return;
        }
      } catch {
        if (manual && mounted.current) toast.error("Connessione non riuscita. Riprova tra poco.");
      } finally {
        running.current = false;
        if (mounted.current) setBusy(false);
      }
      if (!mounted.current) return;
      attempts.current += 1;
      const delay = labelPollDelay(attempts.current);
      if (Date.now() + delay - startedAt > LABEL_POLL_WINDOW_MS) {
        setSlow(true);
        setNextAt(null);
      } else setNextAt(Date.now() + delay);
    },
    [shipment.id, onReady, startedAt],
  );

  // one timer: a visual tick each second, a check when the countdown ends
  useEffect(() => {
    if (nextAt === null) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= nextAt && !running.current) void check(false);
    }, 1000);
    return () => window.clearInterval(id);
  }, [nextAt, check]);

  const seconds = nextAt === null ? null : Math.max(0, Math.ceil((nextAt - now) / 1000));
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-muted-foreground">
        {slow ? (
          SLOW
        ) : busy ? (
          "Etichetta in preparazione. Controllo ora…"
        ) : (
          <>
            Etichetta in preparazione. Controllo di nuovo tra <span className="tabular-nums">{seconds ?? 30}</span> s.
          </>
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        className="h-11 shrink-0 md:h-8"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void check(true)}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
        Riprova ora
      </Button>
    </div>
  );
}

import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MonthSummary } from "@/server/shipment-list";

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-lg font-semibold tabular-nums", tone)}>{value}</dd>
    </div>
  );
}

/**
 * The month's costs (UX §6, Task 13): shipments bought, what Paccofacile charged, what customers
 * pay and the margin, with the CSV to check against the invoice. Internal data: operators only.
 */
export function MonthSummaryCard({
  title,
  summary,
  prevHref,
  nextHref,
  csvHref,
}: {
  /** "dicembre 2026". */
  title: string;
  summary: MonthSummary;
  prevHref: string;
  /** null on the current month. */
  nextHref: string | null;
  csvHref: string;
}) {
  const arrow = "size-11 md:size-8";
  return (
    <section aria-labelledby="costi-mese" className="space-y-3 rounded-xl border bg-card px-4 py-3">
      <div className="flex items-center gap-1">
        <Button asChild variant="ghost" size="icon" className={arrow}>
          <Link href={prevHref} scroll={false} aria-label="Mese precedente">
            <ChevronLeft aria-hidden />
          </Link>
        </Button>
        <h2 id="costi-mese" className="min-w-0 flex-1 text-center text-sm font-semibold first-letter:uppercase">
          {title}
        </h2>
        {nextHref ? (
          <Button asChild variant="ghost" size="icon" className={arrow}>
            <Link href={nextHref} scroll={false} aria-label="Mese successivo">
              <ChevronRight aria-hidden />
            </Link>
          </Button>
        ) : (
          <span className={arrow} aria-hidden />
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Spedizioni" value={String(summary.count)} />
        <Figure label="Costo" value={formatEuro(summary.costCents)} />
        <Figure label="Addebitato ai clienti" value={formatEuro(summary.chargedCents)} />
        <Figure
          label="Margine"
          value={formatEuro(summary.marginCents)}
          tone={summary.marginCents < 0 ? "text-destructive" : undefined}
        />
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {summary.cancelled.count > 0 &&
            `Annullate dopo il pagamento: ${summary.cancelled.count} (${formatEuro(summary.cancelled.costCents)}), fuori dai totali.`}
        </p>
        {(summary.count > 0 || summary.cancelled.count > 0) && (
          <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
            <a href={csvHref} download>
              <Download aria-hidden />
              Scarica CSV
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}

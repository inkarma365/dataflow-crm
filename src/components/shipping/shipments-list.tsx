import { PackageSearch, Printer } from "lucide-react";
import Link from "next/link";
import { WS_DOT } from "@/components/shell/nav-items";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortDay } from "@/domain/pickup-dates";
import { addDaysKey, romeDateKey } from "@/domain/rome-time";
import { DIRECTION_LABELS, PICKUP_RANGE_LABELS } from "@/domain/shipping";
import type { DayGroup } from "@/domain/shipment-list";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ShipmentListRow } from "@/server/shipment-list";
import { ShipmentRoute } from "./shipment-route";
import { ShipmentStatusBadge } from "./status-badge";

const jobHref = (r: ShipmentListRow) => `/pratiche/${r.jobId}#spedizioni`;

/** "oggi, pomeriggio" / "mer 9 dic, mattina". */
export function pickupText(r: Pick<ShipmentListRow, "pickupDate" | "pickupRange">, today: string): string {
  if (!r.pickupDate) return "—";
  const day = r.pickupDate === today ? "oggi" : r.pickupDate === addDaysKey(today, 1) ? "domani" : shortDay(r.pickupDate);
  return r.pickupRange ? `${day}, ${PICKUP_RANGE_LABELS[r.pickupRange]}` : day;
}

/** Why the row is here (problems in rose, delays in amber). */
function Note({ r, tab }: { r: ShipmentListRow; tab: string }) {
  if (tab === "problemi" && r.reason) return <span className="text-xs font-medium text-rose-700 dark:text-rose-300">{r.reason}</span>;
  if (r.late) return <span className="text-xs font-medium text-amber-800 dark:text-amber-300">{r.late}</span>;
  if (tab === "in-viaggio" && r.expected) return <span className="text-xs text-muted-foreground">Consegna prevista {shortDay(r.expected)}</span>;
  return r.reason ? <span className="text-xs text-muted-foreground">{r.reason}</span> : null;
}

/**
 * The row's own action, above the row link. Paying goes to the job card, where an expired quote is
 * asked again before spending.
 */
function RowAction({ r }: { r: ShipmentListRow }) {
  if (r.printUrl) {
    return (
      <Button asChild variant="outline" size="sm" className="relative z-10 h-11 md:h-8">
        <a href={r.printUrl} target="_blank" rel="noopener noreferrer">
          <Printer aria-hidden />
          Stampa
          <span className="sr-only"> etichetta {r.code} (si apre in una nuova scheda)</span>
        </a>
      </Button>
    );
  }
  if (r.display === "creata") {
    return (
      <Button asChild size="sm" className="relative z-10 h-11 md:h-8">
        <Link href={jobHref(r)}>
          {r.costCents === null ? "Paga" : `Paga ${formatEuro(r.costCents)}`}
          <span className="sr-only"> {r.code}</span>
        </Link>
      </Button>
    );
  }
  return null;
}

function TestTag({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="inline-flex h-5 items-center rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">Prova</span>;
}

const ROW_LINK = "font-mono font-semibold underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

function Cards({ rows, tab, today, live }: ListProps) {
  return (
    <ul className="divide-y rounded-lg border md:hidden">
      {rows.map((r) => (
        <li key={r.id} className="relative space-y-1.5 px-3 py-3 has-[a[data-row]:active]:bg-muted/60">
          <div className="flex items-center gap-2">
            <span className={cn("size-2 shrink-0 rounded-full", WS_DOT[r.workspace])} aria-hidden />
            <Link href={jobHref(r)} data-row className={cn(ROW_LINK, "text-sm")}>
              {r.code}
            </Link>
            <TestTag show={live && r.environment === "sandbox"} />
            <span className="ml-auto text-xs text-muted-foreground">{DIRECTION_LABELS[r.direction]}</span>
          </div>
          <p className="truncate text-sm">{r.customer}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <ShipmentRoute direction={r.direction} status={r.display} variant="mini" />
            <span>
              {r.carrier ?? "Corriere da scegliere"}
              {r.pickupDate && ` · ritiro ${pickupText(r, today)}`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ShipmentStatusBadge status={r.display} />
              <Note r={r} tab={tab} />
            </span>
            <RowAction r={r} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function DataTable({ rows, tab, today, live }: ListProps) {
  return (
    <div className="hidden overflow-hidden rounded-lg border md:block">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead>Pratica</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead className="hidden lg:table-cell">Rotta</TableHead>
            <TableHead>Corriere</TableHead>
            <TableHead>Ritiro</TableHead>
            <TableHead>Stato</TableHead>
            <TableHead className="text-right">Costo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} className="relative">
              <TableCell>
                <span className="flex items-center gap-2">
                  <span className={cn("size-2 shrink-0 rounded-full", WS_DOT[r.workspace])} aria-hidden />
                  <Link href={jobHref(r)} className={ROW_LINK}>
                    {r.code}
                  </Link>
                  <TestTag show={live && r.environment === "sandbox"} />
                </span>
                <span className="block max-w-44 truncate text-xs text-muted-foreground">{r.customer}</span>
              </TableCell>
              <TableCell className="whitespace-normal">{DIRECTION_LABELS[r.direction]}</TableCell>
              <TableCell className="hidden lg:table-cell">
                <ShipmentRoute direction={r.direction} status={r.display} variant="mini" />
              </TableCell>
              <TableCell className="max-w-32 truncate">{r.carrier ?? "—"}</TableCell>
              <TableCell>{pickupText(r, today)}</TableCell>
              <TableCell className="whitespace-normal">
                <span className="flex flex-col items-start gap-1">
                  <ShipmentStatusBadge status={r.display} />
                  <Note r={r} tab={tab} />
                </span>
              </TableCell>
              <TableCell className="text-right">
                <span className="flex flex-col items-end gap-1">
                  <span className="tabular-nums">{r.costCents === null ? "—" : formatEuro(r.costCents)}</span>
                  <RowAction r={r} />
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

type ListProps = {
  rows: ShipmentListRow[];
  tab: string;
  /** Rome day of "now". */
  today: string;
  /** Live environment: rows bought in the sandbox are tagged. */
  live: boolean;
};

/** Stacked cards on phones, a table from md up (as the job lists). "Da fare" is split by pickup day. */
export function ShipmentsList({ rows, tab, live, empty, now = new Date() }: Omit<ListProps, "today"> & { empty: string; now?: Date }) {
  const today = romeDateKey(now);
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <PackageSearch className="size-6" aria-hidden />
        </span>
        <p className="max-w-xs text-sm text-muted-foreground">{empty}</p>
      </div>
    );
  }
  const groups: { name: DayGroup | null; rows: ShipmentListRow[] }[] = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last && last.name === r.group) last.rows.push(r);
    else groups.push({ name: r.group, rows: [r] });
  }
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <section key={g.name ?? "tutte"} aria-label={g.name ?? undefined} className="space-y-2">
          {g.name && <h2 className="text-sm font-semibold">{g.name}</h2>}
          <Cards rows={g.rows} tab={tab} today={today} live={live} />
          <DataTable rows={g.rows} tab={tab} today={today} live={live} />
        </section>
      ))}
    </div>
  );
}

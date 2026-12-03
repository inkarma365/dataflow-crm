import { Inbox } from "lucide-react";
import Link from "next/link";
import { WS_DOT } from "@/components/shell/nav-items";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { daysSince, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JobListRow } from "@/server/job-list";
import { StatusBadge, UrgencyBadge } from "./status-badge";

function Assignees({ list }: { list: JobListRow["assignees"] }) {
  if (list.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex -space-x-1.5" title={list.map((a) => a.name).join(", ")}>
      <span className="sr-only">{list.map((a) => a.name).join(", ")}</span>
      {list.map((a) => (
        <span
          key={a.id}
          aria-hidden
          className="flex size-7 items-center justify-center rounded-full bg-brand/15 text-[11px] font-semibold ring-2 ring-background"
        >
          {initials(a.name)}
        </span>
      ))}
    </span>
  );
}

function Days({ at, staleDays, closed, now }: { at: Date; staleDays: number; closed: boolean; now: Date }) {
  const d = daysSince(at, now);
  const stale = !closed && d >= staleDays;
  return (
    <span className={cn("tabular-nums", stale ? "font-semibold text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
      {d === 0 ? "oggi" : `${d} g`}
    </span>
  );
}

const isClosed = (s: JobListRow["status"]) => s === "riconsegnato" || s === "annullato";

/**
 * Job list: a table from md up, stacked cards on phones. Rows link to the job page.
 * `showWorkspace` adds the RD/RE dot (customer page lists both workspaces).
 */
export function JobsTable({
  rows,
  staleDays,
  showWorkspace = false,
  showCustomer = true,
  empty = "Nessuna pratica.",
}: {
  rows: JobListRow[];
  staleDays: number;
  showWorkspace?: boolean;
  showCustomer?: boolean;
  empty?: string;
}) {
  const now = new Date();
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Inbox className="size-6" aria-hidden />
        </span>
        <p className="text-sm text-muted-foreground">{empty}</p>
      </div>
    );
  }
  return (
    <>
      {/* phones */}
      <ul className="divide-y rounded-lg border md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/pratiche/${r.id}`} className="block space-y-1.5 px-3 py-3 active:bg-muted/60">
              <span className="flex items-center gap-2">
                {showWorkspace && <span className={cn("size-2 rounded-full", WS_DOT[r.workspace])} aria-hidden />}
                <span className="font-mono text-sm font-semibold">{r.code}</span>
                <UrgencyBadge urgency={r.urgency} hideStandard />
                <span className="ml-auto text-xs">
                  <Days at={r.statusChangedAt} staleDays={staleDays} closed={isClosed(r.status)} now={now} />
                </span>
              </span>
              {showCustomer && <span className="block truncate text-sm font-medium">{r.customerName}</span>}
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-muted-foreground">{r.devices}</span>
                <StatusBadge status={r.status} />
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/* tablets and desktop */}
      <div className="hidden overflow-hidden rounded-lg border md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>Codice</TableHead>
              {showCustomer && <TableHead>Cliente</TableHead>}
              <TableHead>Dispositivo</TableHead>
              <TableHead>Stato</TableHead>
              <TableHead>Urgenza</TableHead>
              <TableHead>Assegnata a</TableHead>
              <TableHead className="text-right" title="Giorni dall'ultimo cambio di stato">
                Fermo da
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="relative">
                <TableCell>
                  <Link
                    href={`/pratiche/${r.id}`}
                    className="inline-flex items-center gap-2 font-mono font-semibold underline-offset-4 after:absolute after:inset-0 hover:underline"
                  >
                    {showWorkspace && <span className={cn("size-2 rounded-full", WS_DOT[r.workspace])} aria-hidden />}
                    {r.code}
                  </Link>
                </TableCell>
                {showCustomer && <TableCell className="max-w-56 truncate">{r.customerName}</TableCell>}
                <TableCell className="max-w-56 truncate text-muted-foreground">{r.devices}</TableCell>
                <TableCell>
                  <StatusBadge status={r.status} />
                </TableCell>
                <TableCell>
                  <UrgencyBadge urgency={r.urgency} hideStandard />
                </TableCell>
                <TableCell>
                  <Assignees list={r.assignees} />
                </TableCell>
                <TableCell className="text-right">
                  <Days at={r.statusChangedAt} staleDays={staleDays} closed={isClosed(r.status)} now={now} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

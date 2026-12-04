import { AlertTriangle, Loader2 } from "lucide-react";
import { SHIPMENT_STATUSES, type DisplayStatus, type StatusTone } from "@/domain/shipping";
import { cn } from "@/lib/utils";

/**
 * Pill tints of UX §5.3, same recipe as the job status pills (`bg-<hue>-500/12`,
 * `-700` / `-300` text, a dot). Static strings so Tailwind keeps them.
 */
const TONE: Record<StatusTone, { badge: string; dot: string }> = {
  slate: { badge: "bg-slate-500/12 text-slate-700 dark:text-slate-300", dot: "bg-slate-500" },
  amber: { badge: "bg-amber-500/15 text-amber-800 dark:text-amber-300", dot: "bg-amber-500" },
  sky: { badge: "bg-sky-500/12 text-sky-700 dark:text-sky-300", dot: "bg-sky-500" },
  teal: { badge: "bg-teal-500/15 text-teal-700 dark:text-teal-300", dot: "bg-teal-500" },
  indigo: { badge: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300", dot: "bg-indigo-500" },
  emerald: { badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-500" },
  rose: { badge: "bg-rose-500/12 text-rose-700 dark:text-rose-300", dot: "bg-rose-500" },
  muted: { badge: "bg-muted text-muted-foreground line-through decoration-1", dot: "bg-muted-foreground/40" },
};

/** "● In viaggio": dot + text (never colour alone); a spinner while the label is prepared, a triangle on errors. */
export function ShipmentStatusBadge({ status, className }: { status: DisplayStatus; className?: string }) {
  const { label, tone } = SHIPMENT_STATUSES[status];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap",
        TONE[tone].badge,
        className,
      )}
    >
      {status === "pagata" ? (
        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : status === "errore" ? (
        <AlertTriangle className="size-3" aria-hidden />
      ) : (
        <span className={cn("size-2 shrink-0 rounded-full", TONE[tone].dot)} aria-hidden />
      )}
      {label}
    </span>
  );
}

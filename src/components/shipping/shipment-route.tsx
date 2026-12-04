import { Truck } from "lucide-react";
import { DIRECTION_LABELS, routeStage, SHIPMENT_STATUSES, type DisplayStatus, type ShipmentDirection } from "@/domain/shipping";
import { cn } from "@/lib/utils";

/** Stops centred under the three-column captions: Prenotata · In viaggio · Consegnata. */
const STOP = ["16.667%", "50%", "83.333%"] as const;
const STOP_NAMES = ["Prenotata", "In viaggio", "Consegnata"] as const;
const ORDINAL = ["prima", "seconda", "terza"] as const;

/** Where the truck sits and how far the solid stroke goes, per stage (0 = not booked yet). */
function geometry(stage: 0 | 1 | 2 | 3): { at: string; travelled: string } {
  if (stage === 0) return { at: STOP[0], travelled: "0%" };
  if (stage === 3) return { at: "100%", travelled: "100%" };
  return { at: STOP[stage - 1], travelled: STOP[stage - 1] };
}

function routeLabel(direction: ShipmentDirection, status: DisplayStatus, stage: number): string {
  const what = `${DIRECTION_LABELS[direction]}: ${SHIPMENT_STATUSES[status].label.toLowerCase()}`;
  return stage === 0 ? `${what}, non ancora partita` : `${what}, ${ORDINAL[stage - 1]} tappa di tre`;
}

/**
 * The route (UX §0.3, §5.2): the one memorable element of shipping. A 2 px line between the two
 * ends (customer and lab, in the direction of travel); the stretch already covered in `--brand`,
 * the rest dashed in `--border`; a truck on the current stop. Not booked yet: all dashed, no
 * truck. Errors: stroke and truck in `--destructive` where it stopped. The truck glides one stop
 * in 400 ms when the status changes while the page is open (none with reduced motion).
 * - `full`: ends and stop captions (job page card);
 * - `mini`: 56 px, line and dot only (lists).
 * Screen readers get one sentence (`role="img"`); the captions are hidden from them.
 */
export function ShipmentRoute({
  direction,
  status,
  purchased = false,
  variant = "full",
  ends,
  label: spoken,
  className,
}: {
  direction: ShipmentDirection;
  status: DisplayStatus;
  /** Paid at some point (places an error after the purchase on the first stop). */
  purchased?: boolean;
  variant?: "full" | "mini";
  /** Names of the two ends (default "Cliente" and "Laboratorio"): the public page says "Tu". */
  ends?: { customer: string; lab: string };
  /** Sentence for screen readers (default: the operator's wording). */
  label?: string;
  className?: string;
}) {
  const { stage, error, cancelled } = routeStage(status, purchased);
  const { at, travelled } = geometry(stage);
  const tone = error ? "destructive" : "brand";
  const label = spoken ?? routeLabel(direction, status, stage);
  const showMarker = !cancelled && (stage > 0 || error);

  const line = (
    <div className={cn("relative", variant === "mini" ? "h-3 w-14" : "h-6 min-w-0 flex-1")} aria-hidden>
      {/* remaining stretch: dashed */}
      <div
        className={cn(
          "absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-dashed",
          cancelled ? "border-muted-foreground/30" : "border-border",
        )}
      />
      {/* covered stretch: solid */}
      <div
        className={cn(
          "absolute top-1/2 left-0 h-0.5 -translate-y-1/2 rounded-full transition-[width] duration-400 ease-out motion-reduce:transition-none",
          tone === "brand" ? "bg-brand" : "bg-destructive",
        )}
        style={{ width: travelled }}
      />
      {variant === "full" &&
        STOP.map((left, i) => (
          <span
            key={left}
            className={cn(
              "absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2",
              !cancelled && stage > i + 1
                ? error
                  ? "border-destructive bg-destructive"
                  : "border-brand bg-brand"
                : "border-border bg-card",
            )}
            style={{ left }}
          />
        ))}
      {showMarker &&
        (variant === "mini" || stage === 3 ? (
          <span
            className={cn(
              "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card transition-[left] duration-400 ease-out motion-reduce:transition-none",
              variant === "mini" ? "size-2" : "size-2.5",
              tone === "brand" ? "bg-brand" : "bg-destructive",
            )}
            style={{ left: variant === "mini" && stage === 3 ? "calc(100% - 4px)" : at }}
          />
        ) : (
          <span
            className={cn(
              "absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-card px-0.5 transition-[left] duration-400 ease-out motion-reduce:transition-none",
              tone === "brand" ? "text-brand" : "text-destructive",
            )}
            style={{ left: at }}
          >
            <Truck className="size-4" />
          </span>
        ))}
    </div>
  );

  if (variant === "mini") {
    return (
      <span role="img" aria-label={label} className={cn("inline-flex items-center", className)}>
        {line}
      </span>
    );
  }

  const customer = <span>{ends?.customer ?? "Cliente"}</span>;
  const lab = ends ? (
    <span className="block max-w-28 truncate sm:max-w-48">{ends.lab}</span>
  ) : (
    <span>
      <span className="sm:hidden">Lab</span>
      <span className="hidden sm:inline">Laboratorio</span>
    </span>
  );
  const [from, to] = direction === "ritiro" ? [customer, lab] : [lab, customer];
  return (
    <div role="img" aria-label={label} className={cn("grid gap-1", cancelled && "opacity-60", className)}>
      <div className="flex items-center gap-2 text-xs font-medium" aria-hidden>
        <span className="shrink-0">{from}</span>
        {line}
        <span className="shrink-0">{to}</span>
      </div>
      {/* captions under the stops: the line between the two ends is what they align to */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-hidden>
        <span className="invisible shrink-0">{from}</span>
        <div className="grid min-w-0 flex-1 grid-cols-3 text-center">
          {STOP_NAMES.map((n, i) => (
            <span key={n} className={cn("truncate", !cancelled && stage === i + 1 && "font-medium text-foreground")}>
              {n}
            </span>
          ))}
        </div>
        <span className="invisible shrink-0">{to}</span>
      </div>
    </div>
  );
}

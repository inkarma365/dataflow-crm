import { longDay } from "@/domain/pickup-dates";
import { PICKUP_RANGE_LABELS } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import type { PickupProposal } from "@/server/shipments";

/**
 * The pickup proposed after the saved one is gone: "Primo ritiro: mercoledì 9 dicembre, mattina."
 * plus the price change, or (with `withPrice`) the unchanged price.
 */
export function requoteText(rq: PickupProposal, withPrice: boolean): string {
  const first = `Primo ritiro: ${longDay(rq.next.pickupDate)}, ${PICKUP_RANGE_LABELS[rq.next.pickupRange]}.`;
  if (rq.previous.costCents !== null && rq.previous.costCents !== rq.next.costCents) {
    return `${first} Il prezzo è cambiato: ora ${formatEuro(rq.next.costCents)} (prima ${formatEuro(rq.previous.costCents)}).`;
  }
  return withPrice ? `${first} Prezzo ${formatEuro(rq.next.costCents)}.` : first;
}

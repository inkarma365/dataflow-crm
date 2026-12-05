"use client";

import { CalendarDays } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { longDay, pickupChoices, shortDay, type PickupSlot } from "@/domain/pickup-dates";
import { PICKUP_RANGE_LABELS, type ShipmentDirection } from "@/domain/shipping";

const sameSlot = (a: PickupSlot | null, b: PickupSlot | null) => !!a && !!b && a.date === b.date && a.range === b.range;

/**
 * The pickup of the selected carrier in the shipment sheet: its first slot, or a later one chosen
 * with "Cambia data" (confirmed with Paccofacile at payment).
 */
export function PickupDatePicker({
  direction,
  firstSlot,
  chosenSlot,
  onChange,
  showDates,
  onToggle,
}: {
  direction: ShipmentDirection;
  firstSlot: PickupSlot;
  chosenSlot: PickupSlot;
  onChange: (slot: PickupSlot) => void;
  showDates: boolean;
  onToggle: () => void;
}) {
  const choices = pickupChoices(firstSlot);
  return (
    <div className="mt-3 grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          Ritiro <span className="font-medium">{longDay(chosenSlot.date)}</span>, {PICKUP_RANGE_LABELS[chosenSlot.range]}
        </span>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-1 font-medium text-brand underline-offset-4 hover:underline md:min-h-8"
          aria-expanded={showDates}
          onClick={onToggle}
        >
          <CalendarDays className="size-4" aria-hidden />
          Cambia data
        </button>
      </div>
      {showDates && (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={`${chosenSlot.date}|${chosenSlot.range}`}
          onValueChange={(v) => {
            if (!v) return;
            const [date, range] = v.split("|");
            onChange({ date, range: range as PickupSlot["range"] });
          }}
          aria-label="Data di ritiro"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {choices.map((c) => (
            <ToggleGroupItem key={`${c.date}|${c.range}`} value={`${c.date}|${c.range}`} className="h-11 justify-start px-2 md:h-8">
              {shortDay(c.date)}, {PICKUP_RANGE_LABELS[c.range]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {direction === "ritorno" && (
        <p className="text-sm text-muted-foreground">
          Prepara il pacco per {longDay(chosenSlot.date)}, {PICKUP_RANGE_LABELS[chosenSlot.range]}. Lo trovi anche in Oggi.
        </p>
      )}
      {!sameSlot(chosenSlot, firstSlot) && (
        <p className="text-xs text-muted-foreground">Una data diversa dalla prima disponibile si conferma con Paccofacile al momento del pagamento.</p>
      )}
    </div>
  );
}

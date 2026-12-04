/**
 * Shipping inside the quote (UX §6.2): the quote total stays one amount, with the part due to
 * shipments kept as lines ("di cui spedizione"). Pure: shared by the quote dialog, the job page
 * and the server. Only prices charged to the customer here, never costs.
 */
import { formatEuro } from "@/lib/format";
import type { QuoteShippingLine, ShipmentDirection, ShipmentStatus } from "./shipping-types";

export type { QuoteShippingLine };

/** Row key of the return not requested yet. */
export const RETURN_ESTIMATE_KEY = "ritorno-stima";
export const QUOTE_SHIPPING_MAX_LINES = 10;

const ROW_LABELS: Record<ShipmentDirection, string> = { ritiro: "Ritiro dal cliente", ritorno: "Spedizione al cliente" };

/** What the quote needs to know of a shipment (a subset of `ShipmentView`, oldest first). */
export type QuotableShipment = {
  id: string;
  direction: ShipmentDirection;
  status: ShipmentStatus;
  carrier: string | null;
  customerPriceCents: number;
};

export type QuoteShippingRow = {
  key: string;
  /** null: the estimate of a return not requested yet. */
  shipmentId: string | null;
  direction: ShipmentDirection;
  label: string;
  /** null: no price yet (estimate to compute or type). */
  cents: number | null;
  checked: boolean;
};

export function shippingTotal(lines: readonly { cents: number }[]): number {
  return lines.reduce((sum, l) => sum + l.cents, 0);
}

/** The `{{spedizione}}` placeholder, written after the amount: ", di cui spedizione 18,00 €" or "". */
export function quoteShippingText(cents: number | null | undefined): string {
  return cents ? `, di cui spedizione ${formatEuro(cents)}` : "";
}

/** The quote total: the intervention plus the shipping lines. */
export function quoteTotal(interventionCents: number, lines: readonly { cents: number }[]): number {
  return interventionCents + shippingTotal(lines);
}

const alive = (s: QuotableShipment) => s.status !== "annullata";

/**
 * Return lines of the quote that no live shipment holds: the estimate (`shipmentId` null) or a
 * return cancelled since. The first live return without its own line takes them over.
 */
function orphanReturnLine(lines: readonly QuoteShippingLine[], shipments: readonly QuotableShipment[]): QuoteShippingLine | null {
  return (
    lines.find((l) => l.direction === "ritorno" && (l.shipmentId === null || shipments.some((s) => s.id === l.shipmentId && !alive(s)))) ??
    null
  );
}

function heirOfReturnLine(lines: readonly QuoteShippingLine[], shipments: readonly QuotableShipment[]): string | null {
  const own = new Set(lines.map((l) => l.shipmentId));
  return shipments.find((s) => s.direction === "ritorno" && alive(s) && !own.has(s.id))?.id ?? null;
}

export type QuoteRowsInput = {
  shipments: readonly QuotableShipment[];
  /** The device goes back by courier: a return estimate belongs in the quote. */
  byCourier: boolean;
  /** Paccofacile configured and job open: the estimate can be computed. */
  canEstimate: boolean;
  /** Lines of the current quote; null when no quote was sent yet. */
  current: readonly QuoteShippingLine[] | null;
  /** Shipment asked with "Aggiungi al preventivo": its row starts checked. */
  preselect?: string | null;
};

/**
 * The shipping rows of the quote dialog: one per live shipment the customer pays, plus the return
 * estimate while no return holds a price. First quote: everything priced is checked. Revision: what
 * the current quote holds (and what was just asked) stays checked, with the quoted amounts.
 */
export function quoteShippingRows(input: QuoteRowsInput): QuoteShippingRow[] {
  const { shipments, current, preselect } = input;
  const lines = current ?? [];
  const orphan = orphanReturnLine(lines, shipments);
  const heir = orphan ? heirOfReturnLine(lines, shipments) : null;
  const rows: QuoteShippingRow[] = shipments
    .filter((s) => alive(s) && s.customerPriceCents > 0)
    .map((s) => {
      const quoted = lines.find((l) => l.shipmentId === s.id);
      const checked = current === null || !!quoted || preselect === s.id || heir === s.id;
      return {
        key: s.id,
        shipmentId: s.id,
        direction: s.direction,
        label: s.carrier ? `${ROW_LABELS[s.direction]} (${s.carrier})` : ROW_LABELS[s.direction],
        cents: quoted?.cents ?? s.customerPriceCents,
        checked,
      };
    });
  const returns = shipments.filter((s) => s.direction === "ritorno" && alive(s));
  const priced = returns.some((s) => s.customerPriceCents > 0);
  // a return requested already (even free) settles its price; a draft without a price does not
  const settled = priced || returns.some((s) => s.status !== "bozza");
  if ((orphan && !priced) || (!orphan && input.byCourier && input.canEstimate && !settled)) {
    rows.push({
      key: RETURN_ESTIMATE_KEY,
      shipmentId: null,
      direction: "ritorno",
      label: `${ROW_LABELS.ritorno} (stima)`,
      cents: orphan?.cents ?? null,
      checked: !!orphan,
    });
  }
  return rows;
}

/** The lines to send: the checked rows (each must have an amount above zero). */
export function linesFromRows(rows: readonly QuoteShippingRow[]): QuoteShippingLine[] {
  return rows
    .filter((r) => r.checked && r.cents !== null && r.cents > 0)
    .map((r) => ({ shipmentId: r.shipmentId, direction: r.direction, cents: r.cents! }));
}

/** How a shipment stands towards the quote, for its card: already in it, addable, or neither. */
export type ShipmentQuoteState = { kind: "inclusa"; cents: number } | { kind: "aggiungibile" } | null;

export function shipmentQuoteState(
  shipmentId: string,
  shipments: readonly QuotableShipment[],
  lines: readonly QuoteShippingLine[],
  closed: boolean,
): ShipmentQuoteState {
  const s = shipments.find((x) => x.id === shipmentId);
  if (!s) return null;
  const own = lines.find((l) => l.shipmentId === shipmentId);
  if (own) return { kind: "inclusa", cents: own.cents };
  const orphan = orphanReturnLine(lines, shipments);
  if (orphan && heirOfReturnLine(lines, shipments) === shipmentId) return { kind: "inclusa", cents: orphan.cents };
  return !closed && alive(s) && s.customerPriceCents > 0 ? { kind: "aggiungibile" } : null;
}

/** What the quote already charges for the return about to be requested (`draftId`: its draft), or null. */
export function quotedReturnCents(
  shipments: readonly QuotableShipment[],
  lines: readonly QuoteShippingLine[],
  draftId: string | null,
): number | null {
  const own = draftId ? lines.find((l) => l.shipmentId === draftId) : undefined;
  if (own) return own.cents;
  const orphan = orphanReturnLine(lines, shipments);
  if (!orphan) return null;
  // another live return already took it over
  const heir = heirOfReturnLine(lines, shipments);
  return heir === null || heir === draftId ? orphan.cents : null;
}

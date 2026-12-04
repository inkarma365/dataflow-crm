"use client";

import { useEffect, useRef } from "react";
import type { ShipmentDirection } from "@/domain/shipping";

const EVENT = "dataflow:shipment-sheet";

/**
 * Asks the "Spedizioni" card of the open job page to open its sheet (e.g. the "Pronto" toast's
 * "Prepara la spedizione" in the header). No-op when the card is not on the page.
 */
export function requestShipmentSheet(direction: ShipmentDirection): void {
  window.dispatchEvent(new CustomEvent<ShipmentDirection>(EVENT, { detail: direction }));
}

/** The card listens for `requestShipmentSheet`. */
export function useShipmentSheetRequests(onRequest: (direction: ShipmentDirection) => void): void {
  const cb = useRef(onRequest);
  useEffect(() => {
    cb.current = onRequest;
  });
  useEffect(() => {
    const listener = (e: Event) => cb.current((e as CustomEvent<ShipmentDirection>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, []);
}

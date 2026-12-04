"use server";

import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { readShippingCredit, type CreditResult } from "@/server/shipping-settings";

/**
 * Paccofacile credit for `CreditIndicator` (settings, shipment sheet, shipments list): internal
 * data, operators only. Cached 60 s on the server; `fresh` is "Aggiorna credito".
 */
export async function readCreditAction(opts: { fresh?: boolean } = {}): Promise<CreditResult> {
  await requireUser();
  return readShippingCredit(getDb(), getDeps(), { fresh: opts?.fresh === true });
}

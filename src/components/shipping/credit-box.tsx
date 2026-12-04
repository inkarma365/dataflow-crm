"use client";

import { CreditIndicator, useShippingCredit } from "./credit-indicator";

/** The Paccofacile credit on the shipments list (UX §5.7). */
export function CreditBox({ average }: { average: { cents: number; samples: number } | null }) {
  const { credit, refreshing, refresh } = useShippingCredit(true);
  return (
    <div className="rounded-xl border bg-muted/30 px-4 py-3">
      <CreditIndicator credit={credit} average={average} onRefresh={refresh} refreshing={refreshing} />
    </div>
  );
}

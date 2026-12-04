import type { Metadata } from "next";
import { ShippingSettingsForm } from "@/components/settings/shipping-settings-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getShippingSettingsView } from "@/server/shipping-settings";

export const metadata: Metadata = { title: "Spedizioni · Impostazioni · Dataflow CRM" };

/** Impostazioni › Spedizioni: Paccofacile connection, lab, parcels, carrier and prices (UX §9). */
export default async function SpedizioniSettingsPage() {
  await requireAdmin();
  return <ShippingSettingsForm initial={getShippingSettingsView(getDb())} />;
}

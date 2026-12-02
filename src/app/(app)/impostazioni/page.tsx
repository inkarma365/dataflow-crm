import { CompanyForm } from "@/components/settings/company-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getSettings } from "@/server/settings";

export default async function AziendaPage() {
  await requireAdmin();
  const s = getSettings(getDb());
  return <CompanyForm initial={{ company: s.company, staleDays: s.staleDays }} />;
}

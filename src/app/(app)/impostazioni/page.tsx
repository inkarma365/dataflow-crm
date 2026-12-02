import { PageHeader } from "@/components/shell/page-header";
import { requireAdmin } from "@/lib/session";

// Placeholder: replaced by the real settings area (admin only).
export default async function ImpostazioniPage() {
  await requireAdmin();
  return <PageHeader title="Impostazioni" />;
}

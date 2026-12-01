import { requireAdmin } from "@/lib/session";

// Placeholder: replaced by the real settings area (admin only).
export default async function ImpostazioniPage() {
  await requireAdmin();
  return (
    <main className="p-4">
      <h1 className="text-2xl font-semibold">Impostazioni</h1>
    </main>
  );
}

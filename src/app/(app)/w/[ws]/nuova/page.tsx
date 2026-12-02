import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { WORKSPACES, type Workspace } from "@/domain/catalog";

// Placeholder: replaced by the intake wizard task.
export default async function NuovaPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  if (!(ws in WORKSPACES)) notFound();
  return <PageHeader title={`Nuova presa in carico — ${WORKSPACES[ws as Workspace].label}`} />;
}

import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { WORKSPACES, type Workspace } from "@/domain/catalog";

// Placeholder: replaced by the workspace list task.
export default async function WorkspacePage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  if (!(ws in WORKSPACES)) notFound();
  return <PageHeader title={WORKSPACES[ws as Workspace].label} />;
}

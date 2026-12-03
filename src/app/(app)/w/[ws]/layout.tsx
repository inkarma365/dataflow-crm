import { notFound } from "next/navigation";
import { isWorkspace } from "@/domain/catalog";

/** Outside the loading.tsx boundary: an unknown workspace is a real 404, not a streamed 200. */
export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[ws]">) {
  if (!isWorkspace((await params).ws)) notFound();
  return children;
}

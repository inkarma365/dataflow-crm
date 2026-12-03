import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { job } from "@/db/schema";
import { requireUser } from "@/lib/session";

/**
 * Outside the loading.tsx boundary: an unknown job is a real 404 (the page, inside the boundary,
 * streams after the skeleton and could only answer 200).
 */
export default async function JobLayout({ children, params }: LayoutProps<"/pratiche/[id]">) {
  await requireUser(); // layouts render in parallel with the app layout: no existence probe without a session
  const { id } = await params;
  if (!getDb().select({ id: job.id }).from(job).where(eq(job.id, id)).get()) notFound();
  return children;
}

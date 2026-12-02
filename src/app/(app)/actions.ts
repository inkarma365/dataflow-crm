"use server";

import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { searchAll, type SearchResult } from "@/server/search";

/** ⌘K global search (session re-checked here: the layout is not a data boundary). */
export async function searchAction(q: string): Promise<SearchResult> {
  await requireUser();
  if (typeof q !== "string") return { jobs: [], customers: [] };
  return searchAll(getDb(), q);
}

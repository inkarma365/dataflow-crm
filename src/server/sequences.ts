import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { sequence } from "@/db/schema";

/**
 * Atomic increment-and-return of a named counter (first call returns 1).
 * Single upsert statement, so it is atomic in SQLite on its own.
 * Names: `job:RD:2026`, `device:DF`.
 */
export function nextSequence(db: Db, name: string): number {
  const row = db
    .insert(sequence)
    .values({ name, value: 1 })
    .onConflictDoUpdate({ target: sequence.name, set: { value: sql`${sequence.value} + 1` } })
    .returning({ value: sequence.value })
    .get();
  return row.value;
}

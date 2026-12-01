import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";

/** In-memory database with all migrations applied. */
export function createTestDb(): Db {
  const db = openDb(":memory:");
  runMigrations(db);
  return db;
}

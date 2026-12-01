import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";

function makeDb(file: string) {
  const client = new DatabaseSync(file);
  client.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
  );
  return drizzle({ client });
}

export type Db = ReturnType<typeof makeDb>;

export function openDb(file: string): Db {
  return makeDb(file);
}

// Stored on globalThis so HMR and separate bundles (instrumentation vs routes)
// share one handle instead of leaking one DatabaseSync each.
const g = globalThis as { __crmDb?: Db };

/** Process-wide singleton on `${DATA_DIR}/crm.sqlite` (DATA_DIR defaults to ./data). */
export function getDb(): Db {
  if (!g.__crmDb) {
    const dir = path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data");
    mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    g.__crmDb = openDb(path.join(/*turbopackIgnore: true*/ dir, "crm.sqlite"));
  }
  return g.__crmDb;
}

import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";

function makeDb(file: string) {
  const client = new DatabaseSync(file);
  client.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  return drizzle({ client });
}

export type Db = ReturnType<typeof makeDb>;

export function openDb(file: string): Db {
  return makeDb(file);
}

let singleton: Db | undefined;

/** Process-wide singleton on `${DATA_DIR}/crm.sqlite` (DATA_DIR defaults to ./data). */
export function getDb(): Db {
  if (!singleton) {
    const dir = path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data");
    mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    singleton = openDb(path.join(/*turbopackIgnore: true*/ dir, "crm.sqlite"));
  }
  return singleton;
}

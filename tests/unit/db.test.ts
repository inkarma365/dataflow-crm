import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { device, job } from "@/db/schema";

/** SQLite's own message: drizzle wraps it as "Failed query: …" with the driver error as `cause`. */
function sqliteError(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const cause = (e as { cause?: { message?: string } }).cause;
    return cause?.message ?? (e as Error).message;
  }
  throw new Error("the query was expected to fail");
}

describe("db", () => {
  it("device.serial is unique", () => {
    const db = createTestDb();
    const row = { id: "d1", type: "hdd", serial: "SN-1", createdAt: new Date() };
    db.insert(device).values(row).run();
    expect(sqliteError(() => db.insert(device).values({ ...row, id: "d2" }).run())).toMatch(
      /UNIQUE constraint failed: device\.serial/,
    );
  });

  it("foreign keys enforced", () => {
    const db = createTestDb();
    const now = new Date();
    expect(
      sqliteError(() =>
        db
          .insert(job)
          .values({
            id: "j1",
            code: "RD-2026-0001",
            workspace: "rd",
            customerId: "nonexistent",
            status: "preso_in_carico",
            urgency: "standard",
            symptoms: [],
            description: "x",
            intakeMode: "banco",
            publicToken: "tok",
            createdById: "u1",
            createdAt: now,
            updatedAt: now,
            statusChangedAt: now,
          })
          .run(),
      ),
    ).toMatch(/FOREIGN KEY constraint failed/);
  });

  it("getDb returns the same instance", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "crm-db-"));
    const prev = process.env.DATA_DIR;
    const g = globalThis as { __crmDb?: unknown };
    process.env.DATA_DIR = dir;
    try {
      expect(getDb()).toBe(getDb());
    } finally {
      (g.__crmDb as { $client: { close(): void } } | undefined)?.$client.close();
      delete g.__crmDb;
      if (prev === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

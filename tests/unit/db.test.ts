import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { customer, device, job } from "@/db/schema";

describe("db", () => {
  it("device.serial is unique", () => {
    const db = createTestDb();
    const row = { id: "d1", type: "hdd", serial: "SN-1", createdAt: new Date() };
    db.insert(device).values(row).run();
    expect(() =>
      db.insert(device).values({ ...row, id: "d2" }).run(),
    ).toThrow();
  });

  it("foreign keys enforced", () => {
    const db = createTestDb();
    const now = new Date();
    expect(() =>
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
    ).toThrow();
    // sanity: a valid customer can be inserted
    db.insert(customer)
      .values({ id: "c1", kind: "privato", name: "Mario", createdAt: now })
      .run();
  });
});

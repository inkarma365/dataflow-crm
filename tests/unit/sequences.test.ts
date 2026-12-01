import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { nextSequence } from "@/server/sequences";

describe("nextSequence", () => {
  it("counts 1..50 without gaps", () => {
    const db = createTestDb();
    const got = Array.from({ length: 50 }, () => nextSequence(db, "job:RD:2026"));
    expect(got).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
  it("names are independent", () => {
    const db = createTestDb();
    nextSequence(db, "job:RD:2026");
    nextSequence(db, "job:RD:2026");
    expect(nextSequence(db, "job:RD:2027")).toBe(1);
    expect(nextSequence(db, "job:RD:2026")).toBe(3);
  });
});

import { describe, expect, it } from "vitest";
import { user } from "@/db/schema";
import { listRules, saveRules, RULE_NO_USERS } from "@/server/rules";
import { createJob } from "@/server/jobs";
import { createCustomer } from "@/server/customers";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

function seed() {
  const db = createTestDb();
  for (const id of ["u1", "u2", "u3"]) {
    db.insert(user).values({ id, name: id.toUpperCase(), email: `${id}@x.it`, role: "user", banned: id === "u3" }).run();
  }
  return db;
}

describe("rules service", () => {
  it("replaces all rules, ordering positions per workspace", () => {
    const db = seed();
    saveRules(db, [{ workspace: "rd", deviceType: "hdd", urgency: null, userIds: ["u1"], enabled: true }]);
    const saved = saveRules(db, [
      { workspace: "re", deviceType: null, urgency: "emergenza", userIds: ["u2"], enabled: true },
      { workspace: "rd", deviceType: "nas", urgency: null, userIds: ["u2", "u1", "u2"], enabled: true },
      { workspace: "rd", deviceType: null, urgency: "priorita", userIds: ["u1"], enabled: false },
    ]);
    expect(saved.map((r) => [r.workspace, r.deviceType, r.position])).toEqual([
      ["rd", "nas", 0],
      ["rd", null, 1],
      ["re", null, 0],
    ]);
    expect(saved[0].userIds).toEqual(["u2", "u1"]);
    expect(saved.every((r) => r.category === null)).toBe(true);
    expect(listRules(db)).toEqual(saved);
  });

  it("rejects a device type of another workspace, no users, unknown users", () => {
    const db = seed();
    saveRules(db, [{ workspace: "rd", deviceType: "hdd", urgency: null, userIds: ["u1"], enabled: true }]);
    expect(() => saveRules(db, [{ workspace: "re", deviceType: "nas", urgency: null, userIds: ["u1"], enabled: true }])).toThrow(
      "Tipo di dispositivo non valido",
    );
    expect(() => saveRules(db, [{ workspace: "rd", deviceType: null, urgency: null, userIds: [], enabled: true }])).toThrow(RULE_NO_USERS);
    expect(() => saveRules(db, [{ workspace: "rd", deviceType: null, urgency: null, userIds: ["ghost"], enabled: true }])).toThrow(
      "Utente non trovato",
    );
    // nothing was replaced
    expect(listRules(db)).toHaveLength(1);
  });

  it("saved rules drive the assignment of a new job (NAS → u2 only)", () => {
    const db = seed();
    saveRules(db, [{ workspace: "rd", deviceType: "nas", urgency: null, userIds: ["u2"], enabled: true }]);
    const c = createCustomer(db, { name: "Mario Rossi", phone: "3471234567" });
    const { deps } = testDeps();
    const nas = createJob(
      db,
      { workspace: "rd", customerId: c.id, urgency: "standard", intakeMode: "banco", description: "NAS", devices: [{ type: "nas", serial: "NAS-1" }] },
      "u1",
      deps,
    );
    expect(nas.assigneeIds).toEqual(["u2"]);
    const hdd = createJob(
      db,
      { workspace: "rd", customerId: c.id, urgency: "standard", intakeMode: "banco", description: "HDD", devices: [{ type: "hdd", serial: "HDD-1" }] },
      "u1",
      deps,
    );
    // no rule matches → every active user (u3 is deactivated)
    expect(hdd.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
});

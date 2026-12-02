import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { assignmentRule, device, job, jobAssignee, jobDevice, statusEvent, user } from "@/db/schema";
import { customerInput, createCustomer, findCustomers } from "@/server/customers";
import { checkSerial, DuplicateSerialError, InvalidSerialError } from "@/server/devices";
import { createJob, intakeInput, updateJobDetails, type IntakeInput } from "@/server/jobs";
import { decryptSecret } from "@/domain/crypto";

const KEY = Buffer.alloc(32, 7).toString("base64");
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
});

function setup() {
  const db = createTestDb();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
  for (const id of ["u1", "u2", "u3"]) {
    db.insert(user)
      .values({ id, name: id, email: `${id}@x.it`, role: "user", banned: id === "u3" })
      .run();
  }
  return { db, customer };
}

function intake(customerId: string, o: Partial<IntakeInput> = {}): IntakeInput {
  return intakeInput.parse({
    workspace: "rd",
    customerId,
    devices: [{ type: "hdd", serial: "WD123" }],
    symptoms: ["Non si accende"],
    description: "Disco non riconosciuto",
    intakeMode: "banco",
    urgency: "standard",
    ...o,
  });
}

describe("customers", () => {
  it("customer requires phone or email", () => {
    const r = customerInput.safeParse({ name: "X" });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("Inserisci almeno telefono o email");
    expect(customerInput.safeParse({ name: "X", email: "bad" }).success).toBe(false);
    expect(customerInput.safeParse({ name: "X", email: "a@b.it" }).success).toBe(true);
  });
  it("findCustomers searches name, email and phone digits", () => {
    const { db, customer } = setup();
    expect(findCustomers(db, "rossi").map((c) => c.id)).toEqual([customer.id]);
    expect(findCustomers(db, "3331234").map((c) => c.id)).toEqual([customer.id]);
    expect(findCustomers(db, "zzz")).toEqual([]);
  });
});

describe("serials and devices", () => {
  it("0000 generates DF code", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "0000" }] }), "u1", deps);
    const d = db.select().from(device).where(eq(device.id, r.deviceIds[0])).get()!;
    expect(d.serial).toBe("DF-000001");
    expect(d.serialGenerated).toBe(true);
  });
  it("second no-serial gets DF-000002", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const mk = () =>
      createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "0000" }] }), "u1", deps).deviceIds[0];
    mk();
    const d = db.select().from(device).where(eq(device.id, mk())).get()!;
    expect(d.serial).toBe("DF-000002");
  });
  it("duplicate serial without choice throws DuplicateSerialError", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const first = createJob(db, intake(customer.id), "u1", deps);
    const again = intake(customer.id, { devices: [{ type: "hdd", serial: "x" }, { type: "hdd", serial: " wd123 " }] });
    try {
      createJob(db, again, "u1", deps);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DuplicateSerialError);
      expect((e as DuplicateSerialError).deviceIndex).toBe(1);
      expect((e as DuplicateSerialError).existingDeviceId).toBe(first.deviceIds[0]);
    }
  });
  it("failing createJob leaves next code and device rows unchanged", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    createJob(db, intake(customer.id), "u1", deps);
    expect(() =>
      createJob(
        db,
        intake(customer.id, { devices: [{ type: "hdd", serial: "0000" }, { type: "hdd", serial: "WD123" }] }),
        "u1",
        deps,
      ),
    ).toThrow(DuplicateSerialError);
    expect(db.select().from(device).all()).toHaveLength(1);
    const next = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "0000" }] }), "u1", deps);
    expect(next.job.code).toBe("RD-2026-0002");
    expect(db.select().from(device).where(eq(device.id, next.deviceIds[0])).get()!.serial).toBe("DF-000001");
  });
  it("same real serial twice in one intake is rejected", () => {
    const { customer } = setup();
    expect(() =>
      intake(customer.id, { devices: [{ type: "hdd", serial: "A1" }, { type: "hdd", serial: "a1" }] }),
    ).toThrow();
  });
  it("device type must belong to workspace", () => {
    const { customer } = setup();
    expect(() => intake(customer.id, { workspace: "re", devices: [{ type: "hdd", serial: "A1" }] })).toThrow();
  });
  it("checkSerial for no-serial input", () => {
    const { db } = setup();
    expect(checkSerial(db, "000")).toEqual({ normalized: "000", noSerial: true, existing: null, printedMatches: [] });
  });
  it("sameAsDeviceId reuses device and both jobs list it", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const a = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "WD123" }] }), "u1", deps);
    const c = checkSerial(db, "WD 123");
    expect(c.existing!.device.id).toBe(a.deviceIds[0]);
    expect(c.existing!.jobs.map((j) => j.code)).toEqual([a.job.code]);
    const b = createJob(
      db,
      intake(customer.id, { devices: [{ type: "hdd", brand: "WD", serial: "wd123", sameAsDeviceId: a.deviceIds[0] }] }),
      "u1",
      deps,
    );
    expect(b.deviceIds).toEqual(a.deviceIds);
    expect(db.select().from(device).get()!.brand).toBe("WD");
    const jobs = checkSerial(db, "WD123").existing!.jobs.map((j) => j.code).sort();
    expect(jobs).toEqual([a.job.code, b.job.code].sort());
  });
  it("differentDevice creates DF device with printedSerial", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    createJob(db, intake(customer.id), "u1", deps);
    const r = createJob(
      db,
      intake(customer.id, { devices: [{ type: "hdd", serial: " wd123", differentDevice: true }] }),
      "u1",
      deps,
    );
    const d = db.select().from(device).where(eq(device.id, r.deviceIds[0])).get()!;
    expect(d.serial).toBe("DF-000001");
    expect(d.printedSerial).toBe("WD123");
    expect(d.serialGenerated).toBe(true);
  });
  it("typed DF code that does not exist is rejected", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    expect(() =>
      createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "df-000010" }] }), "u1", deps),
    ).toThrow(InvalidSerialError);
    expect(() =>
      createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "DF-000010" }] }), "u1", deps),
    ).toThrow(/Nessun seriale/);
  });
  it("DF generation skips codes already present", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    db.insert(device)
      .values({ id: "pre", type: "hdd", serial: "DF-000001", serialGenerated: false, createdAt: new Date() })
      .run();
    const r = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "0000" }] }), "u1", deps);
    expect(db.select().from(device).where(eq(device.id, r.deviceIds[0])).get()!.serial).toBe("DF-000002");
  });
  it("re-intake of a differentDevice device via sameAsDeviceId reuses it", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const orig = createJob(db, intake(customer.id), "u1", deps);
    const diff = createJob(
      db,
      intake(customer.id, { devices: [{ type: "hdd", serial: "WD123", differentDevice: true }] }),
      "u1",
      deps,
    );
    const c = checkSerial(db, "wd123");
    expect(c.existing!.device.id).toBe(orig.deviceIds[0]);
    expect(c.printedMatches.map((m) => m.device.id)).toEqual(diff.deviceIds);
    // no choice → duplicate
    expect(() => createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "WD123" }] }), "u1", deps)).toThrow(
      DuplicateSerialError,
    );
    const again = createJob(
      db,
      intake(customer.id, { devices: [{ type: "hdd", serial: "WD123", sameAsDeviceId: diff.deviceIds[0] }] }),
      "u1",
      deps,
    );
    expect(again.deviceIds).toEqual(diff.deviceIds);
    const hist = checkSerial(db, "WD123").printedMatches[0].jobs.map((j) => j.code);
    expect(hist).toEqual([diff.job.code, again.job.code]);
  });
  it("printed-only match without choice throws; arbitrary sameAsDeviceId rejected", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const other = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "OTHER" }] }), "u1", deps);
    const diff = createJob(
      db,
      intake(customer.id, { devices: [{ type: "hdd", serial: "PRN9", differentDevice: true }] }),
      "u1",
      deps,
    );
    // PRN9 has no exact match, only a printed one
    try {
      createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "prn9" }] }), "u1", deps);
      expect.unreachable();
    } catch (e) {
      expect((e as DuplicateSerialError).existingDeviceId).toBe(diff.deviceIds[0]);
    }
    expect(() =>
      createJob(
        db,
        intake(customer.id, { devices: [{ type: "hdd", serial: "PRN9", sameAsDeviceId: other.deviceIds[0] }] }),
        "u1",
        deps,
      ),
    ).toThrow(DuplicateSerialError);
  });
  it("NAS with 4 disks creates 4 job_device rows with positions", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(
      db,
      intake(customer.id, {
        devices: [1, 2, 3, 4].map((i) => ({ type: "nas", serial: `NAS${i}` })),
      }),
      "u1",
      deps,
    );
    const rows = db.select().from(jobDevice).where(eq(jobDevice.jobId, r.job.id)).all();
    expect(rows).toHaveLength(4);
    expect(rows.map((x) => x.position).sort()).toEqual([1, 2, 3, 4]);
  });
});

describe("createJob", () => {
  it("codes are consecutive per workspace and independent", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const a = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "A" }] }), "u1", deps);
    const b = createJob(db, intake(customer.id, { devices: [{ type: "hdd", serial: "B" }] }), "u1", deps);
    const c = createJob(
      db,
      intake(customer.id, { workspace: "re", devices: [{ type: "console", serial: "C" }] }),
      "u1",
      deps,
    );
    expect([a.job.code, b.job.code, c.job.code]).toEqual(["RD-2026-0001", "RD-2026-0002", "RE-2026-0001"]);
  });
  it("year rollover", () => {
    const { db, customer } = setup();
    const { deps } = testDeps({ now: () => new Date("2026-12-31T23:30:00Z") });
    expect(createJob(db, intake(customer.id), "u1", deps).job.code).toBe("RD-2027-0001");
  });
  it("secret stored encrypted; RD-only fields ignored for re", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id, { secret: "hunter2", priorityData: "foto" }), "u1", deps);
    expect(r.job.secretEnc).not.toBeNull();
    expect(r.job.secretEnc).not.toBe("hunter2");
    expect(decryptSecret(r.job.secretEnc!, KEY, r.job.id)).toBe("hunter2"); // v2: bound to the job (AAD)
    const re = createJob(
      db,
      intake(customer.id, {
        workspace: "re",
        devices: [{ type: "console", serial: "Z" }],
        secret: "s",
        priorityData: "p",
        destinationMedia: "m",
      }),
      "u1",
      deps,
    );
    expect(re.job.secretEnc).toBeNull();
    expect(re.job.priorityData).toBeNull();
    expect(re.job.destinationMedia).toBeNull();
  });
  it("creates initial status event, token and assignees", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.job.publicToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ev = db.select().from(statusEvent).where(eq(statusEvent.jobId, r.job.id)).all();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ from: null, to: "preso_in_carico", emailStatus: "disattivata" });
    expect(r.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
  it("notify called with assignees", () => {
    const { db, customer } = setup();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({
      title: "Nuova pratica RD-2026-0001",
      body: "HDD · Mario Rossi",
      url: `/pratiche/${r.job.id}`,
    });
    expect(notified[0].userIds.sort()).toEqual(["u1", "u2"]);
  });
  it("unknown customer rejected", () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(() => createJob(db, intake("nope"), "u1", deps)).toThrow();
  });
});

describe("updateJobDetails", () => {
  it("notifies only new assignees", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", workspace: "rd", urgency: "emergenza", userIds: ["u2", "u1"], position: 0, enabled: true })
      .run();
    db.insert(user).values({ id: "u4", name: "u4", email: "u4@x.it", role: "user" }).run();
    db.insert(assignmentRule)
      .values({ id: "r2", workspace: "rd", deviceType: "hdd", userIds: ["u1"], position: 1, enabled: true })
      .run();
    db.insert(assignmentRule)
      .values({ id: "r3", workspace: "rd", urgency: "emergenza", userIds: ["u4"], position: 2, enabled: true })
      .run();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.assigneeIds).toEqual(["u1"]);
    notified.length = 0;
    updateJobDetails(db, r.job.id, { urgency: "emergenza" }, "u1", deps);
    const ids = db.select().from(jobAssignee).where(eq(jobAssignee.jobId, r.job.id)).all().map((a) => a.userId);
    expect(ids.sort()).toEqual(["u1", "u2", "u4"]);
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds.sort()).toEqual(["u2", "u4"]);
    expect(db.select().from(job).where(eq(job.id, r.job.id)).get()!.urgency).toBe("emergenza");
    // no change in routing fields: no notification
    notified.length = 0;
    updateJobDetails(db, r.job.id, { description: "Nuova descrizione" }, "u1", deps);
    expect(notified).toHaveLength(0);
  });
  it("no rule matches after an urgency/category change: current assignees kept, nobody added or notified", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", workspace: "rd", urgency: "standard", userIds: ["u1"], position: 0, enabled: true })
      .run();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.assigneeIds).toEqual(["u1"]);
    notified.length = 0;
    const out = updateJobDetails(db, r.job.id, { urgency: "emergenza", category: "Logico" }, "u1", deps);
    expect(out.addedAssigneeIds).toEqual([]);
    expect(notified).toHaveLength(0);
    const ids = db.select().from(jobAssignee).where(eq(jobAssignee.jobId, r.job.id)).all().map((a) => a.userId);
    expect(ids).toEqual(["u1"]);
  });
  it("the all-users fallback still applies at creation", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", workspace: "rd", urgency: "emergenza", userIds: ["u1"], position: 0, enabled: true })
      .run();
    const { deps } = testDeps();
    expect(createJob(db, intake(customer.id), "u1", deps).assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
});

describe("device positions", () => {
  const positionsOf = (db: ReturnType<typeof setup>["db"], jobId: string) =>
    db
      .select({ position: jobDevice.position })
      .from(jobDevice)
      .where(eq(jobDevice.jobId, jobId))
      .all()
      .map((r) => r.position)
      .sort();
  it("mixed explicit and implicit positions never collide", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(
      db,
      intake(customer.id, {
        devices: [
          { type: "hdd", serial: "P-A", position: 2 },
          { type: "hdd", serial: "P-B" },
          { type: "hdd", serial: "P-C" },
        ],
      }),
      "u1",
      deps,
    );
    expect(positionsOf(db, r.job.id)).toEqual([1, 2, 3]);
  });
  it("repeated explicit positions are renumbered after the first", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(
      db,
      intake(customer.id, {
        devices: [
          { type: "hdd", serial: "Q-A", position: 1 },
          { type: "hdd", serial: "Q-B", position: 1 },
          { type: "hdd", serial: "Q-C", position: 4 },
        ],
      }),
      "u1",
      deps,
    );
    expect(positionsOf(db, r.job.id)).toEqual([1, 2, 4]);
  });
});

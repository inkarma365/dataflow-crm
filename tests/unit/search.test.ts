import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { user } from "@/db/schema";
import { createCustomer, listCustomers } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { searchAll } from "@/server/search";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const { deps } = testDeps();
  const mario = createCustomer(db, { name: "Mario Rossi", phone: "347 123 4567", email: "mario@example.com" });
  const luisa = createCustomer(db, { name: "Luisa Bianchi", phone: "+39 333 000 1111" });
  const base = { symptoms: [], description: "Non funziona", intakeMode: "banco", urgency: "standard" } as const;
  const a = createJob(
    db,
    intakeInput.parse({ ...base, workspace: "rd", customerId: mario.id, devices: [{ type: "hdd", serial: "WD-ZX9981" }] }),
    "u1",
    deps,
  ).job;
  // same printed serial, different device → DF code with printedSerial
  const b = createJob(
    db,
    intakeInput.parse({
      ...base,
      workspace: "rd",
      customerId: luisa.id,
      devices: [{ type: "ssd", serial: "WD-ZX9981", differentDevice: true }],
      secret: "pin-segreto",
    }),
    "u1",
    deps,
  ).job;
  const c = createJob(
    db,
    intakeInput.parse({ ...base, workspace: "re", customerId: luisa.id, devices: [{ type: "console", serial: "PS5-777" }] }),
    "u1",
    deps,
  ).job;
  return { db, mario, luisa, a, b, c };
}

describe("searchAll", () => {
  it("finds by job code", () => {
    const { db, a, c } = setup();
    expect(searchAll(db, a.code).jobs.map((j) => j.id)).toEqual([a.id]);
    expect(searchAll(db, c.code.toLowerCase()).jobs.map((j) => j.id)).toEqual([c.id]);
    expect(searchAll(db, a.code).jobs[0]).toMatchObject({ code: a.code, customer: "Mario Rossi", status: "preso_in_carico" });
  });

  it("finds by serial typed in lowercase", () => {
    const { db, c } = setup();
    expect(searchAll(db, "ps5-777").jobs.map((j) => j.id)).toEqual([c.id]);
    expect(searchAll(db, " ps5 - 777 ").jobs.map((j) => j.id)).toEqual([c.id]);
  });

  it("finds by printedSerial", () => {
    const { db, a, b } = setup();
    expect(searchAll(db, "wd-zx9981").jobs.map((j) => j.id).sort()).toEqual([a.id, b.id].sort());
  });

  it('finds "4567" against phone 347 123 4567', () => {
    const { db, mario, a } = setup();
    const r = searchAll(db, "4567");
    expect(r.customers.map((x) => x.id)).toEqual([mario.id]);
    expect(r.jobs.map((j) => j.id)).toContain(a.id);
    // fewer than 4 digits do not search phones
    expect(searchAll(db, "456").customers).toEqual([]);
  });

  it("finds by part of the name", () => {
    const { db, luisa, b, c } = setup();
    const r = searchAll(db, "bianc");
    expect(r.customers).toEqual([{ id: luisa.id, name: "Luisa Bianchi" }]);
    expect(r.jobs.map((j) => j.id).sort()).toEqual([b.id, c.id].sort());
  });

  it("finds by email, ignores short queries, caps results, never returns secrets", () => {
    const { db, mario } = setup();
    expect(searchAll(db, "mario@ex").customers.map((x) => x.id)).toEqual([mario.id]);
    expect(searchAll(db, "")).toEqual({ jobs: [], customers: [] });
    expect(searchAll(db, "a")).toEqual({ jobs: [], customers: [] });
    expect(JSON.stringify(searchAll(db, "luisa"))).not.toMatch(/secret|pin-segreto/i);
    // LIKE wildcards are literal
    expect(searchAll(db, "%%").jobs).toEqual([]);
  });

  it("returns at most 20 results", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const many = createCustomer(db, { name: "Cliente Molti", phone: "333 9998887" });
    for (let i = 0; i < 25; i++) {
      createJob(
        db,
        intakeInput.parse({
          workspace: "rd",
          customerId: many.id,
          devices: [{ type: "hdd", serial: `MANY-${i}` }],
          symptoms: [],
          description: "Lotto",
          intakeMode: "banco",
          urgency: "standard",
        }),
        "u1",
        deps,
      );
    }
    const r = searchAll(db, "many-");
    expect(r.jobs.length + r.customers.length).toBeLessThanOrEqual(20);
    expect(r.jobs.length).toBeGreaterThan(0);
  });
});

describe("listCustomers", () => {
  it("adds job counts across workspaces and filters by q", () => {
    const { db, luisa, mario, c } = setup();
    const rows = listCustomers(db);
    const l = rows.find((r) => r.id === luisa.id)!;
    expect(l).toMatchObject({ jobCount: 2, openJobs: 2 });
    expect(l.lastJobAt).toBeInstanceOf(Date);
    expect(l.lastJobAt!.getTime()).toBe(c.createdAt.getTime());
    expect(listCustomers(db, "rossi").map((r) => r.id)).toEqual([mario.id]);
    const nobody = createCustomer(db, { name: "Senza Pratiche", email: "x@y.it" });
    expect(listCustomers(db, "senza")[0]).toMatchObject({ id: nobody.id, jobCount: 0, openJobs: 0, lastJobAt: null });
  });
});

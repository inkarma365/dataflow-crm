import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { eq } from "drizzle-orm";
import { job, user } from "@/db/schema";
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

  it("matches phones on digits only, whatever the separators and the +39 prefix", () => {
    const { db, mario, luisa } = setup();
    const odd = createCustomer(db, { name: "Piero Strani", phone: "(0532) 12\u201334\u00A056 int. 9" });
    const prefixed = createCustomer(db, { name: "Gino Prefisso", phone: "0039 351 222 3344" });
    const ids = (q: string) => searchAll(db, q).customers.map((x) => x.id).sort();
    expect(ids("+39 347 123")).toEqual([mario.id]);
    expect(ids("+393471234567")).toEqual([mario.id]);
    expect(ids("0039 347 123 4567")).toEqual([mario.id]);
    expect(ids("347-123-4567")).toEqual([mario.id]);
    expect(ids("333 000 1111")).toEqual([luisa.id]);
    expect(ids("+39 333 000")).toEqual([luisa.id]);
    expect(ids("0532 123456")).toEqual([odd.id]);
    expect(ids("+39 0532 1234")).toEqual([odd.id]);
    expect(ids("351 222 3344")).toEqual([prefixed.id]);
    expect(ids("+39 351 222")).toEqual([prefixed.id]);
    // extension digits are not part of the number
    expect(ids("3456 9")).toEqual([]);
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

  it("openOnly filters closed jobs before the cap: an older open job behind 25 newer closed ones", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const many = createCustomer(db, { name: "Cliente Fedele", phone: "333 9998887" });
    const mk = (i: number) =>
      createJob(
        db,
        intakeInput.parse({
          workspace: "rd",
          customerId: many.id,
          devices: [{ type: "hdd", serial: `FED-${i}` }],
          symptoms: [],
          description: "Lotto",
          intakeMode: "banco",
          urgency: "standard",
        }),
        "u1",
        deps,
      ).job;
    const open = mk(0);
    db.update(job).set({ createdAt: new Date("2026-01-01T10:00:00Z") }).where(eq(job.id, open.id)).run();
    for (let i = 1; i <= 25; i++) db.update(job).set({ status: "riconsegnato" }).where(eq(job.id, mk(i).id)).run();
    for (const q of ["Fedele", "FED-"]) {
      expect(searchAll(db, q).jobs.map((j) => j.id)).not.toContain(open.id);
      const r = searchAll(db, q, { openOnly: true });
      expect(r.jobs.map((j) => j.id)).toEqual([open.id]);
    }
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
    // same phone matching as the global search
    expect(listCustomers(db, "+39 347 123").map((r) => r.id)).toEqual([mario.id]);
    expect(listCustomers(db, "333-000-1111").map((r) => r.id)).toEqual([luisa.id]);
    const nobody = createCustomer(db, { name: "Senza Pratiche", email: "x@y.it" });
    expect(listCustomers(db, "senza")[0]).toMatchObject({ id: nobody.id, jobCount: 0, openJobs: 0, lastJobAt: null });
  });
});

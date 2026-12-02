import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import {
  draftKey,
  draftToPayload,
  emptyDraft,
  fieldErrorsFromIssues,
  intakeTarget,
  isDraftEmpty,
  newDevice,
  parseDraft,
  serializeDraft,
  validateDraft,
  type IntakeDraft,
} from "@/domain/intake";
import { createCustomer, customerInput } from "@/server/customers";
import { linkableRecoveryJobs, submitCustomer, submitIntake } from "@/server/intake";
import { intakeInput } from "@/server/jobs";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

const customer = { id: "c1", kind: "privato" as const, name: "Mario", companyName: null, phone: "333", email: null };

function filled(o: Partial<IntakeDraft> = {}): IntakeDraft {
  const d = emptyDraft("rd");
  return {
    ...d,
    customer,
    deviceType: "hdd",
    devices: [{ ...newDevice(), serial: "wd123" }],
    description: "Non si avvia",
    ...o,
  };
}

describe("draft (de)serialization", () => {
  it("never stores the RD password", () => {
    const raw = serializeDraft(filled({ secret: "segretissima" }), new Date("2026-12-02T10:00:00Z"));
    expect(raw).not.toContain("segretissima");
    expect(raw).not.toContain('"secret"');
    const back = parseDraft(raw, "rd")!;
    expect(back.draft.secret).toBe("");
    expect(back.draft.devices[0].serial).toBe("wd123");
    expect(back.draft.customer?.name).toBe("Mario");
    expect(back.savedAt.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
  it("rejects corrupt data, other workspace and unknown types", () => {
    expect(parseDraft(null, "rd")).toBeNull();
    expect(parseDraft("{nope", "rd")).toBeNull();
    expect(parseDraft(serializeDraft(filled(), new Date()), "re")).toBeNull();
    const raw = serializeDraft(filled({ deviceType: "console" }), new Date());
    expect(parseDraft(raw, "rd")!.draft.deviceType).toBe("");
  });
  it("keeps duplicate choices and per-workspace key", () => {
    const raw = serializeDraft(filled({ devices: [{ ...newDevice(), serial: "X", sameAsDeviceId: "dev1" }] }), new Date());
    expect(parseDraft(raw, "rd")!.draft.devices[0].sameAsDeviceId).toBe("dev1");
    expect(draftKey("re")).toBe("intake-draft-re");
  });
  it("empty draft is empty, a typed serial is not", () => {
    expect(isDraftEmpty(emptyDraft("rd"))).toBe(true);
    expect(isDraftEmpty({ ...emptyDraft("rd"), devices: [{ ...newDevice(), serial: "A" }] })).toBe(false);
  });
});

describe("validateDraft", () => {
  it("required fields have Italian messages next to the field", () => {
    const e = validateDraft(emptyDraft("rd"));
    expect(e.customerId).toBe("Seleziona o crea un cliente");
    expect(e["devices.0.serial"]).toBe("Il seriale è obbligatorio");
    expect(e.deviceType).toBe("Scegli il tipo di dispositivo");
    expect(e.description).toMatch(/Descrivi il problema/);
  });
  it("0000 is a valid serial; repeated serial and pending duplicate choice are not", () => {
    expect(validateDraft(filled({ devices: [{ ...newDevice(), serial: "0000" }] }))).toEqual({});
    const two = filled({ deviceType: "nas", devices: [{ ...newDevice(), serial: "a1" }, { ...newDevice(), serial: " A1" }] });
    expect(validateDraft(two)["devices.1.serial"]).toBe("Seriale duplicato nella stessa pratica");
    expect(validateDraft(filled(), [0])["devices.0.serial"]).toBe("Indica se è lo stesso dispositivo o un altro");
  });
});

describe("draftToPayload", () => {
  it("is accepted by the server schema, with positions and type on every disk", () => {
    const d = filled({
      deviceType: "nas",
      devices: [{ ...newDevice(), serial: "S1" }, { ...newDevice(), serial: "S2", differentDevice: true }],
      secret: " pw ",
      intakeMode: "banco",
      tracking: "ignored",
    });
    const p = draftToPayload(d);
    expect(p.devices.map((x) => [x.type, x.position, x.differentDevice])).toEqual([
      ["nas", 1, undefined],
      ["nas", 2, true],
    ]);
    expect(p.secret).toBe("pw");
    expect(p.tracking).toBeUndefined();
    expect(intakeInput.safeParse(p).success).toBe(true);
  });
  it("single-device types send one device; RE drops RD-only fields; link only for PCB", () => {
    const rd = draftToPayload(filled({ devices: [{ ...newDevice(), serial: "A" }, { ...newDevice(), serial: "B" }] }));
    expect(rd.devices).toHaveLength(1);
    const re = draftToPayload({
      ...filled({ workspace: "re", deviceType: "console", priorityData: "x", linkedJob: { id: "j", code: "RD-1" } }),
    });
    expect(re.priorityData).toBeUndefined();
    expect(re.linkedJobId).toBeUndefined();
    const pcb = draftToPayload(filled({ workspace: "re", deviceType: "pcb_hdd_ssd", linkedJob: { id: "j", code: "RD-1" } }));
    expect(pcb.linkedJobId).toBe("j");
  });
});

describe("misc helpers", () => {
  it("intakeTarget and fieldErrorsFromIssues", () => {
    expect(intakeTarget("j1", "open")).toBe("/pratiche/j1");
    expect(intakeTarget("j1", "print")).toBe("/pratiche/j1?stampa=1");
    expect(intakeTarget("j1", "sign")).toBe("/pratiche/j1?firma=1");
    expect(
      fieldErrorsFromIssues([
        { path: ["devices", 0, "serial"], message: "a" },
        { path: ["devices", 0, "serial"], message: "b" },
        { path: [], message: "c" },
      ]),
    ).toEqual({ "devices.0.serial": "a", form: "c" });
  });
  it("zod messages are Italian", () => {
    const r = customerInput.safeParse({ name: "", email: "x" });
    expect(JSON.stringify(r.error?.issues)).toContain("Il nome è obbligatorio");
    const k = customerInput.safeParse({ name: "A", phone: "1", kind: "azienda" });
    expect(k.error?.issues[0].message).toBe("Inserisci la ragione sociale");
    const w = intakeInput.safeParse({});
    for (const i of w.error?.issues ?? []) expect(i.message).not.toMatch(/Invalid|expected/);
  });
});

describe("submitIntake", () => {
  function setup() {
    const db = createTestDb();
    const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
    const { deps } = testDeps();
    const payload = (o: object = {}) =>
      draftToPayload(filled({ customer: { ...customer, id: c.id }, ...o }));
    return { db, c, deps, payload };
  }

  it("creates the job and returns the target url", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, payload(), "print", "u1", deps);
    expect(r).toMatchObject({ ok: true, code: "RD-2026-0001" });
    if (r.ok) expect(r.url).toBe(`/pratiche/${r.jobId}?stampa=1`);
  });
  it("empty serial and missing customer are field errors", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, { ...payload(), customerId: "", devices: [{ type: "hdd", serial: " " }] }, "open", "u1", deps);
    expect(r).toEqual({
      ok: false,
      fieldErrors: { customerId: "Seleziona o crea un cliente", "devices.0.serial": "Il seriale è obbligatorio" },
    });
  });
  it("duplicate serial returns the check payload for that device", () => {
    const { db, deps, payload } = setup();
    submitIntake(db, payload(), "open", "u1", deps);
    const r = submitIntake(
      db,
      payload({ deviceType: "nas", devices: [{ ...newDevice(), serial: "NEW1" }, { ...newDevice(), serial: "WD123" }] }),
      "open",
      "u1",
      deps,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.duplicate?.deviceIndex).toBe(1);
    expect(r.duplicate?.existing.existing?.jobs[0].code).toBe("RD-2026-0001");
    expect(typeof r.duplicate?.existing.existing?.jobs[0].createdAt).toBe("string");
  });
  it("typed DF code is a field error on that device", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, payload({ devices: [{ ...newDevice(), serial: "DF-999999" }] }), "open", "u1", deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fieldErrors?.["devices.0.serial"]).toMatch(/Nessun seriale/);
  });
  it("unknown customer and unknown linked job are Italian field errors", () => {
    const { db, deps, payload } = setup();
    const r1 = submitIntake(db, { ...payload(), customerId: "nope" }, "open", "u1", deps);
    expect(r1).toEqual({ ok: false, fieldErrors: { customerId: "Cliente non trovato" } });
    const r2 = submitIntake(db, { ...payload(), linkedJobId: "nope" }, "open", "u1", deps);
    expect(r2).toEqual({ ok: false, fieldErrors: { linkedJobId: "La pratica collegata non esiste" } });
  });
  it("linkable recovery jobs list RD jobs of the customer", () => {
    const { db, c, deps, payload } = setup();
    submitIntake(db, payload(), "open", "u1", deps);
    const list = linkableRecoveryJobs(db, c.id);
    expect(list.map((j) => [j.code, j.devices])).toEqual([["RD-2026-0001", "HDD"]]);
    expect(linkableRecoveryJobs(db, "other")).toEqual([]);
  });
  it("submitCustomer validates and returns a customer option", () => {
    const db = createTestDb();
    expect(submitCustomer(db, { name: "Ditta", phone: "1", kind: "azienda" }, new Date())).toEqual({
      ok: false,
      fieldErrors: { companyName: "Inserisci la ragione sociale" },
    });
    const ok = submitCustomer(db, { name: "Anna", email: "a@b.it" }, new Date());
    expect(ok).toMatchObject({ ok: true, customer: { name: "Anna", email: "a@b.it", kind: "privato" } });
  });
});

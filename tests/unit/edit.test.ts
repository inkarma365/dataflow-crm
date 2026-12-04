import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { assignmentRule, customer as customerTable, job, jobAssignee, note, user } from "@/db/schema";
import { emptyAddressParts } from "@/domain/address";
import { customerFormPayload } from "@/domain/customer-form";
import { describeJobChanges } from "@/domain/job-changes";
import { createCustomer, customerFormInput, updateCustomer } from "@/server/customers";
import { UserError } from "@/server/errors";
import { decryptSecret } from "@/domain/crypto";
import { addAssignee, ASSIGNEE_LAST, editJob, JOB_CLOSED, linkCandidates, removeAssignee, SECRET_RD_ONLY } from "@/server/job-edit";
import { createJob, intakeInput, LINK_INVALID } from "@/server/jobs";
import { changeStatus, STALE_STATUS } from "@/server/status";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

const T0 = new Date("2026-12-02T09:00:00Z").getTime();
const at = (ms: number) => testDeps({ now: () => new Date(ms) });

function setup() {
  const db = createTestDb();
  for (const [id, name, banned] of [
    ["u1", "Anna", false],
    ["u2", "Bruno", false],
    ["u3", "Carla", true],
  ] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", banned }).run();
  }
  // one rule: every RD job to Anna, emergencies also to Bruno
  db.insert(assignmentRule).values({ id: "r1", workspace: "rd", userIds: ["u1"], position: 0, enabled: true }).run();
  db.insert(assignmentRule).values({ id: "r2", workspace: "rd", urgency: "emergenza", userIds: ["u2"], position: 1, enabled: true }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
  const { deps } = testDeps();
  const mk = (ws: "rd" | "re", serial: string, customerId = c.id) =>
    createJob(
      db,
      intakeInput.parse({
        workspace: ws,
        customerId,
        devices: [{ type: ws === "rd" ? "hdd" : "console", serial }],
        symptoms: [],
        description: "Disco non rilevato",
        intakeMode: "banco",
        urgency: "standard",
      }),
      "u1",
      deps,
    ).job;
  const j = mk("rd", "ED-1");
  return { db, customer: c, job: j, mk };
}
type S = ReturnType<typeof setup>;
const getJob = (s: S) => s.db.select().from(job).where(eq(job.id, s.job.id)).get()!;
const notes = (s: S) => s.db.select().from(note).where(eq(note.jobId, s.job.id)).all().map((n) => n.body);
const assignees = (s: S) =>
  s.db.select().from(jobAssignee).where(eq(jobAssignee.jobId, s.job.id)).all().map((a) => a.userId).sort();

// ---------------------------------------------------------------------------------------------
// I3: customer editing
// ---------------------------------------------------------------------------------------------

describe("updateCustomer (I3)", () => {
  it("unknown customer → UserError", () => {
    const { db } = setup();
    expect(() => updateCustomer(db, "nope", { name: "X", phone: "1" })).toThrow(UserError);
  });

  it("edits every field; Italian validation", () => {
    const s = setup();
    const r = updateCustomer(s.db, s.customer.id, {
      kind: "azienda",
      name: "Mario Rossi",
      companyName: "Rossi Srl",
      taxCode: "01234567890",
      phone: "02 1234567",
      email: "amministrazione@rossi.it",
      address: "Via Roma 1, Milano",
      notes: "Fattura elettronica",
    });
    expect(r).toMatchObject({ kind: "azienda", companyName: "Rossi Srl", taxCode: "01234567890", address: "Via Roma 1, Milano" });
    expect(() => updateCustomer(s.db, s.customer.id, { name: "Mario", email: "non-una-email" })).toThrow("Email non valida");
    expect(() => updateCustomer(s.db, s.customer.id, { kind: "azienda", name: "Mario", phone: "1" })).toThrow("ragione sociale");
    expect(() => updateCustomer(s.db, s.customer.id, { name: "Mario" })).toThrow("telefono o email");
  });

  it("privacy consent: checking sets now, keeps an earlier date, unchecking revokes", () => {
    const s = setup();
    const base = { name: "Mario Rossi", phone: "333 1234567" };
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: true }, new Date(T0)).privacyAcceptedAt?.getTime()).toBe(T0);
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: true }, new Date(T0 + 1000)).privacyAcceptedAt?.getTime()).toBe(T0);
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: false }).privacyAcceptedAt).toBeNull();
  });

  it("a new email is used by the next status email", async () => {
    const s = setup();
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", email: "nuova@example.com" });
    const { deps, sent } = testDeps();
    await changeStatus(s.db, { jobId: s.job.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(sent.map((m) => m.to)).toEqual(["nuova@example.com"]);
    expect(s.db.select().from(customerTable).where(eq(customerTable.id, s.customer.id)).get()!.phone).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// I4: job editing
// ---------------------------------------------------------------------------------------------

describe("describeJobChanges", () => {
  const prev = {
    urgency: "standard",
    intakeMode: "banco",
    tracking: null,
    symptoms: [],
    description: "a",
    accessories: null,
    visualCondition: null,
    priorityData: null,
    destinationMedia: null,
    linkedJobId: null,
  };
  it("labels enum changes with arrows and lists edited texts", () => {
    expect(describeJobChanges(prev, { ...prev, urgency: "emergenza" })).toEqual(["Urgenza: Standard → Emergenza"]);
    expect(
      describeJobChanges(prev, { ...prev, intakeMode: "corriere", tracking: "BRT123", description: "b", accessories: "Alimentatore" }),
    ).toEqual(["Ingresso: Banco → Corriere", "Tracking: — → BRT123", "Aggiornati: descrizione, accessori"]);
    expect(describeJobChanges(prev, { ...prev, symptoms: ["Ticchetta"] })).toEqual(["Sintomi: — → Ticchetta"]);
    expect(describeJobChanges(prev, { ...prev, linkedJobId: "x" }, (id) => (id === "x" ? "RE-2026-0001" : id))).toEqual([
      "Pratica collegata: — → RE-2026-0001",
    ]);
    expect(describeJobChanges(prev, { ...prev })).toEqual([]);
  });
});

describe("editJob (I4)", () => {
  it("rejects a stale page; writes nothing", () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    editJob(s.db, s.job.id, { description: "Prima modifica" }, { byUserId: "u1", expectedUpdatedAt: seen }, at(T0 + 1000).deps);
    expect(() =>
      editJob(s.db, s.job.id, { description: "Seconda modifica" }, { byUserId: "u2", expectedUpdatedAt: seen }, at(T0 + 2000).deps),
    ).toThrow(STALE_STATUS);
    expect(getJob(s).description).toBe("Prima modifica");
  });

  it("updatedAt strictly increases, even within the same millisecond", () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    editJob(s.db, s.job.id, { description: "Uno" }, { byUserId: "u1", expectedUpdatedAt: seen }, at(seen).deps);
    expect(getJob(s).updatedAt.getTime()).toBeGreaterThan(seen);
  });

  it("urgency change: note, rules re-evaluated, only new assignees notified", () => {
    const s = setup();
    expect(assignees(s)).toEqual(["u1"]);
    const { deps, notified } = at(T0 + 1000);
    const r = editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: T0 }, deps);
    expect(r.addedAssigneeIds).toEqual(["u2"]);
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds).toEqual(["u2"]);
    expect(notes(s)).toEqual(["Urgenza: Standard → Emergenza\nAssegnata a Bruno (regole di assegnazione)"]);
  });

  it("no change → no note", () => {
    const s = setup();
    editJob(s.db, s.job.id, { description: "Disco non rilevato" }, { byUserId: "u1", expectedUpdatedAt: T0 }, at(T0 + 1).deps);
    expect(notes(s)).toEqual([]);
  });

  it("RD-only fields on RD; ignored on RE; the category is not editable here", () => {
    const s = setup();
    editJob(s.db, s.job.id, { priorityData: "Foto 2024", destinationMedia: "HDD 2TB" }, { byUserId: "u1", expectedUpdatedAt: T0 }, at(T0 + 1).deps);
    expect(getJob(s)).toMatchObject({ priorityData: "Foto 2024", destinationMedia: "HDD 2TB" });
    const re = s.mk("re", "ED-RE");
    editJob(s.db, re.id, { priorityData: "x" }, { byUserId: "u1", expectedUpdatedAt: re.updatedAt.getTime() }, at(T0 + 2).deps);
    expect(s.db.select().from(job).where(eq(job.id, re.id)).get()!.priorityData).toBeNull();
    expect(() =>
      editJob(s.db, s.job.id, { category: "x" } as never, { byUserId: "u1", expectedUpdatedAt: getJob(s).updatedAt.getTime() }, at(T0 + 3).deps),
    ).toThrow();
  });

  it("linked job follows the T8 rules (same customer, other workspace) and lists candidates", () => {
    const s = setup();
    const re = s.mk("re", "ED-RE2");
    const otherRd = s.mk("rd", "ED-RD2");
    const stranger = createCustomer(s.db, { name: "Luca Bianchi", phone: "333 7654321" });
    const foreign = s.mk("re", "ED-RE3", stranger.id);
    expect(linkCandidates(s.db, s.job.id).map((c) => c.id)).toEqual([re.id]);
    const upd = () => getJob(s).updatedAt.getTime();
    expect(() => editJob(s.db, s.job.id, { linkedJobId: otherRd.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 1).deps)).toThrow(LINK_INVALID);
    expect(() => editJob(s.db, s.job.id, { linkedJobId: foreign.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 2).deps)).toThrow(UserError);
    editJob(s.db, s.job.id, { linkedJobId: re.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 3).deps);
    expect(getJob(s).linkedJobId).toBe(re.id);
    expect(notes(s)).toContain(`Pratica collegata: — → ${re.code}`);
    editJob(s.db, s.job.id, { linkedJobId: null }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 4).deps);
    expect(getJob(s).linkedJobId).toBeNull();
  });
});

describe("assignees (I4)", () => {
  it("adding notifies only the new assignee, with a timeline note", () => {
    const s = setup();
    const { deps, notified } = testDeps();
    expect(addAssignee(s.db, s.job.id, "u2", "u1", deps)).toEqual({ added: true });
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notified).toEqual([
      expect.objectContaining({ userIds: ["u2"], title: `Assegnata pratica ${s.job.code}`, body: "HDD · Mario Rossi", url: `/pratiche/${s.job.id}` }),
    ]);
    expect(notes(s)).toEqual(["Assegnata a Bruno"]);
    // already assigned: no-op, no notification
    notified.length = 0;
    expect(addAssignee(s.db, s.job.id, "u2", "u1", deps)).toEqual({ added: false });
    expect(notified).toHaveLength(0);
  });

  it("the actor assigning themselves is not notified", () => {
    const s = setup();
    addAssignee(s.db, s.job.id, "u2", "u1", testDeps().deps);
    removeAssignee(s.db, s.job.id, "u1", "u2");
    const { deps, notified } = testDeps();
    addAssignee(s.db, s.job.id, "u1", "u1", deps);
    expect(notified).toHaveLength(0);
  });

  it("banned or unknown users cannot be assigned", () => {
    const s = setup();
    const { deps } = testDeps();
    expect(() => addAssignee(s.db, s.job.id, "u3", "u1", deps)).toThrow(UserError);
    expect(() => addAssignee(s.db, s.job.id, "nope", "u1", deps)).toThrow(UserError);
  });

  it("removing: note; at least one assignee must remain", () => {
    const s = setup();
    const { deps } = testDeps();
    expect(() => removeAssignee(s.db, s.job.id, "u1", "u1")).toThrow(ASSIGNEE_LAST);
    addAssignee(s.db, s.job.id, "u2", "u1", deps);
    removeAssignee(s.db, s.job.id, "u1", "u2");
    expect(assignees(s)).toEqual(["u2"]);
    expect(notes(s)).toContain("Rimossa l'assegnazione a Anna");
    // not assigned: no-op
    removeAssignee(s.db, s.job.id, "u1", "u2");
    expect(assignees(s)).toEqual(["u2"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Fix round 1
// ---------------------------------------------------------------------------------------------

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("RD password in Modifica pratica (fix I-1)", () => {
  const upd = (s: S) => getJob(s).updatedAt.getTime();

  it("replaces the secret: encrypted v2 bound to the job, note without the value", () => {
    const s = setup();
    editJob(s.db, s.job.id, { secret: "Chiave-BitLocker-123" }, { byUserId: "u1", expectedUpdatedAt: upd(s) }, at(T0 + 1).deps);
    const enc = getJob(s).secretEnc!;
    expect(enc.startsWith("v2")).toBe(true);
    expect(decryptSecret(enc, KEY, s.job.id)).toBe("Chiave-BitLocker-123");
    expect(notes(s)).toEqual(["Password del supporto aggiornata"]);
    expect(notes(s).join(" ")).not.toContain("BitLocker");
  });

  it("removes the secret with null; removing nothing writes no note", () => {
    const s = setup();
    editJob(s.db, s.job.id, { secret: null }, { byUserId: "u1", expectedUpdatedAt: upd(s) }, at(T0 + 1).deps);
    expect(notes(s)).toEqual([]);
    editJob(s.db, s.job.id, { secret: "1234" }, { byUserId: "u1", expectedUpdatedAt: upd(s) }, at(T0 + 2).deps);
    editJob(s.db, s.job.id, { secret: null, accessories: "Cavo" }, { byUserId: "u1", expectedUpdatedAt: upd(s) }, at(T0 + 3).deps);
    expect(getJob(s).secretEnc).toBeNull();
    expect(notes(s).at(-1)).toBe("Aggiornati: accessori\nPassword del supporto rimossa");
  });

  it("a blank password is refused (use null to remove); RE jobs have no password", () => {
    const s = setup();
    expect(() => editJob(s.db, s.job.id, { secret: "   " }, { byUserId: "u1", expectedUpdatedAt: upd(s) }, at(T0 + 1).deps)).toThrow();
    const re = s.mk("re", "ED-RE-PW");
    expect(() => editJob(s.db, re.id, { secret: "x" }, { byUserId: "u1", expectedUpdatedAt: re.updatedAt.getTime() }, at(T0 + 2).deps)).toThrow(SECRET_RD_ONLY);
  });
});

describe("closed jobs cannot be edited or reassigned (fix M-6)", () => {
  it("annullato / riconsegnato: editJob, addAssignee and removeAssignee are refused, nothing written or notified", async () => {
    const s = setup();
    const { deps, notified } = testDeps();
    addAssignee(s.db, s.job.id, "u2", "u1", deps);
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, deps);
    notified.length = 0;
    const before = notes(s).length;
    const seen = getJob(s).updatedAt.getTime();
    expect(() => editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: seen }, deps)).toThrow(JOB_CLOSED);
    // the secret erased at closure cannot be set again on the closed job
    expect(() => editJob(s.db, s.job.id, { secret: "nuova" }, { byUserId: "u1", expectedUpdatedAt: seen }, deps)).toThrow(JOB_CLOSED);
    expect(() => addAssignee(s.db, s.job.id, "u1", "u2", deps)).toThrow(JOB_CLOSED);
    expect(() => removeAssignee(s.db, s.job.id, "u2", "u1")).toThrow(JOB_CLOSED);
    expect(getJob(s)).toMatchObject({ urgency: "standard", secretEnc: null });
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notes(s)).toHaveLength(before);
    expect(notified).toHaveLength(0);
  });
});

describe("one notification wording for assignments (fix M-10)", () => {
  it("rule-based (Modifica pratica) and manual assignment send the same title and body", () => {
    const s = setup();
    const rule = at(T0 + 1000);
    editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: T0 }, rule.deps);
    const s2 = setup();
    const manual = testDeps();
    addAssignee(s2.db, s2.job.id, "u2", "u1", manual.deps);
    const strip = (n: { title: string; body?: string }) => ({ title: n.title.replace(s.job.code, "CODE"), body: n.body });
    expect(strip(manual.notified[0])).toEqual(strip(rule.notified[0]));
    expect(manual.notified[0].title).toBe(`Assegnata pratica ${s2.job.code}`);
  });
});

describe("customer form: privacy sent only when changed (fix M-4)", () => {
  it("customerFormInput keeps only known fields; privacyAccepted only as a real boolean", () => {
    const raw = { kind: "azienda", name: " ACME ", phone: "333 1234567", extra: "x", privacyAccepted: "true" };
    const i = customerFormInput(raw);
    expect(i).toMatchObject({ kind: "azienda", name: " ACME ", phone: "333 1234567" });
    expect("extra" in i).toBe(false);
    expect(i.privacyAccepted).toBeUndefined();
    expect(customerFormInput({ name: "A", privacyAccepted: false }).privacyAccepted).toBe(false);
    expect(customerFormInput({ name: "A", privacyAccepted: true }).privacyAccepted).toBe(true);
    expect(customerFormInput(null)).toEqual({ kind: "privato", name: "" });
  });

  it("a form opened before the customer signed does not revoke the consent recorded meanwhile", () => {
    const s = setup();
    const stale = { name: "Mario Rossi", phone: "333 1234567", email: "nuova@example.com" }; // checkbox untouched
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", phone: "333 1234567", privacyAccepted: true }, new Date(T0)); // the signature
    const c = updateCustomer(s.db, s.customer.id, customerFormInput(stale));
    expect(c.email).toBe("nuova@example.com");
    expect(c.privacyAcceptedAt?.getTime()).toBe(T0);
  });
});

describe("customer dialog payload (fix N-2)", () => {
  const form = { kind: "privato" as const, name: "Mario Rossi", companyName: "ACME", taxCode: "", phone: "333 1234567", email: "", address: "", addressParts: emptyAddressParts(), notes: "", privacyAccepted: false };

  it("compares the checkbox with the value captured when the dialog opened, not with fresher data", () => {
    // opened without consent, untouched: nothing sent even if the customer signed meanwhile
    expect("privacyAccepted" in customerFormPayload(form, false)).toBe(false);
    // opened with consent, unchecked by the operator: revocation sent
    expect(customerFormPayload(form, true).privacyAccepted).toBe(false);
    expect(customerFormPayload({ ...form, privacyAccepted: true }, false).privacyAccepted).toBe(true);
    expect("privacyAccepted" in customerFormPayload({ ...form, privacyAccepted: true }, true)).toBe(false);
  });

  it("a private customer sends no company name", () => {
    expect(customerFormPayload(form, false).companyName).toBe("");
    expect(customerFormPayload({ ...form, kind: "azienda" }, false).companyName).toBe("ACME");
  });

  it("an untouched stale form does not revoke a consent recorded after it opened", () => {
    const s = setup();
    const payload = customerFormPayload({ ...form, email: "nuova@example.com" }, false); // opened before the signature
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", phone: "333 1234567", privacyAccepted: true }, new Date(T0)); // signature
    const c = updateCustomer(s.db, s.customer.id, customerFormInput(payload));
    expect(c.privacyAcceptedAt?.getTime()).toBe(T0);
  });
});

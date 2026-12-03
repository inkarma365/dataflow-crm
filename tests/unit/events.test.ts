import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { event, eventAssignee, user } from "@/db/schema";
import { romeToUtc } from "@/domain/rome-time";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import {
  calendarFeedResponse,
  createEvent,
  deleteEvent,
  ensureIcalToken,
  listEvents,
  listJobEvents,
  nextEventByJob,
  regenerateIcalToken,
  updateEvent,
  type EventInput,
} from "@/server/events";

function setup() {
  const db = createTestDb();
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"], ["u3", "Carla"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", banned: id === "u3" }).run();
  }
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
  const { deps } = testDeps();
  const mk = (workspace: "rd" | "re", serial: string) =>
    createJob(
      db,
      intakeInput.parse({
        workspace,
        customerId: customer.id,
        devices: [{ type: workspace === "rd" ? "hdd" : "console", serial }],
        symptoms: [],
        description: "Disco non riconosciuto",
        intakeMode: "banco",
        urgency: "standard",
      }),
      "u1",
      deps,
    ).job;
  return { db, rd: mk("rd", "WD1"), re: mk("re", "PS5X") };
}

function input(o: Partial<EventInput> = {}): EventInput {
  return {
    title: "Appuntamento",
    kind: "appuntamento",
    allDay: false,
    date: "2026-12-02",
    startTime: "10:00",
    endTime: "11:00",
    workspace: null,
    jobId: null,
    assigneeIds: ["u1"],
    ...o,
  };
}

function zodMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ZodError) return e.issues[0].message;
    throw e;
  }
  throw new Error("no error");
}

describe("createEvent", () => {
  it("stores UTC instants from Europe/Rome wall time", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input(), "u1", deps);
    expect(e.startsAt.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(e.endsAt!.toISOString()).toBe("2026-12-02T10:00:00.000Z");
    const row = db.select().from(event).where(eq(event.id, e.id)).get()!;
    expect(row.startsAt.toISOString()).toBe("2026-12-02T09:00:00.000Z");
  });

  it("all-day events span Rome midnight to the next Rome midnight", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ allDay: true, date: "2026-10-25", startTime: undefined, endTime: undefined }), "u1", deps);
    expect(e.allDay).toBe(true);
    expect(e.startsAt.toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(e.endsAt!.toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });

  it("validates with Italian messages", () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(zodMessage(() => createEvent(db, input({ title: "  " }), "u1", deps))).toBe("Scrivi un titolo");
    expect(zodMessage(() => createEvent(db, input({ endTime: "09:30" }), "u1", deps))).toBe(
      "L'ora di fine deve essere dopo l'inizio",
    );
    expect(zodMessage(() => createEvent(db, input({ endTime: "10:00" }), "u1", deps))).toBe(
      "L'ora di fine deve essere dopo l'inizio",
    );
    expect(zodMessage(() => createEvent(db, input({ assigneeIds: [] }), "u1", deps))).toBe("Scegli almeno una persona");
    expect(zodMessage(() => createEvent(db, input({ date: "2026-02-30" }), "u1", deps))).toBe("Data non valida");
    expect(zodMessage(() => createEvent(db, input({ startTime: "25:00" }), "u1", deps))).toBe("Ora non valida");
    expect(() => createEvent(db, input({ assigneeIds: ["u3"] }), "u1", deps)).toThrow("Persona non trovata o disattivata");
    expect(() => createEvent(db, input({ jobId: "nope" }), "u1", deps)).toThrow("Pratica non trovata");
    expect(db.select().from(event).all()).toHaveLength(0);
  });

  it("notifies the assignees except the creator", async () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    createEvent(db, input({ assigneeIds: ["u1"] }), "u1", deps);
    expect(notified).toHaveLength(0);
    createEvent(db, input({ title: "Riunione", assigneeIds: ["u1", "u2"] }), "u1", deps);
    await Promise.resolve();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userIds: ["u2"], title: "Nuovo appuntamento · Riunione", url: "/calendario?d=2026-12-02" });
    expect(notified[0].body).toContain("10:00");
  });

  it("a job event takes the job's workspace and links to the job", () => {
    const { db, rd } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ kind: "ritiro", title: "Ritiro", jobId: rd.id, workspace: "re", assigneeIds: ["u2"] }), "u1", deps);
    expect(e.workspace).toBe("rd");
    expect(e.job).toMatchObject({ id: rd.id, code: rd.code, customer: "Mario Rossi" });
    expect(notified[0]).toMatchObject({ userIds: ["u2"], url: `/pratiche/${rd.id}` });
    expect(notified[0].body).toContain(rd.code);
    expect(listJobEvents(db, rd.id).map((x) => x.id)).toEqual([e.id]);
  });
});

describe("updateEvent / deleteEvent", () => {
  it("notifies new assignees and, on a time change, the others; never the editor", () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ title: "Riunione", assigneeIds: ["u1"] }), "u1", deps);
    // title only: nobody
    updateEvent(db, e.id, input({ title: "Riunione team", assigneeIds: ["u1"] }), "u1", deps);
    expect(notified).toHaveLength(0);
    // add u2: only u2 gets "Nuovo appuntamento"
    updateEvent(db, e.id, input({ title: "Riunione team", assigneeIds: ["u1", "u2"] }), "u1", deps);
    expect(notified).toEqual([expect.objectContaining({ userIds: ["u2"], title: "Nuovo appuntamento · Riunione team" })]);
    // time change by u2: u1 is told it moved, u2 (the editor) is not
    updateEvent(db, e.id, input({ title: "Riunione team", startTime: "15:00", endTime: "16:00", assigneeIds: ["u1", "u2"] }), "u2", deps);
    expect(notified[1]).toMatchObject({ userIds: ["u1"], title: "Appuntamento spostato · Riunione team" });
    expect(notified[1].body).toContain("15:00");
    expect(notified).toHaveLength(2);
    const row = listEvents(db, { from: romeToUtc("2026-12-02", "00:00"), to: romeToUtc("2026-12-03", "00:00") })[0];
    expect(row.startsAt.toISOString()).toBe("2026-12-02T14:00:00.000Z");
    expect(row.assignees.map((a) => a.id)).toEqual(["u1", "u2"]);
  });

  it("keeps the job link; unknown ids throw", () => {
    const { db, rd } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ jobId: rd.id }), "u1", deps);
    const u = updateEvent(db, e.id, input({ jobId: null, workspace: "re" }), "u1", deps);
    expect(u.job?.id).toBe(rd.id);
    expect(u.workspace).toBe("rd");
    expect(() => updateEvent(db, "nope", input(), "u1", deps)).toThrow("Appuntamento non trovato");
    expect(() => deleteEvent(db, "nope")).toThrow("Appuntamento non trovato");
  });

  it("deleteEvent removes the event and its assignees", () => {
    const { db, rd } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ jobId: rd.id, assigneeIds: ["u1", "u2"] }), "u1", deps);
    expect(deleteEvent(db, e.id)).toEqual({ jobId: rd.id, date: "2026-12-02" });
    expect(db.select().from(event).all()).toHaveLength(0);
    expect(db.select().from(eventAssignee).all()).toHaveLength(0);
  });
});

describe("listEvents", () => {
  function seed() {
    const s = setup();
    const { deps } = testDeps();
    const mk = (title: string, o: Partial<EventInput>) => createEvent(s.db, input({ title, ...o }), "u1", deps);
    mk("rd", { workspace: "rd", assigneeIds: ["u1"] });
    mk("re", { workspace: "re", assigneeIds: ["u2"] });
    mk("both", { workspace: null, assigneeIds: ["u1", "u2"] });
    mk("before", { date: "2026-11-30" });
    mk("after", { date: "2026-12-09" });
    mk("evening before", { date: "2026-12-01", startTime: "23:00", endTime: "23:59" });
    mk("spans", { allDay: true, date: "2026-12-01", startTime: undefined, endTime: undefined });
    return s;
  }
  const range = { from: romeToUtc("2026-12-02", "00:00"), to: romeToUtc("2026-12-09", "00:00") };
  const titles = (r: { title: string }[]) => r.map((e) => e.title).sort();

  it("a range excludes events outside it", () => {
    const { db } = seed();
    expect(titles(listEvents(db, range))).toEqual(["both", "rd", "re"]);
    const wide = { from: romeToUtc("2026-12-01", "00:00"), to: romeToUtc("2026-12-10", "00:00") };
    expect(titles(listEvents(db, wide))).toEqual(["after", "both", "evening before", "rd", "re", "spans"]);
  });

  it("filters by workspace (events without one belong to both)", () => {
    const { db } = seed();
    expect(titles(listEvents(db, { ...range, workspace: "rd" }))).toEqual(["both", "rd"]);
    expect(titles(listEvents(db, { ...range, workspace: "re" }))).toEqual(["both", "re"]);
  });

  it("filters by assigned user", () => {
    const { db } = seed();
    expect(titles(listEvents(db, { ...range, userId: "u2" }))).toEqual(["both", "re"]);
    expect(titles(listEvents(db, { ...range, userId: "u1", workspace: "re" }))).toEqual(["both"]);
  });

  it("returns events ordered by start, with assignees and job", () => {
    const { db, rd } = setup();
    const { deps } = testDeps();
    createEvent(db, input({ title: "b", startTime: "15:00", endTime: "16:00", assigneeIds: ["u2", "u1"] }), "u1", deps);
    createEvent(db, input({ title: "a", jobId: rd.id }), "u1", deps);
    const r = listEvents(db, range);
    expect(r.map((e) => e.title)).toEqual(["a", "b"]);
    expect(r[1].assignees).toEqual([{ id: "u1", name: "Anna" }, { id: "u2", name: "Bruno" }]);
    expect(r[0].job).toEqual({ id: rd.id, code: rd.code, customer: "Mario Rossi" });
  });
});

describe("nextEventByJob", () => {
  it("returns the next consegna / ritiro / scadenza per job, today included", () => {
    const { db, rd, re } = setup();
    const { deps } = testDeps(); // now = 2026-12-02T09:00Z (10:00 Rome)
    const mk = (o: Partial<EventInput>) => createEvent(db, input(o), "u1", deps);
    mk({ jobId: rd.id, kind: "consegna", date: "2026-12-01" }); // past
    mk({ jobId: rd.id, kind: "appuntamento", date: "2026-12-03" }); // other kind
    const ritiro = mk({ jobId: rd.id, kind: "ritiro", date: "2026-12-05" });
    mk({ jobId: rd.id, kind: "scadenza", date: "2026-12-07" });
    // earlier today, already over: still "today"
    const early = mk({ jobId: re.id, kind: "scadenza", date: "2026-12-02", startTime: "08:00", endTime: "08:30" });
    const m = nextEventByJob(db, [rd.id, re.id, "none"], deps.now());
    expect(m.get(rd.id)).toEqual({ id: ritiro.id, kind: "ritiro", startsAt: ritiro.startsAt, allDay: false });
    expect(m.get(re.id)?.id).toBe(early.id);
    expect(m.has("none")).toBe(false);
    expect(nextEventByJob(db, [], deps.now()).size).toBe(0);
  });

  it("an all-day deadline today counts", () => {
    const { db, rd } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ jobId: rd.id, kind: "scadenza", allDay: true, startTime: undefined, endTime: undefined }), "u1", deps);
    expect(nextEventByJob(db, [rd.id], deps.now()).get(rd.id)).toMatchObject({ id: e.id, allDay: true });
  });
});

describe("ICS token and feed", () => {
  it("ensureIcalToken is stable, regenerate replaces it", () => {
    const { db } = setup();
    const t = ensureIcalToken(db, "u1");
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ensureIcalToken(db, "u1")).toBe(t);
    const t2 = regenerateIcalToken(db, "u1");
    expect(t2).not.toBe(t);
    expect(ensureIcalToken(db, "u1")).toBe(t2);
    expect(ensureIcalToken(db, "u2")).not.toBe(t2);
    expect(() => ensureIcalToken(db, "nope")).toThrow("Utente non trovato");
  });

  it("serves the user's events from -30 to +180 days, without customer contacts", async () => {
    const { db, rd } = setup();
    const { deps } = testDeps({ baseUrl: "https://crm.example.it" });
    const mk = (title: string, o: Partial<EventInput>) => createEvent(db, input({ title, ...o }), "u1", deps);
    mk("Ritiro", { jobId: rd.id, kind: "ritiro", assigneeIds: ["u1"] });
    mk("Di Bruno", { assigneeIds: ["u2"] });
    mk("Vecchio", { date: "2026-10-01" });
    mk("Lontano", { date: "2027-07-01" });
    mk("Recente", { date: "2026-11-05" });
    const token = ensureIcalToken(db, "u1");
    const res = calendarFeedResponse(db, token, deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toMatch(/no-store/);
    const body = await res.text();
    expect(body.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(body).toContain(`[RD] Ritiro · ${rd.code}`);
    expect(body).toContain(`URL:https://crm.example.it/pratiche/${rd.id}`);
    expect(body).toContain("Recente");
    expect(body).not.toContain("Di Bruno");
    expect(body).not.toContain("Vecchio");
    expect(body).not.toContain("Lontano");
    for (const secret of ["333", "1234567", "mario@example.com", "Mario Rossi"]) expect(body).not.toContain(secret);
  });

  it("unknown, malformed or banned tokens are 404", async () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(calendarFeedResponse(db, "x".repeat(43), deps).status).toBe(404);
    expect(calendarFeedResponse(db, "", deps).status).toBe(404);
    expect(calendarFeedResponse(db, "%", deps).status).toBe(404);
    const t = ensureIcalToken(db, "u3"); // u3 is banned
    expect(calendarFeedResponse(db, t, deps).status).toBe(404);
    const ok = ensureIcalToken(db, "u1");
    expect(calendarFeedResponse(db, `${ok}.ics`, deps).status).toBe(200);
    expect(calendarFeedResponse(db, ok.slice(0, 40), deps).status).toBe(404);
  });
});

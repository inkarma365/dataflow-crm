import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { attachment, job, note, secretReveal, statusEvent, user } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { changeStatus, markWhatsAppClicked, STALE_STATUS } from "@/server/status";
import { addNote } from "@/server/notes";
import { AttachmentError, readAttachment, saveAttachment } from "@/server/attachments";
import { revealSecret } from "@/server/secrets";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { mailerFromEnv, outboxMailer, SMTP_MISSING, smtpMailer } from "@/server/mailer";

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-status-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function setup(c: Partial<CustomerInput> = {}, secret?: string) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, {
    name: "Mario Rossi",
    phone: "+39 347 123 4567",
    email: "mario@example.com",
    ...c,
  });
  const { deps } = testDeps();
  const { job: j } = createJob(
    db,
    intakeInput.parse({
      workspace: "rd",
      customerId: customer.id,
      devices: [{ type: "hdd", brand: "WD", model: "Blue", serial: "WD-AAA111" }],
      symptoms: [],
      description: "Disco non rilevato",
      intakeMode: "banco",
      urgency: "standard",
      secret,
    }),
    "u1",
    deps,
  );
  return { db, customer, job: j };
}

describe("changeStatus", () => {
  it("sends email when customer has email", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(r.emailStatus).toBe("inviata");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mario@example.com");
    expect(sent[0].subject).toBe(`Il suo HDD WD Blue è in diagnosi — pratica ${j.code}`);
    expect(sent[0].text).toContain("Gentile Mario Rossi");
    expect(sent[0].text).toContain(`http://localhost:3000/s/${j.publicToken}`);
    const row = db.select().from(job).where(eq(job.id, j.id)).get()!;
    expect(row.status).toBe("in_diagnosi");
    expect(row.statusChangedAt.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    const ev = db.select().from(statusEvent).where(eq(statusEvent.id, r.event.id)).get()!;
    expect(ev).toMatchObject({ from: "preso_in_carico", to: "in_diagnosi", byUserId: "u1", emailStatus: "inviata" });
  });

  it("no email → status changes, emailStatus non_inviata_no_email", async () => {
    const { db, job: j } = setup({ email: undefined });
    const { deps, sent } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(r.emailStatus).toBe("non_inviata_no_email");
    expect(sent).toHaveLength(0);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("in_diagnosi");
  });

  it("no valid phone → whatsappUrl null", async () => {
    const { db, job: j } = setup({ phone: "12" });
    const { deps } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(r.whatsappUrl).toBeNull();
  });

  it("sendEmail false → disattivata", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: false }, deps);
    expect(r.emailStatus).toBe("disattivata");
    expect(sent).toHaveLength(0);
  });

  it("template disabled for the status → disattivata even with sendEmail", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "approvato", byUserId: "u1", sendEmail: true }, deps);
    expect(r.emailStatus).toBe("disattivata");
    expect(sent).toHaveLength(0);
  });

  it("mailer throws → emailStatus errore, status still changed", async () => {
    const { db, job: j } = setup();
    const { deps } = testDeps({
      mailer: {
        async send() {
          throw new Error("SMTP down");
        },
      },
    });
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(r.emailStatus).toBe("errore");
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("in_diagnosi");
    expect(db.select().from(statusEvent).where(eq(statusEvent.id, r.event.id)).get()!.emailStatus).toBe("errore");
  });

  it("terminal status clears secretEnc", async () => {
    const { db, job: j } = setup({}, "pin 1234");
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.secretEnc).not.toBeNull();
    const { deps } = testDeps();
    await changeStatus(db, { jobId: j.id, to: "pronto", byUserId: "u1", sendEmail: false }, deps);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.secretEnc).not.toBeNull();
    await changeStatus(db, { jobId: j.id, to: "riconsegnato", byUserId: "u1", sendEmail: false }, deps);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.secretEnc).toBeNull();
  });

  it("whatsappUrl contains public link", async () => {
    const { db, job: j } = setup();
    const { deps } = testDeps({ baseUrl: "https://crm.data-flow.pro" });
    const r = await changeStatus(db, { jobId: j.id, to: "pronto", byUserId: "u1", sendEmail: false }, deps);
    expect(r.whatsappUrl).toMatch(/^https:\/\/wa\.me\/393471234567\?text=/);
    const text = decodeURIComponent(r.whatsappUrl!.split("?text=")[1]);
    expect(text).toContain(`https://crm.data-flow.pro/s/${j.publicToken}`);
    expect(text).toContain(j.code);
  });

  it("emailOverride replaces subject and body; secret never in the email", async () => {
    const { db, job: j } = setup({}, "segreto-xyz");
    const { deps, sent } = testDeps();
    await changeStatus(
      db,
      {
        jobId: j.id,
        to: "preventivo_inviato",
        byUserId: "u1",
        sendEmail: true,
        emailOverride: { subject: "Preventivo {{codice}}", body: "Gentile {{cliente}}, {{link}}" },
      },
      deps,
    );
    expect(sent[0].subject).toBe(`Preventivo ${j.code}`);
    expect(sent[0].text).toBe(`Gentile Mario Rossi, http://localhost:3000/s/${j.publicToken}`);
    expect(JSON.stringify(sent)).not.toContain("segreto-xyz");
  });

  it("customized template from settings is used; byCustomer events have no user", async () => {
    const { db, job: j } = setup();
    updateSettings(db, { templates: { in_diagnosi: { subject: "Diagnosi {{codice}} per {{cliente}}" } } });
    const { deps, sent } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: null, byCustomer: true, sendEmail: true }, deps);
    expect(sent[0].subject).toBe(`Diagnosi ${j.code} per Mario Rossi`);
    expect(r.event).toMatchObject({ byCustomer: true, byUserId: null });
  });

  it("rejects unknown jobs, invalid and unchanged statuses", async () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    await expect(changeStatus(db, { jobId: "nope", to: "pronto", byUserId: "u1", sendEmail: false }, deps)).rejects.toThrow(
      "Pratica non trovata",
    );
    await expect(
      changeStatus(db, { jobId: j.id, to: "boh" as never, byUserId: "u1", sendEmail: false }, deps),
    ).rejects.toThrow();
    await expect(
      changeStatus(db, { jobId: j.id, to: "preso_in_carico", byUserId: "u1", sendEmail: false }, deps),
    ).rejects.toThrow("La pratica è già in questo stato");
  });

  it("stale expectedFrom → rejected, nothing written, no email", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps();
    // someone else moved the job to "in_diagnosi"; this page still shows "preso_in_carico"
    await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u2", sendEmail: false }, deps);
    await expect(
      changeStatus(
        db,
        { jobId: j.id, to: "annullato", expectedFrom: "preso_in_carico", byUserId: "u1", sendEmail: true },
        deps,
      ),
    ).rejects.toThrow(STALE_STATUS);
    expect(STALE_STATUS).toBe("La pratica è stata aggiornata da un altro utente: ricarica la pagina");
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("in_diagnosi");
    expect(db.select().from(statusEvent).where(eq(statusEvent.jobId, j.id)).all()).toHaveLength(2);
    expect(sent).toHaveLength(0);
    // matching expectedFrom goes through
    const ok = await changeStatus(
      db,
      { jobId: j.id, to: "annullato", expectedFrom: "in_diagnosi", byUserId: "u1", sendEmail: false },
      deps,
    );
    expect(ok.event.from).toBe("in_diagnosi");
  });

  it("markWhatsAppClicked stamps the event once", async () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const r = await changeStatus(db, { jobId: j.id, to: "pronto", byUserId: "u1", sendEmail: false }, deps);
    expect(markWhatsAppClicked(db, r.event.id, new Date("2026-12-02T10:00:00Z"))).toEqual({ jobId: j.id });
    markWhatsAppClicked(db, r.event.id, new Date("2026-12-02T11:00:00Z"));
    const ev = db.select().from(statusEvent).where(eq(statusEvent.id, r.event.id)).get()!;
    expect(ev.whatsappClickedAt?.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
});

describe("notes, attachments, secrets", () => {
  it("addNote stores a trimmed note and rejects empty bodies", () => {
    const { db, job: j } = setup();
    const n = addNote(db, { jobId: j.id, authorId: "u1", body: "  Disco con testine bloccate \n" });
    expect(n.body).toBe("Disco con testine bloccate");
    expect(db.select().from(note).where(eq(note.jobId, j.id)).all()).toHaveLength(1);
    expect(() => addNote(db, { jobId: j.id, authorId: "u1", body: "   " })).toThrow("La nota è vuota");
    expect(() => addNote(db, { jobId: "nope", authorId: "u1", body: "x" })).toThrow("Pratica non trovata");
  });

  it("a photo's browser-made thumbnail is stored next to it and served for ?v=thumb (T9 M9)", () => {
    const { db, job: j } = setup();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const small = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3]);
    const a = saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: jpeg, mime: "image/jpeg" }, thumb: { buffer: small, mime: "image/jpeg" } }, "u1");
    const thumbAbs = path.join(dataDir, "uploads", a.path.replace(/\.jpg$/, ".thumb.jpg"));
    expect(readFileSync(thumbAbs)).toEqual(small);
    expect(readAttachment(db, a.id, { thumb: true })?.absPath).toBe(thumbAbs);
    expect(readAttachment(db, a.id)?.absPath).toBe(path.join(dataDir, "uploads", a.path));
    expect(db.select().from(attachment).where(eq(attachment.jobId, j.id)).all()).toHaveLength(1); // not a second attachment

    // a thumbnail that does not qualify is ignored; ?v=thumb then serves the photo itself
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const thumb of [{ buffer: png, mime: "image/png" }, { buffer: Buffer.from("<svg/>"), mime: "image/jpeg" }, { buffer: Buffer.alloc(600 * 1024, 0xff), mime: "image/jpeg" }]) {
      const b = saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: jpeg, mime: "image/jpeg" }, thumb }, "u1");
      expect(readAttachment(db, b.id, { thumb: true })?.absPath).toBe(path.join(dataDir, "uploads", b.path));
    }
  });

  it("saveAttachment writes under DATA_DIR/uploads/<jobId> and checks type and size", () => {
    const { db, job: j } = setup();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const a = saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: jpeg, mime: "image/jpeg" } }, "u1");
    expect(a.path).toMatch(new RegExp(`^${j.id}/[0-9a-f-]{36}\\.jpg$`));
    const abs = path.join(dataDir, "uploads", a.path);
    expect(existsSync(abs)).toBe(true);
    expect(readFileSync(abs)).toEqual(jpeg);
    expect(db.select().from(attachment).where(eq(attachment.id, a.id)).get()).toMatchObject({ mime: "image/jpeg", size: 10 });
    expect(readAttachment(db, a.id)?.absPath).toBe(abs);

    expect(() =>
      saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: Buffer.from("<html>"), mime: "text/html" } }, "u1"),
    ).toThrow(AttachmentError);
    // declared image but the bytes are not one
    expect(() =>
      saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: Buffer.from("<html>"), mime: "image/png" } }, "u1"),
    ).toThrow("Formato non supportato");
    // photos are images only: a real PDF is refused as "foto" but accepted as a signature scan
    const pdf = Buffer.from("%PDF-1.7 minimal");
    expect(() =>
      saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: pdf, mime: "application/pdf" } }, "u1"),
    ).toThrow("per le foto usa JPG, PNG o WebP");
    expect(
      saveAttachment(db, { jobId: j.id, kind: "scansione_firma", file: { buffer: pdf, mime: "application/pdf" } }, "u1").mime,
    ).toBe("application/pdf");
    const big = Buffer.alloc(8 * 1024 * 1024 + 1);
    jpeg.copy(big);
    expect(() =>
      saveAttachment(db, { jobId: j.id, kind: "foto", file: { buffer: big, mime: "image/jpeg" } }, "u1"),
    ).toThrow("File troppo grande (massimo 8 MB)");
  });

  it("revealSecret decrypts and logs a secret_reveal row; null without a secret", () => {
    const { db, job: j } = setup({}, "pin 1234");
    expect(revealSecret(db, j.id, "u1")).toBe("pin 1234");
    expect(db.select().from(secretReveal).where(eq(secretReveal.jobId, j.id)).all()).toHaveLength(1);
    const other = setup();
    expect(revealSecret(other.db, other.job.id, "u1")).toBeNull();
  });
});

describe("outbox mailer", () => {
  it("writes one JSON file per message without attachment bytes", async () => {
    const dir = path.join(dataDir, "outbox-test");
    const m = outboxMailer(dir);
    await m.send({ to: "a@b.it", subject: "S", text: "T", attachments: [{ filename: "r.pdf", content: Buffer.from("PDF") }] });
    await m.send({ to: "c@d.it", subject: "S2", text: "T2" });
    const { readdirSync } = await import("node:fs");
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(2);
    const msgs = files.map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")));
    expect(msgs.map((x) => x.to).sort()).toEqual(["a@b.it", "c@d.it"]);
    expect(msgs.find((x) => x.to === "a@b.it").attachments).toEqual([{ filename: "r.pdf", size: 3 }]);
  });
});

describe("mailer configuration", () => {
  const msg = { to: "a@b.it", subject: "S", text: "T" };

  it("production without SMTP_HOST fails every send (→ emailStatus errore), with a warning", async () => {
    const m = mailerFromEnv({ NODE_ENV: "production" });
    await expect(m.send(msg)).rejects.toThrow(SMTP_MISSING);
    expect(SMTP_MISSING).toMatch(/manca SMTP_HOST/);
    const { db, job: j } = setup();
    const { deps } = testDeps({ mailer: m });
    const r = await changeStatus(db, { jobId: j.id, to: "in_diagnosi", byUserId: "u1", sendEmail: true }, deps);
    expect(r.emailStatus).toBe("errore");
  });

  it("explicit outbox works in production; development falls back to the outbox", async () => {
    const before = Date.now();
    await mailerFromEnv({ NODE_ENV: "production", MAIL_TRANSPORT: "outbox" }).send(msg);
    await mailerFromEnv({ NODE_ENV: "development" }).send({ ...msg, to: "dev@b.it" });
    const { readdirSync } = await import("node:fs");
    const dir = path.join(dataDir, "outbox");
    const recent = readdirSync(dir).filter((f) => Number(f.split("-")[0]) >= before);
    expect(recent.length).toBe(2);
  });

  it("SMTP waits are bounded: a server that never greets fails fast", async () => {
    const sockets: Socket[] = [];
    const server = createServer((s) => sockets.push(s)); // accepts, never sends the greeting
    await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address() as AddressInfo;
    const m = smtpMailer({ host: "127.0.0.1", port, from: "x@y.it", timeouts: { greetingTimeout: 300, connectionTimeout: 600 } });
    const t0 = Date.now();
    await expect(m.send(msg)).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(5_000);
    sockets.forEach((s) => s.destroy());
    await new Promise((res) => server.close(res));
  });
});

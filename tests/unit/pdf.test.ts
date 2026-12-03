import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import jsQR from "jsqr";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { pdfMentions, readPdf, type PdfInfo } from "../helpers/pdf-text";
import { device, job, note, user, type JobSignature } from "@/db/schema";
import { cleanText, labelCustomerName, parseCopies } from "@/domain/documents";
import { labelGrid } from "@/domain/label-grid";
import { LONG_WORD, splitLongWord } from "@/pdf/fonts";
import { qrModules } from "@/pdf/qr";
import { renderLabels } from "@/pdf/labels";
import { renderReceipt } from "@/pdf/receipt";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { loadDocumentData } from "@/server/documents";
import { UserError } from "@/server/errors";
import { requirePublicBaseUrl } from "@/server/deps";
import { createJob, intakeInput } from "@/server/jobs";
import { NO_EMAIL, sendReceiptEmail } from "@/server/receipt-email";
import { updateSettings } from "@/server/settings";

const KEY = Buffer.alloc(32, 7).toString("base64");
const SECRET = "pin-4321";
const BASE = "https://crm.example.test";
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-pdf-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

type Dev = { serial: string; brand?: string; model?: string; capacity?: string };

function setup(
  opts: {
    customer?: Partial<CustomerInput>;
    workspace?: "rd" | "re";
    type?: string;
    devices?: Dev[];
    job?: Record<string, unknown>;
  } = {},
) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna Operatrice", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, {
    name: "Mario Rossi",
    phone: "+39 347 123 4567",
    email: "mario@example.com",
    address: "Via Garibaldi 1, Ferrara",
    ...opts.customer,
  });
  const { deps } = testDeps({ baseUrl: BASE });
  const type = opts.type ?? "hdd";
  const { job: j } = createJob(
    db,
    intakeInput.parse({
      workspace: opts.workspace ?? "rd",
      customerId: customer.id,
      devices: (opts.devices ?? [{ serial: "WD-AAA111", brand: "WD", model: "Blue", capacity: "1 TB" }]).map((d, i) => ({
        type,
        ...d,
        position: i + 1,
      })),
      symptoms: ["Rumori / ticchettii"],
      description: "Il disco è caduto e ora ticchetta: però è importante",
      accessories: "Alimentatore e cavo USB",
      visualCondition: "Graffi sul lato superiore",
      intakeMode: "banco",
      urgency: "priorita",
      ...((opts.workspace ?? "rd") === "rd" ? { secret: SECRET, destinationMedia: "Disco esterno del cliente" } : {}),
      ...opts.job,
    }),
    "u1",
    deps,
  );
  return { db, customer, job: j };
}

const getJob = (db: ReturnType<typeof createTestDb>, id: string) => db.select().from(job).where(eq(job.id, id)).get()!;

describe("pdfMentions (secret-absence helper)", () => {
  const info = (text: string): PdfInfo => ({
    text,
    flat: text.replace(/\s+/g, " "),
    pages: 1,
    pageTexts: [text],
    everything: "",
  });
  it("catches an occurrence wrapped across lines or split by spaces", () => {
    expect(pdfMentions(info("Password: pin-\n4321"), SECRET)).toBe(true);
    expect(pdfMentions(info("pin-43\n21 altro"), SECRET)).toBe(true);
    expect(pdfMentions(info("p i n - 4 3 2 1"), SECRET)).toBe(true);
    expect(pdfMentions(info("pin-\n4321"), "pin- 4321")).toBe(true);
  });
  it("catches the raw file / streams too, and stays quiet otherwise", () => {
    expect(pdfMentions({ ...info(""), everything: "(pin-4321) Tj" }, SECRET)).toBe(true);
    expect(pdfMentions(info("pin 1234 · 4321"), SECRET)).toBe(false);
  });
});

describe("labelGrid", () => {
  it("places labels on an A4 2×5 grid (99×55 mm, margins 6/11 mm)", () => {
    expect(labelGrid(1)[0]).toEqual({ page: 0, xMm: 6, yMm: 11 });
    expect(labelGrid(2)[1].xMm).toBe(105);
    expect(labelGrid(11)[10].page).toBe(1);
    const ten = labelGrid(10);
    expect(ten.map((p) => p.page)).toEqual(Array(10).fill(0));
    expect(ten[9]).toEqual({ page: 0, xMm: 105, yMm: 11 + 4 * 55 });
    expect(ten[9].yMm + 55).toBe(297 - 11);
    expect(labelGrid(11)[10]).toEqual({ page: 1, xMm: 6, yMm: 11 });
    expect(labelGrid(0)).toEqual([]);
  });
});

describe("document helpers", () => {
  it("parseCopies defaults to entrambe", () => {
    expect(parseCopies("cliente")).toBe("cliente");
    expect(parseCopies("laboratorio")).toBe("laboratorio");
    expect(parseCopies("entrambe")).toBe("entrambe");
    expect(parseCopies(null)).toBe("entrambe");
    expect(parseCopies("tutte")).toBe("entrambe");
  });

  it("labelCustomerName: first name + surname initial, company name truncated", () => {
    expect(labelCustomerName({ kind: "privato", name: "Mario Rossi", companyName: null })).toBe("Mario R.");
    expect(labelCustomerName({ kind: "privato", name: "  maria grazia de luca " , companyName: null })).toBe("maria D.");
    expect(labelCustomerName({ kind: "privato", name: "Cher", companyName: null })).toBe("Cher");
    expect(labelCustomerName({ kind: "azienda", name: "Luca Bianchi", companyName: "ACME S.r.l." })).toBe("ACME S.r.l.");
    const long = labelCustomerName({ kind: "azienda", name: "x", companyName: "Studio Associato Commercialisti Ferraresi Uniti S.r.l." });
    expect(long.length).toBeLessThanOrEqual(28);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("splitLongWord (react-pdf hyphenation callback)", () => {
  it("never hyphenates ordinary words; long runs (serials) get hyphen-less break points", () => {
    expect(splitLongWord("informativa")).toEqual(["informativa"]);
    expect(splitLongWord("WD-WCC4E1JXK7P3")).toEqual(["WD-WCC4E1JXK7P3"]);
    const long = "SN-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    expect(long.length).toBeGreaterThanOrEqual(LONG_WORD);
    const parts = splitLongWord(long) as { string: string; hyphen: null }[];
    expect(parts.map((p) => p.string).join("")).toBe(long);
    expect(parts.every((p) => p.hyphen === null && p.string.length <= 4)).toBe(true);
  });
});

/** Renders the module matrix like a printer would (4 px/module, 4-module quiet zone) and decodes it. */
function decodeQr(text: string): string | null {
  const m = qrModules(text);
  const scale = 4;
  const quiet = 4;
  const size = (m.length + 2 * quiet) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  m.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (!dark) return;
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < scale; x++) {
          const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }),
  );
  return jsQR(data, size, size)?.data ?? null;
}

describe("loadDocumentData + QR", () => {
  it("public stub URL and label URL decode from the QR modules", () => {
    const s = setup();
    const d = loadDocumentData(s.db, s.job.id, BASE)!;
    const j = getJob(s.db, s.job.id);
    expect(d.publicUrl).toBe(`${BASE}/s/${j.publicToken}`);
    expect(d.jobUrl).toBe(`${BASE}/pratiche/${j.id}`);
    expect(decodeQr(d.publicUrl)).toBe(d.publicUrl);
    expect(decodeQr(d.jobUrl)).toBe(d.jobUrl);
  });

  it("never carries the secret; conditions are rendered with the settings' days", () => {
    const s = setup();
    updateSettings(s.db, { custodyDays: 45, workCopyDays: 12 });
    const d = loadDocumentData(s.db, s.job.id, BASE)!;
    expect(JSON.stringify(d)).not.toContain(SECRET);
    expect(JSON.stringify(d)).not.toContain(getJob(s.db, s.job.id).secretEnc!);
    expect(d.conditions).toContain("entro 45 giorni");
    expect(d.conditions).toContain("dopo 12 giorni");
    expect(d.conditions).not.toContain("{{");
  });

  it("returns null for an unknown job", () => {
    const s = setup();
    expect(loadDocumentData(s.db, "nope", BASE)).toBeNull();
  });
});

describe("renderReceipt", () => {
  it("returns a PDF buffer", async () => {
    const s = setup();
    const buf = await renderReceipt(s.db, s.job.id, { copies: "entrambe", baseUrl: BASE });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("prints the job data, conditions, declaration and copy footers, never the password", async () => {
    const s = setup();
    const buf = await renderReceipt(s.db, s.job.id, { copies: "entrambe", baseUrl: BASE });
    const pdf = readPdf(buf);
    // positive controls: the extractor really reads the text (accents and € included)
    expect(pdf.flat).toContain(s.job.code);
    expect(pdf.flat).toContain("Ricevuta di presa in carico — Recupero dati");
    expect(pdf.flat).toContain("Mario Rossi");
    expect(pdf.flat).toContain("Il disco è caduto e ora ticchetta: però è importante");
    expect(pdf.flat).toContain("Alimentatore e cavo USB");
    expect(pdf.flat).toContain("Graffi sul lato superiore");
    expect(pdf.flat).toContain("Priorità");
    expect(pdf.flat).toContain("Banco");
    expect(pdf.flat).toContain("WD-AAA111");
    expect(pdf.flat).toContain("02211980384"); // company VAT
    expect(pdf.flat).toContain("BOZZA — testo da far verificare a un legale");
    expect(pdf.flat).toContain("entro 90 giorni");
    expect(pdf.flat).not.toContain("{{");
    expect(pdf.flat).toContain("Dichiaro di aver letto e accettato le condizioni e l'informativa privacy");
    expect(pdf.flat).toContain("Firma del cliente");
    expect(pdf.flat).toContain("Firma per Dataflow");
    expect(pdf.flat).toContain("Copia cliente");
    expect(pdf.flat).toContain("Copia laboratorio");
    expect(pdf.flat).toContain("Segui lo stato della tua pratica");
    // the secret, in clear or encrypted, appears nowhere in the file (streams inflated)
    expect(pdfMentions(pdf, SECRET)).toBe(false);
    expect(pdf.everything).not.toContain(getJob(s.db, s.job.id).secretEnc!);
  });

  it("copies: cliente has the stub, laboratorio does not; entrambe = both", async () => {
    const s = setup();
    const cliente = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    const lab = readPdf(await renderReceipt(s.db, s.job.id, { copies: "laboratorio", baseUrl: BASE }));
    const both = readPdf(await renderReceipt(s.db, s.job.id, { copies: "entrambe", baseUrl: BASE }));
    expect(cliente.flat).toContain("Copia cliente");
    expect(cliente.flat).not.toContain("Copia laboratorio");
    expect(cliente.flat).toContain("Segui lo stato della tua pratica");
    expect(lab.flat).toContain("Copia laboratorio");
    expect(lab.flat).not.toContain("Copia cliente");
    expect(lab.flat).not.toContain("Segui lo stato della tua pratica");
    expect(both.pages).toBe(cliente.pages + lab.pages);
    expect(cliente.pages).toBe(1); // a single-device job fits on one A4 page per copy
  });

  it("devices: Disco N di M for NAS, DF- code explained, printed serial only when different", async () => {
    const s = setup({
      type: "nas",
      devices: [
        { serial: "NAS-D1", brand: "Seagate", model: "IronWolf", capacity: "4 TB" },
        { serial: "0000", brand: "Seagate", model: "IronWolf", capacity: "4 TB" },
        { serial: "NAS-D3", brand: "Seagate", model: "IronWolf", capacity: "4 TB" },
      ],
    });
    const devs = loadDocumentData(s.db, s.job.id, BASE)!.devices;
    const gen = devs.find((d) => d.serialGenerated)!;
    s.db.update(device).set({ printedSerial: "SEAGATE-DUP" }).where(eq(device.serial, gen.serial)).run();
    s.db.update(device).set({ printedSerial: "NAS-D1" }).where(eq(device.serial, "NAS-D1")).run(); // same → hidden
    const pdf = readPdf(await renderReceipt(s.db, s.job.id, { copies: "laboratorio", baseUrl: BASE }));
    // identical disks: one descriptive line, then a compact grid "Disco N: <identificativo>"
    expect(pdf.flat).toContain("NAS · Seagate IronWolf · 4 TB · 3 dischi");
    expect(pdf.flat.split("Seagate IronWolf").length - 1).toBe(1);
    expect(pdf.flat).toContain("Disco 1: NAS-D1");
    expect(pdf.flat).toContain("Disco 3: NAS-D3");
    expect(pdf.flat).toMatch(/Disco 2: DF-\d{6}/);
    expect(pdf.flat).toContain("Codice assegnato da Dataflow");
    expect(pdf.flat).toContain("Seriale letto: SEAGATE-DUP");
    expect(pdf.flat).not.toContain("Seriale letto: NAS-D1");
  });

  it("signature: on-screen image with name and date, otherwise blank lines", async () => {
    const s = setup();
    // 1×1 transparent PNG
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const sig: JobSignature = { mode: "schermo", name: "Mario Rossi", dataUrl: png, signedAt: new Date("2026-12-02T09:30:00Z").getTime() };
    s.db.update(job).set({ signature: sig }).where(eq(job.id, s.job.id)).run();
    const buf = await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE });
    const pdf = readPdf(buf);
    expect(pdf.flat).toContain("Firmato sullo schermo da Mario Rossi il 02/12/2026 alle 10:30");
    expect(pdf.everything).toMatch(/\/Subtype \/Image/);
    expect(pdf.flat).toContain("Firma per Dataflow");
  });

  it("RE workspace title and conditions; company customer", async () => {
    const s = setup({
      workspace: "re",
      type: "console",
      devices: [{ serial: "CONS-1", brand: "Sony", model: "PS5" }],
      customer: { kind: "azienda", companyName: "ACME S.r.l.", taxCode: "01234567890" },
    });
    const pdf = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(pdf.flat).toContain("Ricevuta di presa in carico — Riparazioni");
    expect(pdf.flat).toContain("RIPARAZIONE ELETTRONICA");
    expect(pdf.flat).toContain("ACME S.r.l.");
    expect(pdf.flat).toContain("01234567890");
  });

  it("throws for an unknown job", async () => {
    const s = setup();
    await expect(renderReceipt(s.db, "nope", { copies: "entrambe", baseUrl: BASE })).rejects.toThrow(UserError);
  });
});

const RAID8: Dev[] = Array.from({ length: 8 }, (_, i) => ({
  serial: `ZL${i}ABCD`,
  brand: "Seagate",
  model: "IronWolf ST4000VN008",
  capacity: "4 TB",
}));

describe("receipt fits on one A4 per copy for multi-disk jobs", () => {
  it("8-disk RAID: exactly one page per copy", async () => {
    const s = setup({
      type: "raid",
      devices: RAID8,
      job: { description: "RAID 5 degradato, due dischi in errore dopo un blackout.", accessories: "Controller", visualCondition: "Buone" },
    });
    const cliente = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    const lab = readPdf(await renderReceipt(s.db, s.job.id, { copies: "laboratorio", baseUrl: BASE }));
    expect(cliente.pages).toBe(1);
    expect(lab.pages).toBe(1);
    expect(cliente.flat).toContain("8 dischi");
    for (let n = 1; n <= 8; n++) expect(cliente.flat).toContain(`Disco ${n}: ZL${n - 1}ABCD`);
    expect(cliente.flat).toContain("Segui lo stato della tua pratica");
  });

  it("4-disk NAS with every field filled and an on-screen signature: one page", async () => {
    const s = setup({
      type: "nas",
      customer: {
        kind: "azienda",
        name: "Luca Bianchi",
        companyName: "Studio Tecnico Bianchi & Associati S.r.l.",
        taxCode: "01234567890",
        address: "Via Bologna 120, 44122 Ferrara (FE)",
        email: "amministrazione@studiobianchi.it",
      },
      devices: [1, 2, 3, 4].map((i) => ({ serial: i === 3 ? "0000" : `ZA1${i}B7QK`, brand: "Seagate", model: "IronWolf ST4000VN008", capacity: "4 TB" })),
      job: {
        symptoms: ["Volume degradato", "Ricostruzione fallita"],
        description:
          "NAS Synology DS918+ in RAID 5: dopo la sostituzione di un disco la ricostruzione si è interrotta e il volume risulta non accessibile. Il cliente ha già provato a riavviare due volte.",
        priorityData: "Cartella condivisa Contabilità 2020-2026 e archivio PEC",
        destinationMedia: "Disco esterno USB da 8 TB fornito dal cliente",
        accessories: "Solo i quattro dischi, numerati a pennarello",
        visualCondition: "Etichette integre, nessun segno di urti",
        intakeMode: "corriere",
        tracking: "BRT 0123456789",
        urgency: "emergenza",
      },
    });
    const gen = loadDocumentData(s.db, s.job.id, BASE)!.devices.find((d) => d.serialGenerated)!;
    s.db.update(device).set({ printedSerial: "ZA12B7QK" }).where(eq(device.serial, gen.serial)).run();
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    s.db.update(job).set({ signature: { mode: "schermo", name: "Luca Bianchi", dataUrl: png, signedAt: Date.parse("2026-12-02T09:20:00Z") } }).where(eq(job.id, s.job.id)).run();
    for (const copies of ["cliente", "laboratorio"] as const) {
      expect(readPdf(await renderReceipt(s.db, s.job.id, { copies, baseUrl: BASE })).pages).toBe(1);
    }
  });

  it("when a copy must overflow, declaration, signatures and stub stay together on the last page", async () => {
    const s = setup({
      type: "raid",
      devices: Array.from({ length: 12 }, (_, i) => ({ serial: `ZL2${i}ABCDEFGHIJKL${i}`, brand: "Seagate", model: `Exos X18 variante ${i}`, capacity: "18 TB" })),
      job: { description: "Lorem ipsum dolor sit amet ".repeat(120) },
    });
    const pdf = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(pdf.pages).toBeGreaterThan(1);
    const last = pdf.pageTexts[pdf.pages - 1].replace(/\s+/g, " ");
    expect(last).toContain(DECLARATION_START);
    expect(last).toContain("Firma del cliente");
    expect(last).toContain("Firma per Dataflow");
    expect(last).toContain("Segui lo stato della tua pratica");
    for (const earlier of pdf.pageTexts.slice(0, -1)) {
      expect(earlier).not.toContain("Segui lo stato della tua pratica");
      expect(earlier).not.toContain("Firma per Dataflow");
    }
  });
});

const DECLARATION_START = "Dichiaro di aver letto e accettato";

describe("text normalization and unsupported characters", () => {
  it("cleanText: NFC, tabs, controls, bidi and zero-width characters, whitespace", () => {
    expect(cleanText("Cafe\u0301\tok")).toBe("Café ok");
    expect(cleanText("a\u0000b\u0007c\u202Ed\u2066e\u200Bf\uFEFFg")).toBe("abcdefg");
    expect(cleanText("  uno   due \n tre  ")).toBe("uno due tre");
    expect(cleanText("riga 1  \r\n\n\n\nriga\t2", true)).toBe("riga 1\n\nriga 2");
    expect(cleanText("   ")).toBeNull();
    expect(cleanText(null)).toBeNull();
  });

  it("emoji, CJK, Arabic, tabs, RTL override and controls print as visible text, in order, same page count", async () => {
    const plain = setup();
    const baseline = readPdf(await renderReceipt(plain.db, plain.job.id, { copies: "cliente", baseUrl: BASE })).pages;
    const s = setup({
      customer: { name: "王小明 Ωmega Łódź" },
      devices: [{ serial: "ABC123", brand: "WD 😀", model: "Blue\u200B\u0007\u202Etxet", capacity: "1 TB" }],
      // U+0000 included: the database layer drops C0 controls before binding (src/db/sanitize.ts)
      job: { description: "Prima\tparte 😀 漢字 مر \u202Etxet\u0007\u0000\u001F fine <b>x</b>" },
    });
    const d = loadDocumentData(s.db, s.job.id, BASE)!;
    expect(d.customer.name).toBe("??? Ωmega Łódź");
    expect(d.job.description).toBe("Prima parte ? ?? ?? txet fine <b>x</b>");
    expect(d.devices[0].model).toBe("Bluetxet");
    expect(d.devices[0].brand).toBe("WD ?");
    const pdf = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(pdf.pages).toBe(baseline);
    const desc = pdf.flat.indexOf("Prima parte ? ?? ?? txet fine <b>x</b>");
    const acc = pdf.flat.indexOf("Alimentatore e cavo USB");
    const cond = pdf.flat.indexOf("Condizioni di servizio".toUpperCase());
    expect(desc).toBeGreaterThan(-1);
    expect(acc).toBeGreaterThan(desc);
    expect(cond).toBeGreaterThan(acc);
    // the Greek letter is laid out as its own script run (separate text object): compare without spaces
    expect(pdf.flat.replace(/\s/g, "")).toContain("???ΩmegaŁódź");
    expect(pdf.flat).toContain("WD ? Bluetxet");
    expect(pdf.text).not.toContain("\uFFFD"); // every glyph maps back to a character
  });
});

describe("declaration date", () => {
  it("is the signature date when signed, otherwise the print date (Europe/Rome)", async () => {
    const s = setup();
    const unsigned = readPdf(await renderReceipt(s.db, s.job.id, { copies: "laboratorio", baseUrl: BASE, now: new Date("2026-12-05T23:30:00Z") }));
    expect(unsigned.flat).toContain("Data: 06/12/2026");
    s.db.update(job).set({ signature: { mode: "carta", signedAt: Date.parse("2026-12-03T10:00:00Z") } }).where(eq(job.id, s.job.id)).run();
    const signed = readPdf(await renderReceipt(s.db, s.job.id, { copies: "laboratorio", baseUrl: BASE, now: new Date("2026-12-05T10:00:00Z") }));
    expect(signed.flat).toContain("Data: 03/12/2026");
  });
});

describe("public base URL for printed QR codes", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("production without PUBLIC_BASE_URL fails loudly; dev falls back to localhost", () => {
    expect(() => requirePublicBaseUrl({ NODE_ENV: "production" })).toThrow(/PUBLIC_BASE_URL/);
    expect(requirePublicBaseUrl({ NODE_ENV: "production", PUBLIC_BASE_URL: "https://crm.example.it/" })).toBe("https://crm.example.it");
    expect(requirePublicBaseUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
    expect(requirePublicBaseUrl({})).toBe("http://localhost:3000");
  });

  it("renderReceipt / renderLabels refuse to print a QR without it in production", async () => {
    const s = setup();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIC_BASE_URL", "");
    await expect(renderReceipt(s.db, s.job.id, { copies: "cliente" })).rejects.toThrow(/PUBLIC_BASE_URL/);
    await expect(renderLabels(s.db, s.job.id)).rejects.toThrow(/PUBLIC_BASE_URL/);
  });
});

describe("renderLabels", () => {
  it("one cut-out label per device (3 disks) on one A4 page", async () => {
    const s = setup({
      type: "nas",
      devices: [{ serial: "NAS-L1" }, { serial: "0000" }, { serial: "NAS-L3" }],
    });
    const buf = await renderLabels(s.db, s.job.id, { baseUrl: BASE });
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    const pdf = readPdf(buf);
    expect(pdf.pages).toBe(1);
    expect(pdf.text.split(s.job.code).length - 1).toBe(3);
    expect(pdf.flat).toContain("NAS-L1");
    expect(pdf.flat).toContain("NAS-L3");
    expect(pdf.flat).toMatch(/DF-\d{6}/);
    expect(pdf.flat).toContain("Disco 2 di 3");
    expect(pdf.flat).toContain("Mario R.");
    expect(pdf.flat).toContain("02/12/2026");
    expect(pdf.flat).not.toContain("Rossi");
    expect(pdf.flat).not.toContain("347");
    expect(pdf.flat).not.toContain("mario@example.com");
    expect(pdfMentions(pdf, SECRET)).toBe(false);
  });

  it("extreme text is cut with an ellipsis instead of overflowing the card", async () => {
    const s = setup({
      customer: { kind: "azienda", companyName: "Studio Associato Commercialisti e Revisori Contabili Ferraresi Uniti S.r.l." },
      devices: [{ serial: "LONG-1", brand: "Seagate", model: "Exos X18 Enterprise Helium Hard Drive ".repeat(8) }],
    });
    updateSettings(s.db, { company: { name: "Dataflow Laboratorio Recupero Dati e Riparazioni Elettroniche di Ferrara" } });
    const pdf = readPdf(await renderLabels(s.db, s.job.id, { baseUrl: BASE }));
    expect(pdf.pages).toBe(1);
    // the model (8 × "…Helium…") is capped at 2 lines and the header at 1, each ending in "…"
    expect(pdf.flat.split("Helium").length - 1).toBeLessThanOrEqual(3);
    expect(pdf.flat).not.toContain("DI FERRARA"); // header is uppercase
    expect(pdf.flat.split("…").length - 1).toBeGreaterThanOrEqual(3);
    expect(pdf.flat).toContain(s.job.code);
    expect(pdf.flat).toContain("02/12/2026");
  });

  it("11 devices spill onto a second page", async () => {
    const s = setup({ type: "raid", devices: Array.from({ length: 11 }, (_, i) => ({ serial: `RAID-${i + 1}` })) });
    expect(readPdf(await renderLabels(s.db, s.job.id, { baseUrl: BASE })).pages).toBe(2);
  });
});

describe("sendReceiptEmail", () => {
  it("emails the customer copy as <code>-ricevuta.pdf and notes it in the timeline", async () => {
    const s = setup();
    const { deps, sent } = testDeps({ baseUrl: BASE });
    const r = await sendReceiptEmail(s.db, { jobId: s.job.id, byUserId: "u1" }, deps);
    expect(r.email).toBe("mario@example.com");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mario@example.com");
    expect(sent[0].subject).toContain(s.job.code);
    expect(sent[0].text).toContain(`${BASE}/s/`);
    expect(sent[0].attachments).toHaveLength(1);
    const att = sent[0].attachments![0];
    expect(att.filename).toBe(`${s.job.code}-ricevuta.pdf`);
    const pdf = readPdf(att.content);
    expect(pdf.flat).toContain("Copia cliente");
    expect(pdf.flat).not.toContain("Copia laboratorio");
    expect(pdfMentions(pdf, SECRET)).toBe(false);
    const notes = s.db.select().from(note).where(eq(note.jobId, s.job.id)).all();
    expect(notes.map((n) => n.body)).toEqual(["Ricevuta inviata via email a mario@example.com"]);
    expect(notes[0].authorId).toBe("u1");
  });

  it("refuses when the customer has no email", async () => {
    const s = setup({ customer: { email: "" } });
    const { deps, sent } = testDeps({ baseUrl: BASE });
    await expect(sendReceiptEmail(s.db, { jobId: s.job.id, byUserId: "u1" }, deps)).rejects.toThrow(NO_EMAIL);
    expect(sent).toHaveLength(0);
  });

  it("a mailer failure becomes an Italian UserError and records no note", async () => {
    const s = setup();
    const { deps } = testDeps({
      baseUrl: BASE,
      mailer: {
        async send() {
          throw new Error("ECONNREFUSED");
        },
      },
    });
    const p = sendReceiptEmail(s.db, { jobId: s.job.id, byUserId: "u1" }, deps);
    await expect(p).rejects.toBeInstanceOf(UserError);
    await expect(p).rejects.toThrow(/non riuscit/);
    expect(s.db.select().from(note).where(eq(note.jobId, s.job.id)).all()).toHaveLength(0);
  });
});

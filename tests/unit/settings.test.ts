import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { getSettings, updateSettings } from "@/server/settings";
import { STATUSES } from "@/domain/status";

describe("settings", () => {
  it("returns defaults on an empty db", () => {
    const s = getSettings(createTestDb());
    expect(s.company.vat).toBe("02211980384");
    expect(s.staleDays).toBe(7);
    expect(s.custodyDays).toBe(90);
    expect(s.workCopyDays).toBe(30);
  });

  it("deep-merges a patch without touching other fields", () => {
    const db = createTestDb();
    const s = updateSettings(db, { company: { phone: "x" } });
    expect(s.company.phone).toBe("x");
    expect(s.company.vat).toBe("02211980384");
    const again = getSettings(db);
    expect(again.company.phone).toBe("x");
    expect(again.company.vat).toBe("02211980384");
    updateSettings(db, { company: { name: "Y" } });
    expect(getSettings(db).company.phone).toBe("x");
  });

  it("merges nested templates and replaces primitives", () => {
    const db = createTestDb();
    const s = updateSettings(db, { templates: { pronto: { subject: "S" } }, staleDays: 3 });
    expect(s.templates.pronto.subject).toBe("S");
    expect(s.templates.pronto.body.length).toBeGreaterThan(0);
    expect(s.staleDays).toBe(3);
  });

  it("rejects invalid input", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { staleDays: -1 })).toThrow();
    expect(() => updateSettings(db, { staleDays: 1.5 })).toThrow();
    expect(() => updateSettings(db, { company: { phone: 5 as unknown as string } })).toThrow();
    expect(() => updateSettings(db, { bogus: 1 } as never)).toThrow();
    expect(getSettings(db).staleDays).toBe(7);
  });

  it("has a non-empty template for every status", () => {
    const { templates } = getSettings(createTestDb());
    for (const { key } of STATUSES) {
      const t = templates[key];
      expect(t.subject.length).toBeGreaterThan(0);
      expect(t.body.length).toBeGreaterThan(0);
      expect(t.whatsapp.length).toBeGreaterThan(0);
    }
    expect(templates.approvato.emailEnabled).toBe(false);
    expect(templates.pronto.emailEnabled).toBe(true);
  });

  it("quote template has importo and link", () => {
    const { quoteTemplate, templates } = getSettings(createTestDb());
    expect(quoteTemplate.body).toContain("{{importo}}");
    expect(quoteTemplate.body).toContain("{{link}}");
    expect(templates.preventivo_inviato.body).toContain("{{importo}}");
    expect(templates.preventivo_inviato.body).toContain("{{link}}");
  });

  it("draft conditions start with BOZZA and use duration placeholders", () => {
    const { conditions } = getSettings(createTestDb());
    for (const c of [conditions.rd, conditions.re]) {
      expect(c.split("\n")[0]).toBe("BOZZA — testo da far verificare a un legale");
      expect(c).toContain("{{custodyDays}}");
    }
    expect(conditions.rd).toContain("{{workCopyDays}}");
    expect(conditions.rd).toContain("BOZZA");
  });
});

import { describe, expect, it } from "vitest";
import { customer } from "@/db/schema";
import { stripControls } from "@/db/sanitize";
import { createCustomer, findCustomers } from "@/server/customers";
import { createTestDb } from "../helpers/db";

describe("stripControls", () => {
  it("removes NUL and the other C0 controls and DEL, keeps tab and line breaks", () => {
    expect(stripControls("a\u0000b")).toBe("ab");
    expect(stripControls("x\u0001\u0007\u0008\u000B\u000C\u000E\u001B\u001F\u007Fy")).toBe("xy");
    expect(stripControls("riga 1\r\nriga\t2\n")).toBe("riga 1\r\nriga\t2\n");
    expect(stripControls("Łódź 😀 漢字 \u200B\u202E")).toBe("Łódź 😀 漢字 \u200B\u202E"); // not C0: left to the domain cleaners
  });
  it("is stateless (no lastIndex carried between calls)", () => {
    for (let i = 0; i < 3; i++) expect(stripControls("a\u0000b")).toBe("ab");
  });
});

describe("database choke point", () => {
  // Same result on every Node version: Node 22's node:sqlite would truncate at the NUL ("Prima"),
  // newer ones would store it; the bound value is cleaned before either can happen.
  it("stores user text without controls, whatever the Node version", () => {
    const db = createTestDb();
    const c = createCustomer(db, { kind: "privato", name: "Mario Rossi", phone: "347 1234567", notes: "Prima\u0000 dopo\u0007 fine\nriga 2" });
    expect(c.notes).toBe("Prima dopo fine\nriga 2");
    expect(db.select({ notes: customer.notes }).from(customer).get()!.notes).toBe("Prima dopo fine\nriga 2");
  });
  it("cleans query parameters too: a pasted NUL still finds the customer", () => {
    const db = createTestDb();
    createCustomer(db, { kind: "privato", name: "Giulia Verdi", email: "giulia@example.com" });
    expect(findCustomers(db, "Giu\u0000lia").map((c) => c.name)).toEqual(["Giulia Verdi"]);
  });
});

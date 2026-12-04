import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import type { Db } from "@/db/client";
import { getSettings } from "@/server/settings";
import { getShippingCredentials } from "@/server/shipping-settings";

/**
 * The settings actions with the session mocked: `requireAdmin` throws like `forbidden()` (403) for
 * an operator. Real services on an in-memory db and the Paccofacile fake.
 */
const state = vi.hoisted(() => ({ db: null as unknown as Db, role: "admin" as "admin" | "user" }));
const FORBIDDEN = "NEXT_HTTP_ERROR_FALLBACK;403";

vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(async () => ({ id: "u1", name: "Anna", email: "a@x.it", role: state.role })),
  requireAdmin: vi.fn(async () => {
    if (state.role !== "admin") throw new Error(FORBIDDEN);
    return { id: "u1", name: "Anna", email: "a@x.it", role: "admin" };
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: {} } }));
vi.mock("@/db/client", async (orig) => ({ ...(await orig<typeof import("@/db/client")>()), getDb: () => state.db }));
vi.mock("@/server/deps", async (orig) => ({ ...(await orig<typeof import("@/server/deps")>()), getDeps: () => testDeps().deps }));

const TOKEN = "TOKEN-SECRET-abcdef-3f9a";
const API_KEY = "APIKEY-SECRET-123456-77c2";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

beforeEach(() => {
  state.db = createTestDb();
  state.role = "admin";
});

describe("Impostazioni › Spedizioni actions", () => {
  it("saveShippingAction returns the safe view, never the secrets", async () => {
    const { saveShippingAction } = await import("@/app/(app)/impostazioni/actions");
    const shipping = getSettings(state.db).shipping;
    const r = await saveShippingAction({ shipping, secrets: { accountNumber: "102938", token: TOKEN, apiKey: API_KEY } });
    expect(r).toEqual({ ok: true, secrets: { accountNumber: "102938", tokenLast4: "3f9a", apiKeyLast4: "77c2", configured: true } });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(JSON.stringify(r)).not.toContain(API_KEY);
    expect(getShippingCredentials(state.db)?.token).toBe(TOKEN);
  });

  it("a validation error comes back as an Italian message with the field path", async () => {
    const { saveShippingAction } = await import("@/app/(app)/impostazioni/actions");
    const shipping = getSettings(state.db).shipping;
    const r = await saveShippingAction({ shipping: { ...shipping, lab: { ...shipping.lab, province: "Atlantide" } } });
    expect(r).toMatchObject({ ok: false, error: "Scrivi la sigla della provincia, es. FE.", path: "shipping.lab.province" });
    const live = await saveShippingAction({ shipping: { ...shipping, environment: "live" } });
    expect(live).toMatchObject({ ok: false, error: "Scegli documento d'acquisto e frequenza prima di passare a Reale." });
  });

  it("verify and carriers answer from the fake, without secrets", async () => {
    const { shippingCarriersAction, verifyShippingAction } = await import("@/app/(app)/impostazioni/actions");
    expect(await verifyShippingAction()).toMatchObject({ ok: true, accountName: "Dataflow (prova)", creditCents: 5000 });
    const carriers = await shippingCarriersAction();
    expect(carriers.ok && carriers.carriers.length).toBeGreaterThan(0);
  });

  it("an operator (not admin) is refused with 403 and nothing is written", async () => {
    const { saveShippingAction, shippingCarriersAction, verifyShippingAction } = await import("@/app/(app)/impostazioni/actions");
    state.role = "user";
    const shipping = getSettings(state.db).shipping;
    await expect(saveShippingAction({ shipping, secrets: { accountNumber: "1", token: TOKEN, apiKey: API_KEY } })).rejects.toThrow(FORBIDDEN);
    await expect(verifyShippingAction()).rejects.toThrow(FORBIDDEN);
    await expect(shippingCarriersAction()).rejects.toThrow(FORBIDDEN);
    expect(getShippingCredentials(state.db)).toBeNull();
  });

  it("the credit is readable by any operator (shipment sheet and list)", async () => {
    const { readCreditAction } = await import("@/app/(app)/spedizioni/actions");
    state.role = "user";
    expect(await readCreditAction({ fresh: true })).toEqual({ ok: true, creditCents: 5000, environment: "sandbox" });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { pushSubscription, user } from "@/db/schema";
import { getNotificationPrefs, updateNotificationPrefs } from "@/server/profile";
import {
  deletePushSubscription,
  pushResultForStatus,
  pushSubscriptionInput,
  savePushSubscription,
  sendPush,
  vapidConfig,
} from "@/server/push";
import { createTestDb } from "../helpers/db";

let db: Db;
const now = new Date("2026-12-02T09:00:00Z");

beforeEach(() => {
  db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  db.insert(user).values({ id: "u2", name: "Bruno", email: "bruno@x.it", role: "user" }).run();
});

const sub = (endpoint = "https://fcm.googleapis.com/fcm/send/abc") => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

describe("pushResultForStatus", () => {
  it.each([
    [201, "ok"],
    [200, "ok"],
    [404, "gone"],
    [410, "gone"],
    [400, "error"],
    [413, "error"],
    [429, "error"],
    [500, "error"],
    [undefined, "error"],
  ] as const)("%s → %s", (code, expected) => expect(pushResultForStatus(code)).toBe(expected));
});

describe("vapidConfig", () => {
  const keys = { VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" };
  it("is null without both keys (push disabled)", () => {
    expect(vapidConfig({}, "info@x.it")).toBeNull();
    expect(vapidConfig({ VAPID_PUBLIC_KEY: "pub" }, "info@x.it")).toBeNull();
    expect(vapidConfig({ VAPID_PRIVATE_KEY: "priv" }, "info@x.it")).toBeNull();
  });
  it("uses mailto: + the company email as subject", () => {
    expect(vapidConfig(keys, "info@data-flow.pro")).toEqual({
      subject: "mailto:info@data-flow.pro",
      publicKey: "pub",
      privateKey: "priv",
    });
  });
  it("falls back to NEXT_PUBLIC_VAPID_PUBLIC_KEY for the public key", () => {
    expect(vapidConfig({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub2", VAPID_PRIVATE_KEY: "priv" }, "a@b.it")?.publicKey).toBe("pub2");
  });
  it("is null when the company email is missing (no valid subject)", () => {
    expect(vapidConfig(keys, " ")).toBeNull();
  });
});

describe("sendPush", () => {
  it("returns 'error' with one log line when VAPID keys are missing", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await sendPush(
      { endpoint: "https://push.example/a", p256dh: "p", auth: "a" },
      { title: "t", body: "b", url: "/" },
      { env: {}, companyEmail: "info@x.it" },
    );
    expect(r).toBe("error");
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe("pushSubscriptionInput", () => {
  it("accepts a browser PushSubscription JSON", () => {
    expect(pushSubscriptionInput.safeParse(sub()).success).toBe(true);
  });
  it.each([
    ["http endpoint", { ...sub("http://push.example/a") }],
    ["not a url", { ...sub("nope") }],
    ["too long endpoint", { ...sub(`https://push.example/${"a".repeat(2100)}`) }],
    ["missing keys", { endpoint: "https://push.example/a" }],
    ["missing auth", { endpoint: "https://push.example/a", keys: { p256dh: "x".repeat(20) } }],
    ["huge key", { endpoint: "https://push.example/a", keys: { p256dh: "x".repeat(500), auth: "abc" } }],
    ["non base64url key", { endpoint: "https://push.example/a", keys: { p256dh: "<script>", auth: "abc" } }],
  ])("rejects %s", (_name, value) => expect(pushSubscriptionInput.safeParse(value).success).toBe(false));
});

describe("savePushSubscription / deletePushSubscription", () => {
  it("upserts by endpoint and updates the keys", () => {
    savePushSubscription(db, "u1", sub(), now);
    savePushSubscription(db, "u1", { ...sub(), keys: { p256dh: "NEWKEY", auth: "NEWAUTH" } }, now);
    const rows = db.select().from(pushSubscription).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", p256dh: "NEWKEY", auth: "NEWAUTH" });
  });

  it("reassigns an endpoint to the current user (shared device)", () => {
    savePushSubscription(db, "u1", sub(), now);
    savePushSubscription(db, "u2", sub(), now);
    const rows = db.select().from(pushSubscription).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe("u2");
  });

  it("deletes only the caller's own subscription", () => {
    savePushSubscription(db, "u1", sub(), now);
    expect(deletePushSubscription(db, "u2", sub().endpoint)).toBe(0);
    expect(db.select().from(pushSubscription).all()).toHaveLength(1);
    expect(deletePushSubscription(db, "u1", sub().endpoint)).toBe(1);
    expect(db.select().from(pushSubscription).all()).toHaveLength(0);
  });
});

describe("notification preferences", () => {
  it("default to both on and can be changed one at a time", () => {
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: true, notifyEmail: true });
    updateNotificationPrefs(db, "u1", { notifyEmail: false });
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: true, notifyEmail: false });
    updateNotificationPrefs(db, "u1", { notifyPush: false });
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: false, notifyEmail: false });
    expect(getNotificationPrefs(db, "u2")).toEqual({ notifyPush: true, notifyEmail: true });
  });
});

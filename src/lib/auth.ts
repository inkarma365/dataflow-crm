import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db/client";
import { createAuth } from "./auth-core";

const g = globalThis as { __crmAuth?: ReturnType<typeof makeAuth> };

function makeAuth() {
  return createAuth(getDb(), [nextCookies()]);
}

// Singleton on globalThis (HMR / separate bundles share one instance).
export const auth = (g.__crmAuth ??= makeAuth());

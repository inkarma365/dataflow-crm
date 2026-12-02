import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { admin } from "better-auth/plugins";
// Explicit .ts extensions: this module is also loaded by scripts/create-user.ts
// under `node --experimental-strip-types`, which has no alias/extension resolution.
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { CLIENT_IP_HEADER } from "./client-ip.ts";

/** Builds the Better Auth instance. `extraPlugins` go last (e.g. nextCookies). */
export function createAuth(db: Db, extraPlugins: BetterAuthPlugin[] = []) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    // Built-in rate limiting stays on; only the e2e suite (many fast logins) turns it off.
    ...(process.env.AUTH_RATE_LIMIT_DISABLED === "1" && {
      rateLimit: { enabled: false },
    }),
    // Rate-limit keys and session IPs come from the header our nginx sets (same rule as clientIp):
    // the default x-forwarded-for is client-controlled behind a proxy that appends to it.
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    emailAndPassword: { enabled: true, disableSignUp: true },
    user: {
      additionalFields: {
        notifyPush: { type: "boolean", defaultValue: true, input: true },
        notifyEmail: { type: "boolean", defaultValue: true, input: true },
        icalToken: { type: "string", required: false, input: false },
      },
    },
    plugins: [admin({ defaultRole: "user" }), ...extraPlugins],
  });
}

export type Auth = ReturnType<typeof createAuth>;

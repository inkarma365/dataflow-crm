import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { admin } from "better-auth/plugins";
// Explicit .ts extensions: this module is also loaded by scripts/create-user.ts
// under `node --experimental-strip-types`, which has no alias/extension resolution.
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";

/** Builds the Better Auth instance. `extraPlugins` go last (e.g. nextCookies). */
export function createAuth(db: Db, extraPlugins: BetterAuthPlugin[] = []) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    // Built-in rate limiting stays on; only the e2e suite (many fast logins) turns it off.
    ...(process.env.AUTH_RATE_LIMIT_DISABLED === "1" && {
      rateLimit: { enabled: false },
    }),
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

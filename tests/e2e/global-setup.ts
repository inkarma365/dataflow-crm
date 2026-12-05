import { execFileSync } from "node:child_process";
import path from "node:path";

export const E2E_DATA_DIR = ".e2e-data";

export type SeedUser = { email: string; name: string; password: string; role: "admin" | "user" };

/** Users created before the e2e run. Extend this list to add more. */
export const SEED_USERS: SeedUser[] = [
  { email: "admin@test.local", name: "Admin Test", password: "Test-Password-1", role: "admin" },
  { email: "operatore@test.local", name: "Operatore Test", password: "Test-Password-1", role: "user" },
];

/** Seeds users into the DB; the data dir is wiped by wipe-data.mjs before the server starts. */
export default function globalSetup() {
  const dataDir = path.resolve(process.cwd(), E2E_DATA_DIR);
  for (const u of SEED_USERS) {
    execFileSync(
      process.execPath,
      [
        "--no-warnings",
        "scripts/create-user.ts",
        "--email", u.email,
        "--name", u.name,
        "--password", u.password,
        "--role", u.role,
      ],
      {
        stdio: "inherit",
        env: { ...process.env, DATA_DIR: dataDir, BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000", BETTER_AUTH_URL: `http://localhost:${process.env.E2E_PORT || 3100}` },
      },
    );
  }
}

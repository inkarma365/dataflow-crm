// Checks the server's .env in the current folder (the app folder): names and problems only, never
// values. Exit 1 on errors. scripts/deploy.sh bundles it (scripts/check-env.mjs in the release) and
// runs it on the server before every deploy; by hand: cd <app> && node scripts/check-env.mjs
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { deployEnvReport } from "../src/lib/deploy-env.ts";

const appDir = process.cwd();
const envFile = path.join(appDir, ".env");
let envMode: number | null = null;
let fileEnv: Record<string, string | undefined> = {};
try {
  envMode = statSync(envFile).mode;
  fileEnv = parseEnv(readFileSync(envFile, "utf8"));
} catch {
  envMode = null;
}

// as at run time: Next loads .env, variables already in the process environment win
const { errors, warnings } = deployEnvReport({ ...fileEnv, ...pickSet(process.env) }, { appDir, envMode });
for (const w of warnings) console.log(`[env] attenzione: ${w}`);
for (const e of errors) console.log(`[env] ERRORE: ${e}`);
if (errors.length > 0) {
  console.log(`[env] ${errors.length} errori in ${envFile}: deploy annullato.`);
  process.exit(1);
}
console.log(`[env] ok (${warnings.length} avvisi)`);

/** Only the variables the CRM reads, so the login shell's environment does not hide .env problems. */
function pickSet(env: NodeJS.ProcessEnv): Record<string, string> {
  const keys = [
    "DATA_DIR", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "SECRETS_KEY", "PUBLIC_BASE_URL", "PORT",
    "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "SMTP_HOST", "MAIL_FROM",
    "MAIL_TRANSPORT", "TRUSTED_PROXY_HOPS", "AUTH_RATE_LIMIT_DISABLED",
  ];
  const out: Record<string, string> = {};
  for (const k of keys) if (env[k] !== undefined) out[k] = env[k] as string;
  return out;
}

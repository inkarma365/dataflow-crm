import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 1,
  timeout: 60_000, // WebKit emulation on slow machines can take >10s to hydrate
  use: { baseURL },
  projects: [
    { name: "mobile", use: { ...devices["iPhone 13"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `node tests/e2e/wipe-data.mjs && npm run build && npm run start -- -p ${PORT}`,
    url: baseURL,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      DATA_DIR: path.resolve(process.cwd(), ".e2e-data"),
      AUTH_RATE_LIMIT_DISABLED: "1",
      MAIL_TRANSPORT: "outbox",
      BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000",
      BETTER_AUTH_URL: baseURL,
      PUBLIC_BASE_URL: baseURL,
      SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"), // test-only key
    },
  },
});

// Runs before the web server starts (see playwright.config.ts): fresh, empty e2e data dir. It is
// recreated right away because the production server refuses to start without an existing,
// writable DATA_DIR (src/lib/env-check.ts).
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(process.cwd(), ".e2e-data");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

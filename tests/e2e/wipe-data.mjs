// Runs before the web server starts (see playwright.config.ts): fresh e2e data dir.
import { rmSync } from "node:fs";
import path from "node:path";

rmSync(path.resolve(process.cwd(), ".e2e-data"), { recursive: true, force: true });

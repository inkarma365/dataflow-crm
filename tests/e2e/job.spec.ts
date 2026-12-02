import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, login } from "./helpers";

const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

type Created = { url: string; code: string; serial: string; email: string; name: string };

/** Creates an RD job through the intake form (customer with email + phone, RD password). */
async function createJobViaIntake(page: Page): Promise<Created> {
  const id = uid();
  const name = `Pratica Test ${id}`;
  const email = `cliente-${id.toLowerCase()}@example.com`;
  const serial = `JOB-${id}`;
  await page.goto("/w/rd/nuova");
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();
  await page.getByLabel("Telefono").fill("347 1234567");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByLabel("Descrizione del problema").fill("Il disco ticchetta e non viene rilevato");
  await page.getByLabel("Password / cifratura").fill("pin-4321");
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page).toHaveURL(/\/pratiche\/[^/?]+$/, { timeout: 30_000 });
  const code = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  return { url: new URL(page.url()).pathname, code, serial, email, name };
}

let job: Created;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  await login(page, ADMIN);
  job = await createJobViaIntake(page);
  await page.close();
});

test.beforeEach(async ({ page }, info) => {
  if (info.titlePath.includes("logged out")) return;
  await login(page, ADMIN);
});

/** Opens the job page and waits for hydration (the note button reacts only once hydrated). */
async function openJob(page: Page) {
  await page.goto(job.url);
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

test("note appears in the timeline", async ({ page }) => {
  await openJob(page);
  const text = `Disco con testine bloccate ${uid()}`;
  await page.getByLabel("Nuova nota").fill(text);
  await page.getByRole("button", { name: "Aggiungi nota" }).click();
  const timeline = page.getByRole("list", { name: "Cronologia" });
  await expect(timeline.getByText(text)).toBeVisible();
  await expect(page.getByLabel("Nuova nota")).toHaveValue("");
});

test("photo upload shows a thumbnail", async ({ page }) => {
  test.slow(); // resize + upload + thumbnail decode; WebKit emulation here can need >60s end to end
  await openJob(page);
  const photos = page.getByRole("region", { name: "Foto" });
  const before = await photos.getByRole("img").count();
  await photos.locator('input[type="file"][capture]').setInputFiles(path.join(__dirname, "fixtures", "disco.jpg"));
  await expect(photos.getByRole("img")).toHaveCount(before + 1, { timeout: 30_000 });
  const img = photos.getByRole("img").last();
  await expect(img).toHaveAttribute("src", /^\/api\/files\/[^/]+$/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  // resized in the browser: long side at most 1600 px
  expect(await img.evaluate((el: HTMLImageElement) => Math.max(el.naturalWidth, el.naturalHeight))).toBeLessThanOrEqual(1600);
});

test("status change updates the badge and emails the customer", async ({ page }) => {
  await openJob(page);
  const header = page.getByRole("region", { name: "Intestazione pratica" });
  const status = header.getByTestId("job-status");
  const current = (await status.textContent())!.trim();
  // a retry reuses the job (beforeAll runs once per worker): pick a step that changes the state
  const target = current === "In diagnosi" ? "Preventivo inviato" : "In diagnosi";
  if (current === "Preso in carico") {
    await header.getByRole("button", { name: `Passa a ${target}` }).click();
  } else {
    await header.getByRole("button", { name: "Cambia stato" }).click();
    await page.getByRole("menuitem", { name: target }).click();
  }
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(target);
  await expect(dialog.getByRole("switch", { name: "Invia email al cliente" })).toBeChecked();
  const started = Date.now();
  await dialog.getByRole("button", { name: "Conferma" }).click();
  await expect(status).toHaveText(target);
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: `Stato: ${target}` });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Avvisa su WhatsApp" })).toBeEnabled();

  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  await expect
    .poll(() => {
      const msgs = readdirSync(outbox)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string; text: string; date: string });
      return msgs.filter((m) => m.to === job.email && m.subject.includes(job.code) && Date.parse(m.date) >= started - 1000).length;
    })
    .toBe(1);
  // the RD password never leaves the app
  const all = readdirSync(outbox).map((f) => readFileSync(path.join(outbox, f), "utf8")).join("\n");
  expect(all).not.toContain("pin-4321");
});

test("⌘K search by serial opens the job", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  if (isMobile) {
    await page.getByRole("button", { name: "Cerca" }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+k");
  }
  const input = page.getByPlaceholder("Codice, seriale, nome, telefono…");
  await expect(input).toBeVisible();
  await input.fill(job.serial.toLowerCase());
  await page.getByRole("option", { name: new RegExp(job.code) }).click();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
});

test("Mostra password asks for confirmation; the secret is not in the page payload before", async ({ page }) => {
  await openJob(page);
  // neither the HTML nor the RSC payload carries the RD secret before the explicit reveal
  expect(await page.content()).not.toContain("pin-4321");
  const html = await page.request.get(job.url);
  expect(await html.text()).not.toContain("pin-4321");
  const rsc = await page.request.get(job.url, { headers: { RSC: "1" } });
  expect(rsc.ok()).toBe(true);
  expect(await rsc.text()).not.toContain("pin-4321");
  await page.getByRole("button", { name: "Mostra password" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("registrata");
  await dialog.getByRole("button", { name: "Mostra" }).click();
  await expect(page.getByTestId("secret-value")).toHaveText("pin-4321");
});

test("workspace list shows the job and filters by status", async ({ page }) => {
  await page.goto("/w/rd?stato=tutte");
  const row = page.getByRole("link", { name: job.code });
  await expect(row.first()).toBeVisible();
  await page.goto("/w/rd?stato=annullato");
  await expect(page.getByRole("link", { name: job.code })).toHaveCount(0);
});

test("customer page lists the customer's jobs", async ({ page }) => {
  await page.goto(`/clienti?q=${encodeURIComponent(job.name)}`);
  await page.getByRole("link", { name: job.name }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: job.name })).toBeVisible();
  await expect(page.getByRole("link", { name: job.code }).first()).toBeVisible();
});

test.describe("logged out", () => {
  test("a QR/deep link to the job lands on it after login", async ({ page }) => {
    await page.goto(job.url + "?stampa=1");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(job.url + "?stampa=1")}`);
    await page.getByLabel("Email").fill(ADMIN.email);
    await page.getByLabel("Password").fill(ADMIN.password);
    const submit = page.getByRole("button", { name: "Accedi" });
    await expect(submit).toBeEnabled({ timeout: 30_000 });
    await submit.click();
    await expect(page).toHaveURL(job.url + "?stampa=1", { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  });
});

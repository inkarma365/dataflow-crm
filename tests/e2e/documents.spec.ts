import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readPdf } from "../helpers/pdf-text";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, type Created } from "./helpers";

let job: Created;
let jobId = "";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  await login(page, ADMIN);
  job = await createJobViaIntake(page);
  jobId = job.url.split("/").pop()!;
  await page.close();
});

test.beforeEach(async ({ page }, info) => {
  if (info.titlePath.includes("no session")) return;
  await login(page, ADMIN);
});

async function openJob(page: Page, query = "") {
  await page.goto(job.url + query);
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

test("receipt and labels routes return inline PDFs", async ({ page }) => {
  const receipt = await page.request.get(`/api/jobs/${jobId}/receipt?copie=cliente`);
  expect(receipt.status()).toBe(200);
  expect(receipt.headers()["content-type"]).toBe("application/pdf");
  expect(receipt.headers()["content-disposition"]).toBe(`inline; filename="${job.code}-ricevuta.pdf"`);
  expect(receipt.headers()["cache-control"]).toContain("no-store");
  const body = await receipt.body();
  expect(body.subarray(0, 4).toString()).toBe("%PDF");
  // decoded text (streams are compressed and text is glyph IDs): positive control + secret absent
  const decoded = readPdf(Buffer.from(body));
  expect(decoded.flat).toContain(job.code);
  expect(decoded.text.replace(/\s+/g, "")).not.toContain("pin-4321");
  expect(decoded.everything).not.toContain("pin-4321");

  const both = await page.request.get(`/api/jobs/${jobId}/receipt?copie=boh`); // invalid → entrambe
  expect(both.status()).toBe(200);
  expect((await both.body()).length).toBeGreaterThan(body.length);

  const labels = await page.request.get(`/api/jobs/${jobId}/labels`);
  expect(labels.status()).toBe(200);
  expect(labels.headers()["content-type"]).toBe("application/pdf");
  expect(labels.headers()["content-disposition"]).toBe(`inline; filename="${job.code}-etichette.pdf"`);
  expect((await labels.body()).subarray(0, 4).toString()).toBe("%PDF");

  expect((await page.request.get(`/api/jobs/does-not-exist/receipt`)).status()).toBe(404);
});

test.describe("no session", () => {
  test("PDF routes answer 401 to a stale session cookie", async ({ request }) => {
    const headers = { cookie: "better-auth.session_token=stale-token" };
    expect((await request.get(`/api/jobs/${jobId}/receipt`, { headers })).status()).toBe(401);
    expect((await request.get(`/api/jobs/${jobId}/labels`, { headers })).status()).toBe(401);
  });
});

test("?stampa=1 shows the print banner once and drops the parameter", async ({ page }) => {
  await openJob(page, "?stampa=1");
  const banner = page.getByRole("region", { name: "Stampa documenti" });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("link", { name: "Apri ricevuta" })).toHaveAttribute("href", `/api/jobs/${jobId}/receipt`);
  await expect(banner.getByRole("link", { name: "Apri ricevuta" })).toHaveAttribute("target", "_blank");
  await expect(page).toHaveURL(job.url);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  await expect(page.getByRole("region", { name: "Stampa documenti" })).toHaveCount(0);
});

test("Stampa ricevuta follows the chosen copies", async ({ page }) => {
  await openJob(page);
  const link = page.getByRole("link", { name: "Stampa ricevuta" });
  await expect(link).toHaveAttribute("href", `/api/jobs/${jobId}/receipt`);
  await page.getByRole("radio", { name: "Laboratorio" }).click();
  await expect(link).toHaveAttribute("href", `/api/jobs/${jobId}/receipt?copie=laboratorio`);
});

test("Invia ricevuta via email sends the customer copy as an attachment", async ({ page }) => {
  await openJob(page);
  const started = Date.now();
  await page.getByRole("button", { name: "Invia ricevuta via email" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `Ricevuta inviata a ${job.email}` })).toBeVisible({ timeout: 30_000 });

  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  type Msg = { to: string; subject: string; date: string; attachments: { filename: string; size: number }[] };
  const sent = () =>
    readdirSync(outbox)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as Msg)
      .filter((m) => m.to === job.email && m.subject.includes("Ricevuta") && Date.parse(m.date) >= started - 1000);
  await expect.poll(() => sent().length).toBe(1);
  const [msg] = sent();
  expect(msg.subject).toContain(job.code);
  expect(msg.attachments).toHaveLength(1);
  expect(msg.attachments[0].filename).toBe(`${job.code}-ricevuta.pdf`);
  expect(msg.attachments[0].size).toBeGreaterThan(5_000);

  await expect(page.getByRole("list", { name: "Cronologia" }).getByText(`Ricevuta inviata via email a ${job.email}`).first()).toBeVisible();
});

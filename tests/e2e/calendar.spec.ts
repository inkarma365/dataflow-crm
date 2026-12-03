import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

/** Today in Europe/Rome as YYYY-MM-DD (what the app uses). */
const romeToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** Fills the open event dialog and saves it. */
async function fillEvent(page: Page, o: { title?: string; kind?: string; start: string; end: string }) {
  const dialog = page.getByRole("dialog");
  if (o.kind) await dialog.getByRole("radio", { name: o.kind }).click();
  if (o.title) await dialog.getByLabel("Titolo").fill(o.title);
  await dialog.getByLabel("Dalle", { exact: true }).fill(o.start);
  await dialog.getByLabel("Alle", { exact: true }).fill(o.end);
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  test.slow(); // server actions + RSC refresh; WebKit emulation on this machine is slow
  await login(page, ADMIN);
});

test("creates an event from the calendar and sees it in the Agenda", async ({ page }) => {
  const title = `Chiamata fornitore ${uid()}`;
  await page.goto("/calendario?vista=agenda");
  await expect(page.getByRole("heading", { level: 1, name: "Calendario" })).toBeVisible();
  await hydrated(page);
  await page.getByRole("button", { name: "Nuovo appuntamento", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Data")).toHaveValue(romeToday());
  // client validation: end before start
  await dialog.getByLabel("Titolo").fill(title);
  await dialog.getByLabel("Dalle", { exact: true }).fill("10:00");
  await dialog.getByLabel("Alle", { exact: true }).fill("09:00");
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("L'ora di fine deve essere dopo l'inizio");
  await fillEvent(page, { start: "10:00", end: "11:00" });

  const row = page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText("10:00");
  // the filter "Solo miei" keeps it (assigned to me by default) and lives in the URL
  await page.getByRole("link", { name: "Solo miei" }).click();
  await expect(page).toHaveURL(/filtro=miei/);
  await expect(page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) })).toBeVisible({ timeout: 20_000 });

  // edit → delete
  await page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) }).click();
  const edit = page.getByRole("dialog", { name: "Modifica appuntamento" });
  await expect(edit.getByLabel("Titolo")).toHaveValue(title);
  await edit.getByRole("button", { name: "Elimina" }).click();
  await edit.getByRole("group", { name: "Conferma eliminazione" }).getByRole("button", { name: "Elimina" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: new RegExp(title) })).toHaveCount(0, { timeout: 20_000 });
});

test("clicking a day of the month opens a new event on that date", async ({ page, isMobile }) => {
  await page.goto("/calendario?vista=mese");
  await hydrated(page);
  const today = page.getByRole("grid").locator('button[aria-current="date"]');
  if (isMobile) {
    // phones: a tap selects the day; its list below has "+" for that date
    await today.click();
    await page.getByRole("button", { name: /^Nuovo appuntamento / }).last().click();
  } else {
    await today.click({ position: { x: 14, y: 14 } }); // the day number: event chips cover the rest of a busy day
  }
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog.getByLabel("Data")).toHaveValue(romeToday());
  // arrow keys move between days (grid navigation)
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  if (!isMobile) {
    await today.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("grid").locator("button[data-day]:focus")).toHaveCount(1);
  }
});

test("Ritiro created from the job shows in the calendar and links back to the job", async ({ page }) => {
  test.slow();
  const job = await createJobViaIntake(page);
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi al calendario" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog).toContainText(job.code);
  await fillEvent(page, { kind: "Ritiro", start: "18:00", end: "18:30" });
  await expect(page.getByRole("list", { name: "Appuntamenti della pratica" }).getByRole("button", { name: /Ritiro/ })).toBeVisible({ timeout: 20_000 });

  await page.goto("/calendario?vista=agenda");
  await hydrated(page);
  const row = page.getByTestId("agenda").getByRole("button", { name: new RegExp(`Ritiro, ${job.code}`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(job.code);
  await row.click();
  const edit = page.getByRole("dialog", { name: "Modifica appuntamento" });
  await edit.getByRole("link", { name: job.code }).click();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
});

test("after Pronto the toast offers to schedule the pickup", async ({ page }) => {
  test.slow();
  const job = await createJobViaIntake(page);
  await hydrated(page);
  const header = page.getByRole("region", { name: "Intestazione pratica" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Pronto" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Stato: Pronto" });
  await toast.getByRole("button", { name: "Fissa il ritiro" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog.getByRole("radio", { name: "Ritiro" })).toBeChecked();
  await expect(dialog.getByLabel("Titolo")).toHaveValue("Ritiro");
  await expect(dialog).toContainText(job.code);
});

test("the ICS feed answers 404 to unknown tokens without a session", async ({ request }) => {
  const r = await request.get(`/api/calendar/${"a".repeat(43)}`, { maxRedirects: 0 });
  expect(r.status()).toBe(404);
  expect(r.headers()["cache-control"]).toContain("no-store");
});

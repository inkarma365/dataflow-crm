import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, uid, type Created } from "./helpers";

// Task 12b: customer editing (I3), job editing and assignees (I4), public POST cap (M8).

async function openJob(page: Page, job: Created) {
  await page.goto(job.url);
  await expect(page.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

const header = (page: Page) => page.getByRole("region", { name: "Intestazione pratica" });
const timeline = (page: Page) => page.getByRole("list", { name: "Cronologia" });

test("Modifica cliente from the job header: new email, tax code, privacy consent", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);
  await header(page).getByRole("button", { name: "Modifica cliente" }).click();
  const dialog = page.getByRole("dialog", { name: "Modifica cliente" });
  const email = `nuova-${uid().toLowerCase()}@example.com`;
  await dialog.getByLabel("Email").fill("non-una-email");
  await dialog.getByRole("button", { name: "Salva" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Email non valida");
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Codice fiscale").fill("RSSMRA80A01F205X");
  await dialog.getByLabel("Via").fill("Via Roma");
  await dialog.getByLabel("Civico", { exact: true }).fill("1");
  await dialog.getByLabel("CAP", { exact: true }).fill("20121");
  await dialog.getByLabel("Città").fill("Milano");
  await dialog.getByLabel("Provincia").fill("MI");
  await dialog.getByLabel("Consenso privacy acquisito").click();
  await dialog.getByRole("button", { name: "Salva" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(header(page)).toContainText(email);

  await header(page).getByRole("link", { name: job.name }).click();
  await expect(page.getByRole("heading", { level: 1, name: job.name })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("RSSMRA80A01F205X")).toBeVisible();
  await expect(page.getByText("Via Roma 1", { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/Consenso del \d{2}\/\d{2}\/\d{4}/)).toBeVisible();

  // revoke from the customer page
  const again = page.getByRole("dialog", { name: "Modifica cliente" });
  // the page has no hydration marker: retry the click until the dialog opens
  await expect(async () => {
    await page.getByRole("button", { name: "Modifica", exact: true }).click();
    await expect(again).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(again.getByText(/Acquisito il/)).toBeVisible();
  await again.getByLabel("Consenso privacy acquisito").click();
  await again.getByRole("button", { name: "Salva" }).click();
  await expect(again).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText("Consenso non registrato")).toBeVisible();
});

test("Modifica pratica: urgency and description, noted in the timeline; a stale dialog merges and retries", async ({ page, browser }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);

  // a second tab opens the dialog first, then the first tab saves
  const other = await browser.newPage();
  await login(other, ADMIN);
  await openJob(other, job);
  await other.getByRole("button", { name: "Modifica pratica" }).click();
  const stale = other.getByRole("dialog", { name: "Modifica pratica" });
  await expect(stale).toBeVisible();

  await page.getByRole("button", { name: "Modifica pratica" }).click();
  const dialog = page.getByRole("dialog", { name: "Modifica pratica" });
  await dialog.getByRole("radio", { name: "Emergenza" }).click();
  await dialog.getByLabel("Descrizione del problema").fill("Il disco ticchetta, caduto dalla scrivania");
  await dialog.getByLabel("Accessori").fill("Cavo USB");
  await dialog.getByRole("button", { name: "Salva modifiche" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(header(page)).toContainText("Emergenza");
  await expect(timeline(page).getByText("Urgenza: Standard → Emergenza")).toBeVisible();
  await expect(timeline(page).getByText(/Aggiornati: descrizione, accessori/)).toBeVisible();
  await expect(page.getByText("caduto dalla scrivania")).toBeVisible();

  await stale.getByLabel("Accessori").fill("Alimentatore");
  await stale.getByRole("button", { name: "Salva modifiche" }).click();
  await expect(stale.getByRole("alert")).toContainText("La pratica è stata aggiornata da un altro utente");
  // the second tab keeps its own edit (accessories) and takes the first tab's (urgency, description)
  await stale.getByRole("button", { name: "Aggiorna e riprova" }).click();
  await expect(stale).toBeHidden({ timeout: 20_000 });
  await expect(header(other)).toContainText("Emergenza");
  await expect(other.getByText("caduto dalla scrivania")).toBeVisible();
  await expect(timeline(other).getByText("Aggiornati: accessori")).toBeVisible();
  await other.close();
});

test("Assegnatari: add and remove; the last one cannot be removed", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);
  const list = page.getByRole("list", { name: "Assegnatari" });
  const add = page.getByRole("button", { name: /^(Aggiungi|Tutti già assegnati)$/ });

  async function ensureAssigned(name: string) {
    if ((await list.getByText(name, { exact: true }).count()) > 0) return;
    await add.click();
    await page.getByRole("menuitem", { name }).click();
    await expect(list.getByText(name, { exact: true })).toBeVisible();
  }
  await ensureAssigned("Operatore Test");
  await ensureAssigned("Admin Test");
  // other specs leave more active users, and a new job goes to all of them: keep just these two
  const others = list.getByRole("button", { name: /^Rimuovi (?!(Admin|Operatore) Test$)/ });
  for (let left = await others.count(); left > 0; left--) {
    await others.first().click();
    await expect(others).toHaveCount(left - 1);
  }

  await list.getByRole("button", { name: "Rimuovi Admin Test" }).click();
  await expect(list.getByText("Admin Test", { exact: true })).toHaveCount(0);
  // focus is not lost with the removed row: the remaining × cannot act, so "Aggiungi" gets it
  await expect(add).toBeFocused();
  const lastOne = list.getByRole("button", { name: "Rimuovi Operatore Test" });
  await expect(lastOne).toBeDisabled(); // aria-disabled: still focusable, and it says why
  await expect(lastOne).toHaveAccessibleDescription(/Deve restare almeno un assegnatario/);
  await lastOne.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Deve restare almeno un assegnatario/)).toBeVisible();
  await expect(list.getByText("Operatore Test", { exact: true })).toBeVisible();
  await expect(timeline(page).getByText("Rimossa l'assegnazione a Admin Test")).toBeVisible();

  await add.click();
  await page.getByRole("menuitem", { name: "Admin Test" }).click();
  await expect(list.getByText("Admin Test", { exact: true })).toBeVisible();
  await expect(timeline(page).getByText("Assegnata a Admin Test").first()).toBeVisible();
});

test("public POST cap: an oversized action POST to /firma/x.png gets 413 (no proxy bypass)", async ({ request }) => {
  const big = Buffer.alloc(600 * 1024, 97);
  for (const p of ["/firma/x.png", "/firma/abc", "/s/x.json"]) {
    const r = await request.post(p, { data: big, headers: { "next-action": "0".repeat(42), "content-type": "text/plain" } });
    expect(r.status(), p).toBe(413);
  }
});

test("RD password: replaced write-only from Modifica pratica, then removed; never shown in the dialog", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page); // RD password "pin-4321"
  await openJob(page, job);
  await page.getByRole("button", { name: "Modifica pratica" }).click();
  const dialog = page.getByRole("dialog", { name: "Modifica pratica" });
  const field = dialog.getByLabel("Nuova password del supporto");
  await expect(field).toHaveValue(""); // the stored value is never filled in
  expect(await dialog.innerHTML()).not.toContain("pin-4321");
  await field.fill("Chiave-Nuova-42");
  await dialog.getByRole("button", { name: "Salva modifiche" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(timeline(page).getByText("Password del supporto aggiornata")).toBeVisible();
  await expect(timeline(page)).not.toContainText("Chiave-Nuova-42");

  await page.getByRole("button", { name: "Mostra password" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mostra" }).click();
  await expect(page.getByTestId("secret-value")).toHaveText("Chiave-Nuova-42");

  await page.getByRole("button", { name: "Modifica pratica" }).click();
  await dialog.getByLabel("Rimuovi password").click();
  await expect(dialog.getByLabel("Nuova password del supporto")).toBeDisabled();
  await dialog.getByRole("button", { name: "Salva modifiche" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(timeline(page).getByText("Password del supporto rimossa")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mostra password" })).toHaveCount(0);
});

test("closed job: no Modifica pratica, assignees read-only", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);
  await header(page).getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Annullato" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByTestId("job-status")).toHaveText("Annullato");
  await expect(page.getByRole("button", { name: "Modifica pratica" })).toHaveCount(0);
  await expect(page.getByText("Pratica chiusa: gli assegnatari non si modificano.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Assegnatari" }).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Aggiungi|Tutti già assegnati)$/ })).toHaveCount(0);
});

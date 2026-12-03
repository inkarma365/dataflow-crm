import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

/**
 * Task 16 (T15 m2): with unsaved changes every way out of the page asks first, not only links and
 * reload: browser/Android Back, the ⌘K palette and "Esci". Saved/reset pages leave at once.
 */

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

test("conditions with unsaved edits: Back, palette and Esci ask; Resta keeps the text", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page); // previous page, and something to find with ⌘K
  await page.goto("/impostazioni/condizioni");
  await hydrated(page);
  const text = page.getByRole("region", { name: "Recupero dati" }).getByLabel("Condizioni Recupero dati");
  const original = await text.inputValue();
  const edited = `Clausola non salvata ${uid()}`;
  await text.fill(edited);
  const leave = page.getByRole("alertdialog", { name: "Modifiche non salvate" });

  // browser Back (also Android Back / iOS swipe): stays on the page and asks
  await page.goBack();
  await expect(leave).toBeVisible();
  await expect(page).toHaveURL(/\/impostazioni\/condizioni$/);
  await leave.getByRole("button", { name: "Resta" }).click();
  await expect(leave).toBeHidden();
  await expect(text).toHaveValue(edited);

  // the ⌘K palette
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Cerca" });
  await palette.getByRole("combobox").fill(job.code);
  await palette.getByRole("option", { name: new RegExp(job.code) }).click();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Resta" }).click();
  await expect(page).toHaveURL(/\/impostazioni\/condizioni$/);

  // "Esci"
  await page.getByRole("button", { name: "Menu utente" }).click();
  await page.getByRole("menuitem", { name: "Esci" }).click();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Resta" }).click();
  await expect(page).toHaveURL(/\/impostazioni\/condizioni$/);
  await expect(text).toHaveValue(edited);

  // Back again (the guard entry was put back by Resta): this time leave without saving
  await page.goBack();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Esci senza salvare" }).click();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));

  // nothing was saved; after "Annulla" one Back leaves at once (no stale guard entry)
  await page.goto("/impostazioni/condizioni");
  await hydrated(page);
  await expect(text).toHaveValue(original);
  await text.fill(edited);
  await page.getByRole("button", { name: "Annulla", exact: true }).click();
  await expect(text).toHaveValue(original);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));
  await expect(leave).toHaveCount(0);
});

test("the temporary password step asks before Back loses it", async ({ page }) => {
  test.slow();
  const id = uid().toLowerCase();
  await login(page, ADMIN);
  await page.goto("/impostazioni/utenti");
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi utente" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo utente" });
  await dialog.getByLabel("Nome").fill(`Guardia ${id}`);
  await dialog.getByLabel("Email").fill(`guardia-${id}@test.local`);
  await dialog.getByRole("button", { name: "Crea utente" }).click();
  const created = page.getByRole("dialog", { name: "Utente creato" });
  await expect(created).toBeVisible();

  await page.goBack();
  const ask = page.getByRole("alertdialog", { name: "Password non ancora consegnata?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Resta" }).click();
  await expect(created.getByLabel("Password temporanea")).not.toHaveValue("");
  await created.getByRole("button", { name: "Fatto" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // done: Back leaves the page normally
  await page.goBack();
  await expect(page).not.toHaveURL(/\/impostazioni\/utenti$/);
});

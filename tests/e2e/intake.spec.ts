import { expect, type Page } from "@playwright/test";
import { test } from "@playwright/test";
import { ADMIN, login } from "./helpers";

const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

/** Opens the intake form and waits until it is hydrated (Salva enabled). */
async function openForm(page: Page, ws: "rd" | "re" = "rd") {
  await page.goto(`/w/${ws}/nuova`);
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled({ timeout: 30_000 });
}

async function createCustomer(page: Page, name: string) {
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();
  await expect(page.getByLabel("Nome e cognome")).toHaveValue(name);
  await page.getByLabel("Telefono").fill("333 1112233");
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
}

async function pickCustomer(page: Page, name: string) {
  await page.getByLabel("Cerca cliente").fill(name);
  // the customer row (its name starts with the customer name), not "Crea nuovo «…»"
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
}

/** The rd draft of the logged-in user (key `intake-draft-rd:<userId>`), or "". */
const rdDraft = (page: Page) =>
  page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith("intake-draft-rd:"));
    return k ? (localStorage.getItem(k) ?? "") : "";
  });

async function save(page: Page) {
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page).toHaveURL(/\/pratiche\/[^/?]+$/, { timeout: 30_000 });
}

test.beforeEach(async ({ page }) => {
  await login(page, ADMIN);
});

test("creates RD job with new customer and serial", async ({ page }) => {
  const name = `Mario Test ${uid()}`;
  const serial = `WD-${uid()}`;
  await openForm(page);
  await createCustomer(page, name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByRole("button", { name: "Rumori / ticchettii" }).click();
  await page.getByLabel("Descrizione del problema").fill("Caduto dalla scrivania, ora ticchetta");
  await save(page);
  await expect(page.getByRole("heading", { name: /^RD-\d{4}-\d{4}$/ })).toBeVisible();
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByText(serial)).toBeVisible();
});

test("duplicate serial shows choices", async ({ page }) => {
  test.slow(); // two full intakes; WebKit emulation on slow machines can need >60s
  const name = `Dup Test ${uid()}`;
  const serial = `ST-${uid()}`;
  await openForm(page);
  await createCustomer(page, name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByLabel("Descrizione del problema").fill("Primo ingresso");
  await save(page);
  const firstCode = await page.getByRole("heading", { name: /^RD-/ }).textContent();

  await openForm(page);
  await pickCustomer(page, name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial.toLowerCase());
  const alert = page.getByRole("alert").filter({ hasText: "Seriale già registrato" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("link", { name: firstCode! })).toHaveAttribute("target", "_blank");
  await alert.getByRole("button", { name: "È lo stesso dispositivo" }).click();
  await expect(page.getByText("Stesso dispositivo di")).toBeVisible();
  await page.getByLabel("Descrizione del problema").fill("Torna per un secondo recupero");
  await save(page);
  await expect(page.getByRole("heading", { name: /^RD-/ })).not.toHaveText(firstCode!);
  await expect(page.getByText(serial)).toBeVisible();
});

test("Nessun seriale assigns DF code", async ({ page }) => {
  await openForm(page);
  await createCustomer(page, `Senza Seriale ${uid()}`);
  await page.getByRole("radio", { name: "USB/SD" }).click();
  await page.getByRole("button", { name: "Nessun seriale" }).click();
  await expect(page.getByLabel("Seriale")).toHaveValue("0000");
  await expect(page.getByText("Verrà assegnato un codice DF- da stampare in etichetta")).toBeVisible();
  await page.getByLabel("Descrizione del problema").fill("Chiavetta senza seriale leggibile");
  await save(page);
  await expect(page.getByText(/DF-\d{6}/)).toBeVisible();
});

test("required fields block submit", async ({ page }) => {
  await openForm(page);
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByText("Seleziona o crea un cliente")).toBeVisible();
  await expect(page.getByText("Il seriale è obbligatorio")).toBeVisible();
  await expect(page).toHaveURL(/\/w\/rd\/nuova$/);
});

test("draft survives reload", async ({ page }) => {
  const serial = `DRAFT-${uid()}`;
  await openForm(page);
  await page.getByRole("radio", { name: "SSD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByLabel("Descrizione del problema").fill("Bozza da riprendere");
  await page.getByLabel("Password / cifratura").fill("segretissima");
  await expect.poll(() => rdDraft(page)).toContain("Bozza da riprendere");
  expect(await rdDraft(page)).not.toContain("segretissima");
  // never a credential field: the password manager must not offer to save it
  await expect(page.getByLabel("Password / cifratura")).toHaveAttribute("type", "text");
  await expect(page.getByLabel("Password / cifratura")).toHaveAttribute("data-masked", "true");
  expect(
    await page.getByLabel("Password / cifratura").evaluate((el) => {
      const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitTextSecurity?: string };
      return cs.webkitTextSecurity === "disc" || cs.color === "rgba(0, 0, 0, 0)";
    }),
  ).toBe(true);
  await page.getByRole("button", { name: "Mostra password" }).click();
  await expect(page.getByLabel("Password / cifratura")).toHaveAttribute("data-masked", "false");

  await page.reload();
  await page.getByRole("button", { name: "Riprendi bozza" }).click();
  await expect(page.getByLabel("Seriale")).toHaveValue(serial);
  await expect(page.getByLabel("Descrizione del problema")).toHaveValue("Bozza da riprendere");
  await expect(page.getByRole("radio", { name: "SSD" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Password / cifratura")).toHaveValue("");
});

test("NAS add disk", async ({ page }) => {
  const s1 = `NAS1-${uid()}`;
  const s2 = `NAS2-${uid()}`;
  await openForm(page);
  await createCustomer(page, `Nas Test ${uid()}`);
  await page.getByRole("radio", { name: "NAS" }).click();
  await page.getByRole("group", { name: "Disco 1" }).getByLabel("Seriale").fill(s1);
  await page.getByRole("button", { name: "Aggiungi disco" }).click();
  await page.getByRole("group", { name: "Disco 2" }).getByLabel("Seriale").fill(s2);
  await page.getByLabel("Descrizione del problema").fill("Volume degradato dopo blackout");
  await save(page);
  await expect(page.getByText(s1)).toBeVisible();
  await expect(page.getByText(s2)).toBeVisible();
  await expect(page.getByText("Disco 2")).toBeVisible();
});

test("unconfirmed new customer is flagged; Enter on Annulla does not create it", async ({ page }) => {
  await openForm(page);
  await page.getByLabel("Cerca cliente").fill("Cliente Sospeso");
  await page.getByRole("option", { name: "Crea nuovo «Cliente Sospeso»" }).click();
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByText("Completa i dati e conferma con «Crea cliente»")).toBeVisible();
  await expect(page.getByLabel("Telefono")).toBeFocused(); // first empty field of the new customer
  await page.getByLabel("Telefono").fill("333 4445566");
  await page.getByRole("button", { name: "Annulla" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Nuovo cliente" })).toHaveCount(0);
  await expect(page.getByTestId("selected-customer")).toHaveCount(0);
});

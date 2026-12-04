import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, login, uid } from "./helpers";

// The server runs with PACCOFACILE_TRANSPORT=fake (credit 50,00 €, label ready at once) and
// SHIPPING_WORKER=off: no call to Paccofacile, no money.

async function configureShipping(page: Page) {
  await page.goto("/impostazioni/spedizioni");
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  const secret = uid();
  await page.getByLabel("Account number").fill(`9${Date.now() % 1_000_000}`);
  for (const label of ["Token", "API key"]) {
    // "Inserisci" the first time, "Sostituisci" when the other project already saved them
    await page.getByRole("button", { name: new RegExp(`^(Inserisci|Sostituisci) ${label}$`) }).click();
    await page.locator(label === "Token" ? "input#ship-token" : "input#ship-apikey").fill(`finta-${secret}`);
  }
  const lab = page.getByRole("region", { name: "Laboratorio" });
  await lab.getByLabel("Nome sul pacco").fill("Laboratorio Test");
  await lab.getByLabel("Telefono").fill("0532 123456");
  await lab.getByLabel("Email").fill("lab@example.com");
  // on the second project the address is already saved: it starts collapsed
  const edit = lab.getByRole("button", { name: "Modifica indirizzo" });
  if (await edit.isVisible()) await edit.click();
  await lab.getByLabel("Via").fill("Via Bologna");
  await lab.getByLabel("Civico", { exact: true }).fill("10");
  await lab.getByLabel("CAP", { exact: true }).fill("44121");
  await lab.getByLabel("Città").fill("Ferrara");
  await lab.getByLabel("Provincia").fill("FE");
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByText("Impostazioni spedizioni salvate.")).toBeVisible();
  await page.getByRole("button", { name: "Verifica collegamento" }).click();
  await expect(page.getByText(/Collegato come .*Credito/)).toBeVisible();
}

/** The status link of the job, from an email sent to the customer. */
async function publicLink(email: string): Promise<string> {
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  let link = "";
  await expect
    .poll(() => {
      // the outbox folder appears with the first email
      for (const f of existsSync(outbox) ? readdirSync(outbox).filter((x) => x.endsWith(".json")) : []) {
        const m = JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; text: string };
        const hit = m.to === email ? m.text.match(/https?:\/\/\S+\/s\/[\w-]+/) : null;
        if (hit) link = hit[0];
      }
      return link;
    })
    .not.toBe("");
  return new URL(link).pathname;
}

test("courier intake: request the pickup, pick the carrier, pay, track it", async ({ page, browser }) => {
  test.slow();
  await login(page, ADMIN);
  await configureShipping(page);

  const id = uid();
  const name = `Spedizione Test ${id}`;
  const email = `ritiro-${id.toLowerCase()}@example.com`;
  await page.goto("/w/rd/nuova");
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();
  await page.getByLabel("Telefono").fill("347 1234567");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(`SPED-${id}`);
  await page.getByLabel("Descrizione del problema").fill("Il disco non si avvia");

  // Ingresso = Corriere: the customer has no address, it is completed in the block
  await page.getByRole("radio", { name: "Corriere" }).click();
  await expect(page.getByRole("switch", { name: "Ritiro dal cliente" })).toBeChecked();
  const address = page.getByRole("group", { name: "Indirizzo di ritiro" });
  await address.getByLabel("Via").fill("Via Roma");
  await address.getByLabel("Civico", { exact: true }).fill("1");
  await address.getByLabel("CAP", { exact: true }).fill("44121");
  await address.getByLabel("Città").fill("Ferrara");
  await address.getByLabel("Provincia").fill("FE");
  await expect(page.getByText(/Indicativo: /)).toBeVisible();
  await page.getByRole("button", { name: "Salva e richiedi ritiro" }).click();
  await expect(page).toHaveURL(/\/pratiche\/[^/?]+/, { timeout: 30_000 });

  // the sheet opens by itself: choose a carrier and pay
  const sheet = page.getByRole("dialog", { name: /Richiedi ritiro/ });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await sheet.getByRole("radio", { name: /GLS/ }).click();
  const pay = sheet.getByRole("button", { name: /^Paga 6,79\s€ e prenota$/ });
  await expect(pay).toBeEnabled();
  await pay.click();
  await expect(sheet).toBeHidden({ timeout: 30_000 });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Ritiro prenotato: GLS" })).toBeVisible();
  const code = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();

  // "Spedizioni" card: status, carrier, tracking
  const card = page.getByRole("region", { name: "Spedizioni" });
  await expect(card).toContainText("GLS");
  await expect(card.getByLabel(/^Tracking FAKE/)).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("link", { name: /Traccia/ })).toHaveAttribute("href", /gls-group\.com.*match=FAKE\d+/);
  await expect(card.getByRole("link", { name: /Etichetta/ })).toBeVisible();

  // /spedizioni lists the pickup
  await page.goto("/spedizioni?tab=tutte");
  await expect(page.getByRole("link", { name: code }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("GLS").filter({ visible: true }).first()).toBeVisible();

  // the customer's page has the "Spedizione" panel, without address or cost
  const link = await publicLink(email);
  const customer = await browser.newPage();
  await customer.goto(link);
  const panel = customer.getByRole("region", { name: "Spedizione" });
  await expect(panel).toContainText("Ritiro:");
  await expect(panel).toContainText("GLS");
  await expect(panel.getByRole("link", { name: /Segui la spedizione/ })).toHaveAttribute("href", /gls-group\.com/);
  // nowhere on the page: not the address, not what the lab paid
  await expect(customer.locator("body")).not.toContainText("Via Roma");
  await expect(customer.locator("body")).not.toContainText("6,79");
  await customer.close();
});

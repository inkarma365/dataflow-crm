import { expect, type Page } from "@playwright/test";
import { test } from "@playwright/test";
import { ADMIN, createJobViaIntake, login } from "./helpers";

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

/** The draft of the logged-in user (key `intake-draft-<ws>:<userId>`), or "". */
/** `which`: "main" = the stored draft, "new" = work typed while it is on offer (`…:new`). */
const wsDraft = (page: Page, ws: "rd" | "re", which: "main" | "new" = "main") =>
  page.evaluate(
    ([prefix, which]) => {
      const k = Object.keys(localStorage).find((x) => x.startsWith(prefix) && x.endsWith(":new") === (which === "new"));
      return k ? (localStorage.getItem(k) ?? "") : "";
    },
    [`intake-draft-${ws}:`, which] as const,
  );
const rdDraft = (page: Page, which: "main" | "new" = "main") => wsDraft(page, "rd", which);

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

test("È un altro dispositivo: DF code assigned, printed serial kept (M7)", async ({ page }) => {
  test.slow(); // two full intakes
  const name = `Altro Disp ${uid()}`;
  const serial = `AD-${uid()}`;
  await openForm(page);
  await createCustomer(page, name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByLabel("Descrizione del problema").fill("Primo disco con questo seriale");
  await save(page);
  const firstCode = (await page.getByRole("heading", { name: /^RD-/ }).textContent())!;

  await openForm(page);
  await pickCustomer(page, name);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  const alert = page.getByRole("alert").filter({ hasText: "Seriale già registrato" });
  await alert.getByRole("button", { name: "È un altro dispositivo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Altro dispositivo" })).toBeVisible();
  await page.getByLabel("Descrizione del problema").fill("Stesso seriale stampato, disco diverso");
  await save(page);
  await expect(page.getByRole("heading", { name: /^RD-/ })).not.toHaveText(firstCode);
  await expect(page.getByText(/^DF-\d{6}$/)).toBeVisible();
  await expect(page.getByText("codice Dataflow")).toBeVisible();
  await expect(page.getByText("Seriale letto sul dispositivo")).toContainText(serial);
});

test("errors are announced: aria-describedby on customer and description, focusable form alert (M4)", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  await openForm(page);
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  const search = page.getByLabel("Cerca cliente");
  const customerErr = await search.getAttribute("aria-describedby");
  expect(customerErr).toBeTruthy();
  await expect(page.locator(`[id="${customerErr}"]`)).toHaveText("Seleziona o crea un cliente");
  const description = page.getByLabel("Descrizione del problema");
  await expect(description).toHaveAttribute("aria-describedby", "description-error");
  await expect(page.locator("#description-error")).toContainText("Descrivi il problema");
  await description.fill("Testo valido");
  await expect(description).not.toHaveAttribute("aria-describedby", /.+/);

  // network failure: the form-level alert takes the focus
  await createCustomer(page, `Rete Giù ${uid()}`);
  await page.getByRole("radio", { name: "SSD" }).click();
  await page.getByLabel("Seriale").fill(`NET-${uid()}`);
  await page.route("**/w/rd/nuova", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  const formAlert = page.getByRole("alert").filter({ hasText: "Pratica non salvata" });
  await expect(formAlert).toBeFocused();
  await expect(formAlert).toHaveAttribute("tabindex", "-1");
});

test("a save whose response is lost is retried without a second job (M3)", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  const serial = `IDEM-${uid()}`;
  await openForm(page);
  await createCustomer(page, `Idempotenza ${uid()}`);
  await page.getByRole("radio", { name: "HDD" }).click();
  await page.getByLabel("Seriale").fill(serial);
  await page.getByLabel("Descrizione del problema").fill("Risposta persa al primo salvataggio");
  // the live serial check has settled (a late check would find the job the dropped save created)
  await expect(page.getByRole("img", { name: "Seriale nuovo" })).toBeVisible();
  // the server creates the job, the browser never sees the answer
  let dropped = false;
  await page.route("**/w/rd/nuova", async (r) => {
    if (r.request().method() !== "POST" || dropped) return r.continue();
    dropped = true;
    await r.fetch();
    await r.abort();
  });
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pratica non salvata" })).toBeVisible();
  expect(dropped).toBe(true);
  // the retry gets the same job back, not "Seriale già registrato"
  await save(page);
  await expect(page.getByText(serial)).toBeVisible();
  await expect(page.getByText("Altre pratiche con questo dispositivo")).toHaveCount(0);
});

test("the offered draft is not overwritten by a first edit before the user chooses (M2)", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  await openForm(page);
  await page.getByLabel("Descrizione del problema").fill("Bozza originale da tenere");
  await expect.poll(() => rdDraft(page)).toContain("Bozza originale da tenere");

  await page.reload();
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Descrizione del problema").fill("Testo nuovo");
  // the new work is autosaved on its own key; the offered draft is untouched
  await expect.poll(() => rdDraft(page, "new")).toContain("Testo nuovo");
  expect(await rdDraft(page)).toContain("Bozza originale da tenere");

  // a reload (or an evicted PWA) loses neither: the new work is back and the old draft still offered (I1)
  await page.reload();
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Descrizione del problema")).toHaveValue("Testo nuovo");

  await page.getByRole("button", { name: "Riprendi bozza" }).click();
  await expect(page.getByLabel("Descrizione del problema")).toHaveValue("Bozza originale da tenere");
  await expect.poll(() => rdDraft(page, "new")).toBe("");

  // choosing "Scarta" keeps what was typed meanwhile, and only then saves it
  await page.reload();
  await expect(page.getByRole("button", { name: "Scarta" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Descrizione del problema").fill("Ricomincio da capo");
  await page.getByRole("button", { name: "Scarta" }).click();
  await expect.poll(() => rdDraft(page)).toContain("Ricomincio da capo");
  expect(await rdDraft(page, "new")).toBe("");
});

test("a ?da= prefill does not silently replace an existing repair draft (M2)", async ({ page }) => {
  test.slow(); // one full intake plus two form loads
  await openForm(page, "re");
  await page.getByLabel("Descrizione del problema").fill("Bozza riparazione in corso");
  await expect.poll(() => wsDraft(page, "re")).toContain("Bozza riparazione in corso");

  const rd = await createJobViaIntake(page);
  await page.goto(`/w/re/nuova?da=${rd.url.split("/").pop()}`);
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("selected-customer")).toContainText(rd.name);
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible();
  await page.getByLabel("Descrizione del problema").fill("Riparazione PCB collegata");
  await expect.poll(() => wsDraft(page, "re", "new")).toContain("Riparazione PCB collegata");
  expect(await wsDraft(page, "re")).toContain("Bozza riparazione in corso");
  await page.getByRole("button", { name: "Scarta" }).click();
  await expect.poll(() => wsDraft(page, "re")).toContain("Riparazione PCB collegata");
});

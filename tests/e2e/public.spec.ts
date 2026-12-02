import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid, type Created } from "./helpers";

const EURO = (n: string) => new RegExp(`${n.replace(".", "\\.")}\\s€`);

/** An operator in a separate browser context (the test's own `page` is the logged-out customer). */
async function operator(browser: Browser): Promise<Page> {
  const op = await browser.newPage();
  await login(op, ADMIN);
  return op;
}

async function openJob(op: Page, job: Created) {
  await op.goto(job.url);
  await expect(op.getByRole("heading", { level: 1, name: job.code })).toBeVisible();
  await expect(op.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** "Invia preventivo" / "Aggiorna preventivo" from the job page quote card. */
async function sendQuote(op: Page, job: Created, amount: string, description: string) {
  await openJob(op, job);
  const card = op.getByRole("region", { name: "Preventivo" });
  await card.getByRole("button", { name: /^(Invia|Aggiorna) preventivo$/ }).click();
  const dialog = op.getByRole("dialog");
  await dialog.getByLabel("Importo").fill(amount);
  await dialog.getByLabel("Descrizione").fill(description);
  await dialog.getByRole("button", { name: "Invia preventivo" }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText(EURO(amount));
  await expect(op.getByTestId("job-status")).toHaveText("Preventivo inviato");
}

/** The public link, read from the quote email in the outbox (what the customer clicks). */
async function publicLink(job: Created): Promise<string> {
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  let link = "";
  await expect
    .poll(() => {
      for (const f of readdirSync(outbox).filter((x) => x.endsWith(".json"))) {
        const m = JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string; text: string };
        if (m.to !== job.email || !m.subject.includes(job.code)) continue;
        const hit = m.text.match(/https?:\/\/\S+\/s\/[\w-]+/);
        if (hit) link = hit[0];
      }
      return link;
    })
    .not.toBe("");
  return new URL(link).pathname;
}

async function openPublic(page: Page, link: string) {
  const res = await page.goto(link);
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  return res!;
}

async function respond(page: Page, name: string, decision: "Approvo il preventivo" | "Rifiuto") {
  await page.getByLabel("Nome e cognome").fill(name);
  await page.getByRole("button", { name: decision, exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(name);
  await confirm.getByRole("button", { name: decision === "Rifiuto" ? "Sì, rifiuto" : "Sì, approvo" }).click();
}

test("public page shows the job without serial, password or contacts", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Recupero completo dei dati con sostituzione testine");
  const link = await publicLink(job);

  const res = await openPublic(page, link);
  expect(res.status()).toBe(200);
  expect(res.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.code);
  await expect(page.getByText("HDD")).toBeVisible();
  await expect(page.getByText(EURO("250,00")).first()).toBeVisible();
  await expect(page.getByText("Recupero completo dei dati con sostituzione testine")).toBeVisible();
  // neither the HTML nor the RSC payload carries private data
  const html = await page.content();
  for (const secret of [job.serial, "pin-4321", job.email, "1234567", "Il disco ticchetta", "Admin Test"]) {
    expect(html).not.toContain(secret);
  }

  const nf = await page.goto(`/s/sconosciuto${uid()}`);
  expect(nf!.status()).toBe(404);
  await expect(page.getByText("Pratica non trovata")).toBeVisible();
  await op.close();
});

test("customer approves the quote from the link", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Recupero completo dei dati");
  const link = await publicLink(job);

  await openPublic(page, link);
  // a name is required before confirming
  await page.getByRole("button", { name: "Approvo il preventivo" }).click();
  await expect(page.getByText("Inserisci nome e cognome")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await respond(page, "Mario Rossi", "Approvo il preventivo");
  await expect(page.getByText("Grazie, abbiamo registrato la tua approvazione")).toBeVisible();
  await expect(page.getByTestId("public-status")).toHaveText("Approvato");
  await expect(page.getByRole("button", { name: "Approvo il preventivo" })).toHaveCount(0);

  // the operator sees the outcome and who answered
  await openJob(op, job);
  await expect(op.getByTestId("job-status")).toHaveText("Approvato");
  const card = op.getByRole("region", { name: "Preventivo" });
  await expect(card).toContainText("Approvato");
  await expect(card).toContainText("Mario Rossi");
  await expect(card).toContainText("link");

  // revising an answered quote warns, then archives the answer in the timeline
  await card.getByRole("button", { name: "Aggiorna preventivo" }).click();
  const dialog = op.getByRole("dialog");
  await expect(dialog.getByTestId("quote-revision-warning")).toContainText("tornerà da «Approvato» a «Preventivo inviato»");
  await expect(dialog.getByTestId("quote-revision-warning")).toContainText("verrà archiviata");
  await dialog.getByLabel("Importo").fill("320,00");
  await dialog.getByRole("button", { name: "Invia preventivo" }).click();
  await expect(dialog).toBeHidden();
  await expect(op.getByTestId("job-status")).toHaveText("Preventivo inviato");
  await expect(op.getByRole("list", { name: "Cronologia" })).toContainText(
    /Risposta al preventivo v1 \(250,00\s€\) archiviata per l'invio della versione 2: approvato da Mario Rossi, via link/,
  );
  await op.close();
});

test("an answer after the job was cancelled shows that the quote is closed", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "180,00", "Sostituzione PCB");
  const link = await publicLink(job);
  await openPublic(page, link);

  // meanwhile the operator cancels the job
  await openJob(op, job);
  await op.getByRole("region", { name: "Intestazione pratica" }).getByRole("button", { name: "Cambia stato" }).click();
  await op.getByRole("menuitem", { name: "Annullato" }).click();
  await op.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  await expect(op.getByTestId("job-status")).toHaveText("Annullato");

  await respond(page, "Mario Rossi", "Approvo il preventivo");
  const outcome = page.getByTestId("quote-outcome");
  await expect(outcome).toContainText("Il preventivo non è più in attesa di risposta");
  await expect(outcome).toBeFocused();
  await expect(page.getByTestId("public-status")).toHaveText("Annullato");
  await expect(page.getByRole("button", { name: "Approvo il preventivo" })).toHaveCount(0);
  await op.close();
});

test("an outdated quote shows the new amount instead of recording the answer", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Prima stima");
  const link = await publicLink(job);

  await openPublic(page, link); // the customer still has v1 open…
  await sendQuote(op, job, "300,00", "Stima rivista dopo l'apertura"); // …while the operator revises it

  await respond(page, "Mario Rossi", "Approvo il preventivo");
  await expect(page.getByText("Il preventivo è stato aggiornato")).toBeVisible();
  await expect(page.getByTestId("quote-outcome")).toContainText(EURO("300,00"));
  await expect(page.getByTestId("public-status")).toHaveText("Preventivo inviato");

  // the revision is in the operator timeline and the answer is still pending
  await openJob(op, job);
  await expect(op.getByRole("list", { name: "Cronologia" })).toContainText("Preventivo aggiornato");
  await expect(op.getByRole("region", { name: "Preventivo" })).toContainText("In attesa di risposta");

  // the customer can now answer the current version
  await respond(page, "Mario Rossi", "Rifiuto");
  await expect(page.getByText("Abbiamo registrato il rifiuto del preventivo")).toBeVisible();
  await expect(page.getByTestId("public-status")).toHaveText("Rifiutato");
  await op.close();
});

test("status menu routes 'Preventivo inviato' to the quote dialog; operator records a phone answer", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);
  const header = page.getByRole("region", { name: "Intestazione pratica" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Preventivo inviato" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Importo")).toBeVisible();
  // amount validation
  await dialog.getByLabel("Importo").fill("0");
  await dialog.getByLabel("Descrizione").fill("Sostituzione PCB");
  await dialog.getByRole("button", { name: "Invia preventivo" }).click();
  await expect(dialog).toContainText("L'importo deve essere maggiore di zero");
  await dialog.getByLabel("Importo").fill("1.250,50");
  await dialog.getByRole("button", { name: "Invia preventivo" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("job-status")).toHaveText("Preventivo inviato");
  const card = page.getByRole("region", { name: "Preventivo" });
  await expect(card).toContainText(EURO("1250,50")); // it-IT does not group 4-digit amounts

  // while the quote is pending, "Rifiutato" from the status menu opens "Registra risposta"
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Rifiutato" }).click();
  const viaMenu = page.getByRole("dialog");
  await expect(viaMenu.getByRole("heading", { name: "Registra risposta" })).toBeVisible();
  await expect(viaMenu.getByRole("radio", { name: "Rifiutato" })).toBeChecked();
  await viaMenu.getByRole("button", { name: "Annulla" }).click();
  await expect(viaMenu).toBeHidden();

  await card.getByRole("button", { name: "Registra risposta" }).click();
  const rec = page.getByRole("dialog");
  await rec.getByRole("radio", { name: "Rifiutato" }).click();
  await rec.getByRole("radio", { name: "Telefono" }).click();
  await rec.getByRole("button", { name: "Registra" }).click();
  await expect(rec).toBeHidden();
  await expect(page.getByTestId("job-status")).toHaveText("Rifiutato");
  await expect(card).toContainText("Rifiutato");
  await expect(card).toContainText("telefono");
});

import { expect, type Page } from "@playwright/test";

export const ADMIN = { email: "admin@test.local", password: "Test-Password-1" };
export const OPERATOR = { email: "operatore@test.local", password: "Test-Password-1" };

export async function login(page: Page, user: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 }); // enabled only once the form is hydrated
  await submit.click();
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible({ timeout: 20_000 });
}

export const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

export type Created = { url: string; code: string; serial: string; email: string; name: string };

/** Fills the RD intake form (already open) with a new customer, up to the save buttons. */
export async function fillIntake(page: Page) {
  const id = uid();
  const name = `Pratica Test ${id}`;
  const email = `cliente-${id.toLowerCase()}@example.com`;
  const serial = `JOB-${id}`;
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
  return { name, email, serial };
}

/** Creates an RD job through the intake form (customer with email + phone, RD password "pin-4321"). */
export async function createJobViaIntake(page: Page): Promise<Created> {
  await page.goto("/w/rd/nuova");
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled({ timeout: 30_000 });
  const { name, email, serial } = await fillIntake(page);
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page).toHaveURL(/\/pratiche\/[^/?]+$/, { timeout: 30_000 });
  const code = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  return { url: new URL(page.url()).pathname, code, serial, email, name };
}

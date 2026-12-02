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

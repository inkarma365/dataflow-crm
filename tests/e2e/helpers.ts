import { expect, type Page } from "@playwright/test";

export const ADMIN = { email: "admin@test.local", password: "Test-Password-1" };
export const OPERATOR = { email: "operatore@test.local", password: "Test-Password-1" };

export async function login(page: Page, user: { email: string; password: string }) {
  // networkidle: make sure the form is hydrated before submitting (otherwise WebKit does a native submit)
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
}

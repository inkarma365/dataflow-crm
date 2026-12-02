import { expect, test } from "@playwright/test";
import { ADMIN, OPERATOR, login } from "./helpers";

test("desktop shows sidebar items", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  await login(page, ADMIN);
  const nav = page.locator('[data-sidebar="sidebar"]');
  for (const name of ["Oggi", "Recupero dati", "Riparazioni", "Calendario", "Clienti", "Impostazioni"]) {
    await expect(nav.getByRole("link", { name })).toBeVisible();
  }
  await nav.getByRole("link", { name: "Calendario" }).click();
  await expect(page).toHaveURL(/\/calendario$/);
  await expect(nav.getByRole("link", { name: "Calendario" })).toHaveAttribute("data-active", "true");
  await nav.getByRole("button", { name: "Nuova presa in carico" }).click();
  await page.getByRole("menuitem", { name: "Riparazioni" }).click();
  await expect(page).toHaveURL(/\/w\/re\/nuova$/);
});

test("mobile shows bottom nav and + opens workspace choice", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await login(page, ADMIN);
  const bar = page.getByRole("navigation", { name: "Navigazione principale" });
  for (const name of ["Oggi", "Recupero", "Riparazioni", "Calendario"]) {
    await expect(bar.getByRole("link", { name })).toBeVisible();
  }
  await bar.getByRole("button", { name: "Nuova presa in carico" }).click();
  await page.getByRole("link", { name: "Recupero dati" }).click();
  await expect(page).toHaveURL(/\/w\/rd\/nuova$/);
  await expect(page.getByRole("heading", { name: "Nuova presa in carico — Recupero dati" })).toBeVisible();
});

test("mobile user menu has Clienti, Impostazioni (admin), theme and Esci", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await login(page, ADMIN);
  await page.getByRole("button", { name: "Menu utente" }).click();
  await expect(page.getByRole("menuitem", { name: "Clienti" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Impostazioni" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Esci" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("operator does not see Impostazioni", async ({ page, isMobile }) => {
  await login(page, OPERATOR);
  if (isMobile) await page.getByRole("button", { name: "Menu utente" }).click();
  await expect(page.getByRole("link", { name: "Clienti" }).or(page.getByRole("menuitem", { name: "Clienti" })).first()).toBeVisible();
  await expect(page.getByText("Impostazioni")).toHaveCount(0);
});

test("unknown workspace is 404", async ({ page }) => {
  await login(page, ADMIN);
  const res = await page.goto("/w/xx");
  expect(res?.status()).toBe(404);
});

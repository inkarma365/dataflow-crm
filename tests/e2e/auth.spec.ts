import { expect, test } from "@playwright/test";
import { ADMIN, OPERATOR, login } from "./helpers";

test("redirects to login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("logs in", async ({ page }) => {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
});

test("wrong password shows error", async ({ page }) => {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill("sbagliata-123");
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page.getByText("Email o password non corretti")).toBeVisible();
});

test("healthz public", async ({ request }) => {
  const res = await request.get("/api/healthz");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("protected non-root path redirects to login", async ({ page }) => {
  for (const p of ["/clienti", "/pratiche/123", "/impostazioni"]) {
    await page.goto(p);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("sign-up is disabled", async ({ request }) => {
  const email = `nuovo-${Date.now()}@test.local`;
  const res = await request.post("/api/auth/sign-up/email", {
    data: { email, password: "Test-Password-1", name: "Nuovo" },
  });
  expect(res.ok()).toBe(false);
  const login = await request.post("/api/auth/sign-in/email", {
    data: { email, password: "Test-Password-1" },
  });
  expect(login.ok()).toBe(false);
});

test("operator is forbidden on admin page", async ({ page }) => {
  await login(page, OPERATOR);
  const res = await page.goto("/impostazioni");
  expect(res?.status()).toBe(403);
  await expect(page.getByText("Non hai i permessi")).toBeVisible();
});

test("admin sees admin page", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/impostazioni");
  await expect(page.getByRole("heading", { name: "Impostazioni" })).toBeVisible();
});

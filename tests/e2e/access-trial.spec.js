import { test, expect } from "@playwright/test";

test("trial pill visible on day 2 of trial", async ({ page }) => {
  const firstLaunch = Date.now() - 2 * 24 * 60 * 60 * 1000;
  await page.addInitScript((ts) => {
    localStorage.setItem("speakeasy_trial_initialized_v1", "1");
    localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
    if (navigator.serviceWorker?.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister()));
    }
  }, firstLaunch);

  await page.goto("/");
  await expect(page.locator("#licenseBanner")).toHaveAttribute("data-access", "full", { timeout: 15000 });
  await expect(page.locator("#trialPill")).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#trialPill")).toContainText(/Trial:/);
});

test("unlock modal opens after trial from gated action", async ({ page }) => {
  const firstLaunch = Date.now() - 4 * 24 * 60 * 60 * 1000;
  await page.addInitScript((ts) => {
    localStorage.setItem("speakeasy_trial_initialized_v1", "1");
    localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
  }, firstLaunch);

  await page.goto("/");
  await page.locator("#btnOpenSettings").click();
  await expect(page.locator("#unlockModal")).toBeVisible();
  await expect(page.locator("#btnBuyUnlock")).toBeVisible();
});
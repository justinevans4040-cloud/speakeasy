import { test, expect } from "@playwright/test";

test("Buy on Payhip uses Capacitor Browser.open when registered", async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.__browserOpens = [];
    globalThis.Capacitor = {
      getPlatform: () => "android",
      Plugins: {
        Browser: {
          open(opts) {
            globalThis.__browserOpens.push(opts);
            return Promise.resolve();
          },
        },
      },
    };
  });

  const firstLaunch = Date.now() - 5 * 24 * 60 * 60 * 1000;
  await page.addInitScript((ts) => {
    localStorage.setItem("speakeasy_trial_initialized_v1", "1");
    localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
  }, firstLaunch);

  await page.goto("/");
  await page.locator("#btnOpenSettings").click();
  await expect(page.locator("#unlockModal")).toBeVisible();
  await expect(page.locator("#unlockAndroidBlock")).toBeVisible();

  await page.locator("#btnBuyUnlock").click();
  const opens = await page.evaluate(() => globalThis.__browserOpens);
  expect(opens.length).toBe(1);
  expect(opens[0].url).toMatch(/^https:\/\/payhip\.com\//);
});
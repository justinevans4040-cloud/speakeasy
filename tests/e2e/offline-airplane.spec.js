import { test, expect } from "@playwright/test";

test.describe("offline airplane mode (bundled assets)", () => {
  test.beforeEach(async ({ context, page }) => {
    await page.addInitScript(() => {
      if (navigator.serviceWorker?.getRegistrations) {
        navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister()));
      }
    });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) {
        return route.continue();
      }
      return route.abort("blockedbyclient");
    });
  });

  test("loads shell and uses transcript editing during trial without network", async ({ page }) => {
    const firstLaunch = Date.now() - 24 * 60 * 60 * 1000;
    await page.addInitScript((ts) => {
      localStorage.setItem("speakeasy_trial_initialized_v1", "1");
      localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
    }, firstLaunch);

    await page.goto("/");
    await expect(page.locator("#dictationView")).toBeVisible();
    await expect(page.locator("#trialPill")).toBeVisible({ timeout: 15000 });

    const editor = page.locator("#transcriptEditor");
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await editor.click();
    await page.keyboard.type("Offline dictation room test.");
    await expect(page.locator("#wordCount")).toContainText(/[1-9]/);

    const failedExternal = [];
    page.on("requestfailed", (req) => {
      const u = req.url();
      if (!u.includes("127.0.0.1") && !u.includes("localhost")) failedExternal.push(u);
    });
    await page.waitForTimeout(500);
    expect(failedExternal.filter((u) => u.includes("wakeforged.com"))).toHaveLength(0);
  });

  test("preview mode and unlock UI work offline after trial ends", async ({ page }) => {
    const firstLaunch = Date.now() - 5 * 24 * 60 * 60 * 1000;
    await page.addInitScript((ts) => {
      localStorage.setItem("speakeasy_trial_initialized_v1", "1");
      localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
    }, firstLaunch);

    await page.goto("/");
    await expect(page.locator("#trialPill")).toBeHidden();
    await page.locator("#btnMic").click();
    await expect(page.locator("#unlockModal")).toBeVisible();
    await expect(page.locator("#btnBuyUnlock")).toBeVisible();
  });
});
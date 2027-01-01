import { test, expect } from "@playwright/test";

test.describe("offline bundled Whisper ASR", () => {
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

  test("click #btnMic with no external network and transcribe bundled audio", async ({ page }) => {
    const firstLaunch = Date.now() - 24 * 60 * 60 * 1000;
    await page.addInitScript((ts) => {
      localStorage.setItem("speakeasy_trial_initialized_v1", "1");
      localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
    }, firstLaunch);

    await page.goto("/");
    await expect(page.locator("#licenseBanner")).toHaveAttribute("data-access", "full", { timeout: 20_000 });

    await page.locator("#btnMic").click();
    await expect(page.locator("#statusText")).not.toHaveText(/Model Download Failed|Initialization Error/i, {
      timeout: 240_000,
    });
    await expect(page.locator("#btnMic")).toHaveClass(/listening/, { timeout: 240_000 });

    await page.waitForTimeout(12_000);
    await page.locator("#btnMic").click();

    const editor = page.locator("#transcriptEditor");
    await expect(editor).toContainText(/country|Americans|President/i, { timeout: 240_000 });
  });
});
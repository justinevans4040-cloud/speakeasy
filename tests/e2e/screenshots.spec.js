import { test, expect } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

const headSha = process.env.HEAD_SHA || execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
const outRoot = existsSync("/cursor/stores/self")
  ? join("/cursor/stores/self/screens", headSha)
  : join(process.cwd(), "playwright-screenshots", headSha);

function dirFor(viewport) {
  const d = join(outRoot, `${viewport.width}x${viewport.height}`);
  mkdirSync(d, { recursive: true });
  return d;
}

async function seedTrial(page, daysAgo) {
  const firstLaunch = Date.now() - daysAgo * 24 * 60 * 60 * 1000;
  await page.addInitScript((ts) => {
    localStorage.setItem("speakeasy_trial_initialized_v1", "1");
    localStorage.setItem("speakeasy_trial_first_launch_v1", String(ts));
  }, firstLaunch);
}

async function capture(page, name, viewport) {
  const dir = dirFor(viewport);
  await page.setViewportSize(viewport);
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

const viewports = [
  { width: 412, height: 915, label: "mobile" },
  { width: 1280, height: 800, label: "desktop" },
];

for (const vp of viewports) {
  test(`screens: ${vp.label}`, async ({ page }) => {
    await page.addInitScript(() => {
      if (navigator.serviceWorker?.getRegistrations) {
        navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister()));
      }
    });

    await seedTrial(page, 1);
    await page.goto("/");
    await expect(page.locator("#dictationView")).toBeVisible({ timeout: 15_000 });
    await capture(page, "01-main-trial-pill", vp);
    await expect(page.locator("#trialPill")).toBeVisible();

    await page.locator("#btnMic").click();
    await page.waitForTimeout(800);
    await capture(page, "02-dictating", vp);

    await page.locator("#transcriptEditor").click();
    await page.keyboard.type("ForgeFront SpeakEasy screenshot transcript.");
    await capture(page, "03-transcript", vp);
    if (await page.locator("#btnMic").evaluate((el) => el.classList.contains("listening"))) {
      await page.locator("#btnMic").click();
    }

    await page.locator("#btnOpenSettings").click();
    await expect(page.locator("#settingsView")).toBeVisible();
    await capture(page, "04-settings", vp);
    await page.locator("#btnBackToDictation").click();

    await seedTrial(page, 5);
    await page.reload();
    await page.locator("#btnOpenSettings").click();
    await expect(page.locator("#unlockModal")).toBeVisible();
    await capture(page, "05-expired-unlock", vp);
    await page.locator("#btnContinuePreview").click();

    await page.addInitScript(() => {
      localStorage.setItem("speakeasy_payhip_unlocked_v1", "1");
      globalThis.Capacitor = { getPlatform: () => "android" };
    });
    await page.goto("/");
    await expect(page.locator("#licenseBanner")).toHaveAttribute("data-access", "full", { timeout: 15_000 });
    await capture(page, "06-unlocked", vp);
  });
}
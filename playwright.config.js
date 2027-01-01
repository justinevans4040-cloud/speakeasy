import { defineConfig } from "@playwright/test";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const sampleWav = resolve(root, "web/test-fixtures/sample-en.wav");

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "off",
  },
  webServer: {
    command: "node scripts/e2e-server.mjs",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
  },
  projects: [
    {
      name: "default",
      testIgnore: ["**/offline-dictation.spec.js", "**/screenshots.spec.js"],
    },
    {
      name: "offline-asr",
      testMatch: "**/offline-dictation.spec.js",
      use: {
        permissions: ["microphone"],
        launchOptions: {
          args: [
            "--use-fake-device-for-media-stream",
            `--use-file-for-fake-audio-capture=${sampleWav}`,
          ],
        },
      },
    },
    {
      name: "screenshots",
      testMatch: "**/screenshots.spec.js",
    },
  ],
});
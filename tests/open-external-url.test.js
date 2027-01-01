import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { openExternalUrl } from "../web/lib/open-external-url.js";

describe("openExternalUrl", () => {
  let opened;
  const originalWindow = globalThis.window;
  const originalCapacitor = globalThis.Capacitor;

  beforeEach(() => {
    opened = null;
    globalThis.window = {
      open(url) {
        opened = { via: "window", url };
      },
    };
    delete globalThis.Capacitor;
  });

  afterEach(() => {
    globalThis.window = originalWindow;
    if (originalCapacitor) globalThis.Capacitor = originalCapacitor;
    else delete globalThis.Capacitor;
  });

  it("uses Capacitor Browser plugin on Android when registered", async () => {
    let called = null;
    globalThis.Capacitor = {
      Plugins: {
        Browser: {
          open(opts) {
            called = opts;
            return Promise.resolve();
          },
        },
      },
    };
    await openExternalUrl("https://payhip.com/b/lt21w");
    assert.deepEqual(called, { url: "https://payhip.com/b/lt21w" });
    assert.equal(opened, null);
  });

  it("falls back to window.open on web", async () => {
    await openExternalUrl("https://payhip.com/b/lt21w");
    assert.equal(opened?.via, "window");
    assert.equal(opened?.url, "https://payhip.com/b/lt21w");
  });
});
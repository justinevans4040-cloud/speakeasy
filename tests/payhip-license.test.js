import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifyPayhipLicense } from "../web/lib/payhip-license.js";

function mockFetch(handler) {
  return async (url, options) => handler(url, options);
}

describe("payhip license verify", () => {
  it("accepts valid enabled license", async () => {
    const result = await verifyPayhipLicense(
      "GOOD-KEY",
      "secret",
      mockFetch(async () => ({
        ok: true,
        json: async () => ({ success: true, enabled: true, valid: true }),
      })),
    );
    assert.equal(result.ok, true);
  });

  it("rejects invalid license", async () => {
    const result = await verifyPayhipLicense(
      "BAD-KEY",
      "secret",
      mockFetch(async () => ({
        ok: true,
        json: async () => ({ success: false, enabled: false }),
      })),
    );
    assert.equal(result.ok, false);
    assert.ok(["invalid", "disabled"].includes(result.reason));
  });

  it("rejects disabled license", async () => {
    const result = await verifyPayhipLicense(
      "OFF-KEY",
      "secret",
      mockFetch(async () => ({
        ok: true,
        json: async () => ({ success: true, enabled: false }),
      })),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "disabled");
  });

  it("surfaces network errors", async () => {
    const result = await verifyPayhipLicense(
      "KEY",
      "secret",
      mockFetch(async () => {
        throw new Error("offline");
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "network");
  });

  it("never unlocks on unknown response", async () => {
    const result = await verifyPayhipLicense(
      "KEY",
      "secret",
      mockFetch(async () => ({
        ok: true,
        json: async () => ({ maybe: true }),
      })),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "unknown_response");
  });
});
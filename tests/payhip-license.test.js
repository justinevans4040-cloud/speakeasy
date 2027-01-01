import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifyPayhipLicense } from "../web/lib/payhip-license.js";

function mockFetch(handler) {
  return async (url, options) => handler(url, options);
}

describe("payhip license verify", () => {
  it("accepts real Payhip 200 shape (data.enabled, no valid field)", async () => {
    const result = await verifyPayhipLicense(
      "GOOD-KEY",
      "secret",
      mockFetch(async () => ({
        status: 200,
        ok: true,
        json: async () => ({
          data: { enabled: true, license_key: "GOOD-KEY", uses: 1 },
        }),
      })),
    );
    assert.equal(result.ok, true);
  });

  it("rejects real Payhip 400 invalid shape (data array)", async () => {
    const result = await verifyPayhipLicense(
      "BAD-KEY",
      "secret",
      mockFetch(async () => ({
        status: 400,
        ok: false,
        json: async () => ({ data: [], error: true }),
      })),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "invalid");
  });

  it("rejects disabled license in 200 body", async () => {
    const result = await verifyPayhipLicense(
      "OFF-KEY",
      "secret",
      mockFetch(async () => ({
        status: 200,
        ok: true,
        json: async () => ({ data: { enabled: false, license_key: "OFF-KEY" } }),
      })),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "invalid");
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
        status: 200,
        ok: true,
        json: async () => ({ data: [] }),
      })),
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "invalid");
  });
});
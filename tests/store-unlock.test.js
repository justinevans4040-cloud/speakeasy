import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveUnlockFromStoreStatus } from "../web/lib/store-unlock.js";
import { mapPurchaseResult } from "../electron/lib/store-unlock.cjs";

describe("store unlock resolution", () => {
  const catalog = {
    products: [
      {
        storeId: "9ABCDEFGHIJK",
        offerToken: "unlock_full_version",
        title: "Unlock full version",
        formattedPrice: "$9.99",
      },
    ],
    addOnLicenses: [{ skuStoreId: "9ABCDEFGHIJK", offerToken: "unlock_full_version", isActive: true }],
  };

  it("owned when active addon license matches token", () => {
    const r = resolveUnlockFromStoreStatus(catalog, { addonToken: "unlock_full_version" });
    assert.equal(r.owned, true);
    assert.equal(r.storeId, "9ABCDEFGHIJK");
  });

  it("not owned without active license", () => {
    const r = resolveUnlockFromStoreStatus(
      { ...catalog, addOnLicenses: [{ offerToken: "unlock_full_version", isActive: false }] },
      { addonToken: "unlock_full_version" },
    );
    assert.equal(r.owned, false);
  });

  it("prefers explicit store id override", () => {
    const r = resolveUnlockFromStoreStatus(
      { products: [{ storeId: "OTHERID12345", offerToken: "other" }], addOnLicenses: [] },
      { addonStoreId: "OTHERID12345", addonToken: "unlock_full_version" },
    );
    assert.equal(r.storeId, "OTHERID12345");
  });
});

describe("store purchase mapping", () => {
  it("maps success", () => {
    assert.equal(mapPurchaseResult({ status: "Succeeded" }).ok, true);
  });
  it("maps cancelled", () => {
    const r = mapPurchaseResult({ status: "NotPurchased" });
    assert.equal(r.ok, false);
    assert.equal(r.cancelled, true);
  });
  it("maps network error", () => {
    const r = mapPurchaseResult({ status: "NetworkError" });
    assert.equal(r.networkError, true);
  });
});
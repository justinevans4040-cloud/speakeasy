import { STORE_ADDON_ID, STORE_ADDON_TOKEN } from "./build-config.js";

/**
 * Resolve the Unlock full version add-on from a Microsoft Store status payload.
 * @param {object|null} status
 * @param {{ addonToken?: string, addonStoreId?: string }} [options]
 */
export function resolveUnlockFromStoreStatus(status, options = {}) {
  const addonToken = (options.addonToken ?? STORE_ADDON_TOKEN).toLowerCase();
  const explicitId = (options.addonStoreId ?? STORE_ADDON_ID).trim();

  const products = Array.isArray(status?.products) ? status.products : [];
  const addOnLicenses = Array.isArray(status?.addOnLicenses) ? status.addOnLicenses : [];

  let product = null;
  if (explicitId) {
    product = products.find((p) => p.storeId === explicitId || p.skuStoreId === explicitId) ?? null;
  }
  if (!product) {
    product =
      products.find((p) => String(p.offerToken || p.inAppOfferToken || "").toLowerCase() === addonToken) ??
      null;
  }

  const storeId = product?.storeId ?? (explicitId || null);
  const activeLicense = addOnLicenses.find((l) => {
    if (!l?.isActive) return false;
    if (storeId && (l.skuStoreId === storeId || l.storeId === storeId)) return true;
    return String(l.offerToken || "").toLowerCase() === addonToken;
  });

  const owned = Boolean(activeLicense?.isActive);

  return {
    owned,
    storeId,
    formattedPrice: product?.formattedPrice ?? product?.price ?? null,
    title: product?.title ?? "Unlock full version",
    offerToken: product?.offerToken ?? product?.inAppOfferToken ?? addonToken,
    catalogError: status?.catalogError ?? null,
    licenseError: status?.licenseError ?? null,
    packaged: status?.packaged ?? status?.storeAvailable ?? null,
  };
}
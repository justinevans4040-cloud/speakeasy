'use strict';

const DEFAULT_TOKEN = process.env.STORE_ADDON_TOKEN || 'unlock_full_version';
const EXPLICIT_ID = (process.env.STORE_ADDON_ID || '').trim();

function resolveUnlockFromStoreStatus(status, options = {}) {
  const addonToken = (options.addonToken ?? DEFAULT_TOKEN).toLowerCase();
  const explicitId = (options.addonStoreId ?? EXPLICIT_ID).trim();

  const products = Array.isArray(status?.products) ? status.products : [];
  const addOnLicenses = Array.isArray(status?.addOnLicenses) ? status.addOnLicenses : [];

  let product = null;
  if (explicitId) {
    product = products.find((p) => p.storeId === explicitId || p.skuStoreId === explicitId) ?? null;
  }
  if (!product) {
    product =
      products.find((p) => String(p.offerToken || p.inAppOfferToken || '').toLowerCase() === addonToken) ??
      null;
  }

  const storeId = product?.storeId || explicitId || null;
  const activeLicense = addOnLicenses.find((l) => {
    if (!l?.isActive) return false;
    if (storeId && (l.skuStoreId === storeId || l.storeId === storeId)) return true;
    return String(l.offerToken || '').toLowerCase() === addonToken;
  });

  return {
    owned: Boolean(activeLicense?.isActive),
    storeId,
    formattedPrice: product?.formattedPrice ?? null,
    title: product?.title ?? 'Unlock full version',
    offerToken: product?.offerToken ?? product?.inAppOfferToken ?? addonToken,
    catalogError: status?.catalogError ?? null,
    licenseError: status?.licenseError ?? null,
    packaged: status?.packaged ?? status?.storeAvailable ?? null,
  };
}

function mapPurchaseResult(result) {
  const status = result?.status ?? 'Unknown';
  if (status === 'Succeeded' || status === 'AlreadyPurchased') {
    return { ok: true, status, cancelled: false, networkError: false };
  }
  if (status === 'NotPurchased') return { ok: false, cancelled: true, networkError: false };
  if (status === 'NetworkError') return { ok: false, cancelled: false, networkError: true };
  return {
    ok: false,
    cancelled: false,
    networkError: false,
    message: `Microsoft Store reported: ${status}`,
    extendedError: result?.extendedError ?? null,
  };
}

module.exports = { resolveUnlockFromStoreStatus, mapPurchaseResult };
export const PAYHIP_UNLOCK_KEY = "speakeasy_payhip_unlocked_v1";

/**
 * @param {string} licenseKey
 * @param {string} productSecret
 * @param {typeof fetch} fetchImpl
 */
export async function verifyPayhipLicense(licenseKey, productSecret, fetchImpl) {
  const key = String(licenseKey || "").trim();
  if (!key) return { ok: false, reason: "empty_key" };
  if (!String(productSecret || "").trim()) return { ok: false, reason: "missing_secret" };

  const url = `https://payhip.com/api/v2/license/verify?license_key=${encodeURIComponent(key)}`;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { "product-secret-key": String(productSecret).trim() },
    });

    let body = null;
    try {
      body = await response.json();
    } catch {
      return { ok: false, reason: "invalid_json" };
    }

    if (!response.ok) {
      return { ok: false, reason: "http_error", status: response.status, body };
    }

    const enabled =
      body?.enabled === true ||
      body?.data?.enabled === true ||
      body?.license?.enabled === true;

    const validFlag =
      body?.valid === true ||
      body?.success === true ||
      body?.data?.valid === true ||
      body?.status === "valid";

    const invalid =
      body?.valid === false ||
      body?.success === false ||
      body?.enabled === false ||
      body?.data?.enabled === false;

    if (invalid || body?.disabled === true) {
      return { ok: false, reason: body?.enabled === false || body?.data?.enabled === false ? "disabled" : "invalid", body };
    }

    if ((validFlag || enabled) && enabled !== false) {
      return { ok: true, body };
    }

    return { ok: false, reason: "unknown_response", body };
  } catch (error) {
    return {
      ok: false,
      reason: "network",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
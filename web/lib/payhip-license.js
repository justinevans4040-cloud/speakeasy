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

    if (response.status !== 200) {
      const reason = response.status === 400 ? "invalid" : "http_error";
      return { ok: false, reason, status: response.status, body };
    }

    const data = body?.data;
    if (data && typeof data === "object" && !Array.isArray(data) && data.enabled === true) {
      return { ok: true, body };
    }

    return { ok: false, reason: "invalid", body };
  } catch (error) {
    return {
      ok: false,
      reason: "network",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
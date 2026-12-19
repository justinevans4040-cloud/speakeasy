'use strict';
// Trial + entitlement engine for SpeakEasy.
//
// Model
//   * The app is a free download. On first launch a 72-hour full-access trial starts.
//   * Paid access comes from two Microsoft Store add-ons: a monthly subscription and a
//     one-time "Lifetime" durable. Store licenses are the source of truth for purchases.
//   * The trial record is signed (HMAC-SHA256, key bound to this machine and package) and
//     kept in two places: a file in the app's data folder and a mirror value in the
//     registry (HKCU). Deleting or editing one copy does not restart the trial; the earliest
//     valid start wins. A clock moved backwards does not buy time: elapsed time is measured
//     against the latest time the app has ever seen.
//   * The last verified purchase is cached (signed) so paid users keep access offline:
//     lifetime indefinitely, monthly until the Store expiration date plus a short grace.
const crypto = require('crypto');

const TRIAL_MS = 72 * 60 * 60 * 1000;
const MONTHLY_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 10 * 60 * 1000;
const APP_SALT = 'SpeakEasy/ForgeFront/9NN1J22323MG/trial-v1';

const OFFER_TOKENS = {
  monthly: ['speakeasy_monthly', 'speakeasy.monthly', 'speakeasymonthly', 'speakeasy-monthly'],
  lifetime: ['speakeasy_lifetime', 'speakeasy.lifetime', 'speakeasylifetime', 'speakeasy-lifetime'],
};

function planForToken(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!t) return null;
  if (OFFER_TOKENS.lifetime.includes(t)) return 'lifetime';
  if (OFFER_TOKENS.monthly.includes(t)) return 'monthly';
  return null;
}

function deriveKey(machineId, packageFamily) {
  return crypto.createHash('sha256').update(`${APP_SALT}|${machineId || 'no-machine'}|${packageFamily || 'unpackaged'}`).digest();
}

function sign(key, payload) {
  return crypto.createHmac('sha256', key).update(JSON.stringify(payload)).digest('base64url');
}

function seal(key, payload) {
  return { payload, sig: sign(key, payload) };
}

function unseal(key, sealed) {
  if (!sealed || typeof sealed !== 'object' || !sealed.payload || typeof sealed.sig !== 'string') return null;
  const expected = sign(key, sealed.payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(sealed.sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return sealed.payload;
}

// Mirror format: compact "v1.<trialStart>.<maxSeen>.<sig>" string for the registry.
function encodeMirror(key, trialStart, maxSeen) {
  const p = { t: trialStart, m: maxSeen, k: 'mirror' };
  return `v1.${trialStart}.${maxSeen}.${sign(key, p)}`;
}

function decodeMirror(key, text) {
  const m = /^v1\.(\d{10,16})\.(\d{10,16})\.([A-Za-z0-9_-]+)$/.exec(String(text || '').trim());
  if (!m) return null;
  const p = { t: Number(m[1]), m: Number(m[2]), k: 'mirror' };
  return sign(key, p) === m[3] ? { trialStart: p.t, maxSeen: p.m } : null;
}

/**
 * Pure state transition. Given what is on disk and what the Store says, produce the
 * access decision and the records to write back.
 *
 * @param {object} input
 * @param {Buffer} input.key
 * @param {number} input.now
 * @param {object|null} input.fileRecord  sealed record from disk (or null)
 * @param {string|null} input.mirror      mirror string from the registry (or null)
 * @param {object|null} input.store       normalized Store status (see normalizeStore) or null if unknown
 */
function evaluate({ key, now, fileRecord, mirror, store }) {
  const file = unseal(key, fileRecord);
  const mir = decodeMirror(key, mirror);
  const tamper = [];
  if (fileRecord && !file) tamper.push('file-signature');
  if (mirror && !mir) tamper.push('mirror-signature');

  const starts = [file?.trialStart, mir?.trialStart].filter((v) => Number.isFinite(v) && v > 0);
  const seen = [file?.maxSeen, mir?.maxSeen, now].filter((v) => Number.isFinite(v) && v > 0);
  let maxSeen = Math.max(...seen);
  let trialStart = starts.length ? Math.min(...starts) : null;
  const fresh = trialStart === null;

  if (fresh) {
    if (tamper.length) {
      // A record existed but every copy is invalid: someone edited it. No new trial.
      trialStart = now - TRIAL_MS;
    } else {
      trialStart = now;
    }
  }
  if (trialStart > maxSeen) trialStart = maxSeen; // start can't be in the future
  const clockRolledBack = now + CLOCK_SKEW_TOLERANCE_MS < maxSeen;
  const effectiveNow = Math.max(now, maxSeen);
  const trialEndsAt = trialStart + TRIAL_MS;
  const trialMsLeft = Math.max(0, trialEndsAt - effectiveNow);

  // Entitlement: live Store data wins; otherwise the signed cache.
  let entitlement = file?.entitlement || null;
  let entitlementSource = entitlement ? 'cache' : null;
  if (store && store.reliable) {
    if (store.plan) {
      entitlement = { plan: store.plan, expires: store.expires || null, verifiedAt: now };
      entitlementSource = 'store';
    } else {
      // The Store answered and lists no active purchase (e.g., refunded or lapsed).
      entitlement = null;
      entitlementSource = null;
    }
  }
  let paid = false;
  if (entitlement) {
    if (entitlement.plan === 'lifetime') paid = true;
    else if (entitlement.plan === 'monthly') {
      const exp = entitlement.expires ? Date.parse(entitlement.expires) : NaN;
      // No expiration from Store: trust a live Store answer, and a cached one for one
      // billing cycle from when it was verified, rather than locking a payer out offline.
      paid = Number.isFinite(exp) ? effectiveNow < exp + MONTHLY_GRACE_MS
        : entitlementSource === 'store' || (Number.isFinite(entitlement.verifiedAt) && effectiveNow < entitlement.verifiedAt + 35 * 24 * 60 * 60 * 1000);
    }
  }

  const access = paid ? 'paid' : trialMsLeft > 0 ? 'trial' : 'expired';
  const record = { v: 1, trialStart, maxSeen: effectiveNow, entitlement: paid ? entitlement : (entitlementSource === 'cache' ? entitlement : null) };
  return {
    access,
    plan: paid ? entitlement.plan : null,
    expires: paid ? entitlement.expires || null : null,
    trialStart,
    trialEndsAt,
    trialMsLeft,
    trialHours: TRIAL_MS / 3600000,
    fresh,
    tamper,
    clockRolledBack,
    entitlementSource: paid ? entitlementSource : null,
    write: { fileRecord: seal(key, record), mirror: encodeMirror(key, trialStart, effectiveNow) },
  };
}

/**
 * Normalize the bridge "status" payload into { reliable, plan, expires, products }.
 * reliable=false means the Store could not be asked (offline, unpackaged, error): keep cache.
 */
function normalizeStore(status) {
  if (!status || !status.packaged || status.storeAvailable === false) {
    return { reliable: false, plan: null, expires: null, products: {} };
  }
  const products = {};
  const tokenByStoreId = {};
  for (const p of status.products || []) {
    const plan = planForToken(p.offerToken);
    if (!plan) continue;
    tokenByStoreId[p.storeId] = plan;
    products[plan] = {
      storeId: p.storeId,
      title: p.title,
      formattedPrice: p.formattedRecurrencePrice || p.formattedPrice || null,
      owned: Boolean(p.isInUserCollection),
      subscription: p.subscription || null,
    };
  }
  let plan = null;
  let expires = null;
  for (const l of status.addOnLicenses || []) {
    if (!l.isActive) continue;
    const productId = String(l.skuStoreId || '').split('/')[0];
    const lp = planForToken(l.offerToken) || tokenByStoreId[productId];
    if (lp === 'lifetime') { plan = 'lifetime'; expires = null; break; }
    if (lp === 'monthly') { plan = 'monthly'; expires = l.expiration || null; }
  }
  // Owned-flag fallback is for the durable only. A subscription can sit in the user's
  // collection after it lapses; monthly requires an active add-on license above.
  if (!plan && products.lifetime?.owned) plan = 'lifetime';
  // If the catalog failed to load we can't be sure "no purchase" is real.
  const reliable = !status.catalogError || Boolean(plan);
  return { reliable, plan, expires, products };
}

module.exports = { TRIAL_MS, MONTHLY_GRACE_MS, deriveKey, evaluate, normalizeStore, planForToken, encodeMirror, decodeMirror, seal, unseal };

import {
  evaluateTrial,
  persistTrialStart,
  readTrialStorage,
  TRIAL_MS,
} from "./access-trial.js";
import { PAYHIP_UNLOCK_KEY, verifyPayhipLicense } from "./payhip-license.js";
import { PAYHIP_LISTING_URL, PAYHIP_PRODUCT_SECRET } from "./build-config.js";

export { PAYHIP_UNLOCK_KEY };
import { getPlatformKind } from "./platform.js";
import { resolveUnlockFromStoreStatus } from "./store-unlock.js";

export { TRIAL_MS, PAYHIP_LISTING_URL, PAYHIP_UNLOCK_KEY };

export function getTrialState(storage = localStorage, now = Date.now()) {
  let { initialized, firstLaunchMs } = readTrialStorage(storage);
  let state = evaluateTrial({ now, firstLaunchMs, initialized });

  if (state.shouldInitialize) {
    persistTrialStart(storage, state.firstLaunchMs);
    initialized = true;
    firstLaunchMs = state.firstLaunchMs;
    state = evaluateTrial({ now, firstLaunchMs, initialized: true });
  }

  return state;
}

export function isPayhipUnlocked(storage = localStorage) {
  return storage.getItem(PAYHIP_UNLOCK_KEY) === "1";
}

export function setPayhipUnlocked(storage = localStorage, unlocked = true) {
  if (unlocked) storage.setItem(PAYHIP_UNLOCK_KEY, "1");
  else storage.removeItem(PAYHIP_UNLOCK_KEY);
}

/**
 * @param {object} input
 * @param {'android'|'windows'|'web'} input.platform
 * @param {ReturnType<typeof getTrialState>} input.trial
 * @param {boolean} input.storeOwned
 * @param {boolean} input.payhipUnlocked
 */
export function computeAccess({ platform, trial, storeOwned, payhipUnlocked }) {
  const purchased =
    platform === "android" ? payhipUnlocked : platform === "windows" ? storeOwned : false;

  if (purchased || trial.fullAccess) {
    return {
      access: "full",
      mode: purchased ? "purchased" : "trial",
      trialDaysLeft: trial.daysLeft ?? 0,
      platform,
    };
  }

  return {
    access: "preview",
    mode: "preview",
    trialDaysLeft: 0,
    platform,
  };
}

export async function verifyAndUnlockPayhip(licenseKey, storage = localStorage, fetchImpl = fetch) {
  const result = await verifyPayhipLicense(licenseKey, PAYHIP_PRODUCT_SECRET, fetchImpl);
  if (result.ok) {
    setPayhipUnlocked(storage, true);
  }
  return result;
}

export function normalizeWindowsStorePayload(storeStatus) {
  return resolveUnlockFromStoreStatus(storeStatus);
}
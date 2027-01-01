export const TRIAL_MS = 3 * 24 * 60 * 60 * 1000;
export const FIRST_LAUNCH_KEY = "speakeasy_trial_first_launch_v1";
export const TRIAL_INIT_KEY = "speakeasy_trial_initialized_v1";

/**
 * @param {{ now: number, firstLaunchMs: number|null, initialized: boolean }} input
 */
export function evaluateTrial({ now, firstLaunchMs, initialized }) {
  if (!initialized) {
    return {
      phase: "trial",
      daysLeft: 3,
      firstLaunchMs: now,
      shouldInitialize: true,
      fullAccess: true,
    };
  }

  if (!Number.isFinite(firstLaunchMs) || firstLaunchMs <= 0) {
    return { phase: "expired", daysLeft: 0, fullAccess: false };
  }

  if (firstLaunchMs > now) {
    return { phase: "expired", daysLeft: 0, fullAccess: false };
  }

  const endsAt = firstLaunchMs + TRIAL_MS;
  if (now < endsAt) {
    const msLeft = endsAt - now;
    const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
    return { phase: "trial", daysLeft, endsAt, firstLaunchMs, fullAccess: true };
  }

  return { phase: "expired", daysLeft: 0, firstLaunchMs, fullAccess: false };
}

export function readTrialStorage(storage) {
  const initialized = storage.getItem(TRIAL_INIT_KEY) === "1";
  const raw = storage.getItem(FIRST_LAUNCH_KEY);
  const firstLaunchMs = raw != null && raw !== "" ? Number(raw) : null;
  return { initialized, firstLaunchMs };
}

export function persistTrialStart(storage, firstLaunchMs) {
  storage.setItem(TRIAL_INIT_KEY, "1");
  storage.setItem(FIRST_LAUNCH_KEY, String(firstLaunchMs));
}
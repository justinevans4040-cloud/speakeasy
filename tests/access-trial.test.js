import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateTrial,
  TRIAL_MS,
  FIRST_LAUNCH_KEY,
  TRIAL_INIT_KEY,
  readTrialStorage,
  persistTrialStart,
} from "../web/lib/access-trial.js";

const day = 24 * 60 * 60 * 1000;

describe("access trial clock", () => {
  it("day 0 initializes trial with full access", () => {
    const now = Date.UTC(2027, 0, 1);
    const r = evaluateTrial({ now, firstLaunchMs: null, initialized: false });
    assert.equal(r.phase, "trial");
    assert.equal(r.fullAccess, true);
    assert.equal(r.shouldInitialize, true);
  });

  it("day 2 shows remaining days", () => {
    const first = Date.UTC(2027, 0, 1);
    const now = first + 1 * day + 12 * 60 * 60 * 1000;
    const r = evaluateTrial({ now, firstLaunchMs: first, initialized: true });
    assert.equal(r.phase, "trial");
    assert.equal(r.daysLeft, 2);
    assert.equal(r.fullAccess, true);
  });

  it("day 3+ expires trial", () => {
    const first = Date.UTC(2027, 0, 1);
    const now = first + TRIAL_MS + 1;
    const r = evaluateTrial({ now, firstLaunchMs: first, initialized: true });
    assert.equal(r.phase, "expired");
    assert.equal(r.fullAccess, false);
  });

  it("future timestamp expires trial", () => {
    const now = Date.UTC(2027, 0, 5);
    const r = evaluateTrial({ now, firstLaunchMs: now + day, initialized: true });
    assert.equal(r.phase, "expired");
  });

  it("missing timestamp after first run expires trial", () => {
    const now = Date.UTC(2027, 0, 5);
    const r = evaluateTrial({ now, firstLaunchMs: null, initialized: true });
    assert.equal(r.phase, "expired");
  });

  it("persist helpers round-trip", () => {
    const storage = new Map();
    const shim = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    };
    persistTrialStart(shim, 12345);
    const read = readTrialStorage(shim);
    assert.equal(read.initialized, true);
    assert.equal(read.firstLaunchMs, 12345);
    assert.equal(shim.getItem(TRIAL_INIT_KEY), "1");
    assert.equal(shim.getItem(FIRST_LAUNCH_KEY), "12345");
  });
});
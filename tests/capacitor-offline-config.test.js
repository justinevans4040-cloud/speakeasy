import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("capacitor offline bundle config", () => {
  it("does not point at remote wakeforged wrapper", () => {
    const cap = readFileSync(resolve(root, "capacitor.config.ts"), "utf8");
    assert.ok(!/server\s*:\s*\{[^}]*url/.test(cap));
    assert.ok(!cap.includes("wakeforged.com/speakeasy"));
    assert.match(cap, /webDir:\s*["']dist["']/);
  });

  it("uses SpeakEasy Payhip listing in committed build config", () => {
    const cfg = readFileSync(resolve(root, "web/lib/build-config.js"), "utf8");
    assert.ok(cfg.includes("https://payhip.com/b/lt21w"));
  });
});
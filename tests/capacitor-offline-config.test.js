import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("capacitor offline bundle config", () => {
  it("does not point at remote wakeforged wrapper", () => {
    const cap = JSON.parse(readFileSync(resolve(root, "capacitor.config.json"), "utf8"));
    assert.equal(cap.webDir, "dist");
    assert.ok(!cap.server?.url);
    assert.notEqual(cap.appId, "");
  });

  it("uses SpeakEasy Payhip listing in committed build config", () => {
    const cfg = readFileSync(resolve(root, "web/lib/build-config.js"), "utf8");
    assert.ok(cfg.includes("https://payhip.com/b/lt21w"));
  });

  it("CSP allows Payhip only (no Hugging Face CDN)", () => {
    const html = readFileSync(resolve(root, "web/index.html"), "utf8");
    assert.ok(html.includes("https://payhip.com"));
    assert.ok(!html.includes("huggingface.co"));
    assert.ok(!html.includes("jsdelivr"));
    assert.ok(!html.includes("frame-ancestors"));
  });
});
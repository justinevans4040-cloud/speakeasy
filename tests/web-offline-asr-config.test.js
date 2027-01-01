import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("offline ASR web bundle", () => {
  it("loads Whisper from ./models/ only", () => {
    const app = readFileSync(resolve(root, "web/app.js"), "utf8");
    assert.ok(app.includes("allowLocalModels = true"));
    assert.ok(app.includes("allowRemoteModels = false"));
    assert.ok(app.includes('localModelPath = "./models/"'));
    assert.ok(app.includes('wasmPaths = "./vendor/transformers/"'));
  });

  it("service worker never bypasses to external model CDNs", () => {
    const sw = readFileSync(resolve(root, "web/sw.js"), "utf8");
    assert.ok(!sw.includes("huggingface"));
    assert.ok(!sw.includes("jsdelivr"));
  });
});
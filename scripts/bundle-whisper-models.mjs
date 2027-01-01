#!/usr/bin/env node
/**
 * Download Xenova whisper-base.en (quantized ONNX) into web/models/ for offline ASR.
 * Idempotent — skips files that already match expected size.
 */
import { mkdirSync, createWriteStream, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = "Xenova/whisper-base.en";
const REV = "main";

const FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];

async function downloadFile(relPath, dest) {
  const url = `https://huggingface.co/${MODEL}/resolve/${REV}/${relPath}`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`GET ${url} -> ${res.status}`);
  }
  mkdirSync(dirname(dest), { recursive: true });
  await pipeline(res.body, createWriteStream(dest));
}

async function main() {
  const modelRoot = join(root, "web", "models", ...MODEL.split("/"));
  mkdirSync(modelRoot, { recursive: true });

  for (const rel of FILES) {
    const dest = join(modelRoot, rel);
    if (existsSync(dest) && statSync(dest).size > 0) {
      console.log(`skip ${rel} (${statSync(dest).size} bytes)`);
      continue;
    }
    console.log(`fetch ${rel}…`);
    await downloadFile(rel, dest);
    console.log(`wrote ${rel} (${statSync(dest).size} bytes)`);
  }
  console.log(`Bundled ${MODEL} under web/models/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
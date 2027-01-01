import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

const capJson = resolve(root, "capacitor.config.json");
if (!existsSync(capJson)) failures.push("capacitor.config.json is missing.");
else {
  const text = readFileSync(capJson, "utf8");
  if (/wakeforged\.com\/speakeasy/.test(text)) {
    failures.push("capacitor.config.json must not load the remote wakeforged wrapper.");
  }
  if (!/"webDir"\s*:\s*"dist"/.test(text)) {
    failures.push('capacitor.config.json webDir must be "dist" for local asset bundling.');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    failures.push("capacitor.config.json is not valid JSON.");
    parsed = null;
  }
  if (parsed?.server?.url) {
    failures.push("capacitor.config.json must not set server.url (offline bundle required).");
  }
}

const legacyRemote = resolve(root, "archive/legacy/apps/capacitor.config.ts");
if (existsSync(legacyRemote)) {
  const legacy = readFileSync(legacyRemote, "utf8");
  if (legacy.includes("wakeforged.com/speakeasy")) {
    // archive only — active config must differ
  }
}

const strict = process.env.ANDROID_BUNDLE_CHECK === "1";
const bundledIndex = resolve(root, "android/app/src/main/assets/public/index.html");
const distIndex = resolve(root, "dist/index.html");
const modelOnnx = resolve(root, "dist/models/Xenova/whisper-base.en/onnx/encoder_model_quantized.onnx");
if (strict && !existsSync(modelOnnx)) {
  failures.push("dist/models/Xenova/whisper-base.en ONNX bundle missing from build output.");
}

const pluginsJson = resolve(root, "android/app/src/main/assets/capacitor.plugins.json");
if (strict) {
  if (!existsSync(pluginsJson)) failures.push("capacitor.plugins.json missing after cap sync.");
  else if (!readFileSync(pluginsJson, "utf8").includes("@capacitor/browser")) {
    failures.push("capacitor.plugins.json must register @capacitor/browser.");
  }
}

if (existsSync(bundledIndex)) {
  const html = readFileSync(bundledIndex, "utf8");
  if (html.includes("wakeforged.com/speakeasy")) {
    failures.push("Bundled Android index.html references remote wakeforged.com/speakeasy wrapper.");
  }
  if (html.includes("huggingface.co")) {
    failures.push("Bundled Android index.html must not reference huggingface.co in CSP.");
  }
} else if (strict) {
  if (!existsSync(distIndex)) failures.push("dist/index.html missing — run npm run build before cap sync.");
  failures.push("android/app/src/main/assets/public/index.html missing — run npx cap sync android after build.");
}

if (failures.length) {
  console.error(failures.map((f) => `FAIL: ${f}`).join("\n"));
  process.exit(1);
}

console.log("Capacitor offline bundle checks passed.");
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apkPath = process.argv[2];
if (!apkPath || !existsSync(apkPath)) {
  console.error("Usage: node scripts/verify-apk-assets.mjs <path-to-apk>");
  process.exit(1);
}

const listing = execSync(`unzip -l ${JSON.stringify(apkPath)}`, { encoding: "utf8" });
const required = [
  "assets/public/index.html",
  "assets/public/app.js",
  "assets/public/styles.css",
];

const missing = required.filter((entry) => !listing.includes(entry));
if (missing.length) {
  console.error("APK missing bundled web assets:");
  for (const m of missing) console.error(`  - ${m}`);
  process.exit(1);
}

if (listing.includes("wakeforged.com")) {
  console.error("APK listing unexpectedly references wakeforged.com remote wrapper.");
  process.exit(1);
}

console.log("APK bundles local web assets at assets/public/index.html (Capacitor public webDir).");
console.log(listing.split("\n").filter((l) => l.includes("assets/public/index")).join("\n"));
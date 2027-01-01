import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "web/lib/build-config.js");

const listing =
  process.env.VITE_PAYHIP_LISTING_URL?.trim() ||
  process.env.PAYHIP_LISTING_URL?.trim() ||
  "https://payhip.com/b/lt21w";

const secret = process.env.VITE_PAYHIP_PRODUCT_SECRET?.trim() || process.env.PAYHIP_PRODUCT_SECRET?.trim() || "";
const addonToken = process.env.STORE_ADDON_TOKEN?.trim() || "unlock_full_version";
const addonId = process.env.STORE_ADDON_ID?.trim() || "";

const contents = `/** Generated at build time — do not put secrets in git. */
export const PAYHIP_LISTING_URL = ${JSON.stringify(listing)};
export const PAYHIP_PRODUCT_SECRET = ${JSON.stringify(secret)};
export const STORE_ADDON_TOKEN = ${JSON.stringify(addonToken)};
export const STORE_ADDON_ID = ${JSON.stringify(addonId)};
`;

writeFileSync(out, contents, "utf8");
console.log(`Wrote ${out}`);
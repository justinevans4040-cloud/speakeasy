#!/usr/bin/env node
/** Copy ForgeFront UI fonts from @fontsource into web/fonts/ (self-hosted, CSP-safe). */
import { mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fontsDir = join(root, "web", "fonts");

const COPIES = [
  ["@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2", "space-grotesk-500.woff2"],
  ["@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2", "space-grotesk-700.woff2"],
  ["@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2", "barlow-condensed-600.woff2"],
  ["@fontsource/chakra-petch/files/chakra-petch-latin-500-normal.woff2", "chakra-petch-500.woff2"],
  ["@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2", "jetbrains-mono-400.woff2"],
];

mkdirSync(fontsDir, { recursive: true });
for (const [pkgRel, outName] of COPIES) {
  const src = require.resolve(pkgRel);
  const dest = join(fontsDir, outName);
  if (!existsSync(src)) throw new Error(`Missing font file: ${pkgRel} (run npm install)`);
  copyFileSync(src, dest);
  console.log(`copied ${outName}`);
}
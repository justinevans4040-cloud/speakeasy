import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = existsSync(join(root, "dist", "index.html")) ? join(root, "dist") : join(root, "web");
if (!existsSync(join(web, "index.html"))) {
  spawnSync(process.execPath, ["scripts/build-web.mjs"], { cwd: root, stdio: "inherit" });
}

const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

const server = http.createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];
  const file = join(web, path === "/" ? "index.html" : path);
  if (!file.startsWith(web) || !existsSync(file)) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});

const port = Number(process.env.E2E_PORT) || 4173;
server.listen(port, "127.0.0.1");
console.log(`e2e server on ${port}`);
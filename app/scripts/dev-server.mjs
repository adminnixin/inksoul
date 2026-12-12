// Local-only static preview of the built application; no directory listing or upload endpoint.
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync, realpathSync, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = process.argv.includes("--desktop");
const root = realpathSync(fileURLToPath(new URL(desktop ? "../.desktop-dist/" : "../", import.meta.url)));
const port = desktop ? 4323 : Number(process.env.PORT || 4317);
const qa = process.argv.includes("--qa");
// Explicit recovery mode serves the preserved M0 shell on the original origin.
// It never rebuilds, overwrites source, or exposes the source-before directory.
const recovery = process.argv.includes("--m0-recovery");
if (qa && (desktop || recovery)) throw new Error("QA is only available on the local test server");
const recoveryRoot = recovery ? realpathSync(resolve(root, "../artifacts/m1-1/source-before/app")) : null;
const recoveryFiles = new Set(["/index.html", "/styles.css", "/theme-guard.js", "/manifest.webmanifest"]);
if (recoveryRoot) {
  const entry = readFileSync(resolve(recoveryRoot, "index.html"), "utf8").match(/src="\.\/(dist\/weebpaint-[a-z0-9]+\.mjs)"/)?.[1];
  if (!entry || !existsSync(resolve(recoveryRoot, entry))) throw new Error("M0 recovery bundle is missing. The current source was not changed.");
  recoveryFiles.add(`/${entry}`);
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be an integer between 1024 and 65535");
const dirs = new Set(["assets", "dist", "vendor", "licenses", "release-notes", ...(qa ? [".qa"] : [])]);
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".md": "text/plain; charset=utf-8",
};
const rootExtensions = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".png", ".jpg", ".ico", ".md"]);
const server = createServer((req, res) => {
  const finish = (status, text) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }); res.end(text); };
  if (req.method !== "GET" && req.method !== "HEAD") return finish(405, "Method not allowed");
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname); }
  catch { return finish(400, "Invalid path"); }
  const parts = pathname.replace(/^\/+/, "").split("/");
  if (parts.some((part) => part === ".." || part.includes("\\") || part.includes(":"))) return finish(403, "Forbidden");
  if (pathname === "/") pathname = "/index.html";
  if (parts.length > 1 ? !dirs.has(parts[0]) : pathname !== "/index.html" && !rootExtensions.has(extname(pathname))) return finish(404, "Not found");
  const servingRoot = recoveryRoot && recoveryFiles.has(pathname) ? recoveryRoot : root;
  if (qa && pathname === "/index.html") pathname = "/.qa/index.html";
  if (qa && pathname === "/dist/build-meta.json") pathname = "/.qa/build-meta.json";
  let file = resolve(servingRoot, `.${pathname}`);
  if (!file.startsWith(servingRoot + sep) || !existsSync(file) || !statSync(file).isFile()) return finish(404, "Not found");
  file = realpathSync(file);
  if (!file.startsWith(servingRoot + sep)) return finish(403, "Forbidden");
  res.writeHead(200, {
    "Content-Type": mime[extname(file)] || "application/octet-stream",
    "Content-Length": statSync(file).size,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
});
server.on("error", (error) => { console.error(`[preview] ${error.message}`); process.exitCode = 1; });
server.listen(port, "127.0.0.1", () => console.log(`[preview] http://127.0.0.1:${port}/ (Ctrl+C to stop)${qa ? " · QA pages enabled" : ""}${recovery ? " · M0 recovery: export old artwork as .ora, then return to Start-InkSoul.ps1" : ""}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close());

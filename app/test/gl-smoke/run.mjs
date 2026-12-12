// GL smoke runner：esbuild bundle harness.ts → 无头 Chromium(SwiftShader WebGL2) 跑 → 读 window.__SMOKE__ 断言。
// 用途：验 node 测不到的真 GL 路径（context/shader/FBO/array-texture 上传读回）。
//   像素美学/手感/真机 GPU 精度不在此（那是 iPad 批）；Chromium 与 iPad 引擎不同，但
//   blend 公式确定性 → 同引擎 2D-vs-GL 自 diff 能抓绝大多数公式 bug（Stage 2 接入）。
import { chromium } from "playwright";
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));


// 1) bundle harness（esbuild 解 .ts 扩展 import，同 app 构建）。
await build({ entryPoints: [path.join(dir, "harness.ts")], bundle: true, format: "iife",
  outfile: path.join(dir, "harness.js") });

// Prefer Playwright's pinned Chromium. Windows development machines can use
// their installed Edge when Chromium is absent. Keep the same WebGL backend.
const channel = process.env.QA_BROWSER ||
  (!existsSync(chromium.executablePath()) && process.platform === "win32" ? "msedge" : undefined);
const browser = await chromium.launch({
  channel,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
console.log("[smoke]", channel || "chromium", browser.version());
const page = await browser.newPage();
// golden 基线注入（S7c）：16×16 池化快照。仅 SMOKE_UPDATE_GOLDEN=1 允许重录。
const goldensPath = path.join(dir, "goldens.json");
const haveGoldens = process.env.SMOKE_UPDATE_GOLDEN !== "1";
if (haveGoldens) {
  const g = readFileSync(goldensPath, "utf8");
  await page.addInitScript(`window.__GOLDENS__ = ${g};`);
}
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") pageErrors.push(m.text()); });

await page.goto(pathToFileURL(path.join(dir, "index.html")).href);
const result = await page
  .waitForFunction(() => window.__SMOKE__, null, { timeout: 120000 })
  .then((h) => h.jsonValue())
  .catch(() => null);
await browser.close();

// 3) 报告
console.log("\nGL smoke (real Chromium WebGL2 / SwiftShader):");
if (!result) {
  console.log("  ✗ harness 未产出结果（window.__SMOKE__ 超时）");
  if (pageErrors.length) console.log("  page errors:", pageErrors.join(" | "));
  process.exit(1);
}
for (const c of result.checks) {
  console.log(`  ${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? "  [" + c.detail + "]" : ""}`);
}
if (result.error) console.log("  ERROR:", result.error);
if (pageErrors.length) console.log("  page errors:", pageErrors.join(" | "));
if (!haveGoldens && result.newGoldens && Object.keys(result.newGoldens).length) {
  writeFileSync(goldensPath, JSON.stringify(result.newGoldens));
  console.log(`  [golden] 基线已落盘 → ${goldensPath}（${Object.keys(result.newGoldens).join(", ")}）`);
}
const ok = result.ok && !result.error && !pageErrors.length && result.checks.length > 0;
console.log(result.checks.filter(c => c.ok).length + "/" + result.checks.length + " passed");
console.log(ok ? "\n  GL smoke PASSED\n" : "\n  GL smoke FAILED\n");
process.exit(ok ? 0 : 1);

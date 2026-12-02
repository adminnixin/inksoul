import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const out = resolve(root, ".qa");
mkdirSync(out, { recursive: true });
await build({ absWorkingDir: root, entryPoints: ["./test/inksoul-qa/gl-report.ts"],
  bundle: true, format: "iife", target: "es2022", tsconfig: "tsconfig.json",
  outfile: resolve(out, "gl-report.js"), logLevel: "info" });
writeFileSync(resolve(out, "gl-smoke.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>InkSoul WebGL 验证</title><style>
body{font:16px/1.6 system-ui,sans-serif;background:#f5f2eb;color:#292b30;max-width:1100px;margin:40px auto;padding:0 24px}
h1{font-size:26px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:white;border:1px solid #d9d4cb;padding:20px;border-radius:10px}
button{font:inherit;padding:8px 16px}li{margin-bottom:8px}.pass{color:#226846}.fail{color:#9c302a}
</style></head><body><h1>InkSoul WebGL 底座验证</h1>
<p>运行固定版本的上游 WebGL 测试与已有像素基线。结果仅代表当前浏览器环境，不代表数位板手感或其他设备。</p>
<p id="status" role="status">正在运行 WebGL 检查…</p><pre id="report">等待结果</pre>
<button id="download" disabled>下载验证记录</button><details><summary>逐项检查</summary><ol id="checks"></ol></details>
<script src="./gl-report.js"></script></body></html>`);
console.log("[qa] Open http://127.0.0.1:4317/.qa/gl-smoke.html with npm run dev:qa");

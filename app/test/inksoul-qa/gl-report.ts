// Browser-visible report around the unchanged upstream harness. No new goldens are recorded.
import goldens from "../gl-smoke/goldens.json";

type Check = { name: string; ok: boolean; detail?: string };
type Result = { ok: boolean; checks: Check[]; error?: string | null };
const state = window as unknown as { __GOLDENS__: unknown; __SMOKE__?: Result };
const status = document.getElementById("status")!;
const report = document.getElementById("report")!;
const errors: string[] = [];
window.addEventListener("error", (event) => errors.push(event.message));
window.addEventListener("unhandledrejection", (event) => errors.push(String(event.reason)));

async function main() {
  const start = performance.now();
  const probe = document.createElement("canvas").getContext("webgl2");
  const debug = probe?.getExtension("WEBGL_debug_renderer_info");
  const renderer = probe ? probe.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : probe.RENDERER) : "WebGL2 unavailable";
  probe?.getExtension("WEBGL_lose_context")?.loseContext();
  state.__GOLDENS__ = goldens;
  try {
    await import("../gl-smoke/harness.ts");
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => {
        if (state.__SMOKE__) { clearInterval(timer); resolve(); }
        else if (performance.now() - start > 120000) { clearInterval(timer); reject(new Error("Harness timeout after 120 seconds")); }
      }, 100);
    });
  } catch (error) { state.__SMOKE__ = { ok: false, checks: [], error: String(error) }; }
  const result = state.__SMOKE__!;
  const failures = result.checks.filter((check) => !check.ok);
  const summary = {
    upstreamCommit: "2300f5955e6cbe9a7daf69f5c5939a4ca4823c8f",
    date: new Date().toISOString(), userAgent: navigator.userAgent, renderer,
    goldens: "existing upstream goldens.json; no baseline update",
    passed: result.checks.length - failures.length, total: result.checks.length,
    ok: result.ok && !result.error && !errors.length,
    failures, error: result.error ?? null, pageErrors: errors,
    elapsedMs: Math.round(performance.now() - start),
  };
  status.textContent = summary.ok ? `通过：${summary.passed}/${summary.total}` : `失败：${failures.length} 项；页面错误 ${errors.length} 项`;
  status.className = summary.ok ? "pass" : "fail";
  report.textContent = JSON.stringify(summary, null, 2);
  const list = document.getElementById("checks")!;
  for (const check of result.checks) {
    const item = document.createElement("li");
    item.className = check.ok ? "pass" : "fail";
    item.textContent = `${check.ok ? "通过" : "失败"} ${check.name}${check.detail ? ` — ${check.detail}` : ""}`;
    list.append(item);
  }
  const button = document.getElementById("download") as HTMLButtonElement;
  button.disabled = false;
  button.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...summary, checks: result.checks }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "inksoul-m0-webgl.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
void main();

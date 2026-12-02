import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const appRoot = fileURLToPath(new URL("../../", import.meta.url));
const reportDir = process.env.QA_OUT ? resolve(process.env.QA_OUT) : fileURLToPath(new URL("../../../artifacts/m3-2/", import.meta.url));
const { outputFiles } = await build({
  stdin: {
    resolveDir: appRoot,
    contents: `
      import { BrushTrialRenderer } from "./src/brush-trial-renderer.ts";
      import { resolveBrush } from "./src/common/resolved-brush.ts";
      Object.assign(window, { BrushTrialRenderer, resolveBrush });
    `,
  },
  bundle: true,
  write: false,
  tsconfigRaw: "{}",
  // Resolve source files directly within the workspace on managed Windows hosts.
  plugins: [{
    name: "trial-test-source",
    setup(bundle) {
      bundle.onResolve({ filter: /^\./ }, ({ path, resolveDir }) => ({
        path: resolve(resolveDir, path),
        namespace: "trial-test",
      }));
      bundle.onLoad({ filter: /\.ts$/, namespace: "trial-test" }, async ({ path }) => ({
        contents: await readFile(path, "utf8"),
        loader: "ts",
        resolveDir: dirname(path),
      }));
    },
  }],
});

const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const report = { browser: `Microsoft Edge ${browser.version()}`, cases: [] };
let referenceGrain = null;
let referenceWatercolor = null;

try {
  for (const forceFallback of [false, true]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.setContent('<canvas width="320" height="144"></canvas>');
      await page.addScriptTag({ content: outputFiles[0].text });
      const pixels = await page.evaluate(forceFallback => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        let privateContext = null;
        let contextRequests = 0;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          if (kind !== "webgl2") return getContext.call(this, kind, ...args);
          contextRequests++;
          if (forceFallback) return null;
          privateContext = getContext.call(this, kind, ...args);
          return privateContext;
        };

        const canvas = document.querySelector("canvas");
        const trial = new window.BrushTrialRenderer(canvas);
        const ctx = canvas.getContext("2d");
        const displayedPixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
        const committedPixel = (x, y) => {
          const offset = (y * canvas.width + x) * 4;
          return Array.from(trial.snapshot().slice(offset, offset + 4));
        };
        function mark({ size = 22, opacity = 1, color = "#c45037", tool = "brush", preset = {} } = {}) {
          const brush = window.resolveBrush({
            size, opacity, color,
            preset: {
              shape: { hardness: 0.998 },
              sizeCoeff: 0, opaCoeff: 0, pressureLPF: 0, spacing: 0.045,
              smooth: { streamline: 0, stabilization: 0 },
              ...preset,
            },
          });
          trial.begin(brush, tool, 31.5, 60.5, 1, 10);
          trial.move(102.5, 60.5, 1, 50);
          trial.move(182.5, 60.5, 1, 100);
        }

        const result = {};
        trial.reset("brush");
        mark({ preset: { spacing: NaN, sizeCoeff: Infinity } });
        trial.paint();
        result.live = displayedPixel(90, 60);
        result.committedBeforeEnd = committedPixel(90, 60);
        trial.cancel();
        trial.paint();
        result.cancelled = displayedPixel(90, 60);

        mark();
        trial.end();
        result.committed = committedPixel(90, 60);
        const saved = trial.snapshot();
        mark({ color: "#5981c5", preset: { blendMode: "multiply" } });
        trial.end();
        result.multiplied = committedPixel(90, 60);

        trial.reset("eraser");
        result.eraserBase = committedPixel(90, 60);
        mark({ opacity: 0.5, tool: "eraser" });
        trial.paint();
        result.liveEraseAlpha = displayedPixel(90, 60)[3];
        trial.end();
        result.erased = committedPixel(90, 60);
        trial.restore(saved);
        result.restored = committedPixel(90, 60);

        trial.reset("brush");
        const pixelBrush = window.resolveBrush({ size: 1, color: "#202090", preset: { pixelMode: true } });
        trial.begin(pixelBrush, "brush", 319.9, 143.9, 1, 20);
        trial.paint();
        result.cornerPixel = displayedPixel(319, 143);
        trial.cancel();
        trial.paint();
        result.cancelledPixel = displayedPixel(319, 143);
        trial.reset("eraser");
        const largePixel = window.resolveBrush({ size: 1000, preset: { pixelMode: true } });
        trial.begin(largePixel, "eraser", 0, 0, 1, 20);
        trial.end();
        result.largePixelEraseAlpha = committedPixel(250, 120)[3];

        trial.reset("brush");
        const flat = followTilt => window.resolveBrush({ size: 40, color: "#242025", preset: {
          shape: { kind: "ellipse", hardness: 0.9, rotation: 0, aspect: 0.25, followTilt },
          sizeCoeff: 0, opaCoeff: 0, pressureLPF: 0, spacing: 0.04,
        } });
        const extents = center => [committedPixel(center + 13, 72)[3], committedPixel(center, 72 + 13)[3]];
        trial.begin(flat(true), "brush", 42, 72, 1, 10, 0);
        trial.end();
        trial.begin(flat(true), "brush", 110, 72, 1, 30, Math.PI / 2);
        trial.end();
        trial.begin(flat(false), "brush", 176, 72, 1, 50, Math.PI / 2);
        trial.end();
        result.tiltAndFixed = [42, 110, 176].map(extents);
        trial.reset("brush");
        trial.begin(flat(true), "brush", 35, 72, 1, 10, 0);
        trial.move(100, 72, 1, 70, 0);
        trial.move(200, 72, 1, 130, Math.PI / 2);
        trial.move(278, 72, 1, 200, Math.PI / 2);
        trial.paint(); result.liveTiltSpan = [displayedPixel(65, 85)[3], displayedPixel(240, 85)[3]];
        trial.end(); result.committedTiltSpan = [committedPixel(65, 85)[3], committedPixel(240, 85)[3]];

        function materialSheet(watercolor = false) {
          trial.reset("brush");
          const brush = window.resolveBrush({ size: 22, opacity: 1, color: "#35302e", preset: {
            compositeMode: watercolor ? "watercolor" : "wash",
            shape: { kind: "round", hardness: watercolor ? 0.34 : 0.62, paperGrain: !watercolor }, sizeCoeff: 0.32, opaCoeff: 0.82,
            pressureLPF: 0, spacing: 0.075, smooth: { streamline: 0, stabilization: 0 },
          } });
          for (const [row, pressure] of [[25, 0.2], [59, 0.52], [93, 0.9], [25, 0.2]]) {
            trial.begin(brush, "brush", 18, row, pressure, 10);
            trial.move(158, row, pressure, 500);
            trial.move(302, row, pressure, 900); trial.end();
          }
          const matte = trial.snapshot().filter((_, index) => index % 4 === 3);
          let text = "";
          for (let offset = 0; offset < matte.length; offset += 2048) text += String.fromCharCode(...matte.subarray(offset, offset + 2048));
          return btoa(text);
        }
        result.grain = materialSheet();
        result.watercolor = materialSheet(true);

        if (privateContext) {
          const debug = privateContext.getExtension("WEBGL_debug_renderer_info");
          result.webglRenderer = privateContext.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? privateContext.RENDERER);
          privateContext.getExtension("WEBGL_lose_context").loseContext();
          result.contextLost = privateContext.isContextLost();
          trial.reset("brush");
          mark();
          trial.end();
          result.afterContextLoss = committedPixel(90, 60);
          result.grainAfterLoss = materialSheet();
          result.watercolorAfterLoss = materialSheet(true);
        }
        trial.dispose();
        trial.dispose();
        result.contextRequests = contextRequests;
        result.disposedBytes = trial.snapshot().length;
        return result;
      }, forceFallback);

      const transparent = [0, 0, 0, 0], ink = [196, 80, 55, 255];
      assert.equal(pixels.contextRequests, 1);
      assert.deepEqual(pixels.live, ink);
      assert.deepEqual(pixels.committedBeforeEnd, transparent);
      assert.deepEqual(pixels.cancelled, transparent);
      assert.deepEqual(pixels.committed, ink);
      assert.deepEqual(pixels.multiplied, [68, 40, 42, 255]);
      assert.deepEqual(pixels.eraserBase, [62, 53, 50, 255]);
      assert.deepEqual(pixels.erased.slice(0, 3), pixels.eraserBase.slice(0, 3));
      assert.ok([127, 128].includes(pixels.erased[3]));
      assert.equal(pixels.liveEraseAlpha, pixels.erased[3]);
      assert.deepEqual(pixels.restored, ink);
      assert.deepEqual(pixels.cornerPixel, [32, 32, 144, 255]);
      assert.deepEqual(pixels.cancelledPixel, transparent);
      assert.equal(pixels.largePixelEraseAlpha, 0);
      assert.deepEqual(pixels.tiltAndFixed, [[255, 0], [0, 255], [255, 0]]);
      assert.deepEqual(pixels.liveTiltSpan, [0, 255]);
      assert.deepEqual(pixels.committedTiltSpan, pixels.liveTiltSpan);
      assert.equal(pixels.disposedBytes, 0);
      const matte = Buffer.from(pixels.grain, "base64");
      assert(new Set(matte).size > 90);
      function compare(matte, bytes) {
        assert.equal(bytes.length, matte.length);
        let maximum = 0, singlePassMax = 0, glazedMax = 0, total = 0, changed = 0;
        const histogram = [];
        for (let index = 0; index < bytes.length; index++) {
          const delta = Math.abs(matte[index] - bytes[index]);
          maximum = Math.max(maximum, delta); total += delta; if (delta) changed++;
          if (Math.floor(index / 320) < 40) glazedMax = Math.max(glazedMax, delta);
          else singlePassMax = Math.max(singlePassMax, delta);
          histogram[delta] = (histogram[delta] || 0) + 1;
        }
        const result = { maximum, singlePassMax, glazedMax, changed, mean: +(total / bytes.length).toFixed(4), pixels: bytes.length, histogram };
        assert(maximum <= 2, JSON.stringify(result));
        return result;
      }
      if (referenceGrain) pixels.grainParity = compare(matte, referenceGrain); else referenceGrain = matte;
      if (pixels.grainAfterLoss) { pixels.grainLossParity = compare(matte, Buffer.from(pixels.grainAfterLoss, "base64")); delete pixels.grainAfterLoss; }
      pixels.grain = createHash("sha256").update(matte).digest("hex");
      const water = Buffer.from(pixels.watercolor, "base64");
      assert(new Set(water).size > 90);
      if (referenceWatercolor) pixels.watercolorParity = compare(water, referenceWatercolor); else referenceWatercolor = water;
      if (pixels.watercolorAfterLoss) { pixels.watercolorLossParity = compare(water, Buffer.from(pixels.watercolorAfterLoss, "base64")); delete pixels.watercolorAfterLoss; }
      pixels.watercolor = createHash("sha256").update(water).digest("hex");
      assert.deepEqual(errors, []);
      if (forceFallback) {
        assert.equal(pixels.webglRenderer, undefined);
      } else {
        assert.match(pixels.webglRenderer, /SwiftShader/i);
        assert.equal(pixels.contextLost, true);
        assert.deepEqual(pixels.afterContextLoss, ink);
      }
      report.cases.push({ renderer: forceFallback ? "SoftGl2Port" : "BrowserGl2Port", ...pixels });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

await mkdir(reportDir, { recursive: true });
const reportPath = resolve(reportDir, "trial-renderer-test.json");
await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(`[brush-trial-renderer] Both paths passed in ${report.browser}. ${reportPath}`);

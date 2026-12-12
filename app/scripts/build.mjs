// InkSoul Windows/native Node build. The original build.sh remains as upstream evidence.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const require = createRequire(import.meta.url);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);
function run(file, args = []) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build check failed: ${file} (exit ${result.status})`);
}

try {
  run("scripts/compile-vue-templates.mjs");
  run(require.resolve("typescript/bin/tsc"), ["--noEmit", "-p", "tsconfig.json"]);
  run("scripts/lint-build.mjs");
  run("scripts/lint-dirs.mjs");
  const worker = await build({
    absWorkingDir: root, entryPoints: ["./src/shell/save-worker.ts"], bundle: true,
    format: "iife", target: "es2020", minify: true, write: false, logLevel: "warning",
  });
  const workerBytes = worker.outputFiles[0].contents;
  const workerName = "save-" + digest(workerBytes) + ".js";
  const options = (qa) => ({
    define: { __INKSOUL_SAVE_WORKER__: JSON.stringify(workerName), __INKSOUL_QA__: String(qa) },
    absWorkingDir: root, entryPoints: ["./src/app.ts"], tsconfig: "tsconfig.json", bundle: true,
    format: "esm", target: "es2020", minify: true, treeShaking: true,
    sourcemap: qa ? false : "external", outfile: "dist/weebpaint.mjs", write: false,
    metafile: true, logLevel: qa ? "warning" : "info",
  });
  const [result, tests] = await Promise.all([build(options(false)), build(options(true))]);
  const probe = tests.outputFiles[0];
  const js = result.outputFiles.find((file) => file.path.endsWith(".mjs"));
  const map = result.outputFiles.find((file) => file.path.endsWith(".map"));
  if (!js || !map) throw new Error("esbuild did not return the JavaScript bundle and source map");
  if (js.text.includes("__wpProbe") || !probe.text.includes("__wpProbe")) throw new Error("QA hooks are not isolated");
  const name = `weebpaint-${digest(js.contents)}.mjs`;
  const out = resolve(root, "dist");
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, workerName), workerBytes);
  writeFileSync(resolve(out, `${name}.map`), map.contents);
  writeFileSync(resolve(out, name), `${js.text.trimEnd()}\n//# sourceMappingURL=${name}.map\n`);
  writeFileSync(resolve(out, "build-meta.json"), JSON.stringify({
    entry: name, worker: workerName, payloadHash: digest(js.contents), bytes: js.contents.length,
    node: process.version, platform: process.platform, inputs: Object.keys(result.metafile.inputs).length,
  }, null, 2) + "\n");

  const indexPath = resolve(root, "index.html");
  let html = readFileSync(indexPath, "utf8");
  if (!/src="\.\/dist\/weebpaint-[A-Za-z0-9-]+\.mjs"/.test(html)) throw new Error("Missing bundle reference in index.html");
  if (!/href="\.\/styles\.css(?:\?v=[A-Za-z0-9-]+)?"/.test(html)) throw new Error("Missing stylesheet reference in index.html");
  html = html.replace(/src="\.\/dist\/weebpaint-[A-Za-z0-9-]+\.mjs"/, `src="./dist/${name}"`)
    .replace(/href="\.\/styles\.css(?:\?v=[A-Za-z0-9-]+)?"/, `href="./styles.css?v=${digest(readFileSync(resolve(root, "styles.css")))}"`);
  const qa = resolve(root, ".qa");
  mkdirSync(qa, { recursive: true });
  writeFileSync(resolve(qa, "test-app.mjs"), probe.contents);
  writeFileSync(resolve(qa, "index.html"), html.replace("./dist/" + name, "./.qa/test-app.mjs"));
  writeFileSync(resolve(qa, "build-meta.json"), JSON.stringify({
    entry: "test-app.mjs", qa: true, worker: workerName, payloadHash: digest(probe.contents),
    releaseHash: digest(js.contents), bytes: probe.contents.length,
  }, null, 2) + "\n");
  writeFileSync(`${indexPath}.tmp`, html);
  renameSync(`${indexPath}.tmp`, indexPath);
  console.log(`[build] dist/${name} (${js.contents.length} bytes). All build checks passed.`);
} catch (error) {
  console.error(`[build] ${error.stack || error}`);
  process.exitCode = 1;
}

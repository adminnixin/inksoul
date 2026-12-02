// InkSoul: portable equivalents of the source guards in upstream build.sh.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(resolve(root, file), "utf8");
const walk = (dir) => !existsSync(resolve(root, dir)) ? [] : readdirSync(resolve(root, dir), { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
const src = walk("src").filter((file) => file.endsWith(".ts"));
const code = [...src, ...walk("test").filter((file) => /\.(ts|mjs)$/.test(file))];
const failures = [];
function scan(label, files, pattern, ignore = () => false) {
  for (const file of files) {
    read(file).split(/\r?\n/).forEach((line, i) => {
      if (pattern.test(line) && !ignore(line, file)) failures.push(`${label}: ${file}:${i + 1}: ${line.trim()}`);
    });
  }
}
const comment = (line) => /^\s*(\/\*|\*|\/\/)/.test(line);

scan("visibility", ["styles.css"], /(\.[A-Za-z0-9_-]+\.hidden|\.[A-Za-z0-9_-]+\[hidden\])[^{]*\{[^}]*display/, comment);
scan("native select", ["index.html"], /^\s*<(select|option)\b/);
scan("native select", src, /createElement\("select"\)|<select\b/, comment);
scan("store deep import", code, /(?:from|import)\s*\(?\s*['"](@internal\/store\/[^'"]+|(\.{1,2}\/)+store\/[^'"]*)['"]/, (line) => /@internal\/store\/testing['"]/.test(line));
scan("store seam", src, /(?:from|import)\s*\(?\s*['"]@internal\/store['"]/, (line, file) => ["src/app-store.ts", "src/identifiers.ts"].includes(file) || line.includes("import type"));
scan("ambient store", src, /import\s*\{[^}]*\bstore\b[^}]*\}\s*from\s*['"][^'"]*app-store/);
scan("encryption seam", src, /(?:from|import)\s*\(?\s*['"]@internal\/encryption['"]/, (line, file) => file === "src/encryption.ts" || line.includes("import type"));
scan("retired store", code, /createNullStore\(|createDormantAuth\(|import[^\n]*\{[^}]*(createNullStore|createDormantAuth)/);
for (const file of ["src/ui/popup-menu.ts", "src/anchored-popup.ts", "src/ui/notice.ts"]) {
  if (existsSync(resolve(root, file))) failures.push(`retired UI component exists: ${file}`);
}
scan("retired UI import", code, /(?:from|import)\s*\(?\s*['"][^'"]*(\/popup-menu\.ts|\/anchored-popup\.ts|\/notice\.ts)['"]/);
scan("workpiece persistence", src.filter((f) => f.startsWith("src/backend/workpiece/")), /(?:from|import)\s*\(?\s*['"][^'"]*(\/store\/|app-store|@internal\/store)/);
scan("CPU tile GL dependency", src.filter((f) => f.startsWith("src/backend/tiles/")), /(?:from|import)\s*\(?\s*['"][^'"]*\/gl\//);
scan("selection dependencies", src.filter((f) => /\/(selection|marching-ants)\.ts$/.test(f)), /(?:from|import)\s*\(?\s*['"][^'"]*(\/gl\/|\/store\/|app-store|@internal\/store)/);
scan("retired render module", src, /(?:from|import)\s*\(?\s*['"][^'"]*(\/layer-composite\.ts|\/gl-compose-plan\.ts)/);
scan("render planner dependencies", src.filter((f) => f.startsWith("src/backend/render/")), /(?:from|import)\s*\(?\s*['"][^'"]*(\/gl\/|\/store\/|app-store|@internal\/store)/);
scan("retired backend module", code, /(?:from|import)\s*\(?\s*['"][^'"]*(\/history\.ts|\/pixel-edit\.ts|\/layer-undo\.ts|\/tile-residency\.ts|\/tile-backend-gl\.ts|\/tile-store\.ts|\/tile-index\.ts|\/gl-doc-renderer\.ts)/,
  (line) => /undo-history|workpiece\/history/.test(line));

if (!src.length || !code.length) throw new Error("Build guard found no source files");
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`[lint-build] passed (${src.length} source files; upstream source guards retained)`);
}

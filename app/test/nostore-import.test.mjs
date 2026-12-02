import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, assert } from "./runner.mjs";

describe("InkSoul · standalone .ora import", () => {
  it("native file session: cancellation, failed writes, save identity, late edits and repeated saves", async () => {
    const child = fileURLToPath(new URL("./nostore-boot-child.mjs", import.meta.url));
    const result = await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [child, "--native-session"], { env: { ...process.env, WEEBPAINT_NOSTORE: "1" }, stdio: ["ignore", "ignore", "pipe"] });
      let stderr = ""; proc.stderr.on("data", data => { stderr += data; });
      const timeout = setTimeout(() => proc.kill(), 45000);
      proc.on("error", reject);
      proc.on("close", code => { clearTimeout(timeout); resolve({code,stderr}); });
    });
    assert(result.code === 0, result.stderr.slice(-6000));
  }, { timeout: 60000 });
  it("no gallery: preserve two-layer pixels, transient identity and dirty state across export", async () => {
    const child = fileURLToPath(new URL("./nostore-boot-child.mjs", import.meta.url));
    const result = await new Promise((resolve, reject) => {
      const processHandle = spawn(process.execPath, [child, "--import-ora"], {
        env: { ...process.env, WEEBPAINT_NOSTORE: "1" },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      processHandle.stderr.on("data", (data) => { stderr += data; });
      const timeout = setTimeout(() => processHandle.kill(), 45_000);
      processHandle.on("error", (error) => { clearTimeout(timeout); reject(error); });
      processHandle.on("close", (code, signal) => {
        clearTimeout(timeout);
        resolve({ code, signal, stderr });
      });
    });
    assert(result.code === 0, `import child: ${result.code} ${result.signal ?? ""}\n${result.stderr.slice(-5000)}`);
  }, { timeout: 60_000 });
});

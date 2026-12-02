// InkSoul product configuration. ORA compatibility metadata stays in version.ts and backend/format.
/** 点「有新版本」时推云最多等多久（F-147 B；本地那步不设时限）。推不完就走，脏留给库。 */
export const RELOAD_PUSH_WAIT_MS = 5000;
// InkSoul product identity. This is separate from the upstream ORA writer/version contract.
export const APP_ID = "inksoul";
export const APP_NAME = "InkSoul 墨魂";
export const INKSOUL_VERSION = "0.11.0";
export const FEATURES = Object.freeze({ cloud: false, serviceWorker: false });
// No InkSoul public site/support service has been configured for this local build.
export const SITE_URL = "";
/** Configured site host for display; empty until InkSoul has a public site. */
export const SITE_HOST = SITE_URL.replace(/^https?:\/\//, "").replace(/\/+$/, "");
// Product support destination, separate from upstream attribution in the About panel.
export const ISSUES_URL = "";
export const ISSUES_HOST = ISSUES_URL.replace(/^https?:\/\//, "");

// Stable storage identity: do not change after release without an explicit migration plan.
export const APP_NS = "inksoul-2f6c91e8a4d750b3";

// No upstream OAuth registration is reused. Cloud must be implemented and configured explicitly.
export const CLIENT_ID = "";

// consumers = 只认个人 MSA（注册的 Supported account types 已翻成 Personal only，
// 走 /common 会被端点顶回 invalid_request userAudience）
export const AUTHORITY = "https://login.microsoftonline.com/consumers";

// AppFolder = approot 沙盒；offline_access 给 silent refresh token
export const SCOPES = ["Files.ReadWrite.AppFolder", "offline_access"];

// 把 sessionName 转成 cloud / IDB key 文件名。phase 1 只有一个 fixed slot
// （"current"），还用不上这个；phase 2 多 session 时再用。
//   "未命名"          → "未命名.ora"
//   "characters/wall" → "characters/wall.ora"
// **裸名的归一化（SSoT）**。sessionFileName = 本函数 + ".ora"。
//
// ⚠ 它**不是单射**：`[\:*?"<>|]+` 整段换成一个 `_`、按段 trim、丢空段。所以
//   a:b / a*b / a_b / a__b 全都塌成 a_b；" a " 和 a 塌成 a；"" 和 "///" 塌成「未命名」。
// 这本身没问题（文件名就是要合法化），**有问题的是「存原始名、比较时才归一」**：
//   gallery 的 item.name 来自 store（已归一），而 app 侧若存着用户敲的原始名，
//   `item.name === activeName` 这类比较就会永久失配。v437 之前有五处这样的比较，
//   最狠的一处让活动文档改名绕过 es.rename() → 盘上文件改了名、编辑器还指着旧身份 →
//   下次 autosave 以 mode:"existing" 把旧身份重建出来 → **两个文件，可见的那个不是正在编辑的那个**。
// → 纪律：**在赋值处归一化**，别在比较处补救。活动名一旦落地就已经是归一形式。
export function sessionBareName(sessionName: string) {
  const segments = (sessionName || "Untitled")   // 防御 fallback（正常路径名字来自 session-state 的 t("nd.untitled")）；config 在 store 上游不引 i18n
    .split("/")
    .map((s: string) => s.replace(/[\\:*?"<>|]+/g, "_").trim())
    .filter(Boolean);
  if (!segments.length) segments.push("Untitled");
  return segments.join("/");
}

// 把 sessionName 转成 cloud / IDB key 文件名。
//   "未命名"          → "未命名.ora"
//   "characters/wall" → "characters/wall.ora"
export function sessionFileName(sessionName: string) {
  return `${sessionBareName(sessionName)}.ora`;
}

// （encSessionFileName 已删 v415：零调用者。app 不再向 store 注入 encFileName——
//   「加密件云端叫 X.ora.zip」这条命名规则整个由库内部持有（见 app-store.ts 的说明）。）

// 云端 path → session name（sessionFileName/encSessionFileName 的逆）。
// 所有「path 去扩展名」的地方都走这里，别再散落 \.ora$ 正则（加密文件是 .zip）。
export function stripSessionExt(path: string) {
  return String(path).replace(/\.(ora|zip)$/i, "");
}

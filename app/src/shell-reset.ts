// 只清自己的离线壳（created 2026-10-21 by Claude Fable 5.1；逻辑原在 topbar-menu.ts「强制更新」里，还原出厂也要它，抽成一处）。
//   InkSoul cache ownership is product-specific and channel-specific. The local build
//   has no service worker of its own, so it must not unregister an existing M0 worker.
//   IDB / localStorage 一律不碰——那是「还原出厂」的事（factory-reset.ts），两个钮不合并（user 10-21：强制更新 = 只清缓存；彻底删除 = 变成新的）。
import { APP_ID } from "./config.ts";
import { currentPolicy } from "./deployment-policy.ts";
export const OWN_CACHE_PREFIX = `${APP_ID}-`;
export const DEV_CACHE_PREFIX = `${APP_ID}-dev-`;
/** 这个缓存是不是这个频道自己的壳（纯函数，测试直接测）。 */
export function isOwnShellCache(key: string, dev: boolean): boolean {
  return dev ? key.startsWith(DEV_CACHE_PREFIX) : key.startsWith(OWN_CACHE_PREFIX) && !key.startsWith(DEV_CACHE_PREFIX);
}

/** 注销管着当前页面的 SW + 删自己前缀的 Cache Storage。失败只吞单项（壳清不干净不该挡住 reload）。 */
export async function clearOwnShell(): Promise<void> {
  if (currentPolicy().serviceWorker && navigator.serviceWorker) {
    const r = await navigator.serviceWorker.getRegistration();
    if (r) await r.unregister().catch(() => {});
  }
  if (typeof caches !== "undefined") {
    const keys = await caches.keys();
    const dev = location.pathname.includes("/dev/");   // 家族 F-145：两个频道同一个 origin，强制更新只清自己这个频道的壳（service-worker.js 同一条规矩）
    for (const k of keys) if (isOwnShellCache(k, dev)) await caches.delete(k).catch(() => {});
  }
}

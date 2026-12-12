// Same on-disk limit as src-tauri/src/files.rs, including encryption overhead.
export const MIB = 1024 * 1024;
export const PROJECT_LIMIT = 256 * MIB;

export function projectCapacity(bytes: number) {
  const over = bytes > PROJECT_LIMIT;
  const close = bytes >= 0.8 * PROJECT_LIMIT;
  // Round usage up so a small overrun can never be displayed as “256 of 256”.
  const used = Math.ceil(bytes * 10 / MIB) / 10;
  const left = Math.max(0, Math.floor((PROJECT_LIMIT - bytes) * 10 / MIB) / 10);
  return { bytes, over, close, used, left };
}

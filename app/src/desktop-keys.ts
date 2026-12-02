// Pure key routing; drawing, save and text-editing keys stay with their existing owners.
export function desktopKeyAction(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat">): "fullscreen" | "block" | null {
  const modifier = e.ctrlKey || e.metaKey;
  if (e.key === "F11" && !modifier && !e.altKey && !e.shiftKey) return e.repeat ? "block" : "fullscreen";
  if (e.key === "F5" || (modifier && e.key.toLowerCase() === "r")) return "block";
  return null;
}

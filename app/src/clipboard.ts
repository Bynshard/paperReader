/** Clipboard write with a legacy fallback for LAN/PWA contexts without the async API. */
export async function writeClipboard(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try { copied = document.execCommand?.("copy") === true; } finally { area.remove(); }
  if (!copied) throw new Error("当前环境不支持剪贴板");
}

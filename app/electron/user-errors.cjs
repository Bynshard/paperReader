/**
 * Renderer-facing error sanitizer.
 *
 * Electron prefixes rejected ipcMain errors with internal channel names and
 * stack-like details.  Backup/restore failures must show only an actionable
 * user message; secrets and internal RPC/stack details never cross the bridge.
 */
function sanitizeIpcError(error, fallback = "操作失败，请稍后重试") {
  let text = typeof error === "string"
    ? error
    : String(error && error.message ? error.message : error || "");
  text = text
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .split(/\r?\n\s*at\s/)[0]
    .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [已隐藏]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|[A-Fa-f0-9]{32,})\b/g, "[已隐藏]")
    .replace(/(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, "$1: [已隐藏]")
    .trim();
  if (!text) return fallback;
  return text.length > 1000 ? `${text.slice(0, 1000)}…` : text;
}

module.exports = { sanitizeIpcError };

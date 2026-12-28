/** Clipboard write with a desktop bridge and a legacy fallback for constrained contexts. */
export async function writeClipboard(text: string) {
  const desktop = typeof window !== "undefined"
    ? (window as unknown as { moonlight?: { writeClipboard?: (value: string) => Promise<void> } }).moonlight
    : undefined;
  if (desktop && typeof desktop.writeClipboard === "function") {
    await desktop.writeClipboard(text);
    return;
  }

  let browserError: unknown = null;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      browserError = error;
    }
  }

  // Fall back to execCommand while preserving focus and any active PDF text
  // selection.  The scratch textarea is focused so execCommand("copy") copies
  // the requested text, then everything is restored.
  const active = typeof document !== "undefined" ? document.activeElement as HTMLElement | null : null;
  const selection = typeof window !== "undefined" ? window.getSelection?.() ?? null : null;
  const savedRanges: Range[] = [];
  const savedAnchor = selection ? { node: selection.anchorNode, offset: selection.anchorOffset } : null;
  const savedFocus = selection ? { node: selection.focusNode, offset: selection.focusOffset } : null;
  if (selection) {
    for (let index = 0; index < selection.rangeCount; index += 1) {
      savedRanges.push(selection.getRangeAt(index).cloneRange());
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  let copied = false;
  try {
    area.focus();
    area.setSelectionRange(0, area.value.length);
    area.select();
    copied = document.execCommand?.("copy") === true;
  } finally {
    area.remove();
    if (active && typeof active.focus === "function") {
      try { active.focus({ preventScroll: true }); } catch { active.focus(); }
    }
    if (selection) {
      selection.removeAllRanges();
      if (savedAnchor?.node && savedFocus?.node && typeof selection.setBaseAndExtent === "function") {
        try {
          selection.setBaseAndExtent(savedAnchor.node, savedAnchor.offset, savedFocus.node, savedFocus.offset);
        } catch {
          for (const range of savedRanges) selection.addRange(range);
        }
      } else {
        for (const range of savedRanges) selection.addRange(range);
      }
    }
  }
  if (!copied) {
    if (browserError instanceof Error) throw browserError;
    throw new Error("当前环境不支持剪贴板");
  }
}

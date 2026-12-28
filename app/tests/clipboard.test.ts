import { afterEach, describe, expect, it, vi } from "vitest";
import { writeClipboard } from "../src/clipboard";

const setClipboard = (writeText: (text: string) => Promise<void>) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return () => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "execCommand");
});

describe("clipboard writes", () => {
  it("uses the desktop clipboard when the native bridge is available", async ({ onTestFinished }) => {
    const desktop = vi.fn().mockResolvedValue(undefined);
    const browser = vi.fn().mockRejectedValue(new Error("permission denied"));
    vi.stubGlobal("moonlight", { writeClipboard: desktop });
    onTestFinished(setClipboard(browser));
    await writeClipboard("selected text");
    expect(desktop).toHaveBeenCalledExactlyOnceWith("selected text");
    expect(browser).not.toHaveBeenCalled();
  });

  it("falls back when the browser rejects and restores the selected PDF text", async ({ onTestFinished }) => {
    onTestFinished(setClipboard(vi.fn().mockRejectedValue(new Error("permission denied"))));
    const focusedPane = document.createElement("div");
    focusedPane.tabIndex = 0;
    const paragraph = document.createTextNode("original selection");
    focusedPane.appendChild(paragraph);
    document.body.appendChild(focusedPane);
    focusedPane.focus();
    window.getSelection()?.setBaseAndExtent(paragraph, 8, paragraph, 0);
    const copy = vi.fn(() => {
      const scratch = document.activeElement as HTMLTextAreaElement;
      expect(scratch.value).toBe("text to copy");
      expect(scratch.selectionEnd - scratch.selectionStart).toBe(scratch.value.length);
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: copy });

    await writeClipboard("text to copy");

    expect(copy).toHaveBeenCalledExactlyOnceWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(focusedPane);
    expect(window.getSelection()?.toString()).toBe("original");
    expect(window.getSelection()?.anchorOffset).toBe(8);
  });
});

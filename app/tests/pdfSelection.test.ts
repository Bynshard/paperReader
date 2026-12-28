import { describe, expect, it, vi } from "vitest";
import { orderTextColumns, textInsideBox } from "../src/pdfSelection";

function textLayer(lines: [string, number, number, number][]) {
  const layer = document.createElement("div");
  layer.className = "textLayer";
  for (const [text, x, y, width] of lines) {
    const span = document.createElement("span");
    span.textContent = text;
    span.getBoundingClientRect = () => new DOMRect(x, y, width, 10);
    layer.append(span);
  }
  return layer;
}

describe("PDF text layer geometry", () => {
  it("keeps native text ranges within a column and preserves inline spaces", () => {
    const layer = textLayer([
      ["left", 0, 0, 20], [" ", 20, 0, 4], ["one", 24, 0, 16], ["right one", 140, 0, 40],
      ["left two", 0, 20, 40], ["right two", 140, 20, 40],
    ]);
    orderTextColumns(layer, 0);
    expect(Array.from(layer.children, e => e.tagName === "BR" ? "\n" : e.textContent).join(""))
      .toBe("left one\nleft two\nright one\nright two");
  });

  it("preserves existing DOM order for isolated column-sized gaps", () => {
    const layer = textLayer([["before", 120, 0, 25], ["after", 0, 0, 25]]);
    orderTextColumns(layer, 0);
    expect(layer.textContent).toBe("beforeafter");
  });

  it("clips marquee at grapheme boundaries and joins adjacent fragments of one word", () => {
    const holder = document.createElement("div");
    holder.append(textLayer([["pre", 0, 0, 30], ["fix e\u0301nd", 30, 0, 70]]));
    const original = document.createRange.bind(document);
    const create = vi.spyOn(document, "createRange").mockImplementation(() => {
      const range = original();
      range.getBoundingClientRect = () => new DOMRect(30 + range.startOffset * 10, 0, 10, 10);
      return range;
    });
    try {
      expect(textInsideBox(holder, { left: 0, top: 0, right: 79, bottom: 10 }, 0)).toBe("prefix e\u0301");
    } finally { create.mockRestore(); }
  });
});

it("uses embedded glyph advances and TJ spacing even when a fallback font includes punctuation", async () => {
  const { bindGlyphCarets, pdfCarets } = await import("../src/pdfGlyphs");
  const layer = textLayer([["W: i", 0, 0, 30]]);
  const span = layer.firstElementChild as HTMLElement;
  const item = {str: "W: i", fontName: "f", dir: "ltr", width: 30, transform: [20, 0, 0, 20, 0, 0]};
  const glyphs = [{unicode: "W", width: 800}, {unicode: ":", width: 200}, -200, {unicode: "i", width: 300}];
  bindGlyphCarets([item], [span], {fnArray: [1, 2], argsArray: [["f", 20], [glyphs]]}, {setFont: 1, showText: 2, save: 3, restore: 4});
  expect(pdfCarets.get(span.firstChild as Text)).toEqual([0, 800 / 1500, 1000 / 1500, 1200 / 1500, 1]);
});

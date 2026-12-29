import { describe, expect, it } from "vitest";
import { citationNumbers, extractPdfReferences, matchLinkedReference, matchNumberedReferences } from "../src/pdfReferences";

const line = (text: string, x: number, y: number, height = 10) => ({ text, bbox: [x, y, x + 200, y + height] });
type Document = Parameters<typeof extractPdfReferences>[0];
type ReadLines = Parameters<typeof extractPdfReferences>[1];
const testDocument = (
  pages: ReturnType<typeof line>[][],
  destinations: Record<string, unknown[]> = {},
  annotations: Record<number, { subtype: string; rect: number[]; url: string }[]> = {},
) => ({
  numPages: pages.length,
  getDestinations: async () => destinations,
  getPage: async (page: number) => ({
    ref: { num: page, gen: 0 },
    getViewport: () => ({
      height: 800,
      convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
      convertToViewportRectangle: (rect: number[]) => rect,
    }),
    getTextContent: async () => ({ items: pages[page - 1] }),
    getAnnotations: async () => annotations[page] ?? [],
  }),
}) as unknown as Document;
const readLines = ((items: unknown) => items) as ReadLines;

describe("PDF bibliography", () => {
  it("extracts numbered entries after the heading and preserves TeX link destinations", async () => {
    const document = testDocument([
      [line("See [1] for details", 50, 85)],
      [
        line("References", 50, 60, 14),
        line("[1] A cited paper", 50, 90),
        line("arXiv:2410.12247, 2024.", 68, 103),
        line("[2] Another cited paper", 50, 128),
        line("2025. https://doi.org/10.1000/xyz", 68, 141),
      ],
      [line("Supplementary Materials", 50, 90), line("1. Additional experiment", 50, 130)],
    ], { "cite.second": [{ num: 2, gen: 0 }, { name: "XYZ" }, 50, 672] });
    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(rows.map((row) => [row.number, row.url])).toEqual([
      ["1", "https://arxiv.org/abs/2410.12247"],
      ["2", "https://doi.org/10.1000/xyz"],
    ]);
    expect(matchLinkedReference(rows, { page: 2, fraction: 0.16, name: "cite.second" })?.number).toBe("2");
    expect(matchLinkedReference(rows, { page: 2, fraction: 0.16, name: "section.next", x: 50, y: 128 })).toBeUndefined();
    expect(matchLinkedReference(rows, { page: 2, fraction: 0.16, x: 50, y: 128 })?.number).toBe("2");
    expect(citationNumbers("2–4,1; 3")).toEqual(["2", "3", "4", "1"]);
    expect(matchNumberedReferences(rows, citationNumbers("1–3")).map((row) => row.number)).toEqual(["1", "2"]);
  });

  it("resolves PDF.js indirect destination references through getPageIndex", async () => {
    const document = testDocument([
      [line("Body [5]", 50, 85)],
      [line("References", 50, 60, 14), line("[5] A cited paper", 50, 128)],
    ], { "cite.five": [{ num: 99, gen: 0 }, { name: "XYZ" }, 50, 672] });
    (document as any).getPageIndex = async () => 1;
    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(rows[0]?.destinations).toEqual(["cite.five"]);
    expect(matchLinkedReference(rows, { page: 2, fraction: 0.16, name: "cite.five" })?.number).toBe("5");
  });

  it("joins marker-only text items with the following bibliography lines", async () => {
    const rows = await extractPdfReferences(testDocument([[
      line("References", 50, 65),
      line("[1]", 50, 90),
      line("A cited paper, 2024.", 68, 103),
      line("[2]", 50, 128),
      line("Another cited paper, 2025.", 68, 141),
    ]]), readLines, () => true);
    expect(rows.map(({ number, text }) => [number, text])).toEqual([
      ["1", "A cited paper, 2024."],
      ["2", "Another cited paper, 2025."],
    ]);
  });

  it("extracts unnumbered entries from citation anchors without confusing neighboring columns", async () => {
    const document = testDocument([[
      line("References", 50, 65),
      line("A. Author. One work, 2024.", 50, 92),
      line("B. Author. Another work, 2025.", 310, 92),
    ]], {
      "cite.one": [{ num: 1, gen: 0 }, { name: "XYZ" }, 50, 708],
      "cite.two": [{ num: 1, gen: 0 }, { name: "XYZ" }, 310, 708],
    });
    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(rows.map((row) => row.destinations)).toEqual([["cite.one"], ["cite.two"]]);
    expect(matchLinkedReference(rows, { page: 1, fraction: 0.115, name: "cite.two" })?.text).toBe("B. Author. Another work, 2025.");
  });

  it("recognises unnumbered author–year entries aligned flush left", async () => {
    const rows = await extractPdfReferences(testDocument([[
      line("References", 50, 65),
      line("Adams, A. (2022). A small case study.", 50, 92),
      line("Example Journal.", 50, 104),
      line("Baker, B., & Chen, C. (2023). Reading on paper.", 50, 117),
      line("Davis, D. 2024. Reproducible workflows.", 50, 130),
    ]]), readLines, () => true);
    expect(rows.map(({ text }) => text)).toEqual([
      "Adams, A. (2022). A small case study. Example Journal.",
      "Baker, B., & Chen, C. (2023). Reading on paper.",
      "Davis, D. 2024. Reproducible workflows.",
    ]);
  });

  it("excludes a changing running header next to a repeating header", async () => {
    const rows = await extractPdfReferences(testDocument([
      [
        line("Proceedings of the conference", 50, 48),
        line("Title of current paper", 350, 48),
        line("References", 50, 74),
        line("[1] A cited paper", 50, 95),
      ],
      [
        line("Proceedings of the conference", 50, 48),
        line("Authors of current paper", 350, 49),
        line("A continuation of the same citation", 68, 77),
        line("[2] Another cited paper", 50, 95),
      ],
    ]), readLines, () => true);
    expect(rows.map(({ text }) => text)).toEqual([
      "A cited paper A continuation of the same citation", "Another cited paper",
    ]);
  });

  it("uses the complete embedded DOI when the printed DOI wraps", async () => {
    const doi = "https://doi.org/10.5555/example-article.2024.123";
    const rows = await extractPdfReferences(testDocument([[
      line("References", 50, 65),
      line("[1] A cited paper", 50, 90),
      line("https://doi.org/10.5555/example-", 68, 103),
      line("article.2024.123", 68, 116),
    ]], {}, { 1: [{ subtype: "Link", rect: [68, 103, 260, 113], url: doi }] }), readLines, () => true);
    expect(rows[0]?.url).toBe(doi);
    expect(rows[0]?.text).toContain(doi);
    expect(rows[0]?.text).not.toContain("example- article");
  });

  it("finds the bibliography before a long appendix and stops at its boundary", async () => {
    const appendix = [line("Appendix A. Experiment tables", 50, 65), line("Remaining appendix text", 50, 95)];
    const document = testDocument([
      [line("See [1] for details", 50, 85)],
      [line("References", 50, 65), line("[1] A cited paper", 50, 90)],
      ...Array.from({ length: 161 }, () => appendix),
    ]);
    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(rows.map(({ page, text }) => [page, text])).toEqual([[2, "A cited paper"]]);
  });

  it("rereads only the distant citation pages in a long PDF without section headings", async () => {
    const trailing = [line("Remaining appendix text without a heading", 50, 105)];
    const document = testDocument([
      [line("Cited papers are linked in this chapter.", 50, 85)],
      [line("A. Author. One work, 2024.", 50, 92)],
      [line("A continuation of the first entry.", 68, 105)],
      [line("B. Author. Another work, 2025.", 50, 92)],
      ...Array.from({ length: 180 }, () => trailing),
    ], {
      "cite.one": [{ num: 2, gen: 0 }, { name: "XYZ" }, 50, 708],
      "cite.two": [{ num: 4, gen: 0 }, { name: "XYZ" }, 50, 708],
    });
    const original = document.getPage.bind(document);
    const textReads: number[] = [];
    document.getPage = async (number) => {
      const page = await original(number);
      const getText = page.getTextContent.bind(page);
      page.getTextContent = (options) => {
        textReads.push(number);
        return getText(options);
      };
      return page;
    };

    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(textReads.slice(0, document.numPages)).toEqual(
      Array.from({ length: document.numPages }, (_, index) => document.numPages - index),
    );
    expect(textReads.slice(document.numPages)).toEqual([2, 3, 4]);
    expect(matchLinkedReference(rows, { page: 2, fraction: 0.115, name: "cite.one" })?.text)
      .toBe("A. Author. One work, 2024. A continuation of the first entry.");
    expect(matchLinkedReference(rows, { page: 4, fraction: 0.115, name: "cite.two" })?.text)
      .toBe("B. Author. Another work, 2025.");
  });

  it("stops an in-progress reverse search when its caller cancels", async () => {
    const document = testDocument(Array.from({ length: 30 }, () => [line("Body text", 50, 65)]));
    const original = document.getPage.bind(document);
    const scanned: number[] = [];
    document.getPage = (number) => {
      scanned.push(number);
      return original(number);
    };
    await expect(extractPdfReferences(document, readLines, () => scanned.length < 3)).resolves.toEqual([]);
    expect(scanned).toEqual([30, 29, 28]);
  });
});

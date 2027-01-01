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
      width: 600,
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

  it("extracts two-column word-span references without interleaving, dehyphenates, and drops a centered supplementary cover", async () => {
    const span = (text: string, x: number, y: number, right: number) => ({ text, bbox: [x, y, right, y + 10] });
    const referencesPage = [
      line("References", 50, 60),
      // Left column entry: Mud-hakar and strat-egy soft hyphen wraps across spans/lines.
      span("Krish", 68, 100, 100), span("Agarwal,", 104, 100, 158), span("Rishi", 162, 100, 205), span("Astra,", 209, 100, 258), span("Mud-", 262, 100, 297),
      span("hakar", 68, 112, 105), span("Srivatsa.", 109, 112, 160), span("Hadacore", 166, 112, 220), span("paper", 224, 112, 270), span("strat-", 274, 112, 297),
      span("egy", 68, 124, 92), span("paper,", 96, 124, 135), span("2024.", 139, 124, 175),
      // Right column entries: Paulius ... Al-ben and Ruizhe Wang ... 2025.
      span("Paulius", 320, 90, 365), span("Micikevicius,", 370, 90, 465), span("Jonah", 470, 90, 520), span("Al-", 530, 90, 549),
      span("ben,", 320, 102, 345), span("and", 350, 102, 375), span("Hao", 380, 102, 405), span("Wu.", 410, 102, 430), span("Mixed", 436, 102, 480),
      span("precision", 320, 114, 380), span("training.", 385, 114, 440), span("2023.", 445, 114, 480),
      span("Ruizhe", 320, 140, 358), span("Wang,", 363, 140, 405), span("Yeyun", 410, 140, 450), span("Gong,", 455, 140, 495), span("and", 500, 140, 525), span("Peng", 530, 140, 549),
      span("Cheng.", 320, 152, 370), span("Optimizing", 375, 152, 440), span("large", 445, 152, 480), span("language", 485, 152, 549),
      span("model", 320, 164, 360), span("training", 365, 164, 420), span("with", 425, 164, 455), span("fp4", 460, 164, 490), span("quantization,", 495, 164, 549),
      span("2025.", 320, 176, 360), span("URL", 365, 176, 390), span("https://arxiv.org/abs/2501.17116", 395, 176, 549),
    ];
    const supplementaryPage = [
      line("Training LLMs with MXFP4:", 200, 100),
      line("Supplementary Materials", 220, 113),
      line("1. Additional experiment", 50, 150),
    ];
    const document = testDocument([[line("Body text", 50, 85)], referencesPage, supplementaryPage], {
      "cite.hadacore": [{ num: 2, gen: 0 }, { name: "XYZ" }, 63, 702], // line y=100, anchor y=98
      "cite.mpiclr": [{ num: 2, gen: 0 }, { name: "XYZ" }, 315, 712], // line y=90, anchor y=88
      "cite.msfp4": [{ num: 2, gen: 0 }, { name: "XYZ" }, 315, 662], // line y=140, anchor y=138
    });
    const rows = await extractPdfReferences(document, readLines, () => true);
    expect(rows).toHaveLength(3);
    const hadacore = matchLinkedReference(rows, { page: 2, fraction: 0.125, name: "cite.hadacore" });
    expect(hadacore?.text).toContain("Krish Agarwal, Rishi Astra, Mudhakar Srivatsa.");
    expect(hadacore?.text).toContain("Hadacore paper strategy paper, 2024.");
    expect(hadacore?.text).not.toMatch(/Mud-|strat-\s|Paulius|Ruizhe/);
    const mpiclr = matchLinkedReference(rows, { page: 2, fraction: 0.1125, name: "cite.mpiclr" });
    expect(mpiclr?.text).toContain("Paulius Micikevicius, Jonah Alben, and Hao Wu.");
    expect(mpiclr?.text).not.toContain("Al- ben");
    expect(mpiclr?.text).not.toMatch(/Krish|Ruizhe/);
    const msfp4 = matchLinkedReference(rows, { page: 2, fraction: 0.175, name: "cite.msfp4" });
    expect(msfp4?.text).toContain("Ruizhe Wang, Yeyun Gong, and Peng");
    expect(msfp4?.text).toContain("Optimizing large language model training with fp4 quantization, 2025.");
    expect(msfp4?.text).not.toMatch(/Paulius|Krish/);
    expect(rows.some((row) => /Supplementary Materials|Training LLMs|Additional experiment/.test(row.text))).toBe(false);
  });

  it("falls back to vertical gaps and indents for non-hyperref two-column author-year bibliographies", async () => {
    const rows = await extractPdfReferences(testDocument([[
      line("References", 50, 60),
      line("Ruizhe Wang, Yeyun Gong, and Peng Cheng. Large", 50, 90),
      line("language training with quantization, 2025.", 50, 102),
      line("Alice Smith, Bob Jones. Efficient kernels", 50, 130),
      line("for compact models, 2024.", 50, 142),
      line("Chris Lee, Dana Wu. Parallel decoding", 50, 170),
      line("for long documents, 2023.", 50, 182),
      line("Maya Patel, Liam Chen. Sparse attention", 310, 90),
      line("for long contexts, 2024.", 310, 102),
      line("Noah Kim, Olga Diaz. Memory layout", 310, 130),
      line("optimization, 2023.", 310, 142),
    ]]), readLines, () => true);
    expect(rows.map((row) => row.text)).toEqual([
      "Ruizhe Wang, Yeyun Gong, and Peng Cheng. Large language training with quantization, 2025.",
      "Alice Smith, Bob Jones. Efficient kernels for compact models, 2024.",
      "Chris Lee, Dana Wu. Parallel decoding for long documents, 2023.",
      "Maya Patel, Liam Chen. Sparse attention for long contexts, 2024.",
      "Noah Kim, Olga Diaz. Memory layout optimization, 2023.",
    ]);
  });

  it("handles a mid-column References heading and an A Artifact Appendix boundary", async () => {
    const rows = await extractPdfReferences(testDocument([
      [line("Body text cites [1].", 50, 85)],
      [
        line("7 Conclusion", 50, 82),
        line("We conclude the paper.", 50, 100),
        line("Acknowledgement", 50, 140),
        line("We thank the reviewers.", 50, 155),
        line("References", 318, 82),
        line("[1] First cited paper.", 318, 105),
        line("https://example.org/one", 336, 118),
        line("[2] Second cited paper.", 318, 145),
        line("Journal of Examples, 2024.", 336, 158),
      ],
      [
        line("[3] Third cited paper before appendix.", 50, 82),
        line("More details for the third paper.", 68, 95),
        line("A Artifact Appendix", 50, 150),
        line("Our artifact is available online.", 50, 175),
        line("Continuing appendix text in right column.", 318, 82),
        line("More appendix text in the right column.", 318, 100),
      ],
    ]), readLines, () => true);
    expect(rows.map(({ number, text }) => [number, text])).toEqual([
      ["1", "First cited paper. https://example.org/one"],
      ["2", "Second cited paper. Journal of Examples, 2024."],
      ["3", "Third cited paper before appendix. More details for the third paper."],
    ]);
    expect(rows.some((row) => /Conclusion|Acknowledgement|Artifact Appendix|appendix text/.test(row.text))).toBe(false);
  });

  it("segments two-column hanging-indent author-year references and stops at A Implementation Details", async () => {
    const rows = await extractPdfReferences(testDocument([
      [line("Body text.", 50, 85)],
      [
        line("References", 50, 65),
        line("Aidan N Gomez, Mengye Ren. 2017. Reversible residual", 50, 90),
        line("work on reversible residual networks.", 60, 102),
        line("Advances in neural systems,", 60, 114),
        line("30.", 60, 126),
        line("Junxian He, Chunting Zhou. 2021. Unified transfer", 50, 140),
        line("learning for parameter adaptation.", 60, 152),
        line("Dan Hendrycks, Collin Burns. 2020. Measuring massive", 50, 180),
        line("multitask language understanding.", 60, 192),
        line("continuation across the column boundary.", 320, 82),
        line("Neil Houlsby, Andrei Giurgiu. 2019. Parameter-efficient", 310, 112),
        line("transfer learning with adapters.", 320, 124),
        line("Edward Hu, Yelong Shen. 2021. Lora low-rank", 310, 150),
        line("adaptation of large models.", 320, 162),
        line("Shankar Iyer. 2017. First quora dataset.", 310, 180),
        line("Question pairs collection.", 320, 192),
      ],
      [
        line("Barret Zoph and Quoc Le. 2016. Neural architecture", 50, 82),
        line("search with reinforcement learning.", 60, 94),
        line("Alex Wang, Amanpreet Singh. 2018. Glue benchmark", 50, 110),
        line("for natural language understanding.", 60, 122),
        line("More references on the right column.", 310, 82),
        line("with continuation details.", 320, 94),
        line("Another right column reference.", 310, 116),
        line("with more details here.", 320, 128),
        line("A Implementation Details", 310, 150),
        line("Appendix text that should not be included.", 310, 175),
      ],
    ]), readLines, () => true);
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.number === "")).toBe(true);
    expect(rows[0]?.text).toContain("Advances in neural systems, 30.");
    expect(rows.some((row) => row.text.trim() === "30.")).toBe(false);
    expect(rows[2]?.text).toContain("Dan Hendrycks, Collin Burns.");
    expect(rows[2]?.text).toContain("continuation across the column boundary.");
    expect(rows[7]?.text).toBe("Alex Wang, Amanpreet Singh. 2018. Glue benchmark for natural language understanding.");
    expect(rows.some((row) => /Implementation Details|Appendix text/.test(row.text))).toBe(false);
  });

  it("does not create a fake reference row for a wrapped 760. continuation line", async () => {
    const rows = await extractPdfReferences(testDocument([[
      line("References", 50, 65),
      line("[1] First cited paper.", 50, 90),
      line("760.", 70, 103),
      line("[2] Second cited paper.", 50, 128),
      line("Journal 2024.", 70, 141),
      line("[3] Third cited paper.", 50, 166),
    ]]), readLines, () => true);
    expect(rows.map(({ number, text }) => [number, text])).toEqual([
      ["1", "First cited paper. 760."],
      ["2", "Second cited paper. Journal 2024."],
      ["3", "Third cited paper."],
    ]);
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

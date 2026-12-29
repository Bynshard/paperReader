import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import FolderTree from "../src/FolderTree";
import { citationNumbers, extractPdfReferences } from "../src/pdfReferences";
import { matchTextReference } from "../src/PdfPane";

const api = vi.hoisted(() => ({
  saveCategory: vi.fn(), folderMove: vi.fn(() => Promise.resolve()), folderDelete: vi.fn(),
  tagRename: vi.fn(), tagSetColor: vi.fn(), tagDelete: vi.fn(),
}));
vi.mock("../src/api", () => ({ api }));

type Line = { text: string; bbox: number[] };
const line = (text: string, x = 50, y = 80): Line => ({ text, bbox: [x, y, x + 260, y + 10] });
const documentFor = (pages: Line[][]) => ({
  numPages: pages.length,
  getDestinations: async () => ({}),
  getPage: async (page: number) => ({
    getViewport: () => ({ height: 800, convertToViewportPoint: (x: number, y: number) => [x, 800 - y], convertToViewportRectangle: (rect: number[]) => rect }),
    getTextContent: async () => ({ items: pages[page - 1] }),
    getAnnotations: async () => [],
  }),
});
const readLines = ((items: unknown) => items) as Parameters<typeof extractPdfReferences>[1];
const tree = [
  { id: "root", name: "AI · DL · HPC", parent_id: null, paper_count: 12 },
  { id: "method", name: "01 模型与算法", parent_id: "root", paper_count: 3 },
  { id: "compiler", name: "04 编译器、运行时与算子", parent_id: "root", paper_count: 5 },
  { id: "kernel", name: "Kernel 与算子优化", parent_id: "compiler", paper_count: 12 },
  { id: "child", name: "英伟达算算法优化", parent_id: "kernel", paper_count: 1 },
];

function renderTree() {
  return render(<FolderTree items={tree} selected={undefined} onSelect={vi.fn()} onChanged={vi.fn()} />);
}

describe("citation and nested-folder interaction suite", () => {
  it("TC-01 parses a single bracket citation", () => expect(matchTextReference("See [12]", 5)?.number).toBe("12"));
  it("TC-02 parses comma-separated citations", () => expect(matchTextReference("See [1, 3, 5]", 5)?.queries).toEqual(["[1]", "[3]", "[5]"]));
  it("TC-03 parses an en-dash citation range", () => expect(matchTextReference("See [12–15]", 5)?.number).toBe("12–15"));
  it("TC-04 ignores an interval-like bracket", () => expect(matchTextReference("interval [1, 2]", 10)).toBeNull());
  it("TC-05 recognises Figure references", () => expect(matchTextReference("Figure 2 shows the result", 2)?.kind).toBe("figure"));
  it("TC-06 recognises abbreviated table references", () => expect(matchTextReference("Tab. 3 reports the scores", 2)?.kind).toBe("table"));
  it("TC-07 recognises equation references", () => expect(matchTextReference("Eq. (4) is stable", 2)?.kind).toBe("equation"));
  it("TC-08 recognises section references", () => expect(matchTextReference("Section 2.1 explains it", 2)?.kind).toBe("section"));
  it("TC-09 recognises algorithm references", () => expect(matchTextReference("Algorithm 7 is used", 2)?.kind).toBe("algorithm"));
  it("TC-10 keeps a citation match at the clicked offset", () => expect(matchTextReference("plain text [4] tail", 12)?.text).toBe("[4]"));
  it("TC-11 expands a citation range into ordered numbers", () => expect(citationNumbers("2–4,1; 3")).toEqual(["2", "3", "4", "1"]));
  it("TC-12 de-duplicates repeated citation numbers", () => expect(citationNumbers("[1, 1, 2]")).toEqual(["1", "2"]));
  it("TC-13 handles an em-dash range", () => expect(citationNumbers("5—7")).toEqual(["5", "6", "7"]));
  it("TC-14 handles whitespace around a range", () => expect(citationNumbers("8 – 9")).toEqual(["8", "9"]));
  it("TC-15 leaves an empty citation query empty", () => expect(citationNumbers("")).toEqual([]));
  it("TC-16 extracts two references split inside one PDF text line", async () => {
    const rows = await extractPdfReferences(documentFor([[line("References", 50, 50), line("[1] First paper [2] Second paper", 50, 80)]]), readLines);
    expect(rows.map((row) => row.number)).toEqual(["1", "2"]);
  });
  it("TC-17 preserves each split reference's text", async () => {
    const rows = await extractPdfReferences(documentFor([[line("References", 50, 50), line("[1] First paper [2] Second paper", 50, 80)]]), readLines);
    expect(rows.map((row) => row.text)).toEqual(["First paper", "Second paper"]);
  });
  it("TC-18 keeps a normal multi-line numbered reference intact", async () => {
    const rows = await extractPdfReferences(documentFor([[line("References", 50, 50), line("[1] First paper", 50, 80), line("Journal of Systems", 70, 95)]]), readLines);
    expect(rows[0]?.text).toBe("First paper Journal of Systems");
  });
  it("TC-19 recognises a later split reference after a URL", async () => {
    const rows = await extractPdfReferences(documentFor([[line("References", 50, 50), line("[1] Site https://example.org [2] Research paper", 50, 80)]]), readLines);
    expect(rows.map((row) => row.number)).toEqual(["1", "2"]);
  });
  it("TC-20 returns no bibliography for a page without a heading", async () => {
    const rows = await extractPdfReferences(documentFor([[line("Body text", 50, 50)]]), readLines);
    expect(rows).toEqual([]);
  });
  it("TC-21 renders a nested tree with the root level", () => { renderTree(); expect(screen.getByText("AI · DL · HPC")).toBeTruthy(); });
  it("TC-22 exposes the root as a treeitem", () => { renderTree(); expect(screen.getByRole("treeitem", { name: /AI · DL · HPC/ })).toBeTruthy(); });
  it("TC-23 exposes nested aria levels", () => { renderTree(); expect(screen.getByRole("treeitem", { name: /Kernel 与算子优化/ }).getAttribute("aria-level")).toBe("3"); });
  it("TC-24 shows child rows while a root is expanded", () => { renderTree(); expect(screen.getByText("01 模型与算法")).toBeTruthy(); });
  it("TC-25 collapses a root with its visible toggle", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: "折叠 AI · DL · HPC" })); expect(screen.queryByText("01 模型与算法")).toBeNull(); });
  it("TC-26 expands a collapsed root with its visible toggle", () => { renderTree(); const toggle = screen.getByRole("button", { name: "折叠 AI · DL · HPC" }); fireEvent.click(toggle); fireEvent.click(screen.getByRole("button", { name: "展开 AI · DL · HPC" })); expect(screen.getByText("01 模型与算法")).toBeTruthy(); });
  it("TC-27 collapses only one nested branch", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: /折叠 .*Kernel 与算子优化$/ })); expect(screen.queryByText("英伟达算算法优化")).toBeNull(); expect(screen.getByText("01 模型与算法")).toBeTruthy(); });
  it("TC-28 expands one collapsed branch with its own toggle", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: "折叠 AI · DL · HPC" })); fireEvent.click(screen.getByRole("button", { name: "展开 AI · DL · HPC" })); expect(screen.getByText("英伟达算算法优化")).toBeTruthy(); });
  it("TC-29 collapses only the selected nested branch", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: /折叠 .*Kernel 与算子优化$/ })); expect(screen.queryByText("英伟达算算法优化")).toBeNull(); expect(screen.getByText("01 模型与算法")).toBeTruthy(); });
  it("TC-30 ArrowRight expands a collapsed branch", () => { renderTree(); const root = screen.getByRole("treeitem", { name: /AI · DL · HPC/ }); fireEvent.keyDown(root, { key: "ArrowLeft" }); fireEvent.keyDown(root, { key: "ArrowRight" }); expect(screen.getByText("01 模型与算法")).toBeTruthy(); });
  it("TC-31 ArrowRight focuses the first child when open", async () => { renderTree(); const root = screen.getByRole("treeitem", { name: /AI · DL · HPC/ }); fireEvent.keyDown(root, { key: "ArrowRight" }); await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: /01 模型与算法/ }))); });
  it("TC-32 ArrowLeft collapses an open branch", () => { renderTree(); const root = screen.getByRole("treeitem", { name: /AI · DL · HPC/ }); fireEvent.keyDown(root, { key: "ArrowLeft" }); expect(screen.queryByText("01 模型与算法")).toBeNull(); });
  it("TC-33 ArrowLeft from a child focuses its parent", async () => { renderTree(); const child = screen.getByRole("treeitem", { name: /01 模型与算法/ }); fireEvent.keyDown(child, { key: "ArrowLeft" }); await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: /AI · DL · HPC/ }))); });
  it("TC-34 ArrowDown moves to the next visible row", async () => { renderTree(); const root = screen.getByRole("treeitem", { name: /AI · DL · HPC/ }); fireEvent.keyDown(root, { key: "ArrowDown" }); await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: /01 模型与算法/ }))); });
  it("TC-35 ArrowUp moves to the previous visible row", async () => { renderTree(); const child = screen.getByRole("treeitem", { name: /01 模型与算法/ }); fireEvent.keyDown(child, { key: "ArrowUp" }); await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: /AI · DL · HPC/ }))); });
  it("TC-36 Enter selects a directory", () => { const onSelect = vi.fn(); render(<FolderTree items={tree} onSelect={onSelect} />); fireEvent.keyDown(screen.getByRole("treeitem", { name: /AI · DL · HPC/ }), { key: "Enter" }); expect(onSelect).toHaveBeenCalledWith("root", "AI · DL · HPC"); });
  it("TC-37 Space toggles a directory", () => { renderTree(); const root = screen.getByRole("treeitem", { name: /AI · DL · HPC/ }); fireEvent.keyDown(root, { key: " " }); expect(screen.queryByText("01 模型与算法")).toBeNull(); });
  it("TC-38 Space selects a leaf", () => { const onSelect = vi.fn(); render(<FolderTree items={tree} onSelect={onSelect} />); const leaf = screen.getByRole("treeitem", { name: /英伟达算算法优化/ }); fireEvent.keyDown(leaf, { key: " " }); expect(onSelect).toHaveBeenCalledWith("child", "AI · DL · HPC / 04 编译器、运行时与算子 / Kernel 与算子优化 / 英伟达算算法优化"); });
  it("TC-39 reports the selected state on a treeitem", () => { render(<FolderTree items={tree} selected="compiler" onSelect={vi.fn()} />); expect(screen.getByRole("treeitem", { name: /04 编译器/ }).getAttribute("aria-selected")).toBe("true"); });
  it("TC-40 shows paper counts beside folders", () => { renderTree(); expect(screen.getAllByText("12").length).toBeGreaterThan(0); });
  it("TC-41 exposes the full folder path as a tooltip", () => { renderTree(); expect(screen.getAllByTitle(/AI · DL · HPC \/ 04 编译器/).length).toBeGreaterThan(0); });
  it("TC-42 disables the toggle for a leaf", () => { renderTree(); const leafButtons = screen.getAllByRole("button", { name: /英伟达算算法优化$/ }); expect(leafButtons.some((button) => button.hasAttribute("disabled"))).toBe(true); });
  it("TC-43 re-expands the same branch after a local collapse", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: /折叠 .*04 编译器、运行时与算子$/ })); expect(screen.queryByText("Kernel 与算子优化")).toBeNull(); fireEvent.click(screen.getByRole("button", { name: /展开 .*04 编译器、运行时与算子$/ })); expect(screen.getByText("Kernel 与算子优化")).toBeTruthy(); });
  it("TC-44 arrow navigation does not select a folder", () => { const onSelect = vi.fn(); render(<FolderTree items={tree} onSelect={onSelect} />); fireEvent.keyDown(screen.getByRole("treeitem", { name: /AI · DL · HPC/ }), { key: "ArrowDown" }); expect(onSelect).not.toHaveBeenCalled(); });
  it("TC-45 supports a third nested level after keyboard expansion", () => { renderTree(); fireEvent.click(screen.getByRole("button", { name: /折叠 .*04 编译器、运行时与算子$/ })); expect(screen.queryByText("Kernel 与算子优化")).toBeNull(); const compiler = screen.getByRole("treeitem", { name: /04 编译器/ }); fireEvent.keyDown(compiler, { key: "ArrowRight" }); expect(screen.getByText("Kernel 与算子优化")).toBeTruthy(); });
  it("TC-46 renders an empty-directory state", () => { render(<FolderTree items={[]} onSelect={vi.fn()} />); expect(screen.getByText("暂无目录")).toBeTruthy(); });
  it("TC-47 keeps an orphan category reachable at the root", () => { render(<FolderTree items={[{ id: "orphan", name: "孤立目录", parent_id: "missing" }]} onSelect={vi.fn()} />); expect(screen.getByText("孤立目录")).toBeTruthy(); });
  it("TC-48 renders multiple root directories in order", () => { render(<FolderTree items={[{ id: "a", name: "方法", parent_id: null }, { id: "b", name: "实验", parent_id: null }]} onSelect={vi.fn()} />); expect(screen.getByText("方法")).toBeTruthy(); expect(screen.getByText("实验")).toBeTruthy(); });
  it("TC-49 moves a directory onto another directory", async () => { renderTree(); const source = screen.getByRole("treeitem", { name: /01 模型与算法/ }); const target = screen.getByRole("treeitem", { name: /04 编译器/ }); const dataTransfer = { types: ["application/x-moonlight-category-id"], getData: () => "method", setData: vi.fn(), effectAllowed: "" } as unknown as DataTransfer; fireEvent.dragStart(source, { dataTransfer }); fireEvent.dragOver(target, { dataTransfer }); fireEvent.drop(target, { dataTransfer }); expect(api.folderMove).toHaveBeenCalledWith("method", "compiler"); });
  it("TC-50 keeps the tree role discoverable for assistive technology", () => { renderTree(); expect(screen.getByRole("tree", { name: "论文目录" })).toBeTruthy(); });
});

import { afterEach, expect, it, vi } from "vitest";
import { desktopPdfSource, PDF_CHUNK_SIZE } from "../src/pdfStream";

vi.mock("pdfjs-dist", () => ({
  PDFDataRangeTransport: class {
    constructor(public length: number, public initialData: Uint8Array) { }
    onDataRange = vi.fn();
  },
}));
afterEach(() => vi.unstubAllGlobals());

function partial(begin: number, end: number, total: number) {
  return new Response(new Uint8Array(end - begin), {
    status: 206, headers: { "content-range": `bytes ${begin}-${end - 1}/${total}` },
  });
}
it("loads the first chunk and requests only the PDF.js byte intervals", async () => {
  const total = PDF_CHUNK_SIZE * 3;
  const fetch = vi.fn().mockResolvedValueOnce(partial(0, PDF_CHUNK_SIZE, total))
    .mockResolvedValueOnce(partial(2 * PDF_CHUNK_SIZE, total, total));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController(), failed = vi.fn();
  const source = await desktopPdfSource("moonlight-pdf://version/id", controller, failed);
  const range = source.range!;
  expect(range.length).toBe(total);
  range.requestDataRange(2 * PDF_CHUNK_SIZE, total);
  await vi.waitFor(() => expect(range.onDataRange).toHaveBeenCalledOnce());
  expect(fetch.mock.calls.map(call => call[1].headers.Range)).toEqual(["bytes=0-65535", "bytes=131072-196607"]);
  range.abort();
  expect(controller.signal.aborted).toBe(true);
  expect(failed).not.toHaveBeenCalled();
});
it("rejects incorrect offsets before handing corrupt bytes to PDF.js", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(partial(1, 6, 6)));
  await expect(desktopPdfSource("moonlight-pdf://version/id", new AbortController(), vi.fn())).rejects.toThrow("分段范围不一致");
});

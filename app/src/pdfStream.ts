import { PDFDataRangeTransport } from "pdfjs-dist";

/** Range chunk size used for both the initial fetch and PDF.js requests. */
export const PDF_CHUNK_SIZE = 64 * 1024;

export type DesktopPdfSource = {
  /** Range-capable URL handed to PDF.js / kept by the pane. */
  url: string;
  /** PDF.js data-range transport backed by fetch() Range requests. */
  range: PDFDataRangeTransport;
};

type ContentRange = { begin: number; end: number; total: number };

function parseContentRange(header: string | null): ContentRange | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return null;
  const begin = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? Number.NaN : Number(match[3]);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) return null;
  return { begin, end, total };
}

function parseRangeLength(header: string | null): number | null {
  if (!header) return null;
  const match = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

class FetchRangeTransport extends PDFDataRangeTransport {
  private readonly controller: AbortController;
  private readonly onFailure?: (error: unknown) => void;
  private readonly url: string;

  constructor(
    url: string,
    length: number,
    initialData: Uint8Array,
    controller: AbortController,
    onFailure?: (error: unknown) => void,
  ) {
    super(length, initialData);
    this.url = url;
    this.controller = controller;
    this.onFailure = onFailure;
  }

  override requestDataRange(begin: number, end: number): void {
    const start = Math.max(0, Math.min(this.length, Math.floor(begin)));
    const finish = Math.max(start, Math.min(this.length, Math.floor(end)));
    if (finish <= start) {
      this.onDataRange(start, new Uint8Array(0));
      return;
    }
    void this.fetchRange(start, finish).then((data) => {
      if (this.controller.signal.aborted) return;
      this.onDataRange(start, data);
    }).catch((error: unknown) => {
      if (this.controller.signal.aborted || (error as { name?: string })?.name === "AbortError") return;
      this.onFailure?.(error);
    });
  }

  private async fetchRange(begin: number, end: number): Promise<Uint8Array> {
    const requestedEnd = end - 1;
    const response = await fetch(this.url, {
      headers: { Range: `bytes=${begin}-${requestedEnd}` },
      signal: this.controller.signal,
    });
    if (!response.ok) throw new Error(`PDF 分段请求失败（HTTP ${response.status}）`);
    const contentRange = parseContentRange(response.headers.get("content-range"));
    if (!contentRange) throw new Error("PDF 分段响应缺少 Content-Range");
    if (contentRange.begin !== begin || contentRange.end !== Math.min(requestedEnd, this.length - 1) || contentRange.total !== this.length) {
      throw new Error("PDF 分段范围不一致");
    }
    const buffer = await response.arrayBuffer();
    const data = new Uint8Array(buffer);
    const expected = contentRange.end - contentRange.begin + 1;
    if (data.byteLength !== expected) throw new Error("PDF 分段长度不一致");
    return data;
  }

  override abort(): void {
    if (!this.controller.signal.aborted) this.controller.abort();
  }
}

/**
 * Load the first 64 KiB of a desktop PDF and return a PDF.js range transport
 * for subsequent requests. Every response's Content-Range is verified before
 * its bytes are handed to PDF.js so a truncated/misaligned file never silently
 * becomes a corrupt document.
 */
export async function desktopPdfSource(
  url: string,
  controller: AbortController,
  onFailure?: (error: unknown) => void,
): Promise<DesktopPdfSource> {
  const initialEnd = PDF_CHUNK_SIZE - 1;
  const response = await fetch(url, {
    headers: { Range: `bytes=0-${initialEnd}` },
    signal: controller.signal,
  });
  if (!response.ok) throw new Error(`PDF 分段请求失败（HTTP ${response.status}）`);
  const contentRange = parseContentRange(response.headers.get("content-range"));
  const total = contentRange?.total ?? parseRangeLength(response.headers.get("content-range"));
  if (!contentRange || total == null || !Number.isFinite(total) || total <= 0) {
    throw new Error("PDF 分段范围不一致");
  }
  if (contentRange.begin !== 0) throw new Error("PDF 分段范围不一致");
  const expectedEnd = Math.min(initialEnd, total - 1);
  if (contentRange.end !== expectedEnd) throw new Error("PDF 分段范围不一致");
  const initialData = new Uint8Array(await response.arrayBuffer());
  if (initialData.byteLength !== contentRange.end - contentRange.begin + 1) {
    throw new Error("PDF 分段长度不一致");
  }
  const range = new FetchRangeTransport(url, total, initialData, controller, onFailure);
  return { url, range };
}

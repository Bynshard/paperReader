/**
 * Background PDF parsing/OCR jobs.
 *
 * A job owns its own PDF.js document and lives at module level, so closing the
 * Reader tab neither aborts an in-flight OCR pass nor discards pages that were
 * already recognised. Every completed page is written to the library
 * immediately; an explicit cancel keeps those pages and stops future work.
 */
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { recognizePage } from "./ocr";
import { groupBlocks, type TextBlock } from "./pdfBlocks";
import { api } from "./api";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type ParsePageOptions = {
  forceOcr?: boolean;
  signal?: AbortSignal;
  progress?: (message: string) => void;
};

export type BackgroundParseOptions = {
  key: string;
  paperId: string;
  versionId: string;
  targets: number[];
  forceOcr?: boolean;
  source?: { url?: string; bytes?: Uint8Array };
  /** Test seams; production uses PDF.js + api.setBlocks. */
  parsePage?: (page: number, options: ParsePageOptions) => Promise<TextBlock[]>;
  loadOcr?: (pageIndex: number) => Promise<TextBlock[]>;
  persist?: (pageIndex: number, blocks: TextBlock[]) => Promise<void>;
};

export type ParseJobState = {
  key: string;
  running: boolean;
  done: number;
  total: number;
  current: number;
  progress: string;
  error: string;
  cancelled: boolean;
  failed: number;
  startedAt: number;
  finishedAt?: number;
};

type Listener = (state: ParseJobState) => void;

type InternalJob = ParseJobState & {
  controller: AbortController;
  promise?: Promise<void>;
};

const jobs = new Map<string, InternalJob>();

/**
 * Subscriptions live independently of the `jobs` map so a Reader can register
 * its listener *before* `startParseJob` has created the job (the UI may mount
 * and subscribe while the PDF is still being fetched). `notify` broadcasts to
 * this map, never to a per-job listener set that might not exist yet.
 */
const listenersByKey = new Map<string, Set<Listener>>();

function snapshot(job: InternalJob): ParseJobState {
  return {
    key: job.key, running: job.running, done: job.done, total: job.total,
    current: job.current, progress: job.progress, error: job.error,
    cancelled: job.cancelled, failed: job.failed,
    startedAt: job.startedAt, finishedAt: job.finishedAt,
  };
}

function notify(job: InternalJob) {
  const state = snapshot(job);
  const listeners = listenersByKey.get(job.key);
  if (!listeners) return;
  for (const listener of [...listeners]) {
    try { listener(state); } catch { /* UI listeners must not stop the task */ }
  }
}

export function getParseJob(key: string): ParseJobState | null {
  const job = jobs.get(key);
  return job ? snapshot(job) : null;
}

export function subscribeParseJob(key: string, listener: Listener): () => void {
  let set = listenersByKey.get(key);
  if (!set) {
    set = new Set();
    listenersByKey.set(key, set);
  }
  set.add(listener);
  const job = jobs.get(key);
  if (job) listener(snapshot(job));
  return () => {
    const current = listenersByKey.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listenersByKey.delete(key);
  };
}

export function cancelParseJob(key: string): boolean {
  const job = jobs.get(key);
  if (!job || !job.running) return false;
  job.cancelled = true;
  job.progress = "正在停止解析…";
  job.controller.abort();
  notify(job);
  return true;
}

async function loadPdfDocument(source: BackgroundParseOptions["source"]) {
  if (!source) throw new Error("原文 PDF 尚未加载");
  const cMapUrl = typeof window !== "undefined" ? new URL("pdfjs/cmaps/", window.location.href).href : "pdfjs/cmaps/";
  const task = source.url
    ? pdfjsLib.getDocument({ url: source.url, rangeChunkSize: 64 * 1024, cMapUrl, cMapPacked: true })
    : source.bytes
      ? pdfjsLib.getDocument({ data: source.bytes.slice(), cMapUrl, cMapPacked: true })
      : null;
  if (!task) throw new Error("原文 PDF 尚未加载");
  return task.promise;
}

async function parseDocumentPage(
  doc: any,
  pageNumber: number,
  options: ParsePageOptions,
  loadOcr: (pageIndex: number) => Promise<TextBlock[]>,
): Promise<TextBlock[]> {
  if (pageNumber < 1 || pageNumber > doc.numPages) throw new Error("页码无效");
  if (options.signal?.aborted) throw new Error("解析已取消");
  const page = await doc.getPage(pageNumber);
  const natural = page.getViewport({ scale: 1 });
  try {
    const content = await page.getTextContent();
    const text = groupBlocks(content.items, natural);
    if (!options.forceOcr && text.reduce((sum, block) => sum + block.text.trim().length, 0) >= 20) return text;
    const cached = await loadOcr(pageNumber - 1).catch(() => [] as TextBlock[]);
    if (!options.forceOcr && cached.length) return cached;
    if (options.signal?.aborted) throw new Error("解析已取消");
    const scale = Math.min(3, Math.sqrt(8_388_608 / (natural.width * natural.height)), 8192 / Math.max(natural.width, natural.height));
    const viewport = page.getViewport({ scale });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建 OCR 图像");
    const task = page.render({ canvasContext: ctx, viewport });
    const cancel = () => task.cancel();
    options.signal?.addEventListener("abort", cancel, { once: true });
    try {
      await task.promise;
      return await recognizePage(canvas, natural.width, natural.height, options.progress || (() => {}), options.signal);
    } finally {
      options.signal?.removeEventListener("abort", cancel);
      canvas.width = 0; canvas.height = 0;
    }
  } finally {
    page.cleanup?.();
  }
}

export function startParseJob(options: BackgroundParseOptions): ParseJobState {
  const existing = jobs.get(options.key);
  if (existing?.running) return snapshot(existing);

  const controller = new AbortController();
  const job: InternalJob = {
    key: options.key, running: true, done: 0, total: options.targets.length,
    current: options.targets[0] ?? 0, progress: "", error: "", cancelled: false,
    failed: 0, startedAt: Date.now(), controller,
  };
  jobs.set(options.key, job);
  notify(job);

  const persist = options.persist ?? (async (pageIndex: number, blocks: TextBlock[]) => {
    if (blocks.length) await api.setBlocks(options.paperId, options.versionId, pageIndex, blocks);
  });
  const loadOcr = options.loadOcr ?? (async (pageIndex: number) =>
    (await api.blocks(options.paperId, options.versionId, pageIndex)).filter((block) => block.kind === "ocr"));

  job.promise = (async () => {
    let doc: any = null;
    let firstFailedPage = 0;
    let firstFailure = "";
    let failures = 0;
    try {
      let parsePage = options.parsePage;
      if (!parsePage) {
        doc = await loadPdfDocument(options.source);
        parsePage = (pageNumber, parseOptions) => parseDocumentPage(doc, pageNumber, parseOptions, loadOcr);
      }
      for (const target of options.targets) {
        if (controller.signal.aborted) break;
        job.current = target;
        job.progress = `解析第 ${target}/${options.targets.length} 页`;
        notify(job);
        try {
          const blocks = await parsePage(target, {
            forceOcr: options.forceOcr,
            signal: controller.signal,
            progress: (message) => { if (!job.running) return; job.progress = `第 ${target}/${options.targets.length} 页：${message}`; notify(job); },
          });
          if (controller.signal.aborted) break;
          await persist(target - 1, blocks);
          if (controller.signal.aborted) break;
          job.done += 1;
          job.progress = `已完成第 ${target}/${options.targets.length} 页`;
          notify(job);
        } catch (error) {
          if (controller.signal.aborted) break;
          failures += 1;
          if (!firstFailure) {
            firstFailedPage = target;
            firstFailure = String((error as Error)?.message || error);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      job.failed = failures;
      if (job.cancelled || controller.signal.aborted) {
        job.cancelled = true;
        job.progress = "解析已停止，已完成页面已保留";
      } else {
        if (failures) job.error = `${failures} 页解析失败。首个错误在第 ${firstFailedPage} 页：${firstFailure}`;
        job.progress = "解析完成；空白页或无法识别的页面可能没有正文";
      }
    } catch (error) {
      if (job.cancelled || controller.signal.aborted) {
        job.progress = "解析已停止，已完成页面已保留";
      } else {
        job.error = String((error as Error)?.message || error);
      }
    } finally {
      job.running = false;
      job.finishedAt = Date.now();
      try { await Promise.resolve(doc?.destroy?.()).catch(() => undefined); } catch { /* ignore */ }
      notify(job);
    }
  })();
  return snapshot(job);
}

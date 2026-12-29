export type PdfReferenceLine = {
  text: string;
  bbox: number[];
  page?: number;
};

export type PdfReferenceRow = {
  page: number;
  number: string;
  text: string;
  url: string;
  destinations: string[];
  bbox: number[];
  x: number;
  y: number;
  fraction: number;
  pageHeight: number;
};

export type PdfReferenceQuery = {
  page: number;
  fraction: number;
  name?: string;
  x?: number;
  y?: number;
};

type RawLine = {
  text: string;
  bbox: number[];
  x: number;
  y: number;
  right: number;
  bottom: number;
  height: number;
  page: number;
  order: number;
};

type PageData = {
  page: number;
  height: number;
  lines: RawLine[];
  viewport?: {
    width?: number;
    height?: number;
    convertToViewportPoint?: (x: number, y: number) => number[];
    convertToViewportRectangle?: (rect: number[]) => number[];
  };
};

type DestinationAnchor = {
  name: string;
  page: number;
  x: number;
  y: number;
  fraction: number;
};

type RowDraft = {
  lines: RawLine[];
  number: string;
  page: number;
  pageHeight: number;
};

type ReadLines = (
  items: unknown,
  context?: { page: number; viewport?: { width?: number; height?: number; transform?: number[] } },
) => unknown;

const REFERENCES_HEADING = /^(?:(?:[ivxlcdm]+|\d+(?:\.\d+)*)[.)]?\s+)?(?:references|bibliography|works cited|literature cited)\s*:?$/i;
const BOUNDARY_HEADING = /^(?:appendix|appendices|supplementary|supplemental|supporting information|acknowledg(?:e)?ments?)\b/i;
// PDF text layers often emit the bibliography marker and its first text run as
// separate items. Accept a marker-only line so the following lines can be
// accumulated into the same reference row.
const NUMBERED_START = /^\s*(?:\[(\d{1,4})\]|(\d{1,3})[.)])(?:\s+(.*))?$/;
const AUTHOR_YEAR_START = /^[A-Z][\p{L}'’\-]+,\s+(?:[A-Z]\.\s*,?\s*)(?:(?:(?:&|and)\s+[A-Z][\p{L}'’\-]+,\s*(?:[A-Z]\.\s*,?\s*)+))?.*?(?:\((?:19|20)\d{2}[a-z]?\)|\b(?:19|20)\d{2}[a-z]?\.)/u;
const CITATION_DESTINATION = /^(?:cite|citation|ref|reference|bibr|bib)(?:[._:-]|\d|$)/i;

function asLines(raw: unknown, page: number): RawLine[] {
  const value = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown[] }).items)
      ? (raw as { items: unknown[] }).items
      : [];
  const lines: RawLine[] = [];
  let order = 0;
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { text?: unknown; bbox?: unknown };
    const text = String(row.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const rawBox = Array.isArray(row.bbox) ? row.bbox : null;
    if (!rawBox || rawBox.length < 4) continue;
    const [left, top, right, bottom] = rawBox.map(Number);
    if (![left, top, right, bottom].every(Number.isFinite)) continue;
    const x = Math.min(left, right);
    const y = Math.min(top, bottom);
    const r = Math.max(left, right);
    const b = Math.max(top, bottom);
    lines.push({
      text,
      bbox: [x, y, r, b],
      x,
      y,
      right: r,
      bottom: b,
      height: Math.max(1, b - y),
      page,
      order: order++,
    });
  }
  return lines;
}

function normalizeDestinationName(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const name = (value as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return null;
}

function isReferencesHeading(line: RawLine): boolean {
  return REFERENCES_HEADING.test(line.text.replace(/\s+/g, " ").trim());
}

function isBoundaryHeading(line: RawLine): boolean {
  const text = line.text.replace(/\s+/g, " ").trim();
  return BOUNDARY_HEADING.test(text);
}

function extractReferenceNumber(line: RawLine): { number: string; text: string } | null {
  const match = NUMBERED_START.exec(line.text);
  if (!match) return null;
  const number = match[1] ?? match[2] ?? "";
  if (!number) return null;
  const text = (match[3] ?? "").trim();
  return { number, text };
}

function looksLikeAuthorYearStart(line: RawLine): boolean {
  return AUTHOR_YEAR_START.test(line.text.trim());
}

function isCitationDestinationName(name: string): boolean {
  return CITATION_DESTINATION.test(name);
}

function findRowLineFallback(lines: RawLine[]): RawLine | null {
  return lines.find((line) => line.bbox.length >= 4) ?? null;
}

function lineContainsPoint(line: RawLine, x: number, y: number): boolean {
  const pad = Math.max(4, line.height * 0.5);
  return y >= line.y - pad && y <= line.bottom + pad && x >= line.x - 12 && x <= line.right + 12;
}

function anchorMatchesLine(anchor: DestinationAnchor, line: RawLine): boolean {
  if (anchor.page !== line.page) return false;
  return lineContainsPoint(line, anchor.x, anchor.y);
}

function distanceToLine(line: RawLine, x: number, y: number): number {
  const px = Math.max(line.x, Math.min(line.right, x));
  const py = Math.max(line.y, Math.min(line.bottom, y));
  const dx = x - px;
  const dy = y - py;
  return Math.hypot(dx, dy);
}

function sortPageLines(lines: RawLine[]): RawLine[] {
  if (lines.length < 2) return [...lines];
  const sortedByX = [...lines].sort((a, b) => a.x - b.x);
  const xs = [...new Set(sortedByX.map((line) => Math.round(line.x)))]
    .sort((a, b) => a - b);
  let split: number | null = null;
  let bestGap = 0;
  for (let i = 0; i + 1 < xs.length; i += 1) {
    const gap = xs[i + 1]! - xs[i]!;
    if (gap > bestGap) {
      bestGap = gap;
      split = (xs[i]! + xs[i + 1]!) / 2;
    }
  }
  const minLineHeight = Math.min(...lines.map((line) => line.height));
  const gapThreshold = Math.max(80, minLineHeight * 4);
  const useColumns = split != null && bestGap >= gapThreshold
    && lines.some((line) => line.x < split!) && lines.some((line) => line.x >= split!);
  if (!useColumns) {
    return [...lines].sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
  }
  const left = lines.filter((line) => line.x < split!).sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
  const right = lines.filter((line) => line.x >= split!).sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
  return [...left, ...right];
}

function detectRunningHeaderBands(pages: PageData[]): Array<{ y: number }> {
  if (pages.length < 2) return [];
  const lines = pages.flatMap((page) => page.lines.map((line) => ({ line, page })));
  const bands: number[] = [];
  const normalized = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  for (let i = 0; i < lines.length; i += 1) {
    const left = lines[i]!;
    if (left.line.y > left.page.height * 0.16) continue;
    for (let j = i + 1; j < lines.length; j += 1) {
      const right = lines[j]!;
      if (right.page.page === left.page.page) continue;
      if (right.line.y > right.page.height * 0.16) continue;
      if (normalized(left.line.text) !== normalized(right.line.text)) continue;
      if (Math.abs(left.line.y - right.line.y) > Math.max(8, Math.min(left.line.height, right.line.height) * 0.8)) continue;
      bands.push((left.line.y + right.line.y) / 2);
    }
  }
  return bands.map((y) => ({ y }));
}

function isInHeaderBand(line: RawLine, bands: Array<{ y: number }>): boolean {
  return bands.some((band) => Math.abs(line.y - band.y) <= Math.max(10, line.height * 1.5));
}

function appendText(current: string, addition: string): string {
  if (!current) return addition;
  if (!addition) return current;
  if (/[-/]$/.test(current) && /^[A-Za-z0-9]/.test(addition)) return `${current}${addition}`;
  return `${current} ${addition}`;
}

function cleanUrl(url: string): string {
  return url.replace(/[.,;:!?]+$/, "").replace(/[)\]}>]+$/, "");
}

function normalizeDoi(value: string): string {
  return value.replace(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").trim();
}

function extractPrintedUrl(text: string): string {
  const arxiv = text.match(/(?:arXiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})(?:v\d+)?/i);
  if (arxiv) return `https://arxiv.org/abs/${arxiv[1]}`;
  const direct = text.match(/https?:\/\/[^\s<>"']+/i);
  if (direct) {
    const url = cleanUrl(direct[0]);
    return url;
  }
  const doi = text.match(/\b(?:doi\s*:\s*)?(10\.\d{4,9}\/[^\s,;]+)/i);
  if (doi) return `https://doi.org/${cleanUrl(doi[1]!)}`;
  return "";
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return cleanUrl(trimmed);
  const arxiv = trimmed.match(/(?:arXiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})(?:v\d+)?/i);
  if (arxiv) return `https://arxiv.org/abs/${arxiv[1]}`;
  return cleanUrl(trimmed);
}

function rectOverlap(a: RawLine, b: number[]): number {
  const left = Math.max(a.x, Math.min(b[0]!, b[2]!));
  const right = Math.min(a.right, Math.max(b[0]!, b[2]!));
  const top = Math.max(a.y, Math.min(b[1]!, b[3]!));
  const bottom = Math.min(a.bottom, Math.max(b[1]!, b[3]!));
  if (right <= left || bottom <= top) return 0;
  return (right - left) * (bottom - top);
}

async function readPageLines(
  document: any,
  pageNumber: number,
  readLines: ReadLines,
): Promise<PageData> {
  const page = await document.getPage(pageNumber);
  const viewport = typeof page?.getViewport === "function" ? page.getViewport({ scale: 1 }) : undefined;
  const height = Number(viewport?.height) || 800;
  const content = await page.getTextContent();
  const raw = await readLines((content as { items?: unknown })?.items ?? content, { page: pageNumber, viewport });
  const lines = asLines(raw, pageNumber);
  return { page: pageNumber, height, lines, viewport };
}

async function parseDestinations(document: any): Promise<DestinationAnchor[]> {
  if (typeof document?.getDestinations !== "function") return [];
  let raw: Record<string, unknown> | null = null;
  try {
    raw = await document.getDestinations();
  } catch {
    return [];
  }
  if (!raw || typeof raw !== "object") return [];
  const anchors: DestinationAnchor[] = [];
  const pageCache = new Map<number, { page: any; viewport: any; height: number }>();
  for (const [name, dest] of Object.entries(raw)) {
    if (!Array.isArray(dest) || dest.length < 2) continue;
    const [reference, kind] = dest;
    let pageNumber = -1;
    if (reference && typeof reference === "object") {
      // PDF.js page references are indirect object ids. `num` is an object
      // number, not a page number. Resolve it through the document whenever
      // the real PDF.js document exposes getPageIndex. Keep the num fallback
      // for the lightweight document doubles used by legacy callers.
      if (typeof document.getPageIndex === "function") {
        try { pageNumber = (await document.getPageIndex(reference)) + 1; } catch { pageNumber = -1; }
      } else if (Number.isInteger((reference as { num?: unknown }).num)) {
        pageNumber = Number((reference as { num: number }).num);
      }
    } else if (typeof reference === "number" && Number.isFinite(reference)) {
      pageNumber = reference + 1;
    }
    if (pageNumber < 1 || (Number.isInteger(document.numPages) && pageNumber > document.numPages)) continue;
    const kindName = kind && typeof kind === "object" ? String((kind as { name?: unknown }).name ?? "") : "";
    let rawX: number | null = null;
    let rawY: number | null = null;
    if (kindName === "XYZ" && dest.length >= 4) {
      rawX = Number(dest[2]);
      rawY = Number(dest[3]);
    } else if ((kindName === "FitH" || kindName === "FitBH") && dest.length >= 3) {
      rawY = Number(dest[2]);
    } else if (kindName === "Fit" && dest.length >= 2) {
      rawY = Number(dest[1]);
    } else if (kindName === "FitR" && dest.length >= 6) {
      rawX = Number(dest[2]);
      rawY = Number(dest[5]);
    }
    let cached = pageCache.get(pageNumber);
    if (!cached) {
      try {
        const page = await document.getPage(pageNumber);
        const viewport = typeof page?.getViewport === "function" ? page.getViewport({ scale: 1 }) : undefined;
        cached = { page, viewport, height: Number(viewport?.height) || 800 };
        pageCache.set(pageNumber, cached);
      } catch {
        continue;
      }
    }
    const viewport = cached.viewport;
    let x = Number.isFinite(rawX) ? rawX! : 0;
    let y = Number.isFinite(rawY) ? rawY! : cached.height;
    if (typeof viewport?.convertToViewportPoint === "function" && Number.isFinite(rawX) && Number.isFinite(rawY)) {
      const point = viewport.convertToViewportPoint(rawX, rawY);
      if (Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
        x = point[0];
        y = point[1];
      }
    } else if (Number.isFinite(rawY)) {
      y = cached.height - rawY!;
    }
    const fraction = cached.height > 0 ? Math.max(0, Math.min(1, y / cached.height)) : 0;
    anchors.push({ name, page: pageNumber, x, y, fraction });
  }
  return anchors;
}

async function pageAnnotations(document: any, pageNumber: number): Promise<Array<{ rect: number[]; url: string }>> {
  try {
    const page = await document.getPage(pageNumber);
    if (typeof page?.getAnnotations !== "function") return [];
    const raw = await page.getAnnotations();
    if (!Array.isArray(raw)) return [];
    const viewport = typeof page.getViewport === "function" ? page.getViewport({ scale: 1 }) : undefined;
    const out: Array<{ rect: number[]; url: string }> = [];
    for (const annotation of raw) {
      if (!annotation || annotation.subtype !== "Link") continue;
      if (typeof annotation.url !== "string" || !/^https?:\/\//i.test(annotation.url)) continue;
      if (!Array.isArray(annotation.rect) || annotation.rect.length < 4) continue;
      let rect = annotation.rect.map(Number);
      if (typeof viewport?.convertToViewportRectangle === "function") {
        const converted = viewport.convertToViewportRectangle(rect);
        if (Array.isArray(converted) && converted.length >= 4 && converted.every(Number.isFinite)) {
          rect = [Math.min(converted[0], converted[2]), Math.min(converted[1], converted[3]), Math.max(converted[0], converted[2]), Math.max(converted[1], converted[3])];
        }
      } else {
        rect = [Math.min(rect[0]!, rect[2]!), Math.min(rect[1]!, rect[3]!), Math.max(rect[0]!, rect[2]!), Math.max(rect[1]!, rect[3]!)];
      }
      out.push({ rect, url: cleanUrl(annotation.url) });
    }
    return out;
  } catch {
    return [];
  }
}

function buildRowsFromLines(
  orderedLines: RawLine[],
  anchors: DestinationAnchor[],
  numbered: boolean,
): RowDraft[] {
  const splitNumberedLine = (line: RawLine): RawLine[] => {
    if (!numbered) return [line];
    const matches = [...line.text.matchAll(/(?:^|\s)\[(\d{1,4})\]\s*/g)];
    if (matches.length < 2 || (matches[0]?.index ?? 0) > 0) return [line];
    return matches.map((match, index) => {
      const markerEnd = (match.index ?? 0) + match[0].length;
      const nextStart = index + 1 < matches.length ? matches[index + 1]!.index ?? line.text.length : line.text.length;
      return { ...line, text: `[${match[1]}] ${line.text.slice(markerEnd, nextStart).trim()}`, order: line.order * 100 + index };
    }).filter((part) => part.text.length > 0);
  };
  const lines = numbered ? orderedLines.flatMap(splitNumberedLine) : orderedLines;
  const isAnchorStart = (line: RawLine) => anchors.some((anchor) => anchorMatchesLine(anchor, line));
  const starts: RawLine[] = [];
  for (const line of lines) {
    if (numbered) {
      if (extractReferenceNumber(line)) starts.push(line);
    } else if (looksLikeAuthorYearStart(line) || isAnchorStart(line)) {
      starts.push(line);
    }
  }
  if (!starts.length) return [];
  const startSet = new Set(starts.map((line) => `${line.page}:${line.order}`));
  const rows: RowDraft[] = [];
  let current: RowDraft | null = null;
  for (const line of lines) {
    const key = `${line.page}:${line.order}`;
    if (startSet.has(key)) {
      const numberedInfo = numbered ? extractReferenceNumber(line) : null;
      const draft: RowDraft = {
        lines: [numberedInfo ? { ...line, text: numberedInfo.text } : line],
        number: numberedInfo?.number ?? "",
        page: line.page,
        pageHeight: 0,
      };
      rows.push(draft);
      current = draft;
    } else if (current) {
      current.lines.push(line);
    }
  }
  return rows;
}

async function rowsToReferences(
  document: any,
  drafts: RowDraft[],
  anchors: DestinationAnchor[],
  pageHeights: Map<number, number>,
): Promise<PdfReferenceRow[]> {
  const annotationCache = new Map<number, Awaited<ReturnType<typeof pageAnnotations>>>();
  const rows: PdfReferenceRow[] = [];
  const rowLines: RawLine[][] = [];
  for (const draft of drafts) {
    if (!draft.lines.length) continue;
    let text = "";
    for (const line of draft.lines) text = appendText(text, line.text);
    let url = extractPrintedUrl(text);

    const pageHeight = pageHeights.get(draft.page) || 800;
    let annotations = annotationCache.get(draft.page);
    if (!annotations) {
      annotations = await pageAnnotations(document, draft.page);
      annotationCache.set(draft.page, annotations);
    }
    for (const annotation of annotations) {
      if (draft.lines.some((line) => rectOverlap(line, annotation.rect) > 0)) {
        url = normalizeUrl(annotation.url) || url;
        if (url && !text.includes(url)) {
          // Preserve the embedded destination even when the printed URL was
          // hyphenated or truncated in a way the line joiner could not undo.
          const compact = text.replace(/\s+/g, "");
          if (!compact.includes(url.replace(/\s+/g, ""))) text = appendText(text, url);
        }
        break;
      }
    }

    const first = draft.lines.find((line) => line.bbox.length >= 4) ?? findRowLineFallback(draft.lines);
    if (!first) continue;
    const height = pageHeight || 800;
    const x = first.x;
    const y = first.y;
    rows.push({
      page: draft.page,
      number: draft.number,
      text: text.replace(/\s+/g, " ").trim(),
      url,
      destinations: [],
      bbox: [...first.bbox],
      x,
      y,
      fraction: height > 0 ? Math.max(0, Math.min(1, y / height)) : 0,
      pageHeight: height,
    });
    rowLines.push(draft.lines);
  }

  // Assign each named destination to the single closest reference row.
  for (const anchor of anchors) {
    let bestIndex = -1;
    let bestDistance = Infinity;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.page !== anchor.page) continue;
      let distance = Infinity;
      for (const line of rowLines[index]!) {
        if (line.page !== anchor.page) continue;
        distance = Math.min(distance, distanceToLine(line, anchor.x, anchor.y));
      }
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) continue;
    const row = rows[bestIndex]!;
    const height = Math.max(10, (row.bbox[3] ?? row.y + 10) - row.y);
    if (bestDistance <= Math.max(12, height * 2.5) && !row.destinations.includes(anchor.name)) {
      row.destinations.push(anchor.name);
    }
  }
  return rows;
}

function filterHeaderLines(pages: PageData[]): Map<number, RawLine[]> {
  const bands = detectRunningHeaderBands(pages);
  const filtered = new Map<number, RawLine[]>();
  for (const page of pages) {
    filtered.set(page.page, bands.length ? page.lines.filter((line) => !isInHeaderBand(line, bands)) : [...page.lines]);
  }
  return filtered;
}

/**
 * Locate the bibliography from a PDF document, extract each reference row
 * (number, reconstructed text, URL and named destinations), and stop at the
 * appendix boundary. For documents without a bibliography heading it falls
 * back to the pages referenced by citation destinations.
 */
export async function extractPdfReferences(
  document: any,
  readLines: ReadLines,
  shouldContinue: () => boolean = () => true,
): Promise<PdfReferenceRow[]> {
  if (!document || !Number.isInteger(document.numPages) || document.numPages < 1) return [];
  if (!shouldContinue()) return [];

  const scanned = new Map<number, PageData>();
  let headingPage: PageData | null = null;
  let headingLine: RawLine | null = null;

  for (let pageNumber = document.numPages; pageNumber >= 1; pageNumber -= 1) {
    if (!shouldContinue()) return [];
    const page = await readPageLines(document, pageNumber, readLines);
    scanned.set(pageNumber, page);
    const heading = page.lines.find(isReferencesHeading);
    if (heading) {
      headingPage = page;
      headingLine = heading;
      break;
    }
  }

  const anchors = await parseDestinations(document);
  const pageHeights = new Map<number, number>();
  for (const page of scanned.values()) pageHeights.set(page.page, page.height);

  if (headingPage && headingLine) {
    const regionPages: PageData[] = [];
    let stopped = false;
    let boundaryLine: RawLine | null = null;
    let boundaryPage: PageData | null = null;
    for (let pageNumber = headingPage.page; pageNumber <= document.numPages; pageNumber += 1) {
      const page = scanned.get(pageNumber) ?? await readPageLines(document, pageNumber, readLines);
      pageHeights.set(page.page, page.height);
      let limitY = Infinity;
      if (pageNumber > headingPage.page) {
        const boundary = page.lines.find(isBoundaryHeading);
        if (boundary) {
          boundaryLine = boundary;
          boundaryPage = page;
          limitY = boundary.y;
          stopped = true;
        }
      }
      const relevant = pageNumber === headingPage.page
        ? { ...page, lines: page.lines.filter((line) => line.y > headingLine!.y + Math.max(1, headingLine!.height * 0.4) && line.y < limitY) }
        : { ...page, lines: page.lines.filter((line) => line.y < limitY) };
      regionPages.push(relevant);
      if (stopped) break;
    }
    // Include any header lines above the heading / boundary for header-band
    // detection, while keeping the content region above.
    const detectionPages: PageData[] = regionPages.map((page) => {
      if (page.page === headingPage!.page) {
        const original = scanned.get(page.page);
        return original ?? page;
      }
      if (boundaryPage && page.page === boundaryPage.page) {
        return boundaryPage!;
      }
      return page;
    });
    const filtered = filterHeaderLines(detectionPages);
    const excludeHeading = new Set<string>();
    excludeHeading.add(`${headingPage.page}:${headingLine.order}`);
    if (boundaryLine) excludeHeading.add(`${boundaryPage!.page}:${boundaryLine.order}`);

    const contentLines: RawLine[] = [];
    for (const page of regionPages) {
      const headers = new Set((filtered.get(page.page) ?? []).map((line) => `${line.page}:${line.order}`));
      const lines = page.lines.filter((line) => headers.has(`${line.page}:${line.order}`) && !excludeHeading.has(`${line.page}:${line.order}`));
      contentLines.push(...sortPageLines(lines));
    }

    const hasNumbered = contentLines.some((line) => extractReferenceNumber(line));
    const drafts = buildRowsFromLines(contentLines, anchors, hasNumbered);
    for (const draft of drafts) draft.pageHeight = pageHeights.get(draft.page) || 800;
    return rowsToReferences(document, drafts, anchors, pageHeights);
  }

  // No bibliography heading in the entire document: only inspect the range of
  // pages targeted by citation destinations instead of retaining all pages.
  const citationAnchors = anchors.filter((anchor) => isCitationDestinationName(anchor.name));
  if (!citationAnchors.length) return [];
  const pages = citationAnchors.map((anchor) => anchor.page);
  const firstPage = Math.min(...pages);
  const lastPage = Math.max(...pages);
  const reread: PageData[] = [];
  for (let pageNumber = firstPage; pageNumber <= lastPage; pageNumber += 1) {
    if (!shouldContinue()) return [];
    const page = await readPageLines(document, pageNumber, readLines);
    pageHeights.set(page.page, page.height);
    reread.push(page);
  }
  const filtered = filterHeaderLines(reread);
  const contentLines: RawLine[] = [];
  for (const page of reread) {
    const headers = new Set((filtered.get(page.page) ?? []).map((line) => `${line.page}:${line.order}`));
    const lines = page.lines.filter((line) => headers.has(`${line.page}:${line.order}`));
    contentLines.push(...sortPageLines(lines));
  }
  const drafts = buildRowsFromLines(contentLines, citationAnchors, false);
  for (const draft of drafts) draft.pageHeight = pageHeights.get(draft.page) || 800;
  return rowsToReferences(document, drafts, citationAnchors, pageHeights);
}

/**
 * Resolve a clicked citation link to a reference row. Named destinations are
 * matched strictly (an unknown non-citation name never falls back to geometry);
 * unnamed links match the row containing the anchor point.
 */
export function matchLinkedReference(
  rows: PdfReferenceRow[],
  query: PdfReferenceQuery,
): PdfReferenceRow | undefined {
  if (!Array.isArray(rows) || !query) return undefined;
  const onPage = rows.filter((row) => row.page === query.page);
  if (!onPage.length) return undefined;

  if (query.name) {
    return onPage.find((row) => row.destinations?.includes(query.name!));
  }

  const hasPoint = Number.isFinite(query.x) && Number.isFinite(query.y);
  if (hasPoint) {
    const x = Number(query.x);
    const y = Number(query.y);
    const containing = onPage.filter((row) => {
      const height = row.bbox?.[3] - row.bbox?.[1];
      const h = Number.isFinite(height) && height > 0 ? height : 10;
      const withinY = y >= row.y - Math.max(4, h) && y <= (row.bbox?.[3] ?? row.y + h) + Math.max(4, h);
      const withinX = x >= row.x - 20 && x <= (row.bbox?.[2] ?? row.x + 200) + 20;
      return withinY && withinX;
    });
    if (containing.length === 1) return containing[0];
    if (containing.length > 1) {
      return [...containing].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y) || Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    }
    const nearest = [...onPage].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y) || Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (nearest) {
      const height = Math.max(10, (nearest.bbox?.[3] ?? nearest.y + 10) - nearest.y);
      if (Math.abs(nearest.y - y) <= height * 3.5) return nearest;
    }
  }

  const fraction = Number(query.fraction);
  if (!Number.isFinite(fraction)) return undefined;
  let best: PdfReferenceRow | undefined;
  let bestDistance = Infinity;
  for (const row of onPage) {
    const distance = Math.abs(row.fraction - fraction);
    if (distance < bestDistance) {
      best = row;
      bestDistance = distance;
    }
  }
  if (best && bestDistance <= 0.04) return best;
  return undefined;
}

/** Expand citation strings like "2–4,1; 3" into unique numbers in first-seen order. */
export function citationNumbers(input: string): string[] {
  const text = String(input ?? "");
  const values: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    if (!seen.has(value)) {
      seen.add(value);
      values.push(value);
    }
  };
  const tokens = text.match(/\d+\s*[-–—]\s*\d+|\d+/g) ?? [];
  for (const rawToken of tokens) {
    const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(rawToken.trim());
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const from = Math.min(start, end);
      const to = Math.max(start, end);
      if (to - from > 500) {
        push(String(start));
        push(String(end));
        continue;
      }
      for (let value = from; value <= to; value += 1) push(String(value));
    } else {
      const value = Number(rawToken);
      if (Number.isFinite(value)) push(String(value));
    }
  }
  return values;
}

/** Return the reference rows whose printed numbers are cited. */
export function matchNumberedReferences(
  rows: PdfReferenceRow[],
  numbers: string[],
): PdfReferenceRow[] {
  if (!Array.isArray(rows) || !Array.isArray(numbers)) return [];
  const wanted = new Set(numbers.map((value) => String(value).trim()).filter(Boolean));
  return rows.filter((row) => row.number != null && wanted.has(String(row.number).trim()));
}

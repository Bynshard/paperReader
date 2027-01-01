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
  width: number;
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
  destinations?: string[];
};

type ReadLines = (
  items: unknown,
  context?: { page: number; viewport?: { width?: number; height?: number; transform?: number[] } },
) => unknown;

const REFERENCES_HEADING = /^(?:(?:[ivxlcdm]+|\d+(?:\.\d+)*)[.)]?\s+)?(?:references|bibliography|works cited|literature cited)\s*:?$/i;
const BOUNDARY_HEADING = /^(?:(?:[A-Z]|\d+)(?:\.\d+)*\.?\s+)?(?:artifact\s+)?(?:appendix|appendices|supplementary(?:\s+materials?)?|supplemental(?:\s+materials?)?|supporting\s+information|acknowledg(?:e)?ments?|limitations|ethics\s+statement|broader\s+impact|reproducibility(?:\s+statement)?|neurips\s+paper\s+checklist|checklist)\b/i;
const APPENDIX_SECTION_HEADING = /^A\s+[A-Z][A-Za-z0-9\s,&:/-]{3,60}$/;
// PDF text layers often emit the bibliography marker and its first text run as
// separate items. Accept a marker-only line so the following lines can be
// accumulated into the same reference row.
const BRACKET_NUMBERED_START = /^\s*\[(\d{1,4})\](?:\s+(.*))?$/;
const PLAIN_NUMBERED_START = /^\s*(\d{1,3})[.)](?:\s+(.*))?$/;
const AUTHOR_YEAR_START = /^[A-Z][\p{L}'’\-]+,\s+(?:[A-Z]\.\s*,?\s*)(?:(?:(?:&|and)\s+[A-Z][\p{L}'’\-]+,\s*(?:[A-Z]\.\s*,?\s*)+))?.*?(?:\((?:19|20)\d{2}[a-z]?\)|\b(?:19|20)\d{2}[a-z]?\.)/u;
const CITATION_DESTINATION = /^(?:cite|citation|ref|reference|bibr|bib)(?:[._:-]|\d|$)/i;
type NumberedStyle = "bracket" | "plain" | "none";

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

function isAppendixSectionHeading(line: RawLine): boolean {
  const text = line.text.replace(/\s+/g, " ").trim();
  if (!APPENDIX_SECTION_HEADING.test(text)) return false;
  if (/(?:19|20)\d{2}/.test(text)) return false;
  if (/https?|doi|arxiv/i.test(text)) return false;
  if (text.endsWith(".")) return false;
  return true;
}

function isBoundaryHeadingLine(line: RawLine): boolean {
  return isBoundaryHeading(line) || isAppendixSectionHeading(line);
}

function extractReferenceNumber(
  line: RawLine,
  style: NumberedStyle,
): { number: string; text: string } | null {
  const pattern = style === "bracket"
    ? BRACKET_NUMBERED_START
    : style === "plain"
      ? PLAIN_NUMBERED_START
      : null;
  if (!pattern) return null;
  const match = pattern.exec(line.text);
  if (!match) return null;
  const number = match[1] ?? "";
  if (!number) return null;
  const text = (match[2] ?? "").trim();
  return { number, text };
}

function detectNumberedStyle(lines: RawLine[]): NumberedStyle {
  const bracketNumbers = new Set<string>();
  for (const line of lines) {
    const match = BRACKET_NUMBERED_START.exec(line.text);
    if (!match || !match[1]) continue;
    bracketNumbers.add(match[1]);
  }
  if (bracketNumbers.size >= 2 || (lines.length <= 4 && bracketNumbers.size >= 1)) {
    return "bracket";
  }

  const plainEntries: Array<{ num: number; idx: number }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = PLAIN_NUMBERED_START.exec(line.text);
    if (!match || !match[1]) continue;
    const num = Number(match[1]);
    if (!Number.isFinite(num)) continue;
    const rest = (match[2] ?? "").trim();
    // Do not treat wrapped page-number-like fragments ("760.") as entries.
    if (!rest && num > 10) continue;
    plainEntries.push({ num, idx: index });
  }
  const one = plainEntries.find((entry) => entry.num === 1);
  if (one) {
    const twoAfterOne = plainEntries.some((entry) => entry.num === 2 && entry.idx > one.idx);
    if (twoAfterOne || lines.length <= 4) return "plain";
  }
  return "none";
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
  const sameColumn = Math.abs(anchor.x - line.x) <= 50
    || (anchor.x >= line.x - 24 && anchor.x <= line.right + 12);
  if (!sameColumn) return false;
  return line.y >= anchor.y - 12 && line.y <= anchor.y + 26;
}

function distanceToLine(line: RawLine, x: number, y: number): number {
  const px = Math.max(line.x, Math.min(line.right, x));
  const py = Math.max(line.y, Math.min(line.bottom, y));
  const dx = x - px;
  const dy = y - py;
  return Math.hypot(dx, dy);
}

const sameVisualLine = (a: RawLine, b: RawLine): boolean => {
  const minHeight = Math.max(1, Math.min(a.height, b.height));
  const aMid = (a.y + a.bottom) / 2;
  const bMid = (b.y + b.bottom) / 2;
  if (Math.abs(aMid - bMid) <= Math.max(3, minHeight * 0.55)) return true;
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
  return overlap >= minHeight * 0.45;
};

function joinSpanText(current: string, addition: string, gap: number): string {
  if (!current) return addition;
  if (!addition) return current;
  if (/^[.,;:!?)]/.test(addition)) return `${current}${addition}`;
  if (/[(]$/.test(current)) return `${current}${addition}`;
  if (gap <= 1.2) {
    const endsUrl = /https?:\/\/\S*$/.test(current);
    const wordJoin = /[\p{L}\p{M}\p{N}'’´._~%\-]$/u.test(current)
      && /^[\p{L}\p{N}]/u.test(addition);
    if (endsUrl || wordJoin) return `${current}${addition}`;
  }
  return `${current} ${addition}`;
}

/** Group raw word spans into visual lines and join their text cleanly. */
export function mergeSpansIntoLines(items: RawLine[]): RawLine[] {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
  const groups: RawLine[][] = [];
  for (const item of sorted) {
    let target: RawLine[] | null = null;
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      const group = groups[index]!;
      if (group.some((member) => sameVisualLine(member, item))) {
        target = group;
        break;
      }
    }
    if (target) target.push(item);
    else groups.push([item]);
  }
  return groups.map((group) => {
    const ordered = [...group].sort((a, b) => a.x - b.x || a.order - b.order);
    let text = ordered[0]!.text;
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1]!;
      const next = ordered[index]!;
      text = joinSpanText(text, next.text, next.x - previous.right);
    }
    const minX = Math.min(...ordered.map((item) => item.x));
    const minY = Math.min(...ordered.map((item) => item.y));
    const maxRight = Math.max(...ordered.map((item) => item.right));
    const maxBottom = Math.max(...ordered.map((item) => item.bottom));
    const lowest = ordered.reduce((best, item) => (item.order < best.order ? item : best), ordered[0]!);
    return {
      text,
      bbox: [minX, minY, maxRight, maxBottom],
      x: minX,
      y: minY,
      right: maxRight,
      bottom: maxBottom,
      height: maxBottom - minY,
      page: lowest.page,
      order: lowest.order,
    };
  }).sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
}

/**
 * Merge spans into visual lines for page scanning while keeping widely
 * separated horizontal clusters (such as left/right columns) apart.
 */
function mergeSpansForScan(items: RawLine[]): RawLine[] {
  if (items.length < 2) return [...items];
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
  const groups: RawLine[][] = [];
  for (const item of sorted) {
    let target: RawLine[] | null = null;
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      const group = groups[index]!;
      if (group.some((member) => sameVisualLine(member, item))) {
        target = group;
        break;
      }
    }
    if (target) target.push(item);
    else groups.push([item]);
  }
  const merged: RawLine[] = [];
  for (const group of groups) {
    const ordered = [...group].sort((a, b) => a.x - b.x || a.order - b.order);
    let cluster: RawLine[] = [];
    let clusterRight = Number.NEGATIVE_INFINITY;
    const flush = () => {
      if (!cluster.length) return;
      merged.push(...mergeSpansIntoLines(cluster));
      cluster = [];
      clusterRight = Number.NEGATIVE_INFINITY;
    };
    for (const item of ordered) {
      if (cluster.length && item.x - clusterRight > 14) flush();
      cluster.push(item);
      clusterRight = Math.max(clusterRight, item.right);
    }
    flush();
  }
  return merged.sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order);
}

export function detectColumnSplit(items: RawLine[], pageWidth: number): number | null {
  if (!Array.isArray(items) || items.length < 2) return null;
  const width = pageWidth > 0 ? pageWidth : Math.max(...items.map((item) => item.right), 0);
  if (!(width > 0)) return null;
  const intervals = items
    .filter((item) => !(item.x < width * 0.35 && item.right > width * 0.65))
    // Wide spanning lines (such as a paper footer) bridge the column gutter
    // and would otherwise hide the column split.
    .filter((item) => item.right - item.x <= width * 0.5)
    // Ignore tiny fragments (page numbers, wrapped markers) that can sit in
    // the column gutter and bridge the gap between the two columns.
    .filter((item) => item.right - item.x >= width * 0.12)
    .map((item) => [item.x, item.right] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  if (intervals.length < 2) return null;
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const previous = merged[merged.length - 1];
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  let bestSplit: number | null = null;
  let bestGap = 0;
  for (let index = 0; index + 1 < merged.length; index += 1) {
    const prevEnd = merged[index]![1];
    const nextStart = merged[index + 1]![0];
    const gap = nextStart - prevEnd;
    if (gap < 8 || gap <= bestGap) continue;
    const split = (prevEnd + nextStart) / 2;
    if (split < width * 0.35 || split > width * 0.65) continue;
    bestGap = gap;
    bestSplit = split;
  }
  if (bestSplit == null) return null;
  const split = bestSplit;
  const leftItems = items.filter((item) => item.right <= split + 4);
  const rightItems = items.filter((item) => item.x >= split - 4);
  const minRows = items.length <= 4 ? 1 : 2;
  const rowsOn = (list: RawLine[]) => new Set(list.map((item) => Math.round(item.y / 6))).size;
  if (leftItems.length < minRows || rightItems.length < minRows) return null;
  if (rowsOn(leftItems) < minRows || rowsOn(rightItems) < minRows) return null;
  return split;
}

export function sortPageLines(items: RawLine[], pageWidth = 0): RawLine[] {
  if (items.length < 2) return [...items];
  const split = detectColumnSplit(items, pageWidth);
  if (split != null) {
    const leftItems = items.filter((item) => item.right <= split + 4);
    const leftSet = new Set(leftItems);
    const rightItems = items.filter((item) => item.x >= split - 4 && !leftSet.has(item));
    const rightSet = new Set(rightItems);
    const spanning = items.filter((item) => !leftSet.has(item) && !rightSet.has(item));
    const columnTop = Math.min(
      ...leftItems.map((item) => item.y),
      ...rightItems.map((item) => item.y),
      Number.POSITIVE_INFINITY,
    );
    const leading = spanning.filter((item) => item.bottom <= columnTop + 4);
    return [
      ...mergeSpansIntoLines(leading),
      ...mergeSpansIntoLines(leftItems),
      ...mergeSpansIntoLines(rightItems),
    ];
  }
  return mergeSpansIntoLines(items);
}

export function snapCitationAnchors(lines: RawLine[], anchors: DestinationAnchor[]): Map<string, string[]> {
  const snapped = new Map<string, string[]>();
  for (const anchor of anchors) {
    if (!isCitationDestinationName(anchor.name)) continue;
    let best: RawLine | null = null;
    let bestDy = Number.POSITIVE_INFINITY;
    let bestDx = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      if (line.page !== anchor.page) continue;
      const sameColumn = Math.abs(anchor.x - line.x) <= 50
        || (anchor.x >= line.x - 24 && anchor.x <= line.right + 12);
      if (!sameColumn) continue;
      if (line.y < anchor.y - 12 || line.y > anchor.y + 26) continue;
      const dy = Math.abs(line.y - anchor.y);
      const dx = Math.abs(line.x - anchor.x);
      if (dy < bestDy || (dy === bestDy && dx < bestDx)) {
        best = line;
        bestDy = dy;
        bestDx = dx;
      }
    }
    if (!best) continue;
    const key = `${best.page}:${best.order}`;
    const names = snapped.get(key) ?? [];
    if (!names.includes(anchor.name)) names.push(anchor.name);
    snapped.set(key, names);
  }
  return snapped;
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
  const currentIsUrl = /https?:\/\/\S+$/.test(current);
  if (/[A-Za-z]{2,}-$/.test(current) && /^[a-z]/.test(addition) && !currentIsUrl) {
    return `${current.slice(0, -1)}${addition}`;
  }
  if (/https?:?$/.test(current) && /^\/\//.test(addition)) return `${current}${addition}`;
  if (/https?$/.test(current) && /^s?:\/\//.test(addition)) return `${current}${addition}`;
  if (/https?:\/\/\S*[-/]$/.test(current) && /^[A-Za-z0-9._~%-]/.test(addition)) return `${current}${addition}`;
  if (currentIsUrl) {
    if (/^[/.]/.test(addition)) return `${current}${addition}`;
    if (/^[a-z0-9._~%-]/.test(addition)) return `${current}${addition}`;
  }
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
  const width = Number(viewport?.width) || 0;
  const content = await page.getTextContent();
  const raw = await readLines((content as { items?: unknown })?.items ?? content, { page: pageNumber, viewport });
  const lines = asLines(raw, pageNumber);
  return { page: pageNumber, height, width, lines, viewport };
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

function medianNumber(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function buildRowsFromLines(
  orderedLines: RawLine[],
  anchors: DestinationAnchor[],
  style: NumberedStyle,
): RowDraft[] {
  const splitBracketLine = (line: RawLine): RawLine[] => {
    const text = line.text;
    const matches = [...text.matchAll(/\[(\d{1,4})\]/g)];
    if (!matches.length) return [line];
    const markers: Array<{ index: number; end: number; number: string }> = [];
    for (const match of matches) {
      const index = match.index ?? 0;
      const previousChar = index > 0 ? text[index - 1]! : "";
      const previousMarker = markers[markers.length - 1];
      const adjacent = previousMarker != null && index === previousMarker.end;
      if (index !== 0 && !/\s/.test(previousChar) && !adjacent) continue;
      markers.push({ index, end: index + match[0].length, number: match[1]! });
    }
    if (!markers.length) return [line];
    if (markers.length === 1 && markers[0]!.index === 0) return [line];
    const parts: RawLine[] = [];
    const prefix = text.slice(0, markers[0]!.index).trim();
    if (prefix) parts.push({ ...line, text: prefix, order: line.order - 0.001 });
    for (let index = 0; index < markers.length; index += 1) {
      const marker = markers[index]!;
      const nextIndex = index + 1 < markers.length ? markers[index + 1]!.index : text.length;
      const body = text.slice(marker.end, nextIndex).trim();
      parts.push({
        ...line,
        text: body ? `[${marker.number}] ${body}` : `[${marker.number}]`,
        order: line.order + index * 0.001,
      });
    }
    return parts.filter((part) => part.text.length > 0);
  };
  const splitNumberedLine = (line: RawLine): RawLine[] => (
    style === "bracket" ? splitBracketLine(line) : [line]
  );
  const numbered = style !== "none";
  const lines = numbered ? orderedLines.flatMap(splitNumberedLine) : orderedLines;
  const snapped = numbered ? new Map<string, string[]>() : snapCitationAnchors(lines, anchors);
  const startSet = new Set<string>();
  if (numbered) {
    if (style === "bracket") {
      for (const line of lines) {
        if (extractReferenceNumber(line, "bracket")) startSet.add(`${line.page}:${line.order}`);
      }
    } else {
      let lastNum: number | null = null;
      for (const line of lines) {
        const info = extractReferenceNumber(line, "plain");
        if (!info) continue;
        const num = Number(info.number);
        if (!Number.isFinite(num)) continue;
        if (!info.text && num > 10) continue;
        const key = `${line.page}:${line.order}`;
        if (lastNum == null) {
          if (num === 1) {
            startSet.add(key);
            lastNum = num;
          }
          continue;
        }
        if (num <= lastNum + 15 && num >= lastNum) {
          startSet.add(key);
          lastNum = num;
        }
      }
    }
  } else {
    for (const line of lines) {
      const key = `${line.page}:${line.order}`;
      if (snapped.has(key) || looksLikeAuthorYearStart(line)) startSet.add(key);
    }
    const segments: RawLine[][] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      const prev = index > 0 ? lines[index - 1]! : null;
      if (!prev || line.page !== prev.page || line.y < prev.y - 20) {
        segments.push([line]);
      } else {
        segments[segments.length - 1]!.push(line);
      }
    }
    for (const segment of segments) {
      let colMinX = segment[0]!.x;
      for (const line of segment) colMinX = Math.min(colMinX, line.x);
      let hangingIndent = false;
      if (segment.length >= 3) {
        let indentedCount = 0;
        for (const line of segment) {
          if (line.x >= colMinX + 5 && line.x <= colMinX + 35) indentedCount += 1;
        }
        hangingIndent = indentedCount >= Math.max(2, Math.floor(segment.length * 0.25));
      }
      if (hangingIndent) {
        for (let index = 0; index < segment.length; index += 1) {
          const line = segment[index]!;
          const key = `${line.page}:${line.order}`;
          if (snapped.has(key) || looksLikeAuthorYearStart(line)) {
            startSet.add(key);
            continue;
          }
          if (index === 0 && line.x >= colMinX + 5) continue;
          if (line.x <= colMinX + 3.5) startSet.add(key);
        }
        continue;
      }
      const authorYearHits = segment.filter((line) => looksLikeAuthorYearStart(line)).length;
      if (snapped.size === 0 && authorYearHits < 2) {
        const gaps: number[] = [];
        for (let index = 1; index < segment.length; index += 1) {
          const gap = segment[index]!.y - segment[index - 1]!.bottom;
          if (Number.isFinite(gap) && gap >= 0) gaps.push(gap);
        }
        const medianGap = medianNumber(gaps);
        for (let index = 0; index < segment.length; index += 1) {
          const line = segment[index]!;
          const key = `${line.page}:${line.order}`;
          if (snapped.has(key) || looksLikeAuthorYearStart(line)) {
            startSet.add(key);
            continue;
          }
          if (index === 0) {
            startSet.add(key);
            continue;
          }
          const gap = line.y - segment[index - 1]!.bottom;
          if (gap > medianGap * 1.45 && gap >= 4) startSet.add(key);
        }
      }
    }
  }
  if (!startSet.size) return [];
  const rows: RowDraft[] = [];
  let current: RowDraft | null = null;
  for (const line of lines) {
    const key = `${line.page}:${line.order}`;
    if (startSet.has(key)) {
      const numberedInfo = numbered ? extractReferenceNumber(line, style) : null;
      const draft: RowDraft = {
        lines: [numberedInfo ? { ...line, text: numberedInfo.text } : line],
        number: numberedInfo?.number ?? "",
        page: line.page,
        pageHeight: 0,
        destinations: [...(snapped.get(key) ?? [])],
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
  const assignedNames = new Set<string>();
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
    const initialDestinations = [...(draft.destinations ?? [])];
    for (const name of initialDestinations) assignedNames.add(name);
    rows.push({
      page: draft.page,
      number: draft.number,
      text: text.replace(/\s+/g, " ").trim(),
      url,
      destinations: initialDestinations,
      bbox: [...first.bbox],
      x,
      y,
      fraction: height > 0 ? Math.max(0, Math.min(1, y / height)) : 0,
      pageHeight: height,
    });
    rowLines.push(draft.lines);
  }

  // Assign any remaining named destination to the single closest reference
  // row on the same page, preferring lines in the anchor's horizontal column.
  for (const anchor of anchors) {
    if (!isCitationDestinationName(anchor.name) || assignedNames.has(anchor.name)) continue;
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    let preferredIndex = -1;
    let preferredDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.page !== anchor.page) continue;
      let distance = Number.POSITIVE_INFINITY;
      let columnAffinity = false;
      for (const line of rowLines[index]!) {
        if (line.page !== anchor.page) continue;
        if (anchor.x >= line.x - 28 && anchor.x <= line.right + 28) columnAffinity = true;
        distance = Math.min(distance, distanceToLine(line, anchor.x, anchor.y));
      }
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
      if (columnAffinity && distance < preferredDistance) {
        preferredDistance = distance;
        preferredIndex = index;
      }
    }
    if (preferredIndex >= 0) {
      bestIndex = preferredIndex;
      bestDistance = preferredDistance;
    }
    if (bestIndex < 0) continue;
    const row = rows[bestIndex]!;
    const height = Math.max(10, (row.bbox[3] ?? row.y + 10) - row.y);
    if (bestDistance <= Math.max(18, height * 2.8) && !row.destinations.includes(anchor.name)) {
      row.destinations.push(anchor.name);
      assignedNames.add(anchor.name);
    }
  }
  return rows;
}

function filterHeaderLines(pages: PageData[]): Map<number, RawLine[]> {
  const mergedPages = pages.map((page) => ({ ...page, lines: mergeSpansForScan(page.lines) }));
  const bands = detectRunningHeaderBands(mergedPages);
  const filtered = new Map<number, RawLine[]>();
  for (const page of mergedPages) {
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
    const lines = mergeSpansForScan(page.lines);
    const heading = lines.find(isReferencesHeading);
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
    const scanCache = new Map<number, RawLine[]>();
    const scanLinesFor = (page: PageData): RawLine[] => {
      let lines = scanCache.get(page.page);
      if (!lines) {
        lines = mergeSpansForScan(page.lines);
        scanCache.set(page.page, lines);
      }
      return lines;
    };
    // Use the merged lines up to the first candidate boundary page for
    // header-band detection without letting repeated appendix pages create
    // bogus header bands.
    const fullPages: PageData[] = [];
    for (let pageNumber = headingPage.page; pageNumber <= document.numPages; pageNumber += 1) {
      const page = scanned.get(pageNumber) ?? await readPageLines(document, pageNumber, readLines);
      pageHeights.set(page.page, page.height);
      const merged = { ...page, lines: scanLinesFor(page) };
      fullPages.push(merged);
      if (pageNumber > headingPage.page && merged.lines.some(isBoundaryHeadingLine)) break;
    }
    const bands = detectRunningHeaderBands(fullPages);

    const contentLines: RawLine[] = [];
    let stopped = false;
    for (const page of fullPages) {
      if (stopped) break;
      const filteredItems = bands.length
        ? page.lines.filter((line) => !isInHeaderBand(line, bands))
        : [...page.lines];
      const ordered = sortPageLines(filteredItems, page.width);
      let pageContent: RawLine[] = [];
      if (page.page === headingPage.page) {
        const headingIdx = ordered.findIndex(isReferencesHeading);
        if (headingIdx < 0) continue;
        let endIdx = ordered.length;
        for (let index = headingIdx + 1; index < ordered.length; index += 1) {
          if (isBoundaryHeadingLine(ordered[index]!)) {
            endIdx = index;
            stopped = true;
            break;
          }
        }
        pageContent = ordered.slice(headingIdx + 1, endIdx);
      } else {
        const boundaryIdx = ordered.findIndex(isBoundaryHeadingLine);
        if (boundaryIdx >= 0) {
          const before = ordered.slice(0, boundaryIdx);
          const centered = before.every((line) => (
            line.y < page.height * 0.28 && line.x > page.width * 0.2
          ));
          pageContent = boundaryIdx <= 2 && centered ? [] : before;
          stopped = true;
        } else {
          pageContent = ordered;
        }
      }
      contentLines.push(...pageContent);
    }

    const style = detectNumberedStyle(contentLines);
    const drafts = buildRowsFromLines(contentLines, anchors, style);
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
  const mergedReread = reread.map((page) => ({ ...page, lines: mergeSpansForScan(page.lines) }));
  const filtered = filterHeaderLines(mergedReread);
  const contentLines: RawLine[] = [];
  for (const page of mergedReread) {
    const allowed = new Set((filtered.get(page.page) ?? []).map((line) => `${line.page}:${line.order}`));
    const lines = page.lines.filter((line) => allowed.has(`${line.page}:${line.order}`));
    contentLines.push(...sortPageLines(lines, page.width));
  }
  const drafts = buildRowsFromLines(contentLines, citationAnchors, "none");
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

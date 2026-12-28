type Box = { left: number; top: number; right: number; bottom: number };

type SpanBox = {
  span: HTMLElement;
  rect: DOMRect;
  order: number;
};

type VisualLine = {
  spans: SpanBox[];
  top: number;
  bottom: number;
  height: number;
};

const OVERLAP_TOLERANCE = 2;

function rectsOverlapVertically(a: DOMRect, b: DOMRect): boolean {
  return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) * 0.35;
}

function makeLine(): VisualLine {
  return { spans: [], top: 0, bottom: 0, height: 0 };
}

function buildLines(spans: SpanBox[]): VisualLine[] {
  const lines: VisualLine[] = [];
  const sorted = [...spans].sort((a, b) => a.rect.top - b.rect.top || a.order - b.order);
  for (const item of sorted) {
    const line = lines.find((candidate) => {
      const overlap = Math.min(candidate.bottom, item.rect.bottom) - Math.max(candidate.top, item.rect.top);
      const minHeight = Math.min(candidate.height, item.rect.height);
      return overlap > Math.max(0, minHeight * 0.35) || Math.abs(candidate.top - item.rect.top) <= OVERLAP_TOLERANCE;
    });
    if (line) {
      line.spans.push(item);
      line.top = Math.min(line.top, item.rect.top);
      line.bottom = Math.max(line.bottom, item.rect.bottom);
      line.height = Math.max(1, line.bottom - line.top);
    } else {
      lines.push({
        spans: [item],
        top: item.rect.top,
        bottom: item.rect.bottom,
        height: Math.max(1, item.rect.height),
      });
    }
  }
  for (const line of lines) line.spans.sort((a, b) => a.rect.left - b.rect.left || a.order - b.order);
  return lines.sort((a, b) => a.top - b.top || a.spans[0]!.rect.left - b.spans[0]!.rect.left);
}

function detectGutter(lines: VisualLine[]): number | null {
  if (lines.length < 2) return null;
  type Gap = { left: number; right: number; width: number };
  const candidates: Gap[] = [];
  for (const line of lines) {
    const spans = line.spans;
    for (let i = 0; i + 1 < spans.length; i += 1) {
      const left = spans[i]!.rect.right;
      const right = spans[i + 1]!.rect.left;
      const width = right - left;
      if (width > Math.max(12, line.height * 1.5)) candidates.push({ left, right, width });
    }
  }
  if (!candidates.length) return null;
  // A real column gutter repeats on at least two lines. An isolated gap on a
  // single line (e.g. a heading followed by a right-aligned page number) must
  // not shuffle the DOM order.
  for (const candidate of candidates) {
    let count = 0;
    for (const line of lines) {
      const spans = line.spans;
      for (let i = 0; i + 1 < spans.length; i += 1) {
        const left = spans[i]!.rect.right;
        const right = spans[i + 1]!.rect.left;
        const overlap = Math.min(candidate.right, right) - Math.max(candidate.left, left);
        if (overlap > Math.min(candidate.width, right - left) * 0.5) {
          count += 1;
          break;
        }
      }
    }
    if (count >= 2) return (candidate.left + candidate.right) / 2;
  }
  return null;
}

/**
 * Reorders PDF.js text-layer spans into a stable column-major DOM order and
 * inserts <br> elements between visual lines. Inline fragments that share a
 * line (including whitespace spans) stay intact. Single-column pages and pages
 * with only an isolated column-sized gap are left exactly as PDF.js rendered
 * them.
 */
export function orderTextColumns(layer: HTMLElement, _pageOrRotation = 0): void {
  if (!layer) return;
  const children = Array.from(layer.children).filter((child): child is HTMLElement => child.tagName === "SPAN");
  if (children.length === 0) return;
  const spans: SpanBox[] = [];
  children.forEach((span, order) => {
    const rect = span.getBoundingClientRect();
    if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top) || rect.width <= 0 || rect.height <= 0) return;
    spans.push({ span, rect, order });
  });
  if (spans.length === 0) return;
  const lines = buildLines(spans);
  const gutter = detectGutter(lines);
  if (gutter == null) return;

  const columns: VisualLine[][] = [[], []];
  for (const line of lines) {
    const left = line.spans.filter((span) => span.rect.left < gutter);
    const right = line.spans.filter((span) => span.rect.left >= gutter);
    if (left.length) {
      columns[0]!.push({
        spans: left,
        top: Math.min(...left.map((span) => span.rect.top)),
        bottom: Math.max(...left.map((span) => span.rect.bottom)),
        height: line.height,
      });
    }
    if (right.length) {
      columns[1]!.push({
        spans: right,
        top: Math.min(...right.map((span) => span.rect.top)),
        bottom: Math.max(...right.map((span) => span.rect.bottom)),
        height: line.height,
      });
    }
  }
  if (!columns[0]!.length || !columns[1]!.length) return;
  for (const column of columns) column.sort((a, b) => a.top - b.top || a.spans[0]!.rect.left - b.spans[0]!.rect.left);

  const ordered: Array<{ type: "line"; line: VisualLine } | { type: "break" }> = [];
  for (const column of columns) {
    for (const line of column) {
      if (ordered.length > 0) ordered.push({ type: "break" });
      ordered.push({ type: "line", line });
    }
  }
  const fragment = document.createDocumentFragment();
  for (const item of ordered) {
    if (item.type === "break") {
      const br = document.createElement("br");
      fragment.appendChild(br);
    } else {
      for (const span of item.line.spans) fragment.appendChild(span.span);
    }
  }
  layer.replaceChildren(fragment);
}

function graphemeRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment(input: string): Iterable<{ index: number; segment: string }> } }).Segmenter;
  if (typeof Segmenter === "function") {
    const segmenter = new Segmenter(undefined, { granularity: "grapheme" });
    for (const part of segmenter.segment(text)) {
      ranges.push({ start: part.index, end: part.index + part.segment.length });
    }
    return ranges;
  }
  let index = 0;
  for (const char of Array.from(text)) {
    ranges.push({ start: index, end: index + char.length });
    index += char.length;
  }
  return ranges;
}

function overlapArea(rect: DOMRect, box: Box): number {
  const width = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
  const height = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * Extract the text inside a marquee box from the rendered text layer. Each
 * selected fragment is clipped at grapheme boundaries (so combining marks stay
 * attached to their base letter), and adjacent spans of one word are joined
 * without inventing a space.
 */
export function textInsideBox(holder: HTMLElement, box: Box, _pageOrRotation = 0): string {
  if (!holder) return "";
  const spans = Array.from(holder.querySelectorAll<HTMLElement>(".textLayer span"));
  const targets = spans.length ? spans : Array.from(holder.querySelectorAll<HTMLElement>("span"));
  type Piece = { text: string; rect: DOMRect };
  const pieces: Piece[] = [];

  for (const span of targets) {
    const textNode = Array.from(span.childNodes).find((node): node is Text => node.nodeType === Node.TEXT_NODE && (node.textContent || "").length > 0);
    const spanRect = span.getBoundingClientRect();
    if (spanRect.width <= 0 || spanRect.height <= 0) continue;
    if (spanRect.bottom <= box.top || spanRect.top >= box.bottom) continue;
    if (spanRect.right <= box.left || spanRect.left >= box.right) continue;
    if (!textNode) {
      const value = (span.textContent || "").trim();
      if (value) pieces.push({ text: value, rect: spanRect });
      continue;
    }
    const text = textNode.data;
    const ranges = graphemeRanges(text);
    const rangesInside: Array<{ start: number; end: number }> = [];
    const range = document.createRange();
    for (const candidate of ranges) {
      try {
        range.setStart(textNode, candidate.start);
        range.setEnd(textNode, candidate.end);
      } catch {
        continue;
      }
      const rect = range.getBoundingClientRect();
      const area = overlapArea(rect, box);
      if (area > 0) rangesInside.push(candidate);
    }
    if (!rangesInside.length) continue;
    const first = rangesInside[0]!.start;
    const last = rangesInside[rangesInside.length - 1]!.end;
    let selected = text.slice(first, last);
    if (!selected) continue;
    // Do not include trailing/leading whitespace at the box clip boundary.
    if (first === 0) selected = selected.trimStart();
    if (last === text.length) selected = selected.trimEnd();
    if (!selected) continue;
    const rect = (() => {
      try {
        range.setStart(textNode, first);
        range.setEnd(textNode, last);
        return range.getBoundingClientRect();
      } catch {
        return spanRect;
      }
    })();
    pieces.push({ text: selected, rect });
  }

  pieces.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  let result = "";
  let previous: Piece | null = null;
  for (const piece of pieces) {
    if (previous) {
      const sameLine = Math.abs(piece.rect.top - previous.rect.top) <= Math.max(2, Math.min(piece.rect.height, previous.rect.height) * 0.35)
        || Math.abs(piece.rect.bottom - previous.rect.bottom) <= Math.max(2, Math.min(piece.rect.height, previous.rect.height) * 0.35);
      if (!sameLine) result += "\n";
      else {
        const gap = piece.rect.left - previous.rect.right;
        const threshold = Math.max(1, Math.min(piece.rect.height, previous.rect.height) * 0.18);
        if (gap > threshold && !/\s$/.test(result) && !/^\s/.test(piece.text)) result += " ";
      }
    }
    result += piece.text;
    previous = piece;
  }
  return result.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").trim();
}

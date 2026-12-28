import * as pdfjsLib from "pdfjs-dist";
export type TextBlock = { bbox: number[]; text: string; kind?: string };

function blockHeight(block: TextBlock): number {
  const [, top, , bottom] = block.bbox.map(Number);
  return Math.max(0, bottom - top);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Lines that are mostly symbols/digits are formula, table or caption fragments. */
function isFormulaFragment(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (compact.length < 3) return true;
  const letters = compact.match(/\p{L}/gu)?.length ?? 0;
  return letters / compact.length < 0.45;
}

function blockCenterX(block: TextBlock): number {
  return (Number(block.bbox[0]) + Number(block.bbox[2])) / 2;
}

function blockWidth(block: TextBlock): number {
  return Number(block.bbox[2]) - Number(block.bbox[0]);
}

/** TextBlocks wider than 60% of the page count as full-width content. */
function columnCompatible(a: TextBlock, b: TextBlock, pageWidth: number): boolean {
  const wideA = blockWidth(a) > pageWidth * 0.6;
  const wideB = blockWidth(b) > pageWidth * 0.6;
  if (wideA && wideB) return true;
  if (wideA || wideB) return false;
  const middle = pageWidth / 2;
  return (blockCenterX(a) < middle) === (blockCenterX(b) < middle);
}

export function groupBlocks(items: any[], viewport: any): TextBlock[] {
  const lines: TextBlock[] = [];
  // First pass: PDF.js supplies the text and geometry. Keep line fragments in
  // reading order without merging across columns or inventing character widths.
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const h = Math.hypot(tx[2], tx[3]);
    if (!Number.isFinite(h) || h <= 0) continue;
    const last = lines.at(-1);
    const x = tx[4], y = tx[5] - h, right = x + item.width;
    if (last && Math.abs(last.bbox[1] - y) < h * 0.5 && x >= last.bbox[2] - 1 && x - last.bbox[2] < h * 1.5) {
      last.text += ` ${item.str}`;
      last.bbox[2] = Math.max(last.bbox[2], right);
      last.bbox[3] = Math.max(last.bbox[3], y + h);
    } else lines.push({ bbox: [x, y, right, y + h], text: item.str });
  }
  if (lines.length < 2) return lines;

  // Second pass: cluster adjacent lines into natural paragraphs. Bucket by
  // column first so row-major text order cannot interleave left and right.
  const pageWidth = Math.max(Number(viewport?.width) || 0, ...lines.map((line) => Number(line.bbox[2]) || 0), 1);
  const middle = pageWidth / 2;
  const medianHeight = median(lines.map(blockHeight).filter((height) => height > 0));
  const ordered = [...lines].sort((a, b) => (Number(a.bbox[1]) - Number(b.bbox[1])) || (Number(a.bbox[0]) - Number(b.bbox[0])));
  const buckets = new Map<string, TextBlock[]>();
  for (const line of ordered) {
    const key = blockWidth(line) > pageWidth * 0.6 ? "span" : blockCenterX(line) < middle ? "left" : "right";
    const bucket = buckets.get(key);
    if (bucket) bucket.push(line); else buckets.set(key, [line]);
  }

  const paragraphs: TextBlock[] = [];
  for (const bucket of buckets.values()) {
    let current: TextBlock | null = null;
    let lastBox: number[] = [];
    let lastHeight = 0;
    let lastText = "";
    const flush = () => { if (current) paragraphs.push(current); current = null; };
    for (const line of bucket) {
      const height = blockHeight(line);
      if (!current) {
        current = { ...line, bbox: [...line.bbox], kind: line.kind };
        lastBox = [...line.bbox]; lastHeight = height; lastText = line.text;
        continue;
      }
      // Two lines merge only when they read as one paragraph: aligned left
      // edge, >50% horizontal overlap, a tight line gap, same column, normal
      // line height and ordinary prose (not formula/table fragments).
      const h = Math.min(lastHeight, height);
      const right = Number(line.bbox[2]);
      const left = Number(line.bbox[0]);
      const overlap = Math.min(lastBox[2], right) - Math.max(lastBox[0], left);
      const overlapBase = Math.min(lastBox[2] - lastBox[0], right - left);
      const dy = Number(line.bbox[1]) - Number(lastBox[3]);
      const leftDelta = Math.abs(lastBox[0] - left);
      const abnormalHeight = medianHeight > 0 && (lastHeight > medianHeight * 2.5 || height > medianHeight * 2.5);
      const mergeable = !abnormalHeight
        && h > 0
        && overlapBase > 0
        && overlap / overlapBase > 0.5
        && leftDelta < h * 2.5
        && dy >= 0 && dy < h * 1.65
        && columnCompatible(current, line, pageWidth)
        && !isFormulaFragment(lastText)
        && !isFormulaFragment(line.text);
      if (mergeable) {
        current.bbox = [
          Math.min(Number(current.bbox[0]), left),
          Math.min(Number(current.bbox[1]), Number(line.bbox[1])),
          Math.max(Number(current.bbox[2]), right),
          Math.max(Number(current.bbox[3]), Number(line.bbox[3])),
        ];
        current.text = `${current.text} ${line.text}`.trim();
        lastBox = [...line.bbox]; lastHeight = height; lastText = line.text;
      } else {
        flush();
        current = { ...line, bbox: [...line.bbox], kind: line.kind };
        lastBox = [...line.bbox]; lastHeight = height; lastText = line.text;
      }
    }
    flush();
  }

  // TextBlocks feed the AI evidence index, so keep a deterministic reading order:
  // top-to-bottom, then left-to-right.
  return paragraphs.sort((a, b) => (Number(a.bbox[1]) - Number(b.bbox[1])) || (Number(a.bbox[0]) - Number(b.bbox[0])));
}

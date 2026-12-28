/**
 * Caret positions (normalised 0..1 along the span's advance) for each text
 * node rendered from PDF.js glyph data. `pdfCarets.get(node)[i]` is the x
 * position of the caret before UTF-16 offset `i`.
 */
export const pdfCarets = new WeakMap<Text, number[]>();

export type GlyphItem = {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
  isInFont?: boolean;
};

export type GlyphTextItem = {
  str?: string;
  fontName?: string;
  width?: number;
  transform?: number[];
};

export type GlyphOperatorList = {
  fnArray?: number[];
  argsArray?: unknown[][];
};

export type GlyphOps = {
  setFont?: number;
  showText?: number;
  save?: number;
  restore?: number;
};

type AdvanceToken =
  | { kind: "glyph"; unicode: string; width: number }
  | { kind: "adjust"; advance: number };

function buildTokens(glyphs: unknown[]): AdvanceToken[] {
  const tokens: AdvanceToken[] = [];
  for (const entry of glyphs) {
    if (typeof entry === "number") {
      // In PDF TJ arrays a positive number moves left (reduces the advance);
      // PDF.js exposes the same sign in the glyph list.
      tokens.push({ kind: "adjust", advance: -entry });
    } else if (entry && typeof entry === "object") {
      const glyph = entry as GlyphItem;
      const unicode = typeof glyph.unicode === "string" ? glyph.unicode : glyph.isSpace ? " " : "";
      const width = Number.isFinite(Number(glyph.width)) ? Number(glyph.width) : 0;
      tokens.push({ kind: "glyph", unicode, width });
    }
  }
  return tokens;
}

function normalizeCodePoints(value: string): string[] {
  return Array.from(value);
}

function textCodePoints(value: string): Array<{ char: string; start: number; end: number }> {
  const out: Array<{ char: string; start: number; end: number }> = [];
  let index = 0;
  for (const char of normalizeCodePoints(value)) {
    out.push({ char, start: index, end: index + char.length });
    index += char.length;
  }
  return out;
}

/**
 * Distribute the glyph list's advances over the characters of `str`.
 * Numeric TJ adjustments normally cover explicit spaces in `str`; kerning
 * adjustments between letters are folded into the surrounding glyph advance.
 */
function advancesForString(str: string, tokens: AdvanceToken[], fallbackWidth: number): number[] {
  const chars = textCodePoints(str);
  if (chars.length === 0) return [];
  const advances = new Array<number>(chars.length).fill(0);
  const glyphTokens = tokens.filter((token): token is Extract<AdvanceToken, { kind: "glyph" }> => token.kind === "glyph");

  // Fast path for well-formed PDFs: glyph unicode sequences equal str and the
  // only numeric tokens correspond to whitespace characters.
  let cursor = 0;
  let pendingAdjust = 0;
  let matched = true;
  const assigned: number[] = new Array(chars.length).fill(0);
  for (let ti = 0; ti < tokens.length && cursor < chars.length; ti += 1) {
    const token = tokens[ti]!;
    if (token.kind === "adjust") {
      const next = chars[cursor]!.char;
      if (/\s/.test(next) && token.advance !== 0) {
        assigned[cursor] = Math.max(0, token.advance);
        cursor += 1;
      } else {
        pendingAdjust += token.advance;
        if (pendingAdjust !== 0) {
          if (cursor > 0) assigned[cursor - 1] = (assigned[cursor - 1] || 0) + pendingAdjust;
          else if (cursor < chars.length) assigned[cursor] = (assigned[cursor] || 0) + pendingAdjust;
          pendingAdjust = 0;
        }
      }
      continue;
    }
    const unicodeChars = normalizeCodePoints(token.unicode || "");
    if (!unicodeChars.length) continue;
    if (unicodeChars.length === 1) {
      const expected = chars[cursor]!.char;
      if (unicodeChars[0] === expected || (/\s/.test(expected) && !unicodeChars[0].trim())) {
        assigned[cursor] = (assigned[cursor] || 0) + Math.max(0, token.width);
        cursor += 1;
        continue;
      }
      // Find the next matching character shortly ahead (ligature/missing
      // whitespace); if none, fall back to positional assignment below.
      const probe = chars.findIndex((entry, index) => index >= cursor && index <= cursor + 3 && entry.char === unicodeChars[0]);
      if (probe >= cursor) {
        assigned[probe] = (assigned[probe] || 0) + Math.max(0, token.width);
        cursor = probe + 1;
        continue;
      }
      matched = false;
      break;
    }
    // Ligature / multi-character glyph: try to match its characters in order.
    let probe = cursor;
    let ok = true;
    for (const part of unicodeChars) {
      if (chars[probe]?.char !== part) { ok = false; break; }
      probe += 1;
    }
    if (ok) {
      const share = Math.max(0, token.width) / unicodeChars.length;
      for (let i = cursor; i < probe; i += 1) assigned[i] = (assigned[i] || 0) + share;
      cursor = probe;
    } else {
      matched = false;
      break;
    }
  }

  if (matched && cursor === chars.length && assigned.every((value) => value > 0)) {
    return assigned;
  }

  // Generic alignment: compare normalised glyph sequence to text and assign
  // glyph widths to matching characters; fill any missing chars with the
  // remaining total width (or an equal share).
  const totalGlyphWidth = glyphTokens.reduce((sum, token) => sum + Math.max(0, token.width), 0)
    + tokens.reduce((sum, token) => sum + (token.kind === "adjust" ? Math.max(0, token.advance) : 0), 0);
  const fallback = totalGlyphWidth > 0 ? totalGlyphWidth : Math.max(1, fallbackWidth || chars.length);
  let glyphIndex = 0;
  for (let ci = 0; ci < chars.length; ci += 1) {
    const char = chars[ci]!.char;
    let advance = 0;
    if (/\s/.test(char)) {
      // Whitespace is usually encoded as a numeric adjustment rather than a
      // glyph. Add the closest adjustment at the current position.
      for (let ti = glyphIndex; ti < tokens.length; ti += 1) {
        const token = tokens[ti]!;
        if (token.kind === "adjust") {
          advance += Math.max(0, token.advance);
          glyphIndex = ti + 1;
          break;
        }
        if (token.kind === "glyph" && token.unicode === char) {
          advance += Math.max(0, token.width);
          glyphIndex = ti + 1;
          break;
        }
      }
    }
    if (advance <= 0) {
      for (let ti = glyphIndex; ti < tokens.length; ti += 1) {
        const token = tokens[ti]!;
        if (token.kind === "glyph") {
          glyphIndex = ti + 1;
          if (!token.unicode || token.unicode.startsWith(char) || token.unicode.includes(char)) {
            advance = Math.max(0, token.width);
            break;
          }
        }
      }
    }
    advances[ci] = advance;
  }
  const assignedTotal = advances.reduce((sum, value) => sum + value, 0);
  if (assignedTotal <= 0) {
    const share = fallback / chars.length;
    return advances.map(() => share);
  }
  if (assignedTotal < fallback && fallback - assignedTotal < fallback * 0.25) {
    const missing = chars.map((_, index) => index).filter((index) => advances[index]! <= 0);
    if (missing.length) {
      const extra = (fallback - assignedTotal) / missing.length;
      for (const index of missing) advances[index] = extra;
    }
  }
  return advances;
}

function caretsFromAdvances(str: string, advances: number[], fallbackWidth: number): number[] {
  const chars = textCodePoints(str);
  let total = advances.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (!(total > 0)) total = Math.max(1, fallbackWidth || chars.length);
  const values = new Array<number>(str.length + 1).fill(0);
  let cumulative = 0;
  let charIndex = 0;
  for (let i = 0; i < str.length; i += 1) {
    const entry = chars[charIndex]!;
    if (i === entry.start) {
      values[i] = cumulative / total;
      const advance = Math.max(0, advances[charIndex] || 0);
      cumulative += advance;
      charIndex += 1;
    } else {
      // Middle of a surrogate pair: interpolate the two halves.
      const prev = values[entry.start] ?? 0;
      values[i] = prev + (cumulative / total - prev) * 0.5;
    }
  }
  values[str.length] = 1;
  if (str.length >= 0) values[0] = 0;
  return values;
}

/**
 * Bind PDF.js glyph advances (including TJ spacing) to the DOM text nodes of
 * the rendered text spans as normalised caret positions.
 */
export function bindGlyphCarets(
  items: GlyphTextItem[],
  spans: HTMLElement[],
  operatorList: GlyphOperatorList,
  ops: GlyphOps,
): void {
  if (!Array.isArray(items) || !Array.isArray(spans)) return;
  const fnArray = Array.isArray(operatorList?.fnArray) ? operatorList.fnArray : [];
  const argsArray = Array.isArray(operatorList?.argsArray) ? operatorList.argsArray : [];
  const showTextOp = ops?.showText;
  const setFontOp = ops?.setFont;
  const glyphQueues = new Map<string, unknown[][]>();
  const allShowTexts: unknown[][] = [];
  let currentFont = "";
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = Array.isArray(argsArray[i]) ? argsArray[i]! : [];
    if (setFontOp != null && fn === setFontOp) {
      currentFont = typeof args[0] === "string" ? args[0] : "";
      continue;
    }
    if (showTextOp != null && fn === showTextOp) {
      const glyphs = Array.isArray(args[0]) ? args[0] : Array.isArray(args) ? args : [];
      const queue = glyphQueues.get(currentFont) ?? [];
      queue.push(glyphs);
      glyphQueues.set(currentFont, queue);
      allShowTexts.push(glyphs);
    }
  }
  let fallbackCursor = 0;
  let spanCursor = 0;
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const itemStr = item.str;
    // Find the span corresponding to this item. PDF.js usually emits one span
    // per item; tolerate empty/extra spans by matching text when possible.
    let span = spans[spanCursor];
    if (!span) break;
    if (span.textContent !== itemStr) {
      const found = spans.findIndex((candidate, index) => index >= spanCursor && candidate.textContent === itemStr);
      if (found >= 0) span = spans[found]!;
      else {
        // Still advance in DOM order for spans that differ only by trailing
        // whitespace / text-layer normalisation.
        const trimmed = (span.textContent || "").trim();
        if (trimmed && trimmed !== itemStr.trim()) {
          const match = spans.findIndex((candidate, index) => index >= spanCursor && (candidate.textContent || "").trim() === itemStr.trim());
          if (match >= 0) span = spans[match]!;
        }
      }
    }
    spanCursor = Math.max(spanCursor, spans.indexOf(span) + 1);
    if (!itemStr) continue;
    const fontName = item.fontName || "";
    const queue = glyphQueues.get(fontName);
    let glyphs: unknown[] | undefined;
    if (queue && queue.length) glyphs = queue.shift();
    else if (fontName && glyphQueues.size === 0 && allShowTexts.length > fallbackCursor) glyphs = allShowTexts[fallbackCursor++];
    else if (allShowTexts.length > fallbackCursor) glyphs = allShowTexts[fallbackCursor++];
    if (!glyphs || glyphs.length === 0) continue;
    const tokens = buildTokens(glyphs);
    const advances = advancesForString(itemStr, tokens, Number(item.width) || 0);
    const carets = caretsFromAdvances(itemStr, advances, Number(item.width) || 0);
    const textNode = Array.from(span.childNodes).find((node): node is Text => node.nodeType === Node.TEXT_NODE && (node.textContent || "").length > 0);
    if (!textNode) continue;
    if (textNode.data === itemStr) {
      pdfCarets.set(textNode, carets);
    } else if (textNode.data.length === itemStr.length) {
      pdfCarets.set(textNode, carets);
    } else if (textNode.data.trim() === itemStr.trim()) {
      // Align by trimmed text length, preserving the leading/trailing offsets.
      const leading = textNode.data.length - textNode.data.trimStart().length;
      const trimmedCarets = caretsFromAdvances(textNode.data.trim(), advances, Number(item.width) || 0);
      const adjusted = new Array<number>(textNode.data.length + 1).fill(0);
      for (let i = 0; i < adjusted.length; i += 1) {
        if (i <= leading) adjusted[i] = 0;
        else if (i - leading >= trimmedCarets.length) adjusted[i] = 1;
        else adjusted[i] = trimmedCarets[i - leading]!;
      }
      pdfCarets.set(textNode, adjusted);
    } else {
      pdfCarets.set(textNode, caretsFromAdvances(textNode.data, advances, Number(item.width) || 0));
    }
  }
}

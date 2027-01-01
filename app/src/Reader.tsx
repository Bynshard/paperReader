import { writeClipboard } from "./clipboard";
import { cleanIpcError, humanizeAiError } from "./errorHumanizer";
import { hasOpenDialog } from "./ModalBackdrop";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown, ArrowLeft, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Cpu, Crop, Download, FileText,
  FolderOpen, Hand, Keyboard, Languages, Lightbulb, ListTree, Loader2, Lock, Maximize2, Menu, MessageSquareQuote, Minimize2, Minus, Moon, MoreHorizontal, MoveHorizontal, NotebookPen, Palette, PanelRightClose,
  PanelRightOpen, Pencil, Plus, RotateCcw, RotateCw, ScanText, Search, Send, Settings, Sparkles, Square, Sun, Trash2, Undo2, Redo2, Unlock, X,
} from "lucide-react";
import type { Annotation, Block, ImportedAttachment, JobEvent, Paper, PdfBytes, ReferenceMetadata, Source } from "./types";
import PaperEditor from "./PaperEditor";
import MarkdownAnswer from "./MarkdownAnswer";
import DocumentParsing from "./DocumentParsing";
import ImportedFiles from "./ImportedFiles";
import PdfPane, { type FindMatch, type PaneApi, type Selection, type TextReference } from "./PdfPane";
import { matchLinkedReference, type PdfReferenceRow } from "./pdfReferences";
import FloatingLayer from "./FloatingLayer";
import ReaderNav from "./ReaderNav";
import FindBar from "./FindBar";
import ShortcutsModal from "./ShortcutsModal";
import { PDF_PAPER_ORDER, PDF_PAPER_PRESETS, THEME_MODE_HINTS, THEME_MODE_LABELS, useTheme } from "./theme";
import { api, newRequestId, type ChatMessage } from "./api";
import { useConfirm } from "./ConfirmDialog";
import ModelPresetPicker, { type PresetSummary } from "./ModelPresetPicker";
import { annotationsOnTranslatedPages, sourcePageForTranslated, translatedPageNumber } from "./pageMap";
import { interpolatedTargetFraction } from "./readerScroll";
import type { AnchorRect } from "./popoverPosition";

type Mode = "source" | "translated" | "dual";

type Props = {
  registerNoteFlush?: (paperId: string, flush: (() => Promise<ReaderDraftStatus>) | null) => void;
  paper: Paper;
  onBack: () => void;
  onChanged: (p: Paper) => void;
  onToast: (msg: string) => void;
  /** Opens the global library drawer while reading. */
  onToggleNav?: () => void;
  /** Deep link from a search hit / task: open on this one-based page. */
  initialPage?: number;
  /** Search query to prefill and run in the in-document find bar. */
  initialSearch?: string;
  /** Version that produced the search hit (translated hits must search the translated pane). */
  initialVersionId?: string;
  jumpId?: number;
  /** False while this reader is a hidden Multi-Tab; global shortcuts must pause. */
  active?: boolean;
  /** Jumps straight into Settings (translation engine / AI assistant) from a first-run hint. */
  onOpenSettings?: (tab: "translation" | "ai") => void;
  /** Reads the indexed source end to end and appends AI-generated taxonomy tags. */
  onAutoTag?: (paper: Paper) => void;
  desktopActions?: boolean;
  /** Test/dev hook: show the indexing capsule immediately without pinning from menu. */
  showIndex?: boolean;
};

/**
 * Maps a backend error to the Settings tab that can fix it. Recognises the
 * unconfigured-credentials / Codex login wording and missing BabelDOC engine
 * (FEAT-UX-01); returns null for ordinary reading errors.
 */
function settingsTabForError(message: string | null | undefined): "translation" | "ai" | null {
  const text = String(message ?? "").trim();
  if (!text) return null;
  if (/未安装.{0,12}(?:babeldoc|翻译|引擎)|(?:babeldoc|翻译引擎).{0,12}(?:未安装|未找到|不存在|缺少|not found|missing)|(?:缺少|没有).{0,8}(?:翻译引擎|babeldoc)/i.test(text)) return "translation";
  if (/api[\s_-]?key|apikey|凭据|credential|codex|请先登录|登录.{0,8}codex|未配置.{0,12}(模型|ai|助手|服务)/i.test(text)) return "ai";
  return null;
}

type Live = { question: string; answer: string; sources: Source[]; warnings?: string[]; reasoning?: string };

/** Batch G7: page rotation forwarded to both `PdfPane`s. */
export type Rotation = 0 | 90 | 180 | 270;

/** Batch G8: the three Zotero-style annotation styles (Schema v9). */
export type AnnotationStyle = NonNullable<Annotation["style"]>;
export const ANNOTATION_STYLES: { key: AnnotationStyle; label: string; hint: string }[] = [
  { key: "highlight", label: "高亮", hint: "半透明色块，默认样式" },
  { key: "underline", label: "下划线", hint: "沿文字底部 2px 实线" },
  { key: "strikeout", label: "删除线", hint: "文字中央 1.5px 贯穿线" },
];

/** The reader is a form-control host: single-key shortcuts must not fire. */
export function isEditableTarget(target: HTMLElement | null | undefined): boolean {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true;
}

/**
 * Batch G6 · C08: “smart sticky bottom” scroll. A user who scrolled up more
 * than `threshold` px gets the `↓ 回到底部` button and streaming no longer
 * yanks the transcript; sending a question (or returning to the bottom)
 * re-arms the stick.
 */
export function isNearScrollBottom(element: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight"> | null | undefined, threshold = 48): boolean {
  if (!element) return true;
  const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
  return remaining <= threshold;
}

/**
 * Batch G6 · C08: turns `[p.12]` into `[p.12](#p-12)` and real `[1]` citations
 * into `[1](#src-1)`. Code fences / inline code / `$math$` / `$$math$$` are
 * left byte-for-byte intact so matrix dimensions such as `A[1]` or `$x[1]$`
 * never become links; a `[N]` only links when N is in `sourceNumbers`.
 */
export function linkifyCitations(text: string, sourceNumbers: Iterable<number>): string {
  const numbers = new Set(sourceNumbers);
  if (!text) return text;
  // Split into protected (code/math) and normal segments without changing text.
  const protectedPattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$)/;
  const parts = String(text).split(protectedPattern);
  return parts.map((part) => {
    if (!part) return part;
    // Protected segments come back at odd indexes; also skip anything that
    // still starts with a backtick / dollar to be extra safe.
    if (/^(```|~~~|`|\$\$|\$)/.test(part)) return part;
    const withPages = part.replace(/\[p\.(\d+)\](?!\()/g, "[p.$1](#p-$1)");
    return withPages.replace(/\[(\d{1,3})\](?!\()/g, (match, raw: string) => {
      const n = Number(raw);
      return numbers.has(n) ? `[${raw}](#src-${raw})` : match;
    });
  }).join("");
}

/**
 * Batch G6/chat-agent contract: `MarkdownAnswer` gains optional `sources` /
 * `onSourceRef` props. The reader already drives both behaviours itself
 * (link preprocessing + click delegation), so importing it through this alias
 * keeps `tsc` green whichever side of the contract lands first.
 */
type AnswerProps = {
  text: string;
  onPageRef?: (page: number) => void;
  sources?: Source[];
  onSourceRef?: (n: number) => void;
};
const Answer = MarkdownAnswer as unknown as ComponentType<AnswerProps>;

/**
 * Batch G7/pdf-agent contract: `PdfPane` gains `rotation` and `handMode`.
 * Same defensive alias: the reader forwards the props now, the pane starts
 * honouring them as soon as they land.
 */
type PaneWithToolsProps = ComponentProps<typeof PdfPane> & { rotation?: Rotation; handMode?: boolean };
const PaneWithTools = PdfPane as unknown as ComponentType<PaneWithToolsProps>;

/** The backend stores zero-based pages. Legacy cursors belong to the main PDF. */
function savedReadingPosition(paper: Paper, versionId: string | undefined, primaryId: string | undefined) {
  const legacy = !paper.last_read_version_id && versionId === primaryId && paper.last_read_page != null;
  const position = legacy ? null : paper.reading_positions?.find((row) => row.version_id === versionId);
  const rawPage = legacy ? paper.last_read_page : position?.page;
  const rawFraction = (legacy ? paper.last_read_fraction : position?.fraction) ?? 0;
  const storedMode = legacy ? paper.last_read_mode : position?.mode;
  const mode: Mode | null = storedMode === "source" || storedMode === "translated" || storedMode === "dual" ? storedMode : null;
  const stored = typeof rawPage === "number" && Number.isFinite(rawPage) && rawPage >= 0;
  return {
    page: stored ? Math.floor(rawPage) + 1 : 1,
    fraction: Number.isFinite(rawFraction) ? Math.max(0, Math.min(1, rawFraction)) : 0,
    mode,
    stored,
  };
}

const HIGHLIGHT_COLORS: { key: string; label: string; name: string }[] = [
  { key: "yellow", label: "核心结论", name: "黄色高亮" },
  { key: "green", label: "方法与公式", name: "绿色高亮" },
  { key: "blue", label: "实验与数据", name: "蓝色高亮" },
  { key: "red", label: "存疑与局限", name: "红色高亮" },
];

/** Standard close-reading skeleton inserted by “套用精读模板”. */
const NOTE_TEMPLATE = "## 一句话总结 (TL;DR)\n\n## 核心问题与动机\n\n## 方法与关键技术\n\n## 实验结果与复现要点\n\n## 我的启发 / 存疑\n";

/** `1-5, 8` style page ranges accepted by the custom translation option. */
const PAGE_RANGE_PATTERN = /^\d+(-\d+)?(\s*,\s*\d+(-\d+)?)*$/;
/** Obvious structural PDF destinations skip bibliography scanning for instant jumps. */
const STRUCTURAL_DESTINATION_PATTERN = /^(?:fig(?:ure)?|tab(?:le)?|sec(?:tion)?|sub(?:sub)?sec(?:tion)?|ch(?:apter)?|eq(?:uation)?|alg(?:orithm)?|app(?:endix)?|thm|theorem|lem(?:ma)?|prop(?:osition)?|cor(?:ollary)?|def(?:inition)?|page|part|paragraph|item|h?footnote|lst|listing|line)(?:[._:-]|\d|$)/i;
const CITATION_DESTINATION_HINT = /(?:cite|citation|ref|reference|bibr|bib)/i;

/**
 * Batch G2 landed the export/reveal RPCs on `api` (`VersionTarget` in, typed
 * `PdfExportResult` / `RevealVersionResult` out). They are still read
 * defensively at the call site so a LAN build or an older desktop renderer
 * degrades to a friendly toast instead of `undefined is not a function` (§0.2).
 */
type ExportPdfRpc = (input: { paperId?: string; kind?: "source" | "translated"; versionId?: string; defaultName?: string }) => Promise<{
  saved: boolean; canceled?: boolean; cancelled?: boolean; path?: string; download?: boolean;
}>;
type RevealVersionRpc = (input: { paperId?: string; kind?: "source" | "translated"; versionId?: string }) => Promise<{ ok: boolean; error?: string }>;
/** Batch G8 · C10: writes highlights/underlines/strikeouts into a NEW PDF. */
type ExportAnnotatedRpc = (input: { paperId?: string; kind?: "source" | "translated"; versionId?: string; defaultName?: string }) => Promise<{
  saved: boolean; canceled?: boolean; cancelled?: boolean; path?: string; count?: number; download?: boolean;
}>;
const exportPdfRpc = () => (api as unknown as { exportPdf?: ExportPdfRpc }).exportPdf;
const revealVersionRpc = () => (api as unknown as { revealVersion?: RevealVersionRpc }).revealVersion;
const exportAnnotatedPdfRpc = () => (api as unknown as { exportAnnotatedPdf?: ExportAnnotatedRpc }).exportAnnotatedPdf;

/** Floating panels never slide above the fixed reader header. */
const FLOATING_BOUNDS_TOP = 56;
/** Right-aligned width of the anchored translate menu. */
const TRANSLATE_MENU_WIDTH = 240;

/** 1–2 touch-first prompt pills inferred from the selected text (§3.4.2). */
function contextualChips(text: string): { label: string; question: string }[] {
  const value = text.trim();
  if (!value) return [];
  const chips: { label: string; question: string }[] = [];
  if (/[=∑∫√±≈≤≥]|\\frac|\\sum|\bEq\.|\bequation\b|\b[A-Za-z]\s*=\s*[A-Za-z0-9(]/.test(value)) {
    chips.push({ label: "∑ 解释公式符号", question: `逐项解释这段公式中每个符号的含义与作用：${value}` });
    chips.push({ label: "推导前后逻辑", question: `推导这段公式前后的逻辑关系，说明它为什么成立、依赖哪些假设：${value}` });
  } else if (/\b(table|ablation|baseline|outperform|accuracy|f1|bleu)\b|%|表\s*\d/i.test(value)) {
    chips.push({ label: "📊 提炼实验对比", question: `从实验设计与对比角度总结这段内容：基线、指标、结论与可能的偏差：${value}` });
  } else if (/[A-Za-z]{4,}/.test(value) && value.length > 40) {
    chips.push({ label: "精简释义", question: `用简体中文精简解释这段英文的含义及其在论文上下文中的作用：${value}` });
  }
  return chips.slice(0, 2);
}

/** Three-state verdict of 「核查原文依据」 (FEAT-AI-05). */
export type ClaimVerdict = "supported" | "conditional" | "unsupported";

export const CLAIM_VERDICT_LABELS: Record<ClaimVerdict, string> = {
  supported: "支持",
  conditional: "部分支持",
  unsupported: "未提及或矛盾",
};

/** Maps the backend verdict (possibly unknown/legacy wording) to its badge label. */
export function claimVerdictLabel(verdict: string | null | undefined): string {
  const key = String(verdict ?? "").trim().toLowerCase() as ClaimVerdict;
  return CLAIM_VERDICT_LABELS[key] ?? "未判定";
}

const CLAIM_VERDICT_COLORS: Record<string, string> = {
  supported: "#1a7f37", conditional: "#9a6700", unsupported: "#b42318",
};

/** Inline colours keep this feature out of the shared styles.css (owned elsewhere). */
function claimVerdictStyle(verdict: string | null | undefined): { color: string; background: string } {
  const key = String(verdict ?? "").trim().toLowerCase();
  const color = CLAIM_VERDICT_COLORS[key] ?? "#57606a";
  return { color, background: `${color}18` };
}

/**
 * FEAT-AI-01: pick the canonical block for a clicked text reference among the
 * blocks `search_blocks` returned. Caption-prefixed blocks beat in-text
 * mentions, a right-aligned `(N)` beats a mid-sentence equation, and a
 * reference-list entry beats an inline `[N]` citation.
 */
export function pickReferenceBlock(reference: TextReference, blocks: Block[], pageCount = 0): Block | null {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const numbers = reference.number.split(",").map((value) => value.trim()).filter(Boolean).map(escape);
  if (!numbers.length) return null;
  const any = numbers.join("|");
  let best: { block: Block; score: number } | null = null;
  for (const block of blocks) {
    if (!block || !Array.isArray(block.bbox) || block.bbox.length !== 4) continue;
    const text = String(block.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    let score = 0;
    if (reference.kind === "figure" || reference.kind === "table" || reference.kind === "algorithm" || reference.kind === "section") {
      const prefix = reference.kind === "figure" ? "fig(?:ure)?"
        : reference.kind === "table" ? "tab(?:le)?"
          : reference.kind === "algorithm" ? "alg(?:orithm)?" : "sec(?:tion)?";
      const caption = new RegExp(`^\\s*${prefix}\\.?\\s*(?:${any})(?!\\d)`, "i");
      const inline = new RegExp(`${prefix}\\.?\\s*(?:${any})(?!\\d)`, "i");
      score = caption.test(text) ? 100 : inline.test(text) ? 70 : 0;
      if (!score) continue;
      // Captions are short: shrink the score of long paragraphs carrying the hit.
      score -= Math.min(30, Math.floor(text.length / 200));
    } else if (reference.kind === "equation") {
      const closed = new RegExp(`\\(\\s*(?:${any})\\s*\\)\\s*$`);
      const anywhere = new RegExp(`\\(\\s*(?:${any})\\s*\\)`);
      score = closed.test(text) ? 100 : anywhere.test(text) ? 70 : 0;
      if (!score) continue;
      score -= Math.min(20, Math.floor(text.length / 200));
    } else {
      const entry = new RegExp(`^\\s*(?:\\[\\s*(?:${any})\\s*\\]|(?:${any})\\.)`);
      const inline = new RegExp(`\\[\\s*(?:${any})\\s*\\]`);
      score = entry.test(text) ? 100 : inline.test(text) ? 55 : 0;
      if (!score) continue;
      // A reference list sits in the back matter of the paper.
      if (pageCount > 0 && Number(block.page) >= pageCount * 0.7) score += 25;
      score -= Math.min(20, Math.floor(text.length / 200));
    }
    if (!best || score > best.score) best = { block, score };
  }
  return best?.block ?? null;
}

export type ReaderDraftStatus = "saved" | "draft" | "blocked";
type NoteDraft = { base: string; text: string };
type NoteDraftEntry = NoteDraft & { updated_at: number; review?: boolean };
type RecoverableDraft = NoteDraftEntry & { owner: string };

// A new document gets its own writer even if the browser clones sessionStorage.
const NOTE_TAB_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const draftKey = (key: string, owner: string) => `${key}:owner:${owner}`;
const validDraft = (entry: unknown): entry is NoteDraftEntry =>
  !!entry && typeof entry === "object" && "base" in entry && typeof entry.base === "string"
    && "text" in entry && typeof entry.text === "string";

export function readNoteDraft(key: string, tabId: string = NOTE_TAB_ID): NoteDraftEntry | null {
  try {
    const entry: unknown = JSON.parse(localStorage.getItem(draftKey(key, tabId)) ?? "null");
    return validDraft(entry) ? entry : null;
  } catch { return null; }
}

export function listNoteDrafts(key: string): RecoverableDraft[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    const legacy = validDraft(raw) ? { legacy: raw } : raw;
    const drafts: RecoverableDraft[] = [];
    for (const [id, entry] of Object.entries(legacy ?? {})) {
      if (validDraft(entry)) drafts.push({ ...entry, owner: `legacy:${id}`, updated_at: entry.updated_at ?? 0 });
    }
    const prefix = draftKey(key, "");
    for (let i = 0; i < localStorage.length; i++) {
      const slot = localStorage.key(i);
      if (!slot?.startsWith(prefix)) continue;
      const owner = slot.slice(prefix.length);
      if (owner === NOTE_TAB_ID) continue;
      try {
        const entry: unknown = JSON.parse(localStorage.getItem(slot) ?? "null");
        if (validDraft(entry)) drafts.push({ ...entry, owner });
      } catch { /* Ignore an unreadable individual draft. */ }
    }
    return drafts.sort((left, right) => right.updated_at - left.updated_at);
  } catch { return []; }
}

export function writeNoteDraft(key: string, base: string, text: string, tabId: string = NOTE_TAB_ID, review = false) {
  try {
    const slot = draftKey(key, tabId);
    if (base === text) localStorage.removeItem(slot);
    else localStorage.setItem(slot, JSON.stringify({ base, text, updated_at: Date.now(), review }));
    return true;
  } catch { return false; }
}

function clearRecoveredDraft(key: string, draft: RecoverableDraft) {
  try {
    const same = (entry: unknown) => validDraft(entry) && entry.text === draft.text
      && entry.base === draft.base && (entry.updated_at ?? 0) === draft.updated_at;
    if (!draft.owner.startsWith("legacy:")) {
      const slot = draftKey(key, draft.owner);
      if (same(JSON.parse(localStorage.getItem(slot) ?? "null"))) localStorage.removeItem(slot);
      return;
    }
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    if (validDraft(raw)) {
      if (same(raw)) localStorage.removeItem(key);
    } else if (raw && same(raw[draft.owner.slice(7)])) {
      delete raw[draft.owner.slice(7)];
      if (Object.keys(raw).length) localStorage.setItem(key, JSON.stringify(raw));
      else localStorage.removeItem(key);
    }
  } catch { /* Leave the recovery copy in place. */ }
}

export type ReferenceEntry = {
  id: string;
  number: string;
  text: string;
  page: number;
  fraction?: number;
  pageHeight?: number;
  bbox?: number[];
  x?: number;
  y?: number;
  destinations?: string[];
  url?: string;
};

type BibliographyTranslation = {
  loading: boolean;
  text: string;
  error: string;
};

type BibliographyMetadataState = {
  loading: boolean;
  metadata: ReferenceMetadata | null;
  error: string;
  abstractTranslation?: BibliographyTranslation;
};

function likelyEnglish(text: string): boolean {
  const value = String(text ?? "");
  const latin = (value.match(/[A-Za-z]/g) ?? []).length;
  const cjk = (value.match(/[\u3400-\u9fff]/g) ?? []).length;
  return latin >= 20 && latin > cjk * 2;
}

function bibliographySearchLinks(row: ReferenceEntry, metadata?: ReferenceMetadata | null): { label: string; href: string }[] {
  const query = String(metadata?.title || row.text || "").replace(/\s+/g, " ").trim();
  if (!query) return [];
  const encoded = encodeURIComponent(query);
  return [
    { label: "Google Scholar", href: `https://scholar.google.com/scholar?q=${encoded}` },
    { label: "Semantic Scholar", href: `https://www.semanticscholar.org/search?q=${encoded}` },
    { label: "Crossref", href: `https://search.crossref.org/?q=${encoded}` },
  ];
}

type SelectionTranslationState = {
  selection: Selection;
  quote: string;
  loading: boolean;
  answer: string;
  error: string;
  requestId?: string | null;
  attempted: boolean;
};

type CombinedSelectionState = Selection & {
  parts?: string[];
  copyText?: string;
};

function normalizeSelectedText(value: string): string {
  return String(value ?? "")
    .replace(/\u00ad\s*/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function selectionIdentity(selection: Selection): string {
  return [
    selection.side,
    selection.page,
    JSON.stringify(selection.rects ?? []),
    JSON.stringify(selection.extraSlices ?? []),
    normalizeSelectedText(selection.quote),
  ].join("|");
}

function selectionTranslationError(error: unknown): string {
  const cleaned = cleanIpcError(error, "翻译失败");
  if (/\b400\b|bad request|模型返回错误|invalid request/i.test(cleaned)) {
    return `翻译服务拒绝了这次请求：${cleaned}`;
  }
  return humanizeAiError(cleaned, "翻译失败");
}

export default function Reader({ paper, onBack, onChanged, onToast, onToggleNav, initialPage, initialSearch, initialVersionId, jumpId, active = true, onOpenSettings, onAutoTag, registerNoteFlush, desktopActions = true, showIndex = false }: Props) {
  const askConfirm = useConfirm();
  const sourceVersions = useMemo(() => paper.versions.filter((version) => version.kind === "source")
    .sort((a, b) => Number(!!a.historical) - Number(!!b.historical) || a.created_at - b.created_at || a.id.localeCompare(b.id)), [paper.versions]);
  const primarySourceId = (sourceVersions.find((version) => version.available !== false) ?? sourceVersions[0])?.id;
  const resumeSource = useRef(paper.last_read_version_id);
  const initialVersion = paper.versions.find((version) => version.id === initialVersionId);
  const resumeSourceId = !initialPage && !initialVersionId ? sourceVersions.find((version) => version.id === resumeSource.current && version.available !== false)?.id : undefined;
  const initialSourceId = (initialVersion?.kind === "source" ? initialVersion.id : initialVersion?.source_version_id) || resumeSourceId || primarySourceId;
  const legacyLocalPosition = useMemo(() => {
    if (paper.last_read_page != null || paper.reading_positions?.length) return null;
    try {
      const raw = localStorage.getItem(`pos:${paper.id}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { page?: unknown; fraction?: unknown };
      const page = Number(parsed?.page);
      const fraction = Number(parsed?.fraction);
      if (!Number.isFinite(page) || page < 1) return null;
      return { page: Math.floor(page), fraction: Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0 };
    } catch { return null; }
  }, [paper.id, paper.last_read_page, paper.reading_positions]);
  useEffect(() => {
    try { localStorage.removeItem(`pos:${paper.id}`); } catch { /* ignore storage errors */ }
  }, [paper.id]);
  const initialReading = useMemo(() => {
    const saved = savedReadingPosition(paper, initialSourceId, primarySourceId);
    // A search hit / task deep link wins over the stored cursor exactly once.
    if (initialPage && initialPage > 0) return { ...saved, page: initialPage, fraction: 0, stored: true };
    if (!saved.stored && legacyLocalPosition) return { ...saved, page: legacyLocalPosition.page, fraction: legacyLocalPosition.fraction, stored: true };
    return saved;
  }, [paper.id, initialPage, initialSourceId, primarySourceId, legacyLocalPosition]);
  const initialPosition = useMemo(() => ({ page: initialReading.page, fraction: initialReading.fraction }), [initialReading]);
  // A library full-text hit may come from the translated PDF. Chinese queries
  // (or a snippet explicitly bound to a translated version) must search that
  // pane, otherwise FindBar would report "no match" against the English source.
  const paperHasTranslation = paper.versions.some((version) => version.kind === "translated");
  const initialVersionIsTranslated = initialVersion?.kind === "translated";
  const initialSearchIsChinese = /[\u4e00-\u9fff]/.test(initialSearch ?? "");
  const searchOnTranslatedSide = initialVersionIsTranslated || (!!initialSearch && paperHasTranslation && !initialVersionId && initialSearchIsChinese);
  const [textRevision, setTextRevision] = useState(0);
  const [scope, setScope] = useState("related");
  const [includeHistory, setIncludeHistory] = useState(true);
  const [contextPreview, setContextPreview] = useState<{ prompt: string; history?: string; history_count?: number; context_info?: { pages: number[]; characters: number; indexed_pages: number; total_pages: number }; warnings?: string[] } | null>(null);
  const [mode, setMode] = useState<Mode>(() => {
    const hasTranslation = paperHasTranslation;
    // Restore the last reading mode, but only when it is still meaningful
    // (translated/dual need a translated version to exist).
    if (searchOnTranslatedSide) return "dual";
    if (initialReading.mode === "source") return "source";
    if (initialReading.mode && hasTranslation) return initialReading.mode;
    return hasTranslation ? "dual" : "source";
  });
  /** Set while the restored mode must survive the first translated-PDF load. */
  const restoredMode = useRef<Mode | null>(searchOnTranslatedSide ? "dual" : initialReading.mode);
  const modeRef = useRef<Mode>(mode); modeRef.current = mode;
  const [scale, setScale] = useState(1.15);
  const [page, setPage] = useState(initialPosition.page);
  const positionRef = useRef(initialPosition);
  const persistTimer = useRef<ReturnType<typeof setTimeout>>();
  const positionSource = useRef(initialSourceId);
  const dirtyPosition = useRef(false);
  const attachmentPositions = useRef(new Map<string, { page: number; fraction: number; mode: Mode | null }>());
  const [source, setSource] = useState<PdfBytes | null>(null);
  const [loadedTranslation, setTranslated] = useState<PdfBytes | null>(null);
  const [translationError, setTranslationError] = useState("");
  const [translationRetry, retryTranslation] = useState(0);
  const [sourceRetry, retrySource] = useState(0);
  const translatedVersions = useMemo(() => paper.versions.filter((version) => version.kind === "translated").sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id)), [paper.versions]);
  const translatedForSource = useMemo(() => translatedVersions.filter((version) =>
    (version.source_version_id || sourceVersions[0]?.id) === (source?.versionId ?? initialSourceId)
  ), [translatedVersions, source?.versionId, initialSourceId, sourceVersions]);
  const [selectedTranslationId, setTranslatedVersionId] = useState(initialVersionIsTranslated ? initialVersionId : undefined);
  const translatedVersion = translatedForSource.find((version) => version.id === selectedTranslationId)
    ?? translatedForSource.find((version) => !version.page_map && !version.task_pages)
    ?? translatedForSource[0];
  const translated = loadedTranslation?.versionId === translatedVersion?.id ? loadedTranslation : null;
  /** Mirrors translatedVersion.page_map; readable by callbacks defined before it. */
  const pageMapRef = useRef<number[] | null | undefined>(null);
  const translatedPages = useMemo(() => translatedVersion?.translation_coverage
    ? new Set(translatedVersion.translation_coverage.map((page) => page + 1))
    : undefined, [translatedVersion?.translation_coverage]);
  const translatedPagesRef = useRef(translatedPages);
  translatedPagesRef.current = translatedPages;

  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [files, setFiles] = useState<ImportedAttachment[]>([]);
  const sourceRequest = useRef(0);
  const [nativeText, setNativeText] = useState<Record<number, boolean>>({});
  // Restored "translated" mode must open on the translated pane, otherwise the
  // narrow single-pane layout would show the source pane and look stuck.
  const [activeSide, setActiveSide] = useState<"source" | "translated">(searchOnTranslatedSide || mode === "translated" ? "translated" : "source");
  /** Dedicated find target side: survives transient scroll-driven activeSide changes. */
  const [findSide, setFindSide] = useState<"source" | "translated">(searchOnTranslatedSide || mode === "translated" ? "translated" : "source");
  const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
  const [findIndex, setFindIndex] = useState(0);
  // Batch G3 · C04: the reader opens in fit-width so any paper immediately
  // matches the current window width (a saved "custom"/"fit-page" still wins).
  const [zoomMode, setZoomMode] = useState<"custom" | "fit-width" | "fit-page">(() => {
    try {
      const saved = localStorage.getItem("moonlight-reader-zoom-mode");
      if (saved === "custom" || saved === "fit-page") return saved;
      return "fit-width";
    } catch { return "fit-width"; }
  });
  useEffect(() => { try { localStorage.setItem("moonlight-reader-zoom-mode", zoomMode); } catch { /* ignore */ } }, [zoomMode]);
  /** Bumped whenever a pane registers its API so fit-width can re-measure. */
  const [paneReadyTick, setPaneReadyTick] = useState(0);
  /** Batch G3: “深度思考模式” for the NEXT translation (default off = fastest). */
  const [translateThinking, setTranslateThinking] = useState(false);
  /** Batch G3 · C05: auto-translate a 2–1800 character text selection. */
  const [autoTranslateSelection, setAutoTranslateSelection] = useState(() => {
    try { return localStorage.getItem("moonlight-auto-translate-selection") === "1"; } catch { return false; }
  });
  useEffect(() => { try { localStorage.setItem("moonlight-auto-translate-selection", autoTranslateSelection ? "1" : "0"); } catch { /* ignore */ } }, [autoTranslateSelection]);
  const [selectionToolbarEnabled, setSelectionToolbarEnabled] = useState(() => {
    try { return localStorage.getItem("moonlight-selection-toolbar") !== "0"; } catch { return true; }
  });
  useEffect(() => { try { localStorage.setItem("moonlight-selection-toolbar", selectionToolbarEnabled ? "1" : "0"); } catch { /* ignore */ } }, [selectionToolbarEnabled]);
  /** Dedupe key of the last auto-translated selection (same text never re-fires). */
  const autoTranslatedSelectionKeyRef = useRef("");
  /** Trigger button of the anchored translate menu. */
  const translateBtnRef = useRef<HTMLButtonElement>(null);
  /** Whole `翻译 ▾` group: clicks inside it must toggle, not "outside-close". */
  const translateWrapRef = useRef<HTMLDivElement>(null);
  const [translateMenuAnchor, setTranslateMenuAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 64 });
  /** `⋯ 更多工具` dropdown (find / history / crop / marquee / OCR / edit / export). */
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const [moreAnchor, setMoreAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 64 });
  /** Eye-care PDF paper tint menu. */
  const [paperMenuOpen, setPaperMenuOpen] = useState(false);
  const paperBtnRef = useRef<HTMLButtonElement>(null);
  const [paperMenuAnchor, setPaperMenuAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 64 });
  /** Sticky “index status” pill: only shown for scan pages or when opened from ⋯. */
  const [parsePillPinned, setParsePillPinned] = useState(!!showIndex);
  // Auto-crop margins is a per-device display preference: it changes nothing in
  // the PDF bytes nor in the normalised 0-1 annotation coordinates.
  const [autoCrop, setAutoCrop] = useState(() => {
    try { return localStorage.getItem("moonlight-reader-autocrop") === "1"; } catch { return false; }
  });
  useEffect(() => { try { localStorage.setItem("moonlight-reader-autocrop", autoCrop ? "1" : "0"); } catch { /* ignore */ } }, [autoCrop]);
  /** "select" = normal text selection, "area" = explicit marquee, "hand" = pan. */
  const [tool, setTool] = useState<"select" | "area" | "hand">("select");
  /** Space is held down: transient hand tool (Sioyek/Zotero muscle memory). */
  const [spaceHand, setSpaceHand] = useState(false);
  /** Batch G7: explicit 90° page rotation shared by both panes. */
  const [rotation, setRotation] = useState<Rotation>(0);
  /** Batch G7: full-screen focus mode (hides tabs, nav and the AI sidebar). */
  const [zenMode, setZenMode] = useState(false);
  /** Header is revealed while the pointer sits in the zen top hot-zone. */
  const [zenPeek, setZenPeek] = useState(false);
  /** Batch G7: `?` cheat-sheet. */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** Batch G6: dual-pane scroll lock (off = read source and translation independently). */
  const [syncLock, setSyncLock] = useState(true);
  /** Batch G6: per-turn “深度思考” flag forwarded to `api.aiRun`. */
  const [chatThinking, setChatThinking] = useState(true);
  /** Batch G8: model presets bound to the Q&A role, loaded from the settings store. */
  const [modelPresets, setModelPresets] = useState<PresetSummary[]>([]);
  const [qaPresetId, setQaPresetId] = useState("")
  /** Batch G6: API chat model override (kept separate from the Codex model). */
  const [chatModel, setChatModel] = useState("");
  /** Codex account model — never populated with an API model name. */
  const [codexModel, setCodexModel] = useState("");
  /** Batch G6: null = follow the default (collapsed once a chat history exists). */
  const [digestExpanded, setDigestExpanded] = useState<boolean | null>(null);
  /** Batch G8: style applied to the next annotation and the style switcher. */
  const [annotationStyle, setAnnotationStyle] = useState<AnnotationStyle>("highlight");
  /** Batch G6: chat transcript ref + sticky-bottom bookkeeping. */
  const chatRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  /** Batch G7 · C09: light / sepia / dark / system + PDF night filter. */
  const theme = useTheme();
  /** Mirrors for window-level handlers (attached once, must not go stale). */
  const zenRef = useRef(zenMode); zenRef.current = zenMode;
  const shortcutsRef = useRef(shortcutsOpen); shortcutsRef.current = shortcutsOpen;
  const findOpenRef = useRef(false);
  const toolRef = useRef<"select" | "area" | "hand">("select");
  const navTabRef = useRef<"outline" | "pages" | "figures" | "annotations" | null>(null);
  /** Tablet portrait/narrow layout (vivo Pad 5 Pro: 917dp wide when portrait). */
  const [narrow, setNarrow] = useState(false);
  const [sheetFull, setSheetFull] = useState(false);
  const [cropTick, setCropTick] = useState(0);
  const cropRefit = useRef(0);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(max-width: 1050px)");
    const sync = () => { setNarrow(query.matches); if (!query.matches) setSheetFull(false); };
    sync();
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, []);
  const [pageBlocks, setPageBlocks] = useState<{ page: number; source: Block[]; translated: Block[] } | null>(null);
  const [aligned, setAligned] = useState<{ page: number; source?: number[]; translated?: number[] } | null>(null);
  const blockCache = useRef(new Map<string, Block[]>());
  const scrollToken = useRef(0);
  const [translatedBlockRevision, setTranslatedBlockRevision] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const selectionRef = useRef<Selection | null>(null); selectionRef.current = selection;
  const [combinedSelection, setCombinedSelection] = useState<CombinedSelectionState | null>(null);
  const combinedSelectionRef = useRef<CombinedSelectionState | null>(null); combinedSelectionRef.current = combinedSelection;
  const altSelectionActive = useRef(false);
  const [selectionTranslation, setSelectionTranslation] = useState<SelectionTranslationState | null>(null);
  const selectionTranslationRef = useRef<SelectionTranslationState | null>(null); selectionTranslationRef.current = selectionTranslation;
  const [annotationError, setAnnotationError] = useState("");
  const [clipboardFallback, setClipboardFallback] = useState<string | null>(null);
  const clipboardFallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const [bibliography, setBibliography] = useState<{ rows: ReferenceEntry[]; active: string[]; side: "source" | "translated" } | null>(null);
  const [bibliographyQuery, setBibliographyQuery] = useState("");
  const [bibliographyTranslations, setBibliographyTranslations] = useState<Record<string, BibliographyTranslation>>({});
  const [bibliographyMetadata, setBibliographyMetadata] = useState<Record<string, BibliographyMetadataState>>({});
  const bibliographyMetadataRef = useRef(bibliographyMetadata); bibliographyMetadataRef.current = bibliographyMetadata;
  const annotationSavingRef = useRef(false);
  const annotationTokenRef = useRef(0);
  const previewRequestRef = useRef(0);
  const lastSelectionIdentityRef = useRef("");
  const aiQuestionRevision = useRef(0);
  const [annotationQuery, setAnnotationQuery] = useState("");
  const [annotating, setAnnotating] = useState(false);
  const [activeAnnotation, setActiveAnnotation] = useState<{ annotation: Annotation; x: number; y: number } | null>(null);
  const [annotationDraft, setAnnotationDraft] = useState("");
  // Colour chosen while composing an annotation. Direct colour-dot clicks keep
  // saving immediately; only the "write annotation" flow uses this draft.
  const [draftColor, setDraftColor] = useState("yellow");
  const finishedJobs = useRef(new Map<string, JobEvent>());
  const [job, setJob] = useState<{ id: string; status: string; phase?: string; progress?: number; detail?: string; startedAt: number } | null>(null);
  const [tab, setTab] = useState<"notes" | "ai">("ai");
  const [editing, setEditing] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const [live, setLive] = useState<Live | null>(null);
  const aiRequest = useRef<string | null>(null);
  const previewToken = useRef(0);
  const [aiHistory, setAiHistory] = useState<ChatMessage[]>([]);
  const [aiProvider, setAiProvider] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [contextAnchor, setContextAnchor] = useState<{ x: number; y: number } | null>(null);
  const contextButton = useRef<HTMLButtonElement>(null);
  const [showTranslateMenu, setShowTranslateMenu] = useState(false);
  // UX-BUG-01: always offer “current page / custom range / full text”, even
  // before any translated version exists.
  const [translateRange, setTranslateRange] = useState("");
  const [translateRangeOpen, setTranslateRangeOpen] = useState(false);
  const [translateRangeError, setTranslateRangeError] = useState("");
  // UX-BUG-02: single-shot marquee by default; double-tap locks it for figures.
  const [areaLocked, setAreaLocked] = useState(false);
  const areaTap = useRef(0);
  // UX-BUG-03: in-place vocabulary/translation bubble (never hijacks the AI tab
  // or writes ephemeral look-ups into the persistent chat history).
  const [quickResult, setQuickResult] = useState<{
    kind: "translate" | "explain" | "claim"; quote: string; answer: string;
    loading: boolean; error?: string; x: number; y: number; imageDataUrl?: string;
    sources?: Source[];
    reasoning?: string;
    /** Viewport rect of the selection: the bubble is fitted around it (G3). */
    anchorRect?: AnchorRect;
    /** FEAT-AI-05: three-state verdict of 「核查原文依据」. */
    verdict?: ClaimVerdict;
    /** WIDE-16: the request that owns this bubble so late replies are ignored. */
    requestId?: string;
  } | null>(null);
  const quickRequest = useRef<string | null>(null);
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  // Sioyek-style internal-link preview + a pinned corner portal.
  const [preview, setPreview] = useState<{ page: number; fraction: number; src: string; loading: boolean; x: number; y: number; side: "source" | "translated" } | null>(null);
  const [pinned, setPinned] = useState<{ page: number; fraction: number; src: string; x: number; y: number; side: "source" | "translated" } | null>(null);
  const pinDrag = useRef<{ dx: number; dy: number } | null>(null);
  // Resizable dual-pane split.
  const [splitRatio, setSplitRatio] = useState(() => {
    try { const saved = Number(localStorage.getItem("moonlight-reader-split")); return saved >= 0.28 && saved <= 0.72 ? saved : 0.5; } catch { return 0.5; }
  });
  const splitDrag = useRef<{ left: number; width: number } | null>(null);
  // Resizable source / translation split inside the 选段翻译 panel.
  const [selectionSourceRatio, setSelectionSourceRatio] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem("moonlight-selection-translation-split");
      if (!raw) return null;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0.15 && value <= 0.78 ? value : null;
    } catch { return null; }
  });
  const [selectionSplitDragging, setSelectionSplitDragging] = useState(false);
  const selectionSplitRef = useRef<HTMLDivElement | null>(null);
  const selectionSplitDrag = useRef<{ top: number; height: number } | null>(null);
  const [cachedDigest, setDigest] = useState<Paper["digest"]>(null);
  const digest = cachedDigest && (!cachedDigest.version_id || cachedDigest.version_id === source?.versionId) ? cachedDigest : null;
  const [digestBusy, setDigestBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());
  // UX-BUG-04: the notes tab is a live Markdown editor with 600 ms autosave.
  const draftStorageKey = `moonlight-note-draft:${paper.id}`;
  const [recoverableDrafts, setRecoverableDrafts] = useState<RecoverableDraft[]>([]);
  const noteReviewRequired = useRef(false);
  const recoveredDraft = useRef<RecoverableDraft | null>(null);
  const [noteConflict, setNoteConflict] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState(paper.notes || "");
  const noteDraftRef = useRef(noteDraft); noteDraftRef.current = noteDraft;
  const savedNote = useRef(paper.notes || "");
  const noteTimer = useRef<ReturnType<typeof setTimeout>>();
  /** NOTE-01: revision this editor last loaded/saved (`papers.updated_at`). */
  const noteRevision = useRef(Number(paper.updated_at) || 0);
  /** Serialises autosaves so a slow older request can never land after a newer one. */
  const noteSaveChain = useRef<Promise<unknown>>(Promise.resolve());
  const noteArea = useRef<HTMLTextAreaElement>(null);
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [notePreview, setNotePreview] = useState(false);
  const [colorFilter, setColorFilter] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState<{ id: string; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageInput, setPageInput] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [sideWidth, setSideWidth] = useState(() => {
    try { const saved = Number(localStorage.getItem("moonlight-reader-side-width")); return saved >= 280 && saved <= 560 ? saved : 360; } catch { return 360; }
  });
  const sideWidthRef = useRef(sideWidth); sideWidthRef.current = sideWidth;
  const [sideOpen, setSideOpen] = useState(true);
  const [sideView, setSideView] = useState<"workspace" | "translation" | "bibliography">("workspace");
  const sideViewRef = useRef<"workspace" | "translation" | "bibliography">("workspace");
  sideViewRef.current = sideView;
  const previousSideViewRef = useRef<"workspace" | "translation">("workspace");
  const openBibliographyView = () => {
    if (sideViewRef.current !== "bibliography") {
      previousSideViewRef.current = sideViewRef.current === "translation" ? "translation" : "workspace";
    }
    setSideView("bibliography");
    setSideOpen(true);
  };
  const [navTab, setNavTab] = useState<"outline" | "pages" | "figures" | "annotations" | null>(null);
  /** First-run guidance banner when a credential / BabelDOC error is actionable. */
  const [settingsHint, setSettingsHint] = useState<{ message: string; tab: "translation" | "ai" } | null>(null);
  const noteSettingsHint = (message: string, task?: "translation") => {
    if (!onOpenSettings) return;
    const tab = settingsTabForError(message);
    if (tab) setSettingsHint({ message, tab: task ?? tab });
  };
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const [findQuery, setFindQuery] = useState("");
  const [findPreferredPage, setFindPreferredPage] = useState<number>();
  const [findJump, setFindJump] = useState(0);
  findOpenRef.current = findOpen;
  toolRef.current = tool;
  navTabRef.current = navTab;
  const navigation = useMemo(() => ({ page: initialPage, query: initialSearch, versionId: initialVersionId }),
    [initialPage, initialSearch, initialVersionId, jumpId]);
  const handledNavigation = useRef<typeof navigation>();
  const dragging = useRef(false);
  /** Bottom-sheet drag: pulling the grip switches between half and full height. */
  const sheetDrag = useRef<{ y0: number } | null>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const historyBack = useRef<{ page: number; fraction: number }[]>([]);
  const historyForward = useRef<{ page: number; fraction: number }[]>([]);
  const [historyTick, setHistoryTick] = useState(0);

  useEffect(() => { previewToken.current++; setContextPreview(null); }, [source?.versionId, page, scope, includeHistory, aiQuestion, textRevision]);

  const composerQuestionWithQuote = (raw: string): { question: string; usedSelection: Selection | null } => {
    const trimmed = raw.trim();
    const activeSelection = selectionRef.current ?? selection;
    if (!trimmed || !activeSelection) return { question: raw, usedSelection: null };
    const quote = (combinedSelectionRef.current?.parts?.join("\n") ?? activeSelection.quote ?? "").trim();
    if (!quote || trimmed.includes(quote)) return { question: raw, usedSelection: null };
    const sourcePageOne = activeSelection.side === "translated"
      ? sourcePageForTranslated(pageMapRef.current, activeSelection.page - 1) + 1
      : activeSelection.page;
    return {
      question: `关于以下选段（第 ${sourcePageOne} 页）：\n“${quote}”\n\n问题：${trimmed}`,
      usedSelection: activeSelection,
    };
  };

  const previewContext = async () => {
    const token = ++previewToken.current;
    const { question: previewQuestion, usedSelection } = composerQuestionWithQuote(aiQuestion);
    const previewPage = scope === "page"
      ? usedSelection
        ? (usedSelection.side === "translated" ? sourcePageForTranslated(pageMapRef.current, usedSelection.page - 1) : usedSelection.page - 1)
        : page - 1
      : undefined;
    try {
      const result = await api.aiAction("preview", { paper_id: paper.id, version_id: source?.versionId, question: previewQuestion, kind: "ask", scope, page: previewPage, include_history: includeHistory });
      if (token === previewToken.current) setContextPreview(result as typeof contextPreview);
    } catch (e) {
      if (token === previewToken.current) setAiError(humanizeAiError(e));
    }
  };

  useEffect(() => {
    const refresh = () => setRecoverableDrafts(listNoteDrafts(draftStorageKey));
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key === draftStorageKey || event.key.startsWith(draftKey(draftStorageKey, ""))) refresh();
    };
    refresh();
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [draftStorageKey]);
  useEffect(() => {
    const current = paper.notes || "";
    const recovered = readNoteDraft(draftStorageKey);
    const draft = recovered && recovered.text !== current ? recovered : null;
    noteReviewRequired.current = !!draft?.review;
    recoveredDraft.current = null;
    if (recovered && !draft) writeNoteDraft(draftStorageKey, current, current);
    noteDraftRef.current = draft?.text ?? current;
    setNoteDraft(noteDraftRef.current);
    savedNote.current = draft?.base ?? current;
    noteRevision.current = Number(paper.updated_at) || 0;
    setNoteConflict(draft && (draft.review || draft.base !== current) ? current : null);
    setNoteState(draft && draft.base !== current ? "error" : "idle");
    if (draft && !draft.review && draft.base === current) {
      noteTimer.current = setTimeout(() => { void flushNoteDraft(); }, 600);
    }
  }, [paper.id]);
  useEffect(() => {
    const incoming = paper.notes || "";
    if (noteDraftRef.current === savedNote.current || noteDraftRef.current === incoming) {
      if (incoming !== savedNote.current) {
        setNoteDraft(incoming);
        noteDraftRef.current = incoming;
        savedNote.current = incoming;
        writeNoteDraft(draftStorageKey, incoming, incoming);
        setNoteState("idle");
      }
      noteReviewRequired.current = false;
      recoveredDraft.current = null;
      setNoteConflict(null);
    } else if (noteReviewRequired.current || incoming !== savedNote.current) {
      setNoteConflict(incoming);
      setNoteState("error");
    }
    if (Number.isFinite(Number(paper.updated_at))) noteRevision.current = Number(paper.updated_at);
  }, [paper.notes, paper.id, paper.updated_at]);
  useEffect(() => () => { void flushNoteDraft(); }, [paper.id]);

  useEffect(() => {
    let alive = true;
    api.aiHistory(paper.id).then((rows) => { if (alive) setAiHistory(rows); }).catch(() => undefined);
    api.aiPreferences().then((state) => {
      if (!alive) return;
      setAiProvider(state.provider);
      // Batch G6: the input-bar pills follow the saved preferences but never
      // crash on an older backend that does not return them yet.
      const prefs = state as typeof state & { chat_thinking?: boolean; chatThinking?: boolean; model?: string; chat_model?: string };
      const thinking = typeof prefs.chat_thinking === "boolean" ? prefs.chat_thinking
        : typeof prefs.chatThinking === "boolean" ? prefs.chatThinking : undefined;
      if (thinking !== undefined) setChatThinking(thinking);
      if (typeof prefs.model === "string" && prefs.model) setCodexModel(prefs.model);
      setChatModel(typeof prefs.chat_model === "string" ? prefs.chat_model : "");
    }).catch(() => undefined);
    const off = api.onEvent((msg) => {
      if ((msg.event as string) === "ai_delta" && "request_id" in msg && "answer" in msg) {
        const answer = String(msg.answer);
        // Batch G6: reasoning streams next to the answer (`chats.reasoning`).
        const rawReasoning = "reasoning" in msg ? (msg as { reasoning?: unknown }).reasoning : undefined;
        const reasoning = rawReasoning === undefined || rawReasoning === null ? undefined : String(rawReasoning);
        if (msg.request_id === aiRequest.current) setLive((current) => current ? { ...current, answer, ...(reasoning !== undefined ? { reasoning } : {}) } : current);
        // The quick look-up bubble streams too, without touching `live`.
        if (msg.request_id === quickRequest.current) setQuickResult((current) => current ? { ...current, answer, reasoning: reasoning ?? current.reasoning } : current);
      }
    });
    return () => { alive = false; off(); if (aiRequest.current) void api.aiAction("cancel", { request_id: aiRequest.current }).catch(() => undefined); if (quickRequest.current) void api.aiAction("cancel", { request_id: quickRequest.current }).catch(() => undefined); };
  }, [paper.id]);

  // Batch G8: the composer's model pill reads the saved presets (never a key).
  useEffect(() => {
    let alive = true;
    const loadPresets = () => {
      void Promise.resolve(api.translationAction?.("status"))
        .then((state) => {
          if (!alive || !state || typeof state !== "object") return;
          const view = state as { presets?: PresetSummary[]; qa_preset_id?: string };
          if (Array.isArray(view.presets)) setModelPresets(view.presets.filter((preset) => preset && typeof preset.id === "string"));
          if (typeof view.qa_preset_id === "string" && view.qa_preset_id) setQaPresetId(view.qa_preset_id);
        })
        .catch(() => undefined);
    };
    if (sideOpen) loadPresets();
    const onFocus = () => { if (sideOpen) loadPresets(); };
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, [sideOpen, active]);
  const chooseQaPreset = (presetId: string) => {
    const previous = qaPresetId;
    setAiProvider("api");
    setQaPresetId(presetId);
    void Promise.resolve(api.aiAction?.("configure", { provider: "api", model: "" })).catch(() => undefined);
    void Promise.resolve(api.translationAction?.("setRolePreset", { role: "qa", preset_id: presetId }))
      .then((result) => {
        const state = result as { qa_preset_id?: string; error?: string; ok?: boolean } | null;
        if (state && state.ok === false) throw new Error(state.error || "切换模型失败");
        if (state && typeof state.qa_preset_id === "string") setQaPresetId(state.qa_preset_id);
        onToast("已切换 AI 问答模型");
      })
      .catch((error) => { setQaPresetId(previous); onToast(`切换模型失败：${cleanIpcError(error, "切换模型失败")}`); });
  };
  const chooseCodex = () => {
    const previous = aiProvider;
    setAiProvider("codex");
    void api.aiAction("configure", { provider: "codex", model: codexModel || "" })
      .then(() => { onToast("已切换 AI 问答到 Codex 账号额度"); })
      .catch((error) => { setAiProvider(previous); onToast(`切换问答模型失败：${cleanIpcError(error, "切换失败")}`); });
  };

  const refreshAiHistory = () => api.aiHistory(paper.id).then(setAiHistory).catch(() => undefined);
  const clearChat = async () => {
    const ok = await askConfirm({
      title: "清空本篇论文的全部 AI 对话记录？",
      description: "对话历史与思考过程将被删除，已归档的笔记和批注不受影响。",
      confirmLabel: "清空对话",
      danger: true,
    });
    if (!ok) return;
    try { await api.aiClear(paper.id); setAiHistory([]); setLive(null); onToast("本篇对话已清空"); }
    catch (e) { setAiError(cleanIpcError(e, "清空对话失败")); }
  };
  const deleteExchange = async (chatId: string) => {
    try { await api.aiDelete(chatId); await refreshAiHistory(); }
    catch (e) { setAiError(cleanIpcError(e, "删除对话失败")); }
  };
  const reloadAnnotations = async () => { const rows = await api.annotations(paper.id); setAnnotations(rows); return rows; };
  const saveComment = async (id: string, text: string) => {
    try { await api.updateAnnotation(id, { comment: text }); await reloadAnnotations(); setEditingComment(null); onToast("批注已保存"); }
    catch (e) { onToast(`保存批注失败：${cleanIpcError(e, "保存批注失败")}`); }
  };
  const removeAnnotation = async (annotation: Annotation) => {
    const page = (annotation.source_page ?? annotation.page) + 1;
    const excerpt = annotation.quote.trim().replace(/\s+/g, " ").slice(0, 60);
    const ok = await askConfirm({
      title: "删除这条批注？",
      description: `第 ${page} 页的批注${excerpt ? `“${excerpt}${annotation.quote.length > 60 ? "…" : ""}”` : ""}${annotation.comment ? "及其评论" : ""}将被永久删除，无法恢复。`,
      confirmLabel: "删除批注",
      cancelLabel: "保留",
      danger: true,
    });
    if (!ok) return false;
    try {
      await api.deleteAnnotation(annotation.id);
      await reloadAnnotations();
      setActiveAnnotation(null);
      if (editingComment?.id === annotation.id) setEditingComment(null);
      onToast("批注已删除");
      return true;
    } catch (e) {
      onToast(`删除批注失败：${cleanIpcError(e, "删除批注失败")}`);
      return false;
    }
  };
  const exportReadingNotes = async () => {
    const lines: string[] = [
      `# ${paper.title}`, "",
      `- 作者：${paper.authors || "—"}`,
      `- 年份：${paper.year || "—"}`,
      `- 期刊 / 会议：${paper.venue || "—"}`,
      ...(paper.doi ? [`- DOI：${paper.doi}`] : []),
      "", "## 整篇阅读笔记", "", noteDraft.trim() || "_（暂无笔记）_", "", "## 高亮与批注", "",
    ];
    for (const color of HIGHLIGHT_COLORS) {
      const rows = annotations.filter((annotation) => annotation.color === color.key).sort((a, b) => (a.source_page ?? a.page) - (b.source_page ?? b.page));
      if (!rows.length) continue;
      lines.push(`### ${color.label}`, "");
      for (const annotation of rows) {
        lines.push(`- **p.${(annotation.source_page ?? annotation.page) + 1}** “${annotation.quote.replace(/\s*\n\s*/g, " ").slice(0, 500)}”`);
        if (annotation.comment.trim()) lines.push(`  - ${annotation.comment.replace(/\n/g, "\n  - ")}`);
      }
      lines.push("");
    }
    try {
      const result = await api.saveText(`${paper.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60)}-精读笔记.md`, lines.join("\n"));
      if (result.saved) onToast("精读笔记已导出");
    } catch (e) { onToast(`导出失败：${cleanIpcError(e, "导出失败")}`); }
  };

  const sourceApi = useRef<PaneApi | null>(null);
  const pendingSourceBbox = useRef<number[] | undefined>();
  const transApi = useRef<PaneApi | null>(null);
  const activePane = useRef<"source" | "translated">(searchOnTranslatedSide || mode === "translated" ? "translated" : "source");
  // A freshly mounted pane has no measured width yet; bumping the tick re-runs
  // the debounced fit-width measurement (Batch G3 · C04).
  const registerSource = useCallback((pane: PaneApi | null) => {
    sourceApi.current = pane;
    if (!pane) return;
    setPaneReadyTick((tick) => tick + 1);
    const { page, fraction } = positionRef.current;
    const bbox = pendingSourceBbox.current;
    pendingSourceBbox.current = undefined;
    if (bbox) pane.goTo(page, fraction, bbox);
    else pane.goTo(page, fraction);
  }, []);
  const registerTranslated = useCallback((pane: PaneApi | null) => {
    transApi.current = pane;
    if (!pane) return;
    setPaneReadyTick((tick) => tick + 1);
    // Partial translations have fewer pages: never clamp the source page onto
    // the wrong translated page; fall back to the first translated page.
    const { page, fraction } = positionRef.current;
    const coverage = translatedPagesRef.current;
    const target = coverage && !coverage.has(page) ? coverage.values().next().value : page;
    pane.goTo(translatedPageNumber(pageMapRef.current, target ?? 1) ?? 1, fraction);
  }, []);
  const toTranslatedPage = (sourcePageOne: number) =>
    translatedPagesRef.current && !translatedPagesRef.current.has(sourcePageOne)
      ? null : translatedPageNumber(pageMapRef.current, sourcePageOne);
  const goToTranslated = (sourcePageOne: number, fraction = 0, bbox?: number[]) => {
    const target = toTranslatedPage(sourcePageOne);
    if (target != null) {
      if (bbox) transApi.current?.goTo(target, fraction, bbox);
      else transApi.current?.goTo(target, fraction);
    }
    return target;
  };
  const goToPane = (side: "source" | "translated", sourcePageOne: number, fraction = 0, bbox?: number[]) => {
    if (side === "translated") goToTranslated(sourcePageOne, fraction, bbox);
    else sourceApi.current?.goTo(sourcePageOne, fraction, bbox);
  };
  // Cross-device reading position (Schema v3). Writes are debounced because a
  // scroll emits a position per animation frame; `set_reading_position` never
  // touches `papers.updated_at`, so this cannot reorder the library.
  const persistPosition = () => {
    clearTimeout(persistTimer.current);
    const versionId = positionSource.current;
    if (!dirtyPosition.current || !versionId) return;
    dirtyPosition.current = false;
    const { page, fraction } = positionRef.current;
    const targetMode = modeRef.current;
    attachmentPositions.current.set(versionId, { page, fraction, mode: targetMode });
    return api.setReadingPosition?.(paper.id, Math.max(0, page - 1), Math.max(0, Math.min(1, fraction)), targetMode, versionId)?.catch(() => undefined);
  };
  const clampPage = (value: number) => {
    const total = source?.pages && source.pages > 0 ? source.pages : 0;
    const numeric = Number.isFinite(value) ? Math.trunc(value) : 1;
    if (total > 0) return Math.max(1, Math.min(total, numeric));
    return Math.max(1, numeric);
  };
  const remember = (p: number, fraction: number, versionId = positionSource.current) => {
    const nextPage = clampPage(p);
    positionSource.current = versionId;
    positionRef.current = { page: nextPage, fraction };
    setPage(nextPage);
    clearTimeout(persistTimer.current);
    dirtyPosition.current = true;
    persistTimer.current = setTimeout(persistPosition, 250);
  };
  const navigate = (p: number, fraction = 0) => {
    remember(p, fraction);
    sourceApi.current?.goTo(p, fraction);
    goToTranslated(p, fraction);
  };
  const pushHistory = () => {
    historyBack.current.push({ ...positionRef.current });
    if (historyBack.current.length > 80) historyBack.current.shift();
    historyForward.current = [];
    setHistoryTick((tick) => tick + 1);
  };
  const jumpTo = (p: number, fraction = 0, bbox?: number[], record = true) => {
    const targetPage = clampPage(p);
    if (record) pushHistory();
    remember(targetPage, fraction);
    sourceApi.current?.goTo(targetPage, fraction, bbox);
    goToTranslated(targetPage, fraction);
  };
  const goBack = () => {
    const previous = historyBack.current.pop();
    if (!previous) return;
    historyForward.current.push({ ...positionRef.current });
    remember(previous.page, previous.fraction);
    sourceApi.current?.goTo(previous.page, previous.fraction);
    goToTranslated(previous.page, previous.fraction);
    setHistoryTick((tick) => tick + 1);
  };
  const goForward = () => {
    const next = historyForward.current.pop();
    if (!next) return;
    historyBack.current.push({ ...positionRef.current });
    remember(next.page, next.fraction);
    sourceApi.current?.goTo(next.page, next.fraction);
    goToTranslated(next.page, next.fraction);
    setHistoryTick((tick) => tick + 1);
  };
  // Deep links (search hit / task centre): scroll to the page and, when a query
  // was supplied, open the find bar prefilled so the phrase is highlighted.
  useEffect(() => {
    if (!active || handledNavigation.current === navigation || !navigation.page || !source) return;
    if (source.versionId !== initialSourceId) return;
    if (initialVersionIsTranslated && translatedVersion?.id !== navigation.versionId) {
      setTranslatedVersionId(navigation.versionId);
      return;
    }
    const useTranslation = searchOnTranslatedSide && !!translatedVersion;
    if (useTranslation && !translated) {
      setMode((current) => current === "source" ? "dual" : current);
      chooseActive("translated");
      return;
    }
    handledNavigation.current = navigation;
    const targetPage = Math.max(1, Math.min(source.pages, navigation.page));
    if (useTranslation) {
      setMode((current) => current === "source" ? "dual" : current);
      chooseActive("translated");
    } else if (navigation.query || initialVersion?.kind === "source") {
      setMode((current) => current === "translated" ? "source" : current);
      chooseActive("source");
    }
    jumpTo(targetPage, 0, undefined, false);
    if (navigation.query) {
      setFindSide(useTranslation ? "translated" : "source");
      setFindQuery(navigation.query);
      setFindPreferredPage(targetPage);
      setFindJump((value) => value + 1);
    }
    setFindOpen(!!navigation.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, navigation, initialSourceId, source?.versionId, translatedVersion?.id, translated?.versionId]);
  pageMapRef.current = translated ? translatedVersion?.page_map ?? null : null;
  const translatedPageMissing = mode !== "source" && !!translated && toTranslatedPage(page) == null;
  useEffect(() => {
    if (source && !translatedVersion) {
      setMode("source");
      chooseActive("source");
    }
  }, [source?.versionId, translatedVersion?.id]);
  const loadOcr = useCallback(async (pageNumber: number) => source ? (await api.blocks(paper.id, source.versionId, pageNumber)).filter((block) => block.kind === "ocr") : [], [paper.id, source?.versionId]);
  // READ-04: the translated pane needs its own OCR loader, otherwise Ctrl+F on
  // a translated scan reports no hits even though the OCR text layer is drawn.
  const loadTranslatedOcr = useCallback(async (pageNumber: number) => translated ? (await api.blocks(paper.id, translated.versionId, sourcePageForTranslated(pageMapRef.current, pageNumber))).filter((block) => block.kind === "ocr") : [], [paper.id, translated?.versionId]);
  const isAmbiguousLegacyAnnotation = (annotation: Annotation) => !annotation.version_id && (
    (annotation.version_kind === "source" && sourceVersions.length > 1)
    || (annotation.version_kind === "translated" && translatedVersions.length > 1)
  );
  const sourceAnnotations = useMemo(() => annotations.filter((annotation) => annotation.version_kind === "source" && !isAmbiguousLegacyAnnotation(annotation) && (!annotation.version_id || annotation.version_id === source?.versionId)), [annotations, source?.versionId, sourceVersions.length, translatedVersions.length]);
  const translatedAnnotations = useMemo(() => annotationsOnTranslatedPages(
    annotations.filter((annotation) => annotation.version_kind === "translated" && !isAmbiguousLegacyAnnotation(annotation) && (!annotation.version_id || annotation.version_id === translated?.versionId)),
    translatedVersion?.page_map,
  ), [annotations, translated?.versionId, translatedVersion?.page_map, sourceVersions.length, translatedVersions.length]);  const visibleAnnotations = useMemo(() => {
    const query = annotationQuery.trim().toLowerCase();
    return annotations.filter((annotation) => {
      if (colorFilter && annotation.color !== colorFilter) return false;
      if (query && !String(annotation.quote || "").toLowerCase().includes(query) && !String(annotation.comment || "").toLowerCase().includes(query)) return false;
      return true;
    });
  }, [annotations, colorFilter, annotationQuery]);


  const loadBlocks = useCallback(async (versionId: string, pageNumber: number): Promise<Block[]> => {
    const key = `${versionId}:${pageNumber}:${textRevision}:${translatedBlockRevision}`;
    const cached = blockCache.current.get(key);
    if (cached) return cached;
    try {
      const rows = await api.blocks(paper.id, versionId, pageNumber);
      blockCache.current.set(key, rows);
      return rows;
    } catch { return []; }
  }, [paper.id, textRevision, translatedBlockRevision]);

  useEffect(() => {
    let alive = true;
    setAligned(null);
    if (mode !== "dual" || !source || !translated) { setPageBlocks(null); return; }
    const pageIndex = page - 1;
    if (toTranslatedPage(page) == null) { setPageBlocks(null); return; }
    void Promise.all([loadBlocks(source.versionId, pageIndex), loadBlocks(translated.versionId, pageIndex)]).then(([sourceBlocks, translatedBlocks]) => {
      if (alive) setPageBlocks({ page, source: sourceBlocks, translated: translatedBlocks });
    });
    return () => { alive = false; };
  }, [mode, page, source?.versionId, translated?.versionId, loadBlocks, translatedBlockRevision]);

  const syncScroll = (side: "source" | "translated", p: number, fraction: number) => {
    if (source?.versionId !== positionSource.current) return;
    // A translated pane reports subset pages; the reader cursor is always the
    // 0-based SOURCE page (annotations/history/database all use that space).
    const sourcePage = side === "translated" ? sourcePageForTranslated(pageMapRef.current, p - 1) + 1 : p;
    remember(sourcePage, fraction);
    // Batch G6 · C08: the 同步滚动 lock lets either column be explored alone.
    if (!syncLock || mode !== "dual") return;
    const token = ++scrollToken.current;
    void (async () => {
      const pageIndex = sourcePage - 1;
      const translatedPage = toTranslatedPage(sourcePage);
      const [sourceRows, translatedRows] = await Promise.all([
        source ? loadBlocks(source.versionId, pageIndex) : Promise.resolve([]),
        translated && translatedPage != null ? loadBlocks(translated.versionId, pageIndex) : Promise.resolve([]),
      ]);
      if (token !== scrollToken.current) return;
      const other: "source" | "translated" = side === "source" ? "translated" : "source";
      const fromRows = side === "source" ? sourceRows : translatedRows;
      const toRows = side === "source" ? translatedRows : sourceRows;
      const fromPanePage = side === "translated" ? p : sourcePage;
      const toPanePage = other === "translated" ? (toTranslatedPage(sourcePage) ?? 1) : sourcePage;
      if (!source || !translated || fromRows.length === 0 || toRows.length === 0) { goToPane(other, sourcePage, fraction); return; }
      const fromApi = side === "source" ? sourceApi.current : transApi.current;
      const toApi = side === "source" ? transApi.current : sourceApi.current;
      if (!fromApi || !toApi) return;
      const fromSize = fromApi.pageSize?.(fromPanePage) ?? { w: 612, h: 792 };
      const toSize = toApi.pageSize?.(toPanePage) ?? { w: 612, h: 792 };
      const fromBlock = nearestBlock(fromRows, fraction * fromSize.h);
      if (!fromBlock) { goToPane(other, sourcePage, fraction); return; }
      // Pick the counterpart by paragraph centre, but position it by the same
      // relative point inside the paragraph (BUG-03: no half-paragraph drift).
      const center = (fromBlock.bbox[1] + fromBlock.bbox[3]) / 2 / fromSize.h;
      const sourceX = normalizedXRange(fromBlock.bbox, fromSize.w);
      const target = nearestBlock(toRows, center * toSize.h, sourceX, toSize.w);
      const targetFraction = target
        ? interpolatedTargetFraction(fraction * fromSize.h, fromBlock.bbox, target.bbox, toSize.h)
        : fraction;
      goToPane(other, sourcePage, Math.abs(targetFraction - fraction) > 0.35 ? fraction : targetFraction);
    })();
  };

  const alignPoint = (side: "source" | "translated", point: { page: number; x: number; y: number } | null, kind: "hover" | "click") => {
    if (!point) { if (kind === "hover") setAligned(null); return; }
    const sourcePage = side === "translated" ? sourcePageForTranslated(pageMapRef.current, point.page - 1) + 1 : point.page;
    if (!pageBlocks || pageBlocks.page !== sourcePage) { setAligned(null); return; }
    const fromRows = side === "source" ? pageBlocks.source : pageBlocks.translated;
    const toRows = side === "source" ? pageBlocks.translated : pageBlocks.source;
    const other: "source" | "translated" = side === "source" ? "translated" : "source";
    const fromPanePage = point.page;
    const toPanePage = other === "translated" ? (toTranslatedPage(sourcePage) ?? 1) : sourcePage;
    const fromApi = side === "source" ? sourceApi.current : transApi.current;
    const toApi = side === "source" ? transApi.current : sourceApi.current;
    const block = blockAt(fromRows, point.x, point.y);
    if (!block) { setAligned(null); return; }
    const fromSize = fromApi?.pageSize?.(fromPanePage) ?? { w: 612, h: 792 };
    const toSize = toApi?.pageSize?.(toPanePage) ?? { w: 612, h: 792 };
    const center = (block.bbox[1] + block.bbox[3]) / 2 / fromSize.h;
    const sourceX = normalizedXRange(block.bbox, fromSize.w);
    const target = nearestBlock(toRows, center * toSize.h, sourceX, toSize.w);
    const targetCenter = target ? (target.bbox[1] + target.bbox[3]) / 2 / toSize.h : undefined;
    const reliable = targetCenter !== undefined && Math.abs(targetCenter - center) <= 0.25;
    const next = side === "source"
      ? { page: sourcePage, source: block.bbox, translated: reliable ? target?.bbox : undefined }
      : { page: sourcePage, translated: block.bbox, source: reliable ? target?.bbox : undefined };
    setAligned((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  };

  useEffect(() => {
    if (!error && source && source.versionId === initialSourceId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const request = ++sourceRequest.current;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const targetId = initialSourceId;
        const target = sourceVersions.find((version) => version.id === targetId);
        const bytes = target && target.available !== false ? await api.pdf(paper.id, "source", target.id) : null;
        if (cancelled || request !== sourceRequest.current) return;
        if (bytes && positionSource.current !== bytes.versionId) {
          persistPosition();
          positionSource.current = bytes.versionId;
          positionRef.current = initialPosition;
          setPage(initialPosition.page);
          historyBack.current = [];
          historyForward.current = [];
        }
        setSource(bytes);
        setNativeText({});
      } catch (e) {
        if (!cancelled && request === sourceRequest.current) setError(cleanIpcError(e, "打开 PDF 失败"));
      } finally {
        if (!cancelled && request === sourceRequest.current) setLoading(false);
      }
    })();
    return () => { cancelled = true; sourceRequest.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.id, initialSourceId, navigation, sourceRetry]);

  useEffect(() => {
    let active = true;
    void Promise.all([api.annotations(paper.id), api.zoteroFiles(paper.id).catch(() => [])]).then(([rows, items]) => { if (active) { setAnnotations(rows); setFiles(items); } }).catch(() => undefined);
    return () => { active = false; };
  }, [paper]);
  useEffect(() => {
    let active = true;
    setTranslationError("");
    if (!translatedVersion || !source) { setTranslated(null); return; }
    void api.pdf(paper.id, "translated", translatedVersion.id).then((bytes) => {
      if (active) {
        setTranslated(bytes);
        setMode((current) => (restoredMode.current || current !== "source") ? current : "dual");
      }
    }).catch((error) => { if (active) setTranslationError(cleanIpcError(error, "打开译文失败")); });
    return () => { active = false; };
  }, [paper.id, source?.versionId, translatedVersion?.id, translationRetry]);

  const chooseSource = async (versionId: string, targetPage?: number, fraction?: number, bbox?: number[], keepDual = false) => {
    const request = ++sourceRequest.current;
    try {
      const bytes = await api.pdf(paper.id, "source", versionId);
      if (request !== sourceRequest.current) return false;
      persistPosition();
      const saved = attachmentPositions.current.get(versionId) ?? savedReadingPosition(paper, versionId, primarySourceId);
      const hasTranslation = translatedVersions.some((item) => (item.source_version_id || sourceVersions[0]?.id) === versionId);
      const nextMode = keepDual ? "dual" : targetPage == null && hasTranslation ? saved.mode ?? "source" : "source";
      remember(Math.min(bytes.pages || 1, targetPage ?? saved.page), fraction ?? (targetPage == null ? saved.fraction : 0), versionId);
      restoredMode.current = nextMode;
      historyBack.current = [];
      historyForward.current = [];
      setHistoryTick((tick) => tick + 1);
      pendingSourceBbox.current = bbox;
      setSource(bytes); setMode(nextMode); chooseActive(nextMode === "translated" ? "translated" : "source"); setSelection(null); setNativeText({}); setError(null); setLoading(false); setShowTranslateMenu(false);
      return true;
    } catch (e) {
      if (request === sourceRequest.current) {
        const message = cleanIpcError(e, "打开附件失败");
        setLoading(false);
        onToast(`打开附件失败：${message}`);
        noteSettingsHint(message);
      }
    }
  };

  // Switching the active pane in dual mode must not wipe Ctrl+F hits; only a
  // version change (or closing FindBar, handled there) invalidates matches.
  useEffect(() => { setFindMatches([]); setFindIndex(0); }, [source?.versionId, translated?.versionId]);
  useEffect(() => { setPageInput(String(page)); }, [page]);
  // Batch G3 · C04: the indexing capsule is no longer a permanent header fixture
  // (a healthy PDF used to sit there with “已索引 12/12”). It only appears for a
  // scan page (no native text layer) or when the reader opens it from ⋯ 更多.
  useEffect(() => { setParsePillPinned(!!showIndex); }, [source?.versionId, showIndex]);
  /** 0-based page index, matching PdfPane#onNativeText. */
  const currentPageHasText = nativeText[page - 1];
  useEffect(() => { if (currentPageHasText === false) setParsePillPinned(true); }, [currentPageHasText]);
  useEffect(() => () => {
    // Leaving the reader flushes the debounce so a quick page turn still lands
    // in the database, and drops the legacy localStorage copy for good.
    persistPosition();
  }, [paper.id]);

  useEffect(() => {
    const handleJob = (event: JobEvent) => {
      if (!job || event.jobId !== job.id) {
        if (["completed", "failed", "cancelled"].includes(event.status ?? "")) {
          const finished = finishedJobs.current;
          finished.set(event.jobId, event);
          const oldest = finished.keys().next().value;
          if (finished.size > 32 && oldest !== undefined) finished.delete(oldest);
        }
        return;
      }
      finishedJobs.current.delete(event.jobId);
      if (event.status || event.phase || event.progress != null || event.detail) setJob((current) => current ? {
        ...current,
        status: event.status || current.status,
        phase: event.phase || current.phase,
        progress: event.progress != null ? event.progress : current.progress,
        detail: event.detail || current.detail,
      } : current);
      if (event.status === "completed") {
        onToast("译文已生成");
        setJob(null);
        void api.getPaper(paper.id).then((fresh) => {
          const version = fresh.versions.find((item) => item.id === event.outputVersionId) ?? fresh.versions
            .filter((item) => item.kind === "translated" && (item.source_version_id || primarySourceId) === (source?.versionId ?? initialSourceId))
            .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id))[0];
          if (version && (version.source_version_id || primarySourceId) === (source?.versionId ?? initialSourceId)) {
            setTranslatedVersionId(version.id);
            restoredMode.current = "dual";
            setMode("dual");
          }
          onChanged(fresh);
        }).catch(() => onToast("译文已生成，重新打开论文可查看"));
      } else if (event.status === "failed" || event.status === "cancelled") {
        onToast(event.error ? `翻译失败：${event.error}` : event.status === "cancelled" ? "翻译已取消" : "翻译失败");
        if (event.error) noteSettingsHint(event.error, "translation");
        setJob(null);
      }
    };
    const buffered = job && finishedJobs.current.get(job.id);
    if (buffered) handleJob(buffered);
    return api.onEvent((event) => { if ("jobId" in event) handleJob(event); });
  }, [job, onChanged, onToast, paper.id, source?.versionId, initialSourceId, primarySourceId]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragging.current) return;
      setSideWidth(Math.min(560, Math.max(280, window.innerWidth - event.clientX)));
    };
    const up = () => {
      if (!dragging.current) return;
      dragging.current = false;
      try { localStorage.setItem("moonlight-reader-side-width", String(sideWidthRef.current)); } catch { /* ignore */ }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  // Bottom sheet (narrow layout): drag the grip up for full screen, down for half.
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const start = sheetDrag.current;
      if (!start) return;
      const delta = event.clientY - start.y0;
      if (Math.abs(delta) < 48) return;
      sheetDrag.current = null;
      setSheetFull(delta < 0);
    };
    const up = () => { sheetDrag.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);

  const chooseActive = (side: "source" | "translated") => { activePane.current = side; setActiveSide(side); };
  const beginSelectionTranslation = (selected: Selection, textOverride?: string) => {
    const text = normalizeSelectedText(textOverride ?? selected.quote);
    if (!text) return;
    const previous = selectionTranslationRef.current;
    if (previous?.requestId && previous.loading) {
      void api.aiAction("cancel", { request_id: previous.requestId }).catch(() => undefined);
    }
    setSideView("translation");
    setSideOpen(true);
    const requestId = newRequestId();
    const snapshot: Selection = { ...selected, quote: text };
    const nextState: SelectionTranslationState = {
      selection: snapshot, quote: text, loading: true, answer: "", error: "", attempted: true, requestId,
    };
    selectionTranslationRef.current = nextState;
    setSelectionTranslation(nextState);
    void api.translateText(text, requestId).then((result) => {
      setSelectionTranslation((current) => {
        if (!current || current.requestId !== requestId) return current;
        const answer = String(result?.text ?? "").trim();
        if (!answer) return { ...current, loading: false, answer: "", error: "未能翻译所选文字" };
        return { ...current, loading: false, answer, error: "" };
      });
    }).catch((error) => {
      setSelectionTranslation((current) => {
        if (!current || current.requestId !== requestId) return current;
        return { ...current, loading: false, answer: "", error: selectionTranslationError(error) };
      });
    });
  };
  const stopSelectionTranslation = () => {
    const current = selectionTranslationRef.current;
    if (current?.requestId && current.loading) void api.aiAction("cancel", { request_id: current.requestId }).catch(() => undefined);
    selectionTranslationRef.current = null;
    setSelectionTranslation(null);
    setSideView((current) => current === "translation" ? "workspace" : current);
  };
  const clearSelectionTranslation = () => {
    const current = selectionTranslationRef.current;
    if (current?.requestId && current.loading) void api.aiAction("cancel", { request_id: current.requestId }).catch(() => undefined);
    // Closing the side panel must also release the browser's native range.
    // Otherwise the next click on a citation can still look like an active
    // text selection and the PDF pane deliberately skips reference handling.
    try { window.getSelection()?.removeAllRanges(); } catch { /* selection may be unavailable in a webview */ }
    selectionTranslationRef.current = null;
    setSelectionTranslation(null);
    setSideView((current) => current === "translation" ? "workspace" : current);
    setSelection(null);
    selectionRef.current = null;
    combinedSelectionRef.current = null;
    setCombinedSelection(null);
    setAnnotating(false);
    setAnnotationDraft("");
    setAnnotationError("");
    setClipboardFallback(null);
    autoTranslatedSelectionKeyRef.current = "";
    lastSelectionIdentityRef.current = "";
  };
  const handleSelectionFromPane = (
    side: "source" | "translated",
    selected: Selection | null,
    options?: { append?: boolean; altHeld?: boolean },
  ) => {
    if (!selected) return;
    chooseActive(side);
    setActiveAnnotation(null);
    if (options?.append && options?.altHeld) {
      altSelectionActive.current = true;
      const part = normalizeSelectedText(selected.quote);
      const existing = combinedSelectionRef.current;
      const prior = existing ?? (selectionRef.current ? { ...selectionRef.current } : null);
      // The first Alt range seeds an append session. The native range itself
      // remains intact, while later Alt ranges are merged as separate parts,
      // matching Zotero's “add another passage” workflow.
      if (prior) {
        const baseParts = existing?.parts?.length ? existing.parts : [normalizeSelectedText(prior.quote)];
        const parts = [...baseParts, part];
        const extraSlices = [...(prior.extraSlices ?? [])];
        const existingSlice = extraSlices.findIndex((slice) => slice.page === selected.page);
        if (existingSlice >= 0) {
          extraSlices[existingSlice] = {
            page: selected.page,
            rects: [...extraSlices[existingSlice].rects, ...selected.rects],
          };
        } else {
          extraSlices.push({ page: selected.page, rects: selected.rects });
        }
        const combined: CombinedSelectionState = {
          ...prior,
          side: prior.side ?? side,
          quote: parts.join(" "),
          parts,
          copyText: parts.join("\n"),
          ...(extraSlices.length ? { extraSlices } : {}),
        };
        combinedSelectionRef.current = combined;
        setCombinedSelection(combined);
        return;
      }
      const combined: CombinedSelectionState = {
        ...selected, side, quote: part, parts: [part], copyText: part,
      };
      combinedSelectionRef.current = combined;
      setCombinedSelection(combined);
      return;
    }
    combinedSelectionRef.current = null;
    setCombinedSelection(null);
    const identity = selectionIdentity(selected);
    if (identity === lastSelectionIdentityRef.current && selectionTranslationRef.current) {
      selectionRef.current = selected;
      setSelection(selected);
      return;
    }
    lastSelectionIdentityRef.current = identity;
    selectionRef.current = selected;
    setSelection(selected);
    setAnnotating(false);
    setAnnotationDraft("");
    setAnnotationError("");
    setClipboardFallback(null);
    if (selectionTranslationRef.current && (sideViewRef.current === "translation" || selectionTranslationRef.current.loading)) {
      const previous = selectionTranslationRef.current;
      if (previous.requestId && previous.loading) {
        void api.aiAction("cancel", { request_id: previous.requestId }).catch(() => undefined);
      }
      const text = normalizeSelectedText(selected.quote);
      const snapshot: Selection = { ...selected, quote: text };
      const resetState: SelectionTranslationState = {
        selection: snapshot, quote: text, loading: false, answer: "", error: "", attempted: false, requestId: null,
      };
      selectionTranslationRef.current = resetState;
      setSelectionTranslation(resetState);
    }
  };
  const handleSelectionCopy = (event: React.ClipboardEvent<HTMLButtonElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    const combined = combinedSelectionRef.current;
    const current = selectionRef.current;
    const text = combined
      ? (combined.parts?.join("\n") ?? normalizeSelectedText(combined.quote))
      : current ? normalizeSelectedText(current.quote) : "";
    if (!text) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", text);
  };
  const quoteCombinedSelection = () => {
    const combined = combinedSelectionRef.current;
    if (!combined) return;
    const parts = combined.parts?.length ? combined.parts : [normalizeSelectedText(combined.quote)];
    setAiQuestion(`关于以下合并选段：\n${parts.join("\n")}\n\n问题：`);
    aiQuestionRevision.current += 1;
    combinedSelectionRef.current = null;
    setCombinedSelection(null);
    setSelection(null);
    selectionRef.current = null;
    setTab("ai");
    setSideView("workspace");
    setSideOpen(true);
    setTimeout(() => composer.current?.focus(), 0);
  };
  useEffect(() => {
    if (!clipboardFallback) return;
    const element = clipboardFallbackRef.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [clipboardFallback]);
  useEffect(() => {
    const finishAltSelection = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      altSelectionActive.current = false;
      const combined = combinedSelectionRef.current;
      if (!combined) return;
      const parts = combined.parts?.length ? combined.parts : [normalizeSelectedText(combined.quote)];
      const spaced = parts.join(" ");
      const next: CombinedSelectionState = { ...combined, quote: spaced, parts, copyText: parts.join("\n") };
      combinedSelectionRef.current = next;
      setCombinedSelection(next);
      const snapshot: Selection = { ...next, quote: spaced };
      selectionRef.current = snapshot;
      lastSelectionIdentityRef.current = selectionIdentity(snapshot);
      setSelection(snapshot);
      setAnnotating(false);
      setAnnotationDraft("");
      setAnnotationError("");
      setClipboardFallback(null);
      if (autoTranslateSelection) {
        autoTranslatedSelectionKeyRef.current = `${snapshot.side}:${snapshot.page}:${JSON.stringify(snapshot.rects)}:${spaced}`;
        beginSelectionTranslation(snapshot, spaced);
      } else if (selectionTranslationRef.current && (sideViewRef.current === "translation" || selectionTranslationRef.current.loading)) {
        const previous = selectionTranslationRef.current;
        if (previous.requestId && previous.loading) {
          void api.aiAction("cancel", { request_id: previous.requestId }).catch(() => undefined);
        }
        const resetState: SelectionTranslationState = {
          selection: snapshot, quote: spaced, loading: false, answer: "", error: "", attempted: false, requestId: null,
        };
        selectionTranslationRef.current = resetState;
        setSelectionTranslation(resetState);
      }
    };
    window.addEventListener("keyup", finishAltSelection);
    return () => window.removeEventListener("keyup", finishAltSelection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTranslateSelection]);
  useEffect(() => {
    if (!active) return;
    const handleDocumentCopy = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      if (isEditableTarget(event.target as HTMLElement | null)) return;
      const combined = combinedSelectionRef.current;
      if (!combined) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && panesRef.current && sel.anchorNode && !panesRef.current.contains(sel.anchorNode)) {
        return;
      }
      const text = combined.copyText ?? combined.parts?.join("\n") ?? normalizeSelectedText(combined.quote);
      if (!text) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", text);
    };
    document.addEventListener("copy", handleDocumentCopy);
    return () => document.removeEventListener("copy", handleDocumentCopy);
  }, [active]);

  const clampScale = (value: number) => Math.max(0.4, Math.min(4, Number(value.toFixed(3))));
  const zoomTo = (value: number, focal?: { clientX: number; clientY: number }, keepMode = false) => {
    sourceApi.current?.prepareZoom?.(focal);
    transApi.current?.prepareZoom?.(focal);
    if (!keepMode) setZoomMode("custom");
    setScale(clampScale(value));
  };
  /**
   * Pinch commit from a pane. The pane already previewed the gesture with a
   * CSS `transform: scale()`; here we only set the discrete scale so pdf.js
   * redraws the page bitmaps crisply, reusing `prepareZoom` for the focal point.
   */
  const pinchScale = (next: number, focal?: { clientX: number; clientY: number }) => {
    if (!Number.isFinite(next)) return;
    sourceApi.current?.prepareZoom?.(focal);
    transApi.current?.prepareZoom?.(focal);
    setZoomMode("custom");
    setScale(clampScale(next));
  };
  const noteCrop = useCallback(() => {
    if (zoomMode === "custom") return;
    clearTimeout(cropRefit.current);
    cropRefit.current = setTimeout(() => setCropTick((tick) => tick + 1), 140);
  }, [zoomMode]);
  const applyFit = useCallback(() => {
    // A hidden Multi-Tab has clientWidth 0; PdfPane returns 0 for panes it cannot
    // measure, so this only ever applies a real measurement (never the 40% floor).
    if (!active || zoomMode === "custom") return;
    const kind = zoomMode === "fit-width" ? "width" : "page";
    const measure = (pane: PaneApi | null) => {
      if (!pane) return 0;
      pane.prepareZoom?.();
      // `fit("width")` measures the cropped body width when auto-crop is on, so
      // the page edge whitespace turns into larger body text.
      const value = pane.fit(kind);
      return Number.isFinite(value) && value > 0 ? value : 0;
    };
    // Batch G4 fix: in translated-only mode the source pane is unmounted, so
    // `sourceApi.current` is null.  Measuring only for "dual" left both values
    // at 0 and the 适配页宽 button did nothing.  Measure every mounted pane.
    const sourceFit = mode === "translated" ? 0 : measure(sourceApi.current);
    const translatedFit = mode === "dual" || mode === "translated" ? measure(transApi.current) : 0;
    // Dual mode: the narrower column wins, otherwise dragging one side thinner
    // would leave that column with a horizontal scrollbar (Batch G3 · C04).
    const fits = [sourceFit, translatedFit].filter((value) => value > 0);
    if (!fits.length) return;
    const next = mode === "dual" ? Math.min(...fits) : (fits[0] ?? 0);
    if (next) setScale(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, zoomMode, mode, activeSide, autoCrop]);
  useEffect(() => {
    if (!active || zoomMode === "custom") return;
    // Debounced so a splitter drag (dozens of ResizeObserver ticks per frame)
    // only refits once the width settles.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => requestAnimationFrame(applyFit), 90);
    };
    const run = () => requestAnimationFrame(applyFit);
    const initial = setTimeout(run, 80);
    // The cropped envelope of a page is only known once its text layer has
    // painted; refit a moment later so fit-width uses the real body width.
    const late = setTimeout(run, 420);
    run();
    const element = panesRef.current;
    let observer: ResizeObserver | undefined;
    if (element) {
      observer = new ResizeObserver(() => schedule());
      observer.observe(element);
    }
    return () => { clearTimeout(initial); clearTimeout(late); clearTimeout(timer); observer?.disconnect(); };
  }, [active, zoomMode, activeSide, mode, sideOpen, sideWidth, source?.versionId, translated?.versionId, autoCrop, cropTick, splitRatio, paneReadyTick, applyFit]);
  useEffect(() => {
    // Returning to a background tab: recompute fit-width now that the layout
    // has a real width again.
    if (!active || zoomMode === "custom") return;
    const id = requestAnimationFrame(() => applyFit());
    return () => cancelAnimationFrame(id);
  }, [active, zoomMode, applyFit]);

  useEffect(() => {
    if (!active) return;
    const element = panesRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const focal = { clientX: event.clientX, clientY: event.clientY };
      sourceApi.current?.prepareZoom?.(focal);
      transApi.current?.prepareZoom?.(focal);
      setZoomMode("custom");
      setScale((current) => clampScale(current * Math.exp(-event.deltaY * 0.002)));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, loading, error]);

  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        hasOpenDialog()) return;
      const target = event.target as HTMLElement | null;
      const typing = isEditableTarget(target);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault(); setFindSide(activePane.current); setFindOpen(true); setFindFocusRequest((value) => value + 1); return;
      }
      if (event.altKey && event.key === "ArrowLeft") { event.preventDefault(); goBack(); return; }
      if (event.altKey && event.key === "ArrowRight") { event.preventDefault(); goForward(); return; }
      if (event.key === "Escape") {
        // Dismiss exactly one overlay/tool layer per press.
        if (shortcutsRef.current) { setShortcutsOpen(false); return; }
        if (zenRef.current) { setZenMode(false); setZenPeek(false); return; }
        if (findOpenRef.current) { setFindOpen(false); setFindMatches([]); setFindIndex(0); return; }
        if (toolRef.current === "area" || toolRef.current === "hand") {
          clearTimeout(areaTap.current); areaTap.current = 0;
          setTool("select"); setAreaLocked(false); setSpaceHand(false); return;
        }
        if (combinedSelectionRef.current) { combinedSelectionRef.current = null; setCombinedSelection(null); return; }
        if (navTabRef.current) { setNavTab(null); return; }
        return;
      }
      if (typing || !source) return;
      // Batch G7: `?` cheat-sheet (Shift+/), single keys never steal Ctrl combos.
      if (event.key === "?") { event.preventDefault(); setShortcutsOpen(true); return; }
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === "r" || event.key === "R") {
          // Never Ctrl/Cmd+R (Electron reloads the window on that accelerator).
          event.preventDefault();
          setRotation((current) => ((current + 90) % 360) as Rotation);
          return;
        }
        if (event.key === "h" || event.key === "H") {
          event.preventDefault();
          setTool((current) => current === "hand" ? "select" : "hand");
          return;
        }
        if (event.key === "f" || event.key === "F") {
          event.preventDefault();
          setZenMode((value) => !value);
          return;
        }
      }
      // Batch G3: W (and Ctrl/Cmd+0) snap back to fit-width.
      if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "w" || event.key === "W")) { event.preventDefault(); setZoomMode("fit-width"); return; }
      if (event.ctrlKey || event.metaKey) {
        if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomTo(scale * 1.2); return; }
        if (event.key === "-") { event.preventDefault(); zoomTo(scale / 1.2); return; }
        if (event.key === "0") { event.preventDefault(); setZoomMode("fit-width"); return; }
      }
      const plainKey = !event.ctrlKey && !event.metaKey && !event.altKey;
      if (event.key === "PageDown" || (plainKey && (event.key === "j" || event.key === "J")) || (event.shiftKey && event.key === "ArrowDown")) { event.preventDefault(); navigate(Math.min(source.pages, page + 1)); }
      else if (event.key === "PageUp" || (plainKey && (event.key === "k" || event.key === "K")) || (event.shiftKey && event.key === "ArrowUp")) { event.preventDefault(); navigate(Math.max(1, page - 1)); }
      else if (event.key === "Home") { event.preventDefault(); navigate(1); }
      else if (event.key === "End") { event.preventDefault(); navigate(source.pages); }
      else if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomTo(scale * 1.2); }
      else if (event.key === "-") { event.preventDefault(); zoomTo(scale / 1.2); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, source?.pages, source?.versionId, scale, active]);

  const savePosition = () => {
    // DS-12: the reader cursor is already maintained in SOURCE-page space by
    // `syncScroll`/`remember`; re-sampling the pane page here could disagree
    // with the page the header shows (partial translation).  Only take the
    // fraction from the pane.
    const side = activePane.current;
    const pane = side === "translated" ? transApi.current : sourceApi.current;
    if (pane) {
      const position = pane.getPosition();
      const sourcePage = positionRef.current.page || page;
      remember(sourcePage, position.fraction);
      return { page: sourcePage, fraction: position.fraction };
    }
    return positionRef.current;
  };

  const switchMode = (next: Mode) => {
    // An explicit mode choice overrides the restored one for good.
    restoredMode.current = next;
    const position = savePosition();
    setMode(next);
    if (next === "translated") chooseActive("translated");
    else if (next === "source") chooseActive("source");
    if (next === "translated" || next === "dual") goToTranslated(position.page, position.fraction);
    if (next === "source" || next === "dual") sourceApi.current?.goTo(position.page, position.fraction);
    setSelection(null);
    setAnnotationError("");
    setClipboardFallback(null);
  };

  useEffect(() => { let alive = true; api.listJobs().then((rows) => { const active = rows.find((row) => row.paper_id === paper.id && !["completed", "failed", "cancelled"].includes(row.status)); if (alive && active) setJob({ id: active.id, status: active.status, startedAt: active.created_at || Date.now() }); }).catch(() => undefined); return () => { alive = false; }; }, [paper.id]);
  useEffect(() => { if (!job) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, [job?.id]);
  useEffect(() => {
    // DS-16: a digest belongs to the source attachment that generated it.
    const cached = paper.digest ?? null;
    const cachedVersion = paper.digest_version_id ?? cached?.version_id ?? null;
    const activeVersion = source?.versionId ?? null;
    setDigest(cached && (!activeVersion || !cachedVersion || cachedVersion === activeVersion) ? { ...cached, version_id: cachedVersion ?? undefined } : null);
  }, [paper.id, paper.digest, paper.digest_version_id, source?.versionId]);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = splitDrag.current;
      if (!drag) return;
      setSplitRatio(Math.min(0.72, Math.max(0.28, (event.clientX - drag.left) / drag.width)));
    };
    const up = () => {
      if (!splitDrag.current) return;
      splitDrag.current = null;
      setSplitRatio((value) => { try { localStorage.setItem("moonlight-reader-split", String(value)); } catch { /* ignore */ } return value; });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = selectionSplitDrag.current;
      if (!drag || !Number.isFinite(event.clientY)) return;
      const raw = (event.clientY - drag.top) / Math.max(1, drag.height);
      const minRatio = Math.min(0.25, Math.max(0.15, 92 / Math.max(1, drag.height)));
      const maxRatio = Math.max(minRatio, Math.min(0.78, 1 - 104 / Math.max(1, drag.height)));
      setSelectionSourceRatio(Math.min(maxRatio, Math.max(minRatio, raw)));
    };
    const up = () => {
      if (!selectionSplitDrag.current) return;
      selectionSplitDrag.current = null;
      setSelectionSplitDragging(false);
      setSelectionSourceRatio((value) => {
        try {
          if (value != null) localStorage.setItem("moonlight-selection-translation-split", String(value));
        } catch { /* ignore */ }
        return value;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  const startSelectionSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = selectionSplitRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    event.preventDefault();
    selectionSplitDrag.current = { top: rect.top, height: rect.height };
    setSelectionSplitDragging(true);
  };
  const resetSelectionSplit = () => {
    setSelectionSourceRatio(null);
    try { localStorage.removeItem("moonlight-selection-translation-split"); } catch { /* ignore */ }
  };
  const handleSelectionSplitKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Home" || event.key === "Enter") {
      event.preventDefault();
      resetSelectionSplit();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 0.05 : -0.05;
    setSelectionSourceRatio((current) => {
      const next = Math.min(0.78, Math.max(0.15, Number(((current ?? 0.32) + delta).toFixed(3))));
      try { localStorage.setItem("moonlight-selection-translation-split", String(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const openPaperMenu = () => {
    if (paperMenuOpen) { setPaperMenuOpen(false); return; }
    const rect = paperBtnRef.current?.getBoundingClientRect();
    setPaperMenuAnchor(rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : { x: Math.max(140, window.innerWidth - 180), y: 56 });
    setMoreOpen(false);
    setShowTranslateMenu(false);
    setPaperMenuOpen(true);
  };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = pinDrag.current;
      if (!drag) return;
      setPinned((current) => current ? { ...current, x: Math.max(8, Math.min(window.innerWidth - 340, event.clientX - drag.dx)), y: Math.max(56, Math.min(window.innerHeight - 220, event.clientY - drag.dy)) } : current);
    };
    const up = () => { pinDrag.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  useEffect(() => {
    const keepPinnedVisible = () => setPinned((current) => current ? {
      ...current,
      x: Math.max(8, Math.min(Math.max(8, window.innerWidth - 340), current.x)),
      y: Math.max(56, Math.min(Math.max(56, window.innerHeight - 220), current.y)),
    } : current);
    window.addEventListener("resize", keepPinnedVisible);
    return () => window.removeEventListener("resize", keepPinnedVisible);
  }, []);

  const startTranslate = async (pages?: string) => {
    setShowTranslateMenu(false);
    setTranslateRangeOpen(false);
    try {
      // Batch G2/C02: the thinking flag rides on this one request only (never a
      // global switch); translations default to thinking-off for speed.
      const { job_id } = await api.startTranslate(paper.id, pages, source?.versionId, translateThinking);
      setJob({ id: job_id, status: "queued", startedAt: Date.now() });
      onToast(pages ? `开始翻译第 ${pages} 页${translateThinking ? "（深度思考）" : ""}` : `开始翻译全文（后台运行，可继续阅读）${translateThinking ? " · 深度思考模式" : ""}`);
    } catch (e) {
      const message = cleanIpcError(e, "无法启动翻译");
      onToast(`无法启动翻译：${message}`);
      noteSettingsHint(message, "translation");
    }
  };
  /** Batch G3: the translate menu is anchored to the real button rect, not the screen corner. */
  const openTranslateMenu = () => {
    const translateRect = translateBtnRef.current?.getBoundingClientRect();
    const rect = translateRect?.width ? translateRect : moreBtnRef.current?.getBoundingClientRect();
    const width = window.innerWidth || 1024;
    setTranslateMenuAnchor(rect && rect.width > 0
      ? { x: rect.right - TRANSLATE_MENU_WIDTH / 2, y: rect.bottom }
      : { x: width - 24 - TRANSLATE_MENU_WIDTH / 2, y: 64 });
    setMoreOpen(false);
    setTranslateRangeOpen(false);
    setTranslateRangeError("");
    setShowTranslateMenu(true);
  };
  const toggleTranslateMenu = () => (showTranslateMenu ? setShowTranslateMenu(false) : openTranslateMenu());
  /** `⋯ 更多工具` opens right-aligned under its own trigger button. */
  const openMoreMenu = () => {
    const rect = moreBtnRef.current?.getBoundingClientRect();
    const width = window.innerWidth || 1024;
    setMoreAnchor(rect && rect.width > 0
      ? { x: rect.right - 110, y: rect.bottom }
      : { x: width - 120, y: 64 });
    setShowTranslateMenu(false);
    setMoreOpen((value) => !value);
  };
  const safeFileName = (value: string) => value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "paper";
  /** Save the translated PDF as a NEW file (never overwrite the source, §0.2). */
  const exportTranslatedPdf = async () => {
    setMoreOpen(false);
    setShowTranslateMenu(false);
    const run = exportPdfRpc();
    if (!run) { onToast("当前版本不支持导出译文 PDF，请在桌面端使用"); return; }
    try {
      const result = await run({
        paperId: paper.id, kind: "translated", versionId: translated?.versionId,
        defaultName: `${safeFileName(paper.title)}-译文.pdf`,
      });
      if (result?.canceled || result?.cancelled) return;
      if (result?.saved) onToast(result.download ? "译文 PDF 已开始下载" : result.path ? `译文已另存为：${result.path}` : "译文已另存");
      else onToast("导出失败：请重试，或在桌面端「翻译 ▾ → 导出译文 PDF」中另存");
    } catch (e) { onToast(`导出失败：${cleanIpcError(e, "导出失败")}`); }
  };
  /** Reveal the translated PDF in the OS file manager (desktop only). */
  const revealTranslatedPdf = async () => {
    setMoreOpen(false);
    setShowTranslateMenu(false);
    const run = revealVersionRpc();
    if (!run) { onToast("请在桌面端打开文件夹查看译文"); return; }
    try {
      const result = await run({ paperId: paper.id, kind: "translated", versionId: translated?.versionId });
      if (!result?.ok) onToast(result?.error ?? "无法定位译文文件");
    } catch (e) { onToast(`无法定位译文文件：${cleanIpcError(e, "无法定位译文文件")}`); }
  };
  /**
   * Batch G8 · C10: 「导出带批注 PDF…」 — the Rust `lopdf` writer bakes every
   * highlight/underline/strikeout (with UTF-16BE comments) into a NEW file; the
   * source PDF is never overwritten.
   */
  const exportAnnotatedPdf = async () => {
    setMoreOpen(false);
    setShowTranslateMenu(false);
    const run = exportAnnotatedPdfRpc();
    if (!run) { onToast("当前版本不支持导出带批注 PDF，请在桌面端使用"); return; }
    try {
      // NOTE-06: export the version the user is actually reading.  In
      // translated/dual-with-translated-active mode that is the translated PDF
      // (its annotations are stored in source-page space and the backend maps
      // them), not always the source attachment.
      const useTranslated = activeSide === "translated" && !!translated?.versionId;
      const kind = useTranslated ? "translated" as const : "source" as const;
      const versionId = useTranslated ? translated?.versionId : source?.versionId;
      const result = await run({
        paperId: paper.id, kind, versionId,
        defaultName: `${safeFileName(paper.title)}${useTranslated ? "-译文" : ""}-带批注.pdf`,
      });
      if (result?.canceled || result?.cancelled) return;
      if (result?.saved) {
        const count = typeof result.count === "number" ? `（${result.count} 条批注）` : "";
        onToast(result.download ? `带批注 PDF 已开始下载${count}` : result.path ? `带批注 PDF 已另存为：${result.path}${count}` : `带批注 PDF 已导出${count}`);
      } else onToast("导出失败：请重试，或在桌面端查看日志");
    } catch (e) { onToast(`导出带批注 PDF 失败：${cleanIpcError(e, "导出失败")}`); }
  };
  /** `⋯ 更多` → 强制 OCR 当前页: re-parse the visible page with OCR and index it. */
  const ocrCurrentPage = async () => {
    setMoreOpen(false);
    const side = activeSide;
    const pane = side === "translated" ? transApi.current : sourceApi.current;
    if (!pane) { onToast("原文 PDF 尚未加载"); return; }
    const versionId = side === "translated" ? translated?.versionId : source?.versionId;
    if (!versionId) { onToast("当前 PDF 尚未加载"); return; }
    // READ-05: the translated pane's page numbers are subset indexes.  Never
    // feed the source page straight into parsePage/setBlocks — on a 3-page
    // translation of source page 5 that either says 页码无效 or OCRs page 5.
    const panePage = side === "translated"
      ? toTranslatedPage(page)
      : page;
    if (panePage == null) { onToast(`第 ${page} 页尚未翻译，无法 OCR 当前译文页`); return; }
    onToast(side === "translated" ? `正在 OCR 原文第 ${page} 页（译文第 ${panePage} 页）…` : `正在 OCR 第 ${panePage} 页…`);
    try {
      const blocks = await pane.parsePage(panePage, { forceOcr: true });
      if (blocks.length) await api.setBlocks(paper.id, versionId, panePage - 1, blocks);
      setTextRevision((value) => value + 1);
      onToast(blocks.length ? (side === "translated" ? `原文第 ${page} 页 OCR 已完成` : `第 ${panePage} 页 OCR 已完成`) : `第 ${panePage} 页没有识别到文字`);
    } catch (e) { onToast(`OCR 失败：${cleanIpcError(e, "OCR 失败")}`); }
  };

  // Note writes compare the text the editor started from. Metadata changes
  // can advance the paper revision without changing that text.
  const flushNoteDraft = (replaceBase?: string): Promise<boolean> => {
    clearTimeout(noteTimer.current);
    const task = noteSaveChain.current.catch(() => undefined).then(async () => {
      const recovery = recoveredDraft.current;
      if (noteReviewRequired.current && replaceBase === undefined) return false;
      const text = noteDraftRef.current;
      if (text === savedNote.current && replaceBase === undefined) return true;
      const base = replaceBase ?? savedNote.current;
      setNoteState("saving");
      try {
        const fresh = await api.updatePaper(paper.id, { notes: text }, noteRevision.current, base);
        noteRevision.current = Number(fresh.updated_at) || noteRevision.current;
        savedNote.current = text;
        noteReviewRequired.current = false;
        writeNoteDraft(draftStorageKey, text, noteDraftRef.current);
        if (recovery) {
          clearRecoveredDraft(draftStorageKey, recovery);
          recoveredDraft.current = null;
          setRecoverableDrafts(listNoteDrafts(draftStorageKey));
        }
        setNoteConflict(null);
        onChanged(fresh);
        if (noteDraftRef.current === text) setNoteState("saved");
        return true;
      } catch (error) {
        const message = cleanIpcError(error, "保存笔记失败");
        setNoteState("error");
        if (/其他窗口|conflict/i.test(message)) {
          const fresh = await api.getPaper(paper.id).catch(() => null);
          if (fresh) {
            noteRevision.current = Number(fresh.updated_at) || noteRevision.current;
            setNoteConflict(fresh.notes ?? "");
          }
          const stored = writeNoteDraft(draftStorageKey, savedNote.current, noteDraftRef.current, undefined, noteReviewRequired.current);
          onToast(stored ? "笔记已在其他窗口修改，已保留本地草稿" : "笔记发生冲突，本机也无法写入草稿。请先处理冲突或复制当前文本。");
        } else {
          onToast(`笔记保存失败：${message}`);
        }
        return false;
      }
    });
    noteSaveChain.current = task;
    return task;
  };
  const scheduleNoteSave = (text: string) => {
    noteDraftRef.current = text;
    writeNoteDraft(draftStorageKey, savedNote.current, text, undefined, noteReviewRequired.current);
    clearTimeout(noteTimer.current);
    if (noteConflict !== null) return;
    setNoteState("saving");
    noteTimer.current = setTimeout(() => { void flushNoteDraft(); }, 600);
  };
  const flushLatestNote = useRef(flushNoteDraft);
  flushLatestNote.current = flushNoteDraft;
  useEffect(() => {
    const flushReader = async (): Promise<ReaderDraftStatus> => {
      await Promise.all([persistPosition(), flushLatestNote.current()]);
      if (noteDraftRef.current === savedNote.current) return "saved";
      return writeNoteDraft(draftStorageKey, savedNote.current, noteDraftRef.current, undefined, noteReviewRequired.current)
        ? "draft" : "blocked";
    };
    registerNoteFlush?.(paper.id, flushReader);
    const off = api.onFlushDrafts?.(async () => (await flushReader()) !== "blocked");
    return () => { off?.(); registerNoteFlush?.(paper.id, null); };
  }, [paper.id, draftStorageKey, registerNoteFlush]);

  const acceptAppendedNote = (fresh: Paper) => {
    const notes = fresh.notes ?? "";
    if (noteDraftRef.current === savedNote.current) {
      setNoteDraft(notes);
      noteDraftRef.current = notes;
      savedNote.current = notes;
      setNoteState("saved");
    } else {
      setNoteConflict(notes);
      setNoteState("error");
    }
    noteRevision.current = Number(fresh.updated_at) || noteRevision.current;
    onChanged(fresh);
  };

  const draftsToRecover = recoverableDrafts.filter((entry) => entry.text !== (paper.notes ?? ""));
  const noteDraftRecovery = draftsToRecover.length > 0 && !recoveredDraft.current && <details className="note-conflict">
    <summary>可恢复草稿（{draftsToRecover.length}）</summary>
    {draftsToRecover.map((entry) => <div key={entry.owner}>
      <pre>{entry.text}</pre>
      <button className="btn tiny" disabled={noteDraft !== savedNote.current} onClick={() => {
        clearTimeout(noteTimer.current);
        recoveredDraft.current = entry;
        noteReviewRequired.current = true;
        const current = savedNote.current;
        noteDraftRef.current = entry.text;
        setNoteDraft(entry.text);
        setNoteConflict(current);
      }}>恢复为草稿</button>
    </div>)}
  </details>;
  const noteConflictActions = noteConflict !== null && <div className="note-conflict">
    <details open><summary>{noteReviewRequired.current ? "核对库中笔记" : "库中笔记已更新"}</summary><pre>{noteConflict || "（空笔记）"}</pre></details>
    <button className="btn tiny" onClick={() => {
      noteReviewRequired.current = false;
      const recovery = recoveredDraft.current;
      if (recovery) {
        clearRecoveredDraft(draftStorageKey, recovery);
        setRecoverableDrafts(listNoteDrafts(draftStorageKey));
      }
      recoveredDraft.current = null;
      savedNote.current = noteConflict;
      noteDraftRef.current = noteConflict;
      setNoteDraft(noteConflict);
      writeNoteDraft(draftStorageKey, noteConflict, noteConflict);
      setNoteConflict(null);
      setNoteState("idle");
    }}>采用库中笔记</button>
    <button className="btn tiny" onClick={() => void flushNoteDraft(noteConflict)}>用我的草稿覆盖</button>
  </div>;
  const insertNoteText = (text: string) => {
    const area = noteArea.current;
    const start = area?.selectionStart ?? noteDraft.length;
    const end = area?.selectionEnd ?? start;
    const next = `${noteDraft.slice(0, start)}${text}${noteDraft.slice(end)}`;
    setNoteDraft(next);
    scheduleNoteSave(next);
    requestAnimationFrame(() => {
      const node = noteArea.current;
      if (!node) return;
      node.focus();
      const caret = start + text.length;
      node.setSelectionRange(caret, caret);
    });
  };
  const applyNoteTemplate = () => {
    const next = noteDraft.trim() ? `${noteDraft.trimEnd()}\n\n${NOTE_TEMPLATE}` : NOTE_TEMPLATE;
    setNoteDraft(next);
    scheduleNoteSave(next);
  };

  /** Single tap = one-shot marquee, double tap = locked continuous marquee. */
  const toggleAreaTool = () => {
    if (tool === "area") {
      clearTimeout(areaTap.current); areaTap.current = 0;
      setTool("select"); setAreaLocked(false);
      return;
    }
    if (areaTap.current) {
      clearTimeout(areaTap.current); areaTap.current = 0;
      setTool("area"); setAreaLocked(true);
      onToast("已锁定连续框选：再次点击「连续框选」或按 Esc 退出");
      return;
    }
    areaTap.current = window.setTimeout(() => {
      areaTap.current = 0;
      setTool("area"); setAreaLocked(false);
    }, 260);
  };
  const handleAreaSelect = (selected: Selection) => {
    setSelection({ ...selected, quote: selected.quote || "（框选区域）" });
    setAnnotating(true);
    // UX-BUG-02: a one-shot marquee must hand the page back to one-finger
    // scrolling immediately; only a locked marquee keeps drawing boxes.
    if (!areaLocked) { setTool("select"); setAreaLocked(false); }
  };

  const closeQuick = () => {
    const request = quickRequest.current;
    quickRequest.current = null;
    if (request) void api.aiAction("cancel", { request_id: request }).catch(() => undefined);
    setQuickResult(null);
  };
  /** UX-BUG-03: answer beside the selection, never hijack the AI tab. */
  const quickAsk = async (kind: "translate" | "explain", questionOverride?: string, imageDataUrl?: string) => {
    if (!selection) return;
    const quote = selection.quote.trim();
    if (!quote) { onToast("选区内没有可识别的文字"); return; }
    const sourcePageZero = selection.side === "translated" ? sourcePageForTranslated(pageMapRef.current, selection.page - 1) : selection.page - 1;
    const anchor = selection.anchor ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.35 };
    // WIDE-16: every reply is bound to the request that opened the bubble.
    // Closing the bubble (or starting another ask) invalidates the old id, so a
    // late failure can never paint into the new bubble; success explicitly
    // clears any error so a stale message can never mask the translation.
    const previousRequest = quickRequest.current;
    const requestId = newRequestId();
    quickRequest.current = requestId;
    if (previousRequest) await api.aiAction("cancel", { request_id: previousRequest, wait_for_idle: true }).catch(() => undefined);
    if (quickRequest.current !== requestId) return;
    setQuickResult({ kind, quote, answer: "", loading: true, x: anchor.x, y: anchor.y, imageDataUrl, anchorRect: selection.anchorRect, requestId });
    if (kind === "translate") {
      try {
        const result = await api.translateText(quote);
        setQuickResult((current) => current && current.requestId === requestId
          ? { ...current, answer: result.text, loading: false, error: undefined } : current);
      } catch (e) {
        setQuickResult((current) => current && current.requestId === requestId
          ? { ...current, loading: false, error: humanizeAiError(e) } : current);
      } finally {
        if (quickRequest.current === requestId) quickRequest.current = null;
      }
      return;
    }
    try {
      const result = await api.quickExplain({
        request_id: requestId, paper_id: paper.id, question: questionOverride ?? `解释这段原文：${quote}`,
        page: sourcePageZero, scope: "page", kind: "explain", version_id: source?.versionId, include_history: false, thinking: false, image_data_url: imageDataUrl,
      });
      setQuickResult((current) => current && current.requestId === requestId
        ? { ...current, answer: result.answer || current.answer, sources: result.sources, reasoning: result.reasoning ?? current.reasoning, loading: false, error: undefined } : current);
    } catch (e) {
      setQuickResult((current) => current && current.requestId === requestId
        ? { ...current, loading: false, error: humanizeAiError(e) } : current);
    } finally {
      if (quickRequest.current === requestId) quickRequest.current = null;
    }
  };
  const visionAsk = (mode: "chart" | "latex" | "table") => {
    if (!selection) return;
    if (!selection.imageDataUrl) { onToast("框选区域截图尚未生成，请重新框选该图表 / 公式 / 表格"); return; }
    const prompts = {
      chart: "解读这个框选区域：说明图表类型、横纵坐标含义、关键趋势，以及作者想用它论证的结论。",
      latex: "把框选区域中的公式转换为 LaTeX（输出 $$...$$），并列出公式中每个符号的含义。",
      table: "把框选区域中的表格转换为 Markdown 表格，保留表头、数值与单位；无法辨认的单元格标注 [?]。",
    } as const;
    void quickAsk("explain", `${prompts[mode]}\n\n（框选区域文字：${selection.quote.slice(0, 300) || "无可提取文字"}）`, selection.imageDataUrl);
  };
  /**
   * FEAT-AI-05: verify the selected statement against the paper's own evidence.
   * The answer reuses the in-place quick bubble so copy / save-as-annotation /
   * continue-in-chat keep working; the verdict rides along as a badge.
   */
  const claimVerifySelection = async () => {
    if (!selection) return;
    const claim = selection.quote.replace(/\s+/g, " ").trim();
    if (!claim) { onToast("选区内没有可识别的文字"); return; }
    const anchor = selection.anchor ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.35 };
    const requestId = newRequestId();
    quickRequest.current = requestId;
    setQuickResult({ kind: "claim", quote: claim, answer: "", loading: true, x: anchor.x, y: anchor.y, anchorRect: selection.anchorRect, requestId });
    try {
      const result = await api.claimVerify(paper.id, claim, source?.versionId, requestId);
      const raw = String(result?.verdict ?? "").trim().toLowerCase() as ClaimVerdict;
      const verdict = raw in CLAIM_VERDICT_LABELS ? raw : undefined;
      setQuickResult((current) => current && current.requestId === requestId ? {
        ...current, loading: false, verdict, answer: String(result?.answer ?? "").trim(), sources: result?.sources, error: undefined,
      } : current);
    } catch (e) {
      setQuickResult((current) => current && current.requestId === requestId
        ? { ...current, loading: false, error: humanizeAiError(e) } : current);
    } finally {
      if (quickRequest.current === requestId) quickRequest.current = null;
    }
  };
  /**
   * Batch G4 · C05: the quick-answer bubble is positioned by FloatingLayer from
   * the selection's own rect (`anchorRect`).  The old implementation measured a
   * global `.quick-answer` node and pre-computed a `top`, which then fought
   * FloatingLayer's own flip pass and could read another hidden tab's DOM.
   */

  /**
   * Batch G3 · C05: 「划词即译」. A 2–1800 character text selection is translated
   * once (deduped by `autoTranslatedSelectionKeyRef`) through the fast
   * thinking-disabled translate path instead of silently doing nothing.
   */
  useEffect(() => {
    if (!selection) { autoTranslatedSelectionKeyRef.current = ""; return; }
    if (!autoTranslateSelection || selection.area) return;
    if (altSelectionActive.current) return;
    const text = normalizeSelectedText(selection.quote);
    if (text.length < 2 || text.length > 1800) return;
    const key = `${selection.side}:${selection.page}:${JSON.stringify(selection.rects)}:${text}`;
    if (autoTranslatedSelectionKeyRef.current === key) return;
    autoTranslatedSelectionKeyRef.current = key;
    beginSelectionTranslation(selection, text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, autoTranslateSelection]);

  const generateDigest = async (force = false) => {    setDigestBusy(true); setAiError(null);
    try {
      const versionId = source?.versionId;
      const result = await api.aiDigest(paper.id, versionId, force);
      setDigest({ ...result, version_id: result.version_id ?? versionId });
      onToast(force ? "结构化导读已重新生成" : "结构化导读已生成并缓存");
    } catch (e) {
      setAiError(humanizeAiError(e));
    } finally {
      setDigestBusy(false);
    }
  };
  const openInternalPreview = async (page: number, fraction: number, anchor?: { x: number; y: number }, side: "source" | "translated" = "source") => {
    const token = ++previewRequestRef.current;
    setPreview({ page, fraction, src: "", loading: true, x: anchor?.x ?? window.innerWidth / 2, y: anchor?.y ?? window.innerHeight / 2, side });
    try {
      const preferred = side === "translated" ? transApi.current : sourceApi.current;
      const fallback = side === "translated" ? sourceApi.current : transApi.current;
      const pane = preferred?.renderRegion ? preferred : fallback;
      const src = await pane?.renderRegion?.(page, fraction, 380) ?? "";
      if (token !== previewRequestRef.current) return;
      setPreview((current) => current ? { ...current, src, loading: false } : current);
    } catch {
      if (token === previewRequestRef.current) setPreview((current) => current ? { ...current, loading: false } : current);
    }
  };
  const navigateInternalLink = (page: number, fraction: number, side: "source" | "translated") => {
    // Internal PDF destinations are navigation targets. Keep the reader at the
    // destination and reserve previews for explicit preview actions only.
    setPreview(null);
    chooseActive(side);
    const targetPage = Math.max(1, Number(page) || 1);
    const targetFraction = Math.max(0, Math.min(1, Number(fraction) || 0));
    if (side === "source") {
      jumpTo(targetPage, targetFraction);
      return;
    }
    const sourcePage = sourcePageForTranslated(pageMapRef.current, targetPage - 1) + 1;
    remember(sourcePage, targetFraction);
    if (mode !== "translated" && mode !== "dual") setMode("translated");
    transApi.current?.goTo(targetPage, targetFraction);
    if (mode === "dual" && syncLock) sourceApi.current?.goTo(sourcePage, targetFraction);
  };
  const loadReferenceEntries = async (side: "source" | "translated"): Promise<ReferenceEntry[]> => {
    const pane = side === "translated" ? transApi.current : sourceApi.current;
    if (!pane?.extractReferences) return [];
    try {
      const rows = await pane.extractReferences();
      return rows.map((row, index) => ({
        ...row,
        id: String((row as { id?: unknown }).id ?? `${row.page}:${row.number || row.text.slice(0, 24)}:${index}`),
        number: String(row.number ?? ""),
        text: String(row.text ?? ""),
        fraction: Number.isFinite(Number((row as { fraction?: unknown }).fraction)) ? Number((row as { fraction?: unknown }).fraction) : undefined,
        pageHeight: Number.isFinite(Number((row as { pageHeight?: unknown }).pageHeight)) ? Number((row as { pageHeight?: unknown }).pageHeight) : undefined,
        bbox: Array.isArray((row as { bbox?: unknown }).bbox) ? (row as { bbox: number[] }).bbox : undefined,
      }));
    } catch { return []; }
  };
  const resolveBibliographyMetadata = async (row: ReferenceEntry, force = false) => {
    const resolver = (api as unknown as {
      resolveReference?: (input: { text: string; url?: string }) => Promise<ReferenceMetadata>;
    }).resolveReference;
    if (!resolver || !row.text.trim() || row.id.startsWith("pending:")) return;
    const existing = bibliographyMetadataRef.current[row.id];
    if (!force && (existing?.metadata || existing?.loading)) return;
    setBibliographyMetadata((current) => ({
      ...current,
      [row.id]: { ...(current[row.id] ?? { metadata: null, error: "" }), loading: true },
    }));
    try {
      const metadata = await resolver({ text: row.text, ...(row.url ? { url: row.url } : {}) });
      setBibliographyMetadata((current) => ({
        ...current,
        [row.id]: { loading: false, metadata: metadata ?? null, error: "" },
      }));
    } catch (error) {
      setBibliographyMetadata((current) => ({
        ...current,
        [row.id]: { loading: false, metadata: null, error: cleanIpcError(error, "无法获取摘要") },
      }));
    }
  };
  const referenceNumbers = (reference: TextReference): string[] => {
    if (reference.citationAuthor) return [];
    const values = new Set<string>();
    for (const query of reference.queries ?? []) {
      for (const match of String(query).match(/\d+/g) ?? []) values.add(match);
    }
    if (!values.size) {
      for (const match of String(reference.number ?? "").match(/\d+/g) ?? []) values.add(match);
    }
    return [...values];
  };
  const bibliographyRowFraction = (row: ReferenceEntry): number => {
    if (Number.isFinite(row.fraction)) return Math.max(0, Math.min(1, Number(row.fraction)));
    if (Number.isFinite(row.y) && Number.isFinite(row.pageHeight) && Number(row.pageHeight) > 0) {
      return Math.max(0, Math.min(1, Number(row.y) / Number(row.pageHeight)));
    }
    return 0;
  };
  const jumpToBibliographyRowAt = (row: ReferenceEntry, side: "source" | "translated") => {
    const fraction = bibliographyRowFraction(row);
    if (side === "source") {
      jumpTo(Math.max(1, Number(row.page) || 1), fraction);
      chooseActive("source");
      return;
    }
    const translatedPage = Math.max(1, Number(row.page) || 1);
    const sourcePage = sourcePageForTranslated(pageMapRef.current, translatedPage - 1) + 1;
    remember(sourcePage, fraction);
    chooseActive("translated");
    if (mode !== "translated" && mode !== "dual") setMode("translated");
    transApi.current?.goTo(translatedPage, fraction);
    if (mode === "dual" && syncLock) sourceApi.current?.goTo(sourcePage, fraction);
  };
  const openBibliographyForReference = async (reference: TextReference, side: "source" | "translated"): Promise<boolean> => {
    if (reference.kind !== "citation") return false;
    const rows = await loadReferenceEntries(side);
    const numbers = new Set(referenceNumbers(reference));
    const author = String(reference.citationAuthor ?? "").trim().toLocaleLowerCase();
    const year = String(reference.citationYear ?? "").trim();
    const escapedAuthor = author.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedYear = year.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = rows.filter((row) => {
      if (numbers.has(String(row.number ?? "").trim()) || (reference.queries ?? []).some((query) => query === `[${row.number}]`)) return true;
      if (!author || !year || !escapedAuthor || !escapedYear) return false;
      const text = String(row.text ?? "").toLocaleLowerCase();
      return new RegExp(`\\b${escapedAuthor}\\b`, "i").test(text)
        && new RegExp(`(?:^|\\D)${escapedYear}[a-z]?(?:\\D|$)`, "i").test(text);
    });
    if (!matches.length) {
      // Some PDFs expose a perfectly usable text layer but omit the
      // bibliography's heading/line geometry. Fall back to the indexed blocks
      // so a citation still opens the same side panel and jumps to its source.
      const fallback: ReferenceEntry[] = [];
      const pane = side === "translated" ? transApi.current : sourceApi.current;
      const pageCache = new Map<number, Block[]>();
      for (const number of numbers) {
        let blocks: Block[] = [];
        try { blocks = await api.searchBlocks(paper.id, `[${number}]`, 30, source?.versionId ?? initialSourceId, true); } catch { blocks = []; }
        let block = pickReferenceBlock({ ...reference, number }, blocks, source?.pages ?? 0);
        if (!block && pane?.parsePage) {
          const totalPages = side === "translated" ? translated?.pages ?? 0 : source?.pages ?? 0;
          for (let pageNumber = totalPages; pageNumber >= 1 && !block; pageNumber -= 1) {
            let pageBlocks = pageCache.get(pageNumber) ?? [];
            if (!pageCache.has(pageNumber)) {
              try {
                const parsed = await pane.parsePage(pageNumber) as unknown as Block[];
                pageBlocks = parsed.map((entry) => ({ ...entry, page: pageNumber - 1 }));
              } catch { pageBlocks = []; }
              pageCache.set(pageNumber, pageBlocks);
            }
            block = pickReferenceBlock({ ...reference, number }, pageBlocks, totalPages);
            if (!block && totalPages > 0 && pageNumber >= Math.ceil(totalPages * 0.6)) {
              block = pageBlocks.find((entry) => new RegExp(`\\[\\s*${number}\\s*\\]`).test(String(entry.text ?? ""))) ?? null;
            }
          }
        }
        if (!block) continue;
        const page = Math.max(1, Number(block.page) + 1);
        const size = sourceApi.current?.pageSize?.(page) ?? { w: 612, h: 792 };
        const top = Number(block.bbox?.[1]);
        const bottom = Number(block.bbox?.[3]);
        const fraction = Number.isFinite(top) && Number.isFinite(bottom) && size.h > 0
          ? Math.max(0, Math.min(1, (top + bottom) / 2 / size.h)) : 0;
        fallback.push({ id: `fallback:${number}`, number, text: String(block.text ?? "").trim(), page, fraction, bbox: block.bbox });
      }
      if (!fallback.length) return false;
      setBibliographyTranslations({});
      setBibliographyMetadata({});
      openBibliographyView();
      setBibliography({ rows: fallback, active: [fallback[0]!.id], side: "source" });
      resolveBibliographyMetadata(fallback[0]!, true);
      return true;
    }
    let selected = matches[matches.length - 1]!;
    if (author && year) {
      const authorPattern = new RegExp(`\\b${escapedAuthor}\\b`, "i");
      const rank = (row: ReferenceEntry) => {
        const head = String(row.text ?? "").slice(0, 50);
        const firstSegment = head.split(/[,.\u3002\uff0c]/, 1)[0] ?? "";
        return authorPattern.test(firstSegment) ? 2 : 1;
      };
      let bestScore = -1;
      for (const row of matches) {
        const score = rank(row);
        if (score >= bestScore) {
          bestScore = score;
          selected = row;
        }
      }
    }
    setBibliographyTranslations({});
    setBibliographyMetadata({});
    openBibliographyView();
    setBibliography({ rows, active: [selected.id], side });
    resolveBibliographyMetadata(selected, true);
    return true;
  };
  const openBibliographyPanel = async (side: "source" | "translated" = activeSide) => {
    const pending: ReferenceEntry = { id: `pending:scan:${side}`, number: "", text: "正在扫描参考文献…", page: 1, fraction: 0 };
    setBibliographyTranslations({});
    setBibliographyMetadata({});
    openBibliographyView();
    setBibliography({ rows: [pending], active: [pending.id], side });
    const rows = await loadReferenceEntries(side);
    if (!rows.length) {
      setBibliography({ rows: [{ ...pending, text: "当前 PDF 未识别到参考文献列表" }], active: [pending.id], side });
      return;
    }
    setBibliography({ rows, active: [rows[0]!.id], side });
  };
  const handleInternalLink = async (side: "source" | "translated", page: number, fraction: number, anchor?: { x: number; y: number }, info?: { page?: number; fraction?: number; x?: number; y?: number; name?: string; reference?: TextReference }) => {
    if (info) {
      const isStructuralDestination = typeof info.name === "string"
        && STRUCTURAL_DESTINATION_PATTERN.test(info.name)
        && !CITATION_DESTINATION_HINT.test(info.name);
      if (!isStructuralDestination) {
        const rows = await loadReferenceEntries(side);
        const query = {
          page,
          fraction,
          ...(typeof info.name === "string" && info.name ? { name: info.name } : {}),
          ...(Number.isFinite(info.x) ? { x: Number(info.x) } : {}),
          ...(Number.isFinite(info.y) ? { y: Number(info.y) } : {}),
        };
        let match = matchLinkedReference(rows as unknown as PdfReferenceRow[], query) as unknown as ReferenceEntry | undefined;
        if (!match && typeof info.name === "string" && info.name) {
          const name = info.name;
          match = rows.find((row) => Array.isArray(row.destinations) && row.destinations.includes(name));
        }
        if (match) {
          setBibliographyTranslations({});
          setBibliographyMetadata({});
          openBibliographyView();
          setBibliography({ rows, active: [match.id], side });
          resolveBibliographyMetadata(match, true);
          return;
        }
        if (info.reference?.kind === "citation") {
          if (await openBibliographyForReference(info.reference, side)) return;
        }
        // PDF link annotations often cover the visible `[13]` text. Their
        // destination name is then the only click target, and publishers use
        // names such as `cite13`, `ref:13`, or `bib_13` instead of exposing a
        // separate text-layer event.
        const citationNumber = typeof info.name === "string"
          ? info.name.match(/(?:cite|citation|ref|reference|bibr|bib)[^0-9]{0,4}(\d{1,3})/i)?.[1]
          : undefined;
        if (citationNumber) {
          const reference: TextReference = {
            kind: "citation", label: `[${citationNumber}]`, number: citationNumber,
            queries: [`[${citationNumber}]`], text: `[${citationNumber}]`, index: 0, length: citationNumber.length + 2,
          };
          if (await openBibliographyForReference(reference, side)) return;
        }
      }
    }
    navigateInternalLink(page, fraction, side);
  };
  /**
   * FEAT-AI-01: a click on `Fig. 2` / `Table 1` / `[12]` without a native PDF
   * link. Resolve it through the block index (canonical caption first, then the
   * in-text spelling), convert the block's bbox to a page fraction and navigate
   * the reader to the matching source location.
   */
  const openTextReference = async (reference: TextReference, anchor?: { x: number; y: number }, side: "source" | "translated" = "source") => {
    if (reference.kind === "citation") {
      // Release any native text range so the citation click is not mistaken
      // for an active selection, while preserving any completed translation.
      try { window.getSelection()?.removeAllRanges(); } catch { /* selection may be unavailable in a webview */ }
      // Open the side panel immediately. Bibliography extraction can scan a
      // long PDF and must not make a citation click appear to do nothing.
    const numbers = referenceNumbers(reference);
    const placeholderRows: ReferenceEntry[] = reference.citationAuthor
      ? [{ id: `pending:${side}:${reference.citationAuthor}:${reference.citationYear ?? ""}`, number: "", text: `引用 ${reference.label} · 正在获取完整条目…`, page: 1, fraction: 0 }]
      : numbers.map((number) => ({
        id: `pending:${side}:${number}`, number, text: `引用 [${number}] · 正在获取完整条目…`, page: 1, fraction: 0,
      }));
      if (placeholderRows.length) {
        setBibliographyTranslations({});
        setBibliographyMetadata({});
        openBibliographyView();
        setBibliography({ rows: placeholderRows, active: [placeholderRows[0]!.id], side });
      }
      void openBibliographyForReference(reference, side).then((resolved) => {
        if (resolved) return;
        setBibliography((current) => current && current.rows.every((row) => row.id.startsWith("pending:"))
          ? { ...current, rows: current.rows.map((row) => ({ ...row, text: `引用 ${reference.label} · 未找到完整参考文献条目` })) }
          : current);
      });
      return;
    }
    let block: Block | null = null;
    for (const query of reference.queries) {
      let rows: Block[] = [];
      try { rows = await api.searchBlocks(paper.id, query, 30, source?.versionId ?? initialSourceId, true); } catch { rows = []; }
      if (!rows?.length) continue;
      block = pickReferenceBlock(reference, rows, source?.pages ?? 0);
      if (block) break;
    }
    if (!block) {
      onToast(`未在原文中找到「${reference.label}」，可能尚未建立段落索引`);
      return;
    }
    const pageOne = Math.max(1, Number(block.page) + 1);
    const size = sourceApi.current?.pageSize?.(pageOne) ?? { w: 612, h: 792 };
    const top = Number(block.bbox[1]), bottom = Number(block.bbox[3]);
    const fraction = Number.isFinite(top) && Number.isFinite(bottom) && size.h > 0
      ? Math.max(0, Math.min(1, (top + bottom) / 2 / size.h))
      : 0;
    // A partial translation may not contain this page, so navigate the source
    // pane instead of rendering a wrong or empty slice.
    const translatedPage = side === "translated" ? toTranslatedPage(pageOne) : null;
    const target: "source" | "translated" = side === "translated" && translatedPage != null ? "translated" : "source";
    navigateInternalLink(target === "translated" ? translatedPage! : pageOne, fraction, target);
  };
  const referenceFraction = bibliographyRowFraction;
  const jumpToBibliographyRow = (row: ReferenceEntry) => {
    if (!bibliography) return;
    jumpToBibliographyRowAt(row, bibliography.side);
  };
  const translateBibliographyRow = async (row: ReferenceEntry) => {
    const text = row.text.trim();
    if (!text) return;
    const requestId = newRequestId();
    setBibliographyTranslations((current) => ({ ...current, [row.id]: { loading: true, text: "", error: "" } }));
    try {
      const result = await api.translateText(text, requestId);
      const answer = String(result?.text ?? "").trim();
      setBibliographyTranslations((current) => ({
        ...current,
        [row.id]: { loading: false, text: answer, error: answer ? "" : "未能翻译这条引用" },
      }));
    } catch (error) {
      setBibliographyTranslations((current) => ({
        ...current,
        [row.id]: { loading: false, text: "", error: selectionTranslationError(error) },
      }));
    }
  };
  const translateBibliographyAbstract = async (row: ReferenceEntry, abstract: string) => {
    const text = abstract.trim();
    if (!text) return;
    const requestId = newRequestId();
    setBibliographyMetadata((current) => ({
      ...current,
      [row.id]: {
        ...(current[row.id] ?? { loading: false, metadata: null, error: "" }),
        abstractTranslation: { loading: true, text: "", error: "" },
      },
    }));
    try {
      const result = await api.translateText(text, requestId);
      const answer = String(result?.text ?? "").trim();
      setBibliographyMetadata((current) => ({
        ...current,
        [row.id]: {
          ...(current[row.id] ?? { loading: false, metadata: null, error: "" }),
          abstractTranslation: { loading: false, text: answer, error: answer ? "" : "未能翻译摘要" },
        },
      }));
    } catch (error) {
      setBibliographyMetadata((current) => ({
        ...current,
        [row.id]: {
          ...(current[row.id] ?? { loading: false, metadata: null, error: "" }),
          abstractTranslation: { loading: false, text: "", error: selectionTranslationError(error) },
        },
      }));
    }
  };
  const copyBibliographyRow = async (row: ReferenceEntry) => {
    try {
      await writeClipboard(row.text);
      onToast("引用已复制");
    } catch {
      onToast("复制引用失败");
    }
  };
  const bibliographyActiveKey = bibliography?.active.join("|") ?? "";
  useEffect(() => {
    if (!bibliography || sideView !== "bibliography" || !bibliographyActiveKey) return;
    const frame = window.requestAnimationFrame(() => {
      const activeRow = document.querySelector<HTMLElement>('.bibliography-sidebar li[aria-current="true"]');
      activeRow?.scrollIntoView?.({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [bibliography, bibliographyActiveKey, sideView]);
  const bibliographyView = bibliography && (
    <section className="bibliography-sidebar" role="region" aria-label="参考文献">
      <header className="bibliography-head">
        <div>
          <strong>参考文献</strong>
          <span className="bibliography-side-label">{bibliography.side === "translated" ? "译文" : "原文"}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="关闭参考文献" onClick={() => {
          setBibliography(null);
          setSideView(previousSideViewRef.current === "translation" && selectionTranslationRef.current ? "translation" : "workspace");
        }}><X size={13} /></button>
      </header>
      <p className="bibliography-hint">点击文内引用会在这里获取摘要。条目可定位到参考文献原文，也可以复制或翻译引用。</p>
      <input type="search" className="bibliography-filter" aria-label="筛选参考文献" placeholder="筛选参考文献…" value={bibliographyQuery} onChange={(event) => setBibliographyQuery(event.target.value)} />
      {bibliography.rows.some((row) => {
        const query = bibliographyQuery.trim().toLowerCase();
        return !query || row.text.toLowerCase().includes(query) || row.number.toLowerCase().includes(query);
      }) ? null : <p className="muted small bibliography-empty">没有匹配的参考文献。</p>}
      <ol className="bibliography-list">
        {bibliography.rows.filter((row) => {
          const query = bibliographyQuery.trim().toLowerCase();
          return !query || row.text.toLowerCase().includes(query) || row.number.toLowerCase().includes(query);
        }).map((row) => {
          const translation = bibliographyTranslations[row.id];
          const metadataState = bibliographyMetadata[row.id];
          const metadata = metadataState?.metadata;
          const abstract = String(metadata?.abstract ?? "").trim();
          const showAbstractTranslation = !!abstract && likelyEnglish(abstract);
          const searchLinks = bibliographySearchLinks(row, metadata);
          return (
            <li key={row.id} className={bibliography.active.includes(row.id) ? "on" : ""} aria-current={bibliography.active.includes(row.id) ? "true" : undefined}>
              <button type="button" className="bibliography-row" onClick={() => {
                if (!row.id.startsWith("pending:") && !metadataState?.metadata && !metadataState?.loading) void resolveBibliographyMetadata(row);
                jumpToBibliographyRow(row);
              }}>
                {row.number && <span className="bibliography-number">[{row.number}]</span>}
                <span className="bibliography-text">{row.text}</span>
              </button>
              {!row.id.startsWith("pending:") && <div className="bibliography-actions">
                <button type="button" className="btn tiny" onClick={(event) => { event.stopPropagation(); jumpToBibliographyRow(row); }}>定位原文</button>
                <button type="button" className="btn tiny" onClick={(event) => { event.stopPropagation(); void copyBibliographyRow(row); }}>复制引用</button>
                <button type="button" className="btn tiny" disabled={translation?.loading} onClick={(event) => { event.stopPropagation(); void translateBibliographyRow(row); }}>
                  {translation?.loading ? "翻译中…" : translation?.text ? "重新翻译" : "翻译引用"}
                </button>
                {!metadataState?.loading && !metadata && <button type="button" className="btn tiny" onClick={(event) => { event.stopPropagation(); void resolveBibliographyMetadata(row); }}>获取摘要</button>}
                {row.url && /^https?:\/\//i.test(row.url) && <a className="bibliography-link" href={row.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>打开来源</a>}
              </div>}
              {translation?.error && <p className="bibliography-translation-error" role="alert">{translation.error}</p>}
              {translation?.text && <p className="bibliography-translation"><span>译文</span>{translation.text}</p>}
              {metadataState?.loading && <p className="bibliography-metadata-status">正在获取论文摘要…</p>}
              {metadataState?.error && <div className="bibliography-metadata-error" role="alert"><span>{metadataState.error}</span><button type="button" className="btn tiny" onClick={(event) => { event.stopPropagation(); void resolveBibliographyMetadata(row); }}>重试</button></div>}
              {metadataState?.error && searchLinks.length > 0 && <div className="bibliography-search-fallback"><span>找不到摘要时可继续搜索</span>{searchLinks.map((link) => <a key={link.label} href={link.href} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>{link.label}</a>)}</div>}
              {metadata && <section className="bibliography-metadata" aria-label="论文摘要">
                {metadata.title && <h3>{metadata.title}</h3>}
                {metadata.citation_count != null ? (
                  <div className="bibliography-citation-row">
                    <span className="bibliography-citation-badge">
                      引用量 {metadata.citation_count.toLocaleString()}{metadata.citation_source ? ` · ${metadata.citation_source}` : ""}
                    </span>
                    {metadata.citation_url && <a className="bibliography-link" href={metadata.citation_url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>查看引用数据</a>}
                  </div>
                ) : (
                  <div className="bibliography-citation-row">
                    <span className="bibliography-citation-badge muted">引用量暂未收录</span>
                    {searchLinks[0] && <a className="bibliography-link" href={searchLinks[0].href} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>去 {searchLinks[0].label} 查看</a>}
                  </div>
                )}
                {(metadata.authors || metadata.year || metadata.venue) && <p className="bibliography-metadata-meta">{[metadata.authors, metadata.year, metadata.venue].filter(Boolean).join(" · ")}</p>}
                {abstract ? <>
                  <div className="bibliography-abstract-head"><span>摘要</span>{showAbstractTranslation && <button type="button" className="btn tiny" disabled={metadataState?.abstractTranslation?.loading} onClick={(event) => { event.stopPropagation(); void translateBibliographyAbstract(row, abstract); }}>{metadataState?.abstractTranslation?.loading ? "翻译中…" : metadataState?.abstractTranslation?.text ? "重新翻译摘要" : "翻译摘要"}</button>}</div>
                  <p className="bibliography-abstract">{abstract}</p>
                  {metadataState?.abstractTranslation?.error && <p className="bibliography-translation-error" role="alert">{metadataState.abstractTranslation.error}</p>}
                  {metadataState?.abstractTranslation?.text && <p className="bibliography-translation"><span>摘要译文</span>{metadataState.abstractTranslation.text}</p>}
                </> : <>
                  <p className="bibliography-metadata-status">未找到摘要，可打开来源或继续搜索。</p>
                  {searchLinks.length > 0 && <div className="bibliography-search-fallback"><span>搜索这篇论文</span>{searchLinks.map((link) => <a key={link.label} href={link.href} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>{link.label}</a>)}</div>}
                </>}
              </section>}
            </li>
          );
        })}
      </ol>
    </section>
  );
  const pinPreview = () => {
    if (!preview?.src) return;
    setPinned({ page: preview.page, fraction: preview.fraction, src: preview.src, x: Math.max(20, window.innerWidth - 360), y: Math.max(80, window.innerHeight - 280), side: preview.side });
    setPreview(null);
  };
  const startPinDrag = (event: ReactPointerEvent) => {
    if (!pinned) return;
    event.preventDefault();
    pinDrag.current = { dx: event.clientX - pinned.x, dy: event.clientY - pinned.y };
  };
  const copyQuick = async () => {
    if (!quickResult?.answer.trim()) return;
    try { await writeClipboard(quickResult.answer); onToast("已复制"); }
    catch { onToast("复制失败"); }
  };
  const saveQuickAsAnnotation = async () => {
    if (!quickResult || !selection || !quickResult.answer.trim()) return;
    const answer = quickResult.answer.trim();
    const saved = await addHighlight("yellow", answer, "highlight");
    if (saved) {
      setQuickResult(null);
      onToast("已存入高亮批注");
    }
  };
  const saveSelectionTranslationAsAnnotation = async () => {
    const current = selectionTranslationRef.current;
    if (!current || !current.answer.trim()) return;
    const saved = await addHighlight("yellow", current.answer.trim(), "highlight", current.selection);
    if (saved) {
      selectionTranslationRef.current = null;
      setSelectionTranslation(null);
      setSideView((current) => current === "translation" ? "workspace" : current);
      onToast("已存入高亮批注");
    }
  };
  const promoteQuickToChat = () => {
    if (!quickResult) return;
    const quote = quickResult.quote.slice(0, 140);
    setQuickResult(null);
    setTab("ai");
    setSideView("workspace");
    setSideOpen(true);
    setAiQuestion(`关于这段原文：“${quote}”，请继续深入解释。`);
    setTimeout(() => composer.current?.focus(), 0);
  };
  const startRangeTranslation = () => {
    const value = translateRange.trim();
    if (!PAGE_RANGE_PATTERN.test(value)) { setTranslateRangeError("格式如 1-5, 8"); return; }
    const total = source?.pages ?? 0;
    for (const part of value.split(",")) {
      const [rawStart, rawEnd] = part.trim().split("-");
      const start = Number(rawStart), end = Number(rawEnd ?? rawStart);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start || (total > 0 && end > total)) {
        setTranslateRangeError(`页码需在 1–${total || "总页数"} 之间，且起始页不大于结束页`);
        return;
      }
    }
    setTranslateRangeError("");
    setTranslateRangeOpen(false);
    void startTranslate(value);
  };

  const addHighlight = async (color: string, text = "", styleOverride?: AnnotationStyle, explicitSelection?: Selection): Promise<boolean> => {
    const targetSelection = explicitSelection ?? selectionRef.current ?? selection;
    if (!targetSelection) return false;
    if (annotationSavingRef.current) return false;
    annotationSavingRef.current = true;
    annotationTokenRef.current += 1;
    const saveToken = annotationTokenRef.current;
    setAnnotationError("");
    const targetIdentity = selectionIdentity(targetSelection);
    const versionId = targetSelection.side === "source" ? source?.versionId : translated?.versionId;
    // Annotations are stored in SOURCE-page space; a translated pane may be a
    // partial subset (BUG-01), so convert subset page → source page first.
    const pageForAnnotation = (panePageOne: number) => targetSelection.side === "translated"
      ? sourcePageForTranslated(pageMapRef.current, panePageOne - 1) + 1
      : panePageOne;
    const extraSlices = (targetSelection.extraSlices ?? []).map((slice) => ({
      page: pageForAnnotation(slice.page) - 1,
      rects: slice.rects,
    }));
    try {
      await api.addAnnotation({
        paper_id: paper.id,
        page: pageForAnnotation(targetSelection.page) - 1,
        rects: targetSelection.rects,
        quote: targetSelection.quote,
        color,
        comment: text,
        // Batch G8: the chosen highlighter/underline/strikeout rides along.
        style: styleOverride ?? annotationStyle,
        version_kind: targetSelection.side,
        version_id: versionId,
        ...(extraSlices.length ? { extra_slices: extraSlices } : {}),
      });
      const current = selectionRef.current;
      if (saveToken === annotationTokenRef.current && current && selectionIdentity(current) === targetIdentity) {
        setAnnotationDraft("");
        setAnnotating(false);
        setAnnotationError("");
        setClipboardFallback(null);
        setSelection(null);
        selectionRef.current = null;
        combinedSelectionRef.current = null;
        setCombinedSelection(null);
      }
      await reloadAnnotations();
      onToast(extraSlices.length ? "已保存跨页划线" : "已保存划线");
      return true;
    } catch (error) {
      if (saveToken === annotationTokenRef.current) setAnnotationError(cleanIpcError(error, "保存批注失败"));
      return false;
    } finally {
      annotationSavingRef.current = false;
    }
  };

  /**
   * Batch G8 · C10: 「插入精读笔记」 appends a quote block with a `[p.X](#p-X)`
   * back-link (plus the comment as a sub-bullet) through `append_note`, after
   * flushing any in-flight note draft so autosave cannot overwrite it.
   */
  const insertAnnotationNote = async (annotation: Annotation) => {
    const quote = annotation.quote.trim();
    if (!quote) { onToast("这条批注没有可引用的原文"); return; }
    const page = (annotation.source_page ?? annotation.page) + 1;
    const comment = annotation.comment.trim();
    const block = `\n> ${quote} [p.${page}](#p-${page})\n${comment ? `- 批注：${comment}\n` : ""}`;
    try {
      if (!await flushNoteDraft()) return;
      const fresh = await api.appendNote(paper.id, block);
      acceptAppendedNote(fresh);
      onToast("已插入精读笔记");
    } catch (e) {
      onToast(`插入笔记失败：${cleanIpcError(e, "插入笔记失败")}`);
    }
  };

  const ask = async (kind: "explain" | "summary" | "ask" | "translate", explicit?: string) => {
    if (aiRequest.current) return;
    const submittedQuestion = aiQuestion;
    const questionRevision = aiQuestionRevision.current;
    let attachedSelection: Selection | null = null;
    let question = explicit ?? aiQuestion;
    if (kind === "ask" && explicit === undefined) {
      const built = composerQuestionWithQuote(aiQuestion);
      question = built.question;
      attachedSelection = built.usedSelection;
    }
    if (!question.trim() && kind !== "summary") return;
    if (kind === "summary") question = `总结第 ${page} 页的主要内容，并列出关键结论。`;
    if (kind === "explain" && explicit === undefined && selection) question = `解释这段原文：${selection.quote}`;
    if (kind === "translate") {
      if (!selection) return;
      question = selection.quote;
    }
    setTab("ai");
    setSideView("workspace");
    aiRequest.current = newRequestId();
    setLive({ question, answer: "", sources: [] });
    setAiBusy(true);
    setAiError(null);
    // A freshly sent question always re-arms the sticky-bottom transcript.
    stickToBottom.current = true;
    setShowJumpToBottom(false);
    scrollChatToBottom();
    try {
      if (kind === "summary" && source && sourceApi.current) {
        const blocks = await sourceApi.current.parsePage(page);
        if (blocks.length) { await api.setBlocks(paper.id, source.versionId, page - 1, blocks); setTextRevision((value) => value + 1); }
      }
      const targetPage = kind === "summary"
        ? page - 1
        : kind === "explain" && selection
          ? (selection.side === "translated" ? sourcePageForTranslated(pageMapRef.current, selection.page - 1) : selection.page - 1)
          : scope === "page"
            ? attachedSelection
              ? (attachedSelection.side === "translated" ? sourcePageForTranslated(pageMapRef.current, attachedSelection.page - 1) : attachedSelection.page - 1)
              : page - 1
            : undefined;
      const result = (kind === "translate"
        ? await api.aiRun({ request_id: aiRequest.current!, paper_id: paper.id, question, kind: "translate", version_id: source?.versionId, thinking: chatThinking })
        : await api.aiRun({ request_id: aiRequest.current!, paper_id: paper.id, question, page: targetPage, scope, include_history: includeHistory, kind, version_id: source?.versionId, thinking: chatThinking })) as { answer: string; sources: Source[]; warnings?: string[]; reasoning?: string };
      // Keep the streamed reasoning if an older backend omits it in the final
      // payload; `refreshAiHistory` then swaps in the persisted `chats.reasoning`.
      setLive((current) => ({ question, answer: result.answer, sources: result.sources, warnings: result.warnings, reasoning: result.reasoning ?? current?.reasoning }));
      await refreshAiHistory();
      setLive(null);
      if (kind === "ask" && aiQuestionRevision.current === questionRevision && aiQuestion === submittedQuestion) setAiQuestion("");
      if (attachedSelection && selectionRef.current && selectionIdentity(selectionRef.current) === selectionIdentity(attachedSelection)) {
        setSelection(null);
        selectionRef.current = null;
        combinedSelectionRef.current = null;
        setCombinedSelection(null);
      }
    } catch (e) {
      setAiError(humanizeAiError(e));
      setLive(null);
    } finally {
      aiRequest.current = null;
      setAiBusy(false);
    }
  };

  const translateSelection = () => {
    const current = selectionRef.current ?? selection;
    if (!current) return;
    beginSelectionTranslation(current);
  };

  const quoteSelection = () => {
    if (combinedSelectionRef.current) {
      quoteCombinedSelection();
      return;
    }
    if (!selection) return;
    setAiQuestion(`关于选段“${selection.quote.slice(0, 140)}”：`);
    setTab("ai");
    setSideView("workspace");
    setSideOpen(true);
    setSelection(null);
    setTimeout(() => composer.current?.focus(), 0);
  };

  /** Text captured inside a marquee box (empty when the box only covers a figure). */
  const selectionText = selection ? (selection.area ? (selection.areaText || "").trim() : selection.quote.trim()) : "";
  const copySelection = async () => {
    const current = selectionRef.current ?? selection;
    if (!current) return;
    const combined = !current.area ? combinedSelectionRef.current : null;
    const text = current.area
      ? (current.areaText || "").trim()
      : combined
        ? (combined.copyText ?? combined.parts?.join("\n") ?? normalizeSelectedText(combined.quote))
        : (normalizeSelectedText(current.quote) || current.quote);
    if (!text.trim()) return;
    try {
      await writeClipboard(text);
      onToast(current.area ? "已复制框选文字" : "已复制选段");
      setClipboardFallback(null);
      setSelection(null);
      selectionRef.current = null;
      combinedSelectionRef.current = null;
      setCombinedSelection(null);
    } catch {
      setClipboardFallback(text);
      onToast("复制失败，请手动选择复制");
    }
  };
  const copyWithToast = async (text: string, label: string) => {
    try {
      await writeClipboard(text);
      onToast(`已复制${label}`);
    } catch (e) {
      onToast(`复制${label}失败：${cleanIpcError(e, "剪贴板不可用")}`);
    }
  };
  /** Region → vision: crop the rendered canvas and ask the multimodal model. */
  const areaAsk = (mode: "chart" | "latex" | "table") => visionAsk(mode);

  const jumpToSource = async (sourceItem: Source) => {
    const target = sourceItem.page + 1;
    if (sourceItem.version_id && sourceItem.version_id !== source?.versionId) {
      await chooseSource(sourceItem.version_id, target, 0, sourceItem.bbox, mode === "dual");
      return;
    }
    jumpTo(target, 0, sourceItem.bbox);
    setMode((current) => current === "translated" ? "dual" : current);
  };

  const chooseTranslatedVersion = (versionId: string) => {
    setTranslatedVersionId(versionId);
    setTranslated(null);
    setSelection(null);
    setAnnotationDraft("");
    chooseActive("translated");
  };

  const goToAnnotation = async (annotation: Annotation) => {
    if (isAmbiguousLegacyAnnotation(annotation)) {
      onToast("无法定位这条旧批注所属的附件版本，请重新确认附件后再跳转");
      return;
    }
    const target = (annotation.source_page ?? annotation.page) + 1;
    const fraction = annotation.rects[0]?.y ?? 0;
    if (annotation.version_kind === "source") {
      if (annotation.version_id && annotation.version_id !== source?.versionId) {
        await chooseSource(annotation.version_id, target, fraction, undefined, mode === "dual");
        return;
      }
      setMode((current) => current === "dual" ? current : "source");
      chooseActive("source");
      jumpTo(target, fraction);
      return;
    }
    const version = translatedVersions.find((item) => item.id === (annotation.version_id ?? translatedVersion?.id));
    if (!version) return;
    if (version.source_version_id && version.source_version_id !== source?.versionId) {
      if (!await chooseSource(version.source_version_id, target, fraction, undefined, mode === "dual")) return;
    }
    if (version.id !== translatedVersion?.id) chooseTranslatedVersion(version.id);
    remember(target, fraction);
    setMode((current) => current === "dual" ? current : "translated");
    chooseActive("translated");
    if (version.id === translatedVersion?.id) goToTranslated(target, fraction);
  };

  const updateActiveAnnotation = async (patch: Partial<Annotation>, successMessage?: string): Promise<boolean> => {
    const current = activeAnnotation;
    if (!current) return false;
    try {
      await api.updateAnnotation(current.annotation.id, patch);
      await reloadAnnotations();
      setActiveAnnotation((value) => value && value.annotation.id === current.annotation.id
        ? { ...value, annotation: { ...value.annotation, ...patch } }
        : value);
      if (successMessage) onToast(successMessage);
      return true;
    } catch (error) {
      onToast(`更新批注失败：${cleanIpcError(error, "更新批注失败")}`);
      return false;
    }
  };
  const saveActiveAnnotationComment = async () => {
    const current = activeAnnotation;
    if (!current) return;
    try {
      await api.updateAnnotation(current.annotation.id, { comment: annotationDraft });
      await reloadAnnotations();
      setActiveAnnotation(null);
      onToast("批注已保存");
    } catch (error) {
      onToast(`保存批注失败：${cleanIpcError(error, "保存批注失败")}`);
    }
  };
  const copyAnswer = async (text: string) => {
    try { await writeClipboard(text); onToast("回答已复制"); } catch (e) { onToast(`复制失败：${cleanIpcError(e, "剪贴板不可用")}`); }
  };
  const saveAnswer = async (text: string, sources: Source[]) => {
    try {
      // NOTE-01/07: revision-checked flush before append_note so the appended
      // content cannot be overwritten by a later stale autosave.
      if (!await flushNoteDraft()) return;
      const fresh = await api.appendNote(paper.id, `AI 阅读记录\n${text}\n\n原文依据：${sources.map((item) => `[${item.n}] 第 ${item.page + 1} 页 ${item.text}`).join("\n")}`);
      acceptAppendedNote(fresh);
      onToast("回答已保存到笔记");
    } catch (e) { onToast(cleanIpcError(e, "保存到笔记失败")); }
  };
  const exportAnswer = async (text: string, sources: Source[]) => {
    try {
      await api.saveText("论文阅读记录.md", `# ${paper.title}\n\n${text}\n\n${sources.map((item) => `[${item.n}] 第 ${item.page + 1} 页：${item.text}`).join("\n")}`);
    } catch (e) { onToast(cleanIpcError(e, "导出回答失败")); }
  };

  const messages = useMemo(() => [...aiHistory].reverse(), [aiHistory]);
  /** Default: collapse the digest to one compact bar once a chat history exists. */
  const digestCollapsed = digestExpanded === null ? aiHistory.length > 0 : !digestExpanded;
  /** Effective hand tool: latched by H, or held with Space. */
  const handMode = tool === "hand" || spaceHand;
  /**
   * Batch G6 · C08: sticky-bottom chat scroll. `scrollTo` is skipped while the
   * user reads older turns; `回到底部` restores the stick.
   */
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const element = chatRef.current;
    stickToBottom.current = true;
    setShowJumpToBottom(false);
    if (!element) return;
    try { element.scrollTo({ top: element.scrollHeight, behavior }); }
    catch { element.scrollTop = element.scrollHeight; }
  }, []);
  const handleChatScroll = useCallback(() => {
    const near = isNearScrollBottom(chatRef.current);
    stickToBottom.current = near;
    setShowJumpToBottom(!near);
  }, []);
  useEffect(() => {
    // New turns and streaming deltas follow the transcript only when the user
    // has not deliberately scrolled up.
    if (!stickToBottom.current) return;
    const element = chatRef.current;
    if (!element) return;
    try { element.scrollTo({ top: element.scrollHeight, behavior: "smooth" }); }
    catch { element.scrollTop = element.scrollHeight; }
  }, [aiHistory.length, live?.answer, live?.reasoning, aiBusy]);
  useEffect(() => {
    if (active) return;
    setSelection(null);
    setQuickResult(null);
    setShowTranslateMenu(false);
    setMoreOpen(false);
    setShortcutsOpen(false);
    setSpaceHand(false);
  }, [active]);
  // Rotating re-runs fit-width once the pane has re-measured the new viewport.
  useEffect(() => {
    if (!active) return;
    const id = requestAnimationFrame(() => applyFit());
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotation, active]);
  // Space-to-pan: held down only outside form fields, never while idle-typing.
  useEffect(() => {
    if (!active) return;
    const down = (event: KeyboardEvent) => {
      if (event.key !== " " || event.repeat || event.isComposing || event.keyCode === 229 ||
        hasOpenDialog()) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (isEditableTarget(target)) return;
      if (target?.closest?.("button, a, summary, [role='button'], [role='menuitem'], [role='tab']")) return;
      if (!source) return;
      event.preventDefault();
      setSpaceHand(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceHand(false);
    };
    window.addEventListener("keydown", down);
    const blur = () => setSpaceHand(false);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [active, source]);
  const contextAnchorOf = () => { const rect = contextButton.current?.getBoundingClientRect(); if (rect) setContextAnchor({ x: rect.left + rect.width / 2, y: rect.bottom }); };
  const handleFindResults = useCallback((matches: FindMatch[], index: number) => { setFindMatches(matches); setFindIndex(index); }, []);
  /** Header/title of the in-place bubble, including the new claim check (FEAT-AI-05). */
  const quickTitle = quickResult?.kind === "claim" ? "核查原文依据" : quickResult?.imageDataUrl ? "多模态解读" : quickResult?.kind === "translate" ? "就地译文" : "就地释义";
  const quickPlaceholder = quickResult?.kind === "claim" ? "正在检索原文证据…" : quickResult?.kind === "translate" ? "正在翻译…" : "正在解释…";
  /**
   * Batch G3 · C05: the selection toolbar sits above the selected text when the
   * viewport allows it and BELOW the text otherwise — it never flips onto the
   * selection the way the old fixed `above` anchor could.
   */
  const selectionToolbarAnchor = (() => {
    const rect = selection?.anchorRect;
    const x = rect ? rect.left + rect.width / 2 : (selection?.anchor?.x ?? window.innerWidth / 2);
    const fallbackY = selection?.anchor?.y ?? window.innerHeight * 0.32;
    if (!rect) return { x, y: fallbackY, placement: "above" as const };
    const roomAbove = rect.top - FLOATING_BOUNDS_TOP > 190;
    return roomAbove
      ? { x, y: rect.top, placement: "above" as const }
      : { x, y: rect.top + rect.height, placement: "below" as const };
  })();

  if (loading) return <div className="reader loading">正在打开论文…</div>;
  if (error || !source) {
    return <div className="reader metadata-reader">
      <header className="reader-head">
        {onToggleNav && <button className="icon-btn" aria-label="打开论文库导航" onClick={onToggleNav}><Menu size={17} /></button>}
        <button className="btn ghost" onClick={onBack}><ArrowLeft size={16} />论文库</button>
        <button className="btn tiny" onClick={() => setEditing(true)}><Pencil size={14} />编辑资料</button>
      </header>
      {editing && <PaperEditor paper={paper} desktopActions={desktopActions} onClose={() => setEditing(false)} onSaved={(fresh) => { onChanged(fresh); setEditing(false); }} />}
      <div className="metadata-body">
        <h2>{paper.title}</h2>
        <p className="muted">{paper.authors}</p>
        {Array.isArray(paper.source_urls) && paper.source_urls.some((url) => /^https?:\/\//i.test(url)) && (
          <section className="source-urls" role="region" aria-label="论文来源网页">
            <h3>论文来源网页</h3>
            <ul>
              {paper.source_urls.filter((url) => /^https?:\/\//i.test(url)).map((url) => (
                <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></li>
              ))}
            </ul>
          </section>
        )}
        {error ? <>
          <p role="alert">打开 PDF 失败：{error}</p>
          <button className="btn tiny" onClick={() => retrySource((value) => value + 1)}>重新打开原文</button>
        </> : <p className="muted">此条目没有可用的 PDF，元数据和笔记已保存。</p>}
        {paper.short_note && <p className="paper-short-note">速记：{paper.short_note}</p>}
        {paper.abstract && <p>{paper.abstract}</p>}
        <section className="note-workspace">
          <div className="note-head">
            <h3>整篇阅读笔记</h3>
            <span className={`note-state ${noteState}`} role="status">{noteState === "saving" ? "保存中…" : noteState === "saved" ? "已保存" : noteState === "error" ? "保存失败" : "600ms 自动保存"}</span>
          </div>
          {noteDraftRecovery}
          {noteConflictActions}
          <div className="note-tools">
            <button className="btn tiny" onClick={applyNoteTemplate}>+ 套用精读模板</button>
            <button className="btn tiny" onClick={() => { setNotePreview(false); insertNoteText(`[p.${page}]`); }}>+ 引用当前页 p.{page}</button>
          </div>
          <textarea ref={noteArea} className="note-editor" aria-label="整篇阅读笔记" rows={8} value={noteDraft}
            placeholder="边读边写…支持 Markdown，停止输入 600ms 后自动保存"
            onChange={(event) => { setNoteDraft(event.target.value); scheduleNoteSave(event.target.value); }} />
        </section>
        <ImportedFiles paperId={paper.id} files={files} onOpen={chooseSource} onError={(message) => { onToast(message); noteSettingsHint(message); }} />
      </div>
    </div>;
  }

  const activeSideView: "workspace" | "translation" | "bibliography" =
    sideView === "bibliography" && bibliography
      ? "bibliography"
      : sideView === "translation" && selectionTranslation
        ? "translation"
        : "workspace";

  return (
    <div className={`reader${zenMode ? " zen" : ""}`} data-zen={zenMode ? "true" : "false"} data-rotation={rotation} data-hand={handMode ? "true" : "false"} data-tool={tool}
      onPointerMove={zenMode && zenPeek ? (event) => {
        if (moreOpen || showTranslateMenu || paperMenuOpen) return;
        if (event.target instanceof Element && event.target.closest(".floating-layer")) return;
        if (event.target instanceof Element && !event.target.closest(".reader-head, .zen-reveal")) setZenPeek(false);
      } : undefined}
      onPointerLeave={zenMode && zenPeek ? () => { if (!moreOpen && !showTranslateMenu && !paperMenuOpen) setZenPeek(false); } : undefined}>
      {editing && <PaperEditor paper={paper} onClose={() => setEditing(false)} onSaved={(fresh) => { onChanged(fresh); setEditing(false); }} />}
      {/* Batch G7: 12px top hot-zone reveals the header while in 禅模式. */}
      {zenMode && <button className="zen-reveal" aria-label="显示阅读工具栏" onPointerEnter={() => setZenPeek(true)} onClick={() => setZenPeek(true)} />}
      <header className={`reader-head head-3${zenMode ? " zen-head" : ""}${zenMode && zenPeek ? " peek" : ""}`}>
        {/* ---- left zone: navigation · title · version · status ---- */}
        <div className="head-zone head-left">
          {onToggleNav && <button className="icon-btn" aria-label="打开论文库导航" onClick={onToggleNav}><Menu size={17} /></button>}
          <button className="icon-btn" aria-label="返回论文库" title="返回论文库" onClick={onBack}><ArrowLeft size={17} /></button>
          <button className={navTab ? "icon-btn on" : "icon-btn"} aria-label="目录与页面导航" aria-pressed={!!navTab} title="目录大纲 / 页面缩略图 / 图表画廊" onClick={() => setNavTab(navTab ? null : "outline")}><ListTree size={16} /></button>
          <div className="reader-title" title={paper.title}>{paper.title}</div>
          {sourceVersions.length > 1 && <select className="select compact" aria-label="原文附件" value={source.versionId} onChange={(event) => chooseSource(event.target.value)}>
            {sourceVersions.map((version, index) => <option key={version.id} value={version.id} disabled={version.available === false}>{files.find((file) => file.version_id === version.id)?.title || `PDF ${index + 1}`}{version.historical ? (version.available === false ? "（历史版本，原件缺失）" : "（历史版本）") : index === 0 ? "（主文档）" : ""}</option>)}
          </select>}
          {translatedForSource.length > 1 && <select className="select compact" aria-label="译文版本" value={translatedVersion?.id} onChange={(event) => chooseTranslatedVersion(event.target.value)}>
            {translatedForSource.map((version, index) => <option key={version.id} value={version.id}>{`译文 ${index + 1}${index === 0 ? "（最新）" : ""} · ${new Date(version.created_at).toLocaleDateString()}`}</option>)}
          </select>}
          {/* A healthy indexed PDF keeps the header clean: the capsule only shows
              for a scan page or when opened from ⋯ 更多工具. */}
          {parsePillPinned && <DocumentParsing key={source.versionId} paperId={paper.id} versionId={source.versionId} pages={source.pages} page={page} pane={sourceApi} source={{ url: source.url, bytes: source.bytes }} onIndexed={() => setTextRevision((value) => value + 1)} hasText={currentPageHasText} />}
        </div>

        {/* ---- centre zone: view mode · page · zoom (never squeezed) ---- */}
        <div className="head-zone head-center">
          {narrow && mode === "dual" && <div className="mode-switch pane-switch" role="group" aria-label="单栏切换">
            <button className={activeSide === "source" ? "on" : ""} onClick={() => chooseActive("source")}>原文</button>
            <button className={activeSide === "translated" ? "on" : ""} onClick={() => chooseActive("translated")}>译文</button>
          </div>}
          <div className="mode-switch">
            <button className={mode === "source" ? "on" : ""} onClick={() => switchMode("source")}>原文</button>
            <button className={mode === "dual" ? "on" : ""} disabled={!translated} onClick={() => switchMode("dual")}>对照</button>
            <button className={mode === "translated" ? "on" : ""} disabled={!translated} title={translated ? "" : "尚未生成译文"} onClick={() => switchMode("translated")}>译文</button>
          </div>
          {/* Batch G6 · C08: dual-pane sync-scroll lock. */}
          {mode === "dual" && <button className={syncLock ? "icon-btn sync-lock on" : "icon-btn sync-lock"} aria-label="同步滚动" aria-pressed={syncLock}
            title={syncLock ? "同步滚动已开启：两栏按段落联动（点击可左右独立对照）" : "同步滚动已关闭：两栏可各自停在不同的定理/附录"}
            onClick={() => setSyncLock((value) => !value)}>{syncLock ? <Lock size={14} /> : <Unlock size={14} />}</button>}
          <div className="page-nav">
            <button className="icon-btn" aria-label="上一页" onClick={() => navigate(Math.max(1, page - 1))}><ChevronLeft size={16} /></button>
            <input aria-label="跳转页码" inputMode="numeric" value={pageInput} onChange={(event) => setPageInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                const raw = pageInput.trim();
                const target = Number(raw);
                if (!/^\d+$/.test(raw) || !Number.isSafeInteger(target) || target < 1 || target > source.pages) {
                  onToast(`请输入 1 到 ${source.pages} 之间的整数页码`);
                  setPageInput(String(page));
                  event.currentTarget.select();
                  return;
                }
                setPageInput(String(target));
                navigate(target);
              }}
              onBlur={() => {
                const raw = pageInput.trim();
                const target = Number(raw);
                if (/^\d+$/.test(raw) && Number.isSafeInteger(target) && target >= 1 && target <= source.pages) {
                  setPageInput(String(target));
                  if (target !== page) navigate(target);
                } else {
                  setPageInput(String(page));
                }
              }} />
            <span className="muted">/ {source.pages}</span>
            <button className="icon-btn" aria-label="下一页" onClick={() => navigate(Math.min(source.pages, page + 1))}><ChevronRight size={16} /></button>
          </div>
          <div className="zoom-group">
            <button className="icon-btn" aria-label="缩小" onClick={() => zoomTo(scale / 1.2)}><Minus size={15} /></button>
            <select className="select compact zoom-select" aria-label="缩放比例" value={zoomValue(scale, zoomMode)} onChange={(event) => {
              const choice = event.target.value;
              if (choice === "fit-width" || choice === "fit-page") { setZoomMode(choice); return; }
              if (choice === "current") return;
              setZoomMode("custom");
              zoomTo(Number(choice));
            }}>
              <option value="current" disabled>{Math.round(scale * 100)}%</option>
              <option value="fit-width">适应页宽{zoomMode === "fit-width" ? `（${Math.round(scale * 100)}%）` : ""}</option>
              <option value="fit-page">适应整页{zoomMode === "fit-page" ? `（${Math.round(scale * 100)}%）` : ""}</option>
              {[0.4, 0.5, 0.75, 1, 1.15, 1.25, 1.5, 2, 3, 4].map((value) => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}
            </select>
            <button className="icon-btn" aria-label="放大" onClick={() => zoomTo(scale * 1.2)}><Plus size={15} /></button>
            <span className="zoom-sep" aria-hidden="true" />
            <button className={zoomMode === "fit-width" ? "btn tiny fit-width-btn on" : "btn tiny fit-width-btn"}
              aria-label="一键适应页宽" aria-pressed={zoomMode === "fit-width"}
              title="自动适配当前栏宽（W / Ctrl+0）" onClick={() => setZoomMode("fit-width")}>
              <MoveHorizontal size={14} /><span>适配页宽</span>
            </button>
          </div>
        </div>

        {/* ---- right zone: efficiency + AI actions ---- */}
        <div className="head-zone head-right">
          <button className={`reader-extra-tool pill-toggle${autoTranslateSelection ? " on" : ""}`}
            aria-label="划词即译" aria-pressed={autoTranslateSelection}
            title="选中 2~1800 字后自动弹出快速译文（走快速通路，不写入对话记录）"
            onClick={() => { setAutoTranslateSelection((value) => !value); autoTranslatedSelectionKeyRef.current = ""; }}>
            <Languages size={13} /><span>划词即译</span>
          </button>
          <button className={`reader-extra-tool pill-toggle${selectionToolbarEnabled ? " on" : ""}`}
            aria-label="选区工具栏" aria-pressed={selectionToolbarEnabled}
            title="选中文字时显示批注 / 翻译 / 解释 / 核查 / 引用 / 复制工具栏"
            onClick={() => setSelectionToolbarEnabled((value) => !value)}>
            <PanelRightOpen size={13} /><span>选区工具栏</span>
          </button>
          <div className="translate-wrap reader-extra-tool" ref={translateWrapRef}>
            <button ref={translateBtnRef} className="btn primary" title="翻译当前原文附件" onClick={() => (translated ? toggleTranslateMenu() : void startTranslate(undefined))} disabled={!!job}>
              <Languages size={15} />{job ? phaseLabel(job) : translated ? "重新翻译" : "翻译全文"}
            </button>
            <button className="icon-btn translate-chevron" aria-label="翻译选项" title="翻译选项：当前页 / 指定页码范围 / 全文" aria-expanded={showTranslateMenu} onClick={toggleTranslateMenu} disabled={!!job}><ChevronDown size={15} /></button>
          </div>
          {job && <button className="btn tiny ghost" onClick={() => job && api.cancelJob(job.id)}><Square size={13} />取消</button>}
          <button className={tool === "area" ? "btn tiny on frame-btn reader-extra-tool" : "btn tiny frame-btn reader-extra-tool"} aria-label={areaLocked ? "连续框选已锁定" : "框选模式"} aria-pressed={tool === "area"} title={areaLocked ? "连续框选已锁定：再次点击或按 Esc 退出" : "框选模式：单击开启单次框选，双击锁定连续框选（Alt 用于追加多个文本片段，手写笔侧键仍可用）"} onClick={toggleAreaTool}>{areaLocked ? <Lock size={13} /> : <Square size={13} />}{areaLocked ? "连续框选" : "框选"}</button>
          {/* Batch G7: hand pan · 90° rotation · zen mode · cheat-sheet · theme. */}
          <button className={handMode ? "btn tiny on hand-btn reader-extra-tool" : "btn tiny hand-btn reader-extra-tool"} aria-label="抓手工具" aria-pressed={handMode}
            title={handMode ? "抓手已开启：拖拽平移页面（H 关闭 / 空格临时）" : "抓手平移（H 切换 / 按住空格临时）"}
            onClick={() => setTool(tool === "hand" ? "select" : "hand")}><Hand size={13} />抓手</button>
          <button className="icon-btn reader-extra-tool" aria-label="向右旋转 90°" title={`向右旋转 90°（R）· 当前 ${rotation}°`} onClick={() => setRotation((current) => ((current + 90) % 360) as Rotation)}><RotateCw size={15} /></button>
          <button className={zenMode ? "icon-btn on zen-btn reader-extra-tool" : "icon-btn zen-btn reader-extra-tool"} aria-label="禅模式" aria-pressed={zenMode} title="专注阅读：隐藏标签页、目录与侧栏（F 切换 / Esc 退出）" onClick={() => setZenMode((value) => !value)}>{zenMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
          <button className="icon-btn shortcuts-btn reader-extra-tool" aria-label="键盘快捷键" title="键盘快捷键（?）" onClick={() => setShortcutsOpen(true)}><Keyboard size={15} /></button>
          <button className="icon-btn theme-btn reader-extra-tool" aria-label="切换配色主题" title={`配色主题：${THEME_MODE_LABELS[theme.mode]}（点击循环：浅色 → 护眼暖纸 → 深色 → 跟随系统）`}
            onClick={theme.cycleMode}>{theme.resolved === "dark" ? <Moon size={15} /> : theme.resolved === "sepia" ? <Palette size={15} /> : <Sun size={15} />}</button>
          <button ref={paperBtnRef} type="button" className={`pdf-paper-btn reader-extra-tool${theme.effectivePdfPaperColor ? " on" : ""}`}
            aria-label="护眼纸色" aria-expanded={paperMenuOpen}
            title={`PDF 护眼纸面底色：${PDF_PAPER_PRESETS[theme.pdfPaper].label}（Zotero 同款正片叠底着色，保留彩图与批注）`}
            onClick={openPaperMenu}>
            <span className="pdf-paper-dot" style={{ background: theme.effectivePdfPaperColor ?? "#c7edcc" }} aria-hidden="true" />
            <span>护眼纸色</span>
          </button>
          {theme.resolved === "dark" && <button className={theme.effectivePdfNight ? "pill-toggle on pdf-night-btn reader-extra-tool" : "pill-toggle pdf-night-btn reader-extra-tool"} aria-label="PDF 夜间反色" aria-pressed={theme.effectivePdfNight}
            title="Zotero 7 同款 PDF 柔光反色（仅深色主题；高亮颜色不受影响）" onClick={theme.togglePdfNight}><Moon size={13} /><span>PDF 夜间</span></button>}
          <button className="icon-btn" aria-label={sideOpen ? "收起侧栏" : "展开侧栏"} title={sideOpen ? "收起侧栏" : "展开侧栏"} onClick={() => setSideOpen((value) => !value)}>{sideOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}</button>
          <button className="icon-btn" aria-label="参考文献" title="打开参考文献面板" onClick={() => void openBibliographyPanel()}><BookOpen size={15} /></button>
          {onOpenSettings && <button className="icon-btn reader-extra-tool" aria-label="打开设置" title="设置：模型与 API" onClick={() => onOpenSettings("translation")}><Settings size={16} /></button>}
          <button ref={moreBtnRef} className={moreOpen ? "btn tiny on" : "btn tiny"} aria-label="更多工具" aria-expanded={moreOpen} title="更多工具：文内查找 / 阅读回溯 / 裁白边 / 框选 / OCR / 编辑资料 / 导出译文" onClick={openMoreMenu}><MoreHorizontal size={15} /><span>更多</span></button>
        </div>
      </header>

      {settingsHint && onOpenSettings && (
        <div className="reader-settings-banner" role="status">
          <span title={settingsHint.message}>{settingsHint.message}</span>
          <button className="btn tiny settings-cta" onClick={() => { onOpenSettings(settingsHint.tab); setSettingsHint(null); }}>{settingsHint.tab === "translation" ? "打开翻译设置 →" : "前往配置 API / 登录 Codex →"}</button>
          <button className="icon-btn" aria-label="关闭配置提示" onClick={() => setSettingsHint(null)}><X size={13} /></button>
        </div>
      )}

      {job && (() => {
        const seconds = Math.max(0, Math.floor((clock - job.startedAt) / 1000));
        const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
        return <div className="jobbar">
          <div className="jobbar-text">翻译任务 · {statusLabel(job.status)}{job.phase ? ` · ${phaseLabel(job)}` : ""}{job.progress != null ? ` · ${job.progress}%` : ""}{job.detail ? ` · ${job.detail}` : ""} · 已用时 {elapsed}</div>
          <div className="progress"><div className={`bar ${job.status}`} style={job.progress != null ? { width: `${job.progress}%`, animation: "none" } : undefined} /></div>
        </div>;
      })()}
      {translationError && <div className="jobbar" role="alert">
        <span>打开译文失败：{translationError}</span>
        <button className="btn tiny" onClick={() => retryTranslation((value) => value + 1)}>重新打开译文</button>
      </div>}
      {findOpen && <FindBar key={`${findJump}:${findSide === "translated" ? translated?.versionId ?? "" : source.versionId}`}
        side={findSide}
        onSideChange={mode === "dual" && translated ? setFindSide : undefined}
        pane={findSide === "translated" ? transApi : sourceApi}
        query={findQuery}
        focusRequest={findFocusRequest}
        pages={findSide === "translated" ? translatedPages : undefined}
        onQueryChange={(value) => { setFindQuery(value); setFindPreferredPage(undefined); }}
        preferredPage={findSide === "translated" && findPreferredPage ? translatedPageNumber(pageMapRef.current, findPreferredPage) ?? undefined : findPreferredPage}
        onResults={handleFindResults}
        onJump={(target, bbox) => {
          if (findSide === "translated") {
            const sourcePage = sourcePageForTranslated(pageMapRef.current, target - 1) + 1;
            remember(sourcePage, 0);
            transApi.current?.goTo(target, 0, bbox);
            if (mode === "dual" && syncLock) sourceApi.current?.goTo(sourcePage, 0);
          } else {
            remember(target, 0);
            sourceApi.current?.goTo(target, 0, bbox);
            if (mode === "dual" && syncLock) goToTranslated(target);
          }
        }}
        onClose={() => { setFindOpen(false); setFindMatches([]); setFindIndex(0); }} />}

      <div className="reader-body">
        {navTab && !zenMode && (() => {
          // DS-18: the translated pane has its own subset pages; the nav must
          // show those (never untranslated source pages) and map a click back
          // to the source page used by the reader cursor.
          const translatedNav = mode === "translated" && !!translatedVersion;
          const navPages = translatedNav ? translatedVersion.pages : source.pages;
          const navCurrent = translatedNav ? (toTranslatedPage(page) ?? 1) : page;
          const navPageLabel = translatedNav ? (target: number) => sourcePageForTranslated(pageMapRef.current, target - 1) + 1 : undefined;
          const navSide = translatedNav ? "translated" : "source";
          return <ReaderNav pane={translatedNav ? transApi : sourceApi} pages={navPages} current={navCurrent} versionKey={`${navSide}:${translatedNav ? translated?.versionId ?? "" : source.versionId}`} pageLabel={navPageLabel} onJump={(target, fraction) => jumpTo(navPageLabel?.(target) ?? target, fraction)}
          activeTab={navTab} onTabChange={(next) => setNavTab(next)}
          onJumpAnnotation={(annotation) => void goToAnnotation(annotation)}
          onPin={(target, fraction, src) => setPinned({ page: target, fraction, src, x: Math.max(20, window.innerWidth - 360), y: Math.max(80, window.innerHeight - 280), side: navSide })}
          annotations={annotations}
          onInsertNote={(annotation) => void insertAnnotationNote(annotation)}
          onClose={() => setNavTab(null)} />;
        })()}
        <div className={`panes mode-${mode} active-${activeSide}`} ref={panesRef}>
          {(mode === "source" || mode === "dual") && (
            <div className="pane-slot pane-slot-source" style={mode === "dual" ? { flex: `0 1 ${splitRatio * 100}%` } : undefined}>
            <PaneWithTools key={source.versionId} bytes={source.bytes} url={source.url} scale={scale} annotations={sourceAnnotations}
              initialPage={page} initialFraction={positionRef.current.fraction} side="source" loadOcr={loadOcr} textRevision={textRevision} registerApi={registerSource}
              rotation={rotation} handMode={handMode} annotationStyle={annotationStyle}
              autoCrop={autoCrop} areaMode={tool === "area"} onPinchScale={pinchScale} onCropChange={noteCrop}
              findMatches={activeSide === "source" ? findMatches : undefined} activeMatchIndex={activeSide === "source" ? findIndex : undefined}
              alignedBox={aligned?.page === page && aligned.source ? { page, bbox: aligned.source } : null}
              onParagraphPoint={(point, kind) => alignPoint("source", point, kind)}
              onNativeText={(index, hasText) => setNativeText((all) => all[index] === hasText ? all : { ...all, [index]: hasText })}
              onHighlightClick={(annotation, anchor) => { setActiveAnnotation({ annotation, ...anchor }); setAnnotationDraft(annotation.comment || ""); }}
              onAreaSelect={handleAreaSelect}
              combinedSelection={combinedSelection ?? undefined}
              onInternalLink={(target, fraction, anchor, info) => handleInternalLink("source", target, fraction, anchor, info)}
              onTextReference={(reference, anchor) => void openTextReference(reference, anchor, "source")}
              onSelect={(selected, options) => handleSelectionFromPane("source", selected, options)}
              onScrollFraction={(p, fraction) => { chooseActive("source"); syncScroll("source", p, fraction); }}
              onBlocks={(pageNo, blocks) => { if (blocks.length) api.setBlocks(paper.id, source.versionId, pageNo, blocks).catch(() => undefined); }}
            />
            </div>
          )}
          {mode === "dual" && <div className="pane-splitter" role="separator" aria-orientation="vertical" aria-label="拖动调整原文与译文宽度"
            onPointerDown={(event) => { const rect = panesRef.current?.getBoundingClientRect(); if (rect) { event.preventDefault(); splitDrag.current = { left: rect.left, width: rect.width }; } }}
            onDoubleClick={() => { setSplitRatio(0.5); try { localStorage.setItem("moonlight-reader-split", "0.5"); } catch { /* ignore */ } }} />}
          {mode !== "source" && translatedVersion && !translated && !translationError &&
            <div className="pane-slot pane-slot-translated"><div className="pane-loading" role="status">正在打开译文…</div></div>}
          {(mode === "translated" || mode === "dual") && translated && (
            <div className="pane-slot pane-slot-translated" style={mode === "dual" ? { flex: "1 1 auto" } : undefined}>
            <PaneWithTools key={translated.versionId} bytes={translated.bytes} url={translated.url} scale={scale} annotations={translatedAnnotations}
              initialPage={toTranslatedPage(page) ?? 1} initialFraction={positionRef.current.fraction} side="translated" loadOcr={loadTranslatedOcr} textRevision={textRevision} registerApi={registerTranslated}
              rotation={rotation} handMode={handMode} annotationStyle={annotationStyle}
              autoCrop={autoCrop} areaMode={tool === "area"} onPinchScale={pinchScale} onCropChange={noteCrop}
              findMatches={activeSide === "translated" ? findMatches : undefined} activeMatchIndex={activeSide === "translated" ? findIndex : undefined}
              alignedBox={aligned?.page === page && aligned.translated && toTranslatedPage(page) != null ? { page: toTranslatedPage(page)!, bbox: aligned.translated } : null}
              onParagraphPoint={(point, kind) => alignPoint("translated", point, kind)}
              onHighlightClick={(annotation, anchor) => { setActiveAnnotation({ annotation, ...anchor }); setAnnotationDraft(annotation.comment || ""); }}
              onAreaSelect={handleAreaSelect}
              combinedSelection={combinedSelection ?? undefined}
              onInternalLink={(target, fraction, anchor, info) => handleInternalLink("translated", target, fraction, anchor, info)}
              onTextReference={(reference, anchor) => void openTextReference(reference, anchor, "translated")}
              onSelect={(selected, options) => handleSelectionFromPane("translated", selected, options)}
              onScrollFraction={(p, fraction) => { chooseActive("translated"); syncScroll("translated", p, fraction); }}
              onBlocks={(pageNo, blocks) => { if (blocks.length) api.setBlocks(paper.id, translated.versionId, pageNo, blocks).then(() => setTranslatedBlockRevision((value) => value + 1)).catch(() => undefined); }}
            />
            {translatedPageMissing && <div className="untranslated-mask" role="status">
              <strong>第 {page} 页尚未翻译</strong>
              <p className="muted small">当前译文只包含已选页码范围；切到未译页时不会显示错位的其他页译文。</p>
              <button className="btn tiny primary" onClick={() => void startTranslate(String(page))}><Languages size={13} />翻译当前页</button>
            </div>}
            </div>
          )}
        </div>

        {active && annotationError && (
          <div className="error-box selection-annotation-error" role="alert">
            <span>{annotationError}</span>
            <button type="button" className="icon-btn" aria-label="关闭批注错误" onClick={() => setAnnotationError("")}><X size={13} /></button>
          </div>
        )}
        {active && clipboardFallback && (
          <div className="clipboard-fallback">
            <textarea
              ref={clipboardFallbackRef}
              aria-label="手动复制选段"
              readOnly
              value={clipboardFallback}
              onFocus={(event) => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
            />
            <button type="button" className="icon-btn" aria-label="关闭手动复制" onClick={() => setClipboardFallback(null)}><X size={13} /></button>
          </div>
        )}
        {active && combinedSelection && activeSideView !== "translation" && !(selection && selectionToolbarEnabled) && (
          <div className="combined-selection-actions" role="group" aria-label="合并选段操作">
            <button type="button" className="btn tiny primary" onClick={() => {
              const current = selectionRef.current ?? combinedSelection;
              beginSelectionTranslation(current, combinedSelection.parts?.join(" ") ?? combinedSelection.quote);
            }}>翻译合并选段</button>
            <button type="button" className="btn tiny" onClick={() => void copyWithToast(combinedSelection.copyText ?? combinedSelection.parts?.join("\n") ?? normalizeSelectedText(combinedSelection.quote), "合并选段")}>复制合并选段</button>
            <button type="button" className="btn tiny" onClick={quoteCombinedSelection}>引用合并选段提问</button>
          </div>
        )}
        {active && selection && selectionToolbarEnabled && (
          <FloatingLayer panelRef={selectionToolbarRef} x={selectionToolbarAnchor.x} y={selectionToolbarAnchor.y} placement={selectionToolbarAnchor.placement} anchorRect={selection.anchorRect} boundsTop={56} onClose={quickResult ? undefined : (event) => { if (event?.altKey || event?.shiftKey) return; setSelection(null); selectionRef.current = null; combinedSelectionRef.current = null; setCombinedSelection(null); setAnnotating(false); setAnnotationError(""); setClipboardFallback(null); }} className="selection-toolbar" label="选区操作">
            <div className="selection-row">
              {HIGHLIGHT_COLORS.map((color) => {
                const selected = annotating && draftColor === color.key;
                return <button key={color.key} className={`color-dot ${color.key}${selected ? " selected" : ""}`}
                  style={selected ? { outline: "2px solid var(--accent)", outlineOffset: 2 } : undefined}
                  aria-pressed={annotating ? selected : undefined}
                  onClick={() => { if (annotating) setDraftColor(color.key); else void addHighlight(color.key); }}
                  title={annotating ? `批注语义：${color.label}（${color.name}）` : `${color.label}（${color.name}）`}
                  aria-label={color.name}><span className="sr-only">{color.name}</span></button>;
              })}
              <span className="toolbar-sep" />
              {/* Batch G8: 高亮 / 下划线 / 删除线 (3 选 1) for text selections. */}
              {!selection.area && <>
                <span className="annotation-styles" role="group" aria-label="批注样式">
                  {ANNOTATION_STYLES.map((style) => <button key={style.key} className={`style-btn ${style.key}${annotationStyle === style.key ? " on" : ""}`}
                    aria-pressed={annotationStyle === style.key} aria-label={`批注样式：${style.label}`} title={style.hint}
                    onClick={() => setAnnotationStyle(style.key)}>{style.label}</button>)}
                </span>
                <span className="toolbar-sep" />
              </>}
              {/* Batch G3 · C05: every action now shows an icon + a short Chinese
                  label (the old sr-only labels made the toolbar look like dots). */}
              <button className={annotating ? "tool tool-labeled on" : "tool tool-labeled"} onClick={() => setAnnotating((value) => !value)} title="写批注" aria-label="写批注"><NotebookPen size={14} /><span className="tool-label">批注</span></button>
              {selection.area ? <>
                <button className="tool tool-labeled" title="AI 解读图表" aria-label="AI 解读图表" onClick={() => areaAsk("chart")}><Sparkles size={14} /><span className="tool-label">图表</span></button>
                <button className="tool tool-labeled" title="公式转 LaTeX" aria-label="公式转 LaTeX" onClick={() => areaAsk("latex")}><span aria-hidden="true">∑</span><span className="tool-label">公式→LaTeX</span></button>
                <button className="tool tool-labeled" title="表格抽为 Markdown" aria-label="表格抽为 Markdown" onClick={() => areaAsk("table")}><span aria-hidden="true">▦</span><span className="tool-label">表格→MD</span></button>
                <button className="tool tool-labeled" title={selectionText ? "复制框选区域文字" : "框选区域内没有可复制的文字"} aria-label="复制选区文本" disabled={!selectionText} onCopy={handleSelectionCopy} onClick={() => void copySelection()}><Copy size={14} /><span className="tool-label">复制</span></button>
              </> : <>
                <button className="tool tool-labeled" onClick={() => translateSelection()} title="在侧栏翻译选段（侧栏显示原文与译文，不写入对话历史）" aria-label="在侧栏翻译选段"><Languages size={14} /><span className="tool-label">翻译</span></button>
                <button className="tool tool-labeled" title="AI 就地解释选段" aria-label="AI 就地解释选段" onClick={() => void quickAsk("explain")}><Sparkles size={14} /><span className="tool-label">解释</span></button>
                <button className="tool tool-labeled" title="核查原文依据" aria-label="核查原文依据" onClick={() => void claimVerifySelection()}><span aria-hidden="true">🔍</span><span className="tool-label">核查</span></button>
                <button className="tool tool-labeled" title="引用选段提问" aria-label="引用选段提问" onClick={quoteSelection}><MessageSquareQuote size={14} /><span className="tool-label">引用</span></button>
                <button className="tool tool-labeled" title="复制选段" aria-label="复制选段" onCopy={handleSelectionCopy} onClick={() => void copySelection()}><Copy size={14} /><span className="tool-label">复制</span></button>
              </>}
              <button className="tool subtle" aria-label="关闭选区工具" title="关闭选区工具" onClick={() => { setSelection(null); selectionRef.current = null; combinedSelectionRef.current = null; setCombinedSelection(null); setAnnotating(false); setAnnotationError(""); setClipboardFallback(null); }}><X size={14} /></button>
            </div>
            {!selection.area && !annotating && contextualChips(selection.quote).length > 0 && <div className="selection-chips">
              {contextualChips(selection.quote).map((chip) => <button key={chip.label} className="chip-action" onClick={() => void quickAsk("explain", chip.question)}>{chip.label}</button>)}
            </div>}
            {annotating && <div className="selection-note">
              <textarea aria-label="批注内容" rows={2} value={annotationDraft} placeholder="写一条批注…" onChange={(event) => setAnnotationDraft(event.target.value)} />
              <button className="btn tiny primary" onClick={async () => { const color = draftColor; await addHighlight(color, annotationDraft); setDraftColor("yellow"); }}>保存批注</button>
            </div>}
            <div className="selection-quote-small">“{selection.quote.slice(0, 90)}{selection.quote.length > 90 ? "…" : ""}”</div>
          </FloatingLayer>
        )}

        {active && quickResult && (
          <FloatingLayer x={quickResult.x} y={quickResult.y + 18} placement="auto" gap={8}
            anchorRect={quickResult.anchorRect} avoid={selectionToolbarRef} boundsTop={FLOATING_BOUNDS_TOP}
            onClose={closeQuick} className="quick-answer" label={quickTitle}>
            <div className="quick-answer-head">
              <Sparkles size={14} />
              <strong>{quickTitle}</strong>
              {quickResult.loading && <Loader2 className="spin" size={13} />}
              <button className="icon-btn" aria-label="关闭浮窗" onClick={closeQuick}><X size={13} /></button>
            </div>
            <div className="quick-answer-body">
              <ThinkingBlock reasoning={quickResult.reasoning} streaming={quickResult.loading && !quickResult.answer} />
              {quickResult.kind === "claim" && !quickResult.error && (quickResult.verdict || !quickResult.loading) && (
                <div className="claim-verdict" data-verdict={quickResult.verdict ?? "unknown"} role="status"
                  style={{ ...claimVerdictStyle(quickResult.verdict), padding: "3px 8px", borderRadius: 6, display: "inline-block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
                  {quickResult.verdict ? claimVerdictLabel(quickResult.verdict) : "未判定"}
                  <span className="sr-only">（原文依据核查三态结论）</span>
                </div>
              )}
              {quickResult.imageDataUrl && <img className="quick-image" src={quickResult.imageDataUrl} alt="框选区域截图" />}
              {quickResult.error
                ? <>
                    <p role="alert">{quickResult.error}</p>
                    {onOpenSettings && settingsTabForError(quickResult.error) && (
                      <button type="button" className="btn tiny settings-cta" onClick={() => onOpenSettings(settingsTabForError(quickResult.error)!)}>前往配置 API / 登录 Codex →</button>
                    )}
                  </>
                : quickResult.answer
                  // Batch G3 · C05: render the answer as Markdown so 「公式→LaTeX」
                  // really shows KaTeX and 「表格→MD」 really shows a table.
                  ? <MarkdownAnswer text={quickResult.answer + (quickResult.loading ? " ▍" : "")} onPageRef={(target) => jumpTo(target, 0)}
                    sources={quickResult.sources} onSourceRef={(number) => {
                      const source = quickResult.sources?.find((entry) => entry.n === number);
                      if (source) void jumpToSource(source);
                    }} />
                  : <p className="muted small">{quickPlaceholder}</p>}
            </div>
            <div className="quick-answer-actions">
              <button className="btn tiny" disabled={!quickResult.answer || quickResult.loading} onClick={() => void copyQuick()}><Copy size={13} />复制</button>
              <button className="btn tiny" disabled={!quickResult.answer || quickResult.loading || !selection} onClick={() => void saveQuickAsAnnotation()}><NotebookPen size={13} />存入高亮批注</button>
              <button className="btn tiny primary" onClick={promoteQuickToChat}><MessageSquareQuote size={13} />转入深聊</button>
            </div>
          </FloatingLayer>
        )}

        {active && preview && (
          <FloatingLayer x={preview.x} y={preview.y} placement="auto" boundsTop={56} onClose={() => setPreview(null)} className="smart-preview" label="引用位置预览">
            <div className="smart-preview-head">
              <span>第 {preview.page} 页 · 位置预览</span>
              <button className="icon-btn" aria-label="关闭预览" onClick={() => setPreview(null)}><X size={13} /></button>
            </div>
            {preview.loading || !preview.src
              ? <div className="smart-preview-loading"><Loader2 className="spin" size={14} />正在生成预览…</div>
              : <img src={preview.src} alt={`第 ${preview.page} 页预览`} />}
            <div className="smart-preview-actions">
              <button className="btn tiny" disabled={!preview.src} onClick={pinPreview}>📌 钉在角落对照</button>
              <button className="btn tiny primary" onClick={() => { jumpTo(preview.side === "translated" ? sourcePageForTranslated(pageMapRef.current, preview.page - 1) + 1 : preview.page, preview.fraction); setPreview(null); }}>↗ 跳转到第 {preview.page} 页</button>
            </div>
          </FloatingLayer>
        )}

        {active && pinned && (
          <div className="pinned-portal" style={{ left: pinned.x, top: pinned.y }} role="dialog" aria-label="钉选对照窗">
            <div className="pinned-head" onPointerDown={startPinDrag}>
              <span>p.{pinned.page} · 钉选</span>
              <button onClick={() => jumpTo(pinned.side === "translated" ? sourcePageForTranslated(pageMapRef.current, pinned.page - 1) + 1 : pinned.page, pinned.fraction)}>跳转</button>
              <button aria-label="关闭钉选" onClick={() => setPinned(null)}><X size={12} /></button>
            </div>
            {pinned.src ? <img src={pinned.src} alt={`第 ${pinned.page} 页钉选区域`} /> : <div className="pinned-empty muted small">暂无钉选预览</div>}
          </div>
        )}

        {active && activeAnnotation && (
          <FloatingLayer x={activeAnnotation.x} y={activeAnnotation.y} placement="auto" onClose={() => setActiveAnnotation(null)} className="annotation-popover" label="高亮批注">
            <div className="annotation-head"><span className={`color-dot ${activeAnnotation.annotation.color}`} /><span className="small">第 {(activeAnnotation.annotation.source_page ?? activeAnnotation.annotation.page) + 1} 页</span><button className="icon-btn" aria-label="关闭批注" onClick={() => setActiveAnnotation(null)}><X size={13} /></button></div>
            <p className="annotation-quote">“{activeAnnotation.annotation.quote.slice(0, 160)}{activeAnnotation.annotation.quote.length > 160 ? "…" : ""}”</p>
            <div className="selection-row">
              {HIGHLIGHT_COLORS.map((color) => <button key={color.key} className={`color-dot ${color.key}`} title={`改为${color.label}（${color.name}）`} aria-label={`改为${color.name}`} onClick={() => void updateActiveAnnotation({ color: color.key })}><span className="sr-only">{color.name}</span></button>)}
              <button className="tool" title="跳转到原文" onClick={() => { const annotation = activeAnnotation.annotation; setActiveAnnotation(null); void goToAnnotation(annotation); }}><BookOpen size={14} /><span className="sr-only">跳转</span></button>
              <button className="tool danger" title="删除高亮" onClick={() => void removeAnnotation(activeAnnotation.annotation)}><Trash2 size={14} /><span className="sr-only">删除</span></button>
            </div>
            <div className="annotation-styles" role="group" aria-label="修改批注样式">
              {ANNOTATION_STYLES.map((style) => <button key={style.key} className={`style-btn ${style.key}${(activeAnnotation.annotation.style ?? "highlight") === style.key ? " on" : ""}`}
                aria-pressed={(activeAnnotation.annotation.style ?? "highlight") === style.key} aria-label={`改为${style.label}`} title={style.hint}
                onClick={() => void updateActiveAnnotation({ style: style.key })}><span className="swatch-line" />{style.label}</button>)}
            </div>
            <textarea aria-label="高亮批注内容" rows={2} value={annotationDraft} placeholder="补充批注…" onChange={(event) => setAnnotationDraft(event.target.value)} />
            <div className="row-actions">
              <button className="btn tiny" onClick={() => void saveActiveAnnotationComment()}>保存批注</button>
              <button className="btn tiny primary" aria-label="插入精读笔记" onClick={() => { const annotation = activeAnnotation.annotation; setActiveAnnotation(null); void insertAnnotationNote({ ...annotation, comment: annotationDraft }); }}><NotebookPen size={12} />插入精读笔记</button>
            </div>
          </FloatingLayer>
        )}

        {sideOpen && (
          <aside className={`side${narrow ? " sheet" : ""}${narrow && sheetFull ? " sheet-full" : ""}`} style={narrow ? undefined : { width: sideWidth, flexBasis: sideWidth }}>
            {narrow
              ? <div className="sheet-grip" aria-hidden="true" onPointerDown={(event) => { sheetDrag.current = { y0: event.clientY }; }} />
              : <div className="side-resizer" role="separator" aria-label="拖动调整侧栏宽度" onPointerDown={() => { dragging.current = true; }} />}
            <div className="side-tabs">
              <button className={activeSideView === "workspace" && tab === "ai" ? "on" : ""} onClick={() => { setSideView("workspace"); setTab("ai"); }}><Sparkles size={14} />阅读助手</button>
              <button className={activeSideView === "workspace" && tab === "notes" ? "on" : ""} onClick={() => { setSideView("workspace"); setTab("notes"); }}><NotebookPen size={14} />笔记 {annotations.length > 0 && <span className="badge">{annotations.length}</span>}</button>
              {selectionTranslation && <button className={activeSideView === "translation" ? "on" : ""} onClick={() => { setSideOpen(true); setSideView("translation"); }}><Languages size={14} />选段翻译</button>}
              {bibliography && <button className={activeSideView === "bibliography" ? "on" : ""} onClick={() => openBibliographyView()}><BookOpen size={14} />参考文献</button>}
              {narrow && <button className="icon-btn sheet-toggle" aria-label={sheetFull ? "收起为半屏" : "展开为全屏"} title={sheetFull ? "收起为半屏" : "展开为全屏"} onClick={() => setSheetFull((value) => !value)}>{sheetFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}
            </div>
            {activeSideView === "bibliography" && bibliographyView}
            {activeSideView === "translation" && selectionTranslation && (
              <section className="selection-translation" role="region" aria-label="选段翻译">
                <header className="selection-translation-head">
                  <strong>选段翻译</strong>
                  <button type="button" className="icon-btn" aria-label="关闭选段翻译" onClick={clearSelectionTranslation}><X size={14} /></button>
                </header>
                <div className="selection-translation-panes" ref={selectionSplitRef}>
                  <div className={`selection-translation-top${selectionSourceRatio != null ? " resized" : ""}`}
                    style={selectionSourceRatio != null ? { flex: `0 0 ${selectionSourceRatio * 100}%` } : undefined}>
                    <div className="selection-translation-source" title={selectionTranslation.quote}>{selectionTranslation.quote}</div>
                    <div className="selection-translation-actions">
                      <button type="button" className="btn tiny" onClick={() => void copyWithToast(selectionTranslation.quote, "原文")}>复制原文</button>
                      {selectionTranslation.loading && <button type="button" className="btn tiny" aria-label="停止翻译" onClick={stopSelectionTranslation}>停止翻译</button>}
                      <button type="button" className="btn tiny" aria-label="清空译文" onClick={clearSelectionTranslation}>清空译文</button>
                    </div>
                  </div>
                  <div className={`selection-translation-splitter${selectionSplitDragging ? " dragging" : ""}`}
                    role="separator" aria-orientation="horizontal" aria-label="拖动调整原文与译文高度"
                    aria-valuemin={15} aria-valuemax={78} aria-valuenow={Math.round((selectionSourceRatio ?? 0.32) * 100)}
                    tabIndex={0} title="拖动调整原文与译文高度（双击恢复默认）"
                    onPointerDown={startSelectionSplitDrag}
                    onDoubleClick={resetSelectionSplit}
                    onKeyDown={handleSelectionSplitKeyDown} />
                  <div className="selection-translation-bottom">
                    <div className="selection-translation-result">
                      {selectionTranslation.loading && <p className="muted small">正在翻译…</p>}
                      {selectionTranslation.error && <p role="alert">{selectionTranslation.error}</p>}
                      {selectionTranslation.error && onOpenSettings && settingsTabForError(selectionTranslation.error) && (
                        <button type="button" className="btn tiny settings-cta" onClick={() => onOpenSettings(settingsTabForError(selectionTranslation.error)!)}>前往配置 API / 登录 Codex →</button>
                      )}
                      {selectionTranslation.answer && <p className="selection-translation-answer">{selectionTranslation.answer}</p>}
                    </div>
                    <div className="selection-translation-actions">
                      {!selectionTranslation.loading && !selectionTranslation.attempted && <button type="button" className="btn tiny primary" onClick={() => beginSelectionTranslation(selectionTranslation.selection, selectionTranslation.quote)}>翻译选段</button>}
                      {!selectionTranslation.loading && selectionTranslation.attempted && selectionTranslation.error && <button type="button" className="btn tiny primary" onClick={() => beginSelectionTranslation(selectionTranslation.selection, selectionTranslation.quote)}>重试翻译</button>}
                      <button type="button" className="btn tiny" disabled={!selectionTranslation.answer || selectionTranslation.loading || !!selectionTranslation.error} onClick={() => void copyWithToast(selectionTranslation.answer, "译文")}>复制译文</button>
                      <button type="button" className="btn tiny" disabled={!selectionTranslation.answer || selectionTranslation.loading || !!selectionTranslation.error} onClick={() => void saveSelectionTranslationAsAnnotation()}>存入高亮批注</button>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {activeSideView === "workspace" && tab === "notes" && (
              <div className="notes">
                <section className="note-workspace">
                  <div className="note-head">
                    <h3>整篇阅读笔记</h3>
                    <span className={`note-state ${noteState}`} role="status">
                      {noteState === "saving" ? "保存中…" : noteState === "saved" ? "已保存" : noteState === "error" ? "保存失败" : "600ms 自动保存"}
                    </span>
                  </div>
                  {noteDraftRecovery}
                  {noteConflictActions}
                  <div className="note-tools">
                    <button className="btn tiny" onClick={applyNoteTemplate}>+ 套用精读模板</button>
                    <button className="btn tiny" onClick={() => { setNotePreview(false); insertNoteText(`[p.${page}]`); }}>+ 引用当前页 p.{page}</button>
                    <button className={notePreview ? "btn tiny on" : "btn tiny"} aria-pressed={notePreview} onClick={() => setNotePreview((value) => !value)}>{notePreview ? "编辑" : "预览"}</button>
                    <button className="btn tiny" onClick={() => void exportReadingNotes()}>导出精读笔记 .md</button>
                  </div>
                  {notePreview
                    ? <div className="note-preview"><MarkdownAnswer compactPageRefs text={noteDraft || "_（暂无笔记）_"} onPageRef={(target) => jumpTo(target, 0)} /></div>
                    : <textarea ref={noteArea} className="note-editor" aria-label="整篇阅读笔记" rows={9} value={noteDraft}
                      placeholder="边读边写…支持 Markdown，停止输入 600ms 后自动保存"
                      onChange={(event) => { setNoteDraft(event.target.value); scheduleNoteSave(event.target.value); }} />}
                </section>
                <ImportedFiles paperId={paper.id} files={files} onOpen={chooseSource} onError={(message) => { onToast(message); noteSettingsHint(message); }} />
                <p className="muted hint">在 PDF 中选中文字即可就地高亮、批注、翻译或提问；点击批注文字可直接修改。</p>
                <div className="note-annotations-head">
                  <h3>高亮与批注 <span className="muted small">{annotations.length}</span></h3>
                  <input type="search" className="annotation-search" aria-label="搜索批注" placeholder="搜索高亮与批注" value={annotationQuery} onChange={(event) => setAnnotationQuery(event.target.value)} />
                  <div className="color-filter" role="group" aria-label="按语义筛选批注">
                    <button className={colorFilter === null ? "on" : ""} onClick={() => setColorFilter(null)}>全部</button>
                    {HIGHLIGHT_COLORS.map((color) => <button key={color.key} title={`${color.label}（${color.name}）`} className={colorFilter === color.key ? "on" : ""} onClick={() => setColorFilter(colorFilter === color.key ? null : color.key)}><span className={`color-dot small ${color.key}`} />{color.label}</button>)}
                  </div>
                </div>
                {visibleAnnotations.length === 0 && <p className="muted small">{annotations.length ? "当前语义筛选下没有批注。" : "还没有划线或批注。"}</p>}
                {visibleAnnotations.map((annotation) => (
                  <div className="note-item" key={annotation.id}>
                    <div className="note-quote"><span className={`color-dot small ${annotation.color}`} />{annotation.quote.slice(0, 180)}</div>
                    {editingComment?.id === annotation.id ? (
                      <div className="note-comment editing">
                        <textarea aria-label="编辑批注" rows={3} autoFocus value={editingComment.text} onChange={(event) => setEditingComment({ id: annotation.id, text: event.target.value })} />
                        <div className="row-actions">
                          <button className="btn tiny primary" onClick={() => void saveComment(annotation.id, editingComment.text)}>保存批注</button>
                          <button className="btn tiny" onClick={() => setEditingComment(null)}>取消</button>
                        </div>
                      </div>
                    ) : (
                      <button className={`note-comment ${annotation.comment ? "" : "empty"}`} title="点击编辑批注" onClick={() => setEditingComment({ id: annotation.id, text: annotation.comment })}>
                        {annotation.comment || "＋ 添加批注"}
                      </button>
                    )}
                    <div className="note-meta">
                      <span>第 {(annotation.source_page ?? annotation.page) + 1} 页</span>
                      <button className="link" onClick={() => void goToAnnotation(annotation)}>跳转</button>
                      <button className="link danger" onClick={() => void removeAnnotation(annotation)}>删除</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeSideView === "workspace" && tab === "ai" && (
              <div className="ai">
                <div className="ai-quick">
                  <button className={aiBusy ? "chip-action disabled" : "chip-action"} onClick={() => void ask("summary")} disabled={aiBusy}><FileText size={14} />总结本页</button>
                  <button className="chip-action" disabled={aiBusy} onClick={() => void ask("ask", "提炼这篇论文的核心贡献与创新点。")}><Lightbulb size={14} />提炼核心贡献</button>
                  {onAutoTag && <button className="chip-action" disabled={aiBusy} onClick={() => onAutoTag(paper)}><Sparkles size={14} />AI 读全文打标签</button>}
                  <button ref={contextButton} className="icon-btn" aria-label="上下文设置" aria-expanded={!!contextAnchor} onClick={() => contextAnchor ? setContextAnchor(null) : contextAnchorOf()}><MoreHorizontal size={16} /></button>
                  <button className="icon-btn" aria-label="清空本篇对话" title="清空本篇对话" disabled={!aiHistory.length || aiBusy} onClick={() => void clearChat()}><Trash2 size={15} /></button>
                </div>

                {digest ? (
                  <section className="paper-digest">
                    <div className="paper-digest-head">
                      <strong>一页纸导读</strong>
                      {digestCollapsed && <span className="muted small digest-summary">{digest.markdown.replace(/[#>*`\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 46)}…</span>}
                      <button className="icon-btn digest-toggle" aria-label={digestCollapsed ? "展开导读" : "折叠导读"} aria-expanded={!digestCollapsed} title={digestCollapsed ? "展开完整导读" : "折叠为一行"} onClick={() => setDigestExpanded(digestCollapsed)}>{digestCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
                      <button className="icon-btn" aria-label="重新生成结构化导读" title="重新生成会消耗一次模型额度" disabled={digestBusy} onClick={() => void generateDigest(true)}>{digestBusy ? <Loader2 className="spin" size={13} /> : <RotateCcw size={13} />}</button>
                    </div>
                    {!digestCollapsed && <>
                      <div className="paper-digest-body"><MarkdownAnswer compactPageRefs text={digest.markdown} onPageRef={(target) => jumpTo(target, 0)} /></div>
                      <p className="muted small">生成于 {new Date(digest.generated_at).toLocaleString()}{digest.model ? ` · ${digest.model}` : ""} · 已缓存，重新打开无需再花额度</p>
                    </>}
                  </section>
                ) : (
                  <button className="digest-cta" disabled={digestBusy} onClick={() => void generateDigest(false)}>
                    {digestBusy ? <Loader2 className="spin" size={14} /> : <Sparkles size={14} />}
                    {digestBusy ? "正在生成一页纸导读…" : "✨ 生成结构化导读（5 段 + 页码引用）"}
                  </button>
                )}

                {active && contextAnchor && (
                  <FloatingLayer x={contextAnchor.x} y={contextAnchor.y} onClose={() => setContextAnchor(null)} ignore={contextButton} className="context-menu-panel" label="上下文设置">
                    <label className="small">提问上下文
                      <select aria-label="提问上下文" value={scope} disabled={aiBusy} onChange={(event) => { setScope(event.target.value); setContextPreview(null); }}>
                        <option value="related">相关页检索与取样</option><option value="page">仅当前页</option><option value="full">全文顺序（最多 32000 字）</option>
                      </select>
                    </label>
                    <label className="small check"><input type="checkbox" checked={includeHistory} onChange={(event) => setIncludeHistory(event.target.checked)} />带入最近 6 轮对话</label>
                    <button className="btn tiny" disabled={aiBusy || !source} onClick={() => void previewContext()}>查看将发送的上下文</button>
                    {contextPreview && <details open>
                      <summary>上下文预览：{contextPreview.context_info?.characters} 字 · 第 {contextPreview.context_info?.pages.join("、")} 页 · 历史 {contextPreview.history_count || 0} 轮</summary>
                      <p className="small muted">正文已索引 {contextPreview.context_info?.indexed_pages}/{contextPreview.context_info?.total_pages} 页。只发送以下文字，不发送 PDF 文件或整库。</p>
                      {contextPreview.warnings?.map((warning) => <p className="small" key={warning}>{warning}</p>)}
                      <textarea aria-label="上下文预览" readOnly rows={8} value={`${contextPreview.history || ""}\n\n${contextPreview.prompt}`} />
                    </details>}
                  </FloatingLayer>
                )}

                <div className="chat" ref={chatRef} onScroll={handleChatScroll} aria-label="对话记录">
                  {messages.map((message) => <Exchange key={message.id} message={message} onJump={jumpToSource} onPageRef={(target) => jumpTo(target, 0)} onCopy={copyAnswer} onSave={saveAnswer} onExport={exportAnswer}
                    onDelete={(id) => void deleteExchange(id)} onRegenerate={(question) => { setAiQuestion(question); void ask("ask", question); }} />)}
                  {live && <Exchange message={{ id: "live", kind: "ask", question: live.question, answer: live.answer, sources: live.sources, warnings: live.warnings, reasoning: live.reasoning }} busy={aiBusy} onJump={jumpToSource} onPageRef={(target) => jumpTo(target, 0)} onCopy={copyAnswer} onSave={saveAnswer} onExport={exportAnswer} />}
                  {showJumpToBottom && <button className="chat-jump" aria-label="回到底部" title="回到底部并继续跟随新回答" onClick={() => scrollChatToBottom()}><ChevronDown size={13} />回到底部</button>}
                  {messages.length === 0 && !live && <div className="chat-empty"><Sparkles size={26} /><p>就这篇论文提问，或从选段直接发起解释与翻译。</p><span className="muted small">回答只依据论文原文片段；引用编号可点击回到原文。</span>
                    {onOpenSettings && <button className="btn tiny settings-cta" aria-label="前往配置 API 或登录 Codex" onClick={() => onOpenSettings("ai")}>前往配置 API / 登录 Codex →</button>}
                  </div>}
                </div>

                <div className="composer">
                  {selection && <div className="quote-bar"><MessageSquareQuote size={13} /><span>引用选段：{selection.quote.slice(0, 60)}{selection.quote.length > 60 ? "…" : ""}</span><button className="icon-btn" aria-label="取消引用" onClick={() => { setSelection(null); selectionRef.current = null; combinedSelectionRef.current = null; setCombinedSelection(null); setAnnotationError(""); setClipboardFallback(null); }}><X size={12} /></button></div>}
                  <textarea ref={composer} aria-label="论文提问" value={aiQuestion} placeholder="输入关于论文的问题" rows={2}
                    onChange={(event) => { aiQuestionRevision.current += 1; setAiQuestion(event.target.value); }}
                    onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.shiftKey) { event.preventDefault(); void ask("ask"); } }} />
                  <div className="composer-controls">
                    <ModelPresetPicker presets={modelPresets} value={qaPresetId} onChange={chooseQaPreset}
                      provider={aiProvider} codexModel={codexModel} onSelectCodex={desktopActions ? chooseCodex : undefined}
                      onManage={onOpenSettings ? () => onOpenSettings("translation") : undefined} disabled={aiBusy} />
                    <label className={chatThinking ? "thinking-pill on" : "thinking-pill"} title="本轮是否让模型先深度思考（公式与推导更准，首次响应稍慢）">
                      <input type="checkbox" aria-label="本轮深度思考" checked={chatThinking} onChange={(event) => setChatThinking(event.target.checked)} />
                      <Sparkles size={11} /><span>深度思考</span>
                    </label>
                  </div>
                  <div className="composer-foot">
                    <span className="muted small">{aiProvider === "codex" ? "Codex 账号额度" : "API 问答服务"} · Enter 发送 / Shift+Enter 换行</span>
                    {aiBusy
                      // Both providers can be cancelled; the API backend now
                      // honours aiAction("cancel").
                      ? <button className="btn tiny" aria-label="停止生成" onClick={() => { if (aiRequest.current) void api.aiAction("cancel", { request_id: aiRequest.current }).catch((e) => setAiError(cleanIpcError(e, "停止生成失败"))); }}><Square size={13} />停止</button>
                      : <button className="btn primary tiny" aria-label="发送问题" disabled={!aiQuestion.trim()} onClick={() => void ask("ask")}><SendIcon /></button>}
                  </div>
                </div>
                {aiError && <div className="error-box" role="alert">{aiError}</div>}
                {aiError && onOpenSettings && settingsTabForError(aiError) && (
                  <button className="btn tiny settings-cta" onClick={() => onOpenSettings(settingsTabForError(aiError)!)}>前往配置 API / 登录 Codex →</button>
                )}
              </div>
            )}
          </aside>
        )}
        {!sideOpen && <button className="side-reopen icon-btn" aria-label="展开侧栏" onClick={() => setSideOpen(true)}><PanelRightOpen size={16} /></button>}
      </div>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {showTranslateMenu && (
        <FloatingLayer x={translateMenuAnchor.x} y={translateMenuAnchor.y} placement="below" gap={6} boundsTop={FLOATING_BOUNDS_TOP}
          onClose={() => { setShowTranslateMenu(false); setTranslateRangeOpen(false); }} className="menu translate-floating" label="翻译菜单" ignore={translateWrapRef}>
          {/* Batch G3 · G2 contract: per-request thinking toggle, default off. */}
          <label className="menu-toggle-row" title="开启后翻译公式/复杂长句推理更深，但耗时约增加 3~5 倍；默认关闭最快">
            <input type="checkbox" checked={translateThinking} onChange={(event) => setTranslateThinking(event.target.checked)} />
            <span>深度思考模式（更准但较慢）</span>
          </label>
          <div className="menu-sep" />
          <button onClick={() => void startTranslate(String(page))}>只翻译当前页（第 {page} 页）</button>
          {translateRangeOpen ? (
            <div className="translate-range">
              <input aria-label="翻译页码范围" placeholder="如 1-5, 8" inputMode="numeric" value={translateRange}
                autoFocus
                onChange={(event) => { setTranslateRange(event.target.value); setTranslateRangeError(""); }}
                onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); startRangeTranslation(); } }} />
              <button className="btn tiny primary" onClick={startRangeTranslation}>开始</button>
            </div>
          ) : (
            <button onClick={() => { setTranslateRangeOpen(true); setTranslateRangeError(""); }}>翻译指定页码范围…</button>
          )}
          {translateRangeError && <p className="small translate-range-error" role="alert">{translateRangeError}</p>}
          <button onClick={() => void startTranslate(undefined)}>翻译全文</button>
          {translated?.versionId && <>
            <div className="menu-sep" />
            <button onClick={() => void exportTranslatedPdf()}><Download size={14} />导出译文 PDF</button>
            {desktopActions && <button onClick={() => void revealTranslatedPdf()}><FolderOpen size={14} />在文件夹中显示译文</button>}
          </>}
        </FloatingLayer>
      )}

      {moreOpen && (
        <FloatingLayer x={moreAnchor.x} y={moreAnchor.y} placement="below" gap={6} boundsTop={FLOATING_BOUNDS_TOP}
          onClose={() => setMoreOpen(false)} className="menu more-tools" label="更多工具菜单" ignore={moreBtnRef}>
          <button onClick={() => { setMoreOpen(false); setFindSide(activePane.current); setFindOpen(true); setFindFocusRequest((value) => value + 1); }}><Search size={14} />文内查找（Ctrl+F）</button>
          <button className="reader-compact-tool" disabled={!!job} onClick={openTranslateMenu}><Languages size={14} />翻译选项</button>
          <button className="reader-compact-tool" aria-pressed={autoTranslateSelection} onClick={() => { setAutoTranslateSelection((value) => !value); autoTranslatedSelectionKeyRef.current = ""; setMoreOpen(false); }}><Languages size={14} />划词即译</button>
          <button className="reader-compact-tool" aria-pressed={selectionToolbarEnabled} onClick={() => { setSelectionToolbarEnabled((value) => !value); setMoreOpen(false); }}><PanelRightOpen size={14} />选区工具栏</button>
          <button className="reader-compact-tool" aria-pressed={handMode} onClick={() => { setTool(tool === "hand" ? "select" : "hand"); setMoreOpen(false); }}><Hand size={14} />抓手工具</button>
          <button className="reader-compact-tool" onClick={() => { setRotation((value) => ((value + 90) % 360) as Rotation); setMoreOpen(false); }}><RotateCw size={14} />向右旋转 90°</button>
          <button className="reader-compact-tool" onClick={() => { setZenMode((value) => !value); setMoreOpen(false); }}><Maximize2 size={14} />禅模式</button>
          <button className="reader-compact-tool" onClick={() => { theme.cycleMode(); setMoreOpen(false); }}><Palette size={14} />切换配色主题</button>
          <button className="reader-compact-tool" onClick={() => { setMoreOpen(false); openPaperMenu(); }}><span className="pdf-paper-dot" style={{ background: theme.effectivePdfPaperColor ?? "#c7edcc" }} aria-hidden="true" />护眼纸色（{PDF_PAPER_PRESETS[theme.pdfPaper].label}）</button>
          {theme.resolved === "dark" && <button className="reader-compact-tool" aria-pressed={theme.effectivePdfNight} onClick={() => { theme.togglePdfNight(); setMoreOpen(false); }}><Moon size={14} />PDF 夜间反色</button>}
          <button className="reader-compact-tool" onClick={() => { setShortcutsOpen(true); setMoreOpen(false); }}><Keyboard size={14} />键盘快捷键</button>
          {onOpenSettings && <button className="reader-compact-tool" onClick={() => { setMoreOpen(false); onOpenSettings("translation"); }}><Settings size={14} />打开设置</button>}
          <button onClick={() => { setMoreOpen(false); goBack(); }} disabled={!historyBack.current.length}><Undo2 size={14} />上次阅读位置（Alt+←）</button>
          <button onClick={() => { setMoreOpen(false); goForward(); }} disabled={!historyForward.current.length}><Redo2 size={14} />下次阅读位置（Alt+→）</button>
          <button className={autoCrop ? "on" : ""} aria-pressed={autoCrop} onClick={() => setAutoCrop((value) => !value)}><Crop size={14} />自动裁白边{autoCrop ? "（已开）" : ""}</button>
          <button className={tool === "area" ? "on" : ""} aria-pressed={tool === "area"} onClick={() => { setMoreOpen(false); toggleAreaTool(); }}><Square size={14} />框选工具</button>
          <button className="reader-compact-tool" aria-pressed={areaLocked} onClick={() => {
            clearTimeout(areaTap.current);
            areaTap.current = 0;
            setTool(areaLocked ? "select" : "area");
            setAreaLocked(!areaLocked);
            setMoreOpen(false);
          }}><Lock size={14} />{areaLocked ? "退出连续框选" : "连续框选"}</button>
          <div className="menu-sep" />
          <button onClick={() => void ocrCurrentPage()}><ScanText size={14} />强制 OCR 当前页</button>
          <button onClick={() => { setParsePillPinned((value) => !value); setMoreOpen(false); }} aria-pressed={parsePillPinned}><ListTree size={14} />{parsePillPinned ? "隐藏索引状态胶囊" : "显示索引状态胶囊"}</button>
          <button onClick={() => { setMoreOpen(false); setEditing(true); }}><Pencil size={14} />编辑论文资料</button>
          {desktopActions && <button onClick={() => void exportAnnotatedPdf()}><Download size={14} />导出带批注 PDF…</button>}
          {translated?.versionId && <>
            <div className="menu-sep" />
            <button onClick={() => void exportTranslatedPdf()}><Download size={14} />导出译文 PDF</button>
          </>}
        </FloatingLayer>
      )}
      {paperMenuOpen && (
        <FloatingLayer x={paperMenuAnchor.x} y={paperMenuAnchor.y} placement="below" gap={6} boundsTop={FLOATING_BOUNDS_TOP}
          onClose={() => setPaperMenuOpen(false)} className="pdf-paper-menu" label="护眼纸面底色" ignore={paperBtnRef}>
          <div className="pdf-paper-menu-title">PDF 护眼纸面底色</div>
          <div className="pdf-paper-swatches" role="group" aria-label="选择护眼纸面预设">
            {PDF_PAPER_ORDER.map((mode) => {
              const preset = PDF_PAPER_PRESETS[mode];
              const active = theme.pdfPaper === mode;
              return <button key={mode} type="button" className={`pdf-paper-swatch${active ? " on" : ""}`}
                aria-pressed={active} title={preset.hint} onClick={() => theme.setPdfPaper(mode)}>
                <span className="pdf-paper-swatch-dot" style={{ background: preset.color }} aria-hidden="true" />
                <span>{preset.label}</span>
              </button>;
            })}
          </div>
          <label className="pdf-paper-custom">
            <span>自定义颜色（{theme.pdfPaperColor.toUpperCase()}）</span>
            <input type="color" aria-label="自定义护眼背景色" value={theme.pdfPaperColor}
              onChange={(event) => theme.setPdfPaperColor(event.target.value)} />
          </label>
          <p className="pdf-paper-note">
            {theme.effectivePdfNight
              ? "深色夜间反色开启时优先使用反色渲染；关闭后即可应用护眼纸色。"
              : "直接对 PDF 纸面正片叠底着色，保留彩图与批注原色。"}
          </p>
        </FloatingLayer>
      )}
    </div>
  );
}

/**
 * Batch G6 · C08: collapsible streaming reasoning. While the first content token
 * has not arrived the block stays open with a pulse; once the answer starts the
 * reader may collapse it, and a persisted `chats.reasoning` renders after reload.
 */
function ThinkingBlock({ reasoning, streaming }: { reasoning?: string; streaming?: boolean }) {
  if (!reasoning || !reasoning.trim()) return null;
  return (
    <details className={`thinking-block${streaming ? " streaming" : ""}`} open={!!streaming}>
      <summary>
        <span className="thinking-dot" aria-hidden="true" />
        <strong>{streaming ? "思考中…" : "思考过程"}</strong>
        <span className="muted small">{reasoning.length > 0 ? `${reasoning.length} 字` : ""}</span>
      </summary>
      <div className="thinking-body">{reasoning}</div>
    </details>
  );
}

function Exchange({ message, busy, onJump, onPageRef, onCopy, onSave, onExport, onDelete, onRegenerate }: {
  message: ChatMessage; busy?: boolean;
  onJump: (source: Source) => void; onPageRef: (page: number) => void; onCopy: (text: string) => void;
  onSave: (text: string, sources: Source[]) => void; onExport: (text: string, sources: Source[]) => void;
  onDelete?: (id: string) => void; onRegenerate?: (question: string) => void;
}) {
  const sources = message.sources || [];
  const saved = message.id !== "live";
  return (
    <div className="exchange">
      {message.question && <div className="bubble user">{message.question}</div>}
      <div className="bubble assistant">
        <div className="assistant-head">
          <Sparkles size={13} />
          <span>阅读助手</span>
          {busy && <Loader2 className="spin" size={13} />}
          <div className="assistant-tools">
            {saved && message.kind !== "translate" && <button className="icon-btn" aria-label="重新生成" title="重新生成" onClick={() => onRegenerate?.(message.question)}><RotateCcw size={13} /></button>}
            {saved && <button className="icon-btn" aria-label="删除这条问答" title="删除这条问答" onClick={() => onDelete?.(message.id)}><Trash2 size={13} /></button>}
            <button className="icon-btn" aria-label="复制回答" title="复制回答" onClick={() => onCopy(message.answer)}><Copy size={13} /></button>
            <button className="icon-btn" aria-label="保存到笔记" title="保存到笔记" onClick={() => onSave(message.answer, sources)}><NotebookPen size={13} /></button>
            <button className="icon-btn" aria-label="导出回答" title="导出回答" onClick={() => onExport(message.answer, sources)}><FileText size={13} /></button>
          </div>
        </div>
        {message.warnings?.map((warning) => <p role="alert" key={warning}>{warning}</p>)}
        <ThinkingBlock reasoning={message.reasoning} streaming={!!busy && !message.answer} />
        {message.answer ? <MarkdownAnswer text={message.answer} onPageRef={onPageRef} sources={sources} onSourceRef={(n) => { const source = sources.find((item) => item.n === n); if (source) onJump(source); }} /> : <div className="muted small"><Loader2 className="spin" size={13} /> 模型正在阅读原文…</div>}
        {sources.length > 0 && <div className="citation-row">{sources.map((source) => <button key={source.block_id} className="citation-pill" title={source.text.slice(0, 160)} onClick={() => onJump(source)}>[{source.n}] p.{source.page + 1}</button>)}</div>}
      </div>
    </div>
  );
}

function SendIcon() {
  return <Send size={14} className="send-icon" />;
}

function zoomValue(scale: number, mode: "custom" | "fit-width" | "fit-page") {
  if (mode !== "custom") return mode;
  return [0.4, 0.5, 0.75, 1, 1.15, 1.25, 1.5, 2, 3, 4].includes(scale) ? String(scale) : "current";
}

const COLUMN_CENTER_TOLERANCE = 0.22;

/** Normalises a PDF bbox x range to [0, 1] page-width fractions. */
function normalizedXRange(bbox: number[], pageWidth?: number): [number, number] | undefined {
  if (!Array.isArray(bbox) || bbox.length !== 4) return undefined;
  if (!pageWidth || !Number.isFinite(pageWidth) || pageWidth <= 0) return undefined;
  const left = Number(bbox[0]);
  const right = Number(bbox[2]);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return undefined;
  return [Math.min(left, right) / pageWidth, Math.max(left, right) / pageWidth];
}

/**
 * True when a candidate block belongs to the same column as the source block:
 * horizontal overlap covers more than half of the source span, or the two
 * centres are within 0.22 page widths (full-width blocks overlap anyway).
 */
function sameColumn(bbox: number[], sourceX: [number, number], pageWidth: number): boolean {
  const range = normalizedXRange(bbox, pageWidth);
  if (!range) return false;
  const overlap = Math.min(range[1], sourceX[1]) - Math.max(range[0], sourceX[0]);
  const sourceSpan = sourceX[1] - sourceX[0];
  if (sourceSpan > 0 && overlap / sourceSpan > 0.5) return true;
  const center = (range[0] + range[1]) / 2;
  const sourceCenter = (sourceX[0] + sourceX[1]) / 2;
  return Math.abs(center - sourceCenter) < COLUMN_CENTER_TOLERANCE;
}

/**
 * Nearest block by vertical centre. When the source block's normalised x range
 * is supplied, same-column candidates are preferred so that two-column pages
 * never align a left-column paragraph with its right-column neighbour.
 * Falls back to the original Y-only behaviour when no same-column block exists.
 */
function nearestBlock(blocks: Block[], targetY: number, sourceX?: [number, number], pageWidth?: number): Block | undefined {
  const candidates = blocks.filter((block) => Array.isArray(block.bbox) && block.bbox.length === 4);
  const constrained = sourceX !== undefined && pageWidth !== undefined
    ? candidates.filter((block) => sameColumn(block.bbox, sourceX, pageWidth))
    : [];
  const pool = constrained.length > 0 ? constrained : candidates;
  let best: Block | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const block of pool) {
    const center = (Number(block.bbox[1]) + Number(block.bbox[3])) / 2;
    const next = Math.abs(center - targetY);
    if (next < distance) { distance = next; best = block; }
  }
  return best;
}

function blockAt(blocks: Block[], x: number, y: number): Block | undefined {
  let best: Block | undefined;
  let area = Number.POSITIVE_INFINITY;
  for (const block of blocks) {
    if (!Array.isArray(block.bbox) || block.bbox.length !== 4) continue;
    const [left, top, right, bottom] = block.bbox.map(Number);
    if (x < left || x > right || y < top || y > bottom) continue;
    const next = (right - left) * (bottom - top);
    if (next < area) { area = next; best = block; }
  }
  return best;
}

function statusLabel(status: string) {
  return ({ queued: "排队", preparing: "准备", parsing: "解析", translating: "翻译", typesetting: "排版", validating: "校验", completed: "完成", failed: "失败", cancelled: "已取消", cancelling: "取消中" } as Record<string, string>)[status] || status;
}
function phaseLabel(job: { status: string; phase?: string }) {
  if (job.status === "queued") return "排队中…";
  return job.phase ? statusLabel(job.phase) + "中…" : "处理中…";
}

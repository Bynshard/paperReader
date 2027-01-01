import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Batch G7 · C09: three-theme system (light / sepia / dark + follow-system)
 * with the Zotero 7 style “PDF 夜间柔光反色” layer.
 *
 * Deliberately a plain React hook (no Zustand) with module-level listeners so
 * every mounted reader (multi-tab) stays in sync. Persisted keys are part of
 * the product contract:
 *   - `moonlight-theme-mode`  → `light | sepia | dark | system`
 *   - `moonlight-pdf-night`   → `"1" | "0"`
 * The resolved theme is published as `documentElement.dataset.theme` and the
 * PDF night filter as `documentElement.dataset.pdfNight` (styles.css /
 * polish-pdf-theme.css consume them).
 */
export type ThemeMode = "light" | "sepia" | "dark" | "system";
export type ResolvedTheme = "light" | "sepia" | "dark";
export type PdfPaperMode = "default" | "green" | "sage" | "sepia" | "custom";

export const THEME_STORAGE_KEY = "moonlight-theme-mode";
export const PDF_NIGHT_STORAGE_KEY = "moonlight-pdf-night";
export const PDF_PAPER_STORAGE_KEY = "moonlight-pdf-paper";
export const PDF_PAPER_COLOR_STORAGE_KEY = "moonlight-pdf-paper-color";
export const DEFAULT_CUSTOM_PDF_COLOR = "#c7edcc";

export const PDF_PAPER_PRESETS: Record<PdfPaperMode, { label: string; color: string; hint: string }> = {
  default: { label: "原始白底", color: "#ffffff", hint: "保持 PDF 原始白色纸面" },
  green: { label: "豆沙绿", color: "#c7edcc", hint: "经典护眼豆沙绿纸面，缓解长时间阅读视疲劳" },
  sage: { label: "淡雅绿", color: "#e3f0e0", hint: "更柔和的浅绿纸面，白天阅读清透不刺眼" },
  sepia: { label: "暖黄纸", color: "#f4ecd8", hint: "Zotero 7 同款暖黄纸面，减少蓝光刺激" },
  custom: { label: "自定义", color: "", hint: "自由选择任意护眼纸面背景色" },
};

export const PDF_PAPER_ORDER: readonly Exclude<PdfPaperMode, "custom">[] = ["default", "green", "sage", "sepia"];

export function isPdfPaperMode(value: unknown): value is PdfPaperMode {
  return value === "default" || value === "green" || value === "sage" || value === "sepia" || value === "custom";
}

export function normalizeHexColor(value: unknown, fallback = DEFAULT_CUSTOM_PDF_COLOR): string {
  const raw = String(value ?? "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  return fallback;
}

/** Click-to-cycle order on the reader's top-right theme button. */
export const THEME_CYCLE: readonly ThemeMode[] = ["light", "sepia", "dark", "system"];

export const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  light: "浅色",
  sepia: "护眼暖纸",
  dark: "深色",
  system: "跟随系统",
};

export const THEME_MODE_HINTS: Record<ThemeMode, string> = {
  light: "纯白纸面，白天/投影环境最清晰",
  sepia: "暖纸底色，长时间阅读不刺眼",
  dark: "深色界面，夜间不晃眼",
  system: "跟随系统外观自动切换浅色 / 深色",
};

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "sepia" || value === "dark" || value === "system";
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Reads the persisted mode; an unknown/missing value falls back to light. */
export function readStoredThemeMode(): ThemeMode {
  try {
    const value = storage()?.getItem(THEME_STORAGE_KEY);
    return isThemeMode(value) ? value : "light";
  } catch {
    return "light";
  }
}

/** Reads the persisted PDF-night switch (`"1"` / `"true"` = on). */
export function readStoredPdfNight(): boolean {
  try {
    const value = storage()?.getItem(PDF_NIGHT_STORAGE_KEY);
    return value === "1" || value === "true";
  } catch {
    return false;
  }
}

export function writeStoredThemeMode(mode: ThemeMode): void {
  try {
    storage()?.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* private mode / quota: the in-memory state still drives the UI */
  }
}

export function writeStoredPdfNight(value: boolean): void {
  try {
    storage()?.setItem(PDF_NIGHT_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function readStoredPdfPaper(): PdfPaperMode {
  try {
    const value = storage()?.getItem(PDF_PAPER_STORAGE_KEY);
    return isPdfPaperMode(value) ? value : "default";
  } catch {
    return "default";
  }
}

export function writeStoredPdfPaper(mode: PdfPaperMode): void {
  try {
    storage()?.setItem(PDF_PAPER_STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function readStoredPdfPaperColor(): string {
  try {
    return normalizeHexColor(storage()?.getItem(PDF_PAPER_COLOR_STORAGE_KEY));
  } catch {
    return DEFAULT_CUSTOM_PDF_COLOR;
  }
}

export function writeStoredPdfPaperColor(color: string): void {
  try {
    storage()?.setItem(PDF_PAPER_COLOR_STORAGE_KEY, normalizeHexColor(color));
  } catch {
    /* ignore */
  }
}

export function resolvePdfPaperColor(
  resolved: ResolvedTheme,
  pdfNight: boolean,
  pdfPaper: PdfPaperMode,
  customColor: string,
): { active: boolean; mode: PdfPaperMode; color: string | null } {
  // Night soft-invert takes precedence inside dark mode so canvas colors don't fight.
  if (resolved === "dark" && pdfNight) return { active: false, mode: "default", color: null };
  if (pdfPaper === "custom") return { active: true, mode: "custom", color: normalizeHexColor(customColor) };
  if (pdfPaper === "green" || pdfPaper === "sage" || pdfPaper === "sepia") {
    return { active: true, mode: pdfPaper, color: PDF_PAPER_PRESETS[pdfPaper].color };
  }
  // Global "护眼暖纸" theme also tints the PDF paper surface automatically.
  if (resolved === "sepia") return { active: true, mode: "sepia", color: PDF_PAPER_PRESETS.sepia.color };
  return { active: false, mode: "default", color: null };
}

/** `system` resolves through the OS preference; the others are literal. */
export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === "system") return prefersDark ? "dark" : "light";
  return mode;
}

/** Next mode in the light → sepia → dark → system → light cycle. */
export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const index = THEME_CYCLE.indexOf(mode);
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length] ?? "light";
}

/** True when the OS asks for a dark colour scheme (jsdom has no matchMedia). */
export function prefersDarkScheme(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
}

/**
 * Publishes the resolved theme to the document root and (optionally) tells
 * Electron's `nativeTheme` so native menus/scrollbars follow along.
 */
export function applyThemeDocument(
  resolved: ResolvedTheme,
  pdfNight: boolean,
  pdfPaper: PdfPaperMode = "default",
  pdfPaperColor = DEFAULT_CUSTOM_PDF_COLOR,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  // The Zotero filter only makes sense on top of the dark theme.
  root.dataset.pdfNight = String(resolved === "dark" && pdfNight);
  const paper = resolvePdfPaperColor(resolved, pdfNight, pdfPaper, pdfPaperColor);
  root.dataset.pdfTint = String(paper.active);
  root.dataset.pdfPaper = paper.mode;
  if (paper.active && paper.color) root.style.setProperty("--pdf-paper-bg", paper.color);
  else root.style.removeProperty("--pdf-paper-bg");
  const native = (window as unknown as { moonlight?: { setNativeTheme?: (value: ResolvedTheme) => void } }).moonlight;
  try {
    native?.setNativeTheme?.(resolved);
  } catch {
    /* an older desktop preload must never break the theme switch */
  }
}

type ThemeSnapshot = { mode: ThemeMode; pdfNight: boolean; pdfPaper: PdfPaperMode; pdfPaperColor: string };
type ThemeListener = (snapshot: ThemeSnapshot) => void;

/** All mounted `useTheme` instances subscribe here (multi-tab readers). */
const themeListeners = new Set<ThemeListener>();

function broadcast(snapshot: ThemeSnapshot): void {
  for (const listener of themeListeners) {
    try {
      listener(snapshot);
    } catch {
      /* one broken subscriber must not stop the others */
    }
  }
}

export type ThemeState = {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  /** Stored switch (kept even when the theme is not dark). */
  pdfNight: boolean;
  /** Effective filter flag: only on inside the dark theme. */
  effectivePdfNight: boolean;
  /** Zotero-style PDF paper background tint mode. */
  pdfPaper: PdfPaperMode;
  /** Saved custom hex color when `pdfPaper === "custom"`. */
  pdfPaperColor: string;
  /** Effective tinted paper background color (null = original PDF white). */
  effectivePdfPaperColor: string | null;
  systemPrefersDark: boolean;
  setMode: (mode: ThemeMode) => void;
  cycleMode: () => void;
  setPdfNight: (value: boolean) => void;
  togglePdfNight: () => void;
  setPdfPaper: (mode: PdfPaperMode) => void;
  setPdfPaperColor: (color: string) => void;
};

/** Lightweight theme hook shared by the reader header (and settings later). */
export function useTheme(): ThemeState {
  const [mode, setModeState] = useState<ThemeMode>(() => readStoredThemeMode());
  const [pdfNight, setPdfNightState] = useState<boolean>(() => readStoredPdfNight());
  const [pdfPaper, setPdfPaperState] = useState<PdfPaperMode>(() => readStoredPdfPaper());
  const [pdfPaperColor, setPdfPaperColorState] = useState<string>(() => readStoredPdfPaperColor());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => prefersDarkScheme());

  const modeRef = useRef(mode); modeRef.current = mode;
  const pdfNightRef = useRef(pdfNight); pdfNightRef.current = pdfNight;
  const pdfPaperRef = useRef(pdfPaper); pdfPaperRef.current = pdfPaper;
  const pdfPaperColorRef = useRef(pdfPaperColor); pdfPaperColorRef.current = pdfPaperColor;

  const resolved = resolveTheme(mode, systemPrefersDark);
  const paper = resolvePdfPaperColor(resolved, pdfNight, pdfPaper, pdfPaperColor);

  useEffect(() => {
    applyThemeDocument(resolved, pdfNight, pdfPaper, pdfPaperColor);
  }, [resolved, pdfNight, pdfPaper, pdfPaperColor]);

  // Keep every reader instance on the same mode when one of them cycles.
  useEffect(() => {
    const listener: ThemeListener = (snapshot) => {
      setModeState(snapshot.mode);
      setPdfNightState(snapshot.pdfNight);
      setPdfPaperState(snapshot.pdfPaper);
      setPdfPaperColorState(snapshot.pdfPaperColor);
    };
    themeListeners.add(listener);
    return () => { themeListeners.delete(listener); };
  }, []);

  // Follow the OS colour scheme while (and after) `system` is selected.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemPrefersDark(query.matches === true);
    sync();
    query.addEventListener?.("change", sync);
    // Legacy Safari/Electron fallback.
    (query as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener?.(sync);
    return () => {
      query.removeEventListener?.("change", sync);
      (query as MediaQueryList & { removeListener?: (cb: () => void) => void }).removeListener?.(sync);
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    writeStoredThemeMode(next);
    broadcast({ mode: next, pdfNight: pdfNightRef.current, pdfPaper: pdfPaperRef.current, pdfPaperColor: pdfPaperColorRef.current });
  }, []);

  const cycleMode = useCallback(() => {
    const next = nextThemeMode(modeRef.current);
    setModeState(next);
    writeStoredThemeMode(next);
    broadcast({ mode: next, pdfNight: pdfNightRef.current, pdfPaper: pdfPaperRef.current, pdfPaperColor: pdfPaperColorRef.current });
  }, []);

  const setPdfNight = useCallback((value: boolean) => {
    setPdfNightState(value);
    writeStoredPdfNight(value);
    broadcast({ mode: modeRef.current, pdfNight: value, pdfPaper: pdfPaperRef.current, pdfPaperColor: pdfPaperColorRef.current });
  }, []);

  const togglePdfNight = useCallback(() => {
    setPdfNight(!pdfNightRef.current);
  }, [setPdfNight]);

  const setPdfPaper = useCallback((next: PdfPaperMode) => {
    setPdfPaperState(next);
    writeStoredPdfPaper(next);
    broadcast({ mode: modeRef.current, pdfNight: pdfNightRef.current, pdfPaper: next, pdfPaperColor: pdfPaperColorRef.current });
  }, []);

  const setPdfPaperColor = useCallback((raw: string) => {
    const next = normalizeHexColor(raw);
    setPdfPaperState("custom");
    setPdfPaperColorState(next);
    writeStoredPdfPaper("custom");
    writeStoredPdfPaperColor(next);
    broadcast({ mode: modeRef.current, pdfNight: pdfNightRef.current, pdfPaper: "custom", pdfPaperColor: next });
  }, []);

  return {
    mode,
    resolved,
    pdfNight,
    effectivePdfNight: resolved === "dark" && pdfNight,
    pdfPaper,
    pdfPaperColor,
    effectivePdfPaperColor: paper.active ? paper.color : null,
    systemPrefersDark,
    setMode,
    cycleMode,
    setPdfNight,
    togglePdfNight,
    setPdfPaper,
    setPdfPaperColor,
  };
}

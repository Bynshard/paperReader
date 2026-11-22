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

export const THEME_STORAGE_KEY = "moonlight-theme-mode";
export const PDF_NIGHT_STORAGE_KEY = "moonlight-pdf-night";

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
export function applyThemeDocument(resolved: ResolvedTheme, pdfNight: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  // The Zotero filter only makes sense on top of the dark theme.
  root.dataset.pdfNight = String(resolved === "dark" && pdfNight);
  const native = (window as unknown as { moonlight?: { setNativeTheme?: (value: ResolvedTheme) => void } }).moonlight;
  try {
    native?.setNativeTheme?.(resolved);
  } catch {
    /* an older desktop preload must never break the theme switch */
  }
}

type ThemeSnapshot = { mode: ThemeMode; pdfNight: boolean };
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
  systemPrefersDark: boolean;
  setMode: (mode: ThemeMode) => void;
  cycleMode: () => void;
  setPdfNight: (value: boolean) => void;
  togglePdfNight: () => void;
};

/** Lightweight theme hook shared by the reader header (and settings later). */
export function useTheme(): ThemeState {
  const [mode, setModeState] = useState<ThemeMode>(() => readStoredThemeMode());
  const [pdfNight, setPdfNightState] = useState<boolean>(() => readStoredPdfNight());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => prefersDarkScheme());

  const modeRef = useRef(mode); modeRef.current = mode;
  const pdfNightRef = useRef(pdfNight); pdfNightRef.current = pdfNight;

  const resolved = resolveTheme(mode, systemPrefersDark);

  useEffect(() => {
    applyThemeDocument(resolved, pdfNight);
  }, [resolved, pdfNight]);

  // Keep every reader instance on the same mode when one of them cycles.
  useEffect(() => {
    const listener: ThemeListener = (snapshot) => {
      setModeState(snapshot.mode);
      setPdfNightState(snapshot.pdfNight);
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
    broadcast({ mode: next, pdfNight: pdfNightRef.current });
  }, []);

  const cycleMode = useCallback(() => {
    const next = nextThemeMode(modeRef.current);
    setModeState(next);
    writeStoredThemeMode(next);
    broadcast({ mode: next, pdfNight: pdfNightRef.current });
  }, []);

  const setPdfNight = useCallback((value: boolean) => {
    setPdfNightState(value);
    writeStoredPdfNight(value);
    broadcast({ mode: modeRef.current, pdfNight: value });
  }, []);

  const togglePdfNight = useCallback(() => {
    setPdfNight(!pdfNightRef.current);
  }, [setPdfNight]);

  return {
    mode,
    resolved,
    pdfNight,
    effectivePdfNight: resolved === "dark" && pdfNight,
    systemPrefersDark,
    setMode,
    cycleMode,
    setPdfNight,
    togglePdfNight,
  };
}

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PDF_NIGHT_STORAGE_KEY,
  PDF_PAPER_COLOR_STORAGE_KEY,
  PDF_PAPER_STORAGE_KEY,
  THEME_MODE_LABELS,
  THEME_STORAGE_KEY,
  applyThemeDocument,
  nextThemeMode,
  readStoredPdfNight,
  readStoredPdfPaper,
  readStoredPdfPaperColor,
  readStoredThemeMode,
  resolvePdfPaperColor,
  resolveTheme,
  useTheme,
  writeStoredPdfNight,
  writeStoredPdfPaper,
  writeStoredPdfPaperColor,
  writeStoredThemeMode,
} from '../src/theme';

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.pdfNight;
  delete document.documentElement.dataset.pdfTint;
  delete document.documentElement.dataset.pdfPaper;
  document.documentElement.style.removeProperty('--pdf-paper-bg');
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('theme resolution', () => {
  it('resolves system through the OS preference and leaves explicit modes alone', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('sepia', true)).toBe('sepia');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('cycles light → sepia → dark → system → light', () => {
    expect(nextThemeMode('light')).toBe('sepia');
    expect(nextThemeMode('sepia')).toBe('dark');
    expect(nextThemeMode('dark')).toBe('system');
    expect(nextThemeMode('system')).toBe('light');
    expect(THEME_MODE_LABELS.sepia).toBe('护眼暖纸');
  });

  it('persists a valid mode and ignores garbage', () => {
    writeStoredThemeMode('sepia');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('sepia');
    expect(readStoredThemeMode()).toBe('sepia');
    localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    expect(readStoredThemeMode()).toBe('light');
    writeStoredPdfNight(true);
    expect(localStorage.getItem(PDF_NIGHT_STORAGE_KEY)).toBe('1');
    expect(readStoredPdfNight()).toBe(true);
    writeStoredPdfNight(false);
    expect(readStoredPdfNight()).toBe(false);
  });

  it('publishes data-theme and only enables the PDF night filter inside dark', () => {
    applyThemeDocument('sepia', true);
    expect(document.documentElement.dataset.theme).toBe('sepia');
    expect(document.documentElement.dataset.pdfNight).toBe('false');
    applyThemeDocument('dark', true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.pdfNight).toBe('true');
    applyThemeDocument('light', true);
    expect(document.documentElement.dataset.pdfNight).toBe('false');
  });
});

describe('useTheme', () => {
  it('cycles the mode, writes storage and updates every mounted reader', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    const first = renderHook(() => useTheme());
    const second = renderHook(() => useTheme());
    expect(first.result.current.resolved).toBe('light');

    act(() => first.result.current.cycleMode());
    expect(first.result.current.mode).toBe('sepia');
    expect(second.result.current.mode).toBe('sepia');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('sepia');
    expect(document.documentElement.dataset.theme).toBe('sepia');

    act(() => first.result.current.setPdfNight(true));
    expect(first.result.current.pdfNight).toBe(true);
    // Stored even when not dark; effective only on the dark theme.
    expect(first.result.current.effectivePdfNight).toBe(false);
    expect(document.documentElement.dataset.pdfNight).toBe('false');

    act(() => first.result.current.setMode('dark'));
    expect(first.result.current.effectivePdfNight).toBe(true);
    expect(document.documentElement.dataset.pdfNight).toBe('true');
    expect(second.result.current.mode).toBe('dark');
    first.unmount();
    second.unmount();
  });

  it('follows matchMedia changes while in system mode and detaches the listener', () => {
    const listeners = new Set<() => void>();
    let matches = false;
    const query = {
      get matches() { return matches; },
      addEventListener: (_: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
      addListener: (cb: () => void) => listeners.add(cb),
      removeListener: (cb: () => void) => listeners.delete(cb),
    };
    vi.stubGlobal('matchMedia', vi.fn(() => query));
    localStorage.setItem(THEME_STORAGE_KEY, 'system');
    const view = renderHook(() => useTheme());
    expect(view.result.current.resolved).toBe('light');
    matches = true;
    act(() => { for (const listener of listeners) listener(); });
    expect(view.result.current.resolved).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    view.unmount();
    // Unmount removes its listener (the Set still exists for this test's query).
    expect(listeners.size).toBe(0);
  });

  it('persists and broadcasts Zotero-style eye-care PDF paper colors', () => {
    expect(resolvePdfPaperColor('light', false, 'green', '#c7edcc')).toEqual({ active: true, mode: 'green', color: '#c7edcc' });
    expect(resolvePdfPaperColor('sepia', false, 'default', '#c7edcc')).toEqual({ active: true, mode: 'sepia', color: '#f4ecd8' });
    expect(resolvePdfPaperColor('dark', true, 'green', '#c7edcc')).toEqual({ active: false, mode: 'default', color: null });
    expect(resolvePdfPaperColor('light', false, 'custom', '#d0f0d8')).toEqual({ active: true, mode: 'custom', color: '#d0f0d8' });

    writeStoredPdfPaper('green');
    writeStoredPdfPaperColor('#dbead5');
    expect(readStoredPdfPaper()).toBe('green');
    expect(readStoredPdfPaperColor()).toBe('#dbead5');

    localStorage.setItem(PDF_PAPER_STORAGE_KEY, 'default');
    localStorage.setItem(PDF_PAPER_COLOR_STORAGE_KEY, 'not-a-color');
    expect(readStoredPdfPaperColor()).toBe('#c7edcc');

    const first = renderHook(() => useTheme());
    const second = renderHook(() => useTheme());
    act(() => first.result.current.setPdfPaper('green'));
    expect(second.result.current.pdfPaper).toBe('green');
    expect(document.documentElement.dataset.pdfTint).toBe('true');
    expect(document.documentElement.dataset.pdfPaper).toBe('green');
    expect(document.documentElement.style.getPropertyValue('--pdf-paper-bg')).toBe('#c7edcc');

    act(() => first.result.current.setPdfPaperColor('#d5ebd7'));
    expect(second.result.current.pdfPaper).toBe('custom');
    expect(document.documentElement.style.getPropertyValue('--pdf-paper-bg')).toBe('#d5ebd7');

    act(() => first.result.current.setPdfPaper('default'));
    expect(document.documentElement.dataset.pdfTint).toBe('false');
    expect(document.documentElement.style.getPropertyValue('--pdf-paper-bg')).toBe('');

    applyThemeDocument('dark', true, 'green', '#c7edcc');
    expect(document.documentElement.dataset.pdfNight).toBe('true');
    expect(document.documentElement.dataset.pdfTint).toBe('false');
    first.unmount();
    second.unmount();
  });
});

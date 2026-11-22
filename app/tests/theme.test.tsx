import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PDF_NIGHT_STORAGE_KEY,
  THEME_MODE_LABELS,
  THEME_STORAGE_KEY,
  applyThemeDocument,
  nextThemeMode,
  readStoredPdfNight,
  readStoredThemeMode,
  resolveTheme,
  useTheme,
  writeStoredPdfNight,
  writeStoredThemeMode,
} from '../src/theme';

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.pdfNight;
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
});

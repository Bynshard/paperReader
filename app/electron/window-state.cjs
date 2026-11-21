/**
 * Desktop window geometry persistence (Batch G4).
 *
 * Remembers size, position and the maximized flag across restarts in
 * `<userData>/window-state.json`.  A saved rectangle is only restored when it
 * still intersects a connected display's `workArea`: unplugging the external
 * monitor that hosted the window must not leave it stranded off-screen.
 *
 * Pure Node module (no Electron import) so the geometry rules stay unit
 * testable.
 */
const fs = require("node:fs");
const path = require("node:path");

const WINDOW_STATE_FILE = "window-state.json";
const MIN_WIDTH = 1100;
const MIN_HEIGHT = 700;
const MAX_WIDTH = 1600;
const MAX_HEIGHT = 980;
/** Minimum visible area (px) for a restored window to count as reachable. */
const MIN_VISIBLE = 64;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/** A display entry may come from Electron (`{workArea}`) or the tests (plain). */
function workAreaOf(display) {
  const area = display && (display.workArea || display);
  if (!area || !isFiniteNumber(area.x) || !isFiniteNumber(area.y) || !isFiniteNumber(area.width) || !isFiniteNumber(area.height)) {
    return null;
  }
  return { x: area.x, y: area.y, width: area.width, height: area.height };
}

function intersection(a, b) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

/** True when at least `MIN_VISIBLE` px of the window lies on a display. */
function isVisibleOnAnyDisplay(bounds, displays) {
  if (!bounds) return false;
  return (displays || []).some((display) => {
    const area = workAreaOf(display);
    if (!area) return false;
    const overlapWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapWidth >= MIN_VISIBLE && overlapHeight >= MIN_VISIBLE;
  });
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 88% of the primary work area, clamped into `[1100×700, 1600×980]` and never
 * larger than the screen itself, centred on that screen.
 */
function defaultBounds(display) {
  const area = workAreaOf(display) || { x: 0, y: 0, width: 1440, height: 940 };
  const width = clamp(Math.round(area.width * 0.88), MIN_WIDTH, Math.min(MAX_WIDTH, area.width));
  const height = clamp(Math.round(area.height * 0.88), MIN_HEIGHT, Math.min(MAX_HEIGHT, area.height));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

function normalizeState(value) {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(isFiniteNumber)) return null;
  if (width < 400 || height < 300) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), isMaximized: value.isMaximized === true };
}

/** Read the saved state, returning `null` for missing/corrupt/off-screen data. */
function loadWindowState(file, displays) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  const state = normalizeState(parsed);
  if (!state) return null;
  if (!isVisibleOnAnyDisplay(state, displays)) return null;
  return state;
}

/** Atomic write (tmp + rename): a crash mid-save never leaves a truncated file. */
function saveWindowState(file, state) {
  const normalized = normalizeState(state);
  if (!normalized) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(normalized));
    fs.renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  WINDOW_STATE_FILE,
  MIN_WIDTH,
  MIN_HEIGHT,
  MAX_WIDTH,
  MAX_HEIGHT,
  MIN_VISIBLE,
  defaultBounds,
  isVisibleOnAnyDisplay,
  loadWindowState,
  saveWindowState,
};

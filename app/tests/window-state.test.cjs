const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  MAX_HEIGHT,
  MAX_WIDTH,
  MIN_HEIGHT,
  MIN_WIDTH,
  defaultBounds,
  isVisibleOnAnyDisplay,
  loadWindowState,
  saveWindowState,
} = require('../electron/window-state.cjs');

const display = (x, y, width, height) => ({ workArea: { x, y, width, height } });
const primary = display(0, 0, 1920, 1080);

test('the first launch uses 88% of the primary work area within the design limits', () => {
  const bounds = defaultBounds(primary);
  assert.equal(bounds.width, Math.min(MAX_WIDTH, Math.round(1920 * 0.88)));
  assert.equal(bounds.height, Math.min(MAX_HEIGHT, Math.round(1080 * 0.88)));
  assert.ok(bounds.width <= MAX_WIDTH && bounds.height <= MAX_HEIGHT);
  assert.ok(bounds.width >= MIN_WIDTH && bounds.height >= MIN_HEIGHT);
  assert.equal(bounds.x + bounds.width / 2, 960);
  assert.equal(bounds.y + bounds.height / 2, 540);

  // A tiny work area never produces a window larger than the screen.
  const small = defaultBounds(display(0, 0, 1280, 720));
  assert.ok(small.width <= 1280 && small.height <= 720);
  assert.ok(small.width >= MIN_WIDTH && small.height >= MIN_HEIGHT);
});

test('a saved state round-trips and remains real numbers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-state-'));
  try {
    const file = path.join(dir, 'nested', 'window-state.json');
    assert.equal(saveWindowState(file, { x: 100, y: 80, width: 1400, height: 900, isMaximized: true }), true);
    assert.deepEqual(loadWindowState(file, [primary]), { x: 100, y: 80, width: 1400, height: 900, isMaximized: true });
    assert.equal(fs.existsSync(`${file}.tmp`), false, 'the temp file is renamed, never left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt, truncated and undersized state files are ignored instead of crashing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-state-'));
  try {
    for (const body of ['', '{not json', 'null', '{"x":10,"y":10,"width":"wide","height":900}', '{"x":10,"y":10,"width":50,"height":50}']) {
      const file = path.join(dir, `bad-${Buffer.from(body).toString('hex')}.json`);
      fs.writeFileSync(file, body);
      assert.equal(loadWindowState(file, [primary]), null);
    }
    assert.equal(loadWindowState(path.join(dir, 'missing.json'), [primary]), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an off-screen rectangle from an unplugged monitor is not restored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-state-'));
  try {
    const file = path.join(dir, 'window-state.json');
    // Saved on a second monitor at x=1920; that monitor is gone now.
    saveWindowState(file, { x: 2200, y: 100, width: 1400, height: 900, isMaximized: false });
    assert.equal(loadWindowState(file, [primary]), null);
    assert.equal(isVisibleOnAnyDisplay({ x: 2200, y: 100, width: 1400, height: 900 }, [primary]), false);
    // Plugging the monitor back in (or moving the window back) restores it.
    assert.ok(loadWindowState(file, [primary, display(1920, 0, 1920, 1080)]));
    assert.equal(isVisibleOnAnyDisplay({ x: 1800, y: 100, width: 1400, height: 900 }, [primary]), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a display without a usable workArea is skipped', () => {
  assert.equal(isVisibleOnAnyDisplay({ x: 0, y: 0, width: 800, height: 600 }, [null, {}, { workArea: { width: 100 } }]), false);
});

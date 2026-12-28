/**
 * Privacy-preserving application diagnostics.
 *
 * Full JSONL activity logs stay under the user-data directory (bounded to two
 * rotated segments) and error reports only carry non-sensitive operational
 * fields.  URLs, request bodies, credentials and raw exception/paper text are
 * deliberately stripped before anything is persisted.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const LEVELS = new Set(['debug', 'info', 'warning', 'error']);
const DEFAULT_SEGMENT_BYTES = 256 * 1024;

function networkHost(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (!url.hostname) return undefined;
    return url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return undefined;
  }
}

function boundedString(value, max = 200) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text ? text.slice(0, max) : undefined;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function integerNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined;
}

function rendererSample(input) {
  const source = input && typeof input === 'object' ? input : {};
  const event = boundedString(source.event, 100);
  if (!event) return null;
  // Renderer events must never carry file paths, exception messages or raw
  // payloads (all of which can contain paper text or library paths).
  const sample = { event };
  if (typeof source.level === 'string' && LEVELS.has(source.level)) sample.level = source.level;
  const duration = finiteNumber(source.duration_ms);
  if (duration !== undefined) sample.duration_ms = Math.max(0, duration);
  return sample;
}

function parsePrefixedJson(line, prefix) {
  if (typeof line !== 'string') return null;
  const text = line.trim();
  if (!text.startsWith(prefix)) return null;
  try {
    const parsed = JSON.parse(text.slice(prefix.length).trim());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function coreNetworkSample(line) {
  const data = parsePrefixedJson(line, 'MOONLIGHT_DIAGNOSTIC ');
  if (!data) return null;
  const sample = {};
  const id = finiteNumber(data.id);
  if (id !== undefined) sample.id = id;
  const service = boundedString(data.service, 80);
  if (service) sample.service = service;
  const phase = boundedString(data.phase, 80);
  if (phase) sample.phase = phase;
  let host;
  if (typeof data.host === 'string') {
    host = data.host.includes('://') ? networkHost(data.host) : boundedString(data.host, 200)?.replace(/^.*@/, '');
    if (host && !/^[A-Za-z0-9._:[\]-]+$/.test(host)) host = undefined;
  }
  if (host) sample.host = host;
  const status = integerNumber(data.status);
  if (status !== undefined) sample.status = status;
  const duration = finiteNumber(data.duration_ms);
  if (duration !== undefined) sample.duration_ms = Math.max(0, duration);
  return Object.keys(sample).length ? sample : null;
}

function coreDatabaseSample(line) {
  const data = parsePrefixedJson(line, 'MOONLIGHT_DATABASE ');
  if (!data) return null;
  const event = boundedString(data.event, 100);
  if (!event) return null;
  const sample = { event };
  for (const key of ['schema_from', 'schema_to']) {
    const value = integerNumber(data[key]);
    if (value !== undefined) sample[key] = value;
  }
  const duration = finiteNumber(data.duration_ms);
  if (duration !== undefined) sample.duration_ms = Math.max(0, duration);
  const statement = boundedString(data.statement, 80);
  if (statement) sample.statement = statement;
  if (event === 'sqlite_profile') sample.level = 'warning';
  return sample;
}

function coreWorkflowSample(input) {
  const source = input && typeof input === 'object' ? input : {};
  const rawEvent = boundedString(source.event, 100);
  if (!rawEvent) return null;
  const sample = {};
  if (rawEvent === 'job') {
    sample.event = 'translation_job';
    const job = boundedString(source.jobId, 120) || boundedString(source.job, 120);
    if (job) sample.job = job;
    const phase = boundedString(source.phase, 80);
    if (phase) sample.phase = phase;
    const progress = finiteNumber(source.progress);
    if (progress !== undefined) sample.percent = Math.max(0, Math.min(100, Math.round(progress)));
  } else {
    sample.event = rawEvent;
    const job = boundedString(source.jobId, 120) || boundedString(source.job, 120);
    if (job) sample.job = job;
    const phase = boundedString(source.phase, 80);
    if (phase) sample.phase = phase;
    const progress = finiteNumber(source.progress);
    if (progress !== undefined) sample.percent = Math.max(0, Math.min(100, Math.round(progress)));
  }
  return sample;
}

function consoleSample(input, _stack) {
  const source = input && typeof input === 'object' ? input : {};
  const level = typeof source.level === 'string' && LEVELS.has(source.level) ? source.level : 'info';
  const sample = { level };
  let file;
  if (typeof source.sourceId === 'string' && source.sourceId.trim()) {
    let value = source.sourceId.trim().replace(/[?#].*$/, '');
    if (/^file:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        value = decodeURIComponent(url.pathname);
      } catch { /* keep raw value for basename extraction */ }
    }
    file = value.split(/[\\/]/).filter(Boolean).pop();
    file = boundedString(file, 160);
  }
  if (file) sample.file = file;
  const line = integerNumber(source.lineNumber);
  if (line !== undefined && line >= 0) sample.line = line;
  return sample;
}

function serializeRecord(record) {
  return JSON.stringify(record);
}

/** Keep every persisted line valid JSON even for an oversized single record. */
function fitLine(record, limit) {
  const full = serializeRecord(record);
  if (Buffer.byteLength(full) <= limit) return full;
  const compact = { ...record };
  for (const key of Object.keys(compact)) {
    if (!['seq', 'at', 'delta_ms', 'source', 'event', 'level'].includes(key)) delete compact[key];
  }
  let line = serializeRecord(compact);
  if (Buffer.byteLength(line) <= limit) return line;
  line = serializeRecord({
    seq: compact.seq,
    at: compact.at,
    source: typeof compact.source === 'string' ? compact.source.slice(0, 24) : 'app',
    event: 'oversized_record',
    level: compact.level || 'warning',
  });
  return Buffer.byteLength(line) <= limit ? line : null;
}

function createDiagnostics(directory, options = {}) {
  const segmentBytes = Number.isFinite(options.segmentBytes) && options.segmentBytes > 0
    ? Math.floor(options.segmentBytes)
    : DEFAULT_SEGMENT_BYTES;
  const budget = segmentBytes * 2;
  let records = [];
  let sequence = 0;
  let lastAt = Date.now();
  let flushChain = Promise.resolve();

  const currentFile = path.join(directory, 'current.jsonl');
  const previousFile = path.join(directory, 'previous.jsonl');

  function trimRecords() {
    let total = 0;
    let start = records.length;
    for (let i = records.length - 1; i >= 0; i--) {
      const size = Buffer.byteLength(serializeRecord(records[i])) + (start === records.length ? 0 : 1);
      if (total + size > budget && start < records.length) break;
      total += size;
      start = i;
    }
    if (start > 0) records = records.slice(start);
  }

  function loadSegment(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
    const rows = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (row && typeof row === 'object' && !Array.isArray(row) && typeof row.event === 'string') rows.push(row);
      } catch { /* a torn line from a crash must not discard the file */ }
    }
    return rows;
  }

  // Load synchronously so callers can inspect the restored log immediately
  // after construction (the main process does this while building menus).
  records = [...loadSegment(previousFile), ...loadSegment(currentFile)];
  trimRecords();
  let verbose = false;
  for (const row of records) {
    if (row.event === 'capture_mode' && typeof row.verbose === 'boolean') verbose = row.verbose;
    if (Number.isFinite(row.seq)) sequence = Math.max(sequence, row.seq);
  }
  if (records.length) {
    const last = records[records.length - 1];
    if (typeof last.at === 'number' && Number.isFinite(last.at)) lastAt = last.at;
  }

  function record(source, event, fields = {}) {
    const now = Date.now();
    const delta = Math.max(0, now - lastAt);
    lastAt = now;
    const data = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : {};
    const requestedLevel = typeof data.level === 'string' && LEVELS.has(data.level) ? data.level : undefined;
    const level = requestedLevel || (/error|fail/i.test(String(event)) ? 'error' : 'info');
    sequence += 1;
    const row = {
      seq: sequence,
      at: now,
      delta_ms: delta,
      source: boundedString(source, 40) || 'app',
      event: boundedString(event, 100) || 'event',
      ...data,
      level,
    };
    // Keep the delta monotonic even if a field overwrote it.
    row.delta_ms = Math.max(0, Number.isFinite(row.delta_ms) ? row.delta_ms : delta);
    records.push(row);
    trimRecords();
    return row;
  }

  async function writeSegments(list) {
    const lines = list.map((record) => fitLine(record, segmentBytes)).filter((line) => line !== null);
    const currentLines = [];
    let currentBytes = 0;
    let index = lines.length - 1;
    for (; index >= 0; index--) {
      const size = Buffer.byteLength(lines[index]) + (currentLines.length ? 1 : 0);
      if (currentLines.length && currentBytes + size > segmentBytes) break;
      currentLines.unshift(lines[index]);
      currentBytes += size;
    }
    const previousLines = [];
    let previousBytes = 0;
    for (; index >= 0; index--) {
      const size = Buffer.byteLength(lines[index]) + (previousLines.length ? 1 : 0);
      if (previousLines.length && previousBytes + size > segmentBytes) break;
      previousLines.unshift(lines[index]);
      previousBytes += size;
    }
    await fsp.mkdir(directory, { recursive: true });
    const writeAtomic = async (target, content) => {
      const temporary = `${target}.${process.pid}.tmp`;
      await fsp.writeFile(temporary, content, { mode: 0o600 });
      await fsp.rename(temporary, target);
    };
    if (currentLines.length) {
      await writeAtomic(currentFile, currentLines.join('\n') + '\n');
    } else {
      await fsp.rm(currentFile, { force: true }).catch(() => {});
    }
    if (previousLines.length) {
      await writeAtomic(previousFile, previousLines.join('\n') + '\n');
    } else {
      await fsp.rm(previousFile, { force: true }).catch(() => {});
    }
  }

  function flush() {
    const run = async () => {
      // Repeat while new records arrive during the write: a record emitted
      // immediately after flush() starts must still be captured by that flush.
      for (;;) {
        const snapshot = records.slice();
        const lastSeq = snapshot.length ? snapshot[snapshot.length - 1].seq : sequence;
        await writeSegments(snapshot);
        const currentLastSeq = records.length ? records[records.length - 1].seq : sequence;
        if (currentLastSeq === lastSeq) break;
      }
    };
    const next = flushChain.then(run, run);
    flushChain = next.catch(() => {});
    return next;
  }

  function snapshot(errorsOnly = false) {
    const rows = errorsOnly
      ? records.filter((row) => row.level === 'warning' || row.level === 'error' || row.source === 'system')
      : records;
    return rows.map(serializeRecord).join('\n');
  }

  async function setVerbose(value) {
    const next = !!value;
    if (verbose === next) return next;
    verbose = next;
    record('system', 'capture_mode', { verbose: next });
    return verbose;
  }

  return {
    get verbose() { return verbose; },
    record,
    setVerbose,
    flush,
    snapshot,
  };
}

module.exports = {
  createDiagnostics,
  rendererSample,
  coreNetworkSample,
  coreDatabaseSample,
  coreWorkflowSample,
  consoleSample,
  networkHost,
};

// Yield the bulk queue between batches so AI/export work can also make progress.
const BATCH_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * LOCAL-09: one case-insensitive PDF predicate shared by the dialog filter and
 * the drag-and-drop IPC path, so a `.PDF` accepted by the OS picker cannot be
 * dropped by our own filter (and vice versa).
 */
function isPdfPath(value) {
  return typeof value === 'string' && /\.pdf$/i.test(value.trim());
}

/**
 * LOCAL-05: a batch timeout only cancels *our wait* — the sidecar may still
 * finish writing the files.  Therefore a failed/timed-out batch must not throw
 * away the results of earlier batches (the UI then said "全部失败" while the
 * files were in the library).  Already imported rows are returned untouched and
 * every not-yet-confirmed path becomes an explicit `failed` row with the
 * readable error; later batches are not attempted after a transport failure
 * (the sidecar is likely gone), but they are still reported per-file.
 */
async function importBatches(paths, call, progress, batchSize = 50) {
  const queue = Array.isArray(paths) ? paths : [];
  const results = [];
  let failure = '';
  progress({ completed: 0, total: queue.length });
  for (let offset = 0; offset < queue.length; offset += batchSize) {
    const batch = queue.slice(offset, offset + batchSize);
    if (!failure) {
      try {
        const imported = await call('import_pdfs', { paths: batch }, BATCH_TIMEOUT_MS);
        if (Array.isArray(imported)) results.push(...imported);
        else if (imported && typeof imported === 'object') results.push(imported);
      } catch (error) {
        failure = String(error && error.message ? error.message : error) || '导入批次失败';
      }
    }
    if (failure) {
      // Do not claim success for paths the sidecar never confirmed; keep one
      // explicit row per file so the renderer counts "失败 N 篇" truthfully.
      for (const path of batch) results.push({ status: 'failed', path, error: failure });
    }
    progress({ completed: results.length, total: queue.length });
  }
  return results;
}

module.exports = { importBatches, isPdfPath, BATCH_TIMEOUT_MS };

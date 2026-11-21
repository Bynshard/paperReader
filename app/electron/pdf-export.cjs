/**
 * Desktop PDF export / reveal plumbing (Batch G2).
 *
 * Deliberately a separate, dependency-injected module:
 *  - the main process stays a thin IPC whitelist,
 *  - the security-critical rules (版本解析、库内文件保护、路径解析) are unit
 *    tested with plain Node, without booting Electron.
 *
 * Hard rule: 原文/译文永远只读。 导出先让用户选择新路径再 copyFile，
 * 任何指向论文库内部（或版本文件本身）的目标都会被拒绝。
 */
const nodeFs = require('node:fs');
const nodePath = require('node:path');

const PDF_EXPORT_TIMEOUT_MS = 60_000;
const KINDS = ['source', 'translated'];
const KIND_LABEL = {source: '原文', translated: '译文'};

function normalizeKind(kind) {
  return kind === 'source' ? 'source' : 'translated';
}

/** Strip any directory component and characters a filesystem refuses. */
function safeFileName(value, fallback = 'moonlight.pdf') {
  const cleaned = String(value == null ? '' : value)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const name = cleaned || fallback;
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

function defaultExportName(input, kind, sourceFile) {
  if (typeof input.defaultName === 'string' && input.defaultName.trim()) return safeFileName(input.defaultName);
  const stem = nodePath.basename(String(sourceFile || 'paper'), nodePath.extname(String(sourceFile || ''))) || 'paper';
  return safeFileName(`${stem}-${KIND_LABEL[kind]}`);
}

/** Case-insensitive containment check (Windows/macOS libraries are case-folded). */
function isInsideDirectory(root, candidate) {
  if (!root) return false;
  const normalize = (value) => {
    const resolved = nodePath.resolve(String(value));
    return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
  };
  const base = normalize(root);
  const target = normalize(candidate);
  return target === base || target.startsWith(base + nodePath.sep);
}

function createPdfExport({
  call,
  dialog,
  shell,
  fs = nodeFs,
  path = nodePath,
  getWindow = () => null,
  libraryRoot = () => '',
  timeoutMs = PDF_EXPORT_TIMEOUT_MS,
} = {}) {
  function resolveFile(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw new Error('sidecar 没有返回版本文件路径，无法导出');
    return path.resolve(raw);
  }

  async function ensureReadable(file) {
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      throw new Error('版本文件已不存在，请重新导入或重新生成译文');
    }
    if (!stat.isFile()) throw new Error('版本路径不是 PDF 文件');
    return file;
  }

  /**
   * Resolve an explicit `versionId`, or fall back to the paper's primary
   * version of the requested kind (`paper_pdf` already returns the newest
   * translated / the oldest source version, plus its path).
   */
  async function describeVersion(input = {}) {
    if (typeof call !== 'function') throw new Error('sidecar 未连接，无法定位 PDF 版本');
    const kind = normalizeKind(input.kind);
    const explicit = typeof input.versionId === 'string' ? input.versionId.trim() : '';
    if (explicit) {
      const info = await call('version_path', {version_id: explicit}, timeoutMs);
      return {kind, versionId: explicit, file: await ensureReadable(resolveFile(info && info.path))};
    }
    const paperId = typeof input.paperId === 'string' ? input.paperId.trim() : '';
    if (!paperId) throw new Error('缺少论文标识，无法定位 PDF 版本');
    let info;
    try {
      info = await call('paper_pdf', {paper_id: paperId, kind}, timeoutMs);
    } catch {
      throw new Error(kind === 'source' ? '这篇论文没有可导出的原文 PDF' : '这篇论文还没有译文 PDF，请先完成整篇翻译');
    }
    const versionId = info && (info.version_id || info.versionId);
    if (typeof versionId !== 'string' || !versionId) throw new Error('sidecar 没有返回版本标识，无法导出');
    return {kind, versionId, file: await ensureReadable(resolveFile(info && info.path))};
  }

  function libraryPath() {
    const root = typeof libraryRoot === 'function' ? libraryRoot() : libraryRoot;
    return typeof root === 'string' ? root : '';
  }

  async function exportPdf(input = {}) {
    if (!dialog || typeof dialog.showSaveDialog !== 'function') throw new Error('当前环境不支持另存为对话框，请在桌面端操作');
    const {kind, versionId, file} = await describeVersion(input);
    const options = {
      title: `导出${KIND_LABEL[kind]} PDF`,
      defaultPath: defaultExportName(input, kind, file),
      filters: [{name: 'PDF', extensions: ['pdf']}],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const win = typeof getWindow === 'function' ? getWindow() : null;
    const choice = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    // Reader/`pdf:export` 的调用方读 `canceled`（美式拼写），这里保持一致。
    if (!choice || choice.canceled || !choice.filePath) return {saved: false, canceled: true, cancelled: true, versionId};
    const dest = path.resolve(choice.filePath);
    // The library owns 原文/译文: an export must never land inside it, and can
    // never be the version file itself.
    if (dest === file) throw new Error('导出位置不能是库内原文/译文本身，请选择一个新文件');
    if (isInsideDirectory(libraryPath(), dest)) throw new Error('导出位置不能在论文库目录内，请选择论文库之外的路径');
    await fs.promises.copyFile(file, dest);
    return {saved: true, path: dest, versionId, kind};
  }

  async function revealVersion(input = {}) {
    const {kind, versionId, file} = await describeVersion(input);
    if (!shell || typeof shell.showItemInFolder !== 'function') throw new Error('当前环境不支持打开系统文件管理器，请在桌面端操作');
    shell.showItemInFolder(file);
    return {ok: true, path: file, versionId, kind};
  }

  /**
   * Batch G8: write highlights/underlines/strikeouts into a standard PDF
   * `/Annots` array and save it as a NEW file (the library copy stays read-only).
   * The Rust sidecar writes the file (lopdf); this module only owns the native
   * save dialog and the "never inside the library / never the source file"
   * guard.
   */
  async function exportAnnotatedPdf(input = {}) {
    if (!dialog || typeof dialog.showSaveDialog !== 'function') throw new Error('当前环境不支持另存为对话框，请在桌面端操作');
    if (typeof call !== 'function') throw new Error('sidecar 未连接，无法导出带批注 PDF');
    const {kind, versionId, file} = await describeVersion(input);
    const options = {
      title: '导出带批注 PDF',
      defaultPath: defaultExportName({...input, defaultName: input.defaultName || undefined}, kind, file).replace(/\.pdf$/i, '-批注.pdf'),
      filters: [{name: 'PDF', extensions: ['pdf']}],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const win = typeof getWindow === 'function' ? getWindow() : null;
    const choice = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (!choice || choice.canceled || !choice.filePath) return {saved: false, canceled: true, cancelled: true, versionId};
    const dest = path.resolve(choice.filePath);
    if (dest === file) throw new Error('导出位置不能是库内原文/译文本身，请选择一个新文件');
    if (isInsideDirectory(libraryPath(), dest)) throw new Error('导出位置不能在论文库目录内，请选择论文库之外的路径');
    const paperId = typeof input.paperId === 'string' ? input.paperId.trim() : '';
    const result = await call('export_annotated_pdf', {
      ...(paperId ? {paper_id: paperId} : {}),
      version_id: versionId,
      dest_path: dest,
    }, timeoutMs);
    return {saved: true, path: dest, versionId, kind, count: result && Number(result.count) || 0};
  }

  return {exportPdf, revealVersion, exportAnnotatedPdf, describeVersion, isInsideDirectory, normalizeKind, safeFileName, defaultExportName};
}

module.exports = {
  createPdfExport,
  isInsideDirectory,
  safeFileName,
  defaultExportName,
  normalizeKind,
  PDF_EXPORT_TIMEOUT_MS,
  KINDS,
};

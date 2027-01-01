const { contextBridge, ipcRenderer, webUtils } = require("electron");

const draftFlushers = new Set();
ipcRenderer.on("app:flush-drafts", async (_event, request) => {
  const results = await Promise.allSettled([...draftFlushers].map((flush) => Promise.resolve().then(flush)));
  ipcRenderer.send("app:drafts-flushed", request, results.every((result) => result.status === "fulfilled" && result.value !== false));
});

/**
 * Only ids and small, validated option objects cross this bridge.  File paths
 * are resolved by the main process from a paper/version id, so the renderer can
 * never point an export/reveal at an arbitrary location.
 */
const pdfTarget = (input) => {
  const source = input && typeof input === "object" ? input : {};
  const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  return {
    paperId: text(source.paperId),
    kind: source.kind === "source" ? "source" : "translated",
    versionId: text(source.versionId),
    defaultName: text(source.defaultName),
  };
};

contextBridge.exposeInMainWorld("moonlight", {
  call: (method, params, timeoutMs) => ipcRenderer.invoke("api:call", { method, params, timeoutMs }),
  pickPdfs: () => ipcRenderer.invoke("dialog:pick-pdfs"),
  importPaths: (paths) => ipcRenderer.invoke("dialog:import-paths", { paths }),
  importIdentifier: (input, requestId, destinationId) => ipcRenderer.invoke("dialog:import-identifier", { input, requestId, destinationId }),
  onIdentifierImportTrace: (cb) => {
    if (typeof cb !== "function") return () => {};
    const handler = (_event, payload) => cb(String(payload?.requestId || ""), String(payload?.line || ""));
    ipcRenderer.on("identifier-import:trace", handler);
    return () => ipcRenderer.removeListener("identifier-import:trace", handler);
  },
  copyIdentifierDiagnostics: (text) => ipcRenderer.invoke("clipboard:write", { text }),
  writeClipboard: (text) => ipcRenderer.invoke("clipboard:write", { text }),
  attachPdf: (paperId) => ipcRenderer.invoke("dialog:attach-pdf", { paperId }),
  connectorAction: (action, input) => ipcRenderer.invoke("browser-connector:action", { action, input }),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  readPdf: (paperId, kind, versionId) => ipcRenderer.invoke("pdf:bytes", { paperId, kind, versionId }),
  // 导出译文/原文 PDF（另存新路径）与在文件管理器中定位版本文件。
  exportPdf: (input) => ipcRenderer.invoke("pdf:export", pdfTarget(input)),
  revealVersion: (input) => ipcRenderer.invoke("pdf:reveal", pdfTarget(input)),
  exportAnnotatedPdf: (input) => ipcRenderer.invoke("pdf:exportAnnotated", pdfTarget(input)),
  pickDirectory: () => ipcRenderer.invoke("dialog:pick-directory"),
  revealAttachment: (paperId, fileId) => ipcRenderer.invoke("attachment:reveal", { paperId, fileId }),
  syncSettings: () => ipcRenderer.invoke('sync:settings'),
  testSync: (profile) => ipcRenderer.invoke('sync:test', { profile }),
  configureSync: (input) => ipcRenderer.invoke('sync:configure',input),
  lanInfo: () => ipcRenderer.invoke('lan:info'),
  configureLan: (input) => ipcRenderer.invoke('lan:configure',input),
  saveText: (defaultName, text) => ipcRenderer.invoke("dialog:save-text", { defaultName, text }),
  translationAction: (action, input) => ipcRenderer.invoke('translation:action', {action,input}),
  academicAction: (action, input) => ipcRenderer.invoke('academic:action', { action, input }),
  aiAction: (action, input) => ipcRenderer.invoke("ai:action", {action,input}),
  backup: action => ipcRenderer.invoke("library:backup",action),
  configTransfer: (action, input) => ipcRenderer.invoke('config:transfer', { action, input }),
  appInfo: () => ipcRenderer.invoke("app:info"),
  onEvent: (cb) => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on("sidecar:event", handler);
    return () => ipcRenderer.removeListener("sidecar:event", handler);
  },
  // One acknowledgement covers every mounted reader in this renderer.
  onFlushDrafts: (cb) => {
    if (typeof cb !== "function") return () => {};
    draftFlushers.add(cb);
    return () => { draftFlushers.delete(cb); };
  },
});

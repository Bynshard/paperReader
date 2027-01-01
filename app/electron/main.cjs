/**
 * Moonlight desktop main process.
 *
 * Security model:
 *  - renderer has no Node integration, is sandboxed and context-isolated;
 *  - the preload exposes a tiny, explicit API (no generic fs/child_process);
 *  - every file path is resolved by the Python sidecar from a paper/version id;
 *  - saved model credentials stay in encrypted app settings and the sidecar
 *    environment; the renderer receives only a configured flag;
 *  - external navigation and new windows are denied.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, session, safeStorage, protocol, net, Menu, screen, clipboard } = require("electron");
const { createMenuTemplate } = require('./app-menu.cjs');
const { WINDOW_STATE_FILE, defaultBounds, loadWindowState, saveWindowState } = require('./window-state.cjs');
const { createAiService } = require('./ai-service.cjs');
const { createTranslationSettings, TRANSLATION_SETTINGS_ACTIONS, appInfoSummary } = require('./translation-settings.cjs');
const { createPdfExport, isInsideDirectory } = require('./pdf-export.cjs');
const { createSyncSettings } = require('./sync-settings.cjs');
const { createAcademicSettings } = require('./academic-settings.cjs');
const { createLanService } = require('./lan-service.cjs');
const { importBatches, isPdfPath } = require('./import-batches.cjs');
const { importIdentifier } = require('./import-identifier.cjs');
const { createBrowserConnector } = require('./browser-connector.cjs');
const { createConfigTransfer } = require('./config-transfer.cjs');
const { createDiagnostics, coreNetworkSample, coreDatabaseSample, coreWorkflowSample, consoleSample } = require('./diagnostics.cjs');
const { createIdentifierFetch } = require('./identifier-proxy.cjs');
const { isAllowedNavigation } = require('./navigation.cjs');
const { sanitizeIpcError } = require('./user-errors.cjs');
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const readline = require("node:readline");
const { Readable } = require("node:stream");
const {pathToFileURL} = require('node:url');
protocol.registerSchemesAsPrivileged([
  {scheme:'moonlight-ocr',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}},
  // Range-capable PDF stream: 3.1K pages and 100MB scans must not be copied
  // through IPC, and pdf.js needs byte ranges for fast first paint.
  {scheme:'moonlight-pdf',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}},
]);

if(process.env.MOONLIGHT_USER_DATA){const profile=path.resolve(process.env.MOONLIGHT_USER_DATA);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);}

let win = null;
let sidecar = null;
let restartEnabled = false;
let restartTimer;
let retries = 0;
const approvedBabeldoc = new Set();
const rendererMethods = new Set([
  'add_annotation', 'add_category', 'ai_clear', 'ai_delete', 'ai_digest', 'ai_history', 'ai_prepare', 'ai_tag_paper',
  'append_note', 'blocks', 'bulk_assign', 'bulk_purge', 'bulk_restore', 'bulk_set_status',
  'bulk_trash', 'bulk_unassign', 'cancel_job', 'claim_verify', 'delete_annotation',
  'document_text_status', 'empty_trash', 'explain', 'export', 'folder_delete',
  'folder_merge', 'folder_move', 'get_paper', 'import_bibliography', 'list_annotations',
  'list_duplicates', 'list_glossary', 'list_jobs', 'list_papers', 'list_papers_page',
  'list_taxonomy', 'merge_papers', 'organize_plan', 'purge_paper', 'refresh_citations',
  'refresh_metadata', 'restore_paper', 'save_category', 'save_glossary', 'save_paper',
  'search_blocks', 'resolve_reference', 'set_blocks', 'set_categories', 'set_reading_position', 'set_short_note',
  'set_tags', 'start_translate', 'sync_cancel', 'sync_conflicts', 'sync_resolve',
  'sync_start', 'sync_status', 'sync_test', 'synthesis_matrix', 'tag_create', 'tag_delete', 'tag_rename',
  'tag_set_color', 'translate_text', 'trash_paper', 'update_annotation', 'update_paper',
  'zotero_api_import', 'zotero_files', 'zotero_import', 'zotero_probe',
]);

function rendererUrl() {
  return (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) || pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;
}

function isRendererDocument(raw) {
  try {
    const current = new URL(raw);
    const expected = new URL(rendererUrl());
    return current.protocol === expected.protocol && current.host === expected.host &&
      current.pathname === expected.pathname && !current.username && !current.password;
  } catch { return false; }
}
let seq = 0;
let syncSettings;
let translationSettings;
let academicSettings;
// Set once the encrypted settings file has been read: before that, `app:info`
// still falls back to the boot-time environment.
let translationSettingsReady = false;
let pdfExport;
let aiService;
let lanService;
let browserConnector = null;
let configTransfer = null;
let diagnostics = null;
let diagnosticsDir = null;
let identifierFetch = null;
// Last `serve_ready` event forwarded by the Rust sidecar: the active pairing
// token is passed at spawn time (`--serve-token`, persisted by lan-service), so
// the settings card reads it from this cache instead of guessing.
let serveReady = null;
let libraryOverride=null;
const pending = new Map();

/**
 * NOTE-07: before the window closes or the app quits, ask the renderer to flush
 * its pending note draft (`app:flush-drafts`) and wait for confirmation
 * that every mounted editor saved its text or stored a recoverable draft.
 */
let rendererFlushPromise = null;
let rendererFlushRequest = 0;
function flushRendererDrafts() {
  if (rendererFlushPromise) return rendererFlushPromise;
  const contents = win && !win.isDestroyed() ? win.webContents : null;
  if (!contents || contents.isDestroyed()) return Promise.resolve(true);
  const request = ++rendererFlushRequest;
  rendererFlushPromise = new Promise((resolve) => {
    const finish = (flushed) => {
      clearTimeout(timer);
      ipcMain.removeListener('app:drafts-flushed', onFlushed);
      resolve(flushed);
    };
    const onFlushed = (event, reply, persisted) => {
      if (event.sender === contents && reply === request) finish(persisted !== false);
    };
    const timer = setTimeout(() => finish(null), 5000);
    ipcMain.on('app:drafts-flushed', onFlushed);
    try {
      contents.send('app:flush-drafts', request);
    } catch {
      finish(null);
    }
  });
  return rendererFlushPromise;
}

let draftCloseDialogOpen = false;
function showDraftCloseError() {
  if (!win || win.isDestroyed() || draftCloseDialogOpen) return;
  draftCloseDialogOpen = true;
  void dialog.showMessageBox(win, {
    type: 'warning',
    message: '还有草稿未保存',
    detail: '请检查正在编辑的笔记或论文资料。保存或复制当前草稿后，再关闭应用。',
  }).catch(() => {}).finally(() => { draftCloseDialogOpen = false; });
}

function projectRoot() {
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "..", "..");
}

/**
 * Built frontend directory served by `moonlight-core --static` for the tablet.
 * The native sidecar cannot read inside Electron's app.asar, so `package.mjs`
 * unpacks `dist` via `asar.unpackDir`; the installed app therefore finds it in
 * `resources/app.asar.unpacked/dist`. Extra on-disk layouts remain as fallbacks.
 */
function staticDistDir() {
  const candidates = app.isPackaged
    ? [
      path.join(process.resourcesPath, "app.asar.unpacked", "dist"),
      path.join(process.resourcesPath, "dist"),
      path.join(process.resourcesPath, "app", "dist"),
      path.join(process.resourcesPath, "app-dist"),
    ]
    : [path.join(projectRoot(), "app", "dist")];
  return candidates.find((dir) => {
    try { return fs.statSync(dir).isDirectory(); } catch { return false; }
  }) || null;
}

function pythonPath() {
  if (process.env.MOONLIGHT_PYTHON) return process.env.MOONLIGHT_PYTHON;
  const candidates = [
    path.join(projectRoot(), ".venv", "bin", "python"),
    path.join(projectRoot(), ".venv", "Scripts", "python.exe"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || "python3";
}

function libraryRoot() {
  return libraryOverride || process.env.MOONLIGHT_LIBRARY || path.join(app.getPath("userData"), "library");
}

function killSidecar(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.once("error", () => child.kill());
    killer.once("exit", () => child.kill());
  } else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill(); }
  }
}

function scheduleSidecarRestart() {
  if (!restartEnabled || shuttingDown || restartTimer || retries >= 3) return;
  restartTimer = setTimeout(async () => {
    restartTimer = undefined;
    if (sidecar || shuttingDown) return;
    try {
      await startSidecar();
      await configureRunningSidecar();
      await syncSettings?.reconnect();
      if (win && !win.isDestroyed()) win.webContents.send("sidecar:event", { event: "core_reconnected" });
    } catch (error) {
      console.warn("[sidecar] restart failed", error.message);
      scheduleSidecarRestart();
    }
  }, 1_000 * 2 ** retries++);
}

async function configureRunningSidecar() {
  try { await callSidecar("reload_gateway", translationSettings.gatewayParams(), 20_000); }
  catch (error) { console.warn("[gateway]", String(error?.message || error).slice(0, 200)); }
  await applyChatThinking(translationSettings.summary().chat_thinking);
  if (academicSettings) await callSidecar('set_academic_keys', academicSettings.rawKeys(), 10_000).catch(() => undefined);
}

async function cleanImportTemp() {
  const root = path.join(app.getPath("userData"), "import-tmp");
  const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (/^paper-[a-f0-9-]+$|\.pdf$/i.test(entry.name)) {
      await fs.promises.rm(path.join(root, entry.name), { recursive: entry.isDirectory(), force: true }).catch(() => undefined);
    }
  }
}

function startSidecar() {
  const root = libraryRoot();
  fs.mkdirSync(root, { recursive: true });
  const rustBin = app.isPackaged ? path.join(process.resourcesPath,"bin",process.platform==="win32"?"moonlight-core.exe":"moonlight-core") : path.join(projectRoot(), "core", "target", "release", "moonlight-core");
  if(app.isPackaged&&!fs.existsSync(rustBin))throw new Error("安装包缺少原生服务，请重新安装");
  const useRust = fs.existsSync(rustBin) && (app.isPackaged || process.env.MOONLIGHT_BACKEND !== "python");
  const cmd = useRust ? rustBin : pythonPath();
  const args = useRust ? ["--root", root] : ["-m", "moonlight.desktop", "--root", root];
  // The LAN/PWA listener is opt-in from Settings → 平板伴读. Only the Rust
  // sidecar implements --serve/--static; the Python fallback ignores them.
  if (useRust && lanService) args.push(...lanService.startArgs(staticDistDir()));
  let readyResolve,readyReject;
  const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const child = spawn(cmd, args, {
    cwd: projectRoot(),
    env: {
      ...process.env,
      ...translationSettings?.environment(),
      ...academicSettings?.environment(),
      MOONLIGHT_ROOT:projectRoot(),
      ...(useRust && lanService?.serveToken() ? { MOONLIGHT_SERVE_TOKEN: lanService.serveToken() } : {}),
      ...(app.isPackaged?{MOONLIGHT_RCLONE:path.join(process.resourcesPath,'bin',process.platform==='win32'?'rclone.exe':'rclone')}:{}),
      PYTHONUNBUFFERED: "1",
      PYTHONPATH: projectRoot(),
    },
    windowsHide:true,
    detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "pipe"],
  });
  sidecar = child;
  const readyTimer = setTimeout(() => { readyReject(new Error("sidecar did not become ready")); killSidecar(child); }, 60_000);
  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.event === "ready") {clearTimeout(readyTimer);readyResolve();}
    if (msg.event === "serve_ready") {
      // Cache pairing details: this event fires before the renderer has loaded
      // and before the window exists, so Settings reads it from here later.
      const addr = typeof msg.addr === "string" ? msg.addr : "";
      const portMatch = /:(\d+)$/.exec(addr);
      serveReady = {
        addr,
        token: typeof msg.token === "string" ? msg.token : "",
        url: typeof msg.url === "string" ? msg.url : "",
        port: portMatch ? Number(portMatch[1]) : (lanService ? lanService.summary().port : 8765),
      };
    }
    if (msg.event) {
      const workflow = coreWorkflowSample(msg);
      if (workflow) {
        const { event: workflowEvent, ...fields } = workflow;
        diagnostics?.record("core", workflowEvent || msg.event, fields);
      }
      if (win && !win.isDestroyed()) win.webContents.send("sidecar:event", msg);
      return;
    }
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error || "sidecar error"));
    }
  });
  let stderrBuffer = "";
  child.stderr.on("data", (d) => {
    stderrBuffer += d.toString();
    const lines = stderrBuffer.split(/\r?\n/);
    stderrBuffer = lines.pop() || "";
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      console.error("[sidecar]", line.slice(0, 4000));
      const network = coreNetworkSample(line);
      if (network) {
        const { event: _event, level: _level, ...fields } = network;
        diagnostics?.record("network", "core_http", { ...fields, ...(network.level ? { level: network.level } : {}) });
        continue;
      }
      const database = coreDatabaseSample(line);
      if (database) {
        const { event: dbEvent, level: _level, ...fields } = database;
        diagnostics?.record("database", dbEvent || "core_database", fields);
      }
    }
  });
  child.stdin.on("error",()=>{});
  child.on("error",error=>{clearTimeout(readyTimer);readyReject(error);});
  child.on("close", (code) => {
    clearTimeout(readyTimer);readyReject(new Error("sidecar exited before ready: "+code));
    serveReady = null;
    for (const [, p] of pending) {clearTimeout(p.timer);p.reject(new Error("sidecar exited with code " + code));}
    pending.clear();
    if (sidecar === child) sidecar = null;
    if (win && !win.isDestroyed()) win.webContents.send("sidecar:event", { event: "core_disconnected" });
    scheduleSidecarRestart();
  });
  return ready;
}

function callSidecar(method, params = {}, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    if (!sidecar) return reject(new Error("sidecar is not running"));
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`sidecar timeout: ${method}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    sidecar.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Mirror the saved "问答默认开启深度思考" preference into the running sidecar
 * (`set_chat_thinking`).  Best effort on purpose: an older sidecar without the
 * RPC keeps its own default instead of failing startup or a settings save.
 */
async function applyChatThinking(enabled) {
  try {
    await callSidecar('set_chat_thinking', {enabled: enabled !== false}, 5000);
  } catch (error) {
    console.warn('[chat-thinking]', String(error && error.message ? error.message : error).slice(0, 200));
  }
}

/** `<userData>/window-state.json`: size/position/maximised across restarts (G4). */
function windowStateFile() {
  return path.join(app.getPath("userData"), WINDOW_STATE_FILE);
}

function displaysForWindowState() {
  try {
    return screen.getAllDisplays();
  } catch {
    return [];
  }
}

function createWindow() {
  const saved = loadWindowState(windowStateFile(), displaysForWindowState());
  const bounds = saved || defaultBounds(screen.getPrimaryDisplay());
  win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 600,
    minHeight: 480,
    backgroundColor: "#f6f4ef",
    title: "Moonlight",
    // Windows/Linux: drop the dated native menu bar; Alt still reveals the
    // Chinese menu installed by app-menu.cjs.  macOS keeps its global bar.
    autoHideMenuBar: true,
    show: !process.env.MOONLIGHT_HEADLESS,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (saved && saved.isMaximized) win.maximize();
  // Debounced geometry writes: a drag/resize emits dozens of events per second.
  let stateTimer = null;
  const persistWindowState = () => {
    if (!win || win.isDestroyed()) return;
    // `getNormalBounds()` is the unmaximized rectangle, which is what must be
    // restored next launch; the maximized flag is saved separately.
    const normal = win.getNormalBounds();
    saveWindowState(windowStateFile(), {
      x: normal.x,
      y: normal.y,
      width: normal.width,
      height: normal.height,
      isMaximized: win.isMaximized(),
    });
  };
  const schedulePersist = () => {
    clearTimeout(stateTimer);
    stateTimer = setTimeout(persistWindowState, 300);
  };
  win.on("resize", schedulePersist);
  win.on("move", schedulePersist);
  win.on("maximize", schedulePersist);
  win.on("unmaximize", schedulePersist);
  // NOTE-07: a normal window close must give the renderer's editor a chance to
  // commit its 600 ms-debounced draft.  Flush first, then really close.
  let closeFlushed = false;
  win.on("close", (event) => {
    if (!closeFlushed && !shuttingDown) {
      event.preventDefault();
      void flushRendererDrafts().then((persisted) => {
        rendererFlushPromise = null;
        if (persisted !== true) { showDraftCloseError(); return; }
        if (closeFlushed) return;
        closeFlushed = true;
        clearTimeout(stateTimer);
        persistWindowState();
        if (win && !win.isDestroyed()) win.close();
      });
      return;
    }
    clearTimeout(stateTimer);
    persistWindowState();
  });
  win.on("closed", () => {
    rendererFlushPromise = null;
    win = null;
  });
  const devUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  return win;
}

/**
 * Install the Chinese menu bar. Electron's default menu is English
 * (File/Edit/View/Window/Help) and is the only English text left in the
 * product, so the template lives in `app-menu.cjs` and its actions are wired
 * here. Commands resolve the window on every click: the menu is
 * application-wide and must keep working if the window is recreated.
 */
function installMenu() {
  const current = () => (win && !win.isDestroyed() ? win : null);
  const contents = () => current()?.webContents;
  const zoomBy = (delta) => {
    const web = contents();
    if (!web) return;
    const level = web.getZoomLevel();
    // Chromium's zoom level runs from -8 to 9; clamp instead of letting the
    // renderer swallow an out-of-range value.
    const next = Math.min(9, Math.max(-8, level + delta));
    if (next !== level) web.setZoomLevel(next);
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate(createMenuTemplate({
    openLibrary: () => {
      const root = libraryRoot();
      fs.promises.mkdir(root, { recursive: true }).then(() => shell.openPath(root)).catch(() => {});
    },
    quit: () => app.quit(),
    undo: () => contents()?.undo(),
    redo: () => contents()?.redo(),
    cut: () => contents()?.cut(),
    copy: () => contents()?.copy(),
    paste: () => contents()?.paste(),
    delete: () => contents()?.delete(),
    selectAll: () => contents()?.selectAll(),
    reload: () => contents()?.reload(),
    forceReload: () => contents()?.reloadIgnoringCache(),
    resetZoom: () => contents()?.setZoomLevel(0),
    zoomIn: () => zoomBy(0.5),
    zoomOut: () => zoomBy(-0.5),
    toggleFullScreen: () => { const target = current(); if (target) target.setFullScreen(!target.isFullScreen()); },
    toggleDevTools: () => contents()?.toggleDevTools(),
    minimize: () => current()?.minimize(),
    close: () => current()?.close(),
    saveDiagnostics: () => {
      void (async () => {
        const choice = await dialog.showSaveDialog(current() || undefined, {
          title: "保存诊断日志",
          defaultPath: `moonlight-diagnostics-${new Date().toISOString().slice(0, 10)}.jsonl`,
          filters: [{ name: "诊断日志", extensions: ["jsonl"] }],
        });
        if (choice.canceled || !choice.filePath) return;
        await diagnostics?.flush();
        await fs.promises.writeFile(choice.filePath, diagnostics?.snapshot?.() ?? "", "utf8");
      })().catch(() => {});
    },
    saveErrors: () => {
      void (async () => {
        const choice = await dialog.showSaveDialog(current() || undefined, {
          title: "保存错误日志",
          defaultPath: `moonlight-errors-${new Date().toISOString().slice(0, 10)}.jsonl`,
          filters: [{ name: "错误日志", extensions: ["jsonl"] }],
        });
        if (choice.canceled || !choice.filePath) return;
        await diagnostics?.flush();
        await fs.promises.writeFile(choice.filePath, diagnostics?.snapshot?.(true) ?? "", "utf8");
      })().catch(() => {});
    },
    openDiagnostics: () => {
      const directory = diagnosticsDir || path.join(app.getPath("userData"), "diagnostics");
      void fs.promises.mkdir(directory, { recursive: true }).then(() => shell.openPath(directory)).catch(() => {});
    },
    about: () => {
      const options = {
        type: "info",
        title: "关于 Moonlight",
        message: "Moonlight",
        detail: [`版本 ${app.getVersion()}`, `论文库 ${libraryRoot()}`].join("\n"),
        // Chromium's default button label is English; every visible string
        // here has to be Chinese as well.
        buttons: ["确定"],
        noLink: true,
        defaultId: 0,
        cancelId: 0,
      };
      const target = current();
      const box = target ? dialog.showMessageBox(target, options) : dialog.showMessageBox(options);
      box.catch(() => {});
    },
  })));
}

const ownsInstance=app.requestSingleInstanceLock();
if(!ownsInstance)app.quit();
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
app.whenReady().then(async () => {
  if(!ownsInstance)return;
  diagnosticsDir = path.join(app.getPath('userData'), 'diagnostics');
  diagnostics = createDiagnostics(diagnosticsDir);
  diagnostics.record('system', 'environment', { app_version: app.getVersion() });
  identifierFetch = createIdentifierFetch({ net, sessions: session, env: process.env });
  browserConnector = createBrowserConnector({
    file: path.join(app.getPath('userData'), 'browser-connector.json'),
    port: Number(process.env.MOONLIGHT_BROWSER_PORT) || 23129,
    call: callSidecar,
    emit: (event) => { if (win && !win.isDestroyed()) win.webContents.send('sidecar:event', event); },
    trace: (name, fields) => diagnostics.record('connector', name, fields),
  });
  await browserConnector.load();
  protocol.handle('moonlight-pdf', async request => {
    // moonlight-pdf://version/<version_id>  — the sidecar resolves the path,
    // so the renderer still never sees a filesystem path.
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'range',
            'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
          },
        });
      }
      const url = new URL(request.url);
      const versionId = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      if (url.hostname !== 'version' || !/^[A-Za-z0-9-]{1,64}$/.test(versionId)) return new Response('Not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      const info = await callSidecar('pdf_stream_path', { version_id: versionId });
      const file = info.path;
      const stat = await fs.promises.stat(file);
      const range = request.headers.get('range');
      // pdf.js reaches this scheme through XMLHttpRequest and therefore applies
      // CORS in the packaged app (`file://` origin). Without these headers the
      // range response is readable but Content-Range is hidden, which silently
      // disables range streaming and turns every PDF into a full download.
      const common = {
        'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
      };
      const match = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match) {
        let start = match[1] === '' ? undefined : Number(match[1]);
        let end = match[2] === '' ? undefined : Number(match[2]);
        if (start === undefined) { start = Math.max(0, stat.size - (end ?? 0)); end = stat.size - 1; }
        else if (end === undefined || end >= stat.size) end = stat.size - 1;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= stat.size) {
          return new Response('Range not satisfiable', { status: 416, headers: { ...common, 'Content-Range': `bytes */${stat.size}` } });
        }
        const body = request.method === 'HEAD' ? null : Readable.toWeb(fs.createReadStream(file, { start, end }));
        return new Response(body, {
          status: 206,
          headers: { ...common, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) },
        });
      }
      const body = request.method === 'HEAD' ? null : Readable.toWeb(fs.createReadStream(file));
      return new Response(body, { status: 200, headers: { ...common, 'Content-Length': String(stat.size) } });
    } catch {
      return new Response('PDF unavailable', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
  });
  protocol.handle('moonlight-ocr',async request=>{
    const url=new URL(request.url),name=url.pathname.slice(1);
    if(request.method!=='GET'||url.hostname!=='assets'||!(/^(?:worker\.min\.js|tesseract-core[a-z-]*\.wasm(?:\.js)?|(?:eng|chi_sim)\.traineddata\.gz)$/.test(name)))return new Response('Not found',{status:404});
    const root=app.isPackaged?path.join(app.getAppPath(),'dist/ocr'):path.join(projectRoot(),'app/public/ocr');
    const response=await net.fetch(pathToFileURL(path.join(root,name)).href);
    return new Response(response.body,{status:response.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.wasm')?'application/wasm':'application/octet-stream'}});
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  app.on("web-contents-created", (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url);
      return { action: "deny" };
    });
    const guardNavigation = (event, url) => {
      const allowed = isAllowedNavigation(url, {
        appIndexPath: path.join(__dirname, '..', 'dist', 'index.html'),
        devUrl: !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined,
      });
      if (!allowed) event.preventDefault();
    };
    contents.on("will-navigate", guardNavigation);
    contents.on("will-redirect", guardNavigation);
    contents.on("console-message", (...args) => {
      let level = "info";
      let message = "";
      let lineNumber = 0;
      let sourceId = "";
      const first = args[0];
      if (first && typeof first === "object" && ("message" in first || "level" in first)) {
        level = typeof first.level === "string" ? first.level : level;
        message = typeof first.message === "string" ? first.message : "";
        lineNumber = Number(first.lineNumber) || 0;
        sourceId = typeof first.sourceId === "string" ? first.sourceId : "";
      } else {
        const numeric = Number(args[1]) || 0;
        level = numeric >= 3 ? "error" : numeric === 2 ? "warning" : "info";
        message = typeof args[2] === "string" ? args[2] : "";
        lineNumber = Number(args[3]) || 0;
        sourceId = typeof args[4] === "string" ? args[4] : "";
      }
      if (level !== "warning" && level !== "error") return;
      const sample = consoleSample({ level, message, lineNumber, sourceId }, []);
      if (sample) diagnostics?.record("renderer", "console", sample);
    });
    contents.on("render-process-gone", (_event, details) => {
      diagnostics?.record("renderer", "process_gone", { reason: String(details?.reason || "unknown").slice(0, 80) });
    });
    contents.on("unresponsive", () => diagnostics?.record("renderer", "unresponsive", {}));
    contents.on("did-fail-load", (_event, errorCode) => {
      diagnostics?.record("renderer", "load_failed", { code: Number(errorCode) || 0, level: "error" });
    });
  });
  try {
    const location=path.join(app.getPath('userData'),'library-location.json');
    if(fs.existsSync(location)){const saved=JSON.parse(fs.readFileSync(location,'utf8'));if(typeof saved.path!=='string'||!fs.existsSync(path.join(saved.path,'library.db')))throw new Error('已选择的论文库不可用，请恢复目录后重试');libraryOverride=saved.path;}
    translationSettings=createTranslationSettings({file:path.join(app.getPath('userData'),'translation-credentials.json'),safeStorage,call:callSidecar});
    await translationSettings.load();
    translationSettingsReady=true;
    academicSettings=createAcademicSettings({file:path.join(app.getPath('userData'),'academic-credentials.json'),safeStorage,call:callSidecar});
    await academicSettings.load();
    // LAN pairing settings must be known before the sidecar spawns: the
    // --serve/--static flags are fixed for the lifetime of the process.
    lanService=createLanService({file:path.join(app.getPath('userData'),'lan-service.json')});
    await lanService.load();
    await cleanImportTemp();
    await startSidecar();
    await configureRunningSidecar();
  } catch (err) {
    dialog.showErrorBox("Moonlight 启动失败", String(err && err.message ? err.message : err));
    app.exit(1);return;
  }
  // 导出/定位只解析 id 与路径，渲染进程永远拿不到库内绝对路径。
  pdfExport = createPdfExport({
    call: callSidecar,
    dialog,
    shell,
    fs,
    path,
    getWindow: () => (win && !win.isDestroyed() ? win : null),
    libraryRoot,
  });
  ipcMain.handle("api:call", async (event, { method, params, timeoutMs } = {}) => {
    if (event.sender !== win?.webContents || !isRendererDocument(event.senderFrame?.url) || !rendererMethods.has(method)) {
      throw new Error('不支持的桌面请求');
    }
    return callSidecar(method, params, timeoutMs);
  });
  syncSettings=createSyncSettings({file:path.join(app.getPath('userData'),'sync-credentials.json'),safeStorage,call:callSidecar});
  await syncSettings.load();
  ipcMain.handle('translation:action',async(_e,{action,input})=>{
    if(TRANSLATION_SETTINGS_ACTIONS.includes(action)){
      const executable = String(action === 'save' ? input?.babeldoc ?? '' : action === 'checkBabeldoc' ? input?.path ?? '' : '').trim();
      if (executable && executable !== translationSettings.summary().babeldoc && !approvedBabeldoc.has(executable)) {
        throw new Error('请通过文件选择器选择 BabelDOC 可执行文件');
      }
      const result=await translationSettings.handle(action,input);
      // Saving a new thinking preference must reach the sidecar immediately, so
      // the very next question already honours it.
      if(action==='save'&&result&&typeof result.chat_thinking==='boolean')await applyChatThinking(result.chat_thinking);
      return result;
    }
    if(action==='pickBabeldoc'){
      const choice=await dialog.showOpenDialog(win,{title:'选择 BabelDOC 可执行文件',properties:['openFile'],...(process.platform==='win32'?{filters:[{name:'BabelDOC',extensions:['exe']}]}:{})});
      if (choice.canceled) return null;
      const executable = choice.filePaths[0];
      approvedBabeldoc.add(executable);
      return executable;
    }
    if(action==='restart'){
      const jobs=await callSidecar('list_jobs');
      const sync=await callSidecar('sync_status');
      if(jobs.some(j=>!['completed','failed','cancelled'].includes(j.status))||sync.running||aiService?.isBusy()||pending.size)throw new Error('请等待导入、翻译、问答和同步任务结束后再重启');
      setTimeout(()=>{app.relaunch();app.quit();},500);return {restarting:true};
    }
    throw new Error('未知翻译配置操作');
  });
  ipcMain.handle('sync:settings',()=>syncSettings.summary());
  ipcMain.handle('sync:configure',(_e,input)=>syncSettings.save(input));
  ipcMain.handle('sync:test',(_e,input)=>syncSettings.test(input));
  ipcMain.handle('academic:action', async (_e, payload) => {
    const action = payload && payload.action;
    if (action === 'status') return academicSettings.summary();
    if (action === 'save') return academicSettings.save(payload.input || {});
    throw new Error('Unknown academic action');
  });
  ipcMain.handle("dialog:pick-pdfs", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "导入论文 PDF",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (res.canceled) return [];
    return importBatches(res.filePaths, callSidecar, (progress) => {
      if (win && !win.isDestroyed()) win.webContents.send('sidecar:event', {event:'import_progress', ...progress});
    });
  });
  ipcMain.handle("dialog:import-paths", async (_e, { paths }) => {
    const files = (Array.isArray(paths) ? paths : []).filter(isPdfPath);
    if (!files.length) throw new Error("请拖入 PDF 文件");
    return importBatches(files, callSidecar, (progress) => {
      if (win && !win.isDestroyed()) win.webContents.send('sidecar:event', {event:'import_progress', ...progress});
    });
  });
  ipcMain.handle("dialog:import-identifier", async (_e, payload) => {
    const input = typeof payload === "string" ? payload : payload?.input;
    const text = typeof input === "string" ? input.trim() : "";
    if (!text) return { status: "error", code: "invalid-input", error: "请输入论文链接、DOI 或 arXiv ID" };
    if (text.length > 1024) return { status: "error", code: "invalid-input", error: "标识符过长，请只粘贴一条标识符" };
    const requestId = typeof payload?.requestId === "string" ? payload.requestId.slice(0, 120) : "";
    const destinationId = typeof payload?.destinationId === "string" && payload.destinationId.trim() ? payload.destinationId.trim() : "";
    const started = Date.now();
    const traceLines = [];
    const trace = (line) => {
      const entry = `[+${Date.now() - started} ms] ${String(line)}`;
      traceLines.push(entry);
      if (win && !win.isDestroyed()) win.webContents.send("identifier-import:trace", { requestId, line: entry });
    };
    const tmpDir = path.join(app.getPath("userData"), "import-tmp", `paper-${randomUUID()}`);
    try {
      const importing = importIdentifier({ input: text, callSidecar, tmpDir, trace, academicKeys: academicSettings?.rawKeys(), ...(identifierFetch ? { fetchImpl: identifierFetch } : {}) });
      let result = await withTimeout(
        importing.finally(() => fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)),
        120000,
        "导入超时（超过 2 分钟），请检查网络后重试"
      );
      if (destinationId && result && result.paper_id && ["imported", "duplicate"].includes(result.status)) {
        try {
          await callSidecar("bulk_assign", { paper_ids: [result.paper_id], category_id: destinationId, tags: [] }, 30000);
          result = { ...result, category_assigned: true };
        } catch (categoryError) {
          const warning = String(categoryError?.message || categoryError);
          result = { ...result, warning: [result.warning, `未能加入所选目录：${warning}`].filter(Boolean).join("；") };
        }
      }
      if (result && result.status === "error" && !Array.isArray(result.diagnostics)) {
        result = { ...result, diagnostics: traceLines };
      }
      return result;
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      console.error("[import-identifier]", message);
      trace(`导入失败：${message}`);
      return { status: "error", code: "import-failed", error: message, diagnostics: traceLines };
    }
  });
  ipcMain.handle("dialog:attach-pdf", async (_e, payload) => {
    const paperId = typeof payload?.paperId === "string" ? payload.paperId.trim() : "";
    if (!paperId) throw new Error("缺少论文编号");
    const choice = await dialog.showOpenDialog(win, {
      title: "选择要添加的本地 PDF",
      properties: ["openFile"],
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (choice.canceled || !choice.filePaths?.[0]) throw new Error("已取消选择本地 PDF");
    const paper = await callSidecar("get_paper", { paper_id: paperId }, 30000);
    const fields = {
      title: paper?.title || "", authors: paper?.authors || "", year: paper?.year || "",
      venue: paper?.venue || "", doi: paper?.doi || "", arxiv: paper?.arxiv || "", abstract: paper?.abstract || "",
    };
    const imported = await callSidecar("import_pdf_with_metadata", { path: choice.filePaths[0], paper_id: paperId, ...fields }, 120000);
    if (imported && imported.paper_id && imported.paper_id !== paperId) {
      throw new Error("所选 PDF 已属于另一篇论文，未改变当前条目");
    }
    return callSidecar("get_paper", { paper_id: paperId }, 30000);
  });
  ipcMain.handle("clipboard:write", (_e, payload) => {
    const text = typeof payload?.text === "string" ? payload.text : "";
    clipboard.writeText(text);
    return { ok: true };
  });
  ipcMain.handle("browser-connector:action", async (_e, payload) => {
    const action = String(payload?.action || "");
    if (!["status", "configure", "rotate"].includes(action)) throw new Error("未知浏览器采集操作");
    if (!browserConnector) throw new Error("浏览器采集服务尚未就绪");
    if (action === "status") return browserConnector.summary();
    if (action === "configure") {
      const result = await browserConnector.configure(payload?.input === true);
      diagnostics?.record("connector", "configure", { enabled: result.enabled });
      return result;
    }
    const result = await browserConnector.rotate();
    diagnostics?.record("connector", "rotate", {});
    return result;
  });
  ipcMain.handle("dialog:pick-directory", async () => {
    const res = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle("attachment:reveal", async (_e, {paperId, fileId}) => {
    const info = await callSidecar("zotero_attachment_path", {paper_id:paperId,file_id:fileId});
    shell.showItemInFolder(info.path);
  });
  ipcMain.handle("pdf:bytes", async (_e, { paperId, kind, versionId }) => {
    const info = await callSidecar("paper_pdf", { paper_id: paperId, kind, version_id:versionId });
    // Hand back a range-capable URL instead of reading the whole file into the
    // main process heap: pdf.js then requests 64 KiB ranges through the
    // `moonlight-pdf://` protocol (206) and huge scans never cross IPC.
    return { url: `moonlight-pdf://version/${encodeURIComponent(info.version_id)}`, versionId: info.version_id, pages: info.pages };
  });
  ipcMain.handle("dialog:save-text", async (_e, { defaultName, text }) => {
    const name = path.basename(String(defaultName || 'moonlight.txt')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 140).trim() || 'moonlight.txt';
    const res = await dialog.showSaveDialog(win, { defaultPath: name });
    if (res.canceled || !res.filePath) return { saved: false };
    const parent = await fs.promises.realpath(path.dirname(res.filePath));
    const resolved = await fs.promises.realpath(res.filePath).catch(async (error) => {
      if (error.code !== 'ENOENT') throw error;
      const existing = await fs.promises.lstat(res.filePath).catch((failure) => {
        if (failure.code !== 'ENOENT') throw failure;
        return null;
      });
      if (existing?.isSymbolicLink()) throw new Error('请选择一个普通文件作为导出目标');
      return path.join(parent, path.basename(res.filePath));
    });
    if (isInsideDirectory(await fs.promises.realpath(libraryRoot()), resolved)) {
      throw new Error('请在论文库目录之外保存导出文件');
    }
    await fs.promises.writeFile(resolved, text, 'utf8');
    return { saved: true, path: res.filePath };
  });
  // Batch G2 · 译文导出与定位：导出永远另存新路径，库内原文/译文绝不被覆盖
  // （`pdf-export.cjs` 会拒绝任何落在论文库目录内的目标）。
  ipcMain.handle("pdf:export", (_e, input) => pdfExport.exportPdf(input || {}));
  ipcMain.handle("pdf:reveal", (_e, input) => pdfExport.revealVersion(input || {}));
  ipcMain.handle("pdf:exportAnnotated", (_e, input) => pdfExport.exportAnnotatedPdf(input || {}));
  ipcMain.handle("app:info", async () => {
    // 实时读取已保存的配置（C03）：改完设置后摘要必须立即反映新模型与凭据，
    // 旧实现读的是启动时的 process.env，导致设置页永远显示旧值/未配置。
    const summary = translationSettingsReady && translationSettings ? translationSettings.summary() : null;
    return {
      version: app.getVersion(),
      library: libraryRoot(),
      headless: !!process.env.MOONLIGHT_HEADLESS,
      ...appInfoSummary(summary, process.env),
    };
  });
  // --- 平板伴读 (vivo Pad 5 Pro) pairing -----------------------------------
  ipcMain.handle("lan:info", () => {
    const settings = lanService.summary();
    const ready = serveReady;
    return {
      enabled: settings.enabled,
      port: settings.port,
      running: !!ready,
      urls: ready ? lanService.enumerateUrls(ready.port, ready.token) : [],
    };
  });
  // The HTTP listener binds once at spawn time, so a live sidecar cannot change
  // port, switch serving on/off or adopt a rotated token; the renderer shows a
  // restart-to-apply note. `rotateToken` only mints/persists the new value here
  // (the token itself is never returned or logged).
  ipcMain.handle("lan:configure", async (_e, input) => {
    const rotated = !!(input && input.rotateToken === true);
    await lanService.save(input || {});
    return { restart_required: true, rotated };
  });
  aiService=createAiService({directory:app.getPath('userData'),codexBinary:app.isPackaged&&process.platform==='win32'?path.join(process.resourcesPath,'bin','codex-app-server.exe'):undefined,call:callSidecar,openExternal:url=>shell.openExternal(url),emit:msg=>{
    if(win&&!win.isDestroyed())win.webContents.send('sidecar:event',msg);
  }});
  await aiService.load();
  ipcMain.handle('ai:action',(_e,{action,input})=>{
    if(!['preferences','preview','status','configure','login','cancelLogin','logout','run','cancel'].includes(action))throw new Error('Unknown AI action');
    return aiService[action](input);
  });
  configTransfer = createConfigTransfer({
    translationSettings,
    syncSettings,
    academicSettings,
    aiService,
    lanService,
    browserConnector,
    call: callSidecar,
  });
  ipcMain.handle('config:transfer', async (_e, { action, input } = {}) => {
    if (action === 'export') {
      const choice = await dialog.showSaveDialog(win, {
        defaultPath: `moonlight-config-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      });
      if (choice.canceled || !choice.filePath) return { saved: false, cancelled: true };
      return configTransfer.exportToFile({
        filePath: choice.filePath,
        passphrase: input?.passphrase,
        includeSecrets: input?.includeSecrets !== false,
        uiPreferences: input?.uiPreferences,
      });
    }
    if (action === 'pickImport') {
      const choice = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      });
      if (choice.canceled || !choice.filePaths?.[0]) return { cancelled: true };
      const filePath = choice.filePaths[0];
      const meta = await configTransfer.inspectFile({ filePath });
      return { cancelled: false, filePath, ...meta };
    }
    if (action === 'import') {
      if (!input || typeof input.filePath !== 'string' || !input.filePath.trim()) {
        throw new Error('请选择要导入的配置文件');
      }
      return configTransfer.importFromFile({ filePath: input.filePath, passphrase: input.passphrase });
    }
    throw new Error('未知的配置迁移操作');
  });
  ipcMain.handle('library:backup',async(_e,action)=>{
    try {
      if(!['create','restore'].includes(action))throw new Error('无效备份操作');
      if(action==='create'){
        const choice=await dialog.showOpenDialog(win,{title:'选择备份存放目录',properties:['openDirectory','createDirectory']});
        return choice.canceled?{cancelled:true}:await callSidecar('backup_create',{parent:choice.filePaths[0]},30*60*1000);
      }
      const source=await dialog.showOpenDialog(win,{title:'选择含 manifest.json 的备份目录',properties:['openDirectory']});
      if(source.canceled)return {cancelled:true};
      const target=await dialog.showOpenDialog(win,{title:'选择恢复位置（将创建新目录，保留原库）',properties:['openDirectory','createDirectory']});
      if(target.canceled)return {cancelled:true};
      const result=await callSidecar('backup_restore',{source:source.filePaths[0],parent:target.filePaths[0]},30*60*1000);
      const location=path.join(app.getPath('userData'),'library-location.json');
      await fs.promises.writeFile(location+'.tmp',JSON.stringify({path:result.path}),{mode:0o600});await fs.promises.rename(location+'.tmp',location);
      setTimeout(()=>{app.relaunch();app.quit();},500);return result;
    } catch (error) {
      throw new Error(sanitizeIpcError(error, '备份或恢复失败，请检查备份目录和磁盘空间后重试'));
    }
  });
  restartEnabled = true;
  createWindow();
  installMenu();
});

app.on("activate", () => {
  if (ownsInstance && sidecar && !win) createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
let shuttingDown=false;
let readyToQuit=false;
app.on("before-quit",event=>{
  if(readyToQuit)return;
  event.preventDefault();
  if(shuttingDown)return;
  shuttingDown=true;
  let child;
  (async()=>{
    // NOTE-07: flush the renderer's pending note draft before stopping the
    // sidecar, otherwise a last-second edit (debounced 600 ms) is lost.
    const persisted = await flushRendererDrafts();
    rendererFlushPromise = null;
    if (persisted !== true) { shuttingDown = false; showDraftCloseError(); return; }
    clearTimeout(restartTimer);
    aiService?.stop();syncSettings?.stop();
    await browserConnector?.stop().catch(() => undefined);
    await diagnostics?.flush().catch(() => undefined);
    child=sidecar;
    if(child){
      await Promise.allSettled([callSidecar('shutdown',{},2000),callSidecar('sync_cancel',{},2000)]);
      child.stdin.end();
      await new Promise(resolve=>{const timer=setTimeout(()=>{killSidecar(child);resolve();},5000);child.once('exit',()=>{clearTimeout(timer);resolve();});if(child.exitCode!==null || child.signalCode!==null){clearTimeout(timer);resolve();}});
    }
    readyToQuit=true;
    app.quit();
  })().catch(()=>{killSidecar(child);readyToQuit=true;app.quit();});
});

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
const { app, BrowserWindow, ipcMain, dialog, shell, session, safeStorage, protocol, net, Menu, screen } = require("electron");
const { createMenuTemplate } = require('./app-menu.cjs');
const { WINDOW_STATE_FILE, defaultBounds, loadWindowState, saveWindowState } = require('./window-state.cjs');
const { createAiService } = require('./ai-service.cjs');
const { createTranslationSettings, TRANSLATION_SETTINGS_ACTIONS, appInfoSummary } = require('./translation-settings.cjs');
const { createPdfExport } = require('./pdf-export.cjs');
const { createSyncSettings } = require('./sync-settings.cjs');
const { createLanService } = require('./lan-service.cjs');
const { importBatches, isPdfPath } = require('./import-batches.cjs');
const { importIdentifier } = require('./import-identifier.cjs');
const { spawn } = require("node:child_process");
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
let seq = 0;
let syncSettings;
let translationSettings;
// Set once the encrypted settings file has been read: before that, `app:info`
// still falls back to the boot-time environment.
let translationSettingsReady = false;
let pdfExport;
let aiService;
let lanService;
// Last `serve_ready` event forwarded by the Rust sidecar: the active pairing
// token is passed at spawn time (`--serve-token`, persisted by lan-service), so
// the settings card reads it from this cache instead of guessing.
let serveReady = null;
let libraryOverride=null;
const pending = new Map();

/**
 * NOTE-07: before the window closes or the app quits, ask the renderer to flush
 * its pending note draft (`app:flush-drafts`) and wait for
 * `app:drafts-flushed`, capped at 1500 ms so a hung renderer can never block
 * quitting.  The promise is shared: window close and app quit both await the
 * same flush instead of racing two requests.
 */
let rendererFlushPromise = null;
function flushRendererDrafts() {
  if (rendererFlushPromise) return rendererFlushPromise;
  const contents = win && !win.isDestroyed() ? win.webContents : null;
  if (!contents || contents.isDestroyed()) return Promise.resolve(false);
  rendererFlushPromise = new Promise((resolve) => {
    let settled = false;
    let acknowledged = false;
    const finish = (flushed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipcMain.removeListener('app:drafts-flushed', onFlushed);
      resolve(flushed);
    };
    // DS-03: clean tabs acknowledge immediately; the active tab may still be
    // waiting on a delayed save.  A first ack must NOT short-circuit shutdown.
    // Wait the whole grace window so every reader's flush can land.
    const onFlushed = () => { acknowledged = true; };
    const timer = setTimeout(() => finish(acknowledged), 1500);
    ipcMain.on('app:drafts-flushed', onFlushed);
    try {
      contents.send('app:flush-drafts');
    } catch {
      finish(false);
    }
  });
  return rendererFlushPromise;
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
  const readyTimer=setTimeout(()=>{readyReject(new Error('sidecar did not become ready'));sidecar?.kill();},60000);
  sidecar = spawn(cmd, args, {
    cwd: projectRoot(),
    env: {
      ...process.env,
      MOONLIGHT_ROOT:projectRoot(),
      ...(app.isPackaged?{MOONLIGHT_RCLONE:path.join(process.resourcesPath,'bin',process.platform==='win32'?'rclone.exe':'rclone')}:{}),
      PYTHONUNBUFFERED: "1",
      PYTHONPATH: projectRoot(),
    },
    windowsHide:true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rl = readline.createInterface({ input: sidecar.stdout });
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
  sidecar.stderr.on("data", (d) => {
    console.error("[sidecar]", d.toString().trim().slice(0, 4000));
  });
  sidecar.stdin.on("error",()=>{});
  sidecar.on("error",error=>{clearTimeout(readyTimer);readyReject(error);});
  sidecar.on("exit", (code) => {
    clearTimeout(readyTimer);readyReject(new Error("sidecar exited before ready: "+code));
    serveReady = null;
    for (const [, p] of pending) {clearTimeout(p.timer);p.reject(new Error("sidecar exited with code " + code));}
    pending.clear();
    sidecar = null;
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
    minWidth: 1100,
    minHeight: 700,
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
      closeFlushed = true;
      void flushRendererDrafts().finally(() => {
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
    win = null;
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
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
      const info = await callSidecar('version_path', { version_id: versionId });
      const file = path.resolve(info.path);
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
        const stream = fs.createReadStream(file, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: { ...common, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) },
        });
      }
      const stream = fs.createReadStream(file);
      return new Response(Readable.toWeb(stream), { status: 200, headers: { ...common, 'Content-Length': String(stat.size) } });
    } catch (error) {
      return new Response(`PDF unavailable: ${error && error.message ? error.message : error}`, { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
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
    contents.on("will-navigate", (event, url) => {
      if (!url.startsWith("file://") && !url.startsWith("http://127.0.0.1:5199")) event.preventDefault();
    });
  });
  try {
    const location=path.join(app.getPath('userData'),'library-location.json');
    if(fs.existsSync(location)){const saved=JSON.parse(fs.readFileSync(location,'utf8'));if(typeof saved.path!=='string'||!fs.existsSync(path.join(saved.path,'library.db')))throw new Error('已选择的论文库不可用，请恢复目录后重试');libraryOverride=saved.path;}
    translationSettings=createTranslationSettings({file:path.join(app.getPath('userData'),'translation-credentials.json'),safeStorage,call:callSidecar});
    await translationSettings.load();
    translationSettingsReady=true;
    Object.assign(process.env,translationSettings.environment());
    // LAN pairing settings must be known before the sidecar spawns: the
    // --serve/--static flags are fixed for the lifetime of the process.
    lanService=createLanService({file:path.join(app.getPath('userData'),'lan-service.json')});
    await lanService.load();
    await startSidecar();
    // AI-01: the child environment only carries the 文档翻译 endpoint, so the
    // Q&A override must be replayed through `reload_gateway` on every cold start.
    // Best effort on purpose: an older/Python sidecar without the RPC keeps its
    // spawn environment (which is the translation endpoint — never swapped).
    try {
      await callSidecar('reload_gateway', translationSettings.gatewayParams(), 20000);
    } catch (error) {
      console.warn('[gateway]', String(error && error.message ? error.message : error).slice(0, 200));
    }
    // 问答默认开思考（Batch G2）：push the persisted preference once, before the
    // renderer can send its first question.
    await applyChatThinking(translationSettings.summary().chat_thinking);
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
  ipcMain.handle("api:call", async (_e, { method, params, timeoutMs }) => callSidecar(method, params, timeoutMs));
  syncSettings=createSyncSettings({file:path.join(app.getPath('userData'),'sync-credentials.json'),safeStorage,call:callSidecar});
  await syncSettings.load();
  ipcMain.handle('translation:action',async(_e,{action,input})=>{
    if(TRANSLATION_SETTINGS_ACTIONS.includes(action)){
      const result=await translationSettings.handle(action,input);
      // Saving a new thinking preference must reach the sidecar immediately, so
      // the very next question already honours it.
      if(action==='save'&&result&&typeof result.chat_thinking==='boolean')await applyChatThinking(result.chat_thinking);
      return result;
    }
    if(action==='pickBabeldoc'){
      const choice=await dialog.showOpenDialog(win,{title:'选择 BabelDOC 可执行文件',properties:['openFile'],...(process.platform==='win32'?{filters:[{name:'BabelDOC',extensions:['exe']}]}:{})});
      return choice.canceled?null:choice.filePaths[0];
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
    if (!text) return { status: "error", code: "invalid-input", error: "请输入 arXiv ID、arXiv 链接或 DOI" };
    if (text.length > 512) return { status: "error", code: "invalid-input", error: "标识符过长，请只粘贴一条标识符" };
    const tmpDir = path.join(app.getPath("userData"), "import-tmp");
    try {
      return await withTimeout(
        importIdentifier({ input: text, callSidecar, tmpDir }),
        120000,
        "导入超时（超过 2 分钟），请检查网络后重试"
      );
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      console.error("[import-identifier]", message);
      return { status: "error", code: "import-failed", error: message };
    }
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
    const res = await dialog.showSaveDialog(win, { defaultPath: defaultName });
    if (res.canceled || !res.filePath) return { saved: false };
    fs.writeFileSync(res.filePath, text, "utf8");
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
  ipcMain.handle('library:backup',async(_e,action)=>{
    if(!['create','restore'].includes(action))throw new Error('无效备份操作');
    if(action==='create'){
      const choice=await dialog.showOpenDialog(win,{title:'选择备份存放目录',properties:['openDirectory','createDirectory']});
      return choice.canceled?{cancelled:true}:callSidecar('backup_create',{parent:choice.filePaths[0]},30*60*1000);
    }
    const source=await dialog.showOpenDialog(win,{title:'选择含 manifest.json 的备份目录',properties:['openDirectory']});
    if(source.canceled)return {cancelled:true};
    const target=await dialog.showOpenDialog(win,{title:'选择恢复位置（将创建新目录，保留原库）',properties:['openDirectory','createDirectory']});
    if(target.canceled)return {cancelled:true};
    const result=await callSidecar('backup_restore',{source:source.filePaths[0],parent:target.filePaths[0]},30*60*1000);
    const location=path.join(app.getPath('userData'),'library-location.json');
    await fs.promises.writeFile(location+'.tmp',JSON.stringify({path:result.path}),{mode:0o600});await fs.promises.rename(location+'.tmp',location);
    setTimeout(()=>{app.relaunch();app.quit();},500);return result;
  });
  createWindow();
  installMenu();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
let shuttingDown=false;
app.on("before-quit",event=>{
  if(shuttingDown)return;
  event.preventDefault();shuttingDown=true;
  aiService?.stop();syncSettings?.stop();
  const child=sidecar;
  (async()=>{
    // NOTE-07: flush the renderer's pending note draft before stopping the
    // sidecar, otherwise a last-second edit (debounced 600 ms) is lost.
    await flushRendererDrafts();
    if(child){
      await Promise.allSettled([callSidecar('shutdown',{},2000),callSidecar('sync_cancel',{},2000)]);
      child.stdin.end();
      await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},5000);child.once('exit',()=>{clearTimeout(timer);resolve();});if(child.exitCode!==null){clearTimeout(timer);resolve();}});
    }
    app.quit();
  })().catch(()=>{child?.kill();app.quit();});
});

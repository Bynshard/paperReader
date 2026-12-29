# Moonlight 真实用户交互测试包（200 个用例）

## 执行声明

- 已安装 skill 到 `/home/bynshard/.codex/skills/real-user-interaction-testing`。
- 本交付只构建测试用例，没有执行测试。200 个用例的 `Execution` 全部为 `not executed`。
- Mode 使用 `full` 的计划包形式。没有现场运行证据时，验收结论固定为 `UNVERIFIED (Plan Only)`。
- Health Score 暂不计算。下面的维度表保留权重，避免把计划用例误报成运行分数。

## Acceptance Verdict & Health Score

- Verdict: **UNVERIFIED (Plan Only)**
- Health Score: **N/A，0–100 分待现场执行后计算**
- Hard Blockers: 未判定。P0 用例尚未执行，不能输出 PASS 或 CONDITIONAL PASS。

| Dimension | Weight | Score | 说明 |
| --- | ---: | ---: | --- |
| Functional & State Integrity | 25% | 待执行 | 核心任务、跨视图一致性、重启持久化 |
| UX Flow & Work Preservation | 20% | 待执行 | 零代码可发现性、草稿保护、上下文保持 |
| Error Recovery & Feedback | 15% | 待执行 | 失败提示、取消、重试、撤销 |
| Runtime & Network Cleanliness | 15% | 待执行 | console、promise、4xx/5xx、卡死 |
| Human Chaos & Input Resilience | 15% | 待执行 | 双击、打断、脏输入、边界文件 |
| Visual, Responsive & Accessibility | 10% | 待执行 | 语义定位、键盘、125%–150% 缩放、窄视口 |

## Scope, launch commands, and limitations

- Product surface: Electron/React desktop client, Rust/SQLite local core, PDF.js reader, OCR, translation jobs, AI assistant, cloud sync, backup/restore, Zotero import, LAN/PWA and browser connector.
- Suggested launch commands for the executing tester
  - `cd app && npm run build`
  - `cd app && npm run test`
  - `node app/e2e/real-workflow-100.mjs`
  - `node app/e2e/acceptance.mjs`
  - `node app/e2e/release.mjs`
- No live app, real account, real cloud provider or test runner was started for this deliverable.
- Fixture suggestions include `corpus/raw/attn.pdf`, `corpus/raw/hybridflow.pdf`, `samples/generated/complex-layout.pdf`, `samples/generated/scanned-page.pdf`, `samples/generated/encrypted.pdf`, `samples/generated/corrupt.pdf`, `tests/fixtures/zotero/` and a temporary isolated library.

## White-box audit findings and proposed risks

These are code-derived risks and are not observed defects.

| Risk | Evidence | Targeted cases |
| --- | --- | --- |
| Storage failures can be swallowed while drafts or view preferences degrade | `app/src/Reader.tsx:303-337`, `app/src/Library.tsx:99-127` | TC-061, TC-062, TC-096, TC-097, TC-100, TC-109 |
| Async work is intentionally kept alive after a reader unmounts, so task status and cancellation need runtime proof | `app/src/DocumentParsing.tsx:49-82`, `app/src/App.tsx:147-205` | TC-098, TC-124, TC-145, TC-169 |
| Destructive actions have confirmation paths, but partial file cleanup and multi-table merge need failure evidence | `app/src/App.tsx:552-589`, `app/src/FolderManager.tsx:43-73`, `app/src/DuplicateFinder.tsx:114-120` | TC-070, TC-085, TC-088, TC-090 |
| Error handlers exist at many RPC boundaries. Human-readable copy and telemetry cleanliness still require live checks | `app/src/App.tsx:499-527`, `app/src/TaskCenter.tsx:117-159`, `app/src/CloudSync.tsx:85-98` | TC-018, TC-030, TC-164, TC-191, TC-195 |
| High-hit-rate full-text search has a documented performance gap | `docs/PRODUCT_READINESS.md:R05`, `docs/RELEASE_VALIDATION.md:万篇性能复测` | TC-037, TC-044, TC-058 |
| Full translation installation, real accounts, old-library upgrades and real cloud round trips remain incomplete in the project readiness record | `docs/PRODUCT_READINESS.md:R01-R08` | TC-147, TC-151, TC-152, TC-188-TC-199 |

## Competitor and open-source evidence

| Source | Version/date | Evidenced behavior | Decision | Transfer and limits |
| --- | --- | --- | --- | --- |
| [Zotero Reader](https://github.com/zotero/reader) test tree and [PDF reader documentation](https://github.com/zotero/zotero-docs/blob/main/content/pdf_reader.md) | master, inspected 2026-12-29 | PDF reader tests exist, annotations link back to page context and can be inserted into notes | Adapt | Test page/source mapping and note insertion here. Moonlight stores local records and has different translation versions. |
| [Paperless-ngx usage guide](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/usage.md) | dev, inspected 2026-12-29 | Duplicate documents are surfaced with a warning and linked duplicate view. Upload can be done by button or drag and drop | Adapt | Use duplicate visibility, failed-item retention and drag-drop checks. Do not copy its server-side ingestion semantics. |
| [Okular documentation](https://github.com/KDE/okular/blob/master/doc/index.docbook) | master, inspected 2026-12-29 | Esc or outside click cancels an annotation selection. Annotation editing supports undo/redo | Adapt | Apply cancel/undo expectations where Moonlight exposes the equivalent. Do not assume Okular shortcuts exist here. |
| [Zotero PDF highlighting documentation](https://github.com/zotero/zotero-docs/blob/main/content/kb/highlighting_and_annotating_pdfs.md) | main, inspected 2026-12-29 | Highlights, underlines, comments, page context and export behavior are user-visible concepts | Adapt | Use as annotation persistence and export prompts. Moonlight's local database and translated-side annotations require separate version checks. |

## User journey and state map

| Journey | Starting state | User goal | Visible feedback | Durable side effect | Interruption/recovery |
| --- | --- | --- | --- | --- | --- |
| Cold start and first import | Empty desktop library | Add first paper | Empty-state CTA and import progress | Paper, source version, hash | Cancel, invalid file, reload |
| Identifier import | Empty or existing library | Add by DOI/arXiv | Trace, metadata source, duplicate status | Metadata and optional PDF | Timeout, metadata-only, local PDF attach |
| Library search and organization | Populated library | Find, classify and edit | Query, counts, chips, toasts | Metadata, folders, tags, notes | Stale result, conflict, background click |
| Reader continuation | Open paper | Read and resume | Page, fraction, mode, loading | Reading position | Back, tab close, reload |
| OCR and annotation | Native or scanned page | Extract text and mark evidence | OCR progress, highlight and comment | Blocks, annotations, exported PDF | Cancel, page failure, version mismatch |
| Translation job | Configured or missing engine | Produce full or partial translation | Queue, phase, progress, task error | Translation version and page map | Cancel, retry, engine failure, close tab |
| AI evidence loop | Indexed paper | Ask, verify, save and export | Context preview, citations, stop | Chat history, notes, Markdown export | No API, cancel stream, unsupported claim |
| Sync and recovery | Two isolated libraries | Sync and restore work | Status, conflicts, backup manifest | Remote objects, restored new library | Offline, conflict, corrupt backup |
| Migration and remote access | Zotero or LAN/browser source | Import or pair device | Probe report, QR, connector status | Imported records, token/config | Missing attachments, stale token, service failure |

## Observed defects

No runtime defect was observed because execution was explicitly skipped. There are no `ISS-*` entries in this plan package.

## Proposed risks

All unexecuted code-derived risks are kept inside the audit table above and the individual case `Result or defect` fields. They must not be reported as observed defects.

## Prioritized Test Cases

### TC-001: 空库显示可发现的首个任务
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 冷启动后只观察 3 秒，不读取源码
  2. 查找“导入 PDF”或等价主按钮
  3. 按 Tab 依次经过搜索、导入、设置
- Expected observable result: 空状态说明本地优先用途，并提供导入 PDF、DOI/arXiv 或 Zotero 的下一步。
- State and persistence check: 未导入任何论文时仍能看到稳定的空状态和主 CTA。
- Recovery or friction check: 若 CTA 不可见，记录 P0 可发现性缺陷，不用隐藏入口继续。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-002: 空库快捷键说明可理解
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 在空库按 ?
  2. 阅读快捷键面板，不点击私有元素
  3. 按 Esc 关闭
- Expected observable result: 面板说明 /、Ctrl+K、Enter、Esc 等快捷操作，关闭后焦点回到库。
- State and persistence check: 页面仍处于空库，快捷键面板关闭状态持久到本次会话。
- Recovery or friction check: 面板无法关闭或焦点丢失时保留截图并标记 accessibility 风险。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-003: 桌面端导入菜单三个入口
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 点击“导入”按钮
  2. 逐项确认“导入本地 PDF”“从 Zotero 导入”“通过 DOI / arXiv 导入”
  3. 点击菜单外区域
- Expected observable result: 菜单项均使用人话标签，点击外部区域关闭且不触发误导入。
- State and persistence check: 关闭菜单后库仍为空，焦点回到导入按钮。
- Recovery or friction check: 菜单被遮挡时改用键盘上下箭头和 Enter，并记录不可达控件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-004: LAN 伴读端解释不能打开文件选择器
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 在没有配对 token 的浏览器端打开库
  2. 观察空状态和导入区域
  3. 尝试通过键盘查找本地导入
- Expected observable result: 界面明确说明需在桌面端导入 PDF，并提示配对或刷新，而不是显示失效文件选择器。
- State and persistence check: 未配对端不会改变本机库文件，也不显示桌面专属 Zotero 目录选择器。
- Recovery or friction check: 若提示只显示 raw error，记录可操作性缺陷。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-005: 拖入区域给出实时反馈
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 把一个合法 PDF 拖到窗口边缘
  2. 移动到主区域并观察覆盖层
  3. 松开后等待导入提示
- Expected observable result: 覆盖层显示“松开即可导入 PDF”，支持多篇和重复跳过，松开后有进度或结果。
- State and persistence check: 导入完成后论文出现在列表，拖拽状态清理。
- Recovery or friction check: 拖拽中按 Esc 或离开窗口后不创建半条记录。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-006: 斜杠聚焦搜索
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 在库空白处按 /
  2. 输入“attention”
  3. 按 Esc 再按 /
- Expected observable result: 第一次按 / 聚焦“论文搜索”，第二次仍可重新聚焦且输入不会丢失。
- State and persistence check: 搜索值在同一会话保留，清除按钮能恢复全库。
- Recovery or friction check: 若输入框在编辑器中被误拦截，记录键盘可达性问题。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-007: Ctrl+K 聚焦搜索
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 按 Ctrl+K
  2. 输入带 CJK 和 Emoji 的“注意力 🧠”
  3. 切换到设置再返回库
- Expected observable result: 搜索框取得焦点并接受 Unicode，切换视图后查询状态按产品约定恢复。
- State and persistence check: 查询不会执行隐藏状态注入，列表请求只使用当前可见查询。
- Recovery or friction check: 快速连按 Ctrl+K 不打开重复弹层。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-008: 导航抽屉 Esc 关闭
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 窄窗口启动
  2. 点击“打开论文库导航”
  3. 按 Esc
- Expected observable result: 侧栏打开后显示目录、标签、任务中心、设置，Esc 关闭且主内容仍可操作。
- State and persistence check: 当前筛选和滚动位置不被导航抽屉重置。
- Recovery or friction check: 若 Esc 关闭了编辑器而不是抽屉，记录焦点优先级问题。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-009: 切换浅色护眼暖纸深色主题
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 打开“设置与状态”
  2. 在配色主题中依次选择浅色、护眼暖纸、深色
  3. 重新打开设置
- Expected observable result: 主题按钮有当前状态，文字与对比度在每种主题下可读。
- State and persistence check: 刷新应用后主题选择仍保留，PDF 夜间反色只在深色下显示。
- Recovery or friction check: 主题切换失败时保留当前页面和可恢复的错误提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-010: 表格与卡片视图持久化
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 点击“显示列”或视图切换入口选择卡片视图
  2. 关闭并重新打开设置或导航
  3. 重启应用
- Expected observable result: 视图切换有明确反馈，卡片和表格均能打开论文。
- State and persistence check: 重启后保留所选视图，论文数据和筛选不被清空。
- Recovery or friction check: localStorage 不可写时显示降级提示或安全回退，不静默丢失偏好。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-011: 隐藏和恢复库列
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 打开“显示列”
  2. 隐藏“标签”“目录”“引用量”
  3. 重新打开列菜单并恢复它们
- Expected observable result: 列菜单有可见 checkbox，表头数量与选择一致。
- State and persistence check: 刷新后列可见性保持，数据行没有错位。
- Recovery or friction check: 在 125% 缩放下菜单仍能点击，不被表格遮挡。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-012: 拖动标题列宽后保存
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 用 role=separator 的“调整标题列宽”拖动到更宽
  2. 双击分隔线验证重置
  3. 刷新页面
- Expected observable result: 拖动有视觉反馈，双击恢复默认宽度，标题不覆盖操作按钮。
- State and persistence check: 列宽偏好在 localStorage 和重启后保持或明确降级。
- Recovery or friction check: 窗口缩窄时仍能访问行操作，不把按钮推到不可见区域。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-013: 最近导入排序
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 导入两篇不同时间的 PDF
  2. 选择排序“最近导入”
  3. 刷新并再次排序
- Expected observable result: 最新导入排在首位，排序控件有当前值。
- State and persistence check: 刷新后顺序与数据库导入时间一致。
- Recovery or friction check: 同时导入时间相同的论文时顺序稳定且不重复。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-014: 大库分页返回合法页
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 准备 101 篇论文
  2. 从第 2 页打开一篇并返回论文库
  3. 切换筛选再回到全部论文
- Expected observable result: 分页页码、总数和当前页清晰，返回不会跳到不存在的页。
- State and persistence check: 筛选改变后 offset 重置，返回后查询不显示旧页数据。
- Recovery or friction check: 若总数减少导致当前页越界，页面自动回到最后有效页并提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-015: 设置入口显示离线能力说明
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 第一次使用的研究生或研究员，希望从空库开始收录论文。
- Preconditions: 使用隔离用户数据目录启动桌面端，库为空，未配置模型。
- Discoverability & locator check: 主 CTA 使用可见文本“导入 PDF”或“导入论文”，导航用 role=button 的“设置与状态”。
- Steps:
  1. 打开“设置与状态”
  2. 阅读通用与论文库信息
  3. 断开网络后重开设置
- Expected observable result: 用户能看到导入、检索、原文阅读、批注、导出可离线使用，以及模型凭据状态。
- State and persistence check: 离线重开不改动论文数据，设置内容与实际能力一致。
- Recovery or friction check: 若网络错误覆盖整个设置，仍保留离线信息和重试入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-454; app/src/App.tsx:790-821
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-016: 导入一份合法 PDF
- Priority: P0
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 点击“导入”→“导入本地 PDF”
  2. 选择 samples/generated/complex-layout.pdf
  3. 等待列表出现论文行
- Expected observable result: 出现一次导入完成反馈，论文标题和 PDF 可打开。
- State and persistence check: 重启后论文、源版本和文件哈希仍在库中。
- Recovery or friction check: 若导入失败，错误说明文件或权限原因并保留原文件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-017: 同一文件二次导入去重
- Priority: P0
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: competitor test
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 先导入一份合法 PDF
  2. 再次从文件选择器选择同一文件
  3. 观察结果并搜索标题
- Expected observable result: 提示跳过重复或已存在，列表只有一条记录。
- State and persistence check: 刷新和重启后没有重复版本、标签或任务。
- Recovery or friction check: 重复导入不能产生重复收费翻译任务。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/usage.md
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-018: 多选文件混合成功与失败
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 一次选择两个合法 PDF、一个 corrupt.pdf 和一个 0 字节文件
  2. 观察逐项进度
  3. 打开失败详情
- Expected observable result: 成功项完成，失败项有文件名和可行动原因，汇总数量准确。
- State and persistence check: 成功项可阅读，失败项不会留下空论文行。
- Recovery or friction check: 可单独重试失败文件，不需要重新导入已成功文件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-019: 0 字节 PDF
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 选择 0 字节文件并点击打开
  2. 等待导入结束
  3. 检查库和错误区域
- Expected observable result: 在 150ms 内显示处理中，随后提示文件为空或无效。
- State and persistence check: 库没有空记录或伪造的源版本。
- Recovery or friction check: 用户可返回导入菜单继续导入另一文件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-020: 错误扩展名的非 PDF
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 准备内容为纯文本但命名为 paper.pdf 的文件
  2. 从本地导入
  3. 打开失败项的详情
- Expected observable result: 提示格式或 PDF 头不合法，并给出重新选择文件的操作。
- State and persistence check: 库不保存无法读取的附件。
- Recovery or friction check: 错误后导入对话框输入和已选路径不被锁死。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-021: Unicode 和空格文件名
- Priority: P2
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 导入‘深度学习 & 评估 🚀 论文.pdf’
  2. 观察列表标题和 toast
  3. 重启后打开阅读器
- Expected observable result: 文件名不会被截断为乱码，标题显示可读文本。
- State and persistence check: 附件路径、哈希和元数据在重启后稳定。
- Recovery or friction check: 路径编码失败时给出文件名和重试按钮，不写入半成品。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-022: 超长文件名和路径
- Priority: P2
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 选择接近系统路径上限的 Unicode 文件名
  2. 等待导入
  3. 打开“在文件夹中显示”
- Expected observable result: 界面可截断显示但能通过 tooltip 或文件夹操作定位原文件。
- State and persistence check: 数据库保存完整标题或明确截断规则，文件可再次打开。
- Recovery or friction check: 路径错误不显示 raw stack，保留可复制的诊断。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-023: 导入进行中关闭菜单
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 选择 5 个 PDF 触发导入
  2. 导入进度出现后点击菜单外或切换到任务中心
  3. 等待所有结果
- Expected observable result: 导入进度不因关闭弹层中断，列表或 toast 汇报完成/失败数。
- State and persistence check: 已完成的论文在切换视图后立即可见。
- Recovery or friction check: 窗口关闭或重载时，已完成项保留，未完成项有明确取消或继续策略。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-024: 取消文件选择器
- Priority: P2
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 点击“导入本地 PDF”
  2. 在系统选择器点取消
  3. 回到库观察提示
- Expected observable result: 不出现错误 toast，不创建记录，界面恢复可用。
- State and persistence check: 搜索、筛选和库总数不变。
- Recovery or friction check: 再次点击导入能正常打开选择器。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-025: 拖入多篇且包含重复
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 把两篇新 PDF 和一篇已有 PDF 一起拖入
  2. 观察覆盖层和完成消息
  3. 按标题检查结果
- Expected observable result: 明确显示新增数量和跳过重复数量，新增两篇可打开。
- State and persistence check: 重启后每个哈希只对应一个受管版本。
- Recovery or friction check: 部分失败时可以按文件重试，不重复处理已成功项。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-026: 有效 DOI 导入
- Priority: P0
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 打开“通过 DOI / arXiv 导入”
  2. 输入‘10.1145/3290605.3300233’
  3. 点击“开始导入”
- Expected observable result: 显示导入中和元数据来源，成功后标题、作者、年份或摘要可见。
- State and persistence check: 重启后 DOI 与源版本均可检索。
- Recovery or friction check: 下载失败时保留可复制诊断和“从本地导入 PDF”入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-027: 带空白和 URL 的 DOI
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 在标识符框粘贴带前后空格的 https://doi.org/10.1234/example
  2. 提交并观察归一化
  3. 查看结果状态
- Expected observable result: 输入被 trim，用户看到标准化标识符或清楚的无效提示。
- State and persistence check: 库中不会出现带空格的重复 DOI。
- Recovery or friction check: 网络失败仍保留输入，用户可修正后重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-028: arXiv 版本号导入
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 输入‘arXiv:2401.01234v2’
  2. 提交
  3. 检查标题与版本提示
- Expected observable result: 接受 arXiv ID 与版本号，结果显示元数据或明确无法下载原因。
- State and persistence check: arXiv 标识可在全文和标题搜索中命中。
- Recovery or friction check: 版本号不存在时不要回退到另一篇论文而不告知。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-029: 格式错误标识符
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 只输入‘not-a-doi’
  2. 点击“开始导入”
  3. 尝试关闭对话框再打开
- Expected observable result: 立即提示请输入有效 arXiv ID、链接或 DOI，按钮不会无限 loading。
- State and persistence check: 关闭后库和原输入按产品约定清理。
- Recovery or friction check: 错误不会触发网络请求或创建空记录。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-030: 标识符网络超时
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: proposed gap
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 让标识符请求在 10 秒内超时
  2. 观察 loading 和诊断区域
  3. 点击“从本地导入 PDF”
- Expected observable result: 显示超时原因和重试路径，主按钮最终恢复。
- State and persistence check: 未成功时无论文、分类或任务副作用。
- Recovery or friction check: 本地导入入口仍可操作，诊断日志可复制。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-031: 标识符 404 或无开放 PDF
- Priority: P2
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 输入一个元数据可查但 PDF 不公开的 DOI
  2. 等待响应
  3. 点击诊断日志展开
- Expected observable result: 明确说明 metadata-only 或没有可下载 PDF，而不是伪装成完整导入。
- State and persistence check: 元数据条目若生成，状态标明无 PDF 且可从本地补附件。
- Recovery or friction check: 错误状态可通过“从本地导入 PDF”补全，不丢 DOI。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-032: 已存在标识符的重复反馈
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: competitor test
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 先导入 DOI 对应论文
  2. 再次提交同一 DOI
  3. 检查 toast 和目标目录
- Expected observable result: 提示论文已存在，可显示是否已加入当前目录，不增殖记录。
- State and persistence check: 重启后 DOI、附件、标签和目录关系各保留一次。
- Recovery or friction check: 若重复检测失败，用户可打开原论文而不被引导到空详情。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/usage.md
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-033: DOI 元数据成功但下载失败后补 PDF
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 触发 metadata-only 结果
  2. 点击“从本地导入 PDF”
  3. 选择匹配的 PDF
- Expected observable result: PDF 被挂到已有条目，界面从 metadata-only 变为可阅读。
- State and persistence check: 重启后不会产生第二个相同 DOI 的条目。
- Recovery or friction check: 匹配失败时保留原条目和文件选择错误。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-034: BibTeX 文献清单导入
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 打开“导入 BibTeX / RIS 文献清单”
  2. 选择含两条记录和一条 malformed 记录的 .bib
  3. 观察汇总
- Expected observable result: 显示新增、重复和失败计数，成功条目带 DOI/作者字段。
- State and persistence check: 重启后成功记录可搜索，失败记录不会产生空条目。
- Recovery or friction check: 原 .bib 保留，错误消息可定位具体记录。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-035: RIS 文献清单导入
- Priority: P1
- Category: error-recovery
- Type: desktop/CLI run
- Evidence basis: code-derived
- User context: 需要把真实下载文件或标识符加入本地论文库的研究员。
- Preconditions: 使用隔离库和可控制的文件选择器，准备合法、重复、损坏、0 字节和 Unicode 文件。
- Discoverability & locator check: 使用“导入”菜单的可见按钮、`input` 的可见文件名和“通过 DOI / arXiv 导入”对话框，不使用 IPC 直接写库。
- Steps:
  1. 选择含中文作者、缺年份和重复 DOI 的 .ris
  2. 等待处理
  3. 按 DOI 与标题筛选
- Expected observable result: 中文和缺失字段不导致整体失败，重复 DOI 被跳过并汇报。
- State and persistence check: 字段映射在重启后保持，失败条目不污染库。
- Recovery or friction check: 无法解析的条目能重试且不重复成功项。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:364-393; app/src/IdentifierImport.tsx:59-158; app/src/App.tsx:470-527
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-036: 标题搜索
- Priority: P0
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在“论文搜索”输入完整标题片段
  2. 等待防抖完成
  3. 打开匹配行
- Expected observable result: 列表只显示匹配论文，匹配词可见，打开行进入正确阅读器。
- State and persistence check: 返回后搜索词和匹配上下文按产品约定保留。
- Recovery or friction check: 快速删除查询字符时不把旧结果覆盖新结果。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-037: 全文英文搜索命中页
- Priority: P0
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 输入正文中只出现于第 3 页的英文短语
  2. 点击结果中的“p.3 直达”
  3. 检查文内查找状态
- Expected observable result: 命中摘要、页码和版本正确，阅读器定位到相应页并能看到关键词。
- State and persistence check: 刷新后仍能从相同查询直达同一版本页。
- Recovery or friction check: 未建立索引时显示索引状态和下一步，而不是假装无结果。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-038: 中文全文搜索落到译文侧
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在有译文论文中搜索中文短语
  2. 点击“直达”
  3. 观察阅读模式和活动侧
- Expected observable result: 打开对照或译文侧，命中词可见，不把中文查询错误地丢到英文源页。
- State and persistence check: 切换到论文库再返回时查询和跳转页一致。
- Recovery or friction check: 无译文时提示未找到并给出原文搜索替代。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-039: 作者和 DOI 搜索
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 依次搜索作者姓氏和 DOI 片段
  2. 清除查询后再搜索 DOI
  3. 检查结果数量
- Expected observable result: 两种元数据字段都可命中，清除按钮恢复全部列表。
- State and persistence check: 刷新后查询不会被旧的全文结果污染。
- Recovery or friction check: 特殊字符 `/`、`.` 不导致正则或 SQL 错误。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-040: 笔记和速记搜索
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在论文笔记中加入“复现实验 🧪”
  2. 搜索“复现实验”
  3. 再搜索“🧪”
- Expected observable result: 普通文本和 Emoji 命中同一条论文，行摘要不泄漏其他论文内容。
- State and persistence check: 保存后重启仍能搜到笔记与速记。
- Recovery or friction check: 保存冲突时提供当前值、草稿覆盖和取消选项。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-041: tag 查询语法
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在搜索框输入 tag:retrieval
  2. 切换到全部论文
  3. 点击标签胶囊
- Expected observable result: 只显示该标签论文，标题或筛选状态明确。
- State and persistence check: 返回后 tag 筛选不会与普通文本重复叠加。
- Recovery or friction check: 空标签、含空格标签给出可理解结果。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-042: is 查询语法
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 依次输入 is:unread、is:reading、is:read
  2. 观察筛选标题
  3. 清除查询
- Expected observable result: 三种状态筛选与侧栏数量一致，清除后恢复所有论文。
- State and persistence check: 状态改变后结果及时刷新，当前页不会显示旧状态。
- Recovery or friction check: 非法 is 值提示支持值，不应导致空白页无说明。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-043: 快速清除搜索
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 输入长查询
  2. 点击“清除搜索”
  3. 立刻再输入另一词
- Expected observable result: 清除按钮可见，旧请求不覆盖新查询，列表最终只呈现新词。
- State and persistence check: offset 重置为第一页，排序选择保留。
- Recovery or friction check: 若网络或核心延迟，显示 loading 而不是冻结。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-044: 无结果搜索的行动提示
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 输入‘NO_SUCH_PAPER_87341’
  2. 等待结果
  3. 按 Esc 清除
- Expected observable result: 显示“没有匹配的论文”和清除或导入下一步，不显示空白故障页。
- State and persistence check: 清除后回到原筛选和滚动位置。
- Recovery or friction check: 错误状态不产生 console.error 或重复请求风暴。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-045: 连续快速输入处理过期结果
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: proposed gap
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 连续粘贴三个不同查询，每次间隔小于 50ms
  2. 等待最后一次完成
  3. 观察结果
- Expected observable result: 最终结果只对应最后查询，旧响应不能回写列表。
- State and persistence check: 切换视图后仍使用最后查询。
- Recovery or friction check: 出现错配时记录 network 时序和请求取消缺陷。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-046: 按标题排序含中文和大小写
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: proposed gap
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 选择“标题”排序
  2. 核对 A、a、中文标题和 Emoji 顺序
  3. 刷新后再次核对
- Expected observable result: 排序稳定、方向指示正确，标题不会因大小写跳动。
- State and persistence check: 同一数据重启后顺序一致。
- Recovery or friction check: 缺标题记录有明确兜底位置，不阻塞列表。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-047: 年份排序含缺失值
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 选择年份排序
  2. 准备 2024、1999、空年份三条记录
  3. 切换升降序
- Expected observable result: 升降序和缺失值位置可理解，表头 aria-sort 正确。
- State and persistence check: 刷新后仍使用选择的方向。
- Recovery or friction check: 非法年份显示原始值或校验提示，不让整列消失。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-048: 引用量未知排序
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 选择“引用量（从高到低）”
  2. 混合有引用量和未知引用量的论文
  3. 刷新列表
- Expected observable result: 未知值显示“引用量未知”，不被伪装成 0，排序行为稳定。
- State and persistence check: 刷新后未知值不会变成假数据。
- Recovery or friction check: 引用量接口失败显示可重试提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-049: 星标快捷筛选
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在论文行点“星标”
  2. 点击侧栏“星标”
  3. 再次取消星标
- Expected observable result: 星标按钮 aria-label 在“星标/取消星标”间变化，筛选数量准确。
- State and persistence check: 重启后星标状态和筛选结果一致。
- Recovery or friction check: 双击只产生一次切换，失败时回滚图标并提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-050: 阅读状态循环
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在行上依次点击当前阅读状态
  2. 观察未读→在读→已读→未读
  3. 用侧栏筛选每种状态
- Expected observable result: 每次点击只推进一个状态，筛选与行徽标同步。
- State and persistence check: 刷新和重启后状态持久化。
- Recovery or friction check: 快速连点不跳过状态或重复写入。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-051: 未读快捷筛选
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: proposed gap
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 点击“未读” pill
  2. 打开一篇并阅读一页
  3. 返回列表
- Expected observable result: 筛选只显示未读，阅读动作按产品定义更新为在读或保持未读并有反馈。
- State and persistence check: 跨视图状态一致，返回仍保留筛选。
- Recovery or friction check: 读取失败不暗中标记已读。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-052: 在读与已读筛选
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 分别点击“在读”和“已读”
  2. 修改一篇状态
  3. 观察是否从列表移出
- Expected observable result: 状态改变后当前列表准确移除或加入，标题与计数同步。
- State and persistence check: 重启后状态过滤一致。
- Recovery or friction check: 列表更新中显示 loading，不允许点击到旧行。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-053: 已有译文筛选
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 准备一篇有译文和一篇无译文
  2. 点击“已有译文”
  3. 打开匹配论文
- Expected observable result: 只显示有译文论文，行显示“译”标识，阅读器可切换对照。
- State and persistence check: 刷新后译文版本仍可见。
- Recovery or friction check: 译文生成中不提前显示完成标识。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-054: 父目录包含子目录
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 创建父目录和子目录
  2. 把论文放入子目录
  3. 点击父目录
- Expected observable result: 父目录列表包含子目录论文，路径和数量清楚。
- State and persistence check: 重启后层级和筛选结果保持。
- Recovery or friction check: 删除父目录只提升子目录，不删除论文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-055: 标签胶囊筛选
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 点击论文行的标签胶囊
  2. 检查侧栏标签选中状态
  3. 返回全部论文
- Expected observable result: 胶囊是可点击的筛选入口，标题显示 #标签。
- State and persistence check: 筛选返回时不丢失当前查询或错误叠加。
- Recovery or friction check: 标签名含 `/`、空格、CJK 时仍可点击。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-056: 详情面板状态编辑
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 打开“论文详情”
  2. 点击“在读”再点击“已读”
  3. 关闭详情并重开
- Expected observable result: 状态按钮有 aria-pressed，保存反馈靠近控件。
- State and persistence check: 重开详情显示最后提交状态。
- Recovery or friction check: 保存失败保留选择且提供重试，不静默回退。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-057: 编辑标题作者和 DOI
- Priority: P0
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 从“更多操作”打开“编辑资料”
  2. 修改标题、作者、DOI
  3. 点击“保存资料”
- Expected observable result: 表单出现保存中和成功反馈，列表立即更新。
- State and persistence check: 刷新、重启和搜索均使用新字段。
- Recovery or friction check: 并发冲突提示哪些字段变化，保留本机文本。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-058: 编辑器点击背景保护草稿
- Priority: P0
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 输入标题‘Draft & 试验’和多行笔记
  2. 点击模态背景
  3. 选择“继续编辑”
- Expected observable result: 不直接丢弃草稿，出现放弃修改确认，继续编辑保留全部输入。
- State and persistence check: 本机草稿可在关闭后恢复或明确由用户选择放弃。
- Recovery or friction check: 若 localStorage 不可写，告知无法保留并允许复制文本。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-059: 编辑器 Esc 保护草稿
- Priority: P0
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在标签和笔记中输入 CJK、Emoji、换行
  2. 按 Esc
  3. 取消放弃确认后重新打开
- Expected observable result: Esc 先显示“放弃未保存的论文资料？”确认，取消后表单值不变。
- State and persistence check: 重开前选择保留草稿时恢复，选择放弃时才清除。
- Recovery or friction check: 多次 Esc 不提交或重复弹窗。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-060: 标题重复时的可操作错误
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: proposed gap
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 把论文标题改成已有标题并保存
  2. 观察错误文本
  3. 返回编辑器
- Expected observable result: 若规则阻止重复，说明冲突字段和修复方式，不显示原始 SQLite 错误。
- State and persistence check: 原记录和本地草稿保持不变。
- Recovery or friction check: 用户可修改标题后重试，不需要刷新丢失输入。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-061: 长 CJK 元数据布局
- Priority: P2
- Category: state-persistence
- Type: browser automation
- Evidence basis: proposed gap
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 标题填入 200 个 CJK 字符和 Emoji
  2. 在 100% 与 150% 缩放查看编辑器
  3. 保存并回到列表
- Expected observable result: 输入、保存按钮和错误提示不重叠，列表可用 tooltip 查看完整标题。
- State and persistence check: 保存后完整内容可在详情和搜索中找回。
- Recovery or friction check: 超长字段按规则截断显示但不能截断存储。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-062: 多行论文笔记与 Markdown
- Priority: P1
- Category: state-persistence
- Type: browser automation
- Evidence basis: code-derived
- User context: 每天管理数十到数千篇论文、需要快速找到并修订元数据的研究员。
- Preconditions: 隔离库含标题、全文、DOI、标签、目录、速记和不同阅读状态的论文。
- Discoverability & locator check: 使用“论文搜索”、排序 select、快捷筛选按钮、行上的可见“速记”“更多操作”和 Inspector 标签。
- Steps:
  1. 在摘要和笔记填入 Markdown 标题、列表、引号和反斜杠
  2. 保存
  3. 刷新并打开详情
- Expected observable result: 换行和特殊字符按纯文本/Markdown 约定显示，不执行脚本。
- State and persistence check: 重启后内容逐字一致。
- Recovery or friction check: 保存错误保留原文本并提供重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Library.tsx:353-522; app/src/PaperTable.tsx:132-205; app/src/Inspector.tsx:321-398
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-063: 新建顶层目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 打开“新建 / 管理”
  2. 在“目录名称”输入‘实验结果’
  3. 点击“新建目录”
- Expected observable result: 显示“目录已保存”，侧栏出现目录和数量。
- State and persistence check: 刷新与重启后目录存在，论文尚未被错误归类。
- Recovery or friction check: 空白或重复名称被校验并保留输入。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-064: 新建嵌套目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 创建“论文”父目录
  2. 选择父目录后新建“消融实验”
  3. 点击父目录筛选
- Expected observable result: 路径显示为父/子，父目录包含子论文。
- State and persistence check: 层级和 parent_id 在重启后保持。
- Recovery or friction check: 不能把目录设为自己的后代，选择项应被禁用。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-065: 目录名称前后空格
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: proposed gap
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 输入‘  方法  ’
  2. 保存
  3. 再次编辑目录
- Expected observable result: 保存后按产品规则 trim 或明确保留，界面展示一致。
- State and persistence check: 筛选和重复检测使用同一规范化名称。
- Recovery or friction check: 名称仅空格时按钮不可提交并给出提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-066: 重命名目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选择已有目录
  2. 把名称改为‘方法复现’
  3. 点击“保存目录”
- Expected observable result: 目录名和侧栏过滤器立即更新，论文不丢失。
- State and persistence check: 刷新后子目录、论文关联和路径均保持。
- Recovery or friction check: 并发改名冲突提示最新值，不覆盖另一端。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-067: 取消删除目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选择有论文和子目录的目录
  2. 点击“删除目录”
  3. 在确认中点击取消
- Expected observable result: 对话框说明论文不会被删除，取消后目录和关联不变。
- State and persistence check: 刷新后目录仍存在。
- Recovery or friction check: 背景点击或 Esc 不应误确认危险操作。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-068: 确认删除目录并提升子目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选择父目录并确认“删除目录”
  2. 观察报告
  3. 点击被提升的子目录
- Expected observable result: 报告提升子目录数和解除关联论文数，论文仍在库。
- State and persistence check: 重启后子目录处于上一级且论文可搜索。
- Recovery or friction check: 删除请求失败时目录关系不部分提交。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-069: 拖放论文到目录
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选中一篇论文行
  2. 拖到目标目录可见区域
  3. 点击目标目录
- Expected observable result: 目录徽标和论文计数更新，论文出现在目标目录。
- State and persistence check: 重启后关联持久化，原目录按多归属规则保留或移除。
- Recovery or friction check: 拖放取消不改变分类，目标不可放置时有反馈。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-070: 批量添加目录和标签
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 勾选当前页三篇论文
  2. 点击“分类 / 标签”
  3. 选择目录并输入‘复现, 待读’后保存
- Expected observable result: 显示批量成功数量，三篇论文均有目录和两个标签。
- State and persistence check: 刷新后分类、标签筛选和计数一致。
- Recovery or friction check: 部分失败给出失败项且成功项不回滚为未知状态。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-071: 创建并改色标签
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 打开“管理”标签
  2. 选择标签并设为颜色 #256353
  3. 保存后回到列表
- Expected observable result: 标签颜色在胶囊上可见，论文关系不变。
- State and persistence check: 重启后颜色和关联保持。
- Recovery or friction check: 颜色选择按钮有 aria-label，不依赖颜色本身传达唯一信息。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-072: 重命名含 CJK 标签
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 在“筛选标签”输入 memory
  2. 选择标签
  3. 改成‘方法 🧪’并保存
- Expected observable result: 筛选、标签胶囊和标签管理器显示新名，Emoji 不乱码。
- State and persistence check: 重启后旧名不再产生孤立筛选，论文仍关联新标签。
- Recovery or friction check: 重命名失败保留原名和输入。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-073: 取消删除标签
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选择一个有多篇论文的标签
  2. 点击“删除标签”
  3. 取消确认
- Expected observable result: 说明只解除关联不会删除论文，取消后标签和论文不变。
- State and persistence check: 刷新后标签仍可筛选。
- Recovery or friction check: Esc、背景点击和取消按钮行为一致。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-074: 确认删除标签仅解除关联
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 确认删除标签
  2. 检查标签列表和论文行
  3. 打开回收站
- Expected observable result: 标签消失，论文、PDF、笔记和其他标签均保留。
- State and persistence check: 重启后论文没有该标签，其他关系不变。
- Recovery or friction check: 删除失败时不隐藏标签，显示可重试错误。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-075: 空目录筛选
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: proposed gap
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 点击没有论文的目录
  2. 观察空状态
  3. 从空目录返回全部
- Expected observable result: 显示目录名和无论文提示，提供返回或导入下一步。
- State and persistence check: 返回后全部库数据和查询不受影响。
- Recovery or friction check: 空状态不显示旧目录缓存的论文行。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-076: 选择当前页全选
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 点击“选择当前页论文”
  2. 观察批量操作栏
  3. 取消选择
- Expected observable result: 全选状态、选中数量和批量按钮同步，取消后恢复普通操作。
- State and persistence check: 切换分页后不会误选另一页，或明确显示选择范围。
- Recovery or friction check: 快速点击全选两次不会留下幽灵选择。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-077: 跨筛选保留选择安全性
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: proposed gap
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选中两篇论文
  2. 切换到标签筛选
  3. 观察选中状态和批量栏
- Expected observable result: 切换筛选时选择被清除或明确限制在当前结果，不对隐藏论文误操作。
- State and persistence check: 返回全部库后不会恢复过期选择。
- Recovery or friction check: 若保留选择，批量动作必须展示完整标题清单。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-078: 批量修改阅读状态
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选中三篇论文
  2. 在批量栏选择标记为已读
  3. 点击已读筛选
- Expected observable result: 一次提交后三篇状态一致，筛选结果准确。
- State and persistence check: 刷新和重启后状态保留。
- Recovery or friction check: 重复提交幂等，不产生重复变更记录。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-079: 批量切换星标
- Priority: P2
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选中两篇未星标论文
  2. 打开“更多批量操作”
  3. 执行星标
- Expected observable result: 两篇行的星标按钮变为取消星标，toast 汇报数量。
- State and persistence check: 重启后星标筛选包含两篇。
- Recovery or friction check: 网络失败时只更新成功项并列出失败项。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-080: 批量移入回收站
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选中三篇论文
  2. 点击“移到回收站”并取消确认
  3. 再次确认
- Expected observable result: 取消不改变列表，确认后显示移入数量和回收站入口。
- State and persistence check: 刷新后全部论文不见，回收站可看到三篇。
- Recovery or friction check: 重复移入不会报错或复制附件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-081: 回收站筛选与单条恢复
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 打开“回收站”
  2. 在一条论文的“更多操作”中点击“恢复”
  3. 回到全部论文
- Expected observable result: 恢复后论文从回收站消失并回到原可搜索列表。
- State and persistence check: 重启后 restored=false，PDF 和关联保留。
- Recovery or friction check: 恢复失败时仍留在回收站并提示原因。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-082: 批量恢复论文
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 在回收站勾选两条
  2. 点击“恢复所选”
  3. 刷新
- Expected observable result: 两条恢复成功，数量准确，其他垃圾论文不变。
- State and persistence check: 重启后目录和标签关系按删除前状态恢复。
- Recovery or friction check: 部分恢复失败显示失败项，不把它们假装成功。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-083: 永久删除取消保护
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 在回收站选择一篇
  2. 点击“永久删除”
  3. 取消确认
- Expected observable result: 确认说明不可撤销和附件影响，取消后论文仍可恢复。
- State and persistence check: 刷新后数据、文件和回收站记录不变。
- Recovery or friction check: 背景点击或 Esc 不应默认确认永久删除。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-084: 永久删除确认并核对文件
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 确认永久删除一篇受管 PDF
  2. 检查列表、回收站和文件夹
  3. 搜索原 DOI
- Expected observable result: 题录和应用管理文件按说明删除，库外原始文件不受影响，toast 给出结果。
- State and persistence check: 重启后无法从库搜索已删除条目。
- Recovery or friction check: 文件删除失败需列出 retained_files，不吞掉清理失败。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-085: 清空回收站取消
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 在非空回收站点击“清空回收站”
  2. 取消确认
  3. 刷新回收站
- Expected observable result: 对话框说明全部论文永久删除，取消后所有条目保留。
- State and persistence check: 重启后回收站数量不变。
- Recovery or friction check: 快速重复点击只打开一个确认对话框。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-086: 清空回收站部分文件失败
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: proposed gap
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 准备一个无法删除的附件
  2. 确认清空回收站
  3. 检查结果报告
- Expected observable result: 报告已删除数量、失败数量和保留附件，失败条目仍在回收站。
- State and persistence check: 重启后失败条目可再次操作，成功项不复活。
- Recovery or friction check: 用户获得权限或磁盘空间修复建议。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-087: 重复论文按 DOI 合并预览
- Priority: P1
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 在设置中点击“查找重复论文”
  2. 打开一个 DOI 重复组
  3. 比较主条目和候选条目
- Expected observable result: 显示重复原因、两条元数据和将要移动的版本/笔记影响。
- State and persistence check: 未确认合并前数据不变。
- Recovery or friction check: 详情加载失败时有单组重试，而不是整个弹层空白。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-088: 重复合并保留全部笔记
- Priority: P0
- Category: chaos-interruption
- Type: manual journey
- Evidence basis: code-derived
- User context: 维护目录、标签和重复条目的研究团队成员。
- Preconditions: 桌面端已有多篇论文，准备父子目录、多个标签、重复 DOI 和有附件条目。
- Discoverability & locator check: 使用“新建 / 管理”“管理标签”“分类 / 标签”“更多批量操作”和确认对话框的可见按钮。
- Steps:
  1. 选择有不同笔记和附件的重复组
  2. 将条目 A 设为主条目
  3. 确认合并并重开主条目
- Expected observable result: 合并前显示影响，确认后主条目保留 PDF 版本、笔记、标签和批注。
- State and persistence check: 刷新和重启后不出现孤儿附件或重复任务。
- Recovery or friction check: 合并失败要回滚多表事务并保留两条可恢复记录。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/FolderManager.tsx:27-105; app/src/TagManager.tsx:29-95; app/src/App.tsx:542-573; app/src/DuplicateFinder.tsx:41-120
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-089: 从论文行打开阅读器
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击行内“阅读 <标题>”按钮
  2. 等待“原文 PDF”区域和第一页画布
  3. 观察 header
- Expected observable result: Reader 在可接受时间内显示论文标题、原文 PDF、页码和下一步工具。
- State and persistence check: 刷新后仍打开同一论文且不生成重复 tab。
- Recovery or friction check: PDF 加载失败显示“重新打开原文”和人话错误。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-090: 从详情面板打开阅读
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开“论文详情”
  2. 点击“打开阅读”
  3. 返回库
- Expected observable result: 详情入口和行入口到同一论文，返回后详情/筛选状态按约定恢复。
- State and persistence check: 阅读位置保存到该论文的阅读位置。
- Recovery or friction check: 详情加载失败时不打开空 reader。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-091: 阅读器返回库
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开论文并滚到第 3 页
  2. 点击“返回论文库”
  3. 观察列表
- Expected observable result: 返回按钮可见，库界面可用，不白屏。
- State and persistence check: 阅读页、fraction、模式或筛选按产品约定保存。
- Recovery or friction check: 返回期间正在保存时显示状态，不丢最后一页。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-092: 同时打开多个工作区 tab
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开论文 A、B、C
  2. 点击 tab 切换 A/B/C
  3. 回到 A
- Expected observable result: tablist 有可见标题和当前状态，切换无需重新加载已挂载 reader。
- State and persistence check: 每篇保留各自页码、缩放、AI 面板和选区状态。
- Recovery or friction check: 标题含相同前缀时 tooltip 或 aria-label 能区分。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-093: 关闭干净 tab
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开两个论文 tab
  2. 点击“关闭 <标题>”
  3. 观察活动 tab
- Expected observable result: 被关 tab 消失，活动 tab 选择合理，论文库可再次打开。
- State and persistence check: 关闭不删除论文或笔记，重新打开从保存位置恢复。
- Recovery or friction check: 中键关闭和关闭按钮行为一致。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-094: 关闭未保存笔记 tab
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在“整篇阅读笔记”输入一段未保存文本
  2. 点击关闭 tab
  3. 选择“保留草稿并关闭”
- Expected observable result: 确认说明草稿已保存在本机，关闭后可重开继续。
- State and persistence check: 重新打开论文能恢复该 tab 的草稿，提交后清理草稿副本。
- Recovery or friction check: 若冲突或 storage 失败，提示复制文本或处理冲突，不直接丢失。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-095: 五 tab LRU 与草稿保护
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开五篇论文并在最早 tab 写未保存笔记
  2. 打开第六篇
  3. 观察 toast 和 tab
- Expected observable result: 优先淘汰干净 tab，草稿 tab 被保留或明确提示冲突，不静默覆盖。
- State and persistence check: 被淘汰论文的已保存位置和草稿可恢复。
- Recovery or friction check: 无法安全淘汰时阻止第六篇打开并说明处理办法。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-096: Ctrl+W 关闭当前 tab
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在阅读器按 Ctrl+W
  2. 重复按一次回到库
  3. 打开论文
- Expected observable result: 快捷键只关闭当前 tab，不关闭应用，焦点和活动 tab 清晰。
- State and persistence check: 重开后论文数据和位置保持。
- Recovery or friction check: 输入框内 Ctrl+W 不误触发应用级关闭。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-097: 返回保留筛选和滚动上下文
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在有筛选的列表滚动到第 30 行
  2. 打开第 30 行论文
  3. 返回库
- Expected observable result: 筛选、页码和滚动位置保持或有可见恢复提示，当前行仍可定位。
- State and persistence check: 切换视图和刷新后筛选结果一致。
- Recovery or friction check: 若无法恢复滚动，至少保留筛选和 selected row。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-098: 阅读位置恢复
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开多页论文并跳到第 4 页底部
  2. 等待位置保存
  3. 关闭并重新打开
- Expected observable result: 打开后回到第 4 页相近 fraction，用户可继续阅读。
- State and persistence check: 重启应用后仍恢复同一附件和位置。
- Recovery or friction check: 位置保存失败应显示降级，不把页面重置为 1 而无提示。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-099: 阅读模式恢复
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 有译文时切换到“对照”
  2. 关闭 reader 后重开
  3. 检查模式
- Expected observable result: 仍显示对照模式，若译文不可用则回退到原文并解释。
- State and persistence check: 模式与附件版本按论文/版本保存，不污染其他论文。
- Recovery or friction check: 翻译加载失败时提供重试和切换原文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-100: 原文与译文双栏同步
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击“对照”
  2. 滚动原文到下一段
  3. 观察译文滚动和同步滚动按钮
- Expected observable result: 两栏显示正确版本，滚动联动有明确 aria-pressed，可关闭独立阅读。
- State and persistence check: 切换 tab 后各论文同步设置不串线。
- Recovery or friction check: 一侧加载失败不锁死另一侧。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-101: 选择历史译文版本
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 准备两个译文版本
  2. 在“译文版本” select 选择旧版本
  3. 切换回最新
- Expected observable result: 版本日期和“最新”标签清楚，画布内容与选择一致。
- State and persistence check: 刷新后选择按产品约定恢复，批注绑定正确版本。
- Recovery or friction check: 旧版本文件缺失显示不可用而非空白。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-102: 上一页下一页边界
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在第 1 页点击“上一页”
  2. 跳到末页点击“下一页”
  3. 检查页码输入
- Expected observable result: 边界按钮不越界，页码输入显示实际页数。
- State and persistence check: 刷新后仍在合法页。
- Recovery or friction check: 输入 0、负数、超大数或字母时给出校验并回到最后合法页。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-103: 页码输入空白和前导零
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在“跳转页码”输入‘ 003 ’
  2. 按 Enter
  3. 输入空值再按 Enter
- Expected observable result: 前导空格/零按规则归一化到第 3 页，空值不触发异常。
- State and persistence check: 位置保存为规范页码，不产生重复请求。
- Recovery or friction check: 非法输入保留用户文本并提示范围。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-104: 连续滚动跨页
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 滚动原文 PDF 穿过页 1 到页 3
  2. 在中途切换到目录
  3. 返回 PDF
- Expected observable result: 页码状态和画布加载连续，不出现白块或跳回顶部。
- State and persistence check: 阅读位置保存到当前页面和 fraction。
- Recovery or friction check: 加载慢时显示局部进度且可继续滚动。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-105: 一键适应页宽
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击“一键适应页宽”
  2. 调整窗口宽度
  3. 检查画布左右边界
- Expected observable result: 画布适配当前栏宽且文字可读，窗口变化不水平溢出。
- State and persistence check: 刷新后 fit-width 或产品指定模式保持。
- Recovery or friction check: 窄窗口下不把页宽压到不可读，提供适页或自定义缩放。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-106: 一键适应页面
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开缩放 select 选择适合页面
  2. 检查整页可见
  3. 切换双栏
- Expected observable result: 整页在可视区内，切换布局后重新计算而不重叠 header。
- State and persistence check: 缩放模式恢复到该论文或全局约定。
- Recovery or friction check: 超高页面只允许合理最小比例并显示滚动。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-107: 自定义缩放和重置
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击“放大”两次再点击“缩小”一次
  2. 选择 125%
  3. 刷新 reader
- Expected observable result: 缩放值和画布尺寸同步，按钮可用性明确。
- State and persistence check: 刷新后保存的 zoom mode/比例按产品约定恢复。
- Recovery or friction check: 极端缩放不导致工具栏或页码输入不可达。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-108: 125% 和 150% 缩放视口
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 系统缩放设为 125% 和 150%
  2. 打开 reader、更多工具和翻译菜单
  3. 用键盘 Tab 走完 header
- Expected observable result: 主要 CTA、页码、关闭按钮和工具菜单不被裁剪或覆盖。
- State and persistence check: 缩放只影响布局，不改变论文页码和状态。
- Recovery or friction check: 发现剪裁记录截图、视口尺寸和具体控件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-109: 旋转四次回到原向
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击“向右旋转 90°”四次
  2. 在每次点击后观察画布尺寸
  3. 刷新 reader
- Expected observable result: 每次旋转有反馈，360° 后方向和尺寸回到初始。
- State and persistence check: 旋转偏好按产品规则恢复或明确不持久化。
- Recovery or friction check: 旋转期间切换页不会把旧旋转应用到另一论文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-110: 窄窗口单栏切换
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 把窗口缩到移动宽度
  2. 在对照模式选择“原文”再选“译文”
  3. 展开选段翻译面板
- Expected observable result: 窄布局提供单栏切换，主要按钮仍可触达，面板可收起为半屏/全屏。
- State and persistence check: 切换不会丢当前页、选区或问题。
- Recovery or friction check: 横向溢出或按钮被遮挡时记录 visual-layout 缺陷。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-111: 高 DPI 画布边界
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 在高 DPI 或 deviceScaleFactor 2 打开双栏
  2. 选择文本并点击批注
  3. 观察高亮矩形
- Expected observable result: 高亮与文字位置贴合，无明显偏移，点击链接区域准确。
- State and persistence check: 重开后 annotation rects 与原 PDF 版本一致。
- Recovery or friction check: 偏移超过可接受阈值时标记几何缺陷并保存截图。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-112: Ctrl+F 打开文内查找
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 按 Ctrl+F
  2. 输入‘attention’
  3. 按 Esc
- Expected observable result: “文内查找关键词”获得焦点，匹配数量和关闭按钮可见，Esc 关闭。
- State and persistence check: 关闭后页码和阅读位置不改变。
- Recovery or friction check: 查找进行时切换 tab 不留下 stuck spinner。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-113: 文内查找 CJK
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开有 OCR/译文的论文
  2. 输入‘注意力’
  3. 点击下一个匹配
- Expected observable result: 中文匹配可定位正确侧和页码，找不到时显示清楚。
- State and persistence check: 返回后查询按产品约定恢复，不污染其他论文。
- Recovery or friction check: OCR 尚未完成时提示索引状态和重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-114: 文内查找无匹配
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 输入‘___不存在___’
  2. 等待结果
  3. 点击关闭查找
- Expected observable result: 显示无匹配，不报 raw error，关闭后阅读器可继续滚动。
- State and persistence check: 未修改论文或阅读位置。
- Recovery or friction check: 连续修改关键词不会保留旧高亮。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-115: 查找上下一个与大小写
- Priority: P2
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 输入有多处匹配的词
  2. 切换“区分大小写”
  3. 点击上一个和下一个
- Expected observable result: 按钮 aria-label 可发现，匹配索引循环且大小写策略生效。
- State and persistence check: 刷新后不保存临时查找状态或明确恢复。
- Recovery or friction check: 取消查找请求后不把旧结果绘制到新文档。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-116: 跨页复制原文
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 选中跨行跨页文本
  2. 点击“复制选段”
  3. 粘贴到纯文本编辑器
- Expected observable result: 复制文本按合理空格和换行归一化，包含 CJK 和公式符号。
- State and persistence check: 复制不修改论文或选区持久化状态。
- Recovery or friction check: 浏览器剪贴板失败时提示手动复制，不吞异常。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-117: PDF 内部链接预览跳转
- Priority: P1
- Category: core-journey
- Type: browser automation
- Evidence basis: code-derived
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 点击文内引用或目录链接
  2. 观察预览/跳转位置
  3. 按返回或关闭预览
- Expected observable result: 链接区域可点击，跳到正确页或显示预览，关闭不改变阅读上下文。
- State and persistence check: 重开论文不留下错误 page 或死链接。
- Recovery or friction check: 外部链接在新窗口打开并保留安全 rel。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-118: 加密 PDF 加载错误
- Priority: P0
- Category: core-journey
- Type: browser automation
- Evidence basis: proposed gap
- User context: 需要在论文阅读器中长时间阅读、跳转和保持上下文的研究员。
- Preconditions: 库中至少有一份多页 PDF，一份有译文版本，环境允许观察画布、网络和 console。
- Discoverability & locator check: 使用“阅读”、工作区 tab、reader header 的 aria-label、页码输入、缩放 select 和“更多工具”。
- Steps:
  1. 打开 encrypted.pdf
  2. 观察加载状态超过 3 秒
  3. 点击可见的重试或返回
- Expected observable result: 显示需要密码或不支持的清楚原因，提供返回/重试，不白屏不无限 spinner。
- State and persistence check: 库记录保留但不创建损坏的阅读位置。
- Recovery or friction check: 错误后可打开另一篇论文，主窗口不被锁死。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:72-84; app/src/Reader.tsx:2822-2929; app/src/FindBar.tsx:107-121; app/src/PdfPane.tsx:1795-1819
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-119: 原生文字选区出现工具栏
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 在原生文字页拖选一段英文
  2. 观察选区工具栏
  3. 按 Tab 检查“复制选段”“翻译”“解释”“引用”
- Expected observable result: 选区工具栏在选区附近出现，控件可通过可见标签和 role 操作。
- State and persistence check: 未点击动作前不写入批注或对话。
- Recovery or friction check: 选区太短、跨列或清空时工具栏安全关闭。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-120: 扫描页当前页 OCR
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 打开扫描页
  2. 点击“更多工具”→“强制 OCR 当前页”
  3. 等待“第 N 页 OCR 已完成”
- Expected observable result: 显示 OCR 进行中和完成页数，文本层可选择，错误有重试。
- State and persistence check: 刷新后正文索引状态和 OCR blocks 保留。
- Recovery or friction check: 关闭 reader 后 OCR 继续或明确取消，不丢已完成页。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-121: 更多解析选项发现性
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 在解析状态胶囊点击“更多解析选项”
  2. 选择当前页 OCR
  3. 观察菜单外点击
- Expected observable result: 菜单说明当前页/全文或强制 OCR 的区别，外部点击关闭。
- State and persistence check: 重复打开不会重复启动同一任务。
- Recovery or friction check: 菜单被遮挡时键盘仍能到达。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-122: OCR 中途取消
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 启动多页 OCR
  2. 等待第 2 页完成后点击取消或关闭标签
  3. 查看索引状态
- Expected observable result: 已完成页保留，后续停止有可见状态，未出现假完成。
- State and persistence check: 重启后已完成页可搜索，任务可重试剩余页。
- Recovery or friction check: 取消不清空已写入 blocks，不留下 stuck busy。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-123: OCR 页面失败后继续
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 让第 2 页 OCR 失败而第 3 页成功
  2. 等待任务结束
  3. 查看错误
- Expected observable result: 提示失败页和首个错误，后续成功页可用，用户能单页重试。
- State and persistence check: 索引覆盖数准确，不把失败页算完成。
- Recovery or friction check: 失败不覆盖原生文字或已完成 OCR 结果。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-124: OCR CJK 与英文混排
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: proposed gap
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 对含中文、英文和 Emoji 的扫描页 OCR
  2. 选择中文词
  3. 用全文搜索查英文词
- Expected observable result: 文本层可选择，CJK/英文搜索均能命中或说明识别限制。
- State and persistence check: 刷新后 blocks 文本和页码持久。
- Recovery or friction check: 乱码时显示原图仍可读和重新 OCR 操作。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-125: OCR 公式页
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: proposed gap
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 对含 E=mc²、∑ 和希腊字母的扫描页 OCR
  2. 检查识别文本和页面高亮
  3. 尝试公式→LaTeX
- Expected observable result: 公式识别结果标明近似或不支持，不把错误公式当确定事实。
- State and persistence check: OCR 文本与原图页关联，不污染原 PDF。
- Recovery or friction check: 无法识别时允许用户复制图片区域或跳过。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-126: 创建黄色高亮
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中一段核心结论
  2. 选择黄色高亮
  3. 刷新并回到同页
- Expected observable result: 高亮贴合选区，颜色语义为核心结论，toast/侧栏显示已保存。
- State and persistence check: 批注在刷新、重启和重新打开同一版本后存在。
- Recovery or friction check: 保存失败保留选区并提示重试，不显示假成功。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-127: 创建下划线
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中方法术语
  2. 在样式中选“下划线”
  3. 滚动离开再返回
- Expected observable result: 下划线样式可见且与高亮区分，批注详情正确。
- State and persistence check: 样式和矩形持久化，不改变原文文本。
- Recovery or friction check: 样式保存失败时可重试或撤销局部变更。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-128: 创建删除线
- Priority: P2
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中需要否定的句子
  2. 选择“删除线”并保存
  3. 用批注搜索查找
- Expected observable result: 删除线沿文字中央显示，搜索和侧栏仍能定位。
- State and persistence check: 删除线类型在重启后保持。
- Recovery or friction check: 导出不支持该样式时给出明确限制。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-129: 切换绿色方法与公式
- Priority: P2
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 点击已有高亮
  2. 选择“绿色高亮”
  3. 按颜色筛选批注
- Expected observable result: 颜色修改立即可见，颜色筛选只显示绿色批注。
- State and persistence check: 重启后颜色与语义过滤保持。
- Recovery or friction check: 快速切换颜色只落一次最终值。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-130: 批注内容含 Emoji 与换行
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中一句话
  2. 在“批注内容”输入多行‘待复现 🧪
需要看附录’
  3. 点击“保存批注”
- Expected observable result: 评论显示换行和 Emoji，保存反馈清楚。
- State and persistence check: 刷新、搜索批注和重启后内容一致。
- Recovery or friction check: 保存失败保留 textarea 内容和重试按钮。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-131: 编辑已有批注
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 点击批注文字打开浮窗
  2. 修改“高亮批注内容”
  3. 保存并再次打开
- Expected observable result: 浮窗显示正确页码/引用，编辑保存后列表更新。
- State and persistence check: 内容和颜色在重启后保持。
- Recovery or friction check: 后台版本冲突时提示最新内容并允许核对。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-132: 取消删除批注
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 打开批注浮窗
  2. 点击“删除高亮”
  3. 取消确认
- Expected observable result: 确认说明不可恢复，取消后高亮和评论不变。
- State and persistence check: 刷新后批注仍存在。
- Recovery or friction check: Esc/背景点击不误删。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-133: 确认删除批注
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 再次点击“删除高亮”并确认
  2. 观察 toast 和侧栏数量
  3. 刷新 PDF
- Expected observable result: 高亮、评论和对应条目删除，toast 说明已删除。
- State and persistence check: 重启后批注不复活，其他批注不受影响。
- Recovery or friction check: 删除接口失败时高亮保持并显示错误。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-134: 点击批注跳回原文
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 从侧栏点击一个译文批注
  2. 观察模式、页码和选区
  3. 再点原文批注
- Expected observable result: 按版本和 source_page 正确跳到原文或译文位置，活动面板清楚。
- State and persistence check: 重开论文后位置可再次恢复。
- Recovery or friction check: 旧版本缺失时说明无法定位并提供重新确认附件。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-135: 批注跨刷新持久化
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 创建高亮和评论
  2. 完全刷新应用
  3. 重新打开论文并搜索批注
- Expected observable result: 批注数量、颜色、样式、引用文本和评论均恢复。
- State and persistence check: 数据库和 PDF 版本关系一致，不出现重复高亮。
- Recovery or friction check: 恢复失败时保留原记录并可导出诊断。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-136: 原文与译文批注隔离
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 在原文创建黄色批注
  2. 切换译文并创建蓝色批注
  3. 按版本筛选/跳转
- Expected observable result: 两条批注显示正确版本和 page_map，不串到另一页。
- State and persistence check: 重启后每条批注跟随所属版本。
- Recovery or friction check: 缺少 page_map 时退回页定位并说明低精度。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-137: 导出带批注 PDF
- Priority: P0
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 创建两条不同样式批注
  2. 从“更多工具”点击“导出带批注 PDF…”
  3. 选择保存路径并打开输出
- Expected observable result: 显示保存成功和批注数量，输出 PDF 可打开且带标注。
- State and persistence check: 导出不会改变原 PDF 或数据库批注。
- Recovery or friction check: 保存取消/权限失败给出可行动提示，不删除原注释。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-138: 选区空白与连字符归一化
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中跨行带连字符的英文段落
  2. 点击“复制选段”
  3. 粘贴检查文本
- Expected observable result: 软连字符和换行按规则归一化，句子不被错误拼接。
- State and persistence check: 复制结果不影响保存的 quote 和矩形。
- Recovery or friction check: 无法归一化时保留原文并提示手动复制。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-139: 选区包含特殊符号
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: proposed gap
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选中包含 & < > \" ' / ? # % 和 CJK 的段落
  2. 点击“保存批注”
  3. 搜索并编辑
- Expected observable result: 特殊字符按文本处理，不触发 HTML，批注显示完整。
- State and persistence check: 刷新和重启后文本逐字保持。
- Recovery or friction check: 错误时不丢选区内容，日志不泄漏敏感正文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-140: 超长选区翻译侧栏
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 选择约 1800 字的段落
  2. 点击“在侧栏翻译选段”
  3. 等待并滚动译文
- Expected observable result: 侧栏显示原文和译文，可滚动且不撑破布局，停止按钮可见。
- State and persistence check: 关闭侧栏不写入对话历史，若保存批注则可回看。
- Recovery or friction check: 超出限制给出长度提示并保留原选区。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-141: 无文本层页面的选区行为
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 打开未 OCR 的扫描页
  2. 尝试鼠标框选
  3. 观察工具提示
- Expected observable result: 提示先 OCR 或使用框选模式，不出现不可解释的空工具栏。
- State and persistence check: 未选择文本时不创建空批注。
- Recovery or friction check: 用户可从更多工具进入 OCR，失败可返回阅读。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-142: 关闭阅读器期间 OCR 继续
- Priority: P1
- Category: visual-a11y
- Type: browser automation
- Evidence basis: code-derived
- User context: 阅读扫描件、做高亮批注并导出带批注资料的研究员。
- Preconditions: 准备原生文字 PDF、扫描页、公式页、中文页和旋转/裁剪页面。
- Discoverability & locator check: 使用“更多工具”“强制 OCR 当前页”、选区工具栏 aria-label、颜色/样式按钮和“保存批注”。
- Steps:
  1. 启动后台 OCR
  2. 关闭当前 reader tab
  3. 重新打开论文
- Expected observable result: 任务中心或阅读器显示任务仍在运行，已完成页可见。
- State and persistence check: 重启后任务状态和已完成页准确。
- Recovery or friction check: 若进程退出导致停止，明确标记取消/失败并可重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/DocumentParsing.tsx:67-119; app/src/Reader.tsx:165-172,1856-1877,3131-3234; app/src/PdfPane.tsx:757-758
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-143: 未配置引擎的直达配置
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在未配置模型的库中打开翻译入口
  2. 点击页面上的配置 CTA
  3. 观察设置 tab
- Expected observable result: 直接打开翻译配置页并说明 API Key 与 BabelDOC 是两条能力，用户无需源码秘密。
- State and persistence check: 取消设置不改动论文或任务。
- Recovery or friction check: CTA 失效时记录 P0 可发现性缺陷。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-144: 拒绝含账号密码的 API URL
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在“翻译 API 地址”输入带用户信息的 URL
  2. 点击“保存翻译配置”
  3. 观察 alert
- Expected observable result: 提示地址不能含账号或密码，Key 不回显，保存按钮恢复可用。
- State and persistence check: 旧配置和当前草稿保持，重启不保存非法地址。
- Recovery or friction check: 错误文字说明如何修正 URL，而不是 raw validation。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-145: API Key 留空保留已配置值
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 准备已有 Key 的配置
  2. 修改模型但不填写 API Key
  3. 点击保存
- Expected observable result: 说明留空保留当前 Key，成功保存模型而不清除凭据。
- State and persistence check: 重启后 Key 仍配置但从界面不回显。
- Recovery or friction check: 保存失败保留模型和用户输入，避免覆盖旧配置。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-146: 拉取模型列表
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 填写有效 Base URL 和 Key
  2. 点击“拉取模型列表”
  3. 从模型 ID 下拉建议选择一个
- Expected observable result: 按钮显示 loading，成功后 datalist 有模型，用户仍可手填 ID。
- State and persistence check: 刷新设置后选中的模型保持。
- Recovery or friction check: 401/超时显示错误，输入和 Key 不清空。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-147: API 连接成功反馈
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 填写本地替身 API
  2. 点击“测试 API 连接”
  3. 观察 status
- Expected observable result: 显示连接成功、模型或端点信息，耗时期间有反馈。
- State and persistence check: 未启动翻译任务，不创建论文版本。
- Recovery or friction check: 测试失败后可立即修改地址重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-148: API 认证失败
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: proposed gap
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 输入错误 Key
  2. 点击“测试 API 连接”
  3. 展开错误
- Expected observable result: 显示认证失败和重新配置 Key 的动作，不显示 token 或请求头。
- State and persistence check: 旧的有效配置不会被清空。
- Recovery or friction check: 错误后按钮不 stuck disabled，console 无未处理异常。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-149: BabelDOC 未安装
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 不配置 BabelDOC
  2. 从论文更多操作启动翻译
  3. 打开任务中心
- Expected observable result: 任务失败状态说明引擎未安装/未找到，并给出“检查翻译引擎”直达设置。
- State and persistence check: 原文、笔记和批注保持，无空译文版本。
- Recovery or friction check: 修复路径后可从任务中心重试同一任务。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-150: 保存配置后待重启提示
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 修改需要重启的参数
  2. 点击保存
  3. 观察 pending_restart 和重启按钮
- Expected observable result: 显示配置已保存、何时生效和需先完成的任务，用户可手动重启。
- State and persistence check: 关闭设置后配置草稿不丢，重启后读取新值。
- Recovery or friction check: 重启失败不覆盖旧配置，显示恢复入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-151: 启动全文快速翻译
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 从论文行“更多操作”选择“翻译全文（快速）”
  2. 观察 toast 和工作区 tab
  3. 打开任务中心
- Expected observable result: 出现已开始/排队状态，原文仍可继续阅读，任务可在中心查看。
- State and persistence check: 刷新后任务和论文映射存在。
- Recovery or friction check: 双击或重复点击不创建重复活动任务。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-152: 指定页码范围翻译
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 打开“翻译选项”
  2. 输入‘1-3, 8’
  3. 点击翻译
- Expected observable result: 输入格式被接受，任务显示页码范围，译文覆盖只包含指定页。
- State and persistence check: 重启后任务范围和 translation_coverage 准确。
- Recovery or friction check: 空格和重复页按规则归一化，不重复收费。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-153: 非法页码范围
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 输入‘3-1, x, 999’
  2. 观察校验
  3. 修正为‘1-2’并提交
- Expected observable result: 在提交前指出格式或超范围，修正后可继续。
- State and persistence check: 非法输入不创建任务或译文版本。
- Recovery or friction check: 校验失败保留用户文本并给出示例。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-154: 全文翻译深度思考开关
- Priority: P2
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在翻译菜单勾选深度思考
  2. 启动当前页翻译
  3. 观察任务详情
- Expected observable result: 开关状态和更慢的预期说明可见，任务请求只使用本次选择。
- State and persistence check: 全局默认不被意外改变，任务可审计思考选项。
- Recovery or friction check: 切换或关闭菜单时不重复启动。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-155: 批量翻译确认范围
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 选中三篇论文
  2. 点击“批量翻译”
  3. 在确认中检查队列说明并确认
- Expected observable result: 确认对话框说明后台排队和可取消，成功后汇报加入数量。
- State and persistence check: 刷新后每篇有一个活动任务，不创建重复译文。
- Recovery or friction check: 取消确认不创建任务。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-156: 双击翻译幂等
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: proposed gap
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 快速双击“翻译全文”
  2. 立即打开任务中心
  3. 观察任务数量
- Expected observable result: 按钮禁用或后端去重，只存在一个活动任务，用户看到明确反馈。
- State and persistence check: 重启后不会出现两个相同范围的任务。
- Recovery or friction check: 若产生重复，记录 P0 数据/费用风险。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-157: 任务阶段与进度
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 启动一个长任务
  2. 观察排队、解析、翻译、排版、校验阶段
  3. 在进度中切换论文
- Expected observable result: 状态标签、百分比、阶段和耗时更新，页面不卡死。
- State and persistence check: 切换回来进度和任务映射一致。
- Recovery or friction check: 超过 3 秒无反馈或 progress 倒退时记录 dead-end 风险。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-158: 任务中心空状态
- Priority: P2
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在无任务库打开“任务中心”
  2. 等待加载完成
  3. 关闭再打开
- Expected observable result: 显示暂无翻译任务而不是空白或无限 spinner。
- State and persistence check: 关闭不修改库。
- Recovery or friction check: 列表 API 失败有 alert 和重试路径。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-159: 取消运行中翻译
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 启动翻译并等待进入运行
  2. 点击“停止”
  3. 等待“已停止”
- Expected observable result: 停止按钮进入取消中并最终显示已停止，已完成页保留。
- State and persistence check: 刷新后任务为 cancelled，原文和已完成译文页可读。
- Recovery or friction check: 取消期间禁用重复停止，失败时给出重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-160: 失败任务的人话错误
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 让翻译引擎返回缺少资源错误
  2. 打开任务中心
  3. 阅读人话提示和操作按钮
- Expected observable result: 显示标题、原因、建议动作，原始技术日志折叠可选。
- State and persistence check: 失败任务保留原文和用户笔记，不产生假译文。
- Recovery or friction check: 用户可从动作按钮检查引擎或重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-161: 重试失败任务
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在失败任务点击“重试”
  2. 等待任务结束
  3. 对比任务列表
- Expected observable result: 创建一个新的重试记录并显示当前状态，旧失败记录可审计。
- State and persistence check: 成功译文与当前论文关联，旧错误不覆盖成功状态。
- Recovery or friction check: 重试仍失败时给出新的原因而非静默循环。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-162: 关闭思考快速重试
- Priority: P2
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 失败任务带深度思考选项
  2. 点击“关闭思考快速重试”
  3. 查看新任务详情
- Expected observable result: 新任务明确关闭思考并保留原失败记录。
- State and persistence check: 翻译参数和版本关系可追溯。
- Recovery or friction check: 快速重试按钮只在适用错误出现，避免误导。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-163: 任务技术日志展开
- Priority: P2
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 打开失败任务
  2. 点击“查看原始技术日志”
  3. 收起日志
- Expected observable result: 日志可见但不替代人话错误，不泄漏 API Key 或正文凭据。
- State and persistence check: 展开状态不影响任务操作。
- Recovery or friction check: 日志过长仍可滚动，复制失败不阻塞关闭。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-164: 后台翻译 tab 徽标
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 打开论文 A 后启动翻译
  2. 切到论文库或论文 B
  3. 观察 A 的 tab
- Expected observable result: tab 显示翻译中或百分比，完成后消失并刷新该论文。
- State and persistence check: 切回 A 可看到对照模式入口和最新版本。
- Recovery or friction check: 事件丢失时轮询最终状态并清理过期徽标。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-165: 翻译中关闭论文
- Priority: P0
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 启动翻译
  2. 关闭论文 tab
  3. 在任务中心观察
- Expected observable result: 关闭 tab 不取消后台任务，或明确询问是否取消，用户选择可见。
- State and persistence check: 任务完成后论文重新打开能看到译文，原文位置和草稿保留。
- Recovery or friction check: 若任务必须取消，显示取消结果和已完成页。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-166: 导出译文 PDF
- Priority: P1
- Category: error-recovery
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要配置模型并运行整篇或部分页翻译的研究员。
- Preconditions: 桌面端可打开设置，准备可控的本地模型替身和缺失/失败翻译引擎场景。
- Discoverability & locator check: 使用“设置与状态”“模型与 API（DeepSeek）”“翻译全文”“翻译选项”“任务中心”等可见控件。
- Steps:
  1. 在有译文的论文打开翻译菜单
  2. 点击“导出译文 PDF”
  3. 取消一次保存，再选择路径保存
- Expected observable result: 取消不报失败，成功显示另存路径或下载状态，输出可打开。
- State and persistence check: 导出不修改译文版本或原文。
- Recovery or friction check: 旧客户端不支持时提示升级，不出现 undefined is not a function。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/TranslationSettings.tsx:204-297; app/src/TaskCenter.tsx:112-163; app/src/Reader.tsx:2909-2914,3432-3490; app/src/App.tsx:599-654
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-167: 按当前页提问
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 打开论文并在“论文提问”输入‘本文的主要贡献是什么？’
  2. 点击“发送问题”
  3. 等待流式/完成回答
- Expected observable result: 回答显示在对话区，引用编号可见，按钮在请求期间有进度或停止。
- State and persistence check: 刷新后已保存回答和来源按产品规则恢复，未保存流式半成品不冒充完成。
- Recovery or friction check: 请求失败保留问题文本和可重试入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-168: 上下文预览
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 打开上下文设置
  2. 选择相关页或全文范围
  3. 查看“上下文预览”
- Expected observable result: 预览显示页数、字符数、历史计数和警告，用户能判断将发送什么。
- State and persistence check: 预览不产生对话或收费副作用。
- Recovery or friction check: 索引不全时说明缺页，不静默扩大范围。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-169: 关闭历史后提问
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 在上下文设置关闭包含历史
  2. 发送第二个问题
  3. 检查请求预览和对话
- Expected observable result: 新请求不携带旧历史，界面说明影响。
- State and persistence check: 既有历史仍可查看，关闭选项按产品规则保存。
- Recovery or friction check: 设置切换中不重复请求或卡在旧上下文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-170: 流式回答中停止
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 发送会产生长回答的问题
  2. 点击“停止生成”
  3. 观察消息和按钮
- Expected observable result: 请求结束、停止按钮消失，半成品标为取消或不保存。
- State and persistence check: 刷新后不会出现截断回答被标记为完整。
- Recovery or friction check: 停止请求失败有提示，但仍恢复发送按钮。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-171: 点击引用跳回页
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 在已完成回答中点击引用 [1] 或 p.N
  2. 观察页码和选区
  3. 返回对话
- Expected observable result: 跳转到正确页面/区域和所属版本，对话滚动位置合理。
- State and persistence check: 返回库再打开后来源编号与回答一致。
- Recovery or friction check: 无效引用显示警告而不跳到随机页。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-172: 保存回答到笔记
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 点击回答上的“保存到笔记”
  2. 关闭 reader
  3. 打开编辑资料查看论文笔记
- Expected observable result: toast 说明已保存，笔记包含回答、来源页码和原文依据。
- State and persistence check: 刷新/重启后笔记仍在，不重复追加同一回答。
- Recovery or friction check: 保存冲突保留本机和远端笔记，提供合并/重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-173: 导出回答 Markdown
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 点击“导出回答”
  2. 取消一次保存对话框
  3. 再次选择路径保存并打开文件
- Expected observable result: 取消不报错误，成功文件包含回答、引用和页码链接。
- State and persistence check: 导出不改变对话历史或笔记。
- Recovery or friction check: 写文件失败显示路径/权限建议。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-174: 未配置 API 的空状态
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 在无 API/未登录状态打开 AI 侧栏
  2. 阅读空状态
  3. 点击“前往配置 API / 登录 Codex”
- Expected observable result: 空状态解释需要何种配置并直达正确设置 tab。
- State and persistence check: 取消配置后仍可原文阅读和批注，问题文本不被隐式发送。
- Recovery or friction check: 配置失败返回 AI 侧栏仍可继续使用。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-175: 空白问题阻止提交
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 在“论文提问”输入空格和换行
  2. 观察“发送问题”按钮
  3. 输入真实问题再提交
- Expected observable result: 按钮禁用或提交前提示问题不能为空，不创建空历史。
- State and persistence check: 真实问题提交后文本按规则保留/清空。
- Recovery or friction check: 空白输入不会触发模型请求或 loading。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-176: CJK Emoji 问题
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: proposed gap
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 输入‘🧪 请用中文解释注意力机制的局限？’
  2. 发送
  3. 检查回答和引用
- Expected observable result: Unicode 问题完整显示和发送，错误不会出现乱码。
- State and persistence check: 问题和回答历史重启后保持。
- Recovery or friction check: 服务不支持字符时给出可操作提示，不丢问题文本。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-177: 图表解读能力边界
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 框选一个图表区域
  2. 点击“AI 解读图表”
  3. 观察回答与警告
- Expected observable result: 回答明确依据图表/页面来源，若 OCR 或多模态不可用则说明限制。
- State and persistence check: 不把图表解读结果写入正式笔记，除非用户点击保存。
- Recovery or friction check: 失败时保留框选区域和重试入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-178: 核查原文支持结论
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 选中一个可在原文找到的主张
  2. 点击“核查原文依据”
  3. 观察三态结论
- Expected observable result: 显示支持/部分支持/未提及或矛盾及对应来源。
- State and persistence check: 核查结果可回到原文，不改变原始批注。
- Recovery or friction check: 无依据时明确拒答，不生成伪造引用。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-179: 核查无依据主张
- Priority: P0
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 输入或选中原文没有提到的主张
  2. 执行核查
  3. 检查答案
- Expected observable result: 显示未提及或矛盾，说明无法从论文证明，不伪造页码。
- State and persistence check: 不会自动保存为事实性笔记。
- Recovery or friction check: 模型错误时可查看来源和报告无效引用。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-180: 跨论文比较矩阵
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 在库中选中三篇论文
  2. 打开跨论文分析并选择矩阵
  3. 输入比较指标并提交
- Expected observable result: 显示论文列、指标行、来源和缺失值，加载期间有状态。
- State and persistence check: 关闭/重开可恢复已保存结果或明确结果为临时。
- Recovery or friction check: 一篇论文失败不清空其他列，提供重试。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-181: 整理 Agent 预览与拒绝
- Priority: P1
- Category: core-journey
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要基于论文证据提问、保存回答并批量整理论文的研究员。
- Preconditions: 准备已索引论文、可控模型替身、无 API 配置和长上下文场景。
- Discoverability & locator check: 使用“论文提问”“发送问题”“停止生成”“引用”“保存到笔记”“导出回答”等可见 label。
- Steps:
  1. 选中多篇论文打开库整理 Agent
  2. 等待建议目录/标签预览
  3. 拒绝其中一项并应用其余
- Expected observable result: 每条建议显示理由、影响和可撤回/取消，拒绝项不执行。
- State and persistence check: 应用后目录/标签更新可在重启后验证。
- Recovery or friction check: Agent 失败或部分应用要列出成功/失败项，不静默改库。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/Reader.tsx:2083-2084,2657-2660,3338-3413,3534-3544; app/src/App.tsx:109-113
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-182: 选择云同步服务商
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 打开“云同步”
  2. 在服务商 select 选择 WebDAV、七牛或 OSS
  3. 观察字段变化
- Expected observable result: 服务商切换显示正确字段和说明，不沿用旧凭据到新地址。
- State and persistence check: 保存后重开设置显示非敏感配置和凭据状态。
- Recovery or friction check: 切换失败保留当前已保存配置，用户可重新输入。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-183: WebDAV 凭据遮罩
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 选择 WebDAV
  2. 填写用户名和应用密码
  3. 保存并重新打开设置
- Expected observable result: 密码输入为 password，重开只显示已保存占位符，不回显秘密。
- State and persistence check: 凭据在应用配置而不是论文库同步目录中，重启后按系统密钥能力恢复。
- Recovery or friction check: 密钥服务不可用时说明仅本次会话，不明文落盘。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-184: 测试云同步连接
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 填写本地 WebDAV 替身和同步文件夹
  2. 点击“测试连接”
  3. 观察 status
- Expected observable result: 显示成功或具体认证/地址/权限错误，按钮期间有反馈。
- State and persistence check: 测试不上传论文或改变 outbox。
- Recovery or friction check: 失败后可修正字段重试，输入和错误附近保持。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-185: 同步新增论文往返
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: proposed gap
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 设备 A 添加论文并点击“立即同步”
  2. 在设备 B 拉取
  3. 搜索并打开论文
- Expected observable result: 同步状态、上传/接收数量和索引状态清楚，设备 B 能读 PDF 或提示索引。
- State and persistence check: 重启两台设备后元数据、笔记、批注和译文版本一致。
- Recovery or friction check: 断网时 outbox 保留待重试，不显示已完成假象。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-186: 同步字段冲突选择本地
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 两端修改同一论文标题和笔记
  2. 同步后点击“查看待处理冲突”
  3. 选择“保留本地冲突内容”
- Expected observable result: 对比区分别标注本地/云端，选择后只覆盖冲突字段。
- State and persistence check: 其他未冲突字段合并，重启后本地选择传播到另一端。
- Recovery or friction check: 冲突处理失败保留两端内容和重试入口。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-187: 取消同步并重试
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 启动包含大附件的同步
  2. 点击“取消同步”
  3. 确认状态为已取消后再次同步
- Expected observable result: 取消按钮和状态明确，已上传/已接收对象保持一致性，重试可继续。
- State and persistence check: 重启后 outbox/任务记录仍准确，不重复破坏附件。
- Recovery or friction check: 取消期间禁用危险重复操作并显示可等待状态。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-188: 离线同步错误
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: proposed gap
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 断开网络后点击“立即同步”
  2. 等待失败
  3. 恢复网络后重试
- Expected observable result: 错误说明网络不可达并提供重试，界面不冻结。
- State and persistence check: 本地论文、笔记和 outbox 不丢，成功重试后状态更新。
- Recovery or friction check: 失败日志不含 Key、token 或正文。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-189: 创建完整备份
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 打开“备份与恢复”
  2. 点击“创建完整备份”并选择目录
  3. 等待完成状态
- Expected observable result: 显示备份路径和校验清单，说明数据库、PDF、译文、附件包含范围及密码排除。
- State and persistence check: 备份后原库、文件哈希、笔记和批注不变。
- Recovery or friction check: 磁盘空间不足或取消时显示具体原因，不留下半个可误用备份。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-190: 恢复到新库并重启
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 准备有效备份
  2. 点击“恢复到新库并重启”选择目标
  3. 应用重启后核对论文
- Expected observable result: 明确目标目录和即将重启，完成后从新库启动，原库仍可访问。
- State and persistence check: 论文、目录、标签、笔记、批注、译文和对话均可核对。
- Recovery or friction check: 恢复失败不覆盖原库，显示阶段和重试路径。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-191: 损坏备份文件
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: proposed gap
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 选择缺少校验清单或被截断的备份
  2. 点击恢复
  3. 观察错误
- Expected observable result: 拒绝恢复并说明校验失败/缺少文件，原库保持可启动。
- State and persistence check: 不会创建半恢复库作为默认库。
- Recovery or friction check: 用户可重新选择备份或返回设置。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-192: Zotero 无效目录探测
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 打开“从 Zotero 导入”
  2. 输入不含 zotero.sqlite 的目录
  3. 点击“读取目录”
- Expected observable result: 显示未找到数据目录和修复建议，关闭按钮可用。
- State and persistence check: 不创建论文或迁移快照。
- Recovery or friction check: 可立即换目录重试，不锁住对话框。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-193: Zotero 选择父分类
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 读取 tests/fixtures/zotero fixture
  2. 选择一个父分类
  3. 展开确认子分类包含状态
- Expected observable result: 选择父分类包含子分类，未选时说明导入全部。
- State and persistence check: 导入前库不变化，选择状态在对话中保持。
- Recovery or friction check: 虚拟列表或大量分类滚动不丢选择。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-194: Zotero 复制附件并报告缺失
- Priority: P0
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 勾选复制本地附件并设置外链基础目录
  2. 点击“开始导入”
  3. 查看导入报告和保存完整报告
- Expected observable result: 报告新增、重复、附件、批注、无 PDF、缺失和失败数，缺失项给出路径/原因。
- State and persistence check: 成功附件迁入本地库可独立打开，原 Zotero 数据不被写回。
- Recovery or friction check: 单条损坏或缺失不回滚其他成功条目，可修复后再次迁移补齐。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-195: 平板配对链接和 QR
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 打开“平板伴读”
  2. 复制配对链接并扫码/打开
  3. 在浏览器端访问
- Expected observable result: 链接包含 token 的提示清楚，QR/复制按钮可用，浏览器端显示论文库。
- State and persistence check: 正常重启后 token 仍有效，未点击重置不会失效。
- Recovery or friction check: 复制失败提供手动选择，token 不出现在普通日志或 UI 多余位置。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-196: 浏览器采集启停与轮换连接码
- Priority: P1
- Category: state-persistence
- Type: manual journey
- Evidence basis: code-derived
- User context: 需要跨设备同步、备份恢复、迁移 Zotero 或用平板/浏览器采集论文的用户。
- Preconditions: 桌面端可打开对应设置，准备本地 WebDAV/S3 替身、Zotero fixture、备份目录和局域网浏览器。
- Discoverability & locator check: 使用设置导航中的“云同步”“备份与恢复”“平板伴读”“浏览器采集”，以及 Zotero 对话框的可见 label。
- Steps:
  1. 打开“浏览器采集”
  2. 启用服务并复制插件连接码
  3. 轮换连接码后用旧码尝试连接
- Expected observable result: 启用/停用状态、回环监听和连接码提示清晰，轮换后旧码失效。
- State and persistence check: 重启后按产品规则恢复启用状态和非敏感摘要。
- Recovery or friction check: 服务启动失败显示错误和重试，不让旧连接码继续有效。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/CloudSync.tsx:56-98; app/src/BackupSettings.tsx:4-6; app/src/App.tsx:929-978; app/src/LanPairing.tsx:200-243; app/src/BrowserConnectorSettings.tsx:104-141
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-197: 核心服务断开与恢复
- Priority: P0
- Category: chaos-interruption
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要确认核心流程在服务断开、键盘操作和诊断导出时仍然可信的用户。
- Preconditions: 使用隔离库，能注入 core disconnect/reconnect、网络错误和不可写日志环境。
- Discoverability & locator check: 只使用可见 toast、role=alert/status、Tab、Enter、Esc 和设置中的诊断入口。
- Steps:
  1. 在论文库和 reader 都打开的情况下断开 core
  2. 观察 toast、列表和当前论文
  3. 恢复连接后等待刷新
- Expected observable result: 显示服务已断开且不白屏，恢复后显示服务已恢复并刷新列表/打开 tab。
- State and persistence check: 断开期间不丢已保存论文、笔记、批注和阅读位置。
- Recovery or friction check: 用户可返回库或重试，未完成请求不留下假成功。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:277-315; app/src/SettingsModal.tsx:93-152; app/src/errorHumanizer.ts:1-80
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-198: 核心流程遥测洁净
- Priority: P0
- Category: chaos-interruption
- Type: exploratory
- Evidence basis: proposed gap
- User context: 需要确认核心流程在服务断开、键盘操作和诊断导出时仍然可信的用户。
- Preconditions: 使用隔离库，能注入 core disconnect/reconnect、网络错误和不可写日志环境。
- Discoverability & locator check: 只使用可见 toast、role=alert/status、Tab、Enter、Esc 和设置中的诊断入口。
- Steps:
  1. 执行一次导入、搜索、打开阅读和保存笔记
  2. 同时记录 console.error、unhandledrejection 和 HTTP 状态
  3. 完成后检查是否有未预期 4xx/5xx
- Expected observable result: 核心流程的可见成功与遥测一致，任何错误均有对应可行动 UI。
- State and persistence check: 遥测采集不改变论文或用户输入。
- Recovery or friction check: 发现静默错误时记录触发 case、请求、堆栈和截图，不能以 UI 平静掩盖。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:277-315; app/src/SettingsModal.tsx:93-152; app/src/errorHumanizer.ts:1-80
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-199: 设置模态键盘焦点顺序
- Priority: P1
- Category: chaos-interruption
- Type: exploratory
- Evidence basis: code-derived
- User context: 需要确认核心流程在服务断开、键盘操作和诊断导出时仍然可信的用户。
- Preconditions: 使用隔离库，能注入 core disconnect/reconnect、网络错误和不可写日志环境。
- Discoverability & locator check: 只使用可见 toast、role=alert/status、Tab、Enter、Esc 和设置中的诊断入口。
- Steps:
  1. 打开“设置与状态”
  2. 只用 Tab、Shift+Tab、Enter、Esc 遍历设置导航和关闭按钮
  3. 在 API 输入框中按 Esc
- Expected observable result: 焦点顺序符合视觉顺序，Esc 关闭当前设置而不触发危险动作，关闭后焦点回到入口。
- State and persistence check: 关闭不会修改未保存设置，重开显示原值。
- Recovery or friction check: 若焦点离开模态进入背景，记录 accessibility 缺陷。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:277-315; app/src/SettingsModal.tsx:93-152; app/src/errorHumanizer.ts:1-80
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

### TC-200: 诊断与错误文本不泄漏凭据
- Priority: P0
- Category: chaos-interruption
- Type: exploratory
- Evidence basis: proposed gap
- User context: 需要确认核心流程在服务断开、键盘操作和诊断导出时仍然可信的用户。
- Preconditions: 使用隔离库，能注入 core disconnect/reconnect、网络错误和不可写日志环境。
- Discoverability & locator check: 只使用可见 toast、role=alert/status、Tab、Enter、Esc 和设置中的诊断入口。
- Steps:
  1. 在 API、同步和导入失败场景打开诊断/技术日志
  2. 搜索 Key、Authorization、token、完整 PDF 文本模式
  3. 保存诊断报告
- Expected observable result: 人话错误和导出诊断不含 API Key、同步密码、配对 token 或无关正文。
- State and persistence check: 诊断文件可删除，论文库和配置不被修改。
- Recovery or friction check: 若发现泄漏，立即标记安全/隐私缺陷并保留脱敏 artifact。
- Runtime & layout telemetry: 预期 0 个未捕获 console.error、unhandledrejection 和意外 4xx/5xx。观察即时反馈、请求结束、焦点顺序，以及 100%、125%–150% 缩放和窄视口下无裁剪或重叠 CTA。
- Evidence or source: app/src/App.tsx:277-315; app/src/SettingsModal.tsx:93-152; app/src/errorHumanizer.ts:1-80
- Execution: not executed
- Result or defect: 待现场执行。若失败，按 `ISS-<number>` 记录可复现步骤、实际 UI、遥测证据和 artifact 路径。

## Coverage & Gap Matrix

| Feature/state | TC IDs | Gap or prerequisite |
| --- | --- | --- |
| 冷启动、导入 CTA、导航、主题和布局 | TC-001–TC-015 | 需要空库桌面启动和 100%/150% 视口 |
| 本地 PDF、拖入、重复、损坏文件 | TC-016–TC-025 | 需要合法、0 字节、错误扩展名、Unicode 路径 fixture |
| DOI/arXiv/BibTeX/RIS | TC-026–TC-035 | 需要可控网络响应或本地替身，真实开放下载仍待验证 |
| 搜索、排序、筛选、分页 | TC-036–TC-058 | 需要含 CJK、全文索引、引用量未知和 101+ 条目的库 |
| 元数据、速记、草稿和冲突 | TC-059–TC-065 | 需要第二窗口/并发修改与 localStorage 故障注入 |
| 目录、标签、批量、回收站 | TC-066–TC-088 | 需要父子目录、部分删除失败和确认路径 |
| 重复探测与合并 | TC-089–TC-090 | 需要重复 DOI/标题、不同笔记附件和合并失败注入 |
| Reader、tab、页码、缩放、查找、链接 | TC-091–TC-120 | 需要多页 PDF、译文版本、高 DPI 和窄窗口 |
| OCR、选区、批注、导出 | TC-121–TC-145 | 需要扫描、公式、CJK、旋转/裁剪页和写入失败注入 |
| 翻译设置、任务、取消、重试、导出 | TC-146–TC-170 | 需要模型替身、缺失引擎、长任务和重复点击 |
| AI 问答、证据、矩阵、整理 Agent | TC-171–TC-185 | 需要可控流式模型、无 API、无依据问题和多论文选择 |
| 云同步、备份、Zotero、LAN、浏览器采集 | TC-186–TC-196 | 需要本地传输替身、故障备份、Zotero fixture、浏览器/平板 |
| 断线、遥测、焦点和隐私 | TC-197–TC-200 | 需要 core 断开注入、console/network 记录、键盘遍历和脱敏检查 |

未覆盖或需要后续专项门禁的方向包括真实 Windows 系统密钥环、真实云供应商往返、真实账号登录、断电恢复、100–500MB 扫描 PDF 内存曲线、跨版本旧库升级和模型语义质量。它们已有计划入口，但不能由本文件的未执行状态推断通过。

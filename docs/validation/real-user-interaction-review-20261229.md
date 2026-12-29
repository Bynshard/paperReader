# Moonlight（paperReader）真实用户交互端到端验收评审（`full` / `audit`）

- **评审日期（UTC）：** 2026-12-29（快照 07:33:57Z → 08:20:21Z）
- **评审对象：** `/home/bynshard/paperReader` 当前工作树（不是仅最新 diff）
- **技能：** `/home/bynshard/test-skill` · `real-user-interaction-testing` + `ux-requirements-spec`（未读取 `related-practices.md`）
- **Scope / Action Policy：** `full` / `audit`（只读；未修改任何应用源码、测试、构建配置或技能目录；只写本报告与 `artifacts/validation/real-user-interaction-review-20261229/` 证据）
- **主 surface_profile：** `desktop`（Electron/React + Rust/SQLite core）
- **Audience mode：** `general`（普通科研用户）
- **快照记录：**
  - 开始：`HEAD=64347cd643c69766e8ec224e15b90e32c9379767`，`git status --porcelain` 含 21 个已修改文件与若干未跟踪目录；`git diff | sha256sum = 1eebbca943eb8222f0a34734ba611fa85be138fcac3a80c4afe2ba731d91ed00`（07:33:57Z）。
  - 结束：`HEAD` 不变；`git status --porcelain | sha256sum = 472569e17984c0a54810208e838904c3644a60ae9178ec71aad7e265b84fb480`；`git diff | sha256sum = 1eebbca943eb8222f0a34734ba611fa85be138fcac3a80c4afe2ba731d91ed00`（08:20:21Z）；期间未发现 `app/src`、`app/electron`、`core/src`、`app/tests` 在 07:30Z 后被其他并行进程修改。另有一个并行 agent 在 `artifacts/validation/full-project-review-20261229/` 下留有自身产物；本报告**未把其结论当作证据**，只在本报告明确标注处作为“并行 agent 产物、供复核”提及。
- **评审执行结构：**
  - **Pass A（隔离冷启动）：** 由独立子代理 `pass-a-cold` 执行；它只收到“目标用户、surface_profile、audience_mode、启动命令与任务目标”，未读取任何应用源码/测试/选择器文档，产物在 `passA/`（`payA-result.json`、`payA-observations.md`、33 张截图、`ui-dumps/*.json`）。因此 **Pass A Isolation = `isolated-subagent`**。
  - **Pass B（白盒）：** 4 个只读子代理分别审计 App Core UI、App 功能模块、Electron + Rust core、扩展/Android/脚本/CI/文档；报告在 `passB/{app-core,app-features,electron-core,other-systems}.md`。
  - **Lead 独立复核与真实执行：** 自写两个 Playwright-Electron 脚本（`scripts/lead-e2e.mjs`、`scripts/lead-e2e-focus.mjs`），在全新隔离库/配置下驱动真实 Electron 窗口走连通链路，截图与 JSON 报告存入 `screenshots/lead*/`、`lead-e2e*-report.json`。
  - **重要说明：** 截图里中文字形显示为豆腐块，因为本运行环境未安装 CJK 字体（`fc-list :lang=zh` 为空）；DOM/ARIA/可见文本是完整中文，所有交互断言均读取可见文本/角色/ARIA，不依赖截图像素。此点由 Pass A 与 Lead 分别独立确认，属于**环境限制**，不是本次应用缺陷。
- **契约说明：** 项目根目录 **无 `SPEC.md`、无 `UX-CONTRACT.md`**；3 个 `docs/*_SPEC.md` 为叙述型规范、无 YAML frontmatter，`validate_spec.py` 全部 `BLOCKED`。因此本报告按 `evidence-discovery.md` 的 “Full Cold Acceptance Without SPEC.md” 路径，以 `README.md`、`docs/DESIGN.md`、`docs/VALIDATION.md`、`docs/PRODUCT_READINESS.md`、`docs/LIBRARY_ORGANIZATION.md` 等作为产品意图依据，并在 §3.5 如实记录规范/流程缺口（`SPEC: None`）。

---

## 1. 一屏执行门禁摘要（Executive Gate Summary）

### 结论：`REJECTED`

**核心依据（均为本次真实观察，不是旧报告推断）：**

1. **P0 / Hard Blocker —— 回收站入口在当前工作树中已不可发现，删除论文后无法从任何可见界面恢复。** 当前未提交 diff 从侧边栏删除了 `星标/未读/回收站` 三个导航项（`app/src/App.tsx:782-784`），而快捷筛选 `QUICK_FILTERS` 只补回了星标/未读等、**没有补回收站**（`app/src/Library.tsx:18-25`）。`trashed` 视图只在 `filter.kind === "trash"` 时渲染，但当前代码中已无任何 UI 路径会设置 `{kind:"trash"}`（`app/src/App.tsx:335-342, 782-784, 892`）。Pass A、Lead E2E、Lead Focus 三套独立执行均确认：行菜单/批量栏点击“移到回收站”后论文立即从库中消失，toast 约 3.2s 后消失；侧边栏、筛选胶囊、显示列、导入菜单、6 个设置页签、任务中心、行菜单、搜索 `is:trash`/`is:deleted`/`回收站`、22 站 Tab 遍历均无回收站/恢复入口；重开后已删论文也不可见（数据库仍在，后端 `restore_paper`/`bulk_restore` 完好，`core/src/library.rs:1807-1846`）。对普通用户而言等同于**不可恢复的数据丢失**。
2. **P1 —— 主删除路径没有确认/撤销，键盘 Delete 确认框初始焦点落在危险按钮。** 行菜单（`app/src/PaperMenu.tsx:57`）和批量栏（`app/src/Library.tsx:554`）的“移到回收站”直接调用 `api.trash`/`bulkTrash`，没有确认弹窗；键盘 Delete 才有确认，但 `askConfirm` 未传 `danger:true`（`app/src/PaperTable.tsx:281`），所以初始焦点落在“移到回收站”而非“取消”（实测 `document.activeElement` = 移到回收站）。结合 ISS-1，一次误点即造成用户感知的永久丢失。
3. **P1 —— “参考文献”侧栏在真实论文上提取不到参考文献条目。** 在 `corpus/raw/attn.pdf`（15 页，第 10 页有 `References`）中点击“参考文献”，面板显示“当前 PDF 未识别到参考文献列表”。独立 Node 复现确认原因：`extractPdfReferences` 把 pdf.js 的每个文本 fragment 当作一行，而 pdf.js 将 `[1]` 与条目正文拆成独立 item，`NUMBERED_START` 要求 `[1]` 与正文同一 item，导致 attn.pdf 600 个非空 items 中 **0** 个匹配（hybridflow.pdf 1100 个 items 中也仅 **2** 个）。根因 `app/src/pdfReferences.ts:77-91, 372-420` + `app/src/PdfPane.tsx:1251-1279`。这是本轮 diff 重点涉及的“引用侧栏”签名能力缺陷。
4. **P2 —— 原始 Electron IPC 错误包装文本直接显示给用户。** 新建同名标签时界面 `role=alert` 显示 `Error invoking remote method 'api:call': Error: 已有同名标签`（`app/src/TagManager.tsx:37-45`）；`app/src/errorHumanizer.ts:97-107` 的 `cleanIpcError` 仅被 `BackupSettings.tsx:5` 使用。
5. **P2 —— 删除后已删论文的阅读器标签页仍留在标签栏并可继续交互。** Pass A 步 8 与 Lead Focus F-04c 均观察到；`trash()` 不调用 `removeTabs`（`app/src/App.tsx:699-703`），而 `purge`/`purgeMany` 会调用（`:720, :571`）。
6. **P3 —— 本轮 diff 移除了目录树“全部展开/全部折叠”并改写测试掩盖；默认表格隐藏“一句话速记”列导致普通用户看不到速记入口。** 实测 `全部展开目录/全部折叠目录` 按钮数为 0；`DEFAULT_COLUMN_VISIBILITY.short_note=false`（`app/src/PaperTable.tsx:66`），默认行内没有“添加速记”按钮（只能去“显示列/卡片视图/Inspector”）。

**通过面（真实运行证据）：** 构建/类型检查/单元测试全绿；冷启动引导、导入真实 PDF、重复导入幂等与反馈、坏 PDF 失败反馈、打开阅读器/翻页/返回、搜索与零结果恢复、星标/状态流转、父子目录创建与父目录包含子目录筛选、标签创建/拒绝同名/批量归类与移除、整篇笔记自动保存、关闭重开持久化、设置与任务中心 Esc 关闭、900×680 窄窗口无横向溢出均通过；三套 Electron 会话均 **0 条 `console.error` / 0 条 pageerror**。

### 确定性门禁清单（`ux-acceptance-rubric.md` §1）

| 门禁项 | 结果 | 证据 |
|---|---|---|
| Hard Blocker 1：build/typecheck 失败或 P0 用例失败 | **触发**（P0 `TC-11` 失败） | `logs/app-build.log` exit 0；`lead-e2e-report.json` TC-08/TC-09；`passA-result.json` |
| Hard Blocker 2：静默数据丢失/损坏 | **未直接观察到数据被物理删除**；但回收站不可达导致用户感知的静默丢失（见 ISS-1，同时触发 Hard Blocker 3） | 同上 |
| Hard Blocker 3：核心流程不可发现（需源码/隐藏入口） | **触发**：回收站/恢复流程无任何可见入口 | `passA-result.json` `trashDiscoverable:false`；`lead-e2e-focus-report.json` F-04c/F-05 |
| Hard Blocker 4：死端冻结/崩溃/不可中断 | 未触发（0 pageerror；未见冻结；但 `DocumentParsing` 二次任务卡锁为代码推导风险 P1，见 §2.2） | `lead-e2e-report.json` counts；`passB/app-features.md` F1 |
| Hard Blocker 5：核心路径未捕获错误/流污染 | 未触发（三套 Electron 会话 console.error=0、pageerror=0） | `passA-result.json`；`lead-e2e-report.json`；`lead-e2e-focus-report.json` |
| Hard Blocker 6：SPEC §8 禁用捷径 | 未发现原生 `window.alert/confirm/prompt`；未发现核心路径假持久化；但存在若干空/静默 `catch` 代码风险（见 §2.2） | Pass B 全仓 grep；`passB/app-core.md` §2 |
| 确定性规则 | **REJECTED**：存在 P0 用例失败 + Hard Blocker + 1 个 P0 缺陷卡 | 本报告 §1/§2 |
| Technical DoD | 绿（见 §5.1） | 各日志 |
| P0 通过/总数 | **11/12 executed** | §4.2 |
| 开放 ISS | 7 个 open（P0×1、P1×2、P2×2、P3×2）；0 verified/reopened | §2 |

### 辅助 Health Score（0–100，仅辅助，不覆盖门禁）：**82 / 100**

| 维度 | 权重 | 归因（每个 ISS 仅计入一个主维度） | 维度分 | 加权 |
|---|---:|---|---:|---:|
| Functional & State Integrity | 25% | ISS-1(P0,-30)、ISS-3(P1,-15)、ISS-7(P2,-8) | 47 | 11.75 |
| UX Flow & Draft/Context Preservation | 20% | ISS-6(P3,-3) | 97 | 19.40 |
| Error Recovery & Feedback | 15% | ISS-2(P1,-15)、ISS-4(P2,-8) | 77 | 11.55 |
| Runtime / Stream / Telemetry Cleanliness | 15% | 无开放 ISS（观察 console/page error 均为 0；未执行风险按规则不扣分） | 100 | 15.00 |
| Human Chaos & Concurrency Resilience | 15% | 无已观察开放 ISS（代码推导风险不扣分） | 100 | 15.00 |
| Surface Ergonomics, Zoom/Resize & Accessibility | 10% | ISS-5(P3,-3) | 97 | 9.70 |
| **合计** | **100%** | | | **82.4 → 82** |

### Evidence Block

- **Verdict:** `REJECTED`
- **Mode & Surface:** `Scope: full` | `Action Policy: audit` | `surface_profile: desktop` | `audience_mode: general`
- **Contract & Git State:** `SPEC: None` | `UX-CONTRACT: None` | `Git SHA / dirty state: 64347cd643c69766e8ec224e15b90e32c9379767 + dirty; git diff sha256 1eebbca943eb8222f0a34734ba611fa85be138fcac3a80c4afe2ba731d91ed00 stable 07:33:57Z–08:20:21Z`
- **Pass A Isolation:** `isolated-subagent`
- **Technical DoD Precheck:** `cd app && npm run build -> exit 0 (prepare-ocr + tsc --noEmit + vite build); cd app && npm test -> exit 0 (Vitest 47 files / 482 tests passed; Node 158 passed, 0 failed); cd core && cargo test --offline -> exit 0 (242 passed, 0 failed, 4 ignored); 13 Python/Node script suites -> exit 0 (see logs/)`
- **Live Launch & Target:** `DISPLAY=:188 LD_LIBRARY_PATH="$HOME/.local/lib" MOONLIGHT_LIBRARY=<isolated dir> MOONLIGHT_USER_DATA=<isolated dir> XDG_CONFIG_HOME=<isolated dir> app/node_modules/electron/dist/electron --no-sandbox --disable-gpu --user-data-dir=<isolated profile> /home/bynshard/paperReader/app` (Playwright Electron; OS file dialog mocked only at Electron `dialog.showOpenDialog` boundary)
- **Execution Accounting:** `P0: 11/12 executed` | `P1: 1/8 executed` | `P2/P3: 2/12 executed` | `Fix rounds used: 0`
- **Artifacts:** `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/`（`passA/`、`passB/`、`screenshots/lead/`、`screenshots/lead-focus/`、`lead-e2e-report.json`、`lead-e2e-focus-report.json`、`logs/`、`python-reports/`）

---

## 2. 缺陷卡（`ISS-*`，open）与未执行代码风险

### 2.1 已观察缺陷（`ISS-*`）

### ISS-1: 回收站入口在工作树中丢失，删除论文后无法从可见界面找回/恢复
- **Status:** `open`
- **Severity & Dimension:** `P0` — Functional & State Integrity
- **Taxonomy:** `functional`
- **Hard Blocker:** `yes (Undiscoverable Core Flow / P0 journey fail)`
- **Triggered Case & Location:** `TC-11` — `app/src/App.tsx:782-784`（`navItems` 只剩“全部论文”）、`app/src/Library.tsx:18-25`（`QUICK_FILTERS` 不含回收站）、`app/src/App.tsx:340-342, 892`（`{kind:"trash"}` 只剩类型/标题/`trashed` prop，无任何 setFilter 调用）、`app/src/Library.tsx:366, 544-546`（回收站工具条仅在已进入 trashed 时渲染）；后端恢复能力完好：`core/src/library.rs:1807-1846`、`core/src/main.rs:567-580`
- **Reproduction Steps:**
  1. 全新隔离库冷启动（`MOONLIGHT_LIBRARY`/`MOONLIGHT_USER_DATA` 均为全新目录），导入 `corpus/raw/attn.pdf`。
  2. 点行内“更多操作 Attention Is All You Need”→“移到回收站”，或勾选后点批量栏“移到回收站”。论文立即从列表消失，底部 toast 显示“已移到回收站：Attention Is All You Need”，约 3.2s 后消失（toast 无按钮、不可点击）。
  3. 依次检查：侧边栏（只有 全部论文/目录/标签/任务中心/设置与状态）、快捷筛选胶囊（全部/未读/在读/已读/已有译文/星标）、显示列、导入菜单、6 个设置页签（通用/模型与 API/AI 阅读助手/云同步/备份与恢复/平板伴读）、任务中心、行菜单、22 站 Tab 遍历、Ctrl+Z。
  4. 尝试搜索 `is:trash`、`trashed:true`、`is:deleted`、`deleted:true`、`回收站`；关闭并重开应用。
- **Expected User Experience:** 删除后可见“回收站”入口（侧边栏或筛选/更多菜单），进入后能看见已删论文并使用“恢复论文”/“恢复”恢复；重开后仍可恢复。该能力在 `docs/VALIDATION.md`“论文库与批注验收 #1（回收站恢复）”、`docs/DESIGN.md` 产品范围、`docs/LIBRARY_ORGANIZATION.md` 中明确承诺。
- **Observed Behavior:** 所有可见界面均无“回收站/恢复”入口；搜索 `is:trash` 等返回“没有匹配的论文”；重开后已删论文不出现、无法恢复。Pass A 明确记录 `trashDiscoverable=false`（`passA-result.json`）并给出 22 站 Tab 遍历/6 个设置页签/搜索探测的 `trashHunt` 结果；Lead E2E TC-08c 扫描 `sidebarHasTrash=false`、`trashHitCount=0`、`savedSearchBtns=[]`；Lead Focus F-04c/F-05 同样 `trashUiAffordances=[]`。后端 `restore_paper`/`bulk_restore` 仍存在且 Python 脚本 `scripts/smoke_library.py` 直接调用后端验证过 trash/restore，说明纯粹是 UI 入口回归。
- **Evidence Artifact:** `artifacts/validation/real-user-interaction-review-20261229/passA/passA-result.json`（`trashDiscoverable:false`、`trashHunt`）、`passA/passA-observations.md`、`passA/screenshots/21-delete-menu.png`、`22-delete-toast.png`、`23-after-delete.png`、`25-trash-search-attempt.png`；`screenshots/lead/27-after-delete-3s.png`、`30-no-trash-entry.png`；`lead-e2e-report.json`（TC-08b/TC-08c）；`lead-e2e-focus-report.json`（F-04c/F-05）；`screenshots/lead-focus/06-row-trash.png`、`07-empty-after-delete.png`
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-2: 主删除路径缺少确认/Undo，且键盘 Delete 确认框初始焦点落在危险操作
- **Status:** `open`
- **Severity & Dimension:** `P1` — Error Recovery & Feedback
- **Taxonomy:** `ux-friction`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-13` — `app/src/PaperMenu.tsx:57`（行菜单直接 `onTrash`）、`app/src/Library.tsx:554`（批量栏直接 `onTrashMany`）、`app/src/App.tsx:550-553, 699-703`（无确认直接 `api.trash`/`api.bulkTrash`）、`app/src/PaperTable.tsx:281`（唯一确认入口未传 `danger:true`）、`app/src/ConfirmDialog.tsx:70-76`（非 danger 时焦点落到确认按钮）
- **Reproduction Steps:**
  1. 导入两篇 PDF；勾选其中一篇，点批量栏“移到回收站”：观察是否出现确认弹窗。
  2. 重新导入一篇，点行“更多操作”→“移到回收站”：观察是否出现确认弹窗、是否可撤销。
  3. 勾选一篇，把焦点放到论文增强列表（`role=table`）按 `Delete` 键：观察确认弹窗和 `document.activeElement`；按 Esc 确认论文仍在。
- **Expected User Experience:** 对会移除列表条目的破坏性操作，应以应用内确认框说明影响并在危险操作时默认聚焦“取消”；或立即执行但提供 5–10s Undo（且回收站可见可恢复）。`ConfirmDialog` 本身已有“危险确认聚焦 Cancel”能力。
- **Observed Behavior:** Lead Focus F-04b：批量栏点击后 `alertDialogShown=false`，toast 直接“已移入回收站 1 篇”，论文立即消失；F-04c：行菜单点击后 `alertDialogShown=false`，toast“已移到回收站：Attention Is All You Need”。F-04a：键盘 Delete 确实弹出 `alertdialog`“将《HybridFlow: A Flexible and Efficient RLHF Framework》移入回收站？”，但初始焦点 `{"tag":"BUTTON","text":"移到回收站"}`（危险按钮），不是“取消”。Pass A 步 8 同样记录“NO confirmation dialog appeared (modal dialogs=0)”。
- **Evidence Artifact:** `lead-e2e-focus-report.json`（F-04a/F-04b/F-04c）、`screenshots/lead-focus/04-delete-key.png`、`05-batch-trash.png.png`、`06-row-trash.png`；`passA-result.json` 步 8；`passA/screenshots/21-delete-menu.png`、`22-delete-toast.png`
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-3: “参考文献”侧栏对真实论文提取不到参考文献条目（引用侧栏签名能力退化）
- **Status:** `open`
- **Severity & Dimension:** `P1` — Functional & State Integrity
- **Taxonomy:** `functional`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-14` — `app/src/Reader.tsx:2320-2331`（空结果文案）、`app/src/PdfPane.tsx:1251-1279`（把每个 text fragment 当作独立 line）、`app/src/pdfReferences.ts:77-91`（`NUMBERED_START` 要求 `[n]` 与正文同一 item）、`app/src/pdfReferences.ts:372-420`（`buildRowsFromLines` 不合并同一行 fragments）
- **Reproduction Steps:**
  1. 导入 `corpus/raw/attn.pdf`；打开阅读器；点击工具栏“参考文献”（`aria-label=参考文献`）。
  2. 等待扫描结束，观察面板文案与条目数。
  3. 用独立 Node 脚本读取同一 PDF 的 `page.getTextContent()`，检查 `References` 标题与 `[n]` 条目在 pdf.js items 中的切分方式，并按 `pdfReferences.ts` 的 `NUMBERED_START` 正则模拟匹配（脚本 `scripts/probe_refs.mjs`，日志 `logs/probe-refs-attn.log`、`logs/probe-refs-hybridflow.log`）。
- **Expected User Experience:** 打开 `参考文献` 后能列出该论文的参考文献条目（编号、文本、页码），点击条目可定位并请求元数据；这是 `app/src/Reader.tsx` 中 `FEAT-AI-01` 与本轮 diff 新增引用量/搜索回退/`PdfPane.citationInLink` 的共同入口。
- **Observed Behavior:** 面板显示“当前 PDF 未识别到参考文献列表”，`rowCount=0`；Node 复现：attn.pdf 第 10 页确实存在标题 `References`，但 600 个非空 items 中 `NUMBERED_START` 匹配 **0** 个；`[1]`、`[2]`… 是独立 item（如 `{"p":10,"t":"[1]"}`），正文在后续 item。hybridflow.pdf 同样有标题 `References`（第 15 页），1100 个非空 items 中仅 2 个匹配（多数 `[n]` 与正文被 pdf.js 拆分）。因此 `buildRowsFromLines` 得到 `starts=[]` → `drafts=[]` → `rows=[]`。另：`extractReferences` 的 `try/catch` 把任何异常也静默转为 `[]`（`PdfPane.tsx:1279`），失败原因对用户不可诊断。
- **Evidence Artifact:** `lead-e2e-report.json`（TC-10a `panelText`、`emptyReason`）、`screenshots/lead/09-bibliography-panel.png`、`screenshots/lead-focus/03-citation-text-click.png`、`logs/probe-refs-attn.log`、`logs/probe-refs-hybridflow.log`、`scripts/probe_refs.mjs`
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-4: 原始 Electron IPC 错误包装文本泄露到用户界面
- **Status:** `open`
- **Severity & Dimension:** `P2` — Error Recovery & Feedback
- **Taxonomy:** `telemetry-output`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-09` / `TC-22` — `app/src/TagManager.tsx:37-45`（直接 `setError((e as Error).message)`）、`app/src/TagManager.tsx:75-79`（create 走同一 `run`）、`app/src/errorHumanizer.ts:97-107`（`cleanIpcError` 仅 `BackupSettings.tsx:5` 使用）、`app/electron/preload.cjs:26`（`ipcRenderer.invoke` 原始 rejection 形态）
- **Reproduction Steps:**
  1. 打开标签“管理”，在“新标签名称”输入一个新标签名并点“新建”（成功）。
  2. 再次输入同名标签并点“新建”（或按 Enter）。
  3. 观察弹窗内 `role=alert` 的错误文案。
- **Expected User Experience:** 错误应以用户语言显示“已有同名标签”，不暴露 Electron 内部通道名、`Error invoking remote method` 包装、栈或主机路径（项目自身 `errorHumanizer.ts` 即为此设计）。
- **Observed Behavior:** 第一次创建成功（“标签「tc标签」已创建”）；重复创建被正确拒绝，但 `.error-box`/`role=alert` 文案为 `Error invoking remote method 'api:call': Error: 已有同名标签`（Lead E2E TC-07b `tagText` 原样记录在 `lead-e2e-report.json`）。同类代码路径广泛存在（`App.tsx:449,512,668`、`Library.tsx:410`、`Reader.tsx:2544`、`CloudSync.tsx`、`DuplicateFinder.tsx`、`IdentifierImport.tsx`、`TaskCenter.tsx` 等均直接拼接原始错误）。
- **Evidence Artifact:** `lead-e2e-report.json`（TC-07b `tagText`）、`screenshots/lead/16-tag-manager.png`；`passB/app-core.md` §2.4 D3；`passB/app-features.md` F20
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-5: 本轮 diff 移除目录树“全部展开/全部折叠”，且测试被改写掩盖
- **Status:** `open`
- **Severity & Dimension:** `P3` — Surface Ergonomics, Zoom/Resize & Accessibility
- **Taxonomy:** `surface-ergonomics`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-28` — `app/src/FolderTree.tsx:94`（工具栏 JSX 只剩目录计数，原 `全部展开目录`/`全部折叠目录` 按钮被移除）；`app/tests/citation-folder-interaction-50.test.tsx:80-83,95`（TC-28/29/30/43 从“全部展开/全部折叠”改写为单节点 toggle）；`app/src/styles.css:772-773` 残留死 CSS
- **Reproduction Steps:**
  1. 冷启动或任意库状态，查看左侧“目录”区：只有“目录 · N”与“新建 / 管理”，无全部展开/折叠图标按钮。
  2. 尝试 `getByRole('button',{name:/全部(展开|折叠)目录/})` 计数。
  3. 逐节点点击 chevron 或聚焦 treeitem 后用 `ArrowLeft/ArrowRight` 折叠/展开单个分支。
- **Expected User Experience:** 深层层级目录可一键全部展开/折叠（原功能存在，且 `citation-folder-interaction-50` 测试曾覆盖）。
- **Observed Behavior:** Lead E2E TC-07a `treeActionCount=0`；TC-13 记录 `bulkButtons=0`，而键盘 `ArrowLeft/ArrowRight` 对单节点折叠/展开正常（`childHidden=true`、`childShown=true`）。Pass B 确认测试在 diff 中被改写为只测单节点 toggle（`passB/app-core.md` §3 行 111），导致回归在单测中不可见。
- **Evidence Artifact:** `lead-e2e-report.json`（TC-07a、TC-13）、`screenshots/lead/35-folder-tree-keyboard.png`、`screenshots/lead/15-folder-tree-created.png`；`passB/app-core.md` §3
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-6: 默认表格隐藏“一句话速记”列，普通用户在默认视图找不到速记入口
- **Status:** `open`
- **Severity & Dimension:** `P3` — UX Flow & Draft/Context Preservation
- **Taxonomy:** `orientation-focus`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-29` — `app/src/PaperTable.tsx:66`（`DEFAULT_COLUMN_VISIBILITY = { venue:false, tags:false, short_note:false, categories:false }`）、`app/src/Library.tsx:111-115`（仅“阅读与速记”预设打开 `short_note`）、`app/src/Library.tsx:374, 399-407`（入口藏在“显示列”菜单）、`app/src/Inspector.tsx:361`（另一入口在快速预览/编辑资料）；文档声称 `docs/LIBRARY_ORGANIZATION.md:9`“逐篇点击‘速记’可编辑……速记直接显示在列表”
- **Reproduction Steps:**
  1. 导入两篇 PDF，保持默认“表格”视图（未改过显示列/localStorage）。
  2. 观察每行操作/单元格：只有选择/星标、标题、年份、引用量、阅读状态、操作 6 列；没有“速记”按钮或“＋ 添加速记”。
  3. 查看“显示列”菜单才可勾选“一句话速记”或选择“阅读与速记”预设；或在卡片视图/行菜单“快速预览”的 Inspector 里有“一句话速记”字段。
- **Expected User Experience:** 按 `audience_mode=general`，普通用户应在默认库视图直接看到可发现的速记入口（或至少默认表格有清晰提示），否则“速记”这一 `docs/LIBRARY_ORGANIZATION.md` 主推功能对默认用户不可发现。
- **Observed Behavior:** Lead Focus F-01 记录默认行 `cells` 仅 6 个（select/title/year/citations/status/actions）、`buttons` 中无“速记/添加速记”（7 个按钮均不含）；尝试按 `role=button name=/添加速记/` 5s 超时；Pass A 全程也未发现/使用速记入口。代码注释说明这是 Batch G5 有意的紧凑默认（`PaperTable.tsx:60-66`），但与文档“速记直接显示在列表”冲突，且没有可见提示引导用户打开“显示列”。
- **Evidence Artifact:** `lead-e2e-focus-report.json`（F-01 `rowInfo.cells/buttons`、`clickError`）、`screenshots/lead-focus/01-short-note.png`；`screenshots/lead/22-removed-row.png`；`lead-e2e-report.json`（TC-06b 失败记录）；`passB/app-core.md` §1/§4
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

### ISS-7: 已移入回收站的论文仍在阅读器标签页中保留并可继续操作
- **Status:** `open`
- **Severity & Dimension:** `P2` — Functional & State Integrity
- **Taxonomy:** `state-durability`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-11` — `app/src/App.tsx:699-703`（`trash()` 只 `api.trash` + toast + `reload`，不 `removeTabs`）、`app/src/App.tsx:550-553`（`trashMany` 同样不 `removeTabs`）；对比 `purge`/`purgeMany` 会 `removeTabs`（`app/src/App.tsx:720, 571`）
- **Reproduction Steps:**
  1. 导入 `attn.pdf`，点击“阅读 Attention Is All You Need”打开阅读器标签页，再“返回论文库”。
  2. 在库中对该论文执行“移到回收站”。
  3. 观察顶部标签栏：`Attention Is All You Need` 标签仍在；可切换回该标签继续看到 PDF/笔记；库计数为 0、行列表为空。
- **Expected User Experience:** 已删除/回收站中的论文不应继续以“正常打开”状态出现在阅读器标签栏，或至少关闭/标记其标签；避免用户对已删记录继续写批注/笔记而产生状态不一致。
- **Observed Behavior:** Pass A 步 8 记录“After deletion, the deleted paper remains open in a reader tab in the tab strip until closed/relaunch”；Lead Focus F-04c 删除后 `bodyTail` 仍包含 `Attention Is All You Need\n论文库\n0` 的标签条（`remainingAttRows=0` 但标签仍在）；`screenshots/lead-focus/07-empty-after-delete.png` 可见标签条上仍显示该论文。
- **Evidence Artifact:** `passA-result.json` 步 8 issues；`passA/screenshots/23-after-delete.png`；`lead-e2e-focus-report.json`（F-04c `bodyTail`）；`screenshots/lead-focus/07-empty-after-delete.png`
- **Fix & Rerun Verification (`fix-and-rerun` only):** N/A (audit mode)

---

### 2.2 未执行的 Code-Derived Risks（静态代码推导，**不是**已观察缺陷，不进入 `ISS-*`、不扣 Health Score）

| # | 风险 | 证据 `file:line` | 潜在用户影响 | 建议验证 |
|---|---|---|---|---|
| R-01 | 第二次背景解析/OCR 会替换 job 对象但 `DocumentParsing` 不再订阅，UI 永久卡在“正在 OCR…/解析中”且“停止解析”无法清除 | `app/src/DocumentParsing.tsx:44-83`、`app/src/backgroundParsing.ts:150-161` | 普通用户在同一 Reader 连续两次解析/OCR 后卡死，只能重开 | 真 Electron：同一篇先 OCR/解析一页再触发全篇或再次解析当前页，观察按钮/停止 |
| R-02 | OCR 全局单例使并行 OCR（两个标签页或全篇解析中“强制 OCR 当前页”）失败每页 | `app/src/ocr.ts:3-6`、`app/src/backgroundParsing.ts:185-213` | 多标签并发 OCR 报多页失败 | 双标签/双触发 OCR 真运行 |
| R-03 | `dialog:import-paths` 仅按 `.pdf` 后缀过滤渲染层传入的任意路径，sidecar 读取任意可读 PDF；非用户拖放来源 | `app/electron/main.cjs:737-743`、`app/electron/preload.cjs:28`、`app/electron/import-batches.cjs:9-11`、`core/src/library.rs:1130-1144` | XSS/被攻破 renderer 可复制任意可读 PDF 进库（隐私边界） | `window.moonlight.importPaths(['/abs/arbitrary.pdf'])` 真 Electron 测试；应要求 picker/拖放来源 |
| R-04 | BabelDOC/rclone 子进程继承 sidecar 环境中的 `MOONLIGHT_UPSTREAM_KEY`/`MOONLIGHT_SERVE_TOKEN`，BabelDOC argv 带本地网关 token；Codex 仅清 upstream 不清 serve token | `core/src/engine.rs:1655-1668,1740`、`core/src/sync_transport.rs:54-80`、`app/electron/main.cjs:236-244`、`app/electron/codex-client.cjs:29-31` | 本地同用户进程/子进程可读密钥、网关 token；违反“密钥不进 argv/日志”边界 | 安装假 approved `babeldoc` 打印 env/argv；观察 `MOONLIGHT_*` |
| R-05 | `purge` 在持有全局 `conn` 锁时递归删文件；sync pull 在 `conn` 写事务内复制完整 PDF；Zotero commit 仍在写锁内 hash/copy 大文件 | `core/src/library.rs:1874-1924`、`core/src/sync.rs:500-535`、`core/src/zotero_local.rs:484-537,613-627` | 删除大附件/同步/迁移 Zotero 时全界面 RPC 卡顿；BUG-02 修复不彻底 | 大文件 purge/sync/Zotero 并发调用 `get_paper`/`add_annotation` 测延迟 |
| R-06 | 仅 `api:call` 校验 sender/frame；20+ 其他 `ipcMain.handle` 无 sender 校验；LAN allowlist 包含付费 LLM/写操作（`claim_verify`、`synthesis_matrix`、`organize_plan`、`resolve_reference`、`save_paper`、`update_paper`、`trash_paper` 等），`app_info` 返回 host library 绝对路径，`lan:info` 返回含 token 的 URL（与注释相反） | `app/electron/main.cjs:688-693, 877-890`、`core/src/main.rs:102-152, 511-517`、`app/electron/lan-service.cjs:52-77` | 被配对平板可触发付费调用/改数据；渲染层 XSS 可越权调用全部桥 API；主机路径/配对 token 暴露 | 逐通道 sender 测试；LAN 调用 `app_info`/`claim_verify`/`save_paper` |
| R-07 | 参考文献/引用解析异步无请求 token：快速连续点 `[5]`→`[12]` 或双击“参考文献”，慢扫描会覆盖新选择；`resolveBibliographyMetadata` 无 per-row 序号 | `app/src/Reader.tsx:2260-2332, 2372-2399, 2228-2247` | 引用侧栏显示错条目/旧元数据覆盖新成功；双击重复扫描整本 PDF | 真 Electron 快速连续点两个引用并注入慢网络 |
| R-08 | `PdfPane.citationInLink` 仅在 span 与 link 重叠面积 ≥ span 面积 20% 时识别；长 span 只覆盖 `[5]` 时漏判；整行 span 时取最左引用而非当前 link 下引用；内部链接 tooltip 仍写“预览并跳转到文中位置” | `app/src/PdfPane.tsx:570-585, 774-779, 1058-1067` | 点击原生 PDF 引用链接落回位置预览或打开错误引用；tooltip 误导 | 用真实带 Link 注释的引用 PDF 测多 span/长 span |
| R-09 | `autoTagPaper`/`autoTagMany` 无同步 in-flight 锁，快速双击可重复发起付费 `ai_tag_paper`；`TaskCenter` 重试付费翻译无确认；`LanPairing`/`BrowserConnector` 重置 token 无确认 | `app/src/App.tsx:625-652`、`app/src/Library.tsx:552`、`app/src/TaskCenter.tsx:93-101,146-150`、`app/src/LanPairing.tsx:202-204`、`app/src/BrowserConnectorSettings.tsx:137-139` | 重复扣费/重复请求；配对设备突然全部失效无预警 | 快速双击 AI 打标签；mock 计费统计；任务重试/令牌轮换确认弹窗 |
| R-10 | `refresh_metadata` 解析 Crossref citation_count 但 `apply()` 不持久化 citation_count/source/url；只有 `resolve_reference` 返回；`tag_create` 用 NOCASE 查重但 `set_tags`/`save_paper` 用大小写敏感查重；Web 导入 `import_pdf_with_metadata` 的 paper 插入不在版本/索引事务内 | `core/src/pdfmeta.rs:625-637,668-695,933-1011`、`core/src/organization.rs:124-132`、`core/src/library.rs:1969,1749,2816-2825,3018-3031` | “自动补全资料”仍无引用量（与点击引用时不一致）；可产生 `ML`/`ml` 重复标签；崩溃留下无版本 paper | mock Crossref/S2 测 refresh_metadata/resolve_reference 字段；大小写变体标签 |
| R-11 | 标签/目录重命名 Enter 处理缺少 `!event.isComposing`（新建标签、目录改名、标签改名）；TagManager 初始焦点落在“全部删除”危险按钮 | `app/src/TagManager.tsx:85-86,90`、`app/src/FolderTree.tsx:118`、`app/src/TaxonomyList.tsx:71`、`app/src/ModalBackdrop.tsx:31-36` | 中文输入法候选确认 Enter 提前创建/改名半截标签；打开标签管理后键盘 Enter 落在危险操作 | IME 合成事件；打开模态测 activeElement |
| R-12 | `CloudSync` “测试连接”成功后仍渲染报告模板，输出 `收到 次变更，本次上传 项记录、 个变化文件。`（核心只返回 `{read_write_verified:true}`），并在远端创建/删除 `checks/` 目录 | `app/src/CloudSync.tsx:85-86`、`core/src/sync.rs:158-170` | 用户看到空白数值的假报告；远端出现未告知的 checks 目录 | 本地 WebDAV/Moto 测连接并看 UI/远端对象 |
| R-13 | `SavedSearchEditor.tsx`、`DuplicatesManager.tsx` 无任何生产挂载，且调用不存在的 `saveSearch`/`findDuplicates`/`mergeDuplicateRecords`；仅被测试 mock | `app/src/SavedSearchEditor.tsx:44-203`、`app/src/DuplicatesManager.tsx:54-246`、`app/tests/LibrarySearchMerge.test.tsx:3-12` | 死功能/假覆盖（单测绿但用户无法触达；若未来挂载必抛“当前客户端不支持…”） | 全仓 grep 无引用已确认；建议移除或接线 |
| R-14 | PDF 导出路径 containment 仅 lexical 解析，未 `realpath`；符号链接可绕过并覆盖库内 PDF（`dialog:save-text` 已用 realpath 防护） | `app/electron/pdf-export.cjs:41-50,122-127,158-166` vs `app/electron/main.cjs:844-857` | 用户选到指向库内 PDF 的符号链接保存路径时可能覆盖原 PDF，违反“原文永不就地覆盖” | 创建 symlink 保存路径测 `pdf:export`/`pdf:exportAnnotated` |
| R-15 | Identifier 导入的 Electron 路径注入 Chromium/direct fetch，绕过 `publicHttpsFetch` 的 DNS lookup 私网过滤（DNS rebinding 风险） | `app/electron/main.cjs:547,760`、`app/electron/import-identifier.cjs:154-167,179-196`、`app/electron/identifier-proxy.cjs:202-261` | 恶意主机名/重定向可访问 127.0.0.1 或云 metadata 的 HTTPS 服务（仅 https:443 限制） | 本地 HTTPS + 自定义 DNS 解析到 127.0.0.1 测试 |
| R-16 | 其他静默/吞错：`sync-settings.cjs:20-22` auto-sync `catch {}`；`App.tsx:244-252` reload 刷新 Inspector 空 catch 且无序号；`backfillMetadata` 闭包捕获初始 `reload`/`inspect`；`merge_papers` 对 FTS update `let _`；`cleanup_run_dir` 忽略 remove 失败；`Reader.test` 快速连点无竞态测试 | `app/electron/sync-settings.cjs:20-22`、`app/src/App.tsx:244-252, 466-498`、`core/src/organization.rs:433`、`core/src/engine.rs:1617-1620`、`app/src/Reader.tsx:2223-2226` | 后台自动同步失败完全无提示；详情面板可能显示已删/旧数据；FTS/临时目录泄漏 | 注入 IPC/网络失败；检查 console/UI/磁盘 |
| R-17 | 新标签创建/移除归类/重命名等新路径测试覆盖不足：`TagManager.test` 未 mock `tagCreate`；`OrganizePapers` `initialMode="remove"` 无 App 级测试；FolderTree 批量按钮测试被改写；PdfPane 新 citation 测试只覆盖 100% 重合单 span；Reader citation 测试直接调用 mock `onTextReference` | `app/tests/TagManager.test.tsx:4`、`app/tests/Library.test.tsx:41`、`app/tests/citation-folder-interaction-50.test.tsx:80-83,95`、`app/tests/PdfPane.test.tsx:347-360`、`app/tests/Reader.test.tsx:72-91` | 回归可在单测全绿下进入工作树（本次回收站缺失即为例证） | 增加 App 级入口/回收站/快捷键/IME/竞态用例 |
| R-18 | 阅读进度回库刷新时序：Pass A 观察到从阅读器返回后行仍显示“未读/无 p.2/15”，后续搜索触发刷新后才显示；Lead 截图 10-back-library 显示 p.2/15，无法稳定复现 | `app/src/App.tsx:235-253, 420-464`；Pass A `readingProgressRefreshLagNote` | 阅读进度/状态短时滞后，用户可能误以为未保存 | 用固定延时/网络节流复现，检查 `set_reading_position` 后 query 失效时机 |
| R-19 | `Reader.tsx` 新增 `metadata.citation_url` 作为外部 `<a href>` 未做 scheme 校验（与 `MarkdownAnswer` 的 `safeUrl` 不同）；来源为后端/DB 持久字段 | `app/src/Reader.tsx:2548`、`app/src/MarkdownAnswer.tsx:9-12` | 旧数据/导入数据若含 `javascript:` 可在渲染层被触发（需数据污染路径） | 导入/构造含 `javascript:` 的 `citation_url` 测渲染/点击 |
| R-20 | Pass B 观测到的 `CloudSync` 测试连接创建远端 `checks/`、BabelDOC 路径输入框可编辑但非 picker 路径必拒绝、`Glossary` 空保存无确认、`DuplicateFinder` 无确认/重试、`theme.ts` 调用不存在的 `setNativeTheme` 等 | `app/src/TranslationSettings.tsx:232-233`、`app/electron/main.cjs:698-701`、`app/src/GlossaryEditor.tsx:227-253`、`app/src/DuplicateFinder.tsx:76-86,149-160,194`、`app/src/theme.ts:120-123`、`app/src/preload.cjs` | 设置/恢复/清理路径的 UX 摩擦与死代码 | 对应真运行或删除死代码 |

---

## 3. 签名功能清单、代码审计与外部证据

### 3.1 Core + Signature Feature Inventory（`file:line` + Pass A / Lead 可发现性）

| 功能 | 实现锚点 | 可见入口/操作性 | Pass A / Lead 可发现性 | 本次结果 |
|---|---|---|---|---|
| 论文库表格/卡片、搜索、快捷筛选 | `app/src/Library.tsx:18-25,345-425,468-539`；`app/src/PaperTable.tsx:315-349` | 搜索框 `论文搜索`（placeholder 提到 `tag:/is:`）、排序、快捷筛选胶囊、视图/列切换 | 可见；`X` 清除按钮为图标但有 `aria-label=清除搜索` | TC-06/07 passed |
| 分层目录、父包含子、拖放、右键菜单 | `app/src/App.tsx:813-816`；`app/src/FolderTree.tsx:12-132`；`core/src/search.rs:522` | 侧栏目录 tree（默认 5 个目录）、chevron、右键、拖论文/目录 | 可见；键盘 `Enter/Space/Arrow*` 可用；**批量展开/折叠按钮被 diff 移除** | TC-08 passed；ISS-5 |
| 目录管理（新建/编辑/移动/合并/删除） | `app/src/FolderManager.tsx:76-107`；`app/src/App.tsx:814,920` | `目录 → 新建 / 管理` 模态 | 可见 | TC-08 passed |
| 标签管理（新建/改名/改色/删除/全部删除） | `app/src/TagManager.tsx:11-121`；`api.ts:385`；`main.cjs:60`；`core/src/main.rs:598`；`organization.rs:124-132` | 侧栏 `标签 → 管理`；新输入框“新建标签…”+“新建” | 输入框可见但无 `.tag-create` CSS；初始焦点落在“全部删除”（静态） | TC-09 passed（功能）；ISS-4；R-11 |
| 批量归类/移除分类标签 | `app/src/App.tsx:877-878,922`；`app/src/Library.tsx:548-556`；`app/src/OrganizePapers.tsx:9-90` | 选中后批量栏 `分类 / 标签`、`移除分类 / 标签`；模态 `添加归类/移除归类` | 可见；移除模式 `<select>` 仍 `aria-label=添加到目录` | TC-09 passed；R-17 |
| 一句话速记（≤300、乐观锁） | `app/src/Library.tsx:202-236,332-343`；`app/src/PaperTable.tsx:165-167,187`；`app/src/Inspector.tsx:361` | 默认表格列隐藏；需“显示列”开启/卡片视图/Inspector | **默认不可发现** | ISS-6；F-01 失败 |
| Inspector 详情编辑/自动保存/冲突 | `app/src/Inspector.tsx:78-404`；`app/src/App.tsx:452-464,897-900` | 单击行/标题打开右侧详情；`App.reload` 新增刷新（`App.tsx:244-252`） | 可见 | 未在本次真运行中逐字段编辑；代码/单测覆盖 |
| 阅读器（原文/对照/译文、缩放/旋转/适宽/禅模式/抓手） | `app/src/Reader.tsx:2990-3215`；`app/src/PdfPane.tsx`；`app/src/ShortcutsModal.tsx:14-41` | 顶栏按钮 + `Ctrl+F/?/W/R/H/F/Space/Ctrl+W/Ctrl+Tab` | 可见；部分快捷键只在 `?`/代码中 | TC-05 passed（原文/翻页/返回）；译文/对照未执行 |
| 划词工具栏（高亮/批注/翻译/解释/核查/提问） | `app/src/Reader.tsx:3200-3315,2624-2675,2830-2890` | 选中 PDF 文字后浮层；侧栏 `选段翻译` | 选中后可见；无 CJK 字体但英文 PDF 可选 | TC-18 not executed |
| 文内查找 | `app/src/FindBar.tsx:19-124`；`app/src/Reader.tsx:3131-3145` | `Ctrl/Cmd+F` 或图标；输入 `文内查找关键词` | 图标/快捷键可见 | not executed |
| 目录大纲/缩略图/图表/批注导航 | `app/src/ReaderNav.tsx:32-235`；`app/src/Reader.tsx:3000,3161` | 顶栏 `目录与页面导航` 图标打开 tabs | 图标无文字，较隐蔽 | not executed |
| 参考文献侧栏 + 文内引用链接 | `app/src/Reader.tsx:2212-2560,3105,3183`；`app/src/PdfPane.tsx:414-470,570-585,774-779,1058-1067`；`app/src/pdfReferences.ts` | 顶栏 `参考文献` 图标；点 `[N]` 文本或原生 Link 注释 | 图标 + 需点引用；**真实 PDF 提取为空** | TC-14 failed（ISS-3）；TC-15/16 not executed |
| 引用量显示/刷新/排序 | `app/src/Library.tsx:177-201,520,576`；`app/src/PaperTable.tsx:182-185`；`core/src/citations.rs:53-86` | 引用量列+刷新图标；批量 `⋯ 更多 → 更新引用量`；排序 | 可见（列刷新图标）；批量在溢出菜单 | 未联网刷新（网络/API 风险）；`resolve_reference` 新计数代码已审 |
| 自动补全元数据（DOI/arXiv/Crossref/S2 标题搜索） | `app/src/Inspector.tsx:271-299,355`；`core/src/pdfmeta.rs:656-733,768-815,933-1018` | Inspector/Editor `自动补全资料` | 可见 | 未联网真跑；R-10 代码风险 |
| Zotero 导入 | `app/src/App.tsx:743-771,937-990`；`core/src/zotero_local.rs` | 导入菜单 `从 Zotero 导入` + 迁移报告 | 可见 | GUI 未执行（Python 12 测试通过） |
| BibTeX/RIS 导入导出/复制引文 | `app/src/App.tsx:263-282,728-741`；`app/src/PaperMenu.tsx:50-55` | 导入菜单 `.bib/.ris`；行菜单导出/复制 | 可见于菜单 | not executed |
| 设置/任务中心/云同步/备份/去重 | `app/src/SettingsModal.tsx:93-160`；`app/src/TaskCenter.tsx:111-165`；`app/src/CloudSync.tsx`；`app/src/BackupSettings.tsx`；`app/src/DuplicateFinder.tsx` | 侧栏底部 `任务中心`/`设置与状态`；设置 6 页签 | 可见 | TC-17 passed；备份/云同步/去重 GUI 未执行 |
| AI 助手（对话/导读/解释/综合矩阵/整理 Agent） | `app/src/Reader.tsx:2700-2745,3480-3600`；`app/src/SynthesisModal.tsx`；`app/src/LibraryAgentModal.tsx` | 侧栏 `阅读助手`/`笔记`；批量 `⋯ 更多` 下跨论文提问/对比/Agent | 可见但多藏在溢出菜单；需 API/Codex | TC-20 相关未执行（无真实 Key/Codex） |
| 键盘速查 `?` | `app/src/App.tsx:344-355,915`；`app/src/ShortcutsModal.tsx:14-41` | Reader 有可见键盘按钮；Library 仅在空库 onboarding 有提示 | Library 非空态隐蔽 | 未单独执行（`?` 代码审） |
| 死功能：Saved searches / DuplicatesManager | `SavedSearchEditor.tsx:44-203`；`DuplicatesManager.tsx:54-246`；`app/tests/LibrarySearchMerge.test.tsx:3-12` | 无生产挂载；API 不存在 | 不可达 | R-13 |

### 3.2 四类白盒反模式扫描命中（Pass B + 本次观察；区分 observed / code-derived）

| 反模式类别 | 命中（`file:line` + 摘要） | 本次性质 |
|---|---|---|
| 1. 吞错 / 卡锁 | `App.tsx:244-252` reload 详情刷新空 catch；`sync-settings.cjs:20-22` 自动同步空 catch；`DocumentParsing.tsx:44-83` + `backgroundParsing.ts:150-161` 第二次解析卡锁；`ocr.ts:3-6` 并发 OCR 拒绝；`Reader.tsx:2223-2226` 参考文献错误→`[]`；`PdfPane.tsx:1279` 解析异常→`[]` | 除 ISS-4 外均未运行时触发，列 R-01/02/16/17 |
| 2. 假持久化 / 死按钮 | `SavedSearchEditor.tsx:44-203`、`DuplicatesManager.tsx:54-246` 无挂载且 API 不存在；`theme.ts:120-123` 调用 preload 未暴露的 `setNativeTheme`；无硬编码生产 mock 数据/TODO stub；核心持久化真实验证通过（TC-12） | 静态确认（R-13/R-20）；核心链路未发现假持久化 |
| 3. 竞态 / 并发 | `Reader.tsx:2260-2332,2372-2399` 引用面板无请求 token；`Reader.tsx:2228-2247` 元数据无 per-row guard；`PdfPane.tsx:570-585` citationInLink 20% 阈值/最左匹配；`App.tsx:625-652` AI 打标签无 in-flight 锁；`core/src/library.rs:1874-1924`、`core/src/sync.rs:500-535` 持锁做文件 IO；`core/src/organization.rs:124-132` check-then-insert 非事务 | 均静态/未运行时复现（R-05/07/08/09）；本次真实运行未观察到控制台/崩溃竞态；双击新建标签（Lead TC-15）未产生重复/崩溃 |
| 4. 破坏性操作 / 原始错误/结构泄露 | 已验证：行菜单/批量删除无确认（ISS-2）；回收站不可达（ISS-1）；原始 IPC 错误进 UI（ISS-4）；已删论文标签仍开（ISS-7）。静态：`main.cjs:877-890` token URL；`core/src/main.rs:511-517` LAN app_info 主机路径；`engine.rs:1655-1668` argv token；`pdf-export.cjs:41-50` 符号链接 containment；`TaskCenter` BabelDOC 日志尾部展示 | 无原生 `window.alert/confirm/prompt`；无核心路径假持久化；但安全边界与导出/凭据风险见 §2.2 |

### 3.3 当前未提交改动逐项回归审计（工作树 vs HEAD `64347cd`）

| 改动 | 结论 | 风险/证据 | `file:line` |
|---|---|---|---|
| 侧边栏移除 星标/未读/回收站 | **P0 回归**：星标/未读由快捷筛选胶囊覆盖；回收站无替代入口 | ISS-1；`App.test.tsx:77-81` 只改用胶囊，无测试断言侧边栏回收站 | `App.tsx:782-784`；`Library.tsx:18-25`；`App.tsx:340-342,892` |
| `OrganizePapers` 增加 `initialMode` + 批量栏“移除分类 / 标签” | 功能正常（TC-09）；移除模式 select aria 仍叫“添加到目录”；无成功 toast | 静态小问题 | `OrganizePapers.tsx:9-10,52`；`Library.tsx:551`；`App.tsx:878,922` |
| `TagManager` 新建标签 + `tag_create` 白名单/dispatch/impl | 端到端接线正确（TC-09/TC-22 实测）：1–100 字、NOCASE 查重、IPC/核心方法齐全；`TagManager.test` 未 mock `tagCreate` | 无原生 `isComposing`；初始焦点危险；重复错误显示原始 IPC 包装（ISS-4） | `TagManager.tsx:75-79,90`；`api.ts:385`；`main.cjs:60`；`core/src/main.rs:598`；`organization.rs:124-132` |
| `PdfPane` 新增 `citationInLink` + `resolveDest` 提前转 `onTextReference` | 单元测试覆盖 100% 重合单 span；真实 PDF 参考文献列表为空使 `onTextReference` fallback 仍可能工作但无法验证；query 重叠阈值/最左引用/重复 mouseup+click 风险 | 需多 span/真实 link 运行时 | `PdfPane.tsx:570-585,774-779,1061-1067` |
| `Reader` 新增引用量/摘要翻译/失败后学术搜索链接 | 代码路径完整（`resolveBibliographyMetadata`、`bibliographySearchLinks`），但真实论文空白列表导致无行可点；外部链接走 `main.cjs:618-621` 的 http(s) `shell.openExternal` 放行 | 无网络/无参考文献行，未真跑成功/失败分支 | `Reader.tsx:394-404,2523-2560`；`core/src/pdfmeta.rs:656-733,826-906` |
| `core/src/pdfmeta.rs` Crossref citation_count + Semantic Scholar 标题兜底 | 解析逻辑/单测通过；但 `refresh_metadata` 的 `apply()` 不写 citation 字段，`resolve_reference` 才返回；S2 DOI/arXiv URL 编码仅单测；`local_reference` 只读已存字段 | 代码风险 R-10 | `core/src/pdfmeta.rs:622-637,656-733,768-815,826-906,933-1011` |
| `FolderTree` 移除“全部展开/折叠”、计数改为“目录 · N”、工具栏 sticky | 单节点 chevron/键盘折叠正常（TC-13）；批量按钮消失且有测试改写 | ISS-5 | `FolderTree.tsx:94`；`styles.css:770-773`；`tests/citation-folder-interaction-50.test.tsx:80-83,95` |
| `App.reload` 新增刷新 Inspector 详情 | 逻辑基本正确（捕获当前 `inspect`、id 相等才 `setInspect`）；空 catch 吞错、无请求序号、`backfillMetadata` 闭包旧 `reload` | R-16；`Inspector` 有 dirty/in-flight 保护 `Inspector.tsx:120-139` | `App.tsx:244-252`；`App.tsx:466-498` |
| `Inspector` 文案 `分类（目录）`、标签 placeholder | 仅文案；标题说“分类”但同段仍含标签输入，稍有歧义 | P3 静态 | `Inspector.tsx:367-376` |
| `main.cjs` IPC 白名单加 `tag_create` | 与 `api.ts`/`core/src/main.rs` 对齐；对全部 `bridge().call` 方法脚本比对无遗漏（仅 `ai_prepare` 白名单未用、`ai_cancel`/`ai_preview` 走 `aiAction`） | 无回归 | `main.cjs:49-63,688-693`；`core/src/main.rs:567-598` |
| `api.ts`/`types.ts` 增加 tagCreate 与 ReferenceMetadata citation 字段 | 类型/调用一致 | 无回归 | `api.ts:385`；`types.ts:92-95` |
| 测试更新 | `App.test` 改用快捷筛选；`Library.test` 加 `onOrganizeRemove`；`PdfPane.test` 加 citation 单 span；`Reader.test` 加新引用测试；`citation-folder-50` 改写批量折叠 | 覆盖回归被削弱/新路径覆盖不足（R-17） | 见各测试行号 |

### 3.4 外部证据表（复用仓库内既有 benchmark/来源；本次 0 次新增外部爬取）

按 `evidence-discovery.md`：项目无 `SPEC.md`，但仓库已含可比产品/开源证据（`docs/DESIGN.md:30-40`、`docs/sources.json`、`tests/real-user-interaction-200.md` 的竞品表）。这些证据足以覆盖本次风险，故不做泛化外部调研；所有条目标注“Reused from repo”。

| Source / URL（或复用说明） | Version/Date | 针对本项目的具体风险/边界 | 决策 | 迁移规则与边界 |
|---|---|---|---|---|
| `docs/DESIGN.md:30-40` 引用的 [PaperQuay](https://github.com/WangQrkkk/PaperQuay) 固定提交 `1d65fdbfe0eb7ef33c57cf8b9d87b6afdb5f06bf` | 仓库记录，2026-10-31 | 论文库导入/分类/笔记/回收站与阅读器基础体验；对照本项目回收站入口缺失 | **Adopt**（保留其本地库/回收站完整走查作为验收习惯） | 本项目 Electron/React/Rust 栈不同；只借用户流程，不复制实现 |
| `docs/DESIGN.md:35-37` 引用的 [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next) `f8dffcf...` 与 [BabelDOC](https://github.com/funstory-ai/BabelDOC) | 仓库记录，2026-10-31 | 原位翻译、进度/取消/输出 PDF、失败回退；本次未执行真实翻译质量/安装闭环 | **Adapt** | 首版支持文本 PDF、页级同步；扫描/表格/公式质量仍按 VALIDATION 门槛验收，不以外推替代 |
| `tests/real-user-interaction-200.md` 竞品表：Zotero Reader / PDF reader docs | 2026-12-29 | PDF 批注/页面定位/引用跳转；对照本项目引用侧栏提取失败与批注未跑 | **Adapt** | 只借用“页面/来源映射 + 笔记插入”测试思路；不假设相同快捷键/DOI 解析 |
| `tests/real-user-interaction-200.md` 竞品表：Paperless-ngx usage guide | dev, 2026-12-29 | 重复导入告警、失败条目保留、拖放导入；本项目重复导入提示“导入 0 篇，跳过重复 1 篇”，坏文件仅“失败 1 篇”无文件名/原因 | **Adapt** | 不引入服务端摄取语义；只建议在 UI 提升失败项可诊断性 |
| `tests/real-user-interaction-200.md` 竞品表：Okular docs | master, 2026-12-29 | Esc 取消批注/选择、撤销/重做；本次断言 Esc 关闭模态/破坏性确认取消，但未见批注撤销 | **Adapt** | 仅用于中断恢复期望；不假设 Okular 快捷键存在 |
| `tests/real-user-interaction-200.md` 竞品表：Zotero highlighting docs | main, 2026-12-29 | 高亮/下划线/评论与导出的用户可见性；批注持久化/删除/导出本次未执行 | **Adapt** | 本项目有译文版本维度，需另外做重译锚点测试 |
| `docs/DESIGN.md:25-27` 与 `docs/LIBRARY_ORGANIZATION.md` 引用的 Crossref / Semantic Scholar API | 仓库记录 | 引用量/元数据解析与失败回退；本次 network 真调用未验，代码审发现 refresh_metadata 不持久化 citation 字段 | **Adopt**（保留精确标识校验/7 天缓存/失败不写 0 的原则） | 公共 API 限流/超时需在界面有可操作反馈；本次未联网确认成功 |
| 无可用类似物（`No useful analogue`）用于 Windows 便携 ZIP 签名/Android WebView 配对/桌面离线 OCR 资产 | — | 上述为本项目平台/分发与本土化专属，仓库已有 `docs/WINDOWS_TESTING.md`、`docs/SIGNING_AND_ANDROID_DISTRIBUTION.md`、`scripts/test_offline_ocr.cjs` 作为本地记录 | **No useful analogue** | 不用外部 SaaS 模式硬套；按本仓库/目标平台实测解锁 |

### 3.5 SPEC / UX-CONTRACT 与 Pre-Code Gate 规范合规检查（`ux-requirements-spec`）

| 检查项 | 事实证据 | 结论 |
|---|---|---|
| 是否存在根 `SPEC.md` / `UX-CONTRACT.md` | `find . -maxdepth 3 \( -iname 'SPEC.md' -o -iname 'UX-CONTRACT.md' \) -not -path './app/node_modules/*' -not -path './core/target/*'` 输出为空（`logs/spec-gap-probe.log`） | **两者均缺失**（`SPEC: None`、`UX-CONTRACT: None`） |
| `docs/*_SPEC.md` 是否机器可校验 | 3 个文件 `docs/UX_EXPERIENCE_GAP_AND_POLISH_SPEC.md`、`docs/NEXT_STAGE_BUGS_AND_FEATURES_SPEC.md`、`docs/PRODUCT_POLISH_OVERHAUL_SPEC.md` 均无 YAML frontmatter；`validate_spec.py <file>` 均输出 `[SPEC SCHEMA: BLOCKED] Missing YAML frontmatter block at top of SPEC.md (must start with '---')`，exit=1（`logs/spec-gap-probe.log`） | **不合规**；它们是历史叙述型施工规范，不是机器合同 |
| Pre-Code Gate（`status: approved` / `spec_revision` / `approved_by` / `validate_spec.py --require-approved`） | 无 frontmatter、无 `approved` 状态、仓库内无 `validate_spec.py` 副本；git 工作树未见 Pre-Code 批准记录 | **缺失**；无法证明任何用户可见改动在编码前经过批准 SPEC 门禁 |
| 决策状态枚举（`confirmed/auto_default/recommended_pending/open/rejected`） | 三份 SPEC 为散文式条目，无决策台账/frontmatter `D-*` 状态 | **缺失**；无法机器判定未决项 |
| `surface_profile` / `audience_mode` 声明 | 叙述文档描述 Windows 桌面 + 平板；无 frontmatter；本次按用户提示硬设 `desktop`/`general` | 只能人工约定，不可门禁 |
| 完整流程闭环（`把功能做全`，如删除→确认→回收站→恢复、空态恢复、错误项可诊断） | 本次 P0 回收站入口回归、删除无确认、坏 PDF 仅“失败 1 篇”、`TagManager` 无 IME 防护、`CloudSync` 空报告等 | **流程闭环存在实质缺口**；与缺少 Pre-Code 合同/验收清单相互印证 |
| 结论与建议 | 不伪造/补写 SPEC 以骗绿；建议补根 `SPEC.md`（YAML frontmatter、`status: approved`、`spec_revision`、决策状态、`AC-*`）与 `UX-CONTRACT.md`（<80 行、primitives/shortcuts/delete tiering），并把本报告 §2/§4 的 TC 转成仓库 E2E 门禁 | 记为**规范/流程缺口**，不阻塞本次缺陷卡事实认定，但应作为发布前整改项 |

---

## 4. Screen-vs-Code Reconciliation、TC 账本与 AC 覆盖矩阵

### 4.1 Screen-vs-Code Reconciliation Table

| 功能/用户目标 | 触发与可见入口 | Pass A / Lead 观察 | Pass B 代码转换（`file:line`） | Contract 状态 | 映射 TC / ISS |
|---|---|---|---|---|---|
| 冷启动空态与主入口 | 欢迎卡 3 步 + 顶部 `导入` | 空库显示 onboarding、默认 5 目录、导入入口明显 | `Library.tsx:330,413-465`；`App.tsx:782-784` | `derived`（DESIGN/VALIDATION） | TC-01 passed |
| 导入本地 PDF | 导入菜单→导入本地 PDF→OS 文件选择 | 弹窗返回 attn.pdf，行出现 + “导入 1 篇” | `App.tsx:502-512`；`main.cjs:726-743` | `specified`（VALIDATION #1） | TC-02 passed |
| 重复/坏文件导入 | 同一导入菜单 | 重复：`导入 0 篇，跳过重复 1 篇`、行数仍 1；坏文件：`导入 0 篇，失败 1 篇`、应用存活；无文件名/原因 | `App.tsx:504-512`；`import-batches.cjs`；`library.rs:1120-1208` | `derived` | TC-03/04 passed；R-20 可诊断性 |
| 阅读器打开/翻页/返回 | 行“阅读”/标题双击；上一页/下一页；返回论文库 | PDF 画布+文本层；页码 1→2；返回库；Pass A 见回库进度短时滞后 | `Reader.tsx:2990-3215`；`PdfPane.tsx`；`App.tsx:420-464` | `derived` | TC-05 passed；R-18 |
| 搜索命中/零结果/清除 | 搜索框输入 + 清除 X | 命中 1 篇；零结果显示“没有匹配的论文”；X（aria 清除搜索）可恢复 | `Library.tsx:356-357`；`App.tsx:124-137,318` | `derived` | TC-06 passed |
| 快捷筛选/星标/状态 | 快捷筛选胶囊、行星标、阅读状态按钮 | 星标筛选显示 attn；状态未读→在读；回库/重开持久 | `Library.tsx:18-25,381-385`；`PaperTable.tsx:135,195` | `derived` | TC-07 passed |
| 父子目录创建 + 父包含子筛选 | `目录 新建/管理`；目录树点击 | 创建 TC目录A/TC子目录；父目录筛选仅显示子目录论文（行计数 1 vs 0） | `FolderManager.tsx:76-107`；`FolderTree.tsx`；`folders.ts`；`search.rs:522` | `specified`（LIBRARY_ORGANIZATION.md:7-9） | TC-08 passed |
| 标签创建/重复拒绝/批量归类/移除 | 侧栏标签管理；批量栏分类、移除分类 | 创建成功；重复被拒但显示原始 IPC 错误；批量添加/移除正确且行 chips/目录更新 | `TagManager.tsx:37-45,75-90`；`OrganizePapers.tsx`；`organization.rs:102-132` | `derived`（LIBRARY_ORGANIZATION.md 部分过时） | TC-09 passed；ISS-4 TC-22 failed |
| 速记（默认列表入口） | 默认表格行 / 显示列 / 卡片 / Inspector | 默认行无“添加速记/速记”按钮；仅 6 列；需显示列/卡片/Inspector | `PaperTable.tsx:66,165-167,187`；`Library.tsx:111-115,399-407`；`Inspector.tsx:361` | `contested`（文档: `LIBRARY_ORGANIZATION.md:9` 称列表直接编辑） | TC-29 failed / ISS-6 |
| 阅读器整篇笔记 | 侧栏“笔记”→ `整篇阅读笔记` | 输入后 600ms 自动保存显示“已保存”；重开后内容仍在 | `Reader.tsx:3410-3442`；`core/src/library.rs` 笔记字段 | `specified`（VALIDATION #4） | TC-10 passed |
| 删除 → 回收站 → 恢复 | 行菜单/批量栏“移到回收站”；回收站入口 | 删除立即生效且无确认；无任何回收站/恢复入口；重开不可见 | `App.tsx:550-553,699-703,782-784,892`；`Library.tsx:18-25,366,544-546`；`PaperMenu.tsx:27-33,57`；后端 `library.rs:1807-1846` | `missing`（UI 入口缺失） | **TC-11 failed / ISS-1（P0）** |
| 删除后阅读器标签 | 删除前打开阅读器再返回库删除 | 已删论文标签仍在标签栏，点击仍可打开 | `App.tsx:699-703` vs `:720` | `contested` | TC-11 / ISS-7 |
| 重开持久化 | 关闭后同 profile/library 重启 | 剩余论文、目录、标签、笔记、阅读位置(p.2) 持久；已删论文不恢复 | `core/src/library.rs` reading_positions/notes；`App.tsx` 初始化 | `specified`（VALIDATION #1） | TC-12 passed |
| 删除确认/焦点/中断 | 键盘 Delete；行菜单/批量栏；Esc | 行/批无确认；键盘 Delete 有 alertdialog 但初始焦点“移到回收站”；Esc 取消后论文仍在 | `PaperTable.tsx:265-286`；`PaperMenu.tsx:57`；`Library.tsx:554`；`ConfirmDialog.tsx:70-76` | `contested`（破坏性确认应聚焦取消/可撤销） | TC-13 failed / ISS-2 |
| 参考文献侧栏 | 顶栏 `参考文献` 图标 | 面板打开但“当前 PDF 未识别到参考文献列表”（attn/hybridflow 真论文） | `Reader.tsx:2212-2340,2505-2560`；`PdfPane.tsx:1251-1279`；`pdfReferences.ts:77-91,372-420` | `contested`（签名能力失配） | TC-14 failed / ISS-3 |
| 引用元数据/搜索回退 | 点击参考文献行；失败后出现 Scholar/S2/Crossref | 无行可点；代码/单测覆盖解析与回退，真运行未触发；S2/Crossref 外网未验 | `Reader.tsx:2228-2247,2545,2557`；`pdfmeta.rs:656-733,826-906` | `derived` | TC-15 not executed |
| PDF 引用链接路由 | 文内 `[N]` 文本/原生 Link 注释 | 用 `getByText('[5]')` 未找到可见文本实例（PDF 文本层/坐标）；未验证 native link 新逻辑 | `PdfPane.tsx:570-585,774-779,1061-1067`；`Reader.tsx:2334-2399` | `derived`（diff 新逻辑仅单测） | TC-16 not executed；R-07/R-08 |
| 目录树键盘/批量折叠 | 目录 tree、treeitem、chevron | 单节点 ArrowLeft/Right 折叠/展开成功；无“全部展开/折叠”按钮 | `FolderTree.tsx:41-79,94`；测试改写 `citation-folder-50:80-83,95` | `contested`（批量能力被移除） | TC-21 passed；TC-28 failed / ISS-5 |
| 设置/任务中心/窄窗口 | 侧栏底部按钮；900×680 窗口 | 6 页签；Esc 关闭；任务中心空态；900×680 无横向溢出且导入/搜索可见 | `SettingsModal.tsx:93-105`；`TaskCenter.tsx:111-165`；`ModalBackdrop.tsx` | `derived` | TC-17/TC-23 passed |
| 外部/系统联动：扩展/Android/Windows/真实云/真实模型 | 设置/导入入口或 CI | 环境无 Chrome/Edge/JDK/Android SDK/Windows/真实账号；仅本地 VM/jsdom/moto/模拟 | `browser-extension/*`；`android/*`；`.github/workflows/validate.yml`；`scripts/*` | `blocked/not executed` | 见 §4.3 P3 与 §5.3 |

### 4.2 执行账本汇总

| 优先级 | TC 数 | 已执行 | 通过 | 失败 | 未执行/受阻 | 说明 |
|---|---:|---:|---:|---:|---:|---|
| P0 | 12 | 12 | 11 | 1 | 0 | 核心链路 12 条全部真 Electron 执行；TC-11 失败（ISS-1） |
| P1 | 8 | 3 | 1 | 2 | 5 | TC-13/14 失败；TC-17 通过；其余受缺引擎/网络/选择器/无真实服务阻断 |
| P2 | 7 | 3 | 2 | 1 | 4 | TC-21/23 通过；TC-22 因原始 IPC 错误失败；其余 GUI 配置/备份/云/Zotero 未执行 |
| P3 | 5 | 2 | 0 | 2 | 3 | TC-28/29 回归失败；扩展/Android/Windows 未执行 |
| **合计** | **32** | **20** | **14** | **6** | **12** | 与 Evidence Block 一致：P0 11/12 executed、P1 1/8 executed、P2/P3 2/12 executed |

说明：Evidence Block 的 `P0: <passed>/<total> executed` 按技能格式记录“通过数/总数”；执行计数明细见本表。未执行 Case 均标 `blocked` 或 `not executed`，未计入通过。

### 4.3 Connected Test Cases（`TC-*`）

> 说明：以下均按 `test-case-schema.md` 写出 6 项 surface-adapted 感知断言；通过/未执行项为简洁记录，失败项已链接 `ISS-*` 与完整证据路径。语义定位均只使用用户可见文本/ARIA 角色/键盘；仅 OS 文件对话框在 Electron 边界 mock。

#### P0 — 核心连通链路（12 条；全部真实 Electron 执行）

### TC-01: 冷启动空态与主入口
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/DESIGN.md` 产品范围/阅读工作流；`docs/LIBRARY_ORGANIZATION.md`；`observed run`（Pass A 步 1、Lead TC-01）
- **Preconditions & Realistic Input:** 全新隔离 `MOONLIGHT_LIBRARY`/`MOONLIGHT_USER_DATA`/`XDG_CONFIG_HOME`，空库，无 API Key
- **Discoverability & Semantic Operation:** 冷启动只读可见界面；找到主 CTA“导入”/“导入 PDF”、新手指引、侧栏“任务中心/设置与状态”
- **Connected Steps:** 1. 启动 Electron 等首屏稳定 → 2. 读欢迎卡与可见按钮 → 3. 记录侧栏默认目录/空库文案 → 4. 截图
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 空态文案 + 步骤序号 + 主按钮同屏可见，无闪烁/空白
  - *Orientation:* 主入口位于首屏中央/右上，无需滚动
  - *Focus & Operability:* 所有入口为语义 `<button>`/ARIA 可定位；键盘可达（Pass A 22 站 Tab）
  - *State Consistency:* “全部论文 0”与空态一致；默认 5 目录显示“目录 · 5”
  - *Durability:* 空库无持久数据需保留；重开仍为空态
  - *Recovery & Telemetry:* 0 console.error / 0 pageerror
- **Shortcut Counterfactual Exposed:** 只渲染空 div/一直转圈，或把导入入口藏进开发者菜单
- **Execution & Result:** `passed` — `passA/screenshots/01-cold-start.png`、`screenshots/lead/01-cold-start.png`、`lead-e2e-report.json` TC-01

### TC-02: 导入本地 PDF 并在库中出现
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` 论文库验收 #1；`observed run`
- **Preconditions & Realistic Input:** 空库或已有库；真实样本 `corpus/raw/attn.pdf`；OS 文件对话框 mock 返回该路径
- **Discoverability & Semantic Operation:** 点“导入”(aria 导入论文) → 菜单“导入本地 PDF” → 对话框确认
- **Connected Steps:** 1. 点导入 → 2. 选导入本地 PDF → 3. 等行出现/导入按钮恢复 → 4. 看行标题/作者/年份与 toast
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 导入期间按钮文案/进度变化，结束 toast“导入 1 篇”
  - *Orientation:* 新行出现在列表首屏，标题/作者列可见
  - *Focus & Operability:* 导入菜单项为按钮；对话框只由 OS 边界处理
  - *State Consistency:* 侧栏计数 0→1、分页“1–1 / 1”、行数一致
  - *Durability:* 关闭重开后仍在（TC-12）
  - *Recovery & Telemetry:* 0 console/page error；坏文件另见 TC-04
- **Shortcut Counterfactual Exposed:** 只更新内存计数/Promise 200 无新行，或导入后不刷新列表查询
- **Execution & Result:** `passed` — `screenshots/lead/02-imported-attn.png`、`lead-e2e-report.json` TC-02a

### TC-03: 重复导入同一 PDF 的幂等与反馈
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #1/#2；`observed run`
- **Preconditions & Realistic Input:** 已导入 attn.pdf 一次；再次选择同一文件
- **Discoverability & Semantic Operation:** 同上导入流程；用户可见 toast 与实际行数
- **Connected Steps:** 1. 再次“导入本地 PDF”选同一文件 → 2. 等 toast → 3. 统计包含该标题的行数 → 4. 检查分页总数
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* toast“导入 0 篇，跳过重复 1 篇”（非静默）
  - *Orientation:* 结果 toast 位于底部居中，当前行仍在原视口
  - *Focus & Operability:* 导入按钮恢复可用，不卡 spinner
  - *State Consistency:* 行数仍为 1；分页“1–1 / 1”
  - *Durability:* 重开仍 1 篇（不产生重复记录）
  - *Recovery & Telemetry:* 0 console/page error
- **Shortcut Counterfactual Exposed:** 每次导入新插一行重复记录，或静默无任何反馈
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-02b（`dupFeedback:["导入 0 篇，跳过重复 1 篇"]`、`matchingRows:1`）、`screenshots/lead/03-duplicate-import.png`

### TC-04: 损坏 PDF 导入失败反馈与恢复
- **Priority & Category:** `P0` — `error-recovery`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` 边界样本（损坏/加密）；`observed run`
- **Preconditions & Realistic Input:** 已启用库；`samples/generated/corrupt.pdf`（37 字节）
- **Discoverability & Semantic Operation:** 导入菜单选损坏 PDF
- **Connected Steps:** 1. 选 `corrupt.pdf` 导入 → 2. 等 toast/错误 → 3. 检查应用仍可操作/库计数不增 → 4. 截图
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 出现“导入 0 篇，失败 1 篇”；无崩溃/白屏（可改进为文件名+原因，见 R-20）
  - *Orientation:* toast 在底部当前视口；列表仍显示既有论文
  - *Focus & Operability:* 导入按钮恢复可用；行选择/搜索仍可操作
  - *State Consistency:* 失败项未入库；原行数不变
  - *Durability:* 失败不污染后续导入（随后成功导入 hybridflow）
  - *Recovery & Telemetry:* 0 pageerror；后续正常
- **Shortcut Counterfactual Exposed:** 把损坏 PDF 当成功插入空记录，或抛未处理异常白屏
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-02c（`toast:"导入 0 篇，失败 1 篇"`、`stillAlive:true`）、`screenshots/lead/04-corrupt-import.png`

### TC-05: 打开阅读器、翻页并返回论文库
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/DESIGN.md` 阅读工作流；`docs/VALIDATION.md` 阅读器验收；`observed run`
- **Preconditions & Realistic Input:** 已导入 attn.pdf；已建/未建目录；点击行“阅读”
- **Discoverability & Semantic Operation:** 行 `阅读 Attention Is All You Need`；阅读器顶栏 `原文/对照/译文`、`下一页`、`返回论文库`
- **Connected Steps:** 1. 点行阅读按钮 → 2. 等 PDF 画布/文本层 → 3. 记页码=1 → 4. 点下一页记页码=2/页面文本变化 → 5. 点返回论文库 → 6. 看行状态/进度
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 页码输入/顶栏即时更新，PDF 画布出现
  - *Orientation:* 翻页后当前页在视口内；返回库后回到列表
  - *Focus & Operability:* 上一页/下一页/返回均为可定位按钮；页码输入可编辑
  - *State Consistency:* 阅读进度 p.2/15 在返回后（至少后续刷新后）显示；Pass A 见短时滞后（R-18）
  - *Durability:* 重开后阅读位置保留在 2（TC-12）
  - *Recovery & Telemetry:* 0 console/page error
- **Shortcut Counterfactual Exposed:** 只插入 iframe/空 PDF 容器、页码按钮无效，或返回后丢失阅读位置
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-03/TC-03b（page1=1,page2=2,pageTextChanged=true）、`screenshots/lead/06-reader-page1.png`、`07-reader-page2.png`、`10-back-library.png`；Pass A 记录回库即时进度滞后于 `passA-result.json` `readingProgressRefreshLagNote`

### TC-06: 搜索命中、零结果与清除恢复
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #1；`observed run`
- **Preconditions & Realistic Input:** 库内 2 篇真实 PDF（attn、hybridflow）；查询 `Transformer` 与 `zzzz-no-match-999`
- **Discoverability & Semantic Operation:** 顶部搜索框 `论文搜索`；零结果文案；输入框内 `×`（aria 清除搜索）
- **Connected Steps:** 1. 输入 Transformer → 2. 确认命中行 → 3. 输入无匹配串 → 4. 看“没有匹配的论文” → 5. 点清除按钮 → 6. 确认两行恢复
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 输入后防抖结果更新；零结果文案清晰
  - *Orientation:* 结果行留在原列表位置；清除按钮位于输入框右侧
  - *Focus & Operability:* 搜索框/清除按钮可键盘/鼠标操作
  - *State Consistency:* 命中/零结果/恢复后的列表与总数一致（2→1→0→2）
  - *Durability:* 查询状态为 T0（不持久），符合 transient；刷新后回到全部
  - *Recovery & Telemetry:* 清除可一键恢复；0 console error
- **Shortcut Counterfactual Exposed:** 只过滤已挂载前 15 行（虚拟化外命中丢失），或零结果无恢复/清除
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-04（`hasMatch:true,zeroVisible:true,clearVisible:true,restored:true`）、`screenshots/lead/11-search-zero-result.png`、`12-search-cleared.png`

### TC-07: 快捷筛选、星标与阅读状态一键流转
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/LIBRARY_ORGANIZATION.md`；`observed run`
- **Preconditions & Realistic Input:** 2 篇论文；给 attn 点星标；状态从未读开始
- **Discoverability & Semantic Operation:** 行内星标按钮、快捷筛选胶囊“星标/全部”、行状态按钮（aria `切换阅读状态 …`）
- **Connected Steps:** 1. 点 attn 行星标 → 2. 点快捷筛选“星标”确认过滤 → 3. 点“全部” → 4. 点状态按钮，观察 未读→在读
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 星标图标填充/筛选立即更新；状态文案立即变化
  - *Orientation:* 筛选后当前行仍在视口，胶囊 active 状态可见
  - *Focus & Operability:* 按钮为真实 button/aria-label
  - *State Consistency:* 星标筛选只显示已星标；状态列与 DB 更新（重启后保留）
  - *Durability:* 状态/星标写入 SQLite（重开后保留）
  - *Recovery & Telemetry:* 0 console/page error
- **Shortcut Counterfactual Exposed:** 只本地 state 冒充更新、筛选忽略服务端查询，或状态按钮只是静态标签
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-05（`favFilterShowsAtt:true, 未读→在读`）、`screenshots/lead/13-filter-favorite.png`

### TC-08: 新建父子目录与父目录包含子目录筛选
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/LIBRARY_ORGANIZATION.md:7-9`；`observed run`
- **Preconditions & Realistic Input:** 已有两篇论文；目录名 `TC目录A`、子目录 `TC子目录`
- **Discoverability & Semantic Operation:** 侧栏 `新建 / 管理` → 管理论文目录（选择操作/目录名称/上级目录/新建目录）→ 侧栏目录树点击父目录
- **Connected Steps:** 1. 新建根目录 TC目录A → 2. 切回“新建目录”，填 TC子目录、选上级 TC目录A → 3. 关闭对话框看树 → 4. 将 HybridFlow 归入 TC子目录 → 5. 点父目录 TC目录A，确认只显示子目录论文（行计数 1 vs 0）→ 6. 回“全部论文”
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* “目录已保存”状态出现；树即时出现父子层级
  - *Orientation:* 父目录筛选后列表显示 HybridFlow，不显示未归类 attn（行对象断言；页面 tab 文字不参与）
  - *Focus & Operability:* 表单控件有 label；新建按钮 disabled 当名称为空；Esc/关闭可用
  - *State Consistency:* 目录计数 5→7；行 chips/目录列更新；父包含子
  - *Durability:* 重开后 TC目录A/TC子目录仍在（TC-12）
  - *Recovery & Telemetry:* 重复名/非法父目录由后端错误提示（代码/测试）；0 console error
- **Shortcut Counterfactual Exposed:** 目录只存平铺路径、父目录筛选不含子目录、或新建后不刷新树
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-07a/TC-07d 与修正后的 `lead-e2e-focus-report.json` F-02（`hybRows:1, attRows:0`）；`screenshots/lead/14-folder-manager.png`、`15-folder-tree-created.png`、`screenshots/lead-focus/02-folder-filter.png`

### TC-09: 新建标签/拒绝同名/批量归类与移除
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/LIBRARY_ORGANIZATION.md:9-11`；本轮 diff（`tag_create`、`移除分类 / 标签`）；`observed run`
- **Preconditions & Realistic Input:** 已有两篇论文；标签 `tc标签`、`实验标签`；重复创建同名；目录 TC目录A/TC子目录
- **Discoverability & Semantic Operation:** 侧栏 `标签 管理` → `新标签名称` + `新建`；勾选 HybridFlow → 批量栏 `分类 / 标签` / `移除分类 / 标签` → 模态选择目录/输入标签 → 保存/移除
- **Connected Steps:** 1. 新建 tc标签、实验标签 → 2. 重复输入 tc标签点新建，看 error → 3. 勾选 HybridFlow 批量添加 TC子目录 + tc标签、实验标签 → 4. 看行 chips → 5. 再选“移除分类 / 标签”，移除 TC子目录 + tc标签 → 6. 确认行只剩 #实验标签
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 成功状态“标签「…」已创建”；重复被拒；保存/移除后模态关闭、行更新
  - *Orientation:* 行标题下 chips 可见；移除模式 segmented `aria-pressed` 正确
  - *Focus & Operability:* 输入/按钮/下拉有 label；只移除所选归类不删论文
  - *State Consistency:* 标签树/目录树计数与行 chips 同步（tc标签/实验标签；TC子目录）
  - *Durability:* 重开后目录/标签仍在（TC-12）
  - *Recovery & Telemetry:* 重复错误以 alert 呈现（文案泄露见 ISS-4）；0 pageerror
- **Shortcut Counterfactual Exposed:** “移除分类 / 标签”只做前端隐藏、后端不删关联；或新建标签仅本地 state
- **Execution & Result:** `passed`（功能）/ `ISS-4`（原始错误文案）— `lead-e2e-report.json` TC-07b/TC-07c/TC-07e（`created:true,dupBlocked:true,removePressed:"true",removed:true`）；`screenshots/lead/16-tag-manager.png`、`21-remove-dialog.png`、`22-removed-row.png`

### TC-10: 阅读器整篇笔记自动保存
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #4；`observed run`
- **Preconditions & Realistic Input:** 打开 attn 阅读器；`笔记` 标签；含 CJK/Emoji/引号/换行的真实文本 `TC-笔记：Transformer 的核心是注意力机制 🚀「line1」\n第二行 <tag> & 引号`
- **Discoverability & Semantic Operation:** 右侧 `笔记` 标签 → textarea `整篇阅读笔记`；自动保存状态 `role=status`
- **Connected Steps:** 1. 切到笔记 → 2. 输入上述文本 → 3. 等 600ms 防抖 + 状态“已保存” → 4. 截图 → 5. 返回库重开/重启后读回
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 状态由保存中→“已保存”（`role=status`）
  - *Orientation:* 输入框与状态在侧栏可视区
  - *Focus & Operability:* textarea 有 aria-label；可键盘粘贴长文本
  - *State Consistency:* 返回重开后 textarea 值与原输入完全一致
  - *Durability:* 关闭重开仍保留（TC-12）
  - *Recovery & Telemetry:* 0 console/page error；保存失败有冲突 UI（代码审）
- **Shortcut Counterfactual Exposed:** 只把草稿放组件 state、刷新/重启即丢；或保存失败静默
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-06a/TC-09（`stateTexts:["已保存"]`、`notePersisted:true`）；`screenshots/lead/08-reader-note.png`、`32-relaunch-reader-note.png`；Pass A 步 6/9

### TC-11: 删除论文 → 寻找回收站 → 恢复（核心失败）
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` 论文库验收 #1（回收站恢复）；`docs/DESIGN.md` 产品范围；`observed run`
- **Preconditions & Realistic Input:** 库内 2 篇真实 PDF；选定 HybridFlow 或 attn；真实用户删除后期望恢复
- **Discoverability & Semantic Operation:** 行 `更多操作 …` → `移到回收站`；或勾选后批量栏 `移到回收站`；删除后四处寻找“回收站/恢复/撤销”
- **Connected Steps:** 1. 打开一篇文章进阅读器并返回（构建真实上下文）→ 2. 删除 HybridFlow（批量栏/行菜单）→ 3. 看 toast → 4. 扫描侧栏/快捷筛选/显示列/导入菜单/设置 6 页签/任务中心/搜索 `is:trash` 等/Tab 遍历 → 5. 再删除 attn → 6. 关闭重开
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* toast“已移到回收站：…”约 3.2s 后消失，无 undo/恢复按钮；无确认（ISS-2）
  - *Orientation:* 论文从列表消失；已删论文的阅读器标签仍滞留（ISS-7）
  - *Focus & Operability:* 无可见回收站/恢复控件可操作
  - *State Consistency:* 库计数 2→1→0；无任何视图列出已删论文
  - *Durability:* 重开后已删论文不出现、不可恢复；剩余论文/目录/标签/笔记持久
  - *Recovery & Telemetry:* 后端恢复 API 存在但 UI 不可达；0 console/page error
- **Shortcut Counterfactual Exposed:** 只实现后端 `trashed=true` 查询/恢复 API，却删除了唯一可见入口；或认为“toast 提到回收站”就算可发现
- **Execution & Result:** `failed` — **ISS-1**（P0）、ISS-2、ISS-7。证据：`passA-result.json`（`trashDiscoverable:false`、`trashHunt`、步 8）、`passA/screenshots/21-delete-menu.png`、`22-delete-toast.png`、`23-after-delete.png`、`25-trash-search-attempt.png`；`lead-e2e-report.json` TC-08b/TC-08c；`lead-e2e-focus-report.json` F-04b/F-04c/F-05；`screenshots/lead/27-after-delete-3s.png`、`30-no-trash-entry.png`、`screenshots/lead-focus/05-batch-trash.png.png`、`06-row-trash.png`、`07-empty-after-delete.png`

### TC-12: 关闭重开后的数据持久化
- **Priority & Category:** `P0` — `state-durability`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #1（重启后数据一致）；`observed run`
- **Preconditions & Realistic Input:** 经过 TC-01..11 的同一隔离库；已创建 TC目录A/TC子目录、tc标签/实验标签、attn 阅读笔记、阅读位置 p.2；HybridFlow 已删除
- **Discoverability & Semantic Operation:** `app.close()` 后以同一 `MOONLIGHT_LIBRARY`/`MOONLIGHT_USER_DATA`/`XDG_CONFIG_HOME` 重新 launch
- **Connected Steps:** 1. 正常关闭窗口/应用 → 2. 等待退出 → 3. 重新启动同 profile → 4. 检查论文行/目录树/标签列表/打开 attn 笔记与页码
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 重开无需手动修复，首屏加载稳定
  - *Orientation:* 目录/标签仍显示在侧栏；attn 仍可点开
  - *Focus & Operability:* 搜索/导入/阅读入口可用
  - *State Consistency:* attn 在、HybridFlow 不在；TC目录A/TC子目录、tc标签/实验标签仍在；笔记全文与页码 2 保留
  - *Durability:* 全部通过 SQLite/文件持久化；未出现空白/重复/重置
  - *Recovery & Telemetry:* 0 console/page error
- **Shortcut Counterfactual Exposed:** 数据只存 renderer 内存/localStorage，或重开丢笔记/目录/标签/位置
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-09（`hasAtt:true, hasHyb:false, hasFolders:true, hasTags:true, pageVal:"2", notePersisted:true, trashEntry:false`）；`screenshots/lead/31-relaunch-library.png`、`32-relaunch-reader-note.png`；Pass A 步 9

#### P1 — 重要风险与签名能力（8 条；执行 3，未执行 5）

### TC-13: 删除确认与焦点（键盘 Delete / 行菜单 / 批量栏）
- **Priority & Category:** `P1` — `draft-interruption`
- **Contract & Evidence Basis:** `ux-acceptance-rubric.md` 破坏性确认聚焦 Cancel/可撤销；`docs/VALIDATION.md` 回收站恢复；`observed run`
- **Preconditions & Realistic Input:** 两篇论文；勾选 HybridFlow；焦点置于 `role=table`
- **Discoverability & Semantic Operation:** 批量栏 `移到回收站`；行菜单 `移到回收站`；键盘 `Delete`；可取消的 `alertdialog`
- **Connected Steps:** 1. 批量栏点“移到回收站”看是否 alertdialog → 2. 行菜单点“移到回收站”看是否 alertdialog/undo → 3. 重新导入后勾选，聚焦表格按 Delete → 4. 看弹窗与 activeElement → 5. Esc 后确认行仍在
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 破坏性操作前应有确认或撤销窗口；键盘 Delete 有弹窗但危险按钮聚焦
  - *Orientation:* 弹窗覆盖视口中心；标题/说明指出论文名与“可以在回收站中恢复”
  - *Focus & Operability:* 危险确认初始焦点应为“取消”；Esc 可中断且不删除
  - *State Consistency:* Esc 后论文仍在；确认后才移入回收站
  - *Durability:* 取消不影响数据
  - *Recovery & Telemetry:* 无 undo/恢复入口（ISS-1）；0 pageerror
- **Shortcut Counterfactual Exposed:** 主删除按钮绕过确认直接 `api.trash`，或用非 danger 确认让 Enter 误删
- **Execution & Result:** `failed` — **ISS-2**。`lead-e2e-focus-report.json` F-04a（`deleteKeyAlert:true, deleteKeyFocus:{text:"移到回收站"}, stillAfterEsc:1`）、F-04b（`alertDialogShown:false`）、F-04c（`alertDialogShown:false`）；`screenshots/lead-focus/04-delete-key.png`、`05-batch-trash.png.png`、`06-row-trash.png`；`passA-result.json` 步 8

### TC-14: 参考文献侧栏提取真实论文参考文献
- **Priority & Category:** `P1` — `signature-feature`
- **Contract & Evidence Basis:** `app/src/Reader.tsx:2212-2340` `FEAT-AI-01`；本轮 diff 引用侧栏；`docs/VALIDATION.md` 阅读器/引用验收；`observed run` + `code-derived`
- **Preconditions & Realistic Input:** 真实论文 `corpus/raw/attn.pdf`（15 页，References 在第 10 页）、`hybridflow.pdf`（19 页，References 第 15 页）
- **Discoverability & Semantic Operation:** 阅读器顶栏图标 `参考文献`（title=打开参考文献面板）
- **Connected Steps:** 1. 打开 attn 阅读器 → 2. 点“参考文献” → 3. 等扫描结束读面板 → 4. 重复 hybridflow / Node 复现 pdf.js items
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 扫描中显示“正在扫描参考文献…”；空结果显示“当前 PDF 未识别到参考文献列表”（但真实 PDF 明明有）
  - *Orientation:* 面板在右侧可视区；无条目可定位
  - *Focus & Operability:* 无可点的参考文献行
  - *State Consistency:* 与实际 PDF 内容不一致（0 条 vs 应有 40+ 条）
  - *Durability:* N/A（无条目）
  - *Recovery & Telemetry:* 提取异常被吞为 `[]`，无重试/原因；0 console error
- **Shortcut Counterfactual Exposed:** 仅按“每 item 一行 + `[n]` 与正文同串”解析，未合并 pdf.js fragment；单测只用合成单 span/短假数据
- **Execution & Result:** `failed` — **ISS-3**。`lead-e2e-report.json` TC-10a（`rowCount:0`, `emptyReason:"extractor returned 0 rows for real attn.pdf"`）；`screenshots/lead/09-bibliography-panel.png`；`logs/probe-refs-attn.log`/`probe-refs-hybridflow.log`；`scripts/probe_refs.mjs`

### TC-15: 参考文献元数据解析与失败回退学术搜索链接
- **Priority & Category:** `P1` — `error-recovery`
- **Contract & Evidence Basis:** 本轮 diff `Reader.tsx:2523-2560`、`core/src/pdfmeta.rs:656-733,826-906`；`code-derived`
- **Preconditions & Realistic Input:** 打开参考文献面板并点击某条目（需要 TC-14 有行）；网络可用/失败两种
- **Discoverability & Semantic Operation:** 点击参考文献行触发 `resolveBibliographyMetadata`；失败时出现 Google Scholar/Semantic Scholar/Crossref 链接；摘要“翻译摘要”按钮
- **Connected Steps:** 1. 面板有点击条目 → 2. 观察“正在获取论文摘要…”→ 3. 成功后显示标题/作者/年/venue/引用量/摘要/翻译摘要 → 4. 失败后显示 error + 重试 + 三个学术搜索链接（`target=_blank` 由 `shell.openExternal` 放行）
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* loading/error/retry/搜索回退链接明确
  - *Orientation:* 元数据出现在当前条目下方
  - *Focus & Operability:* 链接可点击/新窗口外开；重试按钮可操作
  - *State Consistency:* 引用量/来源/摘要与后端返回一致；失败不覆盖已成功结果（R-07）
  - *Durability:* 元数据不写库（按设计只在面板显示）；引用量刷新另有入口
  - *Recovery & Telemetry:* 失败可重试并有搜索回退；S2/Crossref 真实网络未验
- **Shortcut Counterfactual Exposed:** 元数据请求失败只静默空白；或把 title 文案当摘要伪造
- **Execution & Result:** `not executed` — 阻断原因：真实 PDF 参考文献列表为空（ISS-3），无行可点；Lead TC-10b `clicked:false`；仅单测覆盖 mock 成功/失败。解锁：修复 TC-14 后真运行 + mock/真实网络。`lead-e2e-report.json` TC-10b

### TC-16: PDF 文内引用文本/原生链接路由到参考文献
- **Priority & Category:** `P1` — `signature-feature`
- **Contract & Evidence Basis:** 本轮 diff `PdfPane.tsx:570-585,774-779,1061-1067`；`Reader.tsx:2334-2399`；`code-derived`
- **Preconditions & Realistic Input:** 打开含 `[N]` 引用与 Link 注释的真实 PDF（attn/hybridflow），页码/缩放使 `[N]` 在视口
- **Discoverability & Semantic Operation:** 点击可见 `[5]` 文本或标题为“预览并跳转到文中位置”的 link 按钮覆盖层
- **Connected Steps:** 1. 打开 attn 阅读器 → 2. 找到 `[5]` 可见文本或 link 覆盖层 → 3. 点击 → 4. 应打开参考文献面板并定位/获取该编号条目，而非打开位置预览 → 5. 关闭再点另一引用验证不串号
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 点击后立刻打开侧栏（`openTextReference` 先占位 `引用 [5] · 正在获取完整条目…`）
  - *Orientation:* 侧栏滚动到对应条目/高亮
  - *Focus & Operability:* 点击目标为可见文本/link 按钮；FloatingLayer 关闭
  - *State Consistency:* 面板条目编号与点击引用一致（非最左/旧）
  - *Durability:* N/A
  - *Recovery & Telemetry:* 提取失败不应误跳页；无 console error
- **Shortcut Counterfactual Exposed:** 只在单测里 100% 重合单 span 能命中；真实多 fragment/长 span 回退到位置预览或打开错误引用
- **Execution & Result:** `not executed` — Lead TC-10b 未找到可见 `[5]`（`citationTextInstances:0`，`screenshots/lead-focus/03-citation-text-click.png`）；未构造原生 Link 几何断言。代码风险 R-07/R-08。解锁：用真实引用链接注释的 PDF + 坐标/可见文本定位，或补充可访问的引用按钮入口

### TC-17: 设置与状态弹窗结构及任务中心空态/Esc
- **Priority & Category:** `P1` — `surface-ergonomics`
- **Contract & Evidence Basis:** `docs/DESIGN.md` 设置/任务；`observed run`
- **Preconditions & Realistic Input:** 空/有论文库均可；无运行任务
- **Discoverability & Semantic Operation:** 侧栏 `设置与状态` / `任务中心`；6 个设置页签；Esc 关闭
- **Connected Steps:** 1. 打开设置 → 2. 检查设置导航 6 项 → 3. Esc 关闭并确认消失 → 4. 打开任务中心看空态“暂无翻译任务” → 5. Esc 关闭
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 弹窗/页签/空态文案即时显示
  - *Orientation:* 弹窗居中、内容不越界（1408×880/900×680）
  - *Focus & Operability:* 页签按钮可 Tab/点击；Esc 关闭；备份/同步/模型页签可切换
  - *State Consistency:* 空态与任务数一致
  - *Durability:* 关闭不改变数据
  - *Recovery & Telemetry:* 0 console error
- **Shortcut Counterfactual Exposed:** Esc 无效/遮罩关不掉、任务中心空白无空态
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-11/TC-12（6 页签文本、`closedByEsc:true`、`task center 暂无翻译任务`）；`screenshots/lead/33-settings-closed.png`、`34-task-center.png`

### TC-18: PDF 划词创建高亮/批注并重开保留
- **Priority & Category:** `P1` — `draft-interruption`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #4；`docs/DESIGN.md` 选词；`code-derived`
- **Preconditions & Realistic Input:** attn 阅读器有原生文本层；用鼠标/触控拖选跨行文本（含 CJK/Emoji 评论）
- **Discoverability & Semantic Operation:** 拖选 PDF 文字 → 出现选区工具栏 `批注/翻译/解释/核查/引用/复制`；点颜色/写批注；关闭再打开/重开
- **Connected Steps:** 1. 拖选一段文字 → 2. 点“写批注/批注”输入文本 → 3. 保存 → 4. 返回库/重开阅读器 → 5. 打开笔记/批注列表确认条目与评论保留
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 选区工具栏出现；保存 toast；批注数 badge 更新
  - *Orientation:* 高亮框贴合选区；批注列表可定位页
  - *Focus & Operability:* 工具栏按钮可键盘/鼠标；Esc 关闭
  - *State Consistency:* 高亮与批注数/列表同步
  - *Durability:* 重开/重译锚点保留（重译部分未测）
  - *Recovery & Telemetry:* 保存失败保留草稿（代码审）；0 console error
- **Shortcut Counterfactual Exposed:** 只在选区时改状态、不写库/重开消失；或选区坐标错位
- **Execution & Result:** `not executed` — 本轮未在 Playwright 中做稳定跨行拖选；`passB` 代码审 + 历史 `acceptance.mjs` 声称 OCR 高亮/持久化（旧证据非本次）。解锁：用 Playwright mouse 拖选 `.textLayer` 文本或可访问选区，加 `seed` 注释后再验

### TC-19: 扫描 PDF 离线 OCR 并在阅读器/搜索中可见
- **Priority & Category:** `P1` — `signature-feature`
- **Contract & Evidence Basis:** `docs/CODEX.md:78-80`、`docs/VALIDATION.md` 扫描件；`observed run`（仅 Node 资产测试）
- **Preconditions & Realistic Input:** `samples/generated/scanned-page.pdf`（11MB 合成扫描页）；离线无网络
- **Discoverability & Semantic Operation:** 打开扫描 PDF → 阅读器提示“扫描页 · 一键 OCR”/胶囊“OCR 当前页”/“解析全文”
- **Connected Steps:** 1. 导入扫描 PDF 并打开 → 2. 无文字层时出现 OCR 提示 → 3. 点 OCR 当前页 → 4. 等待识别、出现可选中文字层/进度 → 5. 搜索识别文本；重开验证 blocks 持久
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* OCR 进度/完成/失败原因可见；>3s 有反馈/可停止
  - *Orientation:* OCR 文本层覆盖原页、可选中
  - *Focus & Operability:* 按钮/停止可用；不阻断其他页
  - *State Consistency:* 识别 blocks 进入索引/搜索；`document_text_status` 页数一致
  - *Durability:* blocks 写入 SQLite，重开仍可搜索（未验证）
  - *Recovery & Telemetry:* 失败页可重试；0 console error（未验证）；R-01/R-02 静态风险
- **Shortcut Counterfactual Exposed:** 用假文本/只改 UI 徽标；或 OCR 仅在前端 mock JS 不写 blocks
- **Execution & Result:** `not executed`（真 Electron OCR 本轮未跑）；旁证：`node scripts/test_offline_ocr.cjs` exit 0（`local_tesseract_recognizes_scanned_fixture` confidence 95, 349 chars，限制：仅合成英文扫描页，无中文/表格/公式/真实出版商扫描件）；日志 `logs/py-offline_ocr.log`。解锁：隔离库真 Electron OCR + 重启 + 搜索断言

### TC-20: 整篇翻译任务生命周期（失败/取消/重启/迟到结果）
- **Priority & Category:** `P1` — `draft-interruption`
- **Contract & Evidence Basis:** `docs/DESIGN.md` 任务状态与解读；`docs/VALIDATION.md` #5；`code-derived`
- **Preconditions & Realistic Input:** 需本地可用 BabelDOC 运行时可执行文件 + 模型 API（或项目约定 mock 引擎）；本环境未安装 BabelDOC/无真实 Key
- **Discoverability & Semantic Operation:** 阅读器 `翻译全文` / `翻译选项`（当前页/页码范围/全文）；任务中心进度/取消/重试；设置→模型与 API 配置
- **Connected Steps:** 1. 未配置引擎时出现配置入口提示 → 2. 配置假/真引擎 → 3. 启动全文翻译 → 4. 任务中心看排队/进度/取消 → 5. 删除正在翻译论文/关闭重开 → 6. 验证迟到结果不复活、失败可重试且不自动重复付费
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 启动即时排队/进度/阶段；>3s 可取消/停止；失败显示人话原因 + 重试
  - *Orientation:* 当前任务与论文关联；切换到其他论文不丢任务
  - *Focus & Operability:* 取消/重试/停止按钮可操作；重试前应有范围/费用确认（R-09）
  - *State Consistency:* 任务状态、版本列表、译文页计数一致；取消后不发布成功
  - *Durability:* 重启后活动任务标失败/可重试；已完成版本与缓存保留
  - *Recovery & Telemetry:* 失败保留原文/可重试；日志不泄密钥；0 console error
- **Shortcut Counterfactual Exposed:** 取消后迟到结果仍发布、删除后论文复活、进度假百分比/无取消
- **Execution & Result:** `not executed` — 无 BabelDOC/API 真实环境；后端生命周期由 `cargo test` 与 `scripts/test_release_reliability.py`（9 tests）覆盖部分，非本次 GUI 实跑。解锁：按 `docs/BABELDOC_BUNDLING.md`/测试脚手架提供或 mock approved BabelDOC + 受控假上游

#### P2 — 扩展与配置/系统集成（7 条；执行 3，未执行 4）

### TC-21: 目录树键盘折叠/展开与 ARIA
- **Priority & Category:** `P2` — `surface-ergonomics`
- **Contract & Evidence Basis:** `ux-acceptance-rubric.md` 键盘可达；`observed run`
- **Preconditions & Realistic Input:** 目录树含父/子目录（TC目录A/TC子目录）
- **Discoverability & Semantic Operation:** 聚焦 `role=treeitem` 的目录行；`ArrowLeft/ArrowRight/Enter/Space/ArrowUp/Down`
- **Connected Steps:** 1. 聚焦父目录 treeitem → 2. ArrowLeft 折叠 → 3. 检查子目录消失 → 4. ArrowRight 展开 → 5. 检查子目录恢复
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* `aria-expanded`/`aria-selected` 更新；子行显隐即时
  - *Orientation:* 当前行聚焦可见、不跑出滚动区
  - *Focus & Operability:* 纯键盘可完成；`role=treeitem` 且 `tabIndex=0`（每行可 Tab）
  - *State Consistency:* DOM 行与 `aria-expanded` 一致
  - *Durability:* 折叠状态仅会话内存（设计未要求持久）
  - *Recovery & Telemetry:* 0 console error
- **Shortcut Counterfactual Exposed:** 只做鼠标 chevron 点击，键盘 handler 缺失或只改样式不改树
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-13（`childHidden:true, childShown:true`）；`screenshots/lead/35-folder-tree-keyboard.png`

### TC-22: 新建标签异常输入与快速双击
- **Priority & Category:** `P2` — `chaos-concurrency`
- **Contract & Evidence Basis:** 本轮 diff `TagManager.tsx:75-90`；`observed run`
- **Preconditions & Realistic Input:** 标签管理弹窗；重复名 `tc标签`；新名 `并发标签` 快速双击“新建”；空白名
- **Discoverability & Semantic Operation:** `新标签名称` + `新建`（点击/Enter）
- **Connected Steps:** 1. 创建 tc标签 → 2. 再填 tc标签点新建 → 3. 填并发标签，双击新建 → 4. 检查列表出现次数与错误文案 → 5. 填空白看按钮 disabled
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 重复应显示清晰“已有同名标签”；双击不应产生重复/崩溃
  - *Orientation:* 错误/成功消息在弹窗底部可见
  - *Focus & Operability:* 空白时按钮禁用；输入可键盘
  - *State Consistency:* 列表/侧栏只有一个“并发标签”；重复未插入
  - *Durability:* 标签持久（重开仍在，TC-12 已验证 tc标签/实验标签）
  - *Recovery & Telemetry:* **错误文案暴露原始 IPC 包装（ISS-4）**；0 pageerror
- **Shortcut Counterfactual Exposed:** 双击触发两次 `tag_create` 或直接 SQLite UNIQUE 原始报错、重复标签出现在列表
- **Execution & Result:** `failed`（重复被拒但原始 IPC 错误）— **ISS-4**；`lead-e2e-report.json` TC-07b/TC-15（`occurrences<=2` 无重复/崩溃）；`screenshots/lead/16-tag-manager.png`、`38-tag-double-trigger.png`

### TC-23: 窄窗口 900×680 布局与关键 CTA 可见性
- **Priority & Category:** `P2` — `surface-ergonomics`
- **Contract & Evidence Basis:** `ux-acceptance-rubric.md` desktop resize；`observed run`
- **Preconditions & Realistic Input:** Windows/显示 1600×1000 内；用 Electron `BrowserWindow.setSize(900,680)` 模拟桌面窄窗；有 1 篇论文
- **Discoverability & Semantic Operation:** 观察库顶栏/搜索/导入/视图切换与侧栏
- **Connected Steps:** 1. 调整窗口 900×680 → 2. 量 `innerWidth/scrollWidth/clientWidth` → 3. 确认导入按钮/搜索框仍可见 → 4. 截图 → 5. 恢复 1400×880
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 布局响应式重排，无闪烁/溢出
  - *Orientation:* 导入/搜索/行操作在视口内
  - *Focus & Operability:* 顶栏与侧栏控件可点；不裁剪
  - *State Consistency:* 窗口大小不改变库状态
  - *Durability:* N/A
  - *Recovery & Telemetry:* 0 console error
- **Shortcut Counterfactual Exposed:** 固定 min-width 导致 CTA 被裁出视口/横向滚动条
- **Execution & Result:** `passed` — `lead-e2e-report.json` TC-14（`innerWidth:900, scrollWidth:900, clientWidth:900, hasImportCTA:true, hasSearch:true`）；`screenshots/lead/37-narrow-window.png`

### TC-24: 翻译配置保存/URL 校验/连接测试
- **Priority & Category:** `P2` — `error-recovery`
- **Contract & Evidence Basis:** `docs/DESIGN.md` 翻译入口配置；`docs/CODEX.md:84`；`code-derived`
- **Preconditions & Realistic Input:** 设置→`模型与 API（DeepSeek）`；输入非法 Base URL、缺失/错误 API Key、模型名；不实际付费
- **Discoverability & Semantic Operation:** Provider pills、Base URL/Key/Model/QPS/BabelDOC、保存配置、测试 API 连接、检查 BabelDOC、拉取模型列表
- **Connected Steps:** 1. 输入非法 URL/凭据保存 → 2. 观察字段错误/校验 → 3. 保存合法本地假端点配置 → 4. 点“测试 API 连接” → 5. 观察成功/失败人话提示与重启提示是否准确
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 保存/测试即时 pending/结果；失败给原因/修复建议，不回显 Key
  - *Orientation:* 错误定位到具体字段
  - *Focus & Operability:* 表单可键盘；BabelDOC 选择器仅 picker；R-20 提示路径输入限制
  - *State Consistency:* 保存后 `summary`/tab 状态与实际一致；热重载/重启提示准确
  - *Durability:* 重启后保留配置；密钥不进入 renderer/日志
  - *Recovery & Telemetry:* 错误脱敏（`translation-settings.cjs:342-350`）；不静默
- **Shortcut Counterfactual Exposed:** 只保存到组件 state；URL 不校验；错误显示原始 JSON/密钥
- **Execution & Result:** `not executed`（本轮不改真实凭据/不发起付费请求）；旁证：`cargo test` 中 `engine::tests::times_out_a_silent_engine_and_returns_actionable_error` 等通过；`app/tests/TranslationSettings.test.tsx` 13 tests 通过（Vitest）。解锁：隔离配置 + 本地假端点/假 BabelDOC 真 Electron

### TC-25: 完整备份创建、恢复至新库并重启
- **Priority & Category:** `P2` — `state-durability`
- **Contract & Evidence Basis:** `docs/VALIDATION.md` #7；`docs/DESIGN.md` 本地架构；`code-derived`
- **Preconditions & Realistic Input:** 隔离库含 PDF/目录/标签/笔记/批注/译文；备份目标选库外新目录；恢复目标选新目录
- **Discoverability & Semantic Operation:** 设置→`备份与恢复`→`创建完整备份`/`恢复到新库并重启`；native directory dialog
- **Connected Steps:** 1. 创建备份 → 2. 看返回路径/成功提示 → 3. 选备份目录恢复到新库 → 4. 应用重启后核对论文/目录/标签/批注/文件 hash/原库未动 → 5. 篡改 manifest/缺文件看失败恢复
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 创建/恢复进度和结果路径显示；错误为人话且原库保留
  - *Orientation:* 结果路径在设置卡片可见
  - *Focus & Operability:* 目录选择器/按钮可操作；恢复前有明确新库/保留原库说明
  - *State Consistency:* 恢复后数量/hash/分类/笔记一致
  - *Durability:* 重启后新库生效，原库未破坏
  - *Recovery & Telemetry:* 篡改/缺文件拒绝且不部分恢复（`backup.rs:100-141` 已有 Python 测试）
- **Shortcut Counterfactual Exposed:** 只复制 DB 不复制文件；恢复覆盖原库/解析 manifest 不校验 hash
- **Execution & Result:** `not executed`（GUI 未跑；需要 mock 目录对话框 + 重启流程）；旁证：`scripts/test_release_reliability.py` 9 tests 通过（含备份/恢复/篡改/路径遍历），`logs/py-release_reliability.log`。解锁：隔离库 + Playwright Electron 目录 mock

### TC-26: 云同步连接测试与双端往返
- **Priority & Category:** `P2` — `stream-stability`
- **Contract & Evidence Basis:** `docs/CLOUD_SYNC.md:18-35`；`code-derived` + Python transport tests
- **Preconditions & Realistic Input:** 本地 loopback WebDAV 或 Moto S3（真实 rclone）；配置同步/两套隔离库
- **Discoverability & Semantic Operation:** 设置→`云同步`：服务/地址/用户名/密码/前缀/自动同步/保存并同步/测试连接/冲突解决
- **Connected Steps:** 1. 填本地模拟服务并保存 → 2. 点“测试连接”观察报告 → 3. 启动同步 → 4. 第二库同步 → 5. 制造冲突并解决 → 6. 检查状态/冲突 UI 与远端对象
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 测试报告/进度/取消/错误可见；**当前代码测试连接成功也渲染空数值报告（R-12）**
  - *Orientation:* 冲突卡片/状态在云同步页签可见
  - *Focus & Operability:* 配置/保存/同步按钮可操作；远端凭据不回显
  - *State Consistency:* 两端论文/目录/标签/笔记/阅读位置/冲突一致；远端不残留 checks 垃圾（R-12）
  - *Durability:* 重启后配置与同步状态保留（safeStorage）
  - *Recovery & Telemetry:* 断网/限流/冲突可重试；日志不泄密
- **Shortcut Counterfactual Exposed:** 只在 UI 模拟“已同步”；或测试连接空报告/污染远端
- **Execution & Result:** `not executed`（GUI 未执行）；Python 12 tests 通过（WebDAV roundtrip/incremental/conflict/S3 profiles，`logs/py-cloud_sync.log`，报告 `python-reports/cloud-sync.json`）。真实坚果云/七牛/OSS 无账号 blocked。解锁：本地模拟服务 + Playwright Electron

### TC-27: Zotero 迁移 GUI 预检、选择集合与导入报告
- **Priority & Category:** `P2` — `core-journey`
- **Contract & Evidence Basis:** `docs/ZOTERO.md`、`docs/VALIDATION.md` #3；`observed run`（Python 合成库）
- **Preconditions & Realistic Input:** `tests/fixtures/zotero/` 合成 userdata 或真实 Zotero 目录副本；含附件/笔记/分类/缺失附件
- **Discoverability & Semantic Operation:** 导入菜单→`从 Zotero 导入`→选择目录→读取目录→选集合/复制附件→开始导入→查看报告/保存报告
- **Connected Steps:** 1. 选合成 Zotero 目录 → 2. 读取目录展示集合与条目 → 3. 选集合+开始导入 → 4. 查看报告（导入/更新/重复/附件/批注）→ 5. 再导入验证幂等 → 6. 核对原 Zotero 数据未改
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 读写/导入进度、完成后报告、错误项原因可见
  - *Orientation:* 报告在模态内可读；保存报告按钮可用
  - *Focus & Operability:* 目录选择/复选框/按钮可操作；关闭中途 import 可能留下后台导入（R-20/Task）
  - *State Consistency:* 导入条目/附件/分类/标签/笔记数量与报告一致；重复不新增
  - *Durability:* 重开仍在；原 Zotero 文件只读未改
  - *Recovery & Telemetry:* 缺附件/损坏 PDF 给出原因并可重试
- **Shortcut Counterfactual Exposed:** 直接 SQLite 复制不映射附件；二次导入重复建条目；改原 Zotero 数据
- **Execution & Result:** `not executed`（GUI 未执行）；Python 12 tests 通过（`scripts/test_zotero_migration.py`，含真实 schema/复制幂等/链接文件/原库只读，`logs/py-zotero_migration.log`，`python-reports/zotero-migration.json`）。解锁：隔离 Zotero fixture + Playwright Electron 原生目录 mock

#### P3 — 回归与跨端/环境（5 条；执行 2，未执行 3）

### TC-28: 目录树“全部展开/全部折叠”回归
- **Priority & Category:** `P3` — `surface-ergonomics`
- **Contract & Evidence Basis:** 本轮 diff 删除按钮（`FolderTree.tsx:94`）；`observed run`
- **Preconditions & Realistic Input:** 目录树含多层（TC目录A/TC子目录，或默认 5 目录）
- **Discoverability & Semantic Operation:** 查看目录区工具栏是否有“全部展开目录/全部折叠目录”按钮；逐节点折叠后尝试一键展开
- **Connected Steps:** 1. 扫描目录区可见按钮 → 2. 断言“全部展开/全部折叠”存在 → 3. 全部折叠 → 4. 全部展开
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 无批量按钮（仅单节点 chevron）；点击后无反馈
  - *Orientation:* 工具栏仅有“目录 · N”
  - *Focus & Operability:* 不能一键操作；只能逐节点
  - *State Consistency:* 批量状态未提供
  - *Durability:* N/A
  - *Recovery & Telemetry:* 0 console error
- **Shortcut Counterfactual Exposed:** 用移除按钮+改写单测（只测单节点）让旧测试全绿
- **Execution & Result:** `failed` — **ISS-5**；`lead-e2e-report.json` TC-07a（`treeActionCount:0`）、TC-13（`bulkButtons:0`）；`screenshots/lead/15-folder-tree-created.png`；`app/tests/citation-folder-interaction-50.test.tsx:80-83,95`

### TC-29: 默认列表速记入口可发现性
- **Priority & Category:** `P3` — `orientation-focus`
- **Contract & Evidence Basis:** `docs/LIBRARY_ORGANIZATION.md:9` 声称列表直接编辑速记；`observed run` + `code-derived`
- **Preconditions & Realistic Input:** 默认全新库（无 localStorage 列设置）；2 篇论文；表格默认视图
- **Discoverability & Semantic Operation:** 观察每行是否出现“速记/＋ 添加速记”；尝试按用户可见文本查找；查“显示列”/卡片/Inspector 入口
- **Connected Steps:** 1. 默认库视图看行 6 列 → 2. 在行内寻找速记按钮（超时）→ 3. 打开“显示列”看“一句话速记”/“阅读与速记” → 4. 打开卡片/Inspector 看字段
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 默认无任何提示指向“速记”；无按钮
  - *Orientation:* 速记入口不在默认首屏
  - *Focus & Operability:* 需额外两步（显示列预设/卡片/快速预览）才能编辑
  - *State Consistency:* 文档“直接显示在列表”与默认视图不一致
  - *Durability:* 列设置 localStorage（非库数据同步）
  - *Recovery & Telemetry:* 0 console error
- **Shortcut Counterfactual Exposed:** 把核心签名输入默认藏到列设置里且文档仍写“直接显示”，单测只测“打开列后能编辑”
- **Execution & Result:** `failed` — **ISS-6**；`lead-e2e-focus-report.json` F-01（默认行 cells/buttons 无速记、`clickError` timeout）；`screenshots/lead-focus/01-short-note.png`；`screenshots/lead/22-removed-row.png`；Pass A 未发现

### TC-30: 浏览器扩展真实浏览器采集
- **Priority & Category:** `P3` — `signature-feature`
- **Contract & Evidence Basis:** `browser-extension/*`、`docs/DESIGN.md` 浏览器采集；`code-derived` + VM/jsdom tests
- **Preconditions & Realistic Input:** 真实 Chrome/Edge（MV3）+ 桌面端开启浏览器采集 + 出版商/arXiv 页面/PDF
- **Discoverability & Semantic Operation:** 扩展 popup 点击采集；桌面端设置显示连接码；本地 loopback 接收
- **Connected Steps:** 1. 加载扩展 → 2. 桌面端启用并复制连接码 → 3. 扩展设置连接码 → 4. 在论文页点采集 → 5. 检查论文入库/PDF 下载/元数据 → 6. 失败/跨域 PDF 看提示
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* popup 显示成功/错误；桌面端论文出现
  - *Orientation:* popup 当前页选择/按钮清晰
  - *Focus & Operability:* 真实扩展 host 权限可用
  - *State Consistency:* 入库元数据/PDF 与页面一致；token 不泄露日志
  - *Durability:* 入库持久；重启后连接码/证书保持
  - *Recovery & Telemetry:* 跨域 PDF 下载失败有可操作提示（`background.js:114`）
- **Shortcut Counterfactual Exposed:** 只在 vm/jsdom 模拟；真实 MV3 host permission 不够导致 PDF 下载失败；或 token 被任意本地端口接收
- **Execution & Result:** `not executed`（本环境无 Chrome/Edge/显示浏览器）；旁证：Node `browser-extension.test.cjs`、`browser-connector.test.cjs` 通过（Vitest/Node 158 总通过）；`scripts/package_browser_extension.py` 可打包但只校验 6 文件名+MV3。风险：`manifest.json:7` 仅 `http://127.0.0.1/*` 而 `background.js:111` 跨源 fetch PDF。解锁：Chromium/Edge + 真实扩展加载

### TC-31: Android 伴侣端构建与安装
- **Priority & Category:** `P3` — `surface-ergonomics`
- **Contract & Evidence Basis:** `android/*`、`docs/ANDROID_CLIENT_EVALUATION.md`、`docs/SIGNING_AND_ANDROID_DISTRIBUTION.md`；`code-derived`
- **Preconditions & Realistic Input:** JDK 17 + Gradle 8.9 + Android SDK 35 + 设备/模拟器；当前环境均缺
- **Discoverability & Semantic Operation:** `gradle :app:assembleDebug`；安装 APK → 配对桌面 LAN URL/QR → WebView 打开伴读
- **Connected Steps:** 1. 构建 APK → 2. 安装启动 → 3. 输入/扫码配对 URL → 4. 打开论文库/PDF → 5. 检查返回/下载/令牌保存
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 构建/安装/配对/加载状态可见
  - *Orientation:* 手机/Pad 视口可读；WebView 导航可用
  - *Focus & Operability:* 返回/外链/下载可用；配对码可用
  - *State Consistency:* 与桌面 LAN allowlist 一致（当前 LAN allowlist 过宽，R-06）
  - *Durability:* 配对 URL 存 SharedPreferences（明文，受风险）
  - *Recovery & Telemetry:* 配对失败/断网可恢复/重扫
- **Shortcut Counterfactual Exposed:** Android README 声称 CI 有 android job/签名，但真实 workflow 没有；没有 gradlew/测试
- **Execution & Result:** `not executed` / `blocked` — 环境无 `java`/`gradle`/`sdkmanager`/`ANDROID_HOME`，无 `gradlew`；且 CI 当前无 Android job（`android/README.md:11,23` vs `.github/workflows/validate.yml:33,59`）。解锁：装 JDK17+Gradle8.9+SDK35 或补 wrapper/CI job

### TC-32: Windows 便携 ZIP 构建与打包后启动验证
- **Priority & Category:** `P3` — `surface-ergonomics`
- **Contract & Evidence Basis:** `README.md:5`、`docs/WINDOWS_TESTING.md`、`docs/PRODUCT_READINESS.md`、`.github/workflows/validate.yml`；`code-derived`
- **Preconditions & Realistic Input:** Windows runner（或 Windows 本机）+ `tools/windows` 运行时/BabelDOC + NSIS/ZIP 工具链；当前 Linux 无
- **Discoverability & Semantic Operation:** `npm --prefix app run package:windows` → 解压 → 启动 `moonlight.exe` → 导入 PDF/离线 OCR/菜单中文/内置 BabelDOC/未登录 Codex
- **Connected Steps:** 1. 构建 ZIP 与 manifest → 2. 解压启动真实 exe → 3. 导入/编辑/PDF 渲染/离线 OCR → 4. 检查内置 BabelDOC `--version`/签名 → 5. 查看 `verify_windows_package.py`/`windows.mjs` 报告
- **Perception Assertions (Surface-Adapted):**
  - *Feedback:* 构建/启动/导入/OCR 进度与结果
  - *Orientation:* 打包后窗口/菜单/阅读器正常
  - *Focus & Operability:* 中文菜单/快捷键/文件选择器正常；签名有效
  - *State Consistency:* manifest SHA/体积/BabelDOC 版本一致
  - *Durability:* 重启后库/配置保留（隔离）
  - *Recovery & Telemetry:* 缺运行库/OCR 资产时明确失败；0 page error
- **Shortcut Counterfactual Exposed:** CI 只 build/upload 不运行 `verify_windows_package.py`/`smoke_windows.py`/`windows.mjs`，且打包不检查 BabelDOC `tree_sha256`；文档却声称 CI #6 已验 ZIP 启动/OCR
- **Execution & Result:** `not executed` / `blocked` — 无 Windows 工具链/`tools/windows`/产物；CI 当前 `windows` job 不调用验证脚本（`validate.yml:95-136`）。旁证：`scripts/prepare_windows.py`/`prepare_babeldoc.py`/`package.mjs` 存在但本地未运行。解锁：Windows CI 接线并上传验证报告

### 4.4 合同 / AC 覆盖矩阵（无 SPEC，按合同来源映射）

| 合同来源/验收点 | 来源 `file:line` | 覆盖 TC | 结果 |
|---|---|---|---|
| 冷启动/空态引导与本地优先说明 | `docs/DESIGN.md:9-14`；`docs/PRODUCT_READINESS.md:17` | TC-01 | passed |
| 批量导入、分类拖动、标签、作者/DOI 搜索、状态、星标 | `docs/VALIDATION.md` 论文库与批注验收 #1 | TC-02/06/07/08/09 | passed（搜索/分类/标签/状态/星标） |
| 重复文件不生成重复受管副本 | `docs/VALIDATION.md` #2 | TC-03 | passed |
| 缺元数据/损坏文件仍可处理 | `docs/VALIDATION.md` #2/#边界 | TC-04 | passed（有反馈，但缺少具体原因） |
| 回收站恢复、重启后一致 | `docs/VALIDATION.md` #1 | TC-11/12 | **TC-11 failed（ISS-1）**；TC-12 passed |
| 原文/译文/对照切换、翻页、保留原页锚点 | `docs/DESIGN.md` 阅读工作流；`docs/VALIDATION.md` 阅读器验收 | TC-05 | 部分 passed（原文/翻页/返回；译文/对照/锚点未执行） |
| 文内引用/参考文献/跳转 | `docs/DESIGN.md` 阅读工作流；本轮 diff | TC-14/15/16 | **TC-14 failed（ISS-3）**；TC-15/16 not executed |
| 划词高亮/批注持久化 | `docs/VALIDATION.md` #4 | TC-18 | not executed |
| 扫描件 OCR/文字层/可查 | `docs/CODEX.md:78-80`；`docs/VALIDATION.md` | TC-19 | not executed（Node OCR 单测 passed） |
| 翻译任务范围/取消/失败不发布/重启恢复 | `docs/DESIGN.md` 任务状态；`docs/VALIDATION.md` #5 | TC-20 | not executed（后端/单测部分覆盖） |
| 整篇笔记/速记/目录/标签/阅读位置持久化 | `docs/VALIDATION.md` #4；`docs/LIBRARY_ORGANIZATION.md` | TC-10/12/29 | 笔记/目录/标签/位置 passed；速记默认发现 failed（ISS-6） |
| 备份/恢复/外部链接原件保护 | `docs/VALIDATION.md` #6/#7 | TC-25 | not executed（Python reliability 9 tests passed） |
| 云同步/冲突/真实服务 | `docs/CLOUD_SYNC.md`；`docs/VALIDATION.md` | TC-26 | not executed（Python 12 tests passed；真实账号 blocked） |
| Zotero 迁移/保留原库 | `docs/VALIDATION.md` #3；`docs/ZOTERO.md` | TC-27 | not executed（Python 12 tests passed） |
| 扩展采集/Android/Windows 分发包 | `browser-extension/`、`android/`、`docs/WINDOWS_TESTING.md` | TC-30/31/32 | not executed/blocked（见 §5.3） |
| 设置/错误/Key 安全/不泄露 | `docs/DESIGN.md` 本地架构；`ux-acceptance-rubric.md` | TC-17/22/24 | TC-17 passed；TC-22 failed（ISS-4）；TC-24 not executed；代码风险见 §2.2 |
| Pre-Code Gate/SPEC/UX-CONTRACT 完整流程 | `/home/bynshard/test-skill/.agents/skills/ux-requirements-spec/SKILL.md` | §3.5 | **缺失/不合规（规范/流程缺口）** |

---

## 5. Technical DoD、运行环境、限制与未执行/受阻项

### 5.1 技术预检（真实命令 / 退出码 / 日志 / 关键输出）

| 命令 | 退出码 | 关键输出 | 证据日志 |
|---|---:|---|---|
| `cd app && npm run build` | **0** | `prepare-ocr` + `tsc --noEmit` + `vite build` 成功；`✓ built in 375ms`；仅 chunk >500kB 警告 | `logs/app-build.log` |
| `cd app && npm test` | **0** | Vitest `Test Files 47 passed (47)`、`Tests 482 passed (482)`；Node tests `1..158`、`# pass 158`、`# fail 0` | `logs/app-test.log` |
| `cd core && cargo test --offline` | **0** | `running 246 tests`（42 个模块/单测汇总）→ `test result: ok. 242 passed; 0 failed; 4 ignored`（含 doc/bin 测试） | `logs/core-cargo-test.log` |
| `.venv/bin/python scripts/test_validation_gates.py` | **0** | `Ran 23 tests ... OK` | `logs/py-validation_gates.log` |
| `.venv/bin/python scripts/test_desktop_pdf_versions.py` | **0** | `Ran 3 tests ... OK` | `logs/py-desktop_pdf_versions.log` |
| `.venv/bin/python scripts/test_moonlight_cli.py` | **0** | `Ran 6 tests ... OK` | `logs/py-moonlight_cli.log` |
| `.venv/bin/python scripts/test_zotero_migration.py --report ...` | **0** | `Ran 12 tests ... OK` | `logs/py-zotero_migration.log`、`python-reports/zotero-migration.json` |
| `.venv/bin/python scripts/test_release_reliability.py` | **0** | `Ran 9 tests ... OK` | `logs/py-release_reliability.log` |
| `.venv/bin/python scripts/test_responsiveness.py` | **0** | `Ran 2 tests ... OK` | `logs/py-responsiveness.log` |
| `.venv/bin/python scripts/test_complex_pdf_fixtures.py` | **0** | 合成复杂/边界 PDF 对真实 Rust core 检查，`completed: true` | `logs/py-complex_pdf_fixtures.log` |
| `.venv/bin/python scripts/test_acceptance_regressions.py` | **0** | `{"ok": true, ...}`（公式标签/脚注/前置元数据分类等） | `logs/py-acceptance_regressions.log` |
| `.venv/bin/python scripts/test_cloud_sync.py --report ...` | **0** | `Ran 12 tests in 57.997s ... OK`（本地 WebDAV/Moto S3，真实 rclone） | `logs/py-cloud_sync.log`、`python-reports/cloud-sync.json` |
| `.venv/bin/python scripts/smoke_library.py` | **0** | `PASS: real PDF import/dedup, bounded list, per-page index, stable geometry, annotation version, favorite, trash/restore`；`PASS: Python compatibility backend ...` | `logs/py-smoke_library.log` |
| `.venv/bin/python scripts/audit_failure_paths.py --enforce --report ...` | **0** | 故障注入回归 JSON（`reproduced:false, passed:true` 等） | `logs/py-audit_failure_paths.log`、`python-reports/faults.json` |
| `.venv/bin/python scripts/audit_ai_context.py --enforce --report ...` | **0** | 页尾命中/AI 证据/伪造引用警告审计 JSON | `logs/py-audit_ai_context.log`、`python-reports/ai-context.json` |
| `node scripts/test_offline_ocr.cjs` | **0** | `local_tesseract_recognizes_scanned_fixture` status pass（confidence 95，349 chars）；限制：仅合成英文扫描页 | `logs/py-offline_ocr.log` |
| 可选：`node app/e2e/technical-logic-e2e.mjs` | **未运行** | 未改其用例；该脚本为未跟踪文件，Pass B 静态审计发现 **82 定义仅执行 80**、若干吞错/无条件断言、无 per-case 隔离；旧 `docs/validation/technical-logic-e2e-review.md` 的 82 blocked 已过时（libasound 已就绪），但直接引用并行 agent 的 30/50 结果也不作为本报告证据 | 见 §5.3；`passB/other-systems.md` §2.6 |

**未把“跑过”写成“通过”：** 所有 `exit 0` 仅证明该命令/脚本自身通过；例如 `test_validation_gates.py` 在缺少 pymupdf 时会 SKIP 并 exit 0（本环境有 pymupdf 2.3，23 tests 实际运行）；`run_local_acceptance.py` 的 benchmark 调用未加 `--enforce`（本报告未用其作为性能通过证据）。

### 5.2 真实桌面运行环境与隔离

- **主机：** Ubuntu 24.04（远端容器），16 核 31GB；无 sudo；Node v22.24.0、Rust cargo（`$HOME/.cargo/bin`）、Python 3.12.3（`/home/bynshard/paperReader/.venv`，pymupdf 2.3、moto/flask 等已装）。
- **显示：** Xvfb `DISPLAY=:188`（1600×1000×24，`/tmp/.X11-unix/X188`）；Electron 窗口 1408×880（Pass A/Lead 均为同一隔离显示）。
- **依赖：** `LD_LIBRARY_PATH="$HOME/.local/lib"` 提供 `libasound.so.2`；Electron 42.11.18 可真实启动；Playwright 1.64.1 `_electron` 驱动。
- **隔离：**
  - Pass A：`passA/run1/{library,userdata,config}`；
  - Lead E2E：`run/lead-e2e/{library,userdata,config}`；
  - Lead Focus：`run/lead-focus/{library,userdata,config}`；
  - 所有 `MOONLIGHT_LIBRARY`/`MOONLIGHT_USER_DATA`/`XDG_CONFIG_HOME` 均为上述绝对路径；未设置 `MOONLIGHT_HEADLESS`；未触碰 `~/.config` 或其他 agent 的 `/tmp/moon-*`。
- **OS 边界 mock（仅此）：** `dialog.showOpenDialog` 由 Playwright 在 Electron 主进程边界替换为返回指定 PDF 路径，并记录调用参数；未注入任何应用 state/DB/IPC 来伪造界面结果。报告内所有“导入”均为真实 Electron 主进程 `dialog:pick-pdfs` → sidecar 导入。
- **字体限制：** 系统无 CJK 字体（`fc-list` 无 Noto CJK/WenQuanYi），截图中中文为豆腐块；DOM/ARIA 文本完整，所有断言使用 `innerText`/ARIA/角色。真实 Windows 环境字体不影响；建议后续在 Linux 验收镜像安装 Noto Sans CJK 以提升截图可读性。
- **并行干扰：** 另有 agent 运行自己的 Electron/测试；本次未杀其进程；本报告仅使用自己的隔离目录/UID；快照 hash 全程未变。

### 5.3 未执行 / blocked 项与解锁条件

| 项 | 状态 | 原因 | 解锁条件 |
|---|---|---|---|
| 参考文献有效条目点击后的元数据解析/搜索回退（TC-15） | `not executed` | TC-14 参考文献提取为空，无行可点；真实 S2/Crossref 联网响应未测 | 修 `pdfReferences` fragment 合并；用稳定 mock 或真实网络 + 超时/失败注入 |
| PDF 文内引用/原生 Link 点击（TC-16） | `not executed` | 可见文本 `[5]` 在 PDF 文本层未定位到（0 实例）；未构造 Link 覆盖层坐标断言 | 使用已知含 Link 注释的 PDF + 可见文本/坐标命中；或增加可访问引用按钮 |
| 划词批注创建与持久化（TC-18） | `not executed` | Playwright 跨行拖选 PDF 文本层未在本次实现；无真实选区 | 用 mouse 拖选 plus 文本层坐标或注入用户级选区事件后保存/重开校验 |
| 扫描 PDF OCR 真 Electron（TC-19） | `not executed` | 未在 GUI 重跑 OCR；仅 Node Tesseract 资产/合成页单测通过；旧 `acceptance` 为历史声明 | 隔离库导入 `samples/generated/scanned-page.pdf`，真实点击 OCR，校验 blocks/搜索/重启；可加中文/表格样本 |
| 整篇翻译任务 GUI 生命周期（TC-20） | `not executed` | 无 BabelDOC 运行时/模型 API；`tools/windows` 不存在；未使用假 BabelDOC 做 GUI | 提供/mock approved BabelDOC 可执行 + 受控上游；测失败/取消/删除/重启/迟到 |
| 翻译配置校验/测试连接（TC-24） | `not executed` | 不改真实凭据、不发付费请求；需本地假端点 | 隔离 userData + 本地 HTTP 假模型端点 + mock BabelDOC |
| 备份/恢复 GUI（TC-25） | `not executed` | 需原生目录选择器 mock + 重启；本轮未跑 | Playwright mock `showOpenDialog` 选择备份/恢复目录；隔离库含数据 + 篡改 manifest |
| 云同步 GUI（TC-26） | `not executed` | 需 GUI 内启本地 WebDAV/Moto 并驱动 rclone；本轮仅跑 Python 12 传输测试 | 启动本地模拟服务 + Playwright Electron；真实坚果云/七牛/OSS 需账号（blocked） |
| Zotero GUI 迁移（TC-27） | `not executed` | 需 GUI 原生目录选择；本轮仅跑合成 fixture Python 12 tests | Playwright Electron mock 选择 `tests/fixtures/zotero`；真实用户旧库 blocked |
| 浏览器扩展真 Chrome/Edge（TC-30） | `not executed` | 环境无浏览器/扩展宿主；仅 vm/jsdom 测试 | 安装 Chromium/Edge + 加载扩展；真实出版商/arXiv 页 + 跨域 PDF 测试；修 `manifest.json:7` host 权限 |
| Android 构建/设备（TC-31） | `blocked` | 无 JDK17/Gradle/SDK/`ANDROID_HOME`/gradlew；CI 无 android job | 安装工具链或补 wrapper；若继续维护则恢复 CI job 并修正 README |
| Windows 便携包（TC-32） | `blocked` | 无 Windows runner/`tools/windows`/release 产物；CI 只构建不上传验证 | Windows CI 接线 `verify_windows_package.py`/`smoke_windows.py`/`windows.mjs` 并上传报告；校验 BabelDOC tree hash |
| 真实翻译质量（R02）/离线语义审查 | `not executed` | 人工 ≥50 语义片段/≥30 公式复核未做；`real-translation-20261228-r3` 自动检查在 denominator 132→99 变更后通过、manual=not_run；`finalize_real_acceptance.py:782`/`run_real_acceptance.py:317` 总 exit 0 | 冻结每轮 corpus 快照、完整披露 33 处修改、人工语义/排版复核、失败门禁非零退出 |
| 真实引用量联网（R13） | `not executed` | 本轮未调用真实 Crossref/S2（避免网络波动）；旧文档称超时；代码审 S2 URL 编码未真跑 | 受控网络测成功/未收录/429/超时/标识变更；缓存 0 与不写 0 验证 |
| 真实 Codex/模型登录与对话 | `not executed` | 无真实账号/额度；仅模拟 fixtures 单测通过；不发起付费请求 | 用户授权账号 + 按 `docs/CODEX.md` 验收真实浏览器登录→问答→停止→重启历史 |
| 旧报告 `technical-logic-e2e` 82 用例 | `not executed` | 未跟踪脚本（并行 agent 产生）；静态缺陷（82 定义/80 执行/吞错/无隔离）不宜作为门禁；libasound 已就绪，可修脚本后复跑 | 修复 TC-81/82、per-case 重启、序列化与断言后独立跑；不要修源码来让它绿 |

---

## 6. 全项目各子系统结论/风险（即便未全部执行，也基于代码与测试给证据）

### 6.1 子系统结论表

| 子系统 | 本次证据 | 结论/主要风险 |
|---|---|---|
| **Desktop React UI（`app/src` 69 文件）** | Pass A 10 步；Lead 20 个已执行 TC；Vitest 47 files/482 tests | 核心导入/阅读/搜索/组织/笔记/持久化总体可用、无 console 错误；**P0 回收站入口回归（ISS-1）**、删除无确认/焦点（ISS-2）、引用侧栏空提取（ISS-3）、原始 IPC 错误（ISS-4）、目录批量折叠移除（ISS-5）、速记默认隐藏（ISS-6）、已删标签滞留（ISS-7）；另有 `DocumentParsing` 二次任务卡锁、OCR 并发、引用竞态、AI 重复付费等静态风险 |
| **Electron 主进程/preload/IPC** | `app/electron/*` 全量白盒 + `node tests` 158 + 真实启动 | 沙箱/contextIsolation/导航白名单/外部链接 http(s) 限制/保存文本 realpath 防护/备份错误脱敏做得较好；`api:call` 白名单与 `api.ts`/core dispatch 对齐（新增 `tag_create` 正确）；**风险**：`dialog:import-paths` 任意 PDF 读取、20+ IPC 无 sender 校验、BabelDOC/rclone 环境/argv 密钥、LAN allowlist 过宽与 token/路径暴露、PDF 导出符号链接 containment、Identifier SSRF DNS 校验绕过；测试以 VM/regex 为主，缺真实 IPC 集成 |
| **Rust/SQLite core（23–25 文件）** | `cargo test --offline` 242 pass/4 ignored；Python reliability/zotero/cloud/audit/smoke 全 exit 0 | 事务/去重/回收站恢复后端/迁移/备份恢复/同步合并/引用解析/Zotero 快照等实现扎实且有真实 SQLite/临时文件测试；**风险**：`purge`/sync pull/Zotero commit 持全局 conn 锁做文件 IO（卡顿回归 BUG-02 类）、`refresh_metadata` 不持久化 citation 字段、标签大小写重复、Web 元数据导入事务边界、若干 `let _`/空 catch；PDF metadata 新变更（Crossref citation + Semantic 兜底）单测通过但真实网络/S2 编码未验 |
| **Browser extension + local bridge** | 源码审 + Node/Vitest 测试；无真实浏览器 | MV3 权限最小化、loopback-only、Origin/token 恒时比较、字段白名单/临时文件 0600 设计良好；**风险**：manifest 仅 `http://127.0.0.1/*` 难跨域下载出版商 PDF、token 明文存本地、无真实浏览器 E2E、打包校验浅、CI 不打包 |
| **Android** | 源码审；环境缺 JDK/Gradle/SDK | 单 Activity WebView 伴侣壳（906 行）+ Gradle 配置，无 wrapper/无测试/无 CI job；`android/README.md:11,23` 声称 CI android job/release signing 与当前 `.github/workflows/validate.yml`（仅 `checks`/`windows`）矛盾；不可构建/无 APK 证据 |
| **Python tools/scripts + `moonlight/`** | 13 套脚本真实运行 exit 0（validation gates 23、zotero 12、release reliability 9、cloud 12、desktop pdf 3、cli 6、responsiveness 2、smoke/audit/OCR 等） | 质量门禁脚本覆盖真实故障/同步/迁移/校验，测试价值高；**风险**：多个假绿机制（`run_local_acceptance` 调 benchmark 无 `--enforce`、`finalize_real_acceptance`/`run_real_acceptance` 恒 exit 0、`test_validation_gates` 缺 pymupdf SKIP exit 0、`eval_mobile_*` 缺输入 exit 0、`generate_tc200_execution` 硬编码 154 passed）；真实翻译验收 denominator 132→99 变更只披露 6/33；脚本不在 CI |
| **E2E runners（`app/e2e/*`）** | 静态审计 + 本报告自写脚本真实执行 | `acceptance.mjs` 相对扎实但 `desktop.json` 与当前源不符（`trash_restore_via_ui:pass` vs 无按钮；`ai_history_restored:true→false` 未断言）；`real-workflow-100` 96–100 自指/多处仅点击无断言，产物 100/100 与并行运行 89/100 冲突；`technical-logic-e2e` 未跟踪、82 定义只跑 80、吞错/无隔离；`visual-check` 全 mock 不失败；`windows.mjs`/`verify_windows_package.py`/`smoke_windows.py` 为死代码 |
| **CI / Windows 打包** | `.github/workflows/validate.yml` 审阅；无法本地跑 Windows | `checks` job 跑 Rust/Vitest/Node/build；`windows` job 只下载运行时+打包+上传 ZIP，不跑任何包后验证/冒烟/OCR E2E；`package.mjs` 不校验 BabelDOC `MANIFEST.json.tree_sha256`；README/CI #6 声称无法从当前 workflow 复现；无 PR 触发 |
| **文档/旧报告/规范流程** | 见 §6.2；`docs/spec gap` | 文档大量过时/互相矛盾（Android CI、Windows CI #6、PRODUCT_READINESS R01/R02、CLOUD_SYNC 批大小/测试数、ZOTERO 批大小、CODEX API 历史、BABELDOC CI 描述、LIBRARY_ORGANIZATION 速记/回收站）；无 SPEC/UX-CONTRACT；旧 `technical-logic-e2e-review.md` 的 UNVERIFIED 过时且对应脚本为未跟踪；`tests/real-user-interaction-200.md` 是诚实计划包但 `tc-200-execution` 声称 154 passed 来自硬编码映射 |

### 6.2 文档声称 vs 实际/证据矛盾（重点，按严重度）

| 声称 | 实际/证据 | 影响 |
|---|---|---|
| `android/README.md:11,23`：CI `validate.yml` 有 android job，支持 `ANDROID_KEYSTORE_BASE64` 签名 APK/AAB | `.github/workflows/validate.yml` 只有 `checks`（:33）与 `windows`（:59）两个 job，无 android/gradle；`app/build.gradle:17-20` 读取 `MOONLIGHT_ANDROID_*`；`docs/SIGNING…:3,72` 亦说 Android 不在当前流水线（`:130` 又自相矛盾） | **高**：虚假 CI/发布能力 |
| `README.md:5`、`docs/PRODUCT_READINESS.md:17`：Windows CI #6 已通过真实 ZIP 启动/PDF 渲染/离线 OCR | 当前 `windows` job 只构建/上传 ZIP（`validate.yml:95-136`），不运行 `app/e2e/windows.mjs`、`smoke_windows.py`、`verify_windows_package.py`；无 Windows 产物在仓库 | **高**：不可复现的验收声称 |
| `docs/ACCEPTANCE_20261101.md:14`、工作树 `artifacts/validation/acceptance-20261101/desktop.json`：`trash_restore_via_ui:pass` | 当前 `App.tsx:782-784` 已无“回收站”导航项，`app/e2e/acceptance.mjs:255` 仍 `getByRole('button',{name:'回收站',exact:true})`，该脚本在当前工作树必然失败；JSON 与源码矛盾 | **高**：证据未随源码更新；且 `desktop.json` `ai_history_restored` 在工作树 diff 中 `true→false` 而 `completed:true`，`acceptance.mjs:248` 只记录不断言 |
| `docs/LIBRARY_ORGANIZATION.md:9`：“逐篇点击速记…速记直接显示在列表”；“移除关联可在单篇编辑资料中处理” | 默认表 `PaperTable.tsx:66` 隐藏 `short_note` 列；新增批量“移除分类 / 标签”但文档未更新 | **中–高**：用户发现性与文档不符 |
| `docs/PRODUCT_READINESS.md:3,34,114,142,155`（基线 `744431d`）：无 BabelDOC 运行时/需手动安装/保存后重启/无测试连接；API 无流式；阅读位置主要 localStorage；不同记录合并未做 | 当前代码：打包含 BabelDOC（`package.mjs:35-40`）、热重载（`translation-settings.cjs:427-469`）、测试连接按钮存在（`TranslationSettings.tsx:236`）、API 流式/取消（`ai-service.cjs:108-126`）、阅读位置在 SQLite 且同步（`core/src/sync.rs:33`）、`merge_papers` 已实现（`organization.rs:347`）；但 Windows 包产物仍可验性缺口 | **中–高**：陈旧基线/现状误导 |
| `docs/CLOUD_SYNC.md:5,47`：8 项云测试通过；合并按 50 条一批短事务 | 实际 `test_cloud_sync.py` 12 tests；`sync.rs:500-535` 单事务应用全部变更并内含文件安装 | **中**：数量与批处理描述过时 |
| `docs/ZOTERO.md:55`：每 100 条提交事务 | `zotero_local.rs:573` `IMPORT_BATCH=25` | **中**：文档漂移 |
| `docs/CODEX.md:70,84,92`：API 不附历史；tab 名“翻译 API 与 PDF 引擎”；保存后提示重启；API 流式未定 | API 已附历史（`ai-service.cjs:89-95`、`ai.rs:1381-1394`）；实际 tab 名“模型与 API（DeepSeek）”；配置热重载（`TranslationSettings.tsx:101`）；API 已有流式/取消（`ai-service.cjs:108-126`） | **中**：文档过时 |
| `docs/WINDOWS_TESTING.md:21,29`、`docs/BABELDOC_BUNDLING.md:73-79`：CI 不跑单元/集成测试 | `validate.yml:52-57` `checks` job 实际跑 `cargo test --locked`、`npm test`、`npm run build`（自 `ed84ea2` 起） | **中**：低估 CI 检查而高估包后 E2E |
| `docs/CLOUD_SYNC.md:18` 测试连接 UI | `CloudSync.tsx:86` 在 `{read_write_verified:true}` 时渲染“收到 次变更，本次上传 项记录、 个变化文件。”（空数值）；`sync.rs:166-170` 还会在远端创建并删除 `checks/` 目录 | **中**：运行观察代码缺陷（R-12），需真运行复现 UI |
| `docs/validation/technical-logic-e2e-review.md`：82 用例因 libasound 阻塞/UNVERIFIED | `libasound.so.2` 现已就绪、可启动 Electron；但该 82 用例脚本 `app/e2e/technical-logic-e2e.mjs` 是**未跟踪**文件、82 定义只 `await run` 到 TC-80、多处吞错/无断言/无 per-case relaunch；工作区还有并行 agent 的不同时间/状态运行产物（30/50/REJECTED），不可直接当作本报告结论 | **高**：旧结论过时；脚本自身需修后才可作为门禁 |
| `tests/real-user-interaction-200.md:6`：200 用例全部 `not executed` 计划包 | `artifacts/validation/tc-200-local-20261229/tc-200-execution.json` + `scripts/generate_tc200_execution.py:16-67` 把 154 条标 `passed`（硬编码 ID 集合，如 TC-001 声称 real-workflow-100 覆盖但该 runner 从不测空库） | **高**：执行映射夸大，不能作为已验收证据 |
| `docs/validation/citation-folder-50.md:7,51`：50/50 passed、`observed run` | 实际是 50 个 Vitest 组件/解析单测（mock api，未跑 Electron/DB），且 `citation-folder-interaction-50.test.tsx` 在工作树被修改；文档头也写 live Electron not executed | **中**：组件通过被写成 observed run |
| `artifacts/validation/local-acceptance-20261228` / `tc-200-local-20261229` | 来自 dirty tree `0c75c51` / `0e60319`，当前 HEAD `64347cd`；`local-acceptance-20261228/commands.sh` 有 `benchmark_import_10k.py` 但当前 `run_local_acceptance.py:172-193` 无该步；当前矩阵不含 `--enforce` | **中**：证据不可复现于当前 HEAD |
| `docs/BABELDOC_BUNDLING.md:91`：ZIP SHA/文件数/字节写入 `release/manifest-windows.json` | `package.mjs:56` manifest 无这些键；BabelDOC 细节在 `tools/windows/babeldoc/MANIFEST.json`；打包也不校验 `tree_sha256` | **低–中**：完整性缺口 |

### 6.3 测试覆盖缺口（高价值）

1. **回收站入口无任何 App 级测试**：`app/tests/Library.test.tsx:50-76` 直接传 `trashed` prop 绕过导航；`app/tests/App.test.tsx:77-81` 改点快捷筛选星标，不检查侧边栏；删除导航项后全部单测仍绿。
2. **新标签创建无 UI/IPC/核心集成测试**：`TagManager.test.tsx:4` mock 未包含 `tagCreate`；`TagManager.tsx` Enter 的 IME 防护未测。
3. **移除归类仅回调级测试**：`Library.test.tsx:41` 只断言 `onOrganizeRemove` 被调用；`OrganizePapers` 的 `initialMode="remove"` 从 App 打开路径未测。
4. **目录批量展开/折叠测试被改写**：`citation-folder-interaction-50.test.tsx:80-83,95` 从批量按钮改为单节点，回归被掩盖。
5. **参考文献提取测试只覆盖理想单 span/短假数据**：`PdfPane.test.tsx:347-360` 100% 重合单个 `.textLayer span`；`Reader.test.tsx:72-91` 直接调用 mock pane `onTextReference` 绕过 PdfPane；无真实 attn/hybridflow 多 fragment、长 span、最左引用、并发点击测试。
6. **Electron 主进程 IPC 无运行时集成测试**：`app/tests/electron-close-flush.test.cjs` 只正则读 `main.cjs`/VM 跑 `preload.cjs`；20+ `ipcMain.handle`、sender 校验、`dialog:import-paths` 来源、PDF 导出符号链接、协议 handler 无真 Electron 测试。
7. **多端 E2E/CI 缺口**：CI 不跑任何 Python 审计/基准/扩展打包/Electron/Windows E2E；`verify_windows_package.py`、`smoke_windows.py`、`app/e2e/windows.mjs` 无调用者；Android 无 job/测试；扩展无真实浏览器/CI；`run_local_acceptance` 不强制性能预算。
8. **假绿/自指用例**：`real-workflow-100.mjs:109-113` 5 条自指元检查，搜索/导航/翻页/高亮多处只点击 sleep；`technical-logic-e2e.mjs` 定义 82 跑 80、TC-01/02 相同、吞错；`generate_tc200_execution.py` 硬编码 154 passed；`test_validation_gates.py` 缺 pymupdf 时 SKIP exit0；`finalize_real_acceptance.py`/`run_real_acceptance.py` 恒 exit0。

### 6.4 建议的优先修复顺序（供后续 `fix-and-rerun` 使用；本次 audit 不改码）

1. **P0（阻塞发布）**：恢复回收站可见入口（侧栏“回收站”或 `QUICK_FILTERS`/库工具栏“回收站/已删除”+ 恢复/清空/永久删除；`App.tsx:782-784`、`Library.tsx:18-25`），并在 `trashed` 视图补齐空态文案；增加 App 级回归测试（真从导航进入恢复）。
2. **P1**：删除行菜单/批量栏加确认或 Undo；`PaperTable.tsx:281` 确认框传 `danger:true` 使焦点落到“取消”；`trash`/`trashMany` 同步处理已打开阅读器标签（关闭或标记已删）。
3. **P1**：修 `pdfReferences` 行重建（按 y 坐标合并同一行 fragment，或先得到整行文本再匹配 `[n]`），并加真实 attn/hybridflow 多 fragment 提取测试；修好后再验 TC-15/16 与引用竞态。
4. **P2**：统一 UI 错误为 `cleanIpcError`/领域错误（至少 TagManager/CloudSync/DuplicateFinder/TaskCenter/IdentifierImport）；修 `DocumentParsing` 二次任务卡锁与 OCR 并发；修 `refresh_metadata` citation 字段/大小写标签等数据一致性；给 `CloudSync` 测试连接修报告模板。
5. **P2/P3**：补回目录树“全部展开/全部折叠”并恢复测试；让默认视图可见速记入口（或更新文档/空提示）；处理安全边界（`importPaths` 来源校验、IPC sender 统一守卫、子进程环境清洗/argv token、PDF 导出 realpath、Identifier DNS 校验、LAN allowlist）。
6. **流程与证据门禁**：补根 `SPEC.md`/`UX-CONTRACT.md` 并跑通 `validate_spec.py --require-approved`；修/停用过期 artifact 与自指 E2E；CI 接入 Python 审计/扩展打包/Windows 包后验证；在所有报告标注 HEAD/dirty/显示环境；Android README/CI 声称对齐；`App.e2e/acceptance.mjs` 对 `ai_history_restored` 加断言或移除该记录。

---

## 7. 证据清单与校验

- **报告：** `/home/bynshard/paperReader/docs/validation/real-user-interaction-review-20261229.md`
- **证据目录：** `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/`
  - `passA/`：`passA.mjs`、`helpers.mjs`、`passA-observations.md`、`passA-result.json`、`passA-run.log`、`screenshots/`（33 张）、`ui-dumps/`、`probe-artifacts/`
  - `passB/`：`app-core.md`、`app-features.md`、`electron-core.md`、`other-systems.md`
  - `screenshots/lead/`（31 张）、`screenshots/lead-focus/`（7 张）
  - `scripts/`：`lead-e2e.mjs`、`lead-e2e-focus.mjs`、`probe_refs.mjs`、`run_python_tests.sh`
  - `lead-e2e.log`、`lead-e2e-report.json`、`lead-e2e-focus.log`、`lead-e2e-focus-report.json`、`lead-e2e-stdout.log`
  - `logs/`：`app-build.log`、`app-test.log`、`core-cargo-test.log`、`py-*.log`、`python-tests-summary.log`、`probe-refs-attn.log`、`probe-refs-hybridflow.log`、`spec-gap-probe.log`
  - `python-reports/`：`zotero-migration.json`、`cloud-sync.json`、`faults.json`、`ai-context.json`
- **证据边界声明：**
  - 本报告所有“passed/failed/observed”结论来自上述命令与真实 Electron/Node 运行或明确标注的代码审阅；旧报告（`tests/real-user-interaction-200.md`、`docs/validation/technical-logic-e2e-review.md`、`docs/validation/citation-folder-50.md`、`docs/ACCEPTANCE_20261101.md`、`artifacts/validation/*`）仅作为**待核实声称**引用，未覆盖/删除；未修改测试使其变绿，未修改应用源码。
  - 代码行号基于本报告开始/结束快照 `HEAD=64347cd...` + 工作树 diff hash `1eebbca...`；并行 agent 若继续改工作树，行号/结论可能需要按新快照复核。
  - 未执行项与 blocked 原因/解锁条件见 §5.3；不得将本报告的未执行项当作已通过。
- **校验器：** 按任务要求运行
  `python3 /home/bynshard/test-skill/.agents/skills/real-user-interaction-testing/scripts/validate_acceptance.py docs/validation/real-user-interaction-review-20261229.md`
  的完整输出保存于 `artifacts/validation/real-user-interaction-review-20261229/validate_acceptance.txt`；期望输出 `[ACCEPTANCE GATE: VALID]`（写后已重跑确认）。

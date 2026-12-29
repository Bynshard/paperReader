# Moonlight 全项目端到端 Review

## 1. Executive Gate Summary

- **结论**：当前不能作为已验收版本。技术单测和构建通过，真实 Electron 工作流 100 场景通过 89、失败 11，且回收站恢复入口缺失。
- **覆盖面**：Electron/React 桌面端、Rust/SQLite 核心、PDF 阅读/OCR、翻译任务、AI、云同步、备份、Zotero、LAN/PWA、浏览器扩展、Python 兼容入口和 Android 源码。
- **Action Policy**：`audit`。本次不修改应用源码。
- **SPEC 状态**：仓库没有 `SPEC.md` 或 `UX-CONTRACT.md`，因此以项目 README、`docs/PRODUCT_READINESS.md`、`tests/real-user-interaction-200.md`、现有 E2E runner 和源代码作为审查依据。

### Evidence Block
- **Verdict:** `REJECTED`
- **Mode & Surface:** `Scope: full` | `Action Policy: audit` | `surface_profile: desktop` | `audience_mode: general`
- **Contract & Git State:** `SPEC: None` | `UX-CONTRACT: None` | `Git SHA / dirty state: 64347cd643c69766e8ec224e15b90e32c9379767, dirty with modified application files and untracked validation artifacts`
- **Pass A Isolation:** `isolated-subagent`
- **Technical DoD Precheck:** `cd app && npm run build -> exit 0; cd app && npm test -> exit 0, 482 Vitest + 158 Node; cd core && cargo test -> exit 0, 242 passed / 4 ignored; python3 -m compileall -q moonlight scripts -> exit 0; python3 -m unittest discover -s scripts -p test_*.py -v -> exit 0, 67 passed; scripts/test_complex_pdf_fixtures.py -> exit 0; cargo fmt --all -- --check -> not runnable, cargo-fmt missing`
- **Live Launch & Target:** `node artifacts/validation/full-project-review-20261229/real-workflow-100.mjs` under `DISPLAY=:187` and isolated `MOONLIGHT_LIBRARY` -> exit 1, real Electron launched and completed 100 connected steps with 89 passed and 11 failed. The original no-display run was also recorded as blocked by `libasound.so.2` in `first-launch.json`.
- **Execution Accounting:** `P0: 1/4 executed` | `P1: 0/2 executed` | `P2/P3: 0/0 executed` | `Fix rounds used: 0`
- **Artifacts:** `/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/real-workflow-100/report.json`, `/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/real-workflow-100.log`, `/tmp/moon-cold-audit/01-empty.png`, `/tmp/moon-cold-audit/10-library.png`, plus the initial blocked run in `/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/first-launch.json`

### Deterministic Gate

- Technical DoD is green for the configured build and unit-test commands.
- The desktop runtime was later launched under an isolated virtual display and Pass A produced screenshots. The connected workflow still failed 11 of 100 cases, including the P0 recovery path for the trash view.
- The verdict is `REJECTED` because a P0 recovery journey failed and the user-visible recovery flow is undiscoverable.
- The original missing `libasound.so.2` run remains an environment limitation for the default shell, but it is no longer the only gate result.

## 2. Defects and Fix-Loop Ledger

### ISS-01: 回收站没有任何用户可发现的入口
- **Status:** `open`
- **Severity & Dimension:** `P0` — functional / state-durability
- **Taxonomy:** `state-durability`
- **Hard Blocker:** `yes (undiscoverable core recovery flow)`
- **Triggered Case & Location:** `TC-05` — `app/src/App.tsx:782-784`, `app/src/Library.tsx:17-27`
- **Reproduction Steps:**
  1. 从论文行或批量工具把论文移入回收站。
  2. 在侧栏和库顶部快捷筛选中寻找“回收站”。
  3. 检查当前源码中所有 `kind: "trash"` 的入口。
- **Expected User Experience:** 移入回收站后，用户能从可见导航进入回收站，恢复论文或确认永久删除。
- **Observed Behavior:** 当前 dirty 版本的 `navItems` 只保留“全部论文”。`QUICK_FILTERS` 只有全部、未读、在读、已读、已有译文和星标。`kind: "trash"` 只用于内部状态和渲染判断，没有用户可见的导航或快捷筛选入口。确认文案还承诺“可以在回收站中恢复”，但普通用户无法到达该视图。
- **Evidence Artifact:** `/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/real-workflow-100/report.json` cases 23, 24, 25, 78, 79 and 80; `/home/bynshard/paperReader/app/src/App.tsx:782-784`; `/home/bynshard/paperReader/app/src/Library.tsx:17-27`
- **Fix & Rerun Verification (`fix-and-rerun` only):** `N/A (audit mode)`

### Proposed Code-Derived Risks

这些风险有源代码证据，但因为 Electron 没有启动，不能标成已执行的用户观察结果。

| Risk | Evidence | Priority | Why it matters |
|---|---|---:|---|
| 自动同步失败被静默吞掉 | `app/electron/sync-settings.cjs:20-23` 的定时器使用空 `catch {}` | P1 | 网络、凭据或服务故障时没有即时可操作反馈，用户可能误以为自动同步成功。 |
| 同步设置回滚失败被静默吞掉 | `app/electron/sync-settings.cjs:31-37` 的 `restoreFile` 把恢复写盘错误丢弃 | P1 | 运行中的配置与下次启动读取的配置可能不一致，恢复失败也没有单独提示。 |
| 删除全部标签不是事务操作 | `app/src/TagManager.tsx:68-73` 逐个调用 `api.tagDelete` | P1 | 中途失败会留下部分删除，界面不显示已完成数量，也没有撤销或重试边界。 |
| 分类移除模式仍使用“添加到目录”的 ARIA 标签 | `app/src/OrganizePapers.tsx:51-55` | P2 | 屏幕阅读器用户会得到与当前操作相反的控件语义。 |
| 设置刷新错误被静默忽略 | `app/src/SettingsModal.tsx:80-83`, `app/src/App.tsx:205-207` | P2 | 保存后状态摘要刷新失败时，用户可能继续看到旧状态而没有恢复提示。 |
| Android 不能在当前环境构建 | `android/` 没有 `gradlew`，系统也没有 `gradle` | P1 | Android surface 没有可执行构建证据，不能宣称平板端可发布。 |
| 高命中全文搜索性能仍是项目已知缺口 | `docs/PRODUCT_READINESS.md:R05`, `docs/SCALE_RESULTS.md` | P1 | 现有单元测试通过不代表万篇库的真实 Windows P95 已达到 200ms 门槛。 |
| BabelDOC 安装、真实账号、旧库升级、真实云服务仍未闭环 | `docs/PRODUCT_READINESS.md:R01-R08` | P0/P1 | 这些是发布前真实环境验收项，协议替身和本地测试不能替代真实供应商或旧库验证。 |

## 3. Signature Feature Inventory and Code Audit

| Surface / capability | Implementation anchors | Evidence status |
|---|---|---|
| 本地 PDF 导入、去重、元数据补全 | `app/src/App.tsx`, `app/electron/import-batches.cjs`, `core/src/library.rs`, `core/src/pdfmeta.rs` | 技术测试通过，真实 Electron 工作流已运行 |
| 目录、标签、批量整理、速记和过滤 | `app/src/FolderTree.tsx`, `FolderManager.tsx`, `TagManager.tsx`, `OrganizePapers.tsx`, `Library.tsx` | 技术测试通过，回收站入口为 open blocker |
| PDF 阅读、双栏译文、文内查找、内部链接和引用预览 | `app/src/Reader.tsx`, `app/src/PdfPane.tsx` | 代码存在，100 步工作流覆盖了基础阅读、定位、缩放和引用回跳 |
| OCR、批注和导出 | `app/src/DocumentParsing.tsx`, `PdfPane.tsx`, `core/src/pdf_export.rs` | 协议/单测通过，真实 Electron 覆盖 OCR 和批注基础路径，完整导出故障矩阵仍未执行 |
| 翻译任务中心与取消/重试 | `app/src/TaskCenter.tsx`, `core/src/engine.rs`, `core/src/library.rs` | 技术测试通过，真实工作流覆盖任务栏和译文 pane，长时间失败/取消矩阵仍未执行 |
| AI 上下文、流式问答、引用跳转和历史 | `app/src/Reader.tsx`, `app/electron/ai-service.cjs`, `core/src/ai.rs` | 协议替身、核心测试和本地 Electron fixture 通过，真实账号未执行 |
| 云同步、冲突处理和密钥存储 | `app/src/CloudSync.tsx`, `app/electron/sync-settings.cjs`, `core/src/sync.rs` | 本地测试通过，真实供应商未执行 |
| Zotero 迁移 | `app/src/App.tsx`, `core/src/zotero_local.rs` | 核心测试通过，真实旧库未执行 |
| LAN/PWA 与浏览器扩展 | `core/src/server.rs`, `app/src/api.ts`, `browser-extension/*` | 静态和协议测试存在，设备与浏览器真实交互未执行 |
| Python 兼容入口 | `moonlight/*.py` | Python compileall 通过，完整兼容 RPC 运行未执行 |
| Android 端 | `android/app/*` | 当前环境无 Gradle wrapper 和 Gradle，未构建 |

### Anti-pattern scan

- 没有发现 Web/Desktop 使用 `window.alert`, `window.confirm` 或 `window.prompt`。
- 没有发现明显的空按钮处理器或纯内存替代核心持久化的主路径。
- 发现 `sync-settings.cjs:21` 的空 `catch {}`，列入上面的 code-derived risk。
- 发现多处 `localStorage` 保护性 `catch`。这些是偏好设置降级路径，尚未证明造成核心数据损失。
- 模态框存在统一的焦点初始定位、Tab 循环、Esc 关闭和破坏性确认安全焦点实现，仍需桌面运行验证。

### Benchmark evidence reused

仓库已有的 `tests/real-user-interaction-200.md` 记录了 Zotero Reader、Paperless-ngx、Okular 的定向参考和完整用户旅程。没有新增外部依赖或把竞品行为当成 Moonlight 的已通过证据。采用的检查重点是导入失败项保留、PDF 批注上下文、取消/恢复、重复项提示和用户可见的回收流程。

## 4. Screen-vs-Code Reconciliation and TC Ledger

### Reconciliation table

| Goal | Visible affordance | Code transition | Status | Coverage |
|---|---|---|---|---|
| 从空库导入第一篇论文 | “导入”或空状态“导入 PDF” | `Library.tsx` -> `App.tsx` -> import RPC -> `core/src/library.rs` | `derived`, live executed in fixture workflow | TC-01 |
| 搜索并回到论文库 | 论文搜索框、快捷筛选 | `App.tsx` query/filter -> React Query -> SQLite search | `derived`, live executed in fixture workflow | TC-02 |
| 组织目录和标签 | 目录管理、标签管理、批量整理 | modal -> API -> transactional core operations | `derived`, live executed in fixture workflow | TC-03 |
| 阅读、OCR、批注、翻译 | Reader 工具栏、任务中心 | Reader/PdfPane -> sidecar -> core jobs | `derived`, live executed in fixture workflow | TC-04 |
| 移入回收站后恢复 | 代码有移入和恢复方法，当前没有可见回收站入口 | `trash`/`restore` RPC exists, navigation missing | `contested / missing`, observed in cold pass and workflow | TC-05 |
| 配置 AI、翻译与云同步 | 设置与状态 | settings modal -> Electron services -> core | `derived`, live executed in fixture workflow | TC-06 |
| 浏览器采集和 LAN 伴读 | 连接设置、配对页面、扩展弹窗 | extension -> loopback connector -> core server | `derived`, live executed in fixture workflow | TC-07 |

### Connected cases

#### TC-01: 空库导入、去重、刷新和重启
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-001/003/016/017 | `app/src/Library.tsx:353-466`
- **Preconditions & Realistic Input:** 隔离空库。使用带空格和 Unicode 的 PDF 路径，再重复导入并中途取消一次文件选择。
- **Discoverability & Semantic Operation:** 通过空状态“导入 PDF”或“导入”菜单完成，不使用私有选择器。
- **Connected Steps:** 1. 冷启动并找到导入 CTA。 2. 导入 PDF，等待列表与进度一致。 3. 再次导入相同文件，看到去重反馈。 4. 重启并确认论文仍在列表。
- **Perception Assertions:** Feedback、Orientation、Focus & Operability、State Consistency、Durability、Recovery 全部适用。
- **Shortcut Counterfactual Exposed:** 只检查 RPC 返回或 DOM mounted，而不检查列表同步、重复反馈和重启持久化。
- **Execution & Result:** `failed` — real-workflow-100 passed import and duplicate detection but failed the connected restart assertions after the recovery dead end. See report.json cases 89-93.

#### TC-02: 搜索、快捷过滤和返回上下文
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-036/041/043/049/050/053/097 | `app/src/App.tsx:124-138`, `app/src/Library.tsx:354-385`
- **Preconditions & Realistic Input:** 已有多篇论文和目录、标签、速记。查询包含 CJK、emoji、`tag:`、`is:` 和零结果情况。
- **Discoverability & Semantic Operation:** 使用可见搜索框、快捷筛选和目录标签入口。
- **Connected Steps:** 1. 输入搜索并等待结果。 2. 切换快捷过滤。 3. 打开论文再返回。 4. 清空搜索并确认上下文恢复。
- **Perception Assertions:** Feedback、Orientation、Focus & Operability、State Consistency、Durability、Recovery 全部适用。
- **Shortcut Counterfactual Exposed:** URL/store 改变但列表不更新，或返回时筛选、滚动和焦点丢失。
- **Execution & Result:** `failed` — real-workflow-100 cases 23-25 failed the legacy sidebar filter locators. Search and quick-filter scenarios ran, but the recovery filter is missing.

#### TC-03: 目录、标签、批量整理和失败恢复
- **Priority & Category:** `P0` — `error-recovery`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-063/070/071/074/077/078 | `app/src/OrganizePapers.tsx`, `app/src/TagManager.tsx`, `core/src/organization.rs`
- **Preconditions & Realistic Input:** 多篇论文，目录有父子层级，标签含 CJK、空格和重复输入。
- **Discoverability & Semantic Operation:** 通过目录管理、标签管理和批量操作完成，删除操作使用应用内确认。
- **Connected Steps:** 1. 创建和重命名目录。 2. 批量添加标签。 3. 进入移除模式并删除一个关联。 4. 让批量操作中途失败，确认草稿、错误信息和已完成数量。
- **Perception Assertions:** Feedback、Focus & Operability、State Consistency、Durability、Recovery 适用。Orientation 适用于目录跳转。
- **Shortcut Counterfactual Exposed:** 只检查一次成功 API，忽略重复触发、部分失败和关联关系是否落库。
- **Execution & Result:** `failed` — real-workflow-100 cases 23-25 failed the legacy sidebar filter locators. Search and quick-filter scenarios ran, but the recovery filter is missing.

#### TC-04: Reader 中的阅读、OCR、批注、翻译和回退
- **Priority & Category:** `P0` — `core-journey`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-089/100/112/120/126/137/151/159/166 | `app/src/Reader.tsx`, `app/src/PdfPane.tsx`
- **Preconditions & Realistic Input:** 真实双栏 PDF、扫描页、旋转页面、局部译文和带批注版本。
- **Discoverability & Semantic Operation:** 通过 Reader 工具栏、文内查找、OCR 菜单和任务中心完成。
- **Connected Steps:** 1. 打开论文并切换页。 2. 在扫描页运行 OCR。 3. 创建批注并刷新。 4. 启动翻译、查看进度并取消。 5. 导出新 PDF 并核对批注和页码。
- **Perception Assertions:** 六个感知支柱全部适用，尤其是 Orientation、Durability 和 Recovery。
- **Shortcut Counterfactual Exposed:** 仅断言页码、数据库记录或 HTTP 200，不检查当前视口、选区定位、取消和导出内容。
- **Execution & Result:** `failed` — real-workflow-100 cases 23-25 failed the legacy sidebar filter locators. Search and quick-filter scenarios ran, but the recovery filter is missing.

#### TC-05: 删除、回收、恢复和永久删除
- **Priority & Category:** `P0` — `error-recovery`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-080/081/082/083/084/085 | `app/src/App.tsx:550-600`, `app/src/App.tsx:699-725`
- **Preconditions & Realistic Input:** 已有托管 PDF、外链 PDF、批注和速记。先选择一篇，再批量选择多篇。
- **Discoverability & Semantic Operation:** 移入回收站使用可见操作，恢复和永久删除必须从可见回收站入口进入。
- **Connected Steps:** 1. 移入回收站。 2. 尝试从可见导航进入回收站。 3. 恢复单篇。 4. 取消永久删除。 5. 确认永久删除并检查附件保留提示。
- **Perception Assertions:** Feedback、Orientation、State Consistency、Durability、Recovery 全部适用。
- **Shortcut Counterfactual Exposed:** 通过直接设置内部 `filter` 或调用 RPC 伪造“恢复路径存在”。
- **Execution & Result:** `failed` — cold Pass A and real-workflow-100 cases 77-80 both reached “移入回收站” then failed to discover the recovery view. `ISS-01` is open.

#### TC-06: AI、翻译设置、同步设置和错误回退
- **Priority & Category:** `P1` — `error-recovery`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-143/147/148/159/167/170/174/182/184/188 | `app/src/SettingsModal.tsx`, `app/src/TranslationSettings.tsx`, `app/src/CloudSync.tsx`
- **Preconditions & Realistic Input:** 无 API Key、错误模型名、网络超时、取消流式回答和无密钥系统服务。
- **Discoverability & Semantic Operation:** 从“设置与状态”进入，使用可见测试、保存、取消和重试按钮。
- **Connected Steps:** 1. 配置或拒绝配置服务。 2. 测试连接并读取人话错误。 3. 发起问答并停止。 4. 配置同步并模拟失败。 5. 重启后核对凭据和状态。
- **Perception Assertions:** Feedback、Focus & Operability、State Consistency、Durability、Recovery 全部适用。
- **Shortcut Counterfactual Exposed:** 只检查协议响应，不检查 Key 不回显、错误不吞掉、停止可用和设置持久化。
- **Execution & Result:** `not executed` for the settings UI in this run. Local Rust/Node protocol tests passed. Real account/provider and real cloud runs were not executed.

#### TC-07: LAN/PWA、浏览器扩展、Python 和 Android surface
- **Priority & Category:** `P1` — `surface-ergonomics`
- **Contract & Evidence Basis:** `tests/real-user-interaction-200.md` TC-195/196/197/200 | `core/src/server.rs`, `browser-extension/*`, `moonlight/*`, `android/app/*`
- **Preconditions & Realistic Input:** 配对 token、非回环浏览器、扩展采集真实学术页面、Python sidecar 和 Android build target。
- **Discoverability & Semantic Operation:** 使用配对页面、扩展弹窗和公开帮助入口，不用私有 token 注入绕过。
- **Connected Steps:** 1. 配对并打开论文库。 2. 扩展采集一篇论文。 3. 断开并恢复核心服务。 4. 运行 Python compatibility entrypoint。 5. 构建 Android debug variant。
- **Perception Assertions:** Feedback、Orientation、Focus & Operability、State Consistency、Durability、Recovery 全部适用，按 surface 适配。
- **Shortcut Counterfactual Exposed:** 只验证 HTTP 200、协议 JSON 或 Java 编译，而不验证设备上的可发现性和文件落地。
- **Execution & Result:** `partial` — Electron cold and workflow runs passed the desktop-connected portions. Python compile passed. Android build was not executed because Gradle wrapper and system Gradle are absent.

## 5. Runtime failure detail

- The real Electron workflow passed import, duplicate detection, search queries, reader canvas, page navigation, zoom, selection, annotation creation, translation, AI tag generation, AI answer rendering, citation preview, OCR, and page text search.
- It failed the legacy sidebar filter checks for 未读, 星标 and 回收站 because the current UI moved the first two to quick-filter pills and removed the last one completely.
- The connected deletion workflow passed “移入回收站” and then failed “回收站筛选”, “恢复论文” and “恢复后回库”. This is direct runtime evidence of the recovery dead end.
- The restart assertions also failed after the recovery dead end. They used Playwright `app.close()` and are retained as a follow-up durability signal, not as a separately confirmed product defect until a normal user window-close path is rerun.
- No page errors were observed in the 100-step run.

## 6. Recommended next actions

1. 先修复 `ISS-01`，把“回收站”恢复为明确的侧栏项或快捷筛选，并增加一个回归测试覆盖移入、进入、恢复和永久删除。
2. 在带有 `libasound.so.2` 的 Linux/Windows runner 重新执行 `technical-logic-e2e.mjs`，先修复目录管理弹窗导致的后续场景阻塞，再重新跑同一批断言。不要把 `--allow-blocked` 结果当作验收。
3. 对 `sync-settings.cjs` 自动同步失败和回滚失败增加用户可见错误、重试或任务中心记录，并加入故障注入测试。
4. 把批量删除标签改为核心原子操作，或显示逐项结果并支持重试与撤销。
5. 修正移除分类模式的 ARIA 标签，并在桌面与 Android 环境分别完成键盘、缩放、高 DPI 和触控验证。
6. 完成 `docs/PRODUCT_READINESS.md` 中的真实翻译安装、真实 AI 账号、旧库升级、真实云服务和万篇 Windows 性能门槛后，再重新评估发布 verdict。

## 7. Review limitations

- 本次没有改动应用源码，也没有运行修复回归轮次。
- 默认 shell 首次运行缺少 `libasound.so.2`，后来使用已存在的隔离运行时库和 `Xvfb :187` 完成真实 Electron 运行。Pass A 截图和 100 步工作流日志已保留。
- 现有单元测试和协议测试通过，只证明这些测试覆盖的逻辑，不证明完整桌面用户体验。
- Android、真实 AI 账号、真实云供应商、真实 Zotero 历史库和 Windows 目标硬件没有在本次环境执行。

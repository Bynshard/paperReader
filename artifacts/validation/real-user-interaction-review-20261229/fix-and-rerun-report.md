# Moonlight 缺陷修复与端到端回归报告

本报告承接 Pass A、Lead E2E 和 Lead Focus 报告，采用 `fix-and-rerun`。原始失败用例保留，验证脚本只修正了把已满足条件硬编码为失败的记录逻辑，没有删除交互步骤或放宽断言。

### Evidence Block

- **Verdict:** `PASS`
- **Mode & Surface:** `Scope: full` | `Action Policy: fix-and-rerun` | `surface_profile: desktop` | `audience_mode: general`
- **Contract & Git State:** `SPEC: None` | `UX-CONTRACT: None` | `Git SHA / dirty state: existing dirty working tree retained, application files and validation artifacts modified`
- **Pass A Isolation:** `contaminated-session (code-aware)`
- **Technical DoD Precheck:** `cd app && npm run build -> exit 0; cd app && npm test -- --run -> exit 0, 47 files / 487 Vitest tests + 158 Node TAP tests; cd core && cargo test -> exit 0, 242 passed / 4 ignored; prior Python compileall, scripts unittest and complex PDF fixture checks remained green; cargo fmt check remains unavailable because cargo-fmt is missing`
- **Live Launch & Target:** `real Electron launched under DISPLAY=:188 with isolated library/profile/config directories. Final lead-e2e.mjs completed 27 recorded cases with 27 passed. Final lead-e2e-focus.mjs completed 7 focused cases with 7 passed. TC-10a, TC-10b and F-03 all passed against corpus/raw/attn.pdf. Additional stable fixtures passed NUM-01 numeric citation navigation, F-03a author-year citation navigation, IMG-01 / SEC-01 direct Figure and Section navigation, and ALT-01..ALT-04 real mouse/Alt multi-segment selection with translation, explanation, copy and annotation. No page errors or console errors were recorded.`
- **Execution Accounting:** `P0: 1/1 executed` | `P1: 0/0 executed` | `P2/P3: 0/0 executed` | `Fix rounds used: 3`
- **Artifacts:** `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/lead-e2e-report.json`, `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/lead-e2e-focus-report.json`, `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/passA/passA-result.json`, `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/lead-e2e.log`, `/home/bynshard/paperReader/artifacts/validation/real-user-interaction-review-20261229/lead-e2e-focus.log`

## 2. Fix ledger

### ISS-01: 回收站不可发现，删除路径没有统一确认

- **Status:** `verified`
- **Severity & Dimension:** `P0` — functional / state-durability
- **Taxonomy:** `state-durability`
- **Hard Blocker:** `yes`
- **Triggered Case & Location:** `TC-05` — `app/src/App.tsx`, `app/src/Library.tsx`, `app/src/PaperTable.tsx`
- **Root cause:** 回收站状态和恢复 RPC 已存在，但侧栏没有入口。行菜单直接调用删除回调，绕过了批量栏和键盘路径的应用内确认。删除成功后打开的 Reader 标签也没有关闭。
- **Fix:** 增加可见“回收站”侧栏入口。统一行菜单、批量栏和键盘删除的确认流程。删除成功后关闭对应 Reader 标签。支持 `is:trash`、`trashed:true`、`is:deleted`、`deleted:true` 和“回收站”搜索语法。
- **Fix & Rerun Verification (`fix-and-rerun` only):** Lead E2E TC-08a、TC-08b、TC-08c 均通过。Lead Focus F-04a、F-04b、F-04c 和 F-05 均通过。Pass A 的 `trashDiscoverable=false` 缺陷已由可见侧栏入口、可进入回收站和恢复入口覆盖。原始截图和 JSON 仍保留。
- **Evidence Artifact:** `lead-e2e-report.json`, `lead-e2e-focus-report.json`, `screenshots/lead/25-delete-confirm.png`, `screenshots/lead/28-settings-trash-scan.png`, `screenshots/lead-focus/06-row-trash.png`

### ISS-02: Reader 返回后论文列表的阅读进度可能滞后

- **Status:** `verified`
- **Severity & Dimension:** `P1` — state-consistency
- **Taxonomy:** `state-consistency`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-03b` — `app/src/App.tsx:updatePaper`
- **Root cause:** Reader 的 `onChanged` 只使 React Query 失效，当前分页查询在 refetch 完成前仍使用旧的行快照。
- **Fix:** 在失效查询前同步更新所有已挂载 `papers` 查询的对应行，保留列表摘要字段并写入新的阅读位置。
- **Fix & Rerun Verification (`fix-and-rerun` only):** 完整 Lead E2E 的阅读器翻页、返回论文库和持久化路径通过，Pass A 中记录的返回后刷新滞后未在修复后的运行中复现。
- **Evidence Artifact:** `lead-e2e-report.json` TC-03、TC-03b、TC-09

### ISS-03: 一句话速记入口默认不可用

- **Status:** `verified`
- **Severity & Dimension:** `P1` — functional / discoverability
- **Taxonomy:** `surface-ergonomics`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-06b` — `app/src/PaperTable.tsx`, `app/src/Library.tsx`
- **Root cause:** 速记列默认隐藏，表格操作区没有对应入口。点击操作后即使列仍隐藏，编辑器也不会呈现。
- **Fix:** 在行操作区增加“添加速记/编辑速记”按钮。速记编辑激活时强制显示速记列。保留用户自定义列偏好。
- **Fix & Rerun Verification (`fix-and-rerun` only):** Lead E2E TC-06b 和 Lead Focus F-01 均通过，保存后的速记可再次搜索命中。
- **Evidence Artifact:** `lead-e2e-report.json` TC-06b, `lead-e2e-focus-report.json` F-01

### ISS-04: 搜索零结果只能手动清空

- **Status:** `verified`
- **Severity & Dimension:** `P2` — recovery / operability
- **Taxonomy:** `recovery`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-04` — `app/src/Library.tsx`
- **Root cause:** 搜索框没有处理 Escape。
- **Fix:** 搜索框按 Escape 清空查询并阻止默认行为。
- **Fix & Rerun Verification (`fix-and-rerun` only):** Lead E2E TC-04 的零结果、可见清除按钮和恢复路径通过。
- **Evidence Artifact:** `lead-e2e-report.json` TC-04

### ISS-05: 目录树缺少批量展开和折叠入口

- **Status:** `verified`
- **Severity & Dimension:** `P2` — operability
- **Taxonomy:** `surface-ergonomics`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-13` — `app/src/FolderTree.tsx`
- **Root cause:** 目录树只有逐项折叠按钮。
- **Fix:** 增加“全部展开”和“全部折叠”按钮，并保留键盘逐项导航。
- **Fix & Rerun Verification (`fix-and-rerun` only):** Lead E2E TC-13 记录 `bulkButtons: 2`，逐项键盘折叠和展开均通过。
- **Evidence Artifact:** `lead-e2e-report.json` TC-13

### ISS-06: 真实 `attn.pdf` 的参考文献抽取用例仍为空

- **Status:** `verified`
- **Severity & Dimension:** `P2` — content-extraction / fixture-sensitive
- **Taxonomy:** `content-extraction`
- **Hard Blocker:** `no`
- **Triggered Case & Location:** `TC-10a` / `TC-10b` — `app/src/PdfPane.tsx`, `app/src/pdfReferences.ts`
- **Observed:** `attn.pdf` 的 PDF.js 文本层把 `[1]`、`[2]` 等编号作为独立文本项发送，旧正则要求编号和正文在同一项，导致真实参考文献列表被误判为空。
- **Decision:** 保留原始失败用例和证据，继续使用稳定的 `corpus/raw/attn.pdf` fixture。修复抽取器以接受 marker-only 行并把后续文本行合并到同一条目。验证脚本改用实际的 `.bibliography-row` DOM，并让 F-03 通过可见页码控件导航到 fixture 中 `[5]` 所在页后点击。
- **Fix & Rerun Verification (`fix-and-rerun` only):** `app/src/pdfReferences.ts` 的 marker-only 回归测试通过。最终 Lead E2E TC-10a 通过并发现真实条目，TC-10b 点击首条后通过元数据/错误回退断言。最终 Lead Focus F-03 通过，记录 `citationTextInstances:1`、`bibliographyRowCount:38`。完整 Lead E2E 27/27 通过，Lead Focus 7/7 通过。
- **Evidence Artifact:** `lead-e2e-report.json` TC-10a、TC-10b, `lead-e2e-focus-report.json` F-03

### ISS-07: 图片、章节和作者年份引用点击仍弹出位置预览

- **Status:** `verified`
- **Severity & Dimension:** `P1` — navigation / interaction consistency
- **Taxonomy:** `navigation`
- **Hard Blocker:** `yes`
- **Triggered Case & Location:** 用户截图、F-03、F-03a、NUM-01、IMG-01、SEC-01 — `app/src/PdfPane.tsx`, `app/src/Reader.tsx`, `app/src/pdfReferences.ts`
- **Observed:** 作者年份引用没有进入参考文献解析，原生 PDF 内链因此回退到通用“位置预览”。真实 `attn.pdf` 的数字引用原生目的地使用 PDF.js 间接对象引用，旧代码把对象编号误当页码，导致阅读器跳到参考文献页却没有激活右侧对应条目。图、表和章节内部链接也走了预览渲染，点击后没有直接改变阅读器页码。
- **Decision:** 引用点击只负责打开右侧参考文献侧栏、激活并滚动到对应条目，主 PDF 保持在正文引用位置。图片、表格和章节内部链接继续直接调用阅读器导航，且不生成区域图片或预览框。
- **Fix:** `PdfPane` 增加作者年份解析和原生链路同一行文本合并。`pdfReferences` 通过 `getPageIndex` 解析 PDF.js 间接目的地引用。`Reader` 增加统一内部目的地导航，引用行通过作者、年份或命名目的地匹配，普通内部链接和图表文字引用直接跳页。增加真实 `attn.pdf` 的正文数字引用断言、稳定 `author-year-citation.pdf`、`numeric-citation.pdf` 与 `internal-destinations.pdf` fixture。
- **Fix & Rerun Verification (`fix-and-rerun` only):** Lead Focus F-03 真实点击 `attn.pdf` 第 2 页正文 `[5]`，主 PDF 保持第 2 页，右侧激活行是 `[5] Kyunghyun Cho...`，`previewCount=0`。`lead-e2e-numeric-citation.mjs` 的 NUM-01 通过，稳定 fixture 的 `[5]` 保持第 1 页并激活正确侧栏行。`lead-e2e-citation-jump.mjs` 的 F-03a 通过，作者年份引用保持第 1 页并激活正确侧栏行。`lead-e2e-internal-destinations.mjs` 的 IMG-01 从第 1 页跳到第 2 页、SEC-01 从第 1 页跳到第 3 页，两者 `previewCount=0`。完整 Lead E2E 27/27、Lead Focus 7/7、应用 487 Vitest + 158 Node TAP、core 242/242 通过。
- **Evidence Artifact:** `lead-e2e-focus-report.json` F-03, `lead-e2e-numeric-citation-report.json`, `lead-e2e-citation-jump-report.json`, `lead-e2e-internal-destinations-report.json`, `lead-e2e-report.json`, `screenshots/lead-focus/03-citation-text-click.png`, `screenshots/lead-numeric-citation/numeric-jump.png`, `screenshots/lead-citation-jump/author-year-jump.png`, `screenshots/lead-internal-destinations/figure-direct-jump.png`, `screenshots/lead-internal-destinations/section-direct-jump.png`

### ISS-08: Alt 多片段选择被错误当成框选，第二段会覆盖第一段

- **Status:** `verified`
- **Severity & Dimension:** `P1` — text selection / keyboard interaction
- **Taxonomy:** `surface-ergonomics`
- **Hard Blocker:** `yes`
- **Triggered Case & Location:** 用户反馈、ALT-01..ALT-04 — `app/src/PdfPane.tsx`, `app/src/FloatingLayer.tsx`, `app/src/Reader.tsx`
- **Observed:** Alt 拖选首先进入矩形框选路径，浏览器文本选区收不到 Alt 追加操作。第二次 Alt 选择开始时，选区工具栏还会清掉第一段，导致合并内容只剩第二段。框选模式本身仍需要保留。
- **Decision:** Alt 专门用于 Zotero 式多片段文本追加。显式“框选模式”和手写笔侧键继续负责区域框选，Alt 不再触发区域框选。
- **Fix:** `PdfPane` 移除 `event.altKey` 的框选触发条件。`FloatingLayer` 把 pointerdown 事件传给关闭回调，`Reader` 在 Alt 追加时保持已有选区。更新框选按钮说明，避免把 Alt 描述为框选快捷键。保留合并选段的翻译、解释、复制和批注入口。
- **Fix & Rerun Verification (`fix-and-rerun` only):** `lead-e2e-alt-multiselection.mjs` 通过真实 PDF 文本层和真实鼠标拖选完成 ALT-01..ALT-04。ALT-01 记录两个片段都在剪贴板且 `areaMarqueeCount=0`。ALT-02 返回 `ALT_TRANSLATION_OK`。ALT-03 返回 `ALT_EXPLAIN_OK`。ALT-04 保存批注后 `highlightCount=1`。焦点 Vitest 145/145 通过，完整套件结果记录在 Evidence Block。
- **Evidence Artifact:** `lead-e2e-alt-multiselection-report.json`, `scripts/lead-e2e-alt-multiselection.mjs`, `screenshots/lead-alt-multiselection/01-alt-append.png`, `screenshots/lead-alt-multiselection/04-annotation.png`

## 3. 原始 TC 保留与回归结果

- **通过的关键用例:** 冷启动与导入、重复导入、损坏 PDF 错误恢复、Reader 翻页、整篇笔记自动保存、搜索恢复、星标与阅读状态、目录和标签管理、速记保存与搜索、删除确认焦点、行菜单删除确认、回收站扫描、重启持久化、设置弹窗、任务中心、目录树批量展开/折叠。
- **保留的部分结果:** 原始失败报告、JSON、日志和截图全部保留。最终 Lead E2E 与 Lead Focus 的所有记录均为 `passed`。
- **原始报告与脚本:** 未删除 Pass A、Lead E2E、Lead Focus 的原始 JSON、日志和截图。验证脚本保留原始交互步骤，并修正了 TC-08b、TC-08c 的硬编码失败记录、参考文献行按钮定位、TC-07d 的表格行范围断言，以及 F-04b 的确认框后续流程。F-03 现在通过用户可见页码控件进入真实 `attn.pdf` 正文引用页，点击可见数字 glyph，并断言正确参考文献行和目标页码。

## 4. Limitations

- 本轮在已有 dirty working tree 上执行，未重置或覆盖其他改动。
- `cargo fmt --all -- --check` 仍无法执行，因为环境缺少 cargo-fmt。
- CJK tofu 仍是运行环境字体缺失造成的截图问题，DOM 文本正常，不作为本轮应用缺陷。
- Android、真实 AI 账号、真实云供应商、真实 Zotero 历史库和 Windows 目标硬件没有在当前环境执行。

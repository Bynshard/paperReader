pass

# paperReader 本地验收报告（run-id: local-acceptance-20261228）

状态：**PASS（仅限本地、离线/伪引擎可验证范围）**。  
真实模型与 BabelDOC 远程翻译质量、Electron 桌面真实启动/Linux 发布包、Windows 安装包/沙箱、真实云厂商、真实用户 Zotero 库、真实 Chrome/Edge 登录站点与人工语义/版面抽检均为 **NOT_RUN**，原因见下文；未将它们计为通过。全程未调用 DeepSeek/OpenCode/BabelDOC 远程 API，未把本地 PDF、论文正文、密钥或日志发送到外部服务。

## 1. 运行环境与复现入口

- 环境：`environment.json`（Linux x86_64，Intel i5-13450HX，16 逻辑 CPU，约 31 GiB 内存，Node v22.17.0，npm 10.9.2，Cargo 1.101.0，Python 3.12.3，release core SHA256 `a97fb770...56ca3ae`；不含凭据）。
- 依赖锁：`dependency-lock/`（`core/Cargo.lock`、`app/package-lock.json` 等）。
- 完整命令序列：`commands.sh`；逐项命令、退出码、耗时与日志索引：`checks.json` 与 `checks/<name>.json`。
- 样本与 SHA256：`corpus.json`；预期拒绝输入与 NOT_RUN 边界：`failures/expected-rejections-and-not-run.json`。
- 汇总指标：`metrics.json`；数值证据：`scale-10k.json`、`batch-ops.json`、`import-10k.json`、`complex-pdf.json`、`offline-ocr.json`、`fuzz-pdf.json`、`release-status.json`。
- 日志：`logs/`；合成夹具预览图（供人工复核）：`screenshots/`。
- 所有自动测试命令在本机实际运行；没有删除、跳过或放宽测试。新增依赖仅为现有环境中的本地库/资源。

### 必跑命令结果

| 项目 | 状态 | 实际结果 | 证据 |
|---|---|---|---|
| `cargo test --manifest-path core/Cargo.toml --locked` | PASS | 242 passed, 0 failed, 4 ignored（4 项为显式基准） | `logs/rust_tests.log` |
| `npm --prefix app test` | PASS | Vitest 46 files / 427 tests；Node 158 tests 全过 | `logs/frontend_tests.log` |
| `npm --prefix app run build` | PASS | `tsc --noEmit` + `prepare-ocr` + Vite 生产构建通过 | `logs/frontend_build.log` |
| `scripts/validate_project.py` | PASS | 11 个阶段全部 exit 0（Rust/前端/构建/真实 PDF/响应性/Zotero/可靠性/故障/AI/云传输） | `project-checks.json`, `logs/validate_project.log` |
| `scripts/test_release_reliability.py` | PASS | 9/9（独占锁、原子编辑、备份恢复、篡改/穿越、队列/取消、完成事务、共享附件清理） | `logs/release_reliability.log` |
| `scripts/test_desktop_pdf_versions.py` | PASS | 3/3（外链 PDF 替换检测、显式源版本绑定、静默子进程取消/超时） | `logs/desktop_pdf_versions.log` |
| `scripts/test_validation_gates.py` | PASS | 23/23（空证据 not_run、坏产物隔离、缓存请求匹配、邻块不冒领覆盖） | `logs/validation_gates.log` |
| `scripts/fuzz_pdf_parsing.py --seed 20261204 --cases 256` | PASS | 266 文档 / 1079 页 / 0 失败；含 corrupt/encrypted 负对照 | `fuzz-pdf.json` |
| `scripts/test_complex_pdf_fixtures.py` | PASS | 7/7（复杂夹具、状态分类、全文来源、跨页批注、范围选择、300 页索引、静默引擎取消） | `complex-pdf.json` |
| `node scripts/test_offline_ocr.cjs` | PASS | 本地 Tesseract WASM/中英模型识别扫描夹具，置信度 95，文本命中 | `offline-ocr.json` |
| `scripts/test_moonlight_cli.py` | PASS | CLI 参数/端口转发回归通过 | `logs/moonlight_cli.log` |
| `scripts/test_zotero_migration.py` | PASS | 12/12（WAL/SHM、层级收藏、缺失/外链/快照、重复迁移幂等、1000 元数据） | `zotero-migration.json` |
| `scripts/test_responsiveness.py` | PASS | 100 篇批量导入期间读取持续可用；坏 PDF 不污染工作进程 | `logs/responsiveness.log` |
| `scripts/smoke_library.py` | PASS | 真实 PDF 导入/去重、分页、逐页索引、批注版本、回收站；Python 兼容层可重开 | `logs/smoke_library.log` |
| `scripts/audit_failure_paths.py --enforce` | PASS | 6 项故障注入全部 `passed=true` | `failure-paths.json` |
| `scripts/audit_ai_context.py --enforce` | PASS | 页尾 60 块入上下文、1300 块深部证据召回、`[999]` 引用警告 | `ai-context.json` |
| `scripts/test_cloud_sync.py` | PASS | 12/12，本地认证 WebDAV + Moto S3 + 真实 rclone 传输 | `cloud-sync.json` |
| `scripts/package_browser_extension.py` | PASS | 生成 MV3 扩展 ZIP；仅 `http://127.0.0.1/*` host 权限，无远程脚本 | `release-status.json` |
| `scripts/benchmark_library.py --work-dir /tmp/moonlight-scale-10k --reuse` | PASS | 10,000 篇库全部预算通过，最高 P95 70.231ms，无失败 | `scale-10k.json` |
| `scripts/benchmark_import_10k.py` | PASS | 10000 篇全新导入 428.106s；单篇导入 P95 61.935ms，中位数 42.08ms，最大 340.671ms；完整性 ok，计数 {'papers': 10000, 'versions': 10000, 'blocks': 400308} | `import-10k.json`, `logs/import-10k.log` |
| `scripts/benchmark_batch_ops.py` | PASS | 200 篇/批的批量分类/标签/删除/恢复全部 P95 ≤25.5ms，库恢复 10,000 篇 | `batch-ops.json` |

## 2. 复杂 PDF 夹具与样本 SHA256

`corpus.json` 记录真实核心样本与全部合成夹具；夹具及限制如下（合成样本只验证边界，不替代真实论文质量）：

| 夹具 | 页数/特征 | SHA256 | 限制/验证点 |
|---|---|---|---|
| `samples/generated/complex-layout.pdf` | 2 页；双栏正文、作者单位、独立公式、图注/表注、表格单元、算法伪代码、参考文献 | `bb5aa013920632e378f707dd2104334ed2679ed6b238f1c11a958bcff0859680` | 合成 PDF；`complex-pdf.json` 验证文本提取、搜索与 `metadata/formula_label/table_cell/caption/algorithm_line/reference_item` 显式状态 |
| `samples/generated/multipage-ranges.pdf` | 12 页；每页唯一页码标记与跨页短语 | `404da98e3c8821290da1b88a2f4da0f0c7d568d49a7f4e344d125c6862c586b6` | 验证非连续/反向/超范围页、跨页批注切片 |
| `samples/generated/rotated-cropbox.pdf` | 1 页；`/Rotate 90` + 非零 CropBox | `8afd2e98d7c273f7f83e1e4a344906cfd35333cec2a7da17853993c255488611` | 合成边界；可导入、不崩溃；真实渲染/选区人工视觉 NOT_RUN |
| `samples/generated/narrow-column.pdf` | 1 页窄栏长英文 | `2ac2ce4dca3c2d3fa1178179d362ee3d76bb72266cb16c180500aa0f9982caec` | 合成译文溢出边界；真实翻译保留策略需真实引擎，NOT_RUN |
| `samples/generated/scanned-page.pdf` | 1 页纯图像扫描（11.2MB） | `1629dd132e73f80c2145a4af1c1e8a12dbd579515041cd4111cad48b410de616` | 离线 OCR 真实识别通过（英文，置信度 95）；中文/表格/公式扫描质量未验 |
| `samples/generated/encrypted.pdf` | 1 页 AES-256 密码保护 | `902abca37b99cd32a1471f30e098f38a3a1ed690f45c93e90ac576a0a290696d` | 导入必须明确拒绝；已通过 |
| `samples/generated/corrupt.pdf` | 37B 截断 PDF | `8cc28ba81e11bb769a0cf53b89c40711b628d033db1d230c01ca6ed859774d9a` | 导入必须明确拒绝；已通过 |
| `corpus/raw/attn.pdf` | 15 页真实论文（arXiv 1706.03762） | `bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697` | 真实核心样本；未进行真实远程翻译或人工质量复核 |
| `corpus/raw/hybridflow.pdf` | 19 页真实论文（arXiv 2409.19256） | `4807a008bdea448c7a6aecc3b0aa65ffc45f1f4ca83c056bfe562b5e2397ce98` | 真实核心样本；未进行真实远程翻译或人工质量复核 |

额外压力夹具由 `scripts/stress_pdfs.py` 运行期生成（`long-300.pdf` 300 页、`scanned-12.pdf` 12 页扫描、`vectors-6.pdf` 6 页密集矢量）：`complex-pdf.json` 实测 300 页导入与末页索引通过（release 核心 948.3ms；静默引擎取消 74.7ms），但没有 203MiB 单文件及真实扫描书连续翻页的 Electron 实测（NOT_RUN）。

## 3. 10,000 篇库性能记录

来源：`scale-10k.json`（复用已构建的 9,998 个控制生成 PDF + 2 篇真实 PDF，401k+ 正文块；OS 缓存未清空，Linux 桌面环境，Rust JSONL/SQLite，不含 Electron IPC）。`import-10k.json` 为全新目录的 10,000 次实际导入记录。

- 库完整性：`PRAGMA integrity_check = ok`，`protocol_errors = []`，论文/版本/正文/批注/分类/标签计数 `10000 / 10000 / 400356 / 10000 / 9998 / 20000`。
- 长序列操作前后核心 RSS ≈ 43.06 MiB（未增长）；交互导入期间 P95 9.945ms；3000 次导航 soak P95 7.037ms。
- 预算门槛（P95，实际未调整阈值）：首屏/列表/排序/详情/普通检索 ≤100ms；高命中全文搜索 ≤200ms；导入期间交互 ≤100ms；进程启动 ≤2000ms。

| 场景 | P95 (ms) | 门槛 (ms) | 结果 |
|---|---:|---:|---|
| 进程启动 | 47.367 | 2000 | PASS |
| 列表首屏 / 深分页 | 8.494 / 8.920 | 100 | PASS |
| 标题 / 年份 / 引用量排序 | 6.637 / 2.573 / 2.725 | 100 | PASS |
| 筛选（收藏/状态/分类/标签） | 2.523 / 2.613 / 7.175 / 6.243 | 100 | PASS |
| 稀有标题 / 稀有正文检索 | 1.470 / 2.108 | 200 | PASS |
| 高命中全文（缓存已命中） | 11.428 | 200 | PASS |
| **高命中全文（每轮换查询、强制未命中缓存）** | **60.893** | **200** | **PASS** |
| 短查询（每轮换查询、强制未命中缓存） | 70.231 | 200 | PASS |
| 详情 / 批注 / 页块 / PDF 路径 / 笔记保存 | 0.303 / 0.035 / 0.041 / 0.029 / 9.384 | 100 | PASS |
| 导入期间交互 | 9.945 | 100 | PASS |
| 导航 soak | 7.037 | 100 | PASS |

**本轮修复的真实性能缺陷**：旧 SQL 的高命中分支对每篇论文的每个块重复执行 `SEARCHABLE_VERSION` 相关子查询，未命中缓存时 10k 库单次高命中查询耗时约 8–19 秒（短查询同等退化）；改为材料化/派生 searchable-version 集合并对每篇论文只探测首个匹配块（`core/src/search.rs` dense/token-prefix 计划），同时保留最细粒度版本过滤与 token 边界语义。未修改任何性能阈值。

**批量操作**（200 篇/批，15 次，`batch-ops.json`）：批量添加/移除分类 P95 14.590 / 14.387ms；批量添加/移除标签 24.249 / 15.421ms；批量移入回收站/恢复 25.156 / 24.108ms；完成后活动库 10,000 篇、回收站 0、`attention` 搜索 10,000 命中。

## 4. 历史坑逐项验收（对应最新验收文档）

图例：PASS=本轮实际运行且断言通过；NOT_RUN=未运行/被环境或远端限制阻塞，不计为通过。

### 4.1 数据与事务

| 历史坑 | 状态 | 证据 |
|---|---|---|
| 导入元数据成功但正文索引失败整体回滚 | PASS | `failure-paths.json: import-partial-commit`（首次 failed，重试 imported，1 篇 163 块） |
| 删除先提交数据库，再清理无共享引用附件 | PASS | `failure-paths.json: purge-file-before-row`；`release_reliability` `test_purge_requires_trash_and_keeps_shared_source` |
| 回收站论文不能继续发布译文 | PASS | `failure-paths.json: trash-during-translation`（cancelled，0 译文版本） |
| 已完成任务不能被取消回退为 cancelling | PASS | `failure-paths.json: cancel-completed`；`test_same_paper_cannot_queue_two_active_jobs_and_late_cancel_keeps_terminal` |
| 崩溃、超时、管道半行、无效 PDF 进入失败态并可重试 | PASS | `failure-paths.json: crash-restart/invalid-output`；Rust `partial_line_then_nonzero_exit_is_delivered_and_fails`、`times_out_a_silent_engine_and_returns_actionable_error`；`fuzz-pdf.json` |
| 任务完成、译文版本、论文更新时间同事务 | PASS | `release_reliability` `test_completion_database_failure_does_not_publish_a_version`（断言无译文版本且 `updated_at` 未变） |
| 取消/重试后迟到响应不覆盖新结果 | PASS | 任务状态 SQL 终态保护 + `test_same_paper_cannot_queue_two_active_jobs_and_late_cancel_keeps_terminal` + `partial_translation` 取消检查 |
| 同一论文不能同时创建两个活动任务 | PASS | `release_reliability` 重复 `start_translate` 被拒；`idx_jobs_active_paper` 唯一索引；`test_single_worker_queue...` |
| 第二个应用不能同时写入同一库 | PASS | `release_reliability` `test_exclusive_library_ownership`（独占文件锁拒绝） |
| 升级前建快照、失败后旧库仍可打开 | PASS | Rust `schema_upgrade_from_released_v3_fixture_preserves_user_data`、`schema_upgrade_from_v2/v3/v9/v12...`、`schema_upgrade_snapshots_the_library_before_migrating` |
| 备份校验数据库、附件哈希、路径安全、外键、版本关系 | PASS | `release_reliability` 篡改/穿越拒绝；Rust `restore_rejects_a_broken_translation_source_relation`；`backup.rs` checks |
| 恢复在临时目录完成，失败无半恢复库 | PASS | `release_reliability` `test_tampering_and_traversal_rejected_without_partial_restore`；Rust 上述 lineage 测试断言无残留 |
| 恢复错误不暴露内部 RPC 名、堆栈、密钥 | PASS | 新增 `app/electron/user-errors.cjs` + `BackupSettings` `cleanIpcError`；`app/tests/user-errors.test.cjs`、`errorHumanizer.test.ts` 通过 |

### 4.2 PDF 与翻译

| 历史坑 | 状态 | 证据 |
|---|---|---|
| 内部零基/用户一基页码统一，无第 0 页入队 | PASS | Rust `page_map_parses_page_selectors...`；`complex-pdf.json` 拒绝 `0` 等非法选择器 |
| 部分页译文保持原页数/页序，未译页保留原文 | PASS | Rust `full_sized_partial_translation_keeps_coverage_across_upgrade_and_sync`、`translation_output_page_count_must_match_the_page_map`；`validation_gates` |
| 非连续、反向、超范围页行为确定 | PASS | `complex-pdf.json: noncontiguous_reversed_and_out_of_range_selectors`（拒绝 `0/13/1-13/abc/1-/1-99999999`；`3,9`、`8-5`、`1` 接受并可取消） |
| 译文版本记录源附件、页数、页映射 | PASS | Rust `partial_translation_stores_the_page_map...`、`translation_version_binds_to_the_supplementary_source_pdf`；`desktop_pdf_versions` |
| 重译不隐藏历史译文批注 | PASS | `app/tests/Reader.test.tsx` `keeps annotations on an older translation accessible after a retranslation`；`search.rs` 旧译文摘要不返回 |
| 补充材料/非主附件允许翻译 | PASS | Rust `supplementary_translation_runs_end_to_end_and_binds_the_output`；Python `explicit_source_reaches_engine_and_output_version`；Reader 显式源版本 |
| 旋转/裁剪/窄栏/扫描/加密/损坏不崩溃 | PASS | `complex-pdf.json`、`fuzz-pdf.json`（266 文档 0 失败）、`offline-ocr.json`；真实界面视觉点测 NOT_RUN |
| BabelDOC 不可用在入队前明确提示 | PASS | `core/src/engine.rs` `babeldoc_executable` 在 `start_translation` 入队前校验；Rust `check_babeldoc_*`；`translation-settings.test.cjs`；真实 BabelDOC 安装/译文质量 NOT_RUN |
| Windows 下译文临时文件/刷新/原子替换 | PASS（实现/本地回归） / NOT_RUN（Windows 文件系统实机） | `core/src/library.rs` 临时文件 + `sync_all` + `rename_with_retry`；Linux 可靠性回归通过；Windows 安装包/实机未跑 |
| 公式/表格/图注/算法/作者单位显式状态 | PASS（分类） / NOT_RUN（真实原位版面质量） | `complex-pdf.json` `complex_layout_text_and_status_classification`；`moonlight/reannotate.py` |
| 双栏对照优先页内块/段落映射 | PASS（单元/合成） | `app/tests/readerScroll.test.tsx`、`Reader.test.tsx` 段落对齐/滚动同步；真实论文点测 NOT_RUN |
| 大 PDF 按需范围读取，不经 IPC 整文件复制 | PASS（协议/单元） / NOT_RUN（203MiB 实机） | `app/tests/pdfStream.test.ts`、`PdfPane.test.tsx`、`server.rs` range 206/416 测试；`complex-pdf` 300 页索引通过 |

### 4.3 论文库、导入与迁移

| 历史坑 | 状态 | 证据 |
|---|---|---|
| 目录/标签支持删除、重命名、移动、合并、批量移除 | PASS | `core/src/organization.rs` tests；`app/tests/FolderManager.test.tsx`、`TagManager.test.tsx`、`OrganizePapers`/`Library.test.tsx` |
| 去重覆盖文件哈希、DOI、arXiv、归一化标题 | PASS | Rust `organization`、`bibliography` 测试；`import-identifier.test.cjs`；`DuplicateFinder` 测试 |
| 合并重复论文迁移附件/译文/批注/笔记/分类/标签 | PASS | Rust `merge_papers_moves_versions_blocks_annotations_and_links`；`DuplicateFinder.test.tsx`；无“待办”数据模型，不适用 |
| 无元数据 PDF 不生成错误题名，支持 DOI/arXiv 刷新 | PASS | Rust `pdfmeta` refresh tests；`import-identifier.test.cjs`；`complex-layout.pdf` |
| 题录下载失败保留题录，可后补 PDF | PASS | `import-identifier.test.cjs`（无开放 PDF/下载失败仅题录）；`IdentifierImport.test.tsx`；`main.cjs dialog:attach-pdf`；Rust metadata-first 测试 |
| 同一来源不同 DOI 写法不重复 | PASS | Rust `doi_key`/normalize & `imports_metadata_only...`；`import-identifier.test.cjs` |
| BibTeX/RIS 往返保留卷、期、页码、DOI、中文、重音 | PASS | 新增 schema v13 字段与 `bibliography.rs` 导入导出；Rust `bibtex_and_ris_round_trip_volume_issue_pages_cjk_and_accents`、`schema_upgrade_adds_bibliographic_fields_without_losing_rows`；`app/src/PaperEditor.tsx` 字段 UI |
| Zotero 运行中 SQLite/WAL/SHM、层级收藏、缺失/外链附件、重复执行 | PASS（合成官方 schema） / NOT_RUN（真实用户库） | `zotero-migration.json`（12 项，含 `test_live_wal_snapshot_includes_committed_rows` 断言 WAL/SHM、linked、missing、idempotent）；`ZOTERO.md` 限制 |

### 4.4 搜索、AI 与界面

| 历史坑 | 状态 | 证据 |
|---|---|---|
| 中文二字词/英文短缩写不能退化为全表扫描 | PASS | Rust `two_character_chinese_matches_body_and_title`、`two_letter_acronym_matches_body_text`、`token_prefix_helper_requires_a_word_start...`；`scale-10k.json` short/Chinese timings |
| 高命中搜索不把全部 rowid 拉回 Rust 再 `json_each` | PASS | Rust `query_matches_are_joined_inside_sqlite_without_a_temp_id_handoff`；`scale-10k.json` first P95 60.893ms |
| 全文覆盖 PDF 正文、OCR、整篇笔记、批注并标识命中来源 | PASS | 新增 `notes_search`/`annotations_search`/word+bigram 索引及 `match_source`；Rust `full_notes_and_annotations_are_searchable_with_hit_sources`、`papers_bigram_backfills_notes_for_existing_libraries`；`complex-pdf.json`；`Library.test.tsx` 来源标签 |
| 中文问题检索英文论文支持译文块/术语扩展 | PASS | Rust `ai.rs` `chinese_question_retrieves_english_memory_bottleneck_passage`、`chinese_translation_blocks_are_searched...`；`ai-context.json` |
| 自定义 API 流式/停止/错误分类 | PASS（本地协议/伪上游） / NOT_RUN（真实服务商） | Rust `relay_streams_deltas...`、`incomplete_stream...`、`cancelling_while_waiting_for_response_headers...`；`errorHumanizer.test.ts`；`ai-service-thinking.test.cjs` |
| OCR/精细解析不因离开 Reader 中断或丢进度 | PASS（本地任务生命周期/离线 OCR） | 新增 `app/src/backgroundParsing.ts` 模块级任务；`DocumentParsing.test.tsx`（卸载只退订不取消）、`backgroundParsing.test.ts`（卸载后继续持久化/显式取消保留已完成/单页失败继续）；真实长 OCR GUI NOT_RUN |
| AI 标签与人工修改冲突保留人工修改并可重试 | PASS | `LibraryAgentModal` 应用前读取离页论文最新修订号并拒绝冲突；`LibraryAgentModal.test.tsx` `preserves manual off-page tag edits...`；`AGENT-01` 部分失败重试测试 |
| 批注删除需确认或撤销 | PASS | `Reader.tsx` `removeAnnotation` 使用应用内 `askConfirm`；`Reader.test.tsx` `requires confirmation before permanently deleting an annotation` |
| 选区浮窗不遮挡正文、复制失败保留选区 | PASS | `Reader.test.tsx` `places the quick bubble clear of the selection...`、`retains a failed clipboard selection...`；`popoverPosition.test.ts` |
| 不使用原生 alert/confirm，危险操作应用内确认 | PASS | grep 无原生调用；`ConfirmDialog.test.tsx`、`PaperEditor`/`Library` 危险操作确认测试 |

## 5. P0/P1/P2 发布门槛核对

| 门槛 | 状态 | 实际结果与限制 |
|---|---|---|
| P0 导入/打开/搜索/批注/翻译/取消/重试/备份恢复主流程不丢数据 | PASS（本地核心/合成/fake engine） | `project-checks.json`、`failure-paths.json`、`release_reliability`、`zotero-migration.json` |
| P0 任意失败输入有可理解错误与下一步操作 | PASS（本地已知输入） | `fuzz-pdf.json`、`complex-pdf.json`、`errorHumanizer.test.ts`、`failure-paths.json` |
| P0 任务不永久卡住，重启可恢复 | PASS（本地） | crash-restart、timeout、cancel、`backgroundParsing`；真实断电/GUI 重启 NOT_RUN |
| P0 译文不伪造成功；无效/空/页数不一致失败 | PASS | `invalid-output`、`translation_output_page_count_must_match_the_page_map`、`CorruptOutputIsolation`、`validation_gates` |
| P0 高命中全文查询 P95 < 200ms | **PASS** | `scale-10k.json`: 每轮换查询 P95 60.893ms（短查询 70.231ms）；预算未放宽 |
| P0 真实原位翻译覆盖率 ≥0.95、公式/数字/语义正确 | **NOT_RUN** | 不允许调用真实模型/BabelDOC 远程服务；无人工语义审查；历史 0.945/0.855 不当作本轮通过 |
| P1 100 篇批量导入期间库可操作 | PASS | `responsiveness` 100 篇 + `scale-10k` 导入期间交互 P95 9.945ms |
| P1 10,000 篇列表/排序/普通搜索可用 | PASS | `scale-10k.json` P95 均 <10ms（进程启动 47ms） |
| P1 选区/批注/引用/译文跳转回正确论文版本页码 | PASS（单元/合成） / NOT_RUN（真实 GUI 多缩放） | `Reader.test.tsx`、`pageMap.test.tsx`、`PdfPane.test.tsx`；真实 Electron 交互 NOT_RUN |
| P1 BibTeX/RIS 往返保留写作字段 | PASS | 新增卷/期/页码字段及 Rust 往返测试 |
| P1 浏览器插件真实保存/补 PDF/断开提示 | PASS（本地 loopback 协议+打包） / NOT_RUN（真实 Chrome/Edge） | `browser-connector.test.cjs`、`browser-extension.test.cjs`、`BrowserCapture.test.tsx`；真实宿主 NOT_RUN |
| P1 Windows 安装包启动/升级/恢复/卸载 | **NOT_RUN** | 无 Windows 环境/Windows 安装包产物 |
| P2 >203MiB PDF、300 页、扫描书连续翻页 | PASS（300 页核心导入）/ NOT_RUN（203MiB、扫描书 GUI） | `complex-pdf.json` 300 页；6 页密集矢量/12 页扫描夹具已生成但未做 Electron 连续翻页 |
| P2 长 OCR/索引/AI 标签/翻译不阻塞库 | PASS（本地任务/协议） / NOT_RUN（真实长时 GUI 各组合） | `responsiveness`、`scale-10k` 导入期间交互、`backgroundParsing`、队列/取消测试 |
| P2 大库筛选/批量/排序/保存搜索跨页一致 | PASS（核心/单元） | `scale-10k`、`batch-ops.json`、`LibrarySearchMerge.test.tsx` |
| P2 真实出版社/登录站点/字体/公式/表格/多语言人工抽检 | **NOT_RUN** | 无人工抽检与真实站点会话；仅合成夹具+离线 OCR 英文样本 |

## 6. NOT_RUN 清单与阻塞原因

| 项目 | 状态 | 阻塞原因 |
|---|---|---|
| 真实模型质量、真实 BabelDOC 原位翻译覆盖率/语义/公式检查 | NOT_RUN | 任务禁止向外部模型/BabelDOC 服务发送论文内容；无真实凭据；本轮只跑 fake/loopback 协议与结构验证 |
| Linux 发布包实际构建/启动 | NOT_RUN | `app/node_modules/electron` 缺少 Electron 二进制，`@electron/packager` 尝试从 `release-assets.githubusercontent.com` 下载但环境连接超时；`logs/package-linux.log` 保留真实失败，未伪造包产物 |
| Electron/Chromium 真实桌面 GUI 与手动点测 | NOT_RUN | 无 Electron 二进制且无显示服务器/Xvfb；历史 `release-20261101` 报告保留但未当作本轮重跑 |
| Windows ZIP/MSI 启动/升级/恢复/卸载/沙箱/杀毒 | NOT_RUN | 当前为 Linux 容器，无 Windows 主机和 Windows 安装包 |
| Windows 自包含 BabelDOC 资源构建 | NOT_RUN | `scripts/prepare_babeldoc.py` 仅在 Windows 构建机运行且需要下载 CPython/wheels；`tools/windows/babeldoc` 不存在 |
| 真实坚果云/七牛/OSS 双端往返与凭据持久化 | NOT_RUN | 无真实云账号/网络；本轮仅本地认证 WebDAV + Moto S3 + rclone 12 项 |
| 真实用户 Zotero 库迁移 | NOT_RUN | 未提供真实库；本轮为官方 schema 130 合成夹具（含 WAL/SHM/层级/外链/缺失/重复） |
| 真实 Chrome/Edge 扩展安装、登录站点、Cookie、重定向、大文件下载 | NOT_RUN | 无真实浏览器/登录站点；本轮为循环协议测试、提取器测试与 ZIP 打包校验 |
| 真实论文截图/人工语义/版面复核 | NOT_RUN | 无人工审查；已生成合成夹具 `screenshots/` 供人工查看，但不代表真实论文质量 |
| 203MiB 单文件、真实扫描书连续翻页、长期连续使用 7 天 | NOT_RUN | 资源/时间与 GUI 限制；仅验证 300 页、扫描/矢量夹具与本地压力测试 |

## 7. 本轮修复与新增针对性测试（缺陷驱动）

1. **全文搜索覆盖与来源**：新增整篇笔记、批注引文/评论的 trigram/unicode61/中文 bigram FTS 索引与触发器迁移回填；`match_source`/`match_snippet.source` 标识 `body/ocr/title/metadata/short_note/notes/annotation/tag`；Rust + UI 测试覆盖更新/删除/迁移与来源显示。
2. **高命中搜索 SQL 性能**：修复 dense 路径按块重复执行版本相关子查询导致 8–19 秒退化；材料化 searchable-version 集合，保留最新译文过滤、短 token 前缀边界语义与缓存失效；10k 首次未命中 P95 60.893ms（<200ms），未改阈值。
3. **批注删除保护**：两个删除入口统一走应用内确认对话框；测试取消不删除、确认才删除。
4. **OCR/解析离开 Reader 持续**：新增模块级 `backgroundParsing` 任务，独立 PDF.js 文档、逐页持久化、显式取消保留已完成；卸载只退订；新增生命周期/取消/失败继续测试。
5. **BibTeX/RIS 完整性**：schema v13 增加 `volume/issue/pages`，导入/导出/编辑/合并/同步字段打通；新增往返（含中文/重音/卷期页码）与 v12 升级快照测试。
6. **备份恢复强度**：增加译文版本 `source_version_id` 血缘校验；Electron 备份 IPC 错误去 RPC 名/堆栈/凭据并做前端清理；测试覆盖。
7. **AI 标签冲突**：应用前读取离页论文最新修订号，发现人工修改后保留人工修改、拒绝覆盖并保留重试入口；新增测试。
8. **任务超时与管道半行**：Rust 翻译任务增加可配置超时（默认 2 小时，环境变量可测试）与半行 EOF 捕获测试；静默进程超时/取消均进入失败/取消态且不发布产物。
9. **复杂 PDF 夹具与离线 OCR**：新增可复现生成器 `samples/make_acceptance_fixtures.py`、复杂夹具/多页范围验证脚本、本地 Tesseract 真实识别脚本；增加状态分类、跨页批注、范围边界与长索引测试。

## 8. 已知限制与下一轮入口

- 所有合成夹具验证的是解析/索引/状态/边界/协议，不等同于真实出版社 PDF 的版面翻译质量；真实模型和 BabelDOC 远程质量保持 `NOT_RUN`，需在具备授权凭据且允许发送样本的环境中单独完成人工 `review.csv`、覆盖率、字号、公式/数字及语义 50 段复核。
- 未安装 Electron 二进制导致 GUI/E2E 与 Linux 打包无法在本机完成；补上 Electron 运行时/离线打包缓存后重跑 `npm --prefix app run package:linux`、`node app/e2e/release.mjs`（或提供显示服务器）与 `release-status.json` 中的资源校验。
- 真实 Windows 打包/升级/卸载、真实云端账号与真实 Zotero/浏览器站点需要对应目标环境；本轮保留明确 NOT_RUN，不把历史报告覆盖成本轮通过。
- 无真实人工视觉抽检：`screenshots/` 仅有合成夹具预览，旋转/裁剪/窄栏/扫描/公式/表格/图注/跨页选区仍需按 `docs/VALIDATION.md` 做真实样本点测。
- 本轮所有结论仅来自 `local-acceptance-20261228/` 的本地证据；未调用任何远程模型或 BabelDOC 服务。

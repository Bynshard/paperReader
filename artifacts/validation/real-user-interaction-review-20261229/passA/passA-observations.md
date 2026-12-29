# Pass A — Independent Cold-Start UX Walkthrough (Moonlight desktop)

- Run: 2026-12-29, Xvfb `DISPLAY=:188` (1600x1000), Electron window 1408x880; isolated dirs `passA/run1/{library,userdata,config}`; fresh profile.
- Method / anti-spoiler: did NOT read `app/src`, `app/electron`, `app/tests`, `app/e2e`, `core/src`, `docs/`, `tests/`, or repo e2e scripts. Only Playwright library APIs, visible UI text, ARIA roles/labels, keyboard, and screenshots. Visible-text/role dumps saved under `ui-dumps/*.json`; raw log `passA-run.log`; console capture `passA-console.json`.
- OS-boundary mock: native file picker only — `electronApp.evaluate(({dialog}, p) => { dialog.showOpenDialog = ... })` returned the chosen PDF path (`attn.pdf`, later `hybridflow.pdf`). `showOpenDialogSync` stubbed too. No app state/DB/IPC injection. Actual call recorded: title `导入论文 PDF`, filters `PDF`, properties `["openFile","multiSelections"]`.
- Environment caveat (important for screenshots): the runtime image has **no CJK fonts installed** (`fc-list :lang=zh` empty, 8 fonts total). All Chinese UI chrome renders as tofu boxes (□□□) in screenshots. DOM/ARIA text is intact Chinese and was read from visible-text dumps. ASCII content (paper PDF, values `ReadingList`, `priority`, notes, queries) renders normally. This is an environment limitation, not confirmed app bug.
- Supplemental choice: after adding/assigning/noting the first paper (`attn.pdf`), a second paper (`hybridflow.pdf`) was imported, assigned the same category/tag, paged to 2, and given its own note. Reason: the required delete step removes the first paper, and the trash UI is undiscoverable (below), so the second paper allows honest post-relaunch persistence verification of category/tag/note/reading position.

## Step 1 — Cold start empty state & main entry (passed)

Screenshot: `screenshots/01-cold-start.png` (dump `ui-dumps/01-cold-start.json`).
Visible: welcome card `欢迎使用 Moonlight`, 3 numbered onboarding steps (1 配置 DeepSeek API Key with `立即配置`; 2 导入第一篇论文 with `拖入或选择 PDF`, `粘贴 DOI 或 arXiv`, `从 Zotero 迁移`; 3 体验原位翻译与 AI 伴读), bottom `导入 PDF`; top-right `导入` (aria-label `导入论文`); search input aria `论文搜索` placeholder `搜索全文、标题、作者、DOI、笔记…（支持 tag: / is:）`; sort select aria `论文排序`; view toggles aria `表格`/`卡片`; `显示列`. Sidebar `aria-label=论文库导航`: `全部论文 0`; `目录` (5 defaults: 待读/精读/已读/方法/实验) + `新建 / 管理`; `标签` + `管理`; `任务中心`; `设置与状态`.

1. Discoverability: First action is obvious — onboarding step 2 and the green top-right `导入` button both point to importing a PDF. Sidebar taxonomy is visible up front.
2. Input constraints/defaults: No inputs required to start; 5 default categories exist (a bit unusual as "categories" are actually reading-status-like defaults). No configuration needed to import/read.
3. Same-frame feedback/next step: Empty-state onboarding explains the 3 steps and shows import buttons in-frame.
4. Outcome in viewport: Yes, all primary actions are inside 1408x880; no clipping (page scroll 1408x880).

## Step 2 — Import a PDF (passed)

Screenshots: `screenshots/02-import-entry.png`, `screenshots/03-imported.png`.
Exact actions: clicked button `导入` (aria `导入论文`) → visible popup (role=dialog aria `导入方式`) with 4 buttons: `导入本地 PDF`, `从 Zotero 导入`, `通过 DOI / arXiv 导入`, `导入 BibTeX / RIS 文献清单`. Clicked `导入本地 PDF`; OS dialog mock returned `attn.pdf`. Row appeared: title button `Attention Is All You Need`, authors `Ashish Vaswani, …`, year `2017`, citations `—`, status button `未读`, action buttons aria `阅读 Attention Is All You Need` (title `打开阅读器`), `AI 生成标签 …`, `更多操作 Attention Is All You Need`. Sidebar `全部论文 1`; toast `导入 1 篇`.

1. Discoverability: High. Import button is top-right green primary and duplicated in onboarding.
2. Input constraints/defaults: Dialog accepts multi-select PDFs; import menu clearly separates local PDF, DOI/arXiv, Zotero, BibTeX/RIS. Good defaults; no formats explained beyond labels.
3. Same-frame feedback/next step: Row appears automatically; toast `导入 1 篇`; counts update to 1.
4. Outcome in viewport: Yes, new row visible at top of table; no clipping.

## Step 3 — Reader, page turn, return to library (partial — progress refresh lag)

Screenshots: `screenshots/04-reader.png`, `screenshots/05-reader-page2.png`, `screenshots/06-back-library.png`.
Opened via row button `阅读 Attention Is All You Need`. Reader: top tab bar (`论文库` tab + paper tab + close), toolbar with aria `返回论文库`, `目录与页面导航`, text tabs `原文` (active), `对照`/`译文` (disabled until translation), aria `上一页`, input aria `跳转页码` value 1, `/ 15`, aria `下一页`, zoom select aria `缩放比例` (163%), `一键适应页宽`/`适配页宽`, tools `划词即译`, `选区工具栏`, `翻译全文`, `框选`, `抓手`, `键盘快捷键`, `切换配色主题`, `收起侧栏`, `参考文献`, `打开设置`, `更多工具`; right panel `阅读助手` / `笔记`. PDF rendered on canvas (997x1290 pages, 2 canvases) with selectable text layer (`Abstract` and full first-page text visible). Clicked aria `下一页`: page input 1 → 2, screenshot 05 shows page 2. Returned via aria `返回论文库` button.
Important observation: immediately after returning, the library row still showed `未读` and no `p.2/15` (row text: `…2017 — 未读`). The updated `在读 p.2/15` only appeared after the next list refresh (typing a search query in step 4). So progress was saved but row state was stale in the same frame. Also the reader remains open as a top tab (`论文库 | Attention Is All You Need`) on the library screen.

1. Discoverability: High — row has explicit book icon with title `打开阅读器`; reader back button aria `返回论文库` plus `论文库` tab. Page controls `上一页/下一页` + page input are standard and labeled.
2. Input constraints/defaults: Zoom defaults to 163% "适应页宽" and page 1/15; reasonable. `对照`/`译文` disabled before translation, understandable via title `尚未生成译文`.
3. Same-frame feedback/next step: Page turn is immediate (input 1→2, canvas scrolls to page 2). Returning gives library immediately, but row status/progress does not update until a later refresh — a feedback inconsistency.
4. Outcome in viewport: Yes; page 2 content inside reader viewport; row visible on return.

## Step 4 — Search and filter (passed)

Screenshots: `07-search-match.png`, `08-zero-result.png`, `09-search-recovered.png`, `10-filter-category-empty.png`, `10b-filter-inprogress.png`.
Typed `Attention` into aria `论文搜索`: list narrowed to the paper (`1–1 / 1`), row now showed `在读 p.2/15` (refresh effect). Typed `zzz-no-such-paper-9876`: empty state `没有匹配的论文` + `导入 PDF 后即可离线阅读；翻译、解释与问答按需调用已配置的模型。` + `导入 PDF` button. A visible clear-search `×` button with aria-label `清除搜索` is present inside the search box whenever the query is non-empty (observed in `ui-dumps/08-zero-result.json` at box [845,69,26,26] and visible in screenshot 08); it was not clicked in the scripted run. Pressing Esc in the search field did NOT clear the query; recovery in run used manual select-all/delete, after which the row returned. Clicked sidebar `方法` (default empty category): empty state `当前分类没有论文`; recovered via `全部论文`. Clicked quick filter button `在读` → in-progress paper shown; `全部` restores.

1. Discoverability: Search box is prominent top-center with descriptive placeholder (mentions `tag:` / `is:` syntax). Category tree and quick filters (`全部/未读/在读/已读/已有译文/星标`) are visible.
2. Input constraints/defaults: Live search with no submit required; clear `×` appears when text is present (good); Esc does not clear (minor friction); query persists when switching category? (not tested).
3. Same-frame feedback/next step: Results update live; counts `0` and empty state are clear; `导入 PDF` CTA appears even for a zero-result search (reasonable fallback). `清除搜索` button is the obvious recovery affordance.
4. Outcome in viewport: Yes; empty state and controls centered in active viewport.

Issues: Esc does not clear query; clear-search × exists but scripted recovery used manual clearing (not a product failure).

## Step 5 — Create category & tag, assign paper (passed)

Screenshots: `11-category-dialog.png`, `11-category-create.png`, `12-category-created.png`, `13-tag-create.png`, `14-tag-created.png`, `15-row-more-menu.png`, `16-assign-dialog.png`, `16b-assign-filled.png`, `17-assigned.png`.
Category: clicked sidebar `新建 / 管理` → modal `管理论文目录` ("目录可分层，一篇论文可以属于多个目录。父目录会包含子目录的论文。"). Select aria `编辑目录` options initially `新建目录, 待读, 精读, 已读, 方法, 实验`; filled aria `目录名称` = `ReadingList`; clicked button `新建目录`; toast `目录已保存`; select options after include `ReadingList`; dialog also exposes 目录整理/合并到/合并目录/删除目录 with hint `删除与合并都不会删除论文，只调整目录关系`. Closed via aria `关闭目录管理`.
Tag: clicked sidebar `管理` (next to 标签) → dialog `管理标签` ("重命名、改色、索引论文或删除标签；删除只解除论文关联。"). Filled input aria `新标签名称` (placeholder `新建标签…`) = `priority`; clicked button `新建`; tag appeared in dialog; closed via aria `关闭标签管理`. Sidebar then showed a `priority` tag item.
Assign: row button aria `更多操作 Attention Is All You Need` opens menu (role=dialog aria `论文操作`): `快速预览, 打开阅读器, 编辑资料, 分类 / 标签, 翻译全文（快速）, 打开文件位置, 导出 BibTeX, 导出 RIS, 复制 GB/T 7714 引文, 复制 BibTeX, 移到回收站`. Clicked `分类 / 标签` → dialog `分类与标签` ("已选 1 篇论文 · 只添加，不移除已有归类。") with tabs/buttons `添加归类`, `移除归类`, select aria `添加到目录` (options `不添加目录, 待读, 精读, 已读, 方法, 实验, ReadingList`), input aria `批量标签` (placeholder `例如：强化学习，待读`), `取消`, `保存分类与标签`. Selected `ReadingList`, typed `priority`, clicked `保存分类与标签`. Dialog closed; sidebar showed `ReadingList 1` and `priority 1`; row showed chips `ReadingList #priority`.

1. Discoverability: Category creation behind `新建 / 管理` is reasonably labeled; tag creation is behind a small `管理` link next to `标签` — less obvious but discoverable by sidebar reading. Assignment via `更多操作` → `分类 / 标签` is a deeper path (3 clicks) but menu labels are clear.
2. Input constraints/defaults: Name inputs required (`新建目录` disabled while empty); `上级目录` defaults to `顶层目录`; tag accepts free text; assign defaults to `不添加目录` and "只添加，不移除已有归类" is explained. No inline duplicate/name validation errors encountered.
3. Same-frame feedback/next step: Save closes dialog, toast `目录已保存` for category; sidebar counts and row chips update immediately. Good.
4. Outcome in viewport: Dialogs centered and fully visible; row at top of list visible; menu near right edge stays inside window.

## Step 6 — Add a note (passed)

Screenshot: `screenshots/18-note.png` (dump `ui-dumps/18-note.json`).
Reader → right panel tab button `笔记`. Panel shows textarea aria `整篇阅读笔记` (placeholder `边读边写…支持 Markdown，停止输入 600ms 后自动保存`), buttons `+ 套用精读模板`, `+ 引用当前页 p.2`, `预览`, `导出精读笔记 .md`, annotation search input aria `搜索批注`, chips `全部/核心结论/方法与公式/实验与数据/存疑与局限`. Typed `Key idea: self-attention replaces recurrence. (passA note)`, waited 1.8s; value persisted in field. No explicit "已保存" text observed; placeholder documents auto-save.

1. Discoverability: Right panel tab `笔记` is visible next to `阅读助手`; textarea placeholder clearly says it auto-saves. Annotation tools exist but not required; task says "note or annotation".
2. Input constraints/defaults: Free Markdown text, auto-save after 600ms idle; no save button needed. No character limit visible.
3. Same-frame feedback/next step: Text stays in field; auto-save not explicitly confirmed in UI within observed window (no save toast observed), only documented in placeholder. Persistence verified after relaunch on the second paper (see step 9).
4. Outcome in viewport: Yes, notes panel and buttons visible in right sidebar; textarea height 206px.

## Step 7 (supplemental) — Second paper import/assign/page-turn/note (passed)

Screenshots: `19-imported-second.png`, `20-second-assigned.png`, `20b-second-note.png`, `20c-before-delete` dump.
Imported `hybridflow.pdf` via same `导入` → `导入本地 PDF`; result row `HybridFlow: A Flexible and Efficient RLHF Framework` (2024, authors Guangming Sheng et al.), sidebar `全部论文 2`. Assigned `ReadingList` + `priority`; row showed `ReadingList #priority`; sidebar counts `ReadingList 2`, `priority 2`. Opened reader, clicked `下一页` (page 1→2, `p.2/19` after refresh), added note `HybridFlow note: persistence check. (passA note)`.

1. Discoverability: Same flows as steps 2/5/6; multi-paper table works with 2 rows.
2. Input constraints/defaults: Same as above.
3. Same-frame feedback/next step: Import toast `导入 1 篇`, assignments/counts updated immediately.
4. Outcome in viewport: Yes; both rows visible (`1–2 / 2`).

## Step 8 — Delete paper + find trash/restore (FAILED — trash entry undiscoverable)

Screenshots: `21-delete-menu.png`, `22-delete-toast.png`, `23-after-delete.png`, `24-trash-settings-backup.png`, `25-trash-search-attempt.png`, `25b-after-trash-hunt.png`.
Clicked row `更多操作` → menu item `移到回收站` (red, trash icon, bottom of menu).
- Confirmation UX: **None.** No modal/confirm dialog (`role=dialog` count 0); single click removes row immediately. Undo not offered in dialog.
- Deleting `Attention Is All You Need` removed its row: after delete, library rows = only HybridFlow (row removed = true). A toast appeared at bottom: `已移到回收站：Attention Is All You Need` — plain `<div>` text (no role, not inside button/link, no undo/restore action), at [586,823,236,33]; it fades after ~3.5s.
- Toast is non-interactive: clicking the toast text did nothing (row restored = false). Ctrl+Z did not restore (row restored = false).
- Stale open reader tab: the tab strip still showed tabs `论文库`, `Attention Is All You Need`, `HybridFlow: A Flexible and Efficient RLHF Framework` after deletion (screenshot 22); page `innerText` therefore still contains the deleted title, but it is not a library row and disappears after relaunch. This could mislead a user into thinking the paper is still around.
- **Trash/restore hunt (all user-visible only):**
  1. Scanned all visible text for `回收|垃圾|还原|恢复|撤销|trash|recycle`: zero hits in library/chrome after toast faded.
  2. Sidebar: only `全部论文`, 目录 defaults + `新建 / 管理`, 标签 `管理`, `任务中心`, `设置与状态` — no 回收站 entry; no icon-only trash button among all visible focusables.
  3. Toolbar/quick filters: `导入`, `全部/未读/在读/已读/已有译文/星标`, `表格/卡片/显示列`, search, sort — no trash filter; quick-filter group has no overflow (probe).
  4. Category dialog `管理论文目录`: no trash/restore. Tag dialog `管理标签`: no trash/restore. `任务中心`: "暂无翻译任务", no trash.
  5. `设置与状态` all six tabs (`通用与论文库`, `模型与 API（DeepSeek）`, `AI 阅读助手`, `云同步`, `备份与恢复`, `平板伴读`): only `备份与恢复` has `创建完整备份` / `恢复到新库并重启` (whole-library backup/restore to a new library, not per-paper trash); no trash entry anywhere (keyword hits were only `恢复` in "备份与恢复"/copy).
  6. Search syntax: typed `is:trash` and `is:deleted` (placeholder advertises `is:`): both returned `没有匹配的论文` (0 results) — even though a trashed paper exists.
  7. Keyboard: 22-stop Tab traversal through library (sort → import → view → quick filters → table/headers → row actions) hit no trash/restore control (dump in `passA-result.json` `trashHunt`).
  8. No right-click/context trash discovered; no visible link on toast.
- Conclusion: **trashDiscoverable = false**. The toast names `回收站`, but there is no visible recycle-bin entry, no restore list, and no undo mechanism. A general user cannot find or restore the deleted paper through the UI. Restore step is blocked/failed. (No source/DB/DevTools used; cannot prove no hidden shortcut exists, only that no visible/discoverable UI path was found.)

1. Discoverability: Delete action discoverable in row `更多操作` (labeled `移到回收站`), but no visible trash entry to ever retrieve it. This is the critical failure.
2. Input constraints/defaults: No confirmation dialog, no undo — one click permanently removes from view. Dangerous default for a general researcher.
3. Same-frame feedback/next step: Toast confirms "已移到回收站" for ~3s, but gives no "撤销" or "查看回收站" action; once it fades, no clue remains. Row disappears immediately. Reader tab for deleted paper remains open (confusing).
4. Outcome in viewport: Toast appears bottom-center inside window; row removal visible. Trash entry never in viewport because none exists.

## Step 9 — Close and relaunch with same profile (passed for remaining state; deleted paper NOT restored)

Screenshots: `screenshots/26-post-relaunch.png`, `screenshots/27-relaunch-note.png`.
Closed Electron app; relaunched with identical `MOONLIGHT_LIBRARY`, `MOONLIGHT_USER_DATA`, `XDG_CONFIG_HOME`, `--user-data-dir`. Relaunch ~6s.
Post-relaunch: sidebar still shows category `ReadingList` (count 1) and tag `priority` (count 1); library shows 1 paper (`HybridFlow…`, `2024`, chips `ReadingList #priority`, status `在读`, progress `p.2/19`); `Attention Is All You Need` row is absent and no reader tab remains. Opened HybridFlow reader: page input = 2; `笔记` textarea contains `HybridFlow note: persistence check. (passA note)`.

1. Discoverability: State reloads automatically; no login/prompt.
2. Input constraints/defaults: N/A; same profile dirs reused.
3. Same-frame feedback/next step: Library renders persisted counts and metadata; notes/position loaded in reader.
4. Outcome in viewport: Yes. Deleted Attention paper was NOT restored (expected given no trash UI); category/tag/note/reading-position persistence verified on the remaining paper.

## Step 10 — Layout / keyboard / console (passed)

- Window 1408x880 within 1600x1000 display (display scale 1). Library doc scroll 1408x880 (no horizontal overflow). Dialog overlays (category/tag/assign/settings) fit within window; long settings tabs scroll internally. Delete menu fits; toast at bottom-center in viewport.
- 22-stop Tab traversal logs in `passA-result.json` `trashHunt`: starts at `论文排序` select after blank click → `导入` → `表格`/`卡片`/`显示列` → quick filters (`全部`,`未读`,`在读`,`已读`,`已有译文`,`星标`) → table → column headers `标题/年份/引用量` → row checkbox/`星标`/title/`#priority` tag/`刷新引用量`/`切换阅读状态…`. No trap; no trash control. Sidebar nav was not visited in this partial traversal (started mid-page after click). Dialogs closed via visible ×/关闭 buttons in this run; Esc dismissal was exercised in exploratory probes. Search/category/tag/note inputs accept text normally.
- Console: `consoleErrors: []`, warnings: `[]`, pageerrors: 0, native alert/confirm dialogs: 0 across both launches (`passA-console.json`).
- No clipping/layout breakage observed at 1408x880; the main visual caveat is missing CJK font tofu in the runtime (environment).

## Key issues summary

1. **Blocker (trash/restore):** No visible recycle-bin entry or restore UI; delete has no confirmation or undo; toast mentions 回收站 but is non-interactive and fades. Deleted paper is unrecoverable via UI.
2. **Delete safety:** Single click `移到回收站` deletes immediately with no confirmation/undo.
3. **Stale reader tab after delete:** Deleted paper's tab stays open in tab strip until restart.
4. **Stale library row after returning from reader:** Status/progress (`在读 p.2/15`) not updated until next list refresh/search.
5. **Search zero-result recovery:** Clear-search × (aria 清除搜索) is visible in-field and empty state offers `导入 PDF`; Esc does not clear. (Clear button was observed in dump/screenshot; scripted recovery used manual clear.)
6. **Auto-save feedback:** Notes placeholder says auto-save after 600ms; no explicit saved indicator observed, though persistence after relaunch works.
7. **Environment:** CJK glyphs render as tofu boxes in screenshots due to no CJK fonts in runtime image; DOM/ARIA labels are intact.

## Artifact map

- `passA.mjs`, `helpers.mjs` — walkthrough script; exploratory probes moved to `probe-artifacts/`.
- `passA-run.log` — full action log; `passA-console.json` — console/pageerror/dialog capture (empty).
- `passA-result.json` — machine-readable steps, consoleErrors, trashDiscoverable=false, relaunchPersistence, mockUsed, trashHunt.
- `screenshots/` — 01-cold-start, 02-import-entry, 03-imported, 04-reader, 05-reader-page2, 06-back-library, 07-search-match, 08-zero-result, 09-search-recovered, 10-filter-category-empty, 10b-filter-inprogress, 11-category-dialog/create, 12-category-created, 13-tag-create, 14-tag-created, 15-row-more-menu, 16-assign-dialog, 16b-assign-filled, 17-assigned, 18-note, 19-imported-second, 20-second-assigned, 20b-second-note, 21-delete-menu, 22-delete-toast, 23-after-delete, 24-trash-settings-backup, 25-trash-search-attempt, 25b-after-trash-hunt, 26-post-relaunch, 27-relaunch-note.
- `ui-dumps/*.json` — visible text/roles/aria/boxes per key state.
- `run1/` — isolated library/profile dirs used for relaunch (mock PDF dialog only; no source/test files read or modified).

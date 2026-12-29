# Pass B · App Core White-Box Audit (read-only)

- Repo: `/home/bynshard/paperReader` (Moonlight)
- Start HEAD: `64347cd643c69766e8ec224e15b90e32c9379767`
- Start `git diff | sha256sum`: `1eebbca943eb8222f0a34734ba611fa85be138fcac3a80c4afe2ba731d91ed00`
- End HEAD / diff hash: **identical** (no source/config/test file was modified by this auditor; only this report was written).
- Method: static read of listed `app/src/*`, `app/electron/*` read-only, `core/src/*` read-only, `git diff`, docs and selected tests/e2e scripts. No build/test/Electron was executed.
- Labels: **[code]** = confirmed from source; **[runtime]** = depends on live rendering/network/IME/Electron behavior.

---

## 1. Signature & Core Feature Inventory

| Feature | file:line | Visible trigger / affordance | Keyboard / ARIA | Pass A discoverability prediction |
|---|---|---|---|---|
| Library table/cards, search, quick filters | `App.tsx:124-137, 318, 782-784`; `Library.tsx:18-25, 345-425, 468-539`; `PaperTable.tsx:315-349` | Header search input `论文搜索` (placeholder mentions `tag:`/`is:`), sort select, quick-filter pills (`快捷筛选`), view toggle/columns | `Ctrl/Cmd+K`, `/` focus search (`Library.tsx:264-274`); table keyboard model (`PaperTable.tsx:227-313`) | visible |
| Folder tree (nested, parent includes descendants, drag/drop, context menu) | `App.tsx:813-816`; `FolderTree.tsx:12-132`; `folders.ts:3-15`; `core/src/search.rs:522` | Sidebar 目录 tree, chevrons, right-click menu, drag papers/categories | `role=tree/treeitem`, `aria-level/selected/expanded`; Enter select, Space toggle, Arrows nav/collapse (`FolderTree.tsx:50-79`) | visible; **bulk expand/collapse-all buttons removed in diff** (`FolderTree.tsx:94`) |
| Folder manager (create/edit/move/merge/delete) | `App.tsx:814, 920`; `FolderManager.tsx:76-107` | Sidebar `目录 → 新建 / 管理` modal | form labels; destructive delete uses in-app confirm | visible |
| Tag manager (create/rename/color/delete/all-delete) | `App.tsx:818, 921`; `TagManager.tsx:11-121` | Sidebar `标签 → 管理`; new inline `新建标签…` + `新建` (`TagManager.tsx:90`) | buttons/inputs labelled; **new Enter handler lacks `isComposing` guard** | subtle (create field has no dedicated CSS; sits above filter) |
| Bulk organize add/remove category & tags | `App.tsx:877-878, 922`; `Library.tsx:548-556`; `OrganizePapers.tsx:9-90` | Selection batch bar: `分类 / 标签` and new `移除分类 / 标签`; modal segmented `添加归类 / 移除归类` | form/select/checkbox pills labelled; remove-mode select still `aria-label="添加到目录"` (`OrganizePapers.tsx:52`) | visible once rows selected; remove entry is new in diff |
| Short note (inline, ≤300 chars, optimistic lock) | `Library.tsx:202-236, 332-343, 521-525`; `PaperTable.tsx:165-167, 187`; `App.tsx:881-882` | Row `速记` button / inline `＋ 添加速记` | `aria-label="一句话速记 …"`, autoFocus input, `role=alert` error | visible in menu/card; subtle in table default preset (column hidden) |
| Inspector detail (in-place edit, autosave, drafts, conflict recovery) | `App.tsx:452-464, 897-900`; `Inspector.tsx:78-404` | Single click row/title opens right panel `论文详情` | labelled inputs, `role=alert`, `role=status`, autosave status | visible |
| Paper editor modal (metadata, categories, tags, notes, abstract) | `App.tsx:876, 933`; `PaperEditor.tsx:208-297`; `Reader.tsx:2946, 2992` | Row/menu `编辑资料` | form labels, `role=dialog`; discard confirm | visible via row menu; subtle in reader |
| Trash / recycle bin (trash, restore, purge, empty) | `App.tsx:41, 126, 340, 699-726, 780-784, 892`; `Library.tsx:544-546`; `PaperMenu.tsx:27-33`; `PaperTable.tsx:265-286` | **No visible entry to trash view after diff**: sidebar `回收站` item removed (`App.tsx:782-784`), quick filters omit trash (`Library.tsx:18-25`), `清空回收站`/restore only render if already `trashed` (`Library.tsx:366, 544-546`) | `Trash` row action exists in menu/keyboard Delete, but view is unreachable | **hidden / unreachable** (P0 finding) |
| PDF reader (source/translated/dual, zoom, rotate, fit, zen, pan) | `Reader.tsx:2990-3215`; `PdfPane.tsx`; `paper` modes/capsules | Reader header buttons + `⌘/Ctrl+F`, `?`, `W/R/H/F`, `Space`, `Alt+←/→`, `Ctrl+W`, `Ctrl+Tab` | shortcuts listed in `ShortcutsModal.tsx:14-41`; most handlers guard `isComposing` | visible; shortcuts partly hidden |
| Selection toolbar / translation / explain / claim check / combined selection | `Reader.tsx:3200-3315, 2624-2675, 2830-2890` | Floating toolbar on PDF text selection; side panel `选段翻译` | labelled buttons; Esc/selection logic | visible after selecting text |
| PDF find bar | `FindBar.tsx:19-124`; `Reader.tsx:3131-3145` | `Ctrl/Cmd+F` / Find icon; input `文内查找关键词`, case button, prev/next | Enter guarded; Esc close; `role=search/status/alert` | subtle (shortcut + icon) |
| Reader outline / thumbnails / figures / annotations nav | `ReaderNav.tsx:32-235`; `Reader.tsx:3000, 3161` | Header `目录与页面导航` icon opens tabs `目录/页面/图表/批注` | outline tree buttons labelled; no roving keyboard for outline rows | subtle (icon-only header trigger) |
| Citation side panel + inline citation links | `Reader.tsx:394-404, 2212-2560, 3105, 3183, 3208`; `PdfPane.tsx:414-470, 570-585, 774-779, 1058-1067` | Header `参考文献` icon; click `[N]` text or native PDF link over citation | button/link roles; search fallback external links | subtle (icon + requires clicking a citation) |
| Citation counts (refresh single/batch, cached, sortable column) | `App.tsx:883`; `Library.tsx:177-201, 520, 576`; `PaperTable.tsx:182-185`; `Inspector.tsx:356`; `core/src/citations.rs:53-86` | Row cite count + refresh icon; batch `⋯ 更多 → 更新引用量`; sort `引用量（从高到低）` | labelled buttons, status region | visible for table; batch refresh hidden in overflow menu |
| Auto metadata fill (DOI/arXiv/Crossref/S2 title) | `Inspector.tsx:271-299, 355`; `PaperEditor.tsx:87-139, 230`; `core/src/pdfmeta.rs:740-790, 933-1018` | `自动补全资料` / `通过 DOI / arXiv 自动补全` | buttons/labels; result toast/status | visible in Inspector/Editor |
| Zotero import | `App.tsx:743-771, 937-990` | Import menu `从 Zotero 导入`; modal probe/collections/import | labelled inputs, report boxes | visible |
| Bibliography import/export & copy citation | `App.tsx:263-282, 728-741`; `Library.tsx:387-397`; `PaperMenu.tsx:50-55`; `PaperTable.tsx:245-253` | Import menu `.bib/.ris`; row menu `导出 BibTeX/RIS`, `复制 GB/T 7714 引文`, `复制 BibTeX`; `Ctrl+Shift+C` | shortcuts partly only in table handler, not in `ShortcutsModal` | visible in menus; shortcut hidden |
| Cloud sync / backup / duplicate finder | `SettingsModal.tsx:157-162`; `App.tsx:139, 209-219` | `设置与状态` modal tabs | form labels | visible inside settings |
| AI assistant (chat, digest, selection explain, synthesis, library agent) | `Reader.tsx:2186-2200, 2700-2745, 3480-3600`; `App.tsx:879-880, 923-932` | Side panel `阅读助手`, digest button, composer, batch `⋯ 更多 → 跨论文提问/对比矩阵/整理 Agent` | Enter guarded, `aria-label`s; `aiRequest` lock for chat | visible (synthesis/agent in overflow menu) |
| Library shortcuts cheat-sheet (`?`) | `App.tsx:344-355, 915`; `ShortcutsModal.tsx:14-41` | None visible in library header after onboarding hides tips (`Library.tsx:446-453`); `?` key only | `role=dialog`, Esc closes | **hidden** in non-empty library |
| Saved searches | `SavedSearchEditor.tsx:1-204`; no import/mount in `App.tsx`/`Library.tsx`; no API/backend method | No visible trigger; component not reachable | modal component only | **hidden / unimplemented** |
| Drag-drop PDF import & paper→folder/tag | `App.tsx:518-541, 787-796`; `drag.ts:1-38` | Drop overlay `松开即可导入 PDF`; draggable rows/items | pointer only, no keyboard equivalent | subtle (discoverable only by dragging) |

---

## 2. White-box Anti-Pattern Scan

### 2.1 Swallowed errors / console-only catch / stuck pending locks

| # | file:line | Mechanism | User-visible impact | Sev | Confidence |
|---|---|---|---|---|---|
| S1 | `App.tsx:244-252` | `reload()` refreshes open Inspector via `api.getPaper` inside `catch {}` that silently keeps stale panel | If paper was deleted/purged/unavailable elsewhere, Inspector keeps showing it until manual close; no error. Also concurrent reload responses can overwrite newer detail (no sequence token) | P3 | [code] |
| S2 | `App.tsx:482, 492` | `backfillMetadata` silently catches per-row and per-network errors | Intended "quiet" backfill, but user gets no indication metadata fill failed (except generic import toast) | P3 | [code] |
| S3 | `Reader.tsx:2223-2226, 2275, 2285, 2402` | `extractReferences` / `searchBlocks` / `parsePage` failures are converted to `[]` | Citation/figure resolution failures degrade to "未找到完整参考文献条目" / "当前 PDF 未识别到参考文献列表" with no error reason; retry impossible to diagnose | P3 | [code] |
| S4 | `Reader.tsx:860, 875` | preset status and AI history `.catch(() => undefined)` | Silent failure of model preset load / chat history reload; UI shows stale/empty without feedback | P3 | [code] |
| S5 | `Library.tsx:194-200` | `refresh()` resets `refreshing` only inside `if (alive.current)` | If Library unmounts mid-refresh, state lock not reset; harmless while App keeps Library mounted, but a future unmount/remount would be affected. Also state-based `refreshing` is not a synchronous lock (double invocation before re-render) | P3 | [code] |
| S6 | `TagManager.tsx:52-56, 68-72` | `run()` calls `onChanged()` only after the action Promise resolves; if bulk tag deletion fails mid-loop, earlier deletes succeeded but `onChanged` is skipped | List still shows deleted tags; modal error shown, but next open/refresh required to reconcile | P3 | [code] |
| S7 | `Library.tsx:212-224` | If short-note save fails and reload of latest note also fails, conflict payload is not populated (comment) | User sees raw save error only; cannot diff/overwrite in-place | P3 | [code] |
| S8 | `PdfPane.tsx:1074` | `resolveDest` swallows malformed destination errors (`catch {}`) | Clicking an internal link with invalid dest does nothing (no toast/preview) | P3 | [code] |

No stuck `loading/busy` lock found in `Inspector` (`finally` at `Inspector.tsx:206-209`), `TagManager` (`33-34`), `FolderManager` (`30-31, 40-41`), `OrganizePapers` (`33-37`), `PaperEditor` (`136-138, 163-166, 192-194`), `FindBar` (`81-84`), `Reader.addHighlight` (`2671-2674`), `Reader` PDF load (`1232-1236`).

### 2.2 Fake persistence / dead affordances / hardcoded prod data

| # | file:line | Mechanism | Impact | Sev | Confidence |
|---|---|---|---|---|---|
| F1 | `SavedSearchEditor.tsx:80-91`; no mount in `App.tsx`/`Library.tsx`; `App.tsx` `nav`/`Library` have no saved-search UI | Component calls optional `api.saveSearch` from a custom cast; `api` has no `saveSearch`, no `save_search` in `main.cjs`/core | "Saved searches" module is completely dead/unwired; even if mounted, saving always throws `当前客户端不支持保存搜索` | P2 | [code] |
| F2 | `App.tsx:41, 126, 340, 892`; `Library.tsx:18-25, 366, 544-546`; `PaperMenu.tsx:27-33` | Trash view state exists but no UI sets `filter.kind === "trash"` anymore; `onRestore`, `onPurge`, `onEmptyTrash`, restore batch bar all require `trashed === true` | Recycle-bin restore/empty/purge entry is dead UI from the user's perspective; trashed rows never listed | **P0** | [code] |
| F3 | `App.tsx:235-253` | `reload()` is recreated each render; `backfillMetadata` is `useCallback(..., [])` and closes over the initial `reload` whose `inspect` was `null` | If Inspector is open when background metadata backfill finishes, the detail panel is not refreshed by that reload (list refreshes normally) | P3 | [code] |
| F4 | `FolderTree.tsx:22, 41-45` | `closed` collapse state is memory-only local state, resets on remount/app restart | Collapsed-branch preference not retained; minor (not documented as persisted) | P3 | [code] |
| F5 | `styles.css` (no `.tag-create` rule; `grep tag-create` empty) + `TagManager.tsx:90` | New create-tag row has no CSS; `.tag-list` is `flex-direction: column` (`styles.css:893`) | Input and `新建` button stack vertically and have unpolished spacing vs. adjacent `筛选标签` input | P3 | [code] (+[runtime] visual) |
| F6 | `FolderTree.tsx:94` + `styles.css:770-773` | Expand-all/collapse-all buttons removed from JSX; their `.icon-btn` CSS remains dead (`styles.css:772-773`) | Dead CSS only | P3 | [code] |
| F7 | No no-op `onClick`, `TODO`/`FIXME`, hardcoded mock data found in scope production paths | — | — | — | [code] |

### 2.3 Unguarded concurrency / races

| # | file:line | Mechanism | User-visible impact | Sev | Confidence |
|---|---|---|---|---|---|
| C1 | `Reader.tsx:2260-2317, 2318-2332, 2372-2399` | `openBibliographyForReference` / `openBibliographyPanel` await full-PDF `extractReferences()` with **no request token/AbortController**; on return each unconditionally `setBibliography(...)`. `openTextReference` sets placeholders immediately and fires it asynchronously | Clicking citation `[5]` then quickly `[12]` (or double-clicking 参考文献) lets whichever scan finishes last overwrite the panel; active row/number can belong to the other click. No cache: every citation click rescans the whole PDF | P2 | [code]; exact symptom [runtime] |
| C2 | `Reader.tsx:2228-2247, 2529, 2538, 2544` | `resolveBibliographyMetadata` has no per-row sequence token; concurrent calls for same row can resolve out of order, and a late rejection sets `metadata: null, error` overwriting an earlier success | Error message can replace a successfully loaded abstract/citation count (especially row click + retry/other row re-click) | P3 | [code] |
| C3 | `PdfPane.tsx:570-585, 774-779, 1058-1067, 1820-1825` | `citationInLink` joins only spans whose overlap area ≥20% of the **span's** area. If pdf.js renders a long text-item span and the link box hugs only `[5]`, no span qualifies → returns null → falls back to internal-link preview. Conversely if the whole line span qualifies, `matchTextReference(text)` returns the **leftmost** citation in the line, not necessarily the one under the link. Also both `onMouseUp` and `onClick` call `handleTextReference`, and link button click calls `citationInLink` + `resolveDest`; an unclassified native link over text can fire both preview and text-reference handlers | Citation link opens wrong/none preview; duplicate citation opens / double extraction | P2 | [code]; real geometry [runtime] |
| C4 | `App.tsx:625-652`; `Library.tsx:552`; `PaperTable.tsx:209`; `Reader.tsx:3500` | `autoTagPaper`/`autoTagMany` have **no in-flight lock** and buttons stay enabled while sequential AI calls run; double click launches overlapping paid `ai_tag_paper` requests (same for single-row AI button) | Duplicate model calls/token spend; racing toasts; possible conflicting tag writes | P2 | [code] (+[runtime]) |
| C5 | `App.tsx:607-623` | `translateMany` loops sequentially with no busy/lock; repeated click before loop finishes starts another batch | Backend `idx_jobs_active_paper` (`core/src/library.rs:834`) rejects duplicate active job per paper, but user sees partial "批量翻译失败（已加入 N 篇）" toast | P3 | [code] |
| C6 | `App.tsx:244-252, 466-498` | `reload()` detail refresh has no sequence guard; concurrent reloads can resolve out of order and set older `paper`. `backfillMetadata` closes over stale `reload`/`inspect` | Stale detail snapshot; missed detail refresh (see F3) | P3 | [code] |
| C7 | `TagManager.tsx:75-79`; `OrganizePapers.tsx:26-38`; `FolderManager.tsx:33-42` | Create/save rely only on React `busy` state (not a synchronous ref lock); rapid double submit before re-render can send two requests. `PaperEditor` (`PaperEditor.tsx:141-143`) and `Reader.addHighlight` (`Reader.tsx:2627-2628`) do use synchronous ref locks | Duplicate requests; backend unique/optimistic checks usually turn the second into a confusing error banner that can replace a success message | P3 | [code] |
| C8 | `core/src/organization.rs:124-132` | `tag_create` does `SELECT EXISTS ... COLLATE NOCASE` then `INSERT` without a transaction; `tags.name` is `UNIQUE` binary (`core/src/library.rs:71`) | Concurrent creates can insert case-variant duplicates (e.g. `ML`/`ml`) or produce a raw SQLite UNIQUE error for exact duplicates instead of the friendly `已有同名标签` | P3 | [code] |
| C9 | `App.tsx:142-201` / `Inspector.tsx:163-212` | Inspector `flush()` while-loop + `inFlight` ref is correctly guarded; closing via `changeFilter` returns silently if flush fails | Clicking a folder/tag while Inspector has an unresolved save conflict appears to do nothing (no toast); user must notice Inspector error box | P3 | [code] |

### 2.4 Unprotected destructive actions / raw error leaks

| # | file:line | Mechanism | Impact | Sev | Confidence |
|---|---|---|---|---|---|
| D1 | `App.tsx:699-703`; `PaperMenu.tsx:57`; `Library.tsx:554`; `PaperTable.tsx:281` | Row menu `移到回收站` and batch bar `移到回收站` call `onTrash`/`onTrashMany` **without confirmation** (only keyboard Delete path confirms; confirm text itself says "可以在回收站中恢复") | With trash view unreachable (F2), one misclick in row menu makes a paper vanish from library with no confirmation and no UI restore path; users perceive permanent data loss | **P0** (combined with F2) | [code] |
| D2 | `TagManager.tsx:85-86`; `ModalBackdrop.tsx:31-36` | ModalBackdrop focuses first tab stop in DOM; TagManager header renders `全部删除` danger button before close button, so initial focus lands on destructive "delete all" | Keyboard Enter/Space immediately after opening tag manager opens the destructive confirm (confirm's own safe focus on 取消 prevents one-keystroke deletion, but focus is still on a destructive control) | P2 | [code] |
| D3 | `App.tsx:449, 668, 512`; `Library.tsx:410`; `Reader.tsx:2544`; `App.tsx:269` etc. | Raw `String(e)` / `(e as Error).message` shown in toasts/error boxes; `cleanIpcError` exists (`errorHumanizer.ts:97-107`) but is used only by `BackupSettings.tsx:3,5`; `TaskCenter.tsx:5,129` humanizes title but still exposes raw text in details | Electron IPC rejection framing (`Error invoking remote method 'api:call'...`) or raw backend/HTTP strings can appear directly in UI, contrary to `errorHumanizer` intent | P3 | [code]; exact framing [runtime] |
| D4 | scope-wide `grep` | No native `window.alert/confirm/prompt` found in `app/src` or `main.cjs`; in-app `ConfirmDialog` used for destructive deletes | Pass | — | [code] |
| D5 | `ConfirmDialog.tsx:70-76` | Destructive confirm focus goes to cancel; non-danger confirm focus goes to confirm button | Safe for `danger:true`; Delete-key trash dialog is not danger-flagged (`PaperTable.tsx:281`) so focus lands on `移到回收站` (still requires explicit Enter) | P3 | [code] |

---

## 3. Current Diff Regression Audit

Diff reviewed: `app/electron/main.cjs`, `app/src/App.tsx`, `FolderTree.tsx`, `Inspector.tsx`, `Library.tsx`, `OrganizePapers.tsx`, `PdfPane.tsx`, `Reader.tsx`, `TagManager.tsx`, `api.ts`, `styles.css`, `types.ts`, tests, core (`main.rs`, `organization.rs`, `pdfmeta.rs`).

| Touched behavior | What changed | Verdict / risk | Lines |
|---|---|---|---|
| Sidebar navigation entries | Removed `星标`, `未读`, `回收站` nav items; `PILL_FILTERS`/`QUICK_FILTERS` cover favorite/unread/reading/read/has_translation but **not trash**; `title` still has trash branch; `trashed` prop never true | **P0 regression: trash/recycle-bin view has no entry anywhere** (`setFilter` only called at `App.tsx:338` with `changeFilter(next)` and `App.tsx:763` `{kind:"all"}`; no caller passes `{kind:"trash"}`). Row menu/batch trash still work and are unconfirmed (D1), so users lose papers with no restore path. `acceptance.mjs:255` e2e expects button `回收站`, will fail | `App.tsx:340, 782-784, 892`; `Library.tsx:18-25, 366, 544-546` |
| Search/filter after reload | `reload()` explicitly refetches all `["papers"]` and `["taxonomy"]` queries; filter/query live in App state and survive | Correct. Quick filters render for category/tag views with none active; search placeholder/shortcuts unchanged. Note `changeFilter` can silently abort if Inspector flush fails | `App.tsx:235-243, 335-339, 862`; `Library.tsx:264-274, 356, 379-385` |
| `App.reload` detail refresh | New `getPaper(inspect.summary.id)` after refetch, updates `inspect.paper` with id equality check; silent catch | Mostly correct; Inspector effect deliberately ignores refreshed prop while dirty/in-flight (`Inspector.tsx:120-139`). Risks: silent failure (S1), no request sequence token (C6), `summary` not refreshed, stale closure in `backfillMetadata` (F3) | `App.tsx:244-252` |
| Trash/restore | No restore entry changed in `PaperMenu`/`Library`, but entry to trash view removed | **P0** (F2/D1). Existing `Library.test.tsx:50-76` only renders `<Library trashed/>` directly, masking missing App wiring | above |
| Citation side panel & PDF citation links | `PdfPane` new `citationInLink` + `resolveDest` early route to `onTextReference`; `Reader` shows `citation_count/source/url`, search fallback links on metadata error/no-abstract; `ReferenceMetadata` type extended; `resolve_reference` enriches via Semantic Scholar | Link encoding/domain filtering looks safe; `target=_blank` works via main `setWindowOpenHandler` (`main.cjs:618-621`). Risks: C1/C2 races; C3 overlap threshold/leftmost match/duplicate mouseup+click; internal-link button tooltip still says `预览并跳转到文中位置` even when it opens bibliography (`PdfPane.tsx:774`); search fallback only appears after error or loaded metadata without abstract (not while loading). `local_reference` returns stored citation fields as-is, no enrichment for local rows with null count (`core/src/pdfmeta.rs:833-866`) | `PdfPane.tsx:570-585, 774-779, 1058-1067`; `Reader.tsx:394-404, 2523-2560`; `core/src/pdfmeta.rs:833-906` |
| PDF metadata/citation counts (core) | Crossref parse now takes `is-referenced-by-count`; title search falls back to Semantic Scholar; `enrich_citation_count` called only from `resolve_reference`; schema columns already exist (`organization.rs:10-18`) | Columns/JSON types line up. **`refresh_metadata` / `apply()` does not persist citation_count/source/url** (`pdfmeta.rs:933-979, 984-1010`) — so "自动补全资料" won't populate citation counts even when Crossref returns one; consistent with docs' explicit-refresh rule but worth confirming as intended. `parse_arxiv_atom` sets `doi: doi.clone()` needlessly (no behavior change). Semantic Scholar prefix/rate-limit behavior needs live network check. Tests cover parsing only; no tests for enrichment failure/mismatch or RPC output | `core/src/pdfmeta.rs:557-565, 622-637, 656-733, 768-815, 826-906, 933-1010` |
| Creating tags | New `TagManager` input/button + `api.tagCreate` + `main.cjs` whitelist `tag_create` + core dispatch/impl; backend validates 1–100, NOCASE duplicate check, inserts tag | Happy path correct and wired end-to-end. Issues: Enter handler no `isComposing` guard (Chinese IME commit creates partial tag); no `maxLength` on UI input; no auto-select of created tag; `TagManager.test.tsx:4` api mock lacks `tagCreate` so no test covers creation; `.tag-create` unstyled; backend check-then-insert not transactional (C8) | `TagManager.tsx:75-79, 90`; `api.ts:385`; `main.cjs:60`; `core/src/main.rs:598`; `organization.rs:124-132` |
| Remove category/tag | `OrganizePapers` accepts `initialMode`; App adds `organizeMode`; Library batch bar adds `移除分类 / 标签`; backend already had transactional `bulk_unassign` (`organization.rs:102-123`) | Flow works logically. Issues: no confirm (reversible, low risk); no success toast/failure count shown (modal simply closes after `onSaved`); remove-mode `<select>` keeps `aria-label="添加到目录"`; when `initialMode` prop changes while mounted it is ignored (unmount between opens in practice). `Library.test.tsx:41` only checks callback wiring; `OrganizePapers.tsx:9` `initialMode` not tested from App | `OrganizePapers.tsx:9-10, 26-38, 51-55, 86`; `Library.tsx:551`; `App.tsx:109, 877-878, 922` |
| Folder tree keyboard/collapse | Removed toolbar `全部展开目录`/`全部折叠目录` buttons; label changed `N 个目录` → `目录 · N`; toolbar made sticky; individual chevron and keyboard Space/Left/Right/Enter remain | Individual keyboard collapse still works (`FolderTree.tsx:50-79`), `aria-expanded/selected/level` retained. Bulk expand/collapse affordance removed; tests TC-28/29/30/43 rewritten to cover only individual toggle (`citation-folder-interaction-50.test.tsx:80-83, 95`). Sticky toolbar overlaps virtual rows only while scrolling by design; dead CSS left (`styles.css:772-773`). Every row `tabIndex=0` (no roving tabindex) makes Tab walk every folder | `FolderTree.tsx:41-79, 94, 111`; `styles.css:770` |
| Inspector wording | Section title `分类与标签` → `分类（目录）`; tag input adds `placeholder="没有标签"` | Cosmetic. Title now says categories only while section still contains both category checkboxes and tag input (`Inspector.tsx:367-376`) — slight labelling inconsistency | `Inspector.tsx:367, 376` |
| IPC whitelist | `tag_create` added to `rendererMethods`; compared all `bridge().call` method names in `api.ts` vs whitelist: only `ai_cancel`/`ai_preview` absent (used through HTTP bridge / `aiAction`, not desktop `call`); `ai_prepare` whitelisted-unused | Correct and complete for current renderer calls | `main.cjs:49-62, 688-694`; `api.ts:385, 396, 423` |
| Test/artifact edits | Tests updated for pills, new organize button, citation metadata/search, folder collapse; acceptance desktop.json modified | See §6: acceptance artifact claims `trash_restore_via_ui` pass while code/e2e selector cannot pass; test edits reduce collapse coverage | `app/tests/*`; `artifacts/validation/acceptance-20261101/desktop.json:103, 118` |

---

## 4. Discoverability / Hidden Signature Features

1. **Recycle bin (now hidden/unreachable)** — restore/purge/empty-trash code and `onRestore` plumbing exist (`App.tsx:555-600, 704-726`, `Library.tsx:544-546`, `PaperMenu.tsx:27-33`) but no visible button enters `{kind:"trash"}`. Highest-priority hidden feature.
2. **Saved searches** — full modal UI in `SavedSearchEditor.tsx` and test `LibrarySearchMerge.test.tsx:4`, but not mounted anywhere; `api.saveSearch` does not exist and no backend method; `.trash` scope toggle in it (`SavedSearchEditor.tsx:184-186`) references the same unreachable trash concept.
3. **Library `?` shortcut sheet** — `App.tsx:344-355` opens `ShortcutsModal` only in library when not typing and no dialog open; no visible trigger in library header (onboarding `<details>` at `Library.tsx:446-453` only exists on empty library). Reader has a visible keyboard icon (`Reader.tsx:3099`).
4. **Shortcuts not listed in sheet** — `PaperTable.tsx:239-253` supports `Ctrl/Cmd+A`, `Ctrl/Cmd+Shift+C` copy GB/T citation, `Esc` clear selection/close Inspector, Space inspect, Delete trash; `ShortcutsModal.tsx:14-23` lists only Ctrl+K, `/`, Space, Delete, `?` (missing Ctrl+A/Ctrl+Shift+C/Esc; missing Ctrl+Tab/Ctrl+W library tab shortcuts `App.tsx:426-437`).
5. **Citation refresh** — single-row refresh is an icon button in the citations column (`PaperTable.tsx:184`) and `刷新引用量` in card view (`Library.tsx:525`); batch refresh only inside `⋯ 更多` (`Library.tsx:576`). No auto-refresh on import/open by design (`docs/LIBRARY_ORGANIZATION.md:15`).
6. **Citation side panel external search** — new `bibliography-search-fallback` links appear only after metadata error or when metadata has no abstract (`Reader.tsx:2545, 2556-2557`); header-only entry is an icon (`Reader.tsx:3105`), the labeled `参考文献` tab only exists after panel already has data (`Reader.tsx:3417`).
7. **Column presets / display columns / card-table toggle** — `Library.tsx:98-115, 371-374, 399-407`; persisted in localStorage (`columnsKey`, `moonlight-library-view-v1`), not synced.
8. **Duplicate finder** — inside Settings modal (`SettingsModal.tsx:162`), not top-level.
9. **Drag-drop import** (`App.tsx:518-541, 787-796`) and **drag papers onto folders/tags** (`drag.ts`, `FolderTree.tsx:98-109`, `TaxonomyList.tsx:57-59`) — pointer-only, no visible instruction in normal (non-empty) library.
10. **Annotation style chips / insert-to-note** (`ReaderNav.tsx:8-13, 76-101`, `Reader.tsx:2676-2691`) and **figure gallery** (`ReaderNav.tsx:159-194`) live behind the icon-only `目录与页面导航` button (`Reader.tsx:3000`).
11. **Cross-paper analysis / library agent** — only in batch `⋯ 更多` overflow (`Library.tsx:566-581`) and constrained to 2–20 / ≤50 papers.
12. **Expanded selection toolbar toggle** — setting stored in localStorage `moonlight-selection-toolbar` (`Reader.tsx:560-562`); discoverability depends on toolbar settings UI.

---

## 5. Keyboard / IME / Focus / Resize Concerns

- **IME `Enter` guards**:
  - Present in `App.tsx:348, 425`, `PdfPane.tsx:1305`, `FindBar.tsx:112`, `ModalBackdrop.tsx:48`, `PaperTable.tsx:302`, `Reader.tsx:1670, 2896, 3032, 3543, 3590`.
  - **Missing** in newly added `TagManager.tsx:90` (新标签名称 Enter → `create()`), and pre-existing `FolderTree.tsx:118` (子目录/目录名称 Enter), `TaxonomyList.tsx:71` (标签重命名 Enter). Typing Chinese tag/folder names with IME and pressing Enter to commit composition can prematurely call create/rename. [code]; exact IME behavior [runtime]
  - `ModalBackdrop` / `FloatingLayer`: `ModalBackdrop` guards composition and Esc, traps Tab, restores focus (`ModalBackdrop.tsx:31-65`); `FloatingLayer` Esc handler (`FloatingLayer.tsx:105-109`) does not guard `isComposing`/defaultPrevented and does not call `stopImmediatePropagation` (multiple open FloatingLayers all close on one Esc). Menus rendered via portal at end of `body` have `role="dialog"` but no focus move/trap/menu semantics (`FloatingLayer.tsx:118-133`), so keyboard users must Tab through the rest of the page to reach menu items; `aria-haspopup="menu"` buttons don't set `aria-controls`.
- **Destructive dialog focus**: `ConfirmDialog` focuses cancel when `danger:true` (`ConfirmDialog.tsx:70-76`) — good. But TagManager's first focusable is `全部删除` (`TagManager.tsx:85-86`) — bad initial focus. `PaperTable` trash confirm is non-danger (`PaperTable.tsx:281`), so confirm button focused.
- **Form auto-focus**: `Library` quick note input `autoFocus` (`Library.tsx:334`); `FolderTree`/`TaxonomyList` rename inputs `autoFocus` (`FolderTree.tsx:116`, `TaxonomyList.tsx:69`); `FindBar` focuses/selects on open (`FindBar.tsx:39`); `Reader` composer focus on promote; modals do not auto-focus first text input (focus goes to first tab stop, often close button or `全部删除`).
- **Narrow window / clipping**:
  - Breakpoints exist at 1180/1050/720 (`styles.css:933, 975, 1030`); batch bar has `max-width: calc(100% - 28px); overflow-x: auto` (`styles.css:911, 936`) so added `移除分类 / 标签` button scrolls horizontally rather than clipping, at 1440 width still fits ~6 buttons but may need horizontal scroll near 1180 with long labels.
  - `.tag-create` has no CSS rule → stacked controls, unpolished in 240px tag-list; `.tag-list` has `height` constrained by `.tag-manager` 480px; many tags scroll via `.tag-list-scroll` (ok).
  - Folder-tree sticky bar (`styles.css:770`) has `background: var(--sidebar)` + z-index 4; works in light theme; check dark theme because `polish-pdf-theme.css` dark styles don't override `--sidebar`? `--sidebar` is themed variable; likely fine [runtime].
  - Reader side panel becomes bottom sheet ≤1050px (`styles.css:975-1000`); bibliography/side tabs labelled; bibliography search fallback wraps (`styles.css:530-532`).
  - Long bibliography metadata line/links wrap; long citation text uses existing `.bibliography-text` rules.
- **Native dialogs**: none found (`window.alert/confirm/prompt` grep empty in scope; `main.cjs` uses `dialog.showErrorBox` only for startup failure, not renderer path).

---

## 6. Docs / Test Claim Consistency

| Claim / artifact | Actual code / test state | Verdict |
|---|---|---|
| `docs/ACCEPTANCE_20261101.md:14` claims desktop acceptance passed `回收站恢复`; working-tree `artifacts/validation/acceptance-20261101/desktop.json:103` still says `trash_restore_via_ui: pass` (modified in diff) | `app/e2e/acceptance.mjs:251-261` clicks `getByRole('button',{name:'回收站',exact:true})`; no such button exists after `App.tsx:782-784` removed the nav item, and no other element matches exact name `回收站` (only `清空回收站` when already trashed). Same assumption in `app/e2e/desktop-audit.mjs:94`, `technical-logic-e2e.mjs:243`, `real-workflow-100.mjs:91` | **Inconsistent** (observed-from-code: artifact cannot be reproduced against current working tree; artifact likely stale/generated from different source or hand-updated. Needs runtime re-run to confirm e2e failure.) Also `desktop.json:118` `ai_history_restored:false` changed while overall `completed:true`. |
| `docs/ACCEPTANCE_20261101.md:45` says real citation network lookup unverified (TLS timeouts) | New core `resolve_reference` now calls Crossref + Semantic Scholar search + S2 citation enrichment (`core/src/pdfmeta.rs:656-733, 768-815, 903-906`); only unit tests with injected fixtures exist; no live-network evidence updated | Needs runtime/network verification; parse tests don't prove live S2/Crossref behavior or that `ARXIV:` path prefix works. |
| `docs/LIBRARY_ORGANIZATION.md:9` says bulk operations only append and "移除关联可在单篇“编辑资料”中处理" | Diff adds batch bar `移除分类 / 标签` + `OrganizePapers` `initialMode="remove"` (`Library.tsx:551`, `OrganizePapers.tsx:9, 46-48`) | **Stale doc** (feature expanded, doc not updated; also remove flow has no confirm/toast as noted). |
| `docs/LIBRARY_ORGANIZATION.md:15` says no automatic online request on import/open paper | Citation counts indeed refresh only via explicit `refresh_citations`; however new `resolve_reference` triggers network on citation click / `参考文献` header click (`Reader.tsx:2228-2247, 3105`) and returns citation count with metadata. `refresh_metadata` does not persist citation count despite parsing it | Mostly consistent for counts; clarify that bibliography metadata lookup is online-on-click. |
| `app/tests/App.test.tsx:77-81` updated to click quick-filter `星标` instead of sidebar | No App-level test asserts any sidebar nav items or trash entry; `App.test.tsx` grep for `回收站|trash|Trash` is empty | **Coverage gap**: removal of trash nav passed tests silently. |
| `app/tests/Library.test.tsx:32-43` tests new `onOrganizeRemove` callback | Only callback wiring; `FolderManager.test.tsx:18-26` tests `OrganizePapers` remove via local `移除归类` button, not via `initialMode="remove"` or App wiring | Partial coverage; no test for bulk-remove discoverability from selection bar through modal close/reload. |
| `app/tests/TagManager.test.tsx:4` mocks only `tagRename,tagSetColor,tagDelete` | No test for `新建标签` / `tagCreate`; `FolderTree.test`/`citation-folder-interaction-50.test` don't test TagManager create | **Coverage gap** for diff's tag creation (UI + API + IPC + core `tag_create`). |
| `app/tests/citation-folder-interaction-50.test.tsx:80-83, 95` | TC-28/29/30/43 were rewritten from toolbar expand-all/collapse-all to individual toggles; no test remains for bulk expand/collapse because controls were removed | Tests match new behavior but **mask the UX affordance regression**; note docstring "TC-28 expands all branches…" replaced. |
| `app/tests/PdfPane.test.tsx:347-360` | New test mocks one span exactly coincident with link (100% overlap) and asserts citation routing; no test for partial overlap (<20% of span), multi-span, leftmost-citation selection, or ordinary internal link preview | **Coverage gap** for C3 edge cases; existing test at ~351 covers "never resolves while selection active" only. |
| `app/tests/Reader.test.tsx:72-91` | New test directly calls mocked pane `onTextReference` (bypasses PdfPane native link path) and asserts `引用量 42`, `Google Scholar` after mocked rejection; no test for concurrent citation clicks / stale bibliography overwrite (C1) | Partial coverage; race C1 untested. |
| Core tests `core/src/pdfmeta.rs:1070-1105` | Cover Crossref citation_count parse + Semantic search parse; no test for `enrich_citation_count`, `resolve_reference` output fields, `local_reference` citation columns, or `tag_create`/`bulk_unassign` | Coverage gaps for new backend paths. |
| `app/tests/LibrarySearchMerge.test.tsx:4-12` | Tests `SavedSearchEditor` component in isolation while component is unmounted and `api.saveSearch` is absent | **Test gives false confidence** in a dead feature. |

---

## 7. Suggested Live TC Candidates (for lead reviewer)

Each is a connected journey with target labels/roles and the shortcut/counterfactual it would catch.

1. **TC-B1 · Recycle bin entry & restore (P0)**
   - Journey: library with ≥1 paper → locate any visible control to open 回收站 (try sidebar nav `button name=回收站`, quick filters `group name=快捷筛选`, header overflow). Expected current: **not found**. Then row `⋯ 更多操作` → `移到回收站`, confirm whether any confirmation appears, then attempt to open trash and click `恢复论文` / `恢复所选` / `清空回收站`.
   - Anchors: `App.tsx:780-784, 892`; `Library.tsx:18-25, 366, 544-546`; `PaperMenu.tsx:27-33, 57`; `App.tsx:699-726`; e2e `app/e2e/acceptance.mjs:251-261`.
   - Catches: removal of trash nav entry; unconfirmed trash action; inability to restore; stale acceptance artifact (`desktop.json:103`).
2. **TC-B2 · Keyboard Delete trash confirmation & focus**
   - Journey: click a paper row (not checkbox) → press `Delete` → verify in-app `alertdialog` appears (`移到回收站`), focus is on confirm, press Esc cancels, press Enter again confirms; verify row disappears and check whether restore is reachable.
   - Anchors: `PaperTable.tsx:265-286`; `ConfirmDialog.tsx:70-76`; `ModalBackdrop.tsx:45-65`.
   - Catches: focus safety and missing trash view after keyboard delete.
3. **TC-B3 · Folder tree keyboard & collapse fallback**
   - Journey: focus sidebar treeitem `AI · DL · HPC` (or a nested folder) → `ArrowRight/ArrowLeft/Space/Enter`; check `aria-expanded`, visible children, selection; verify toolbar has only `目录 · N` text and no `全部展开目录`/`全部折叠目录` buttons; collapse two branches and attempt to bulk expand.
   - Anchors: `FolderTree.tsx:41-79, 94, 111`; `styles.css:770`; test `citation-folder-interaction-50.test.tsx:80-83, 95`.
   - Catches: lost bulk-collapse affordance and keyboard-only tree operation.
4. **TC-B4 · Folder manager create/nested/delete focus**
   - Journey: `目录 → 新建 / 管理` → create top-level and child folder → verify child appears nested; select folder → `删除目录` → verify confirm initial focus is on `取消`; cancel then delete; check parent descendant filter shows child papers.
   - Anchors: `FolderManager.tsx:33-107`; `core/src/search.rs:522`; `App.tsx:814, 920`.
   - Catches: hierarchy/filter regression and destructive-focus safety.
5. **TC-B5 · Batch remove category/tag**
   - Journey: select 2 papers on current page → toolbar `批量操作` → click new `移除分类 / 标签` → verify modal opens with `移除归类` pressed (`aria-pressed`), heading description says "只移除所选归类，不删除论文", select accessible name (currently still `添加到目录` even in remove mode), remove a tag + folder → save → verify papers remain, tag/folder association removed, selection/list refreshed, no confirmation/success feedback issues.
   - Anchors: `Library.tsx:551`; `App.tsx:877-878, 922`; `OrganizePapers.tsx:9-10, 26-38, 46-55, 86`; `core/src/organization.rs:102-123`.
   - Catches: `initialMode` wiring, unassign persistence, a11y label mismatch, missing feedback.
6. **TC-B6 · Create tag (button + Chinese IME Enter)**
   - Journey: `标签 → 管理` → type Chinese tag using an IME and press Enter to commit composition (should not prematurely create partial text); then press Enter again or click `新建` → verify new tag appears in manager list and sidebar taxonomy after `onChanged`, duplicate name shows friendly `已有同名标签`, >100 chars blocked by backend message; inspect layout of unstyled `.tag-create`.
   - Anchors: `TagManager.tsx:75-79, 90`; `api.ts:385`; `main.cjs:60`; `core/src/main.rs:598`; `organization.rs:124-132`.
   - Catches: missing IME guard, missing maxLength/visual styling, create-tag persistence + whitelist.
7. **TC-B7 · Delete / delete-all tags with partial failure**
   - Journey: `标签 → 管理` → select tag → `删除标签` confirm (focus `取消`) → verify papers remain; reopen manager and inspect initial focus (currently on `全部删除` danger button) → click `全部删除` confirm; if one deletion fails, check list refresh behavior.
   - Anchors: `TagManager.tsx:43-74, 85-86`; `ModalBackdrop.tsx:31-36`.
   - Catches: dangerous initial focus, partial failure stale list.
8. **TC-B8 · Search/filter reload persistence**
   - Journey: apply folder filter then quick filter `星标`/`未读`, type search `tag:验收 is:unread`; trigger a reload via importing/editing note or `分类 / 标签` save; verify filter title/pills, search input value/all-papers count and result rows refresh without losing state; verify `?` shortcut opens `键盘快捷键` dialog only when not typing; test `Ctrl+K` and `/`.
   - Anchors: `App.tsx:124-137, 235-243, 318, 344-355`; `Library.tsx:264-274, 356, 379-385`.
   - Catches: reload narrowing / stale query results and missing visible shortcut trigger.
9. **TC-B9 · Inspector detail refresh & conflict**
   - Journey: single-click row → Inspector opens; edit `详情标题`/`详情一句话速记`, wait for autosave (`已自动保存`), trigger an external change (e.g., edit same paper via modal or refresh metadata) and call reload; ensure detail updates without overwriting unsaved edits; force conflict and verify `核对最新资料`/`放弃修改`/`保留草稿并关闭`; check `被引 N 次 · 来源` line appears when count exists.
   - Anchors: `App.tsx:244-252, 452-464, 897-900`; `Inspector.tsx:120-139, 163-237, 355-356, 391-399`.
   - Catches: `App.reload` detail refresh race/staleness and draft safety.
10. **TC-B10 · Citation side panel via plain text `[5]` and native link annotation**
    - Journey: open a real PDF with `[5]` prose citation and a native link annotation over it; click the text citation → panel `参考文献` opens, row `[5]` resolves metadata; confirm `引用量 N · Crossref/Semantic Scholar` and `查看引用数据`; then click the native link box over `[5]` → should route to bibliography, not location preview; hover tooltip should not claim preview-only (currently `预览并跳转到文中位置`); click an ordinary internal link on a non-citation line to ensure preview still opens.
    - Anchors: `PdfPane.tsx:570-585, 774-779, 1058-1067`; `Reader.tsx:2260-2317, 2523-2560, 3105`.
    - Catches: C3 threshold/leftmost match, double handler, tooltip mismatch, native-link regression.
11. **TC-B11 · Rapid successive citation clicks (`[5]` then `[12]`)**
    - Journey: click `[5]` then immediately `[12]` (or double-click `参考文献` header icon); assert final panel contains `[12]` active/rows and no later overwrite; verify no duplicate citation resolution toasts/EXIF; repeat with slow PDF scan.
    - Anchors: `Reader.tsx:2260-2317, 2372-2399, 2320-2332`; `PdfPane.tsx:1820-1825`.
    - Catches: C1/C3 stale async overwrite and duplicate `openTextReference` invocations.
12. **TC-B12 · Citation metadata failure fallback**
    - Journey: open bibliography row and force metadata error (offline or paper without title/identifier); verify error alert + `重试` button + `Google Scholar / Semantic Scholar / Crossref` links with URL-encoded query based on title/row text; click each link and verify system browser opens (not in-app navigation); verify no abstract text states `未找到摘要，可打开来源或继续搜索。`
    - Anchors: `Reader.tsx:394-404, 2544-2557`; `main.cjs:618-621`.
    - Catches: fallback rendering, encoding, external navigation, error humanization.
13. **TC-B13 · Citation refresh single/batch/cached/zero/sort**
    - Journey: table sort `引用量（从高到低）`; row `刷新引用量` for DOI paper, arXiv-only paper, no-identifier paper, and a paper whose count is `0`; verify unknown stays `—`, real 0 displays `0`, missing identifier reports `缺少 DOI/arXiv ID`; multi-select → `⋯ 更多 → 更新引用量`, observe progress/`停止更新`; verify 7-day cache message and sort order after refresh.
    - Anchors: `Library.tsx:177-201, 576`; `PaperTable.tsx:182-185`; `App.tsx:883`; `core/src/citations.rs:53-86`; `docs/LIBRARY_ORGANIZATION.md:15`.
    - Catches: citation refresh race/stop/cache semantics and network-only behavior.
14. **TC-B14 · Paid AI tag duplicate-submit & synthesis gates**
    - Journey: select a paper → click `AI 全文打标签` twice rapidly (or row `AI 标签` + batch button); count backend `ai_tag_paper` calls via sidecar/log; expected ideally one; select 1 paper vs 2 vs 21 → check `跨论文提问`/`生成对比矩阵` disabled state and titles, and `整理 Agent` disabled above 50.
    - Anchors: `App.tsx:625-652`; `Library.tsx:552, 566-581`; `PaperTable.tsx:209`.
    - Catches: C4 duplicate paid requests and batch-budget guard.
15. **TC-B15 · Saved-search / hidden entries smoke**
    - Journey: search UI for saved-search entry (`保存的搜索`, `saved search`) in library header, sidebar, settings; verify whether any button/modal opens; if a component is expected by spec, record absence. Also verify `?` sheet contents list all implemented shortcuts (`Ctrl+A`, `Ctrl+Shift+C`, `Esc` missing).
    - Anchors: `SavedSearchEditor.tsx` (unmounted); `ShortcutsModal.tsx:14-41`; `PaperTable.tsx:239-253`; `App.tsx:344-355, 426-437`.
    - Catches: dead feature discoverability and docs/shortcut drift.

---

### Bottom line
- **P0:** Trash/recycle-bin view is no longer reachable from the UI after removing `回收站` from sidebar nav (`App.tsx:782-784`), while row menu and batch bar still trash papers **without confirmation** (`PaperMenu.tsx:57`, `Library.tsx:554`, `App.tsx:699-703`). Restore/empty-trash code and e2e selectors still assume a `回收站` button, and the modified acceptance artifact claims that e2e step passed. Recommend treating as release-blocking and restoring a visible trash entry (or moving it into quick filters/overflow) before live verification.
- **P2:** Citation panel async race / duplicate handlers (`Reader.tsx:2260-2399`, `PdfPane.tsx:770-780, 1820-1825`); `citationInLink` overlap/leftmost-match risks; unguarded duplicate paid AI tagging (`App.tsx:625-652`); TagManager initial focus on `全部删除`; dead SavedSearchEditor; IME Enter in new tag create (`TagManager.tsx:90`).
- **P3:** Raw IPC errors not passed through `cleanIpcError`; silent catch/stale detail refresh paths; folder bulk collapse removed (tests weakened accordingly); dead CSS / unstyled `.tag-create`; a11y label mismatch in remove mode; `refresh_metadata` not persisting parsed citation counts (confirm intended).

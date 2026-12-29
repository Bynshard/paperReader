# Technical Logic E2E Review

- **Mode:** `export` with the latest `/home/bynshard/test-skill` real-user-interaction-testing skill
- **Scope:** Electron technical logic only
- **Excluded:** sync, LAN, remote-provider design, and network failure design
- **Verdict:** `UNVERIFIED (Plan Only)`
- **Health score:** not scored because all P0 cases were blocked before the first UI frame

## Runtime result

The suite contains 82 connected Playwright Electron cases. The runner performed a dependency preflight and found that Electron cannot load `libasound.so.2` in this environment. The suite therefore recorded all 82 cases as `blocked` and did not claim any case passed.

- Runner: [technical-logic-e2e.mjs](/home/bynshard/paperReader/app/e2e/technical-logic-e2e.mjs)
- JSON report: [report.json](/home/bynshard/paperReader/artifacts/validation/technical-logic-e2e/report.json)
- Case report: [report.md](/home/bynshard/paperReader/artifacts/validation/technical-logic-e2e/report.md)
- Execution command: `node app/e2e/technical-logic-e2e.mjs --allow-blocked`
- Blocker evidence: `error while loading shared libraries: libasound.so.2`

## Pass A — cold screen-first walkthrough

The clean Electron launch was attempted before the new cases. The runtime failed before a window could be created, so no screen-level discoverability or viewport claim is marked as observed. The report keeps these cases blocked instead of treating source knowledge as user evidence.

## Pass B — code-derived signature inventory

| Feature | Implementation anchor | Planned E2E coverage |
| --- | --- | --- |
| Native citation link interception | `app/src/PdfPane.tsx:774-778`, `app/src/PdfPane.tsx:1061-1066` | TC-65 to TC-69 |
| Citation side panel, metadata, translation, search fallback | `app/src/Reader.tsx:2334-2364`, `app/src/Reader.tsx:2372-2397`, `app/src/Reader.tsx:2504-2564` | TC-65 to TC-69 |
| Per-node tree collapse and keyboard navigation | `app/src/FolderTree.tsx:41-78`, `app/src/FolderTree.tsx:94-111` | TC-44 to TC-54 |
| Category management and reparenting | `app/src/FolderManager.tsx:81-111`, `app/src/FolderTree.tsx:87-109` | TC-21 to TC-28, TC-53 to TC-54 |
| Bulk category/tag assignment and removal | `app/src/OrganizePapers.tsx:41-87`, `app/src/Library.tsx:551` | TC-29 to TC-34 |
| Tag create, rename, color, filter, delete and delete-all | `app/src/TagManager.tsx:36-79`, `app/src/TagManager.tsx:81-120` | TC-35 to TC-43 |
| Short-note visibility and persistence | `app/src/PaperTable.tsx:187`, `app/src/Library.tsx:332-340` | TC-16 to TC-20 |
| PDF navigation, annotation, translation and OCR | `app/src/PdfPane.tsx`, `app/src/Reader.tsx` | TC-55 to TC-76 |
| Trash and restart persistence | `app/src/App.tsx:684-718`, `app/src/Library.tsx` | TC-77 to TC-80 |

## Screen-vs-code reconciliation

| Goal | Trigger and cue | Screen-first observation | Code-derived transition | Status | Cases |
| --- | --- | --- | --- | --- | --- |
| Open citation `[5]` in the sidebar | Click the visible citation in the PDF | Not executed because Electron could not start | Native link text is recovered and routed to `onTextReference` | `derived`, requires live verification | TC-65 |
| Read citation abstract | Reference row and `获取摘要` | Not executed | Resolver populates metadata, citation count and fallback search links | `derived` | TC-66 to TC-68 |
| Fold one directory level | Visible row chevron | Not executed | `closed` stores the current node and hides only descendants | `derived` | TC-45 to TC-52 |
| Remove only selected classification | `移除分类 / 标签` after row selection | Not executed | `bulkUnassign` path is opened in remove mode | `derived` | TC-32 to TC-34 |
| Delete tags without deleting papers | `全部删除` confirmation | Not executed | Tag deletion only removes associations | `derived` | TC-40 to TC-43 |
| Hide empty short note | Table note cell | Not executed | Empty short notes render the add affordance only | `derived` | TC-16 to TC-20 |

## Proposed risks that remain unobserved

- **R-01:** A native PDF annotation whose rectangle does not overlap a rendered text span may still fall back to location preview. TC-65 is designed to expose that case with the real fixture.
- **R-02:** Virtualized directory rows may require a scroll before keyboard focus reaches a deeply nested item. TC-48 to TC-50 cover the visible tree path and need a populated long-tree run for full coverage.
- **R-03:** Metadata provider rate limiting may expose the retry and academic-search actions differently across providers. TC-67 and TC-68 require a live citation panel.

## Coverage families

- Navigation and orientation: PDF page jump, outline, citation side panel, directory and tag index
- Dialog and focus: directory manager, tag manager, batch organizer, citation panel
- Async mutation and idempotency: create, rename, color, bulk assignment, remove and delete-all flows
- Return-context retention: search, tag index, category filter and restart
- Interruption and recovery: empty note, destructive confirmation, trash restore and metadata retry
- Keyboard, zoom and viewport: tree arrows, Enter, Space, zoom and fit-width
- Cross-boundary I/O: PDF import and OCR only. Sync and network-design scenarios are intentionally excluded

## Required environment to execute the gate

Install the Electron runtime dependency providing `libasound.so.2`, then rerun:

```bash
node app/e2e/technical-logic-e2e.mjs
```

The runner will execute the same 82 cases and replace the blocked report with observed `passed` and `failed` results. No application source code was changed by the E2E export.

# 引用侧栏与嵌套目录 50 用例验收包

- Mode: `diff` + `export`
- Scope: 文内引用识别、参考文献侧栏、摘要/摘要翻译、共享阅读侧栏、嵌套目录、窄视口导航抽屉、目录拖拽移动、标签管理与标签筛选、一句话速记显示。
- Automated command: `cd app && npx vitest run tests/citation-folder-interaction-50.test.tsx tests/taxonomy.test.tsx tests/TagManager.test.tsx tests/Reader.test.tsx tests/PdfPane.test.tsx tests/pdfReferences.test.ts tests/Library.test.tsx`
- Type command: `cd app && npx tsc --noEmit`
- Observed automated result: 7 files, 227 tests passed. The 50-case file passed 50/50 after strengthening focus assertions.
- Live Electron acceptance: not executed in this session, so the verdict remains `UNVERIFIED (Plan Only)`.

## Acceptance verdict

| Dimension | Score | Basis |
|---|---:|---|
| Functional & State Integrity | 86 | Automated component and parser runs passed. Relaunch durability awaits live run. |
| UX Flow & Work Preservation | 78 | Shared sidebar and narrow drawer paths are covered in code and component tests. Live zoom and interruption checks remain. |
| Error Recovery & Feedback | 78 | Retry, empty-state, invalid hierarchy, and failure branches are covered by code/tests. |
| Runtime & Network Cleanliness | 76 | TypeScript and affected tests pass. Electron console/network telemetry is unverified. |
| Human Chaos & Input Resilience | 75 | Boundary citation strings and invalid hierarchy are covered. Mid-request reload needs live execution. |
| Visual, Responsive & Accessibility | 80 | ARIA tree semantics, keyboard hierarchy, and narrow drawer code are covered. Screenshots at 125–150% remain unverified. |

**Verdict: UNVERIFIED (Plan Only)**. No live Electron P0/P1 acceptance run was available in this session.

## Code audit and evidence

- Citation click path: `app/src/PdfPane.tsx`, `app/src/Reader.tsx`, `app/src/pdfReferences.ts`.
- Metadata path: `app/src/api.ts`, `core/src/main.rs`, `core/src/pdfmeta.rs`, `app/electron/main.cjs`.
- Nested tree path: `app/src/FolderTree.tsx`, `app/src/folders.ts`, `app/src/drag.ts`.
- Tag management path: `app/src/TagManager.tsx`, `app/src/App.tsx`.
- One-sentence note path: `app/src/PaperTable.tsx` and `app/src/styles.css`.
- White-box risks retained for live testing include external metadata rate limits, Electron IPC/network failures, and long-running bulk tag deletion feedback.

## Test cases

### TC-01: 单个方括号引用识别
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 PDF 中的 [12].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 PDF 中的 [12].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-01; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-02: 逗号引用组识别
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 [1, 3, 5].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 [1, 3, 5].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-02; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-03: 引用范围识别
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 [12–15].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 [12–15].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-03; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-04: 区间表达式不误识别为引用
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 interval [1, 2].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 interval [1, 2].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-04; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-05: Figure 交叉引用识别
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 Figure 2.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 Figure 2.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-05; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-06: Table 交叉引用识别
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 Tab. 3.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 Tab. 3.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-06; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-07: Equation 交叉引用识别
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 Eq. (4).
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 Eq. (4).
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-07; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-08: Section 交叉引用识别
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 Section 2.1.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 Section 2.1.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-08; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-09: Algorithm 交叉引用识别
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击 Algorithm 7.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击 Algorithm 7.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-09; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-10: 同一行精确命中
- Priority: P1
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击普通文字行中的 [4].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击普通文字行中的 [4].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-10; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-11: 引用范围展开为编号序列
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 输入 2–4,1;3.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 输入 2–4,1;3.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-11; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-12: 重复编号去重
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 处理 [1,1,2].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 处理 [1,1,2].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-12; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-13: 长破折号范围
- Priority: P2
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 处理 5—7.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 处理 5—7.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-13; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-14: 范围空格兼容
- Priority: P2
- Category: chaos-interruption
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 处理 8 – 9.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 处理 8 – 9.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-14; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-15: 空引用输入
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 传入空字符串.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 传入空字符串.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-15; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-16: 同一文本行拆分两个参考文献
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 参考文献行含 [1] First [2] Second.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 参考文献行含 [1] First [2] Second.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-16; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-17: 拆分引用文本保持独立
- Priority: P1
- Category: state-persistence
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 确认两个拆分条目文本.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 确认两个拆分条目文本.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-17; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-18: 多行参考文献保持合并
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 编号行后跟期刊行.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 编号行后跟期刊行.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-18; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-19: URL 后续编号识别
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to URL 后出现 [2].
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to URL 后出现 [2].
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-19; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-20: 无 References 标题返回空结果
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 打开没有参考文献标题的 PDF.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 打开没有参考文献标题的 PDF.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-20; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-21: 目录树根节点显示
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 打开论文库目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 打开论文库目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-21; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-22: 目录节点 treeitem 语义
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to Tab 到目录节点.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to Tab 到目录节点.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-22; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-23: 目录 aria 层级
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 检查三级节点.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 检查三级节点.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-23; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-24: 展开根目录显示子目录
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 打开根目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 打开根目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-24; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-25: 单层折叠根目录
- Priority: P1
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击根目录折叠箭头.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击根目录折叠箭头.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-25; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-26: 单层重新展开根目录
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 再次点击根目录箭头.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 再次点击根目录箭头.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-26; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-27: 只折叠一个嵌套分支
- Priority: P1
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 折叠 Kernel 分支.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 折叠 Kernel 分支.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-27; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-28: 全部展开目录
- Priority: P2
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击全部展开.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击全部展开.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-28; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-29: 全部折叠目录
- Priority: P2
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 点击全部折叠.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 点击全部折叠.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-29; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-30: ArrowRight 展开闭合分支
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点在闭合根节点按右键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点在闭合根节点按右键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-30; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-31: ArrowRight 聚焦首个子节点
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点在展开根节点按右键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点在展开根节点按右键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-31; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-32: ArrowLeft 折叠打开分支
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点在打开分支按左键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点在打开分支按左键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-32; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-33: ArrowLeft 返回父节点
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点在子节点按左键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点在子节点按左键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-33; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-34: ArrowDown 顺序移动
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 目录焦点按下键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 目录焦点按下键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-34; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-35: ArrowUp 顺序移动
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 目录焦点按上键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 目录焦点按上键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-35; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-36: Enter 选择目录
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点目录按 Enter.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点目录按 Enter.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-36; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-37: Space 切换目录展开
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点父目录按空格.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点父目录按空格.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-37; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-38: Space 选择叶子目录
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 焦点叶子按空格.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 焦点叶子按空格.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-38; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-39: 目录 selected 状态
- Priority: P2
- Category: state-persistence
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 切换已选目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 切换已选目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-39; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-40: 目录论文数量徽章
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 查看目录数量.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 查看目录数量.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-40; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-41: 目录完整路径 tooltip
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 悬停嵌套目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 悬停嵌套目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-41; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-42: 叶子节点禁用折叠按钮
- Priority: P2
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 查看叶子箭头.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 查看叶子箭头.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-42; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-43: 全部折叠后重新展开
- Priority: P2
- Category: state-persistence
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 折叠再展开.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 折叠再展开.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-43; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-44: 方向键不触发筛选
- Priority: P1
- Category: ux-friction
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 只按方向键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 只按方向键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-44; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-45: 三级目录键盘展开
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 折叠三级父节点后按右键.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 折叠三级父节点后按右键.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-45; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-46: 空目录空状态
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 目录列表为空.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 目录列表为空.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-46; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-47: 孤儿目录回退到根层
- Priority: P2
- Category: error-recovery
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 父目录不存在.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 父目录不存在.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-47; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-48: 多个根目录顺序
- Priority: P2
- Category: state-persistence
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 显示两个根目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 显示两个根目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-48; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-49: 拖拽目录改变父级
- Priority: P1
- Category: core-journey
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 将 01 模型拖到 04 编译器.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 将 01 模型拖到 04 编译器.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-49; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

### TC-50: 目录树可访问角色
- Priority: P1
- Category: visual-a11y
- Type: browser automation / component interaction
- Evidence basis: observed run + code-derived
- User context: A paper reader needs to 辅助技术读取论文目录.
- Preconditions: Start from a clean test render with the normal library/reader entry point and realistic paper text.
- Discoverability & locator check: Use visible text, ARIA roles, labels, and standard keyboard actions only.
 - Steps:
  1. Perform the user-visible action to 辅助技术读取论文目录.
  2. Wait for the visible state change or error feedback.
  3. Switch view or repeat the action if the scenario includes a recovery step.
- Expected observable result: The target row, panel, directory state, or error message is visible and actionable.
- State and persistence check: The selected state or committed metadata remains correct after the covered rerender or view switch.
- Recovery or friction check: Invalid input, repeated action, or unavailable data keeps the user informed and offers a safe next step.
- Runtime & layout telemetry: Expect zero uncaught errors, no unexpected 4xx/5xx, and no clipped primary control at normal and narrow viewports.
- Evidence or source: `app/tests/citation-folder-interaction-50.test.tsx` TC-50; related implementation files listed above.
- Execution: passed
- Result or defect: No defect observed in the automated run. Live visual and network evidence remains pending.

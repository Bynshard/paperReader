# Technical Logic E2E

- Verdict: **REJECTED**
- Scope: Electron technical logic only. Sync, LAN, remote provider design and network failure design are excluded.
- Total: 82
- Passed: 30
- Failed: 50
- Blocked: 0

### TC-01: 启动隔离的 Electron 论文库
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-02: file 协议页面可用
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-03: userData 使用测试目录
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-04: 导入真实 PDF
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-05: 导入行显示标题
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-06: 原生 list RPC 与列表一致
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-07: 重复导入去重
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-08: 搜索标题
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-09: 搜索作者
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-10: tag 查询语法
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-11: 阅读状态过滤
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-12: 无结果提示
- Priority: P1
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-13: 清空搜索保留列表
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-14: 星标写库
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-15: 星标筛选
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-16: 列设置入口
- Priority: P2
- Category: visual-a11y
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-17: 空速记不显示占位内容
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-18: 保存一句话速记
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-19: 清空速记后隐藏
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Error: strict mode violation: getByRole('button', { name: '端到端速记：验证技术逻辑', exact: true }) resolved to 2 elements:
    1) <button type="button" title="端到端速记：验证技术逻辑" class="table-short-note-inline filled">端到端速记：验证技术逻辑</button> aka getByRole('button', { name: '端到端速记：验证技术逻辑' }).first()
    2) <button title="端到端速记：验证技术逻辑" class="table-inline-edit table-short-note">端到端速记：验证技术逻辑</button> aka getByRole('button', { name: '端到端速记：验证技术逻辑' }).nth(1)

Call log:
[2m  - waiting for getByRole('button', { name: '端到端速记：验证技术逻辑', exact: true })[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:184:106
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:184:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-20: 速记查询
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.waitFor: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByText('没有匹配的论文', { exact: true }) to be visible[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:185:150
    at async run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:5)
    at async execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:185:3)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-21: 目录管理入口
- Priority: P1
- Category: ux-friction
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-22: 创建顶层目录
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-23: 创建子目录
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-24: 重命名子目录
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-25: 目录移至根目录
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-26: 目录筛选论文
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.waitFor: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for locator('.paper-row').first() to be visible[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:191:223
    at async run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:5)
    at async execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:191:3)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-27: 目录删除保留论文
- Priority: P0
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: '关闭目录管理', exact: true })[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:192:100
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:192:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-28: 详情页显示目录
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: '关闭目录管理', exact: true })[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:193:100
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:193:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-29: 选中论文打开添加归类
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-30: 批量添加目录
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-31: 批量添加标签
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-32: 选中论文打开移除归类
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-33: 批量移除目录
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-34: 批量移除标签
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: '移除分类 / 标签', exact: true })[22m
[2m    - locator resolved to <button class="btn tiny">移除分类 / 标签</button>[22m
[2m  - attempting click action[22m
[2m    2 × waiting for element to be visible, enabled and stable[22m
[2m      - element is visible, enabled and stable[22m
[2m      - scrolling into view if needed[22m
[2m      - done scrolling[22m
[2m      - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m    - retrying click action[22m
[2m    - waiting 20ms[22m
[2m    2 × waiting for element to be visible, enabled and stable[22m
[2m      - element is visible, enabled and stable[22m
[2m      - scrolling into view if needed[22m
[2m      - done scrolling[22m
[2m      - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m    - retrying click action[22m
[2m      - waiting 100ms[22m
[2m    29 × waiting for element to be visible, enabled and stable[22m
[2m       - element is visible, enabled and stable[22m
[2m       - scrolling into view if needed[22m
[2m       - done scrolling[22m
[2m       - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m     - retrying click action[22m
[2m       - waiting 500ms[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:199:145
    at async run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:5)
    at async execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:199:3)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-35: 标签管理入口
- Priority: P1
- Category: ux-friction
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.uncheck: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByLabel('选择当前页论文')[22m
[2m    - locator resolved to <input type="checkbox" aria-label="选择当前页论文"/>[22m
[2m  - attempting click action[22m
[2m    2 × waiting for element to be visible, enabled and stable[22m
[2m      - element is visible, enabled and stable[22m
[2m      - scrolling into view if needed[22m
[2m      - done scrolling[22m
[2m      - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m    - retrying click action[22m
[2m    - waiting 20ms[22m
[2m    2 × waiting for element to be visible, enabled and stable[22m
[2m      - element is visible, enabled and stable[22m
[2m      - scrolling into view if needed[22m
[2m      - done scrolling[22m
[2m      - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m    - retrying click action[22m
[2m      - waiting 100ms[22m
[2m    29 × waiting for element to be visible, enabled and stable[22m
[2m       - element is visible, enabled and stable[22m
[2m       - scrolling into view if needed[22m
[2m       - done scrolling[22m
[2m       - <div tabindex="-1" class="modal-backdrop">…</div> intercepts pointer events[22m
[2m     - retrying click action[22m
[2m       - waiting 500ms[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:200:69
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:200:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-36: 创建标签
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.fill: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByLabel('新标签名称')[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:201:67
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:201:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-37: 重命名标签
- Priority: P1
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: '端到端技术标签', exact: true })[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:202:99
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:202:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-38: 修改标签颜色
- Priority: P2
- Category: visual-a11y
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Timeout 15000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: /使用颜色/ }).first()[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:203:93
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:203:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-39: 按标签索引论文
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Application exited
Call log:
[2m  - waiting for getByRole('button', { name: '查看该标签论文', exact: true })[22m

    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:204:101
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:204:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-40: 删除单个标签只解除关联
- Priority: P0
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:205:96
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:205:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-41: 全部删除标签
- Priority: P0
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.fill: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:206:67
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:206:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-42: 删除标签后详情无残留
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:207:98
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:207:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-43: 目录树显示根层
- Priority: P1
- Category: ux-friction
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:208:100
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:208:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-44: 目录树逐层折叠
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at library (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:127:17)
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:209:42
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:209:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-45: 目录树逐层展开
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:210:127
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:210:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-46: ArrowRight 只展开当前层
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:211:113
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:211:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-47: ArrowLeft 只折叠当前层
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:212:113
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:212:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-48: ArrowDown 移动焦点
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:213:113
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:213:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-49: ArrowUp 移动焦点
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:214:114
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:214:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-50: Enter 选择目录
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:215:113
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:215:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-51: Space 切换当前层
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.focus: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:216:113
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:216:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-52: 箭头操作不改变论文筛选
- Priority: P1
- Category: keyboard
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.inputValue: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:217:101
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:217:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-53: 目录拖到子目录
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: Error: Attempting to serialize unexpected value at position "dataTransfer.getData": () => rootCategory
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12759:9)
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12756:28)
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12756:28)
    at serializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12699:10)
    at serializeArgument (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:59213:18)
    at _Frame.dispatchEvent (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:61957:79)
    at _Locator.dispatchEvent (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:59857:34)
    at file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:218:319
    at run (file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:218:9)

### TC-54: 目录拖回根层
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: Error: Attempting to serialize unexpected value at position "dataTransfer.getData": () => childCategory
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12759:9)
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12756:28)
    at innerSerializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12756:28)
    at serializeValue (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:12699:10)
    at serializeArgument (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:59213:18)
    at _Frame.dispatchEvent (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:61957:79)
    at _Locator.dispatchEvent (/home/bynshard/paperReader/app/node_modules/playwright-core/lib/coreBundle.js:59857:34)
    at file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:219:253
    at run (file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:219:9)

### TC-55: 打开阅读器
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at library (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:127:17)
    at openReader (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:141:9)
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:220:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-56: 原文 PDF canvas 渲染
- Priority: P0
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:221:111
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:221:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-57: 页码输入跳转
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.fill: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:222:66
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:222:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-58: 下一页跳转
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:223:76
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:223:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-59: 上一页跳转
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:224:76
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:224:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-60: 缩放比例调整
- Priority: P1
- Category: visual-a11y
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.selectOption: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:225:66
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:225:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-61: 一键适应页宽
- Priority: P1
- Category: visual-a11y
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:226:88
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:226:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-62: 大纲入口
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.getAttribute: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:227:126
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:227:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-63: 选区工具栏
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.selectText: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:228:114
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:228:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-64: 高亮写库
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at closeReader (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:148:18)
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:229:42
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:229:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-65: 点击 PDF 原生引用打开侧栏
- Priority: P0
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.evaluateAll: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:230:122
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:230:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-66: 引用侧栏选中第 5 条
- Priority: P0
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.waitFor: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:231:143
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:231:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-67: 引用摘要和引用量状态
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:232:228
    at async run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:5)
    at async execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:232:3)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-68: 引用摘要英文翻译
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:233:171
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:233:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-69: 摘要失败提供学术搜索
- Priority: P1
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:234:100
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:234:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-70: 关闭引用侧栏恢复阅读
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:235:98
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:235:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-71: 全文翻译入口
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.waitFor: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:236:102
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:236:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-72: 译文 PDF 可见
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:237:96
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:237:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-73: 原文译文对照
- Priority: P1
- Category: orientation-focus
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:238:98
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:238:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-74: 阅读助手入口
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:239:80
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:239:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-75: AI 结果渲染 Markdown
- Priority: P2
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:240:98
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:240:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-76: 强制 OCR 反馈
- Priority: P1
- Category: core-journey
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at closeReader (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:148:18)
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:241:42
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:241:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-77: 任务中心可关闭
- Priority: P2
- Category: ux-friction
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.count: Target page, context or browser has been closed
    at library (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:127:17)
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:242:42
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:242:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-78: 移入回收站
- Priority: P1
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: failed
- Result or defect: locator.click: Target page, context or browser has been closed
    at /home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:243:97
    at run (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:155:11)
    at execute (/home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:243:9)
    at async file:///home/bynshard/paperReader/artifacts/validation/full-project-review-20261229/technical-logic-e2e.mjs:255:5

### TC-79: 恢复论文
- Priority: P1
- Category: error-recovery
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed

### TC-80: 重启后论文状态保留
- Priority: P0
- Category: state-persistence
- Evidence basis: code-derived
- User-perception assertion: Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足
- Shortcut counterfactual exposed: 只检查 DOM mounted
- Execution: passed


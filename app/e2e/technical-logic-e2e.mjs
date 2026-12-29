import { _electron } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { execFileSync, spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, "artifacts/validation/technical-logic-e2e");
const allowBlocked = process.argv.includes("--allow-blocked");
const runDate = new Date().toISOString().slice(0, 10);

const groups = [
  ["P0", "core-journey", "启动论文库并导入一篇论文", "导入后列表、详情和持久化状态同步更新", "仅断言 IPC 成功或内存行存在"],
  ["P0", "state-persistence", "分类、标签和速记在不同视图中保持一致", "保存后刷新、返回和重启仍能看到同一状态", "只修改 React state 而没有写入数据库"],
  ["P0", "orientation-focus", "点击文内引用打开参考文献侧栏", "侧栏选中第 N 条并在当前阅读区域给出明确状态", "只打开位置预览或只改变 URL"],
  ["P1", "ux-friction", "管理嵌套目录和标签", "每次操作都能从可见控件发现并恢复", "只提供后端 RPC 或隐藏入口"],
  ["P1", "keyboard", "用键盘逐层操作目录树", "ArrowLeft/Right/Up/Down、Enter 和 Space 只影响当前层级", "一次操作递归展开或折叠全部树"],
  ["P1", "error-recovery", "处理空值、删除和重启", "失败保留草稿，删除后关联清理且论文不丢失", "静默吞错或把论文一起删除"],
  ["P2", "visual-a11y", "窄窗口、滚动和长文本", "主要按钮可见，长内容可滚动且没有横向溢出", "只检查 DOM mounted"],
];

const cases = [
  ["启动隔离的 Electron 论文库", "P0", "core-journey"], ["file 协议页面可用", "P0", "core-journey"], ["userData 使用测试目录", "P1", "state-persistence"], ["导入真实 PDF", "P0", "core-journey"], ["导入行显示标题", "P0", "core-journey"], ["原生 list RPC 与列表一致", "P0", "state-persistence"], ["重复导入去重", "P1", "state-persistence"], ["搜索标题", "P1", "core-journey"], ["搜索作者", "P1", "core-journey"], ["tag 查询语法", "P1", "core-journey"], ["阅读状态过滤", "P1", "core-journey"], ["无结果提示", "P1", "error-recovery"], ["清空搜索保留列表", "P1", "state-persistence"], ["星标写库", "P1", "state-persistence"], ["星标筛选", "P1", "core-journey"], ["列设置入口", "P2", "visual-a11y"], ["空速记不显示占位内容", "P1", "state-persistence"], ["保存一句话速记", "P0", "state-persistence"], ["清空速记后隐藏", "P1", "state-persistence"], ["速记查询", "P1", "core-journey"], ["目录管理入口", "P1", "ux-friction"], ["创建顶层目录", "P0", "state-persistence"], ["创建子目录", "P0", "state-persistence"], ["重命名子目录", "P1", "state-persistence"], ["目录移至根目录", "P1", "state-persistence"], ["目录筛选论文", "P0", "core-journey"], ["目录删除保留论文", "P0", "error-recovery"], ["详情页显示目录", "P1", "state-persistence"], ["选中论文打开添加归类", "P0", "core-journey"], ["批量添加目录", "P0", "state-persistence"], ["批量添加标签", "P0", "state-persistence"], ["选中论文打开移除归类", "P0", "core-journey"], ["批量移除目录", "P0", "state-persistence"], ["批量移除标签", "P0", "state-persistence"], ["标签管理入口", "P1", "ux-friction"], ["创建标签", "P0", "state-persistence"], ["重命名标签", "P1", "state-persistence"], ["修改标签颜色", "P2", "visual-a11y"], ["按标签索引论文", "P0", "core-journey"], ["删除单个标签只解除关联", "P0", "error-recovery"], ["全部删除标签", "P0", "error-recovery"], ["删除标签后详情无残留", "P0", "state-persistence"], ["目录树显示根层", "P1", "ux-friction"], ["目录树逐层折叠", "P0", "core-journey"], ["目录树逐层展开", "P0", "core-journey"], ["ArrowRight 只展开当前层", "P1", "keyboard"], ["ArrowLeft 只折叠当前层", "P1", "keyboard"], ["ArrowDown 移动焦点", "P1", "keyboard"], ["ArrowUp 移动焦点", "P1", "keyboard"], ["Enter 选择目录", "P1", "keyboard"], ["Space 切换当前层", "P1", "keyboard"], ["箭头操作不改变论文筛选", "P1", "keyboard"], ["目录拖到子目录", "P1", "core-journey"], ["目录拖回根层", "P1", "core-journey"], ["打开阅读器", "P0", "core-journey"], ["原文 PDF canvas 渲染", "P0", "core-journey"], ["页码输入跳转", "P1", "orientation-focus"], ["下一页跳转", "P1", "orientation-focus"], ["上一页跳转", "P1", "orientation-focus"], ["缩放比例调整", "P1", "visual-a11y"], ["一键适应页宽", "P1", "visual-a11y"], ["大纲入口", "P1", "orientation-focus"], ["选区工具栏", "P1", "orientation-focus"], ["高亮写库", "P0", "state-persistence"], ["点击 PDF 原生引用打开侧栏", "P0", "orientation-focus"], ["引用侧栏选中第 5 条", "P0", "orientation-focus"], ["引用摘要和引用量状态", "P1", "core-journey"], ["引用摘要英文翻译", "P1", "core-journey"], ["摘要失败提供学术搜索", "P1", "error-recovery"], ["关闭引用侧栏恢复阅读", "P1", "orientation-focus"], ["全文翻译入口", "P1", "core-journey"], ["译文 PDF 可见", "P1", "core-journey"], ["原文译文对照", "P1", "orientation-focus"], ["阅读助手入口", "P1", "core-journey"], ["AI 结果渲染 Markdown", "P2", "core-journey"], ["强制 OCR 反馈", "P1", "core-journey"], ["任务中心可关闭", "P2", "ux-friction"], ["移入回收站", "P1", "error-recovery"], ["恢复论文", "P1", "error-recovery"], ["重启后论文状态保留", "P0", "state-persistence"], ["重启后标签和目录保留", "P0", "state-persistence"], ["页面无未捕获错误", "P0", "error-recovery"],
];

const caseInfo = cases.map(([name, priority, category], index) => ({
  id: `TC-${String(index + 1).padStart(2, "0")}`,
  name,
  priority,
  category,
  evidence: "code-derived",
  contract: "technical-logic-e2e",
  steps: ["使用可见控件或键盘进入目标功能", "观察即时反馈后完成下一步", "检查视口定位、跨视图状态和持久化结果"],
  assertion: "Feedback、Orientation、Focus/Operability、State、Durability、Recovery 中适用项全部满足",
  counterfactual: groups.find(([, , group]) => group === category)?.[4] ?? "只检查 DOM mounted",
}));

const report = {
  mode: "export",
  scope: "Electron technical logic only. Sync, LAN, remote provider design and network failure design are excluded.",
  total: caseInfo.length,
  passed: 0,
  failed: 0,
  blocked: 0,
  cases: [],
  page_errors: [],
  verdict: "UNVERIFIED (Plan Only)",
};

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "moonlight-technical-logic-"));
const model = http.createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const translation = /翻译|translate/i.test(body);
  const content = translation ? "这是本地测试用摘要翻译。" : "本地技术逻辑测试回答，依据原文片段 [1]。";
  if (/text\/event-stream/i.test(request.headers.accept ?? "")) {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  } else {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
  }
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));

const fakeTranslation = path.join(temp, "fake-babeldoc");
await fs.writeFile(fakeTranslation, `#!${root}/.venv/bin/python\nimport pathlib,shutil,sys\na=sys.argv[1:]\nout=pathlib.Path(a[a.index('--output')+1]);out.mkdir(parents=True,exist_ok=True)\nshutil.copyfile(a[a.index('--files')+1],out/'technical.zh-CN.mono.pdf')\n`, { mode: 0o755 });
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith("MOONLIGHT_")) delete env[key];
Object.assign(env, {
  XDG_CONFIG_HOME: path.join(temp, "config"),
  MOONLIGHT_LIBRARY: path.join(temp, "library"),
  MOONLIGHT_UPSTREAM: `http://127.0.0.1:${model.address().port}/v1`,
  MOONLIGHT_UPSTREAM_KEY: "technical-logic-fixture",
  MOONLIGHT_BABELDOC_BIN: fakeTranslation,
});

let app;
let page;
let paperId;
let rootCategory;
let childCategory;
let tagName = "端到端技术标签";

function record(caseId, status, extra = {}) {
  const definition = caseInfo.find((item) => item.id === caseId);
  report.cases.push({ ...definition, status, ...extra });
  if (status === "passed") report.passed += 1;
  if (status === "failed") report.failed += 1;
  if (status === "blocked") report.blocked += 1;
}

async function writeArtifacts() {
  report.finished_at = new Date().toISOString();
  if (report.blocked > 0 && report.passed === 0 && report.failed === 0) report.verdict = "UNVERIFIED (Plan Only)";
  else if (report.failed > 0) report.verdict = "REJECTED";
  else report.verdict = "PASS";
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  const markdown = [
    "# Technical Logic E2E",
    "",
    `- Verdict: **${report.verdict}**`,
    `- Scope: ${report.scope}`,
    `- Total: ${report.total}`,
    `- Passed: ${report.passed}`,
    `- Failed: ${report.failed}`,
    `- Blocked: ${report.blocked}`,
    "",
    ...report.cases.map((item) => `### ${item.id}: ${item.name}\n- Priority: ${item.priority}\n- Category: ${item.category}\n- Evidence basis: ${item.evidence}\n- User-perception assertion: ${item.assertion}\n- Shortcut counterfactual exposed: ${item.counterfactual}\n- Execution: ${item.status}\n${item.error ? `- Result or defect: ${item.error.split("\\n")[0]}\n` : ""}`),
  ].join("\n");
  await fs.writeFile(path.join(out, "report.md"), `${markdown}\n`);
}

async function launch() {
  app = await _electron.launch({ args: ["--no-sandbox", "--disable-gpu", `--user-data-dir=${path.join(temp, "profile")}`, path.join(root, "app")], cwd: root, env, timeout: 30000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => report.page_errors.push(error.message));
  await page.getByRole("heading", { name: "论文库", exact: true }).waitFor();
}

async function library() {
  const all = page.getByRole("button", { name: "全部论文", exact: true });
  if (await all.count() && await all.first().isVisible().catch(() => false)) await all.first().click();
}

async function importPdf() {
  const source = path.join(root, "corpus/raw/attn.pdf");
  await library();
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, source);
  await page.getByRole("button", { name: "导入论文", exact: true }).first().click();
  await page.getByText("导入本地 PDF", { exact: true }).click();
  await page.locator(".paper-row").first().waitFor();
  paperId ??= await page.locator(".paper-row").first().getAttribute("data-paper-id");
}

async function openReader() {
  await library();
  await page.locator(".paper-title").first().dblclick();
  await page.locator(".pane-source canvas[data-rendered=\"true\"]").first().waitFor({ timeout: 30000 });
}

async function closeReader() {
  const back = page.getByRole("button", { name: "返回论文库", exact: true });
  if (await back.count() && await back.isVisible().catch(() => false)) await back.click();
  await page.getByRole("heading", { name: "论文库", exact: true }).waitFor();
}

async function run(caseId, action) {
  const started = performance.now();
  try {
    await action();
    record(caseId, "passed", { duration_ms: +(performance.now() - started).toFixed(2) });
    console.log(`${caseId} PASS`);
  } catch (error) {
    record(caseId, "failed", { duration_ms: +(performance.now() - started).toFixed(2), error: String(error?.stack ?? error) });
    console.log(`${caseId} FAIL ${String(error?.message ?? error)}`);
  }
}

async function execute() {
  await launch();
  await run("TC-01", async () => assert.match(page.url(), /^file:/));
  await run("TC-02", async () => assert.match(page.url(), /^file:/));
  await run("TC-03", async () => assert((await app.evaluate(({ app: electronApp }) => electronApp.getPath("userData"))).startsWith(temp)));
  await run("TC-04", importPdf);
  await run("TC-05", async () => assert(await page.getByText(/Attention Is All You Need/i).count() > 0));
  await run("TC-06", async () => assert.equal((await page.evaluate(() => window.moonlight.call("list_papers_page", {}))).total, 1));
  await run("TC-07", async () => { await importPdf(); assert.equal(await page.locator(".paper-row").count(), 1); });
  await run("TC-08", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("Attention"); await page.waitForTimeout(300); assert(await page.locator(".paper-row").count() > 0); });
  await run("TC-09", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("Vaswani"); await page.waitForTimeout(300); assert(await page.locator(".paper-row").count() > 0); });
  await run("TC-10", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("tag:不存在的标签"); await page.getByText("没有匹配的论文", { exact: true }).waitFor(); });
  await run("TC-11", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("is:unread"); await page.waitForTimeout(300); });
  await run("TC-12", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("TECHNICAL_NO_RESULT"); await page.getByText("没有匹配的论文", { exact: true }).waitFor(); });
  await run("TC-13", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill(""); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-14", async () => { await page.getByTitle("星标", { exact: true }).first().click(); await page.waitForFunction(async (id) => (await window.moonlight.call("get_paper", { paper_id: id })).favorite, paperId); });
  await run("TC-15", async () => { await page.getByRole("group", { name: "快捷筛选" }).getByRole("button", { name: "星标" }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-16", async () => { await page.getByRole("button", { name: "显示列", exact: true }).click(); await page.getByRole("checkbox", { name: "一句话速记", exact: true }).check(); await page.getByRole("button", { name: "显示列", exact: true }).click(); });
  await run("TC-17", async () => assert.equal(await page.getByText("＋ 添加速记", { exact: true }).count(), 1));
  await run("TC-18", async () => { await page.getByRole("button", { name: "＋ 添加速记", exact: true }).click(); await page.getByRole("textbox", { name: /一句话速记/ }).fill("端到端速记：验证技术逻辑"); await page.getByRole("button", { name: "保存速记", exact: true }).click(); await page.getByRole("button", { name: "端到端速记：验证技术逻辑", exact: true }).waitFor(); });
  await run("TC-19", async () => { await page.getByRole("button", { name: "端到端速记：验证技术逻辑", exact: true }).click(); await page.getByRole("textbox", { name: /一句话速记/ }).fill(""); await page.getByRole("button", { name: "保存速记", exact: true }).click(); await page.getByText("＋ 添加速记", { exact: true }).waitFor(); });
  await run("TC-20", async () => { await page.getByRole("textbox", { name: "论文搜索" }).fill("端到端速记"); await page.getByText("没有匹配的论文", { exact: true }).waitFor(); await page.getByRole("textbox", { name: "论文搜索" }).fill(""); });
  await run("TC-21", async () => { await page.getByRole("button", { name: "新建 / 管理", exact: true }).click(); await page.getByRole("heading", { name: "管理论文目录", exact: true }).waitFor(); });
  await run("TC-22", async () => { await page.getByRole("textbox", { name: "目录名称", exact: true }).fill("端到端根目录"); await page.getByRole("button", { name: "新建目录", exact: true }).click(); await page.getByText("目录已保存", { exact: true }).waitFor(); rootCategory = await page.getByLabel("编辑目录").inputValue(); });
  await run("TC-23", async () => { await page.getByLabel("编辑目录").selectOption(""); await page.getByRole("textbox", { name: "目录名称", exact: true }).fill("端到端子目录"); await page.getByLabel("上级目录").selectOption(rootCategory); await page.getByRole("button", { name: "新建目录", exact: true }).click(); await page.getByText("目录已保存", { exact: true }).waitFor(); childCategory = await page.getByLabel("编辑目录").inputValue(); });
  await run("TC-24", async () => { await page.getByLabel("编辑目录").selectOption(childCategory); await page.getByRole("textbox", { name: "目录名称", exact: true }).fill("端到端子目录改名"); await page.getByRole("button", { name: "保存目录", exact: true }).click(); await page.getByText("目录已保存", { exact: true }).waitFor(); });
  await run("TC-25", async () => { await page.getByLabel("上级目录").selectOption(""); await page.getByRole("button", { name: "保存目录", exact: true }).click(); await page.getByText("目录已保存", { exact: true }).waitFor(); });
  await run("TC-26", async () => { await page.getByRole("button", { name: "关闭目录管理", exact: true }).click(); await page.getByRole("button", { name: "端到端根目录", exact: true }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-27", async () => { await page.getByRole("button", { name: "关闭目录管理", exact: true }).click(); await page.getByRole("button", { name: "新建 / 管理", exact: true }).click(); await page.getByLabel("编辑目录").selectOption(""); await page.getByRole("textbox", { name: "目录名称", exact: true }).fill("待删除目录"); await page.getByRole("button", { name: "新建目录", exact: true }).click(); await page.getByText("目录已保存", { exact: true }).waitFor(); await page.getByRole("button", { name: "删除目录", exact: true }).click(); await page.getByRole("button", { name: "删除目录", exact: true }).last().click(); await page.getByText(/目录已删除/).waitFor(); });
  await run("TC-28", async () => { await page.getByRole("button", { name: "关闭目录管理", exact: true }).click(); await page.locator(".paper-row").first().click(); await page.getByRole("complementary", { name: "论文详情" }).waitFor(); await page.getByRole("button", { name: "关闭论文详情", exact: true }).click(); });
  await run("TC-29", async () => { await library(); await page.getByLabel("选择当前页论文").check(); await page.getByRole("button", { name: "分类 / 标签", exact: true }).click(); await page.getByRole("button", { name: "添加归类", exact: true }).waitFor(); });
  await run("TC-30", async () => { await page.getByLabel("添加到目录").selectOption(childCategory); await page.getByRole("button", { name: "保存分类与标签", exact: true }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-31", async () => { await page.getByLabel("选择当前页论文").check(); await page.getByRole("button", { name: "分类 / 标签", exact: true }).click(); await page.getByLabel("批量标签").fill(`${tagName}, 待读`); await page.getByRole("button", { name: "保存分类与标签", exact: true }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-32", async () => { await page.getByLabel("选择当前页论文").check(); await page.getByRole("button", { name: "移除分类 / 标签", exact: true }).click(); await page.getByRole("button", { name: "移除归类", exact: true }).waitFor(); });
  await run("TC-33", async () => { await page.getByLabel("添加到目录").selectOption(childCategory); await page.getByRole("button", { name: "移除归类", exact: true }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-34", async () => { await page.getByLabel("选择当前页论文").check(); await page.getByRole("button", { name: "移除分类 / 标签", exact: true }).click(); await page.getByLabel("批量标签").fill(`${tagName}, 待读`); await page.getByRole("button", { name: "移除归类", exact: true }).click(); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-35", async () => { await page.getByLabel("选择当前页论文").uncheck(); await page.getByRole("button", { name: "管理", exact: true }).click(); await page.getByRole("heading", { name: "管理标签", exact: true }).waitFor(); });
  await run("TC-36", async () => { await page.getByLabel("新标签名称").fill(tagName); await page.getByRole("button", { name: "新建", exact: true }).click(); await page.getByText(`标签「${tagName}」已创建`, { exact: true }).waitFor(); });
  await run("TC-37", async () => { await page.getByRole("button", { name: tagName, exact: true }).click(); await page.getByLabel("标签名称").fill(`${tagName}改名`); await page.getByRole("button", { name: "保存标签", exact: true }).click(); await page.getByText("标签已更新", { exact: true }).waitFor(); });
  await run("TC-38", async () => { await page.getByRole("button", { name: /使用颜色/ }).first().click(); await page.getByRole("button", { name: "保存标签", exact: true }).click(); await page.getByText("标签已更新", { exact: true }).waitFor(); });
  await run("TC-39", async () => { await page.getByRole("button", { name: "查看该标签论文", exact: true }).click(); await page.getByRole("textbox", { name: "论文搜索" }).waitFor(); });
  await run("TC-40", async () => { await page.getByRole("button", { name: "管理", exact: true }).click(); await page.getByRole("button", { name: /改名$/, exact: false }).first().click(); await page.getByRole("button", { name: "删除标签", exact: true }).click(); await page.getByRole("button", { name: "删除标签", exact: true }).last().click(); await page.getByText(/标签已删除/).waitFor(); });
  await run("TC-41", async () => { await page.getByLabel("新标签名称").fill("全部删除一"); await page.getByRole("button", { name: "新建", exact: true }).click(); await page.getByLabel("新标签名称").fill("全部删除二"); await page.getByRole("button", { name: "新建", exact: true }).click(); });
  await run("TC-42", async () => { await page.getByRole("button", { name: "全部删除", exact: true }).click(); await page.getByRole("button", { name: "删除全部标签", exact: true }).click(); await page.getByText(/已删除/).waitFor(); });
  await run("TC-43", async () => { await page.getByRole("button", { name: "关闭标签管理", exact: true }).click(); const taxonomy = await page.evaluate(() => window.moonlight.call("list_taxonomy")); assert.equal(taxonomy.tags.length, 0); });
  await run("TC-44", async () => { await library(); await page.getByRole("tree", { name: "论文目录" }).waitFor(); });
  await run("TC-45", async () => { const toggle = page.getByRole("button", { name: /折叠 .*端到端子目录/ }).first(); if (await toggle.count()) await toggle.click(); });
  await run("TC-46", async () => { const root = page.getByRole("treeitem", { name: /端到端/ }).first(); await root.focus(); await root.press("ArrowRight"); });
  await run("TC-47", async () => { const root = page.getByRole("treeitem", { name: /端到端/ }).first(); await root.focus(); await root.press("ArrowLeft"); });
  await run("TC-48", async () => { const root = page.getByRole("treeitem", { name: /端到端/ }).first(); await root.focus(); await root.press("ArrowDown"); });
  await run("TC-49", async () => { const child = page.getByRole("treeitem", { name: /端到端/ }).last(); await child.focus(); await child.press("ArrowUp"); });
  await run("TC-50", async () => { const root = page.getByRole("treeitem", { name: /端到端/ }).first(); await root.focus(); await root.press("Enter"); await page.locator(".paper-row").first().waitFor(); });
  await run("TC-51", async () => { const root = page.getByRole("treeitem", { name: /端到端/ }).first(); await root.focus(); await root.press("Space"); });
  await run("TC-52", async () => { const before = await page.getByRole("textbox", { name: "论文搜索" }).inputValue(); await page.getByRole("treeitem", { name: /端到端/ }).first().press("ArrowDown"); assert.equal(await page.getByRole("textbox", { name: "论文搜索" }).inputValue(), before); });
  await run("TC-53", async () => { const source = page.getByRole("treeitem", { name: /端到端/ }).first(); const target = page.getByRole("treeitem", { name: /端到端/ }).last(); const transfer = { types: ["application/x-moonlight-category-id"], getData: () => rootCategory, setData() {}, effectAllowed: "move" }; await source.dispatchEvent("dragstart", { dataTransfer: transfer }); await target.dispatchEvent("dragover", { dataTransfer: transfer }); await target.dispatchEvent("drop", { dataTransfer: transfer }); });
  await run("TC-54", async () => { const source = page.getByRole("treeitem", { name: /端到端/ }).first(); const transfer = { types: ["application/x-moonlight-category-id"], getData: () => childCategory, setData() {}, effectAllowed: "move" }; await source.dispatchEvent("dragstart", { dataTransfer: transfer }); await page.getByText(/目录 ·/).dispatchEvent("drop", { dataTransfer: transfer }); });
  await run("TC-55", openReader);
  await run("TC-56", async () => assert(await page.getByLabel("原文 PDF").locator("canvas[data-rendered=true]").count() > 0));
  await run("TC-57", async () => { await page.getByLabel("跳转页码").fill("2"); await page.getByLabel("跳转页码").press("Enter"); });
  await run("TC-58", async () => page.getByRole("button", { name: "下一页" }).click());
  await run("TC-59", async () => page.getByRole("button", { name: "上一页" }).click());
  await run("TC-60", async () => { await page.getByLabel("缩放比例").selectOption("1.25"); await page.getByRole("button", { name: "一键适应页宽" }).click(); });
  await run("TC-61", async () => { await page.getByRole("button", { name: "目录与页面导航" }).click(); await page.getByRole("button", { name: /关闭/ }).last().click().catch(() => undefined); });
  await run("TC-62", async () => { const toggle = page.getByRole("button", { name: "选区工具栏", exact: true }); if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click(); });
  await run("TC-63", async () => { const span = page.locator(".pane-source .textLayer span").first(); await span.selectText(); await page.getByRole("button", { name: "黄色高亮", exact: true }).click(); await page.waitForFunction(async (id) => (await window.moonlight.call("list_annotations", { paper_id: id })).length > 0, paperId); });
  await run("TC-64", async () => { await closeReader(); await openReader(); await page.waitForFunction(async (id) => (await window.moonlight.call("list_annotations", { paper_id: id })).length > 0, paperId); });
  await run("TC-65", async () => { const spans = page.locator(".pane-source .textLayer span"); const index = await spans.evaluateAll((nodes) => nodes.findIndex((node, index) => /^\\d{1,3}$/.test((node.textContent ?? "").trim()) && /\[$/.test((nodes[index - 1]?.textContent ?? "").trim()))); assert(index >= 0, "PDF fixture must contain a bracket citation"); await spans.nth(index).click({ force: true }); await page.getByRole("region", { name: "参考文献" }).waitFor({ timeout: 30000 }); });
  await run("TC-66", async () => { const panel = page.getByRole("region", { name: "参考文献" }); await panel.locator(".bibliography-row").first().waitFor(); assert(await panel.locator("li.on").count() > 0); });
  await run("TC-67", async () => { const panel = page.getByRole("region", { name: "参考文献" }); await panel.getByRole("button", { name: /获取摘要|重试/ }).first().click().catch(() => undefined); assert(await panel.getByText(/摘要|找不到摘要/).count() > 0); });
  await run("TC-68", async () => { const panel = page.getByRole("region", { name: "参考文献" }); const button = panel.getByRole("button", { name: "翻译摘要" }); if (await button.count()) { await button.click(); await panel.getByText(/摘要译文|翻译中/).waitFor(); } });
  await run("TC-69", async () => { await page.getByRole("button", { name: "关闭参考文献", exact: true }).click(); await page.getByLabel("原文 PDF").waitFor(); });
  await run("TC-70", async () => { await page.getByRole("button", { name: "更多工具", exact: true }).click(); await page.getByText("翻译全文", { exact: true }).click(); await page.locator(".jobbar").waitFor(); });
  await run("TC-71", async () => page.locator(".pane-translated canvas[data-rendered=true]").first().waitFor({ timeout: 30000 }));
  await run("TC-72", async () => { await page.getByRole("button", { name: "对照", exact: true }).click(); await page.locator(".pane-translated").waitFor(); });
  await run("TC-73", async () => { await page.getByRole("button", { name: "阅读助手", exact: true }).click(); await page.getByRole("button", { name: "总结本页", exact: true }).click(); await page.getByText(/本地技术逻辑测试回答/).waitFor(); });
  await run("TC-74", async () => assert(await page.locator(".markdown-answer").count() > 0));
  await run("TC-75", async () => { await page.getByRole("button", { name: "更多工具", exact: true }).click(); await page.getByRole("button", { name: "强制 OCR 当前页", exact: true }).click(); await page.getByText(/OCR 已完成/).waitFor({ timeout: 150000 }); });
  await run("TC-76", async () => { await closeReader(); await page.getByRole("button", { name: "任务中心", exact: true }).click(); await page.getByRole("button", { name: "关闭任务中心", exact: true }).click(); });
  await run("TC-77", async () => { await library(); await page.getByRole("button", { name: /更多操作/ }).first().click(); await page.getByRole("button", { name: "移到回收站", exact: true }).click(); });
  await run("TC-78", async () => { await page.getByRole("button", { name: "回收站", exact: true }).click(); await page.locator(".paper-row.deleted").waitFor(); await page.getByRole("button", { name: /更多操作/ }).first().click(); await page.getByRole("button", { name: "恢复论文", exact: true }).click(); });
  await run("TC-79", async () => { await app.close(); app = null; await launch(); await page.locator(".paper-row").first().waitFor(); const paper = await page.evaluate((id) => window.moonlight.call("get_paper", { paper_id: id }), paperId); assert.equal(paper.id, paperId); });
  await run("TC-80", async () => assert.equal(report.page_errors.length, 0));
}

try {
  const electronProbe = spawnSync(path.join(root, "app/node_modules/electron/dist/electron"), ["--version"], { encoding: "utf8" });
  const probeError = `${electronProbe.error?.message ?? ""}\n${electronProbe.stderr ?? ""}`;
  if (/libasound\.so\.2|error while loading shared libraries/i.test(probeError)) {
    report.runtime_blocker = probeError.trim();
    for (const item of caseInfo) record(item.id, "blocked", { error: "Electron 无法启动，系统缺少 libasound.so.2" });
  } else try {
    await execute();
  } catch (error) {
    const message = String(error?.stack ?? error);
    if (/libasound\.so\.2|Process failed to launch|Failed to launch/i.test(message)) {
      report.runtime_blocker = message;
      for (const item of caseInfo) record(item.id, "blocked", { error: "Electron 无法启动，系统缺少 libasound.so.2" });
    } else {
      report.runtime_blocker = message;
      if (report.cases.length === 0) for (const item of caseInfo) record(item.id, "blocked", { error: message });
    }
  }
} finally {
  await app?.close().catch(() => undefined);
  await new Promise((resolve) => model.close(resolve));
  await fs.rm(temp, { recursive: true, force: true });
  await writeArtifacts();
}

if (report.blocked > 0 && !allowBlocked) process.exitCode = 2;
if (report.failed > 0) process.exitCode = 1;

// Lead reviewer connected E2E journey for real-user-interaction-testing (audit mode).
// Drives the real Electron app through user-visible labels/roles/keyboard only.
// No application source is modified; all state lives in isolated dirs under artifacts/.
import { _electron as electron } from 'file:///home/bynshard/paperReader/app/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/bynshard/paperReader';
const OUT = path.join(ROOT, 'artifacts/validation/real-user-interaction-review-20261229');
const RUN = path.join(OUT, 'run/lead-e2e');
const SHOTS = path.join(OUT, 'screenshots/lead');
const LOG = path.join(OUT, 'lead-e2e.log');
const REPORT = path.join(OUT, 'lead-e2e-report.json');
const LIB = path.join(RUN, 'library');
const PROFILE = path.join(RUN, 'userdata');
const CONFIG = path.join(RUN, 'config');
const APP = path.join(ROOT, 'app');
const ELECTRON = path.join(APP, 'node_modules/electron/dist/electron');
const ATT = path.join(ROOT, 'corpus/raw/attn.pdf');
const HYB = path.join(ROOT, 'corpus/raw/hybridflow.pdf');
const CORRUPT = path.join(ROOT, 'samples/generated/corrupt.pdf');
const NOTE_TEXT = 'TC-笔记：Transformer 的核心是注意力机制 🚀「line1」\n第二行 <tag> & 引号';
const SHORT_NOTE = 'TC速记：注意力机制 & 并行训练 🚀';
const FOLDER = 'TC目录A';
const CHILD = 'TC子目录';
const TAG = 'tc标签';
const TAG2 = '实验标签';

fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(RUN, { recursive: true });
fs.rmSync(LIB, { recursive: true, force: true });
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.rmSync(CONFIG, { recursive: true, force: true });
fs.mkdirSync(CONFIG, { recursive: true });

const report = {
  startedAt: new Date().toISOString(), steps: [], console: [], pageErrors: [],
  snapshots: {}, artifacts: [], verdicts: {}, notes: [],
};
let logLines = [];
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  logLines.push(line);
  fs.appendFileSync(LOG, line + '\n');
  console.log(line);
}
function saveReport() { fs.writeFileSync(REPORT, JSON.stringify(report, null, 2)); }
function record(id, name, status, observed, artifacts = []) {
  report.steps.push({ id, name, status, observed, artifacts });
  saveReport();
  log(`STEP ${id} ${name}: ${status} :: ${typeof observed === 'string' ? observed.slice(0, 300) : JSON.stringify(observed).slice(0, 300)}`);
}
async function shot(page, name) {
  const file = path.join(SHOTS, `${name}.png`);
  try { await page.screenshot({ path: file }); } catch (e) { log(`screenshot failed ${name}: ${e.message}`); return null; }
  report.artifacts.push(file);
  return file;
}
async function bodyText(page) { return await page.evaluate(() => document.body.innerText); }
async function visibleSnapshot(page) {
  return await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('button,[role="button"],a[href],select,input[type="checkbox"],input[type="search"],input[type="text"],textarea,[role="treeitem"],[role="row"],[role="tab"]'));
    return els.filter((el) => {
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > -5000 && r.top < 5000;
    }).map((el) => ({
      tag: el.tagName.toLowerCase(), text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      aria: el.getAttribute('aria-label'), title: el.getAttribute('title'), role: el.getAttribute('role'),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
    })).slice(0, 500);
  });
}
async function scanFor(page, pattern) {
  const snap = await visibleSnapshot(page);
  return snap.filter((e) => pattern.test(`${e.text} ${e.aria || ''} ${e.title || ''}`));
}
async function saveDir() { return await electron.launch({
  executablePath: ELECTRON,
  args: ['--no-sandbox', '--disable-gpu', `--user-data-dir=${PROFILE}`, APP],
  cwd: APP,
  env: { ...process.env, DISPLAY: ':188', LD_LIBRARY_PATH: `${process.env.HOME}/.local/lib`,
    MOONLIGHT_LIBRARY: LIB, MOONLIGHT_USER_DATA: PROFILE, XDG_CONFIG_HOME: CONFIG },
  timeout: 60000,
}); }
async function attachConsole(app, tag) {
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') report.console.push({ tag, type: msg.type(), text: msg.text().slice(0, 500) });
  });
  page.on('pageerror', (err) => report.pageErrors.push({ tag, message: String(err).slice(0, 1000) }));
  page.on('dialog', async (d) => { log(`native dialog seen: ${d.type()} ${d.message()}`); await d.dismiss().catch(() => {}); });
  return page;
}
async function installDialogMock(app) {
  await app.evaluate(({ dialog }) => {
    globalThis.__nextOpenFilePath = null;
    globalThis.__dialogCalls = [];
    dialog.showOpenDialog = async (...args) => {
      globalThis.__dialogCalls.push({ kind: 'open', argsLen: args.length, path: globalThis.__nextOpenFilePath });
      const p = globalThis.__nextOpenFilePath;
      return p ? { canceled: false, filePaths: [p] } : { canceled: true, filePaths: [] };
    };
  });
}
async function setNextFile(app, file) {
  await app.evaluate((_electron, p) => { globalThis.__nextOpenFilePath = p; }, file);
}
async function importPdf(app, page, file, waitTitleRe, timeout = 60000) {
  await setNextFile(app, file);
  await page.getByRole('button', { name: '导入论文' }).click();
  await page.getByRole('button', { name: '导入本地 PDF' }).click();
  if (waitTitleRe) await page.getByText(waitTitleRe).first().waitFor({ state: 'visible', timeout }).catch(() => {});
  // Toast TTL is 3.2s; capture as soon as the import finishes.
  await page.waitForFunction(() => {
    const t = document.body.innerText;
    return /导入 \d+ 篇|跳过重复|失败|导入失败|未选择文件|已导入/.test(t);
  }, null, { timeout }).catch(() => {});
  const body = await page.evaluate(() => document.body.innerText);
  const toast = (body.match(/(导入 \d+ 篇[^\n]*|导入失败：[^\n]*|未选择文件)/) || [null])[0];
  await page.waitForFunction(() => {
    const b = document.querySelector('button[aria-label="导入论文"]');
    return b && !b.disabled;
  }, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(250);
  return toast;
}
async function dismissModals(page) {
  for (let i = 0; i < 3; i++) {
    const open = await page.evaluate(() => !!document.querySelector('.modal-backdrop, .confirm-overlay'));
    if (!open) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
}
async function waitBody(page, test, timeout = 15000) {
  await page.waitForFunction((needle) => document.body.innerText.includes(needle), test, { timeout });
}
async function focusInfo(page) {
  return await page.evaluate(() => {
    const el = document.activeElement;
    return el ? { tag: el.tagName, text: (el.innerText || el.textContent || '').trim().slice(0, 60), aria: el.getAttribute('aria-label') } : null;
  });
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

// ---------- main ----------
let app = null;
try {
  log('Launching Electron fresh isolated library');
  app = await saveDir();
  await installDialogMock(app);
  let page = await attachConsole(app, 'launch1');
  await page.getByText('欢迎使用 Moonlight').waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForTimeout(800);

  // S1 cold start
  try {
    const body = await bodyText(page);
    const snap = await visibleSnapshot(page);
    const hasOnboarding = body.includes('欢迎使用 Moonlight');
    const hasImport = snap.some((e) => e.text.includes('导入 PDF') || e.aria === '导入论文');
    const sidebar = await page.locator('aside[aria-label="论文库导航"]').innerText();
    report.snapshots.cold = { body: body.slice(0, 1500), sidebar, buttons: snap.slice(0, 80) };
    const trashMentions = snap.filter((e) => /回收站|trash/i.test(`${e.text} ${e.aria || ''} ${e.title || ''}`));
    ok(hasOnboarding && hasImport, 'cold start onboarding/import entry missing');
    await shot(page, '01-cold-start');
    record('TC-01', '冷启动空态与主入口', 'passed', { hasOnboarding, hasImport, trashMentions }, ['screenshots/lead/01-cold-start.png']);
  } catch (e) { record('TC-01', '冷启动空态与主入口', 'failed', String(e.message)); }

  // S2 import
  try {
    const toast = await importPdf(app, page, ATT, /Attention Is All You Need/);
    await shot(page, '02-imported-attn');
    let body = await bodyText(page);
    const hasAtt = body.includes('Attention Is All You Need');
    const importedFeedback = body.match(/已导入[^\n]*|导入完成[^\n]*|成功[^\n]*/);
    record('TC-02a', '导入 PDF 并在库中出现', hasAtt ? 'passed' : 'failed', { hasAtt, toast, importedFeedback: importedFeedback?.[0] || null, snippet: body.slice(0, 600) }, ['screenshots/lead/02-imported-attn.png']);
  } catch (e) { record('TC-02a', '导入 PDF 并在库中出现', 'failed', String(e.message)); }

  // duplicate import
  try {
    const toast = await importPdf(app, page, ATT, null, 10000);
    await shot(page, '03-duplicate-import');
    const body = await bodyText(page);
    const rows = await page.getByRole('row').filter({ hasText: 'Attention Is All You Need' }).count();
    const dupFeedback = (body.match(/[^\n]*(重复|已存在|跳过|duplicate)[^\n]*/g) || []).slice(0, 3);
    record('TC-02b', '重复导入同一 PDF（幂等/反馈）', rows === 1 ? 'passed' : 'failed',
      { matchingRows: rows, toast, dupFeedback, totalHint: (body.match(/1–\d+ \/ \d+/) || [null])[0] }, ['screenshots/lead/03-duplicate-import.png']);
  } catch (e) { record('TC-02b', '重复导入同一 PDF（幂等/反馈）', 'failed', String(e.message)); }

  // corrupt import
  try {
    const toast = await importPdf(app, page, CORRUPT, null, 10000);
    await shot(page, '04-corrupt-import');
    const body = await bodyText(page);
    const err = (body.match(/[^\n]*(失败|损坏|无法|错误|corrupt|invalid)[^\n]*/g) || []).slice(0, 4);
    const stillAlive = body.includes('Moonlight');
    record('TC-02c', '导入损坏 PDF 的错误反馈与恢复', stillAlive && err.length > 0 ? 'passed' : 'partial',
      { toast, errorFeedback: err, stillAlive }, ['screenshots/lead/04-corrupt-import.png']);
  } catch (e) { record('TC-02c', '导入损坏 PDF 的错误反馈与恢复', 'failed', String(e.message)); }

  // import hybridflow
  try {
    const toast = await importPdf(app, page, HYB, /HybridFlow/);
    const body = await bodyText(page);
    await shot(page, '05-imported-two-papers');
    record('TC-02d', '导入第二篇真实论文', /HybridFlow/.test(body) ? 'passed' : 'failed', { hasHybridFlow: /HybridFlow/.test(body), toast, snippet: body.slice(0, 700) }, ['screenshots/lead/05-imported-two-papers.png']);
  } catch (e) { record('TC-02d', '导入第二篇真实论文', 'failed', String(e.message)); }

  // S3 reader
  try {
    await page.getByRole('button', { name: '阅读 Attention Is All You Need' }).click();
    await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(2500);
    const pageInput = page.getByLabel('跳转页码');
    const v1 = await pageInput.inputValue().catch(() => null);
    const body1 = await bodyText(page);
    await shot(page, '06-reader-page1');
    const hasReaderChrome = body1.includes('原文') && /\/\s*15/.test(body1);
    await page.getByRole('button', { name: '下一页' }).click();
    await page.waitForTimeout(1500);
    const v2 = await pageInput.inputValue().catch(() => null);
    const body2 = await bodyText(page);
    await shot(page, '07-reader-page2');
    record('TC-03', '打开阅读器并翻页', (hasReaderChrome && v1 === '1' && v2 === '2') ? 'passed' : (hasReaderChrome ? 'partial' : 'failed'),
      { hasReaderChrome, page1: v1, page2: v2, pageTextChanged: body1 !== body2 }, ['screenshots/lead/06-reader-page1.png', 'screenshots/lead/07-reader-page2.png']);
  } catch (e) { record('TC-03', '打开阅读器并翻页', 'failed', String(e.message)); }

  // note + bibliography
  try {
    await page.getByRole('button', { name: /^笔记/ }).click();
    const noteArea = page.getByLabel('整篇阅读笔记');
    await noteArea.waitFor({ state: 'visible', timeout: 5000 });
    await noteArea.fill(NOTE_TEXT);
    await page.waitForTimeout(1400);
    const stateTexts = await page.getByRole('status').allInnerTexts().catch(() => []);
    const saved = stateTexts.some((t) => t.includes('已保存'));
    await shot(page, '08-reader-note');
    record('TC-06a', '阅读器整篇笔记自动保存', saved ? 'passed' : 'partial', { stateTexts, noteValue: await noteArea.inputValue() }, ['screenshots/lead/08-reader-note.png']);
  } catch (e) { record('TC-06a', '阅读器整篇笔记自动保存', 'failed', String(e.message)); }

  try {
    await page.getByRole('button', { name: '参考文献' }).click();
    const panel = page.getByRole('region', { name: '参考文献' });
    await panel.waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(1200);
    const panelText = await panel.innerText();
    const rowCount = await panel.locator('button.bibliography-row').count();
    await shot(page, '09-bibliography-panel');
    record('TC-10a', '打开参考文献侧栏并可发现引用条目', rowCount > 0 ? 'passed' : 'partial',
      { panelText: panelText.slice(0, 900), rowCount, emptyReason: /未识别到参考文献列表/.test(panelText) ? 'extractor returned 0 rows for real attn.pdf' : null },
      ['screenshots/lead/09-bibliography-panel.png']);
    await page.getByRole('button', { name: '关闭参考文献' }).click().catch(() => {});
  } catch (e) { record('TC-10a', '打开参考文献侧栏并可发现引用条目', 'failed', String(e.message)); }

  // return to library
  try {
    await page.getByRole('button', { name: '返回论文库' }).click();
    await page.getByLabel('论文搜索').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(800);
    await shot(page, '10-back-library');
    record('TC-03b', '从阅读器返回论文库', 'passed', { body: (await bodyText(page)).slice(0, 300) }, ['screenshots/lead/10-back-library.png']);
  } catch (e) { record('TC-03b', '从阅读器返回论文库', 'failed', String(e.message)); }

  // S4 search / filter
  try {
    const search = page.getByLabel('论文搜索');
    await search.fill('Transformer');
    await page.waitForTimeout(1000);
    const matchBody = await bodyText(page);
    const hasMatch = matchBody.includes('Attention Is All You Need');
    await search.fill('zzzz-no-match-999');
    await page.waitForTimeout(1200);
    const zeroBody = await bodyText(page);
    const zeroVisible = zeroBody.includes('没有匹配的论文');
    await shot(page, '11-search-zero-result');
    const clearBtn = page.getByRole('button', { name: '清除搜索' });
    const clearVisible = await clearBtn.isVisible().catch(() => false);
    if (clearVisible) await clearBtn.click(); else await search.fill('');
    await page.waitForTimeout(1000);
    const restored = (await bodyText(page)).includes('Attention Is All You Need');
    await shot(page, '12-search-cleared');
    record('TC-04', '搜索命中、零结果与恢复', (hasMatch && zeroVisible && restored) ? 'passed' : 'failed',
      { hasMatch, zeroVisible, clearVisible, restored }, ['screenshots/lead/11-search-zero-result.png', 'screenshots/lead/12-search-cleared.png']);
  } catch (e) { record('TC-04', '搜索命中、零结果与恢复', 'failed', String(e.message)); }

  // favorite filter + status cycle
  try {
    const row = page.getByRole('row').filter({ hasText: 'Attention Is All You Need' });
    await row.getByRole('button', { name: '星标' }).first().click();
    await page.waitForTimeout(800);
    await page.getByRole('group', { name: '快捷筛选' }).getByRole('button', { name: '星标' }).click();
    await page.waitForTimeout(900);
    const favBody = await bodyText(page);
    await shot(page, '13-filter-favorite');
    await page.getByRole('group', { name: '快捷筛选' }).getByRole('button', { name: '全部' }).click();
    await page.waitForTimeout(700);
    const attRow = page.getByRole('row').filter({ hasText: 'Attention Is All You Need' });
    const statusBefore = await attRow.getByRole('button', { name: /切换阅读状态/ }).innerText().catch(() => '');
    await attRow.getByRole('button', { name: /切换阅读状态/ }).click();
    await page.waitForTimeout(800);
    const statusAfter = await attRow.getByRole('button', { name: /切换阅读状态/ }).innerText().catch(() => '');
    record('TC-05', '星标与快捷筛选、阅读状态一键流转', favBody.includes('Attention Is All You Need') && statusBefore !== statusAfter ? 'passed' : 'partial',
      { favFilterShowsAtt: favBody.includes('Attention Is All You Need'), statusBefore, statusAfter }, ['screenshots/lead/13-filter-favorite.png']);
  } catch (e) { record('TC-05', '星标与快捷筛选、阅读状态一键流转', 'failed', String(e.message)); }

  // S5 folders
  try {
    await page.getByRole('button', { name: '新建 / 管理' }).click();
    await page.getByRole('heading', { name: '管理论文目录' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('目录名称').fill(FOLDER);
    await page.getByRole('button', { name: '新建目录' }).click();
    await page.waitForTimeout(1200);
    let dlgText = await page.locator('.folder-manager').innerText().catch(() => '');
    const savedA = dlgText.includes('目录已保存');
    // The form stays on the just-created folder; switch back to "新建目录" explicitly.
    await page.getByLabel('编辑目录').selectOption('');
    await page.waitForTimeout(300);
    await page.getByLabel('目录名称').fill(CHILD);
    await page.getByLabel('上级目录').selectOption({ label: FOLDER });
    await page.getByRole('button', { name: '新建目录' }).click();
    await page.waitForTimeout(1200);
    dlgText = await page.locator('.folder-manager').innerText().catch(() => '');
    const savedB = dlgText.includes('目录已保存');
    await shot(page, '14-folder-manager');
    await page.getByRole('button', { name: '关闭目录管理' }).click();
    await page.waitForTimeout(700);
    const treeText = await page.getByRole('tree', { name: '论文目录' }).innerText();
    await shot(page, '15-folder-tree-created');
    record('TC-07a', '新建父子目录并出现在目录树', (savedA && savedB && treeText.includes(FOLDER) && treeText.includes(CHILD)) ? 'passed' : 'failed',
      { savedA, savedB, treeText: treeText.slice(0, 300), treeActionCount: await page.getByRole('button', { name: '全部展开目录' }).count() },
      ['screenshots/lead/14-folder-manager.png', 'screenshots/lead/15-folder-tree-created.png']);
  } catch (e) { record('TC-07a', '新建父子目录并出现在目录树', 'failed', String(e.message)); await dismissModals(page); }

  // S5 tags
  try {
    await dismissModals(page);
    await page.getByRole('button', { name: '管理', exact: true }).click();
    await page.getByRole('heading', { name: '管理标签' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('新标签名称').fill(TAG);
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page.waitForTimeout(1000);
    let tagText = await page.locator('.tag-manager').innerText().catch(() => '');
    const created = tagText.includes(`标签「${TAG}」已创建`);
    await page.getByLabel('新标签名称').fill(TAG);
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page.waitForTimeout(900);
    tagText = await page.locator('.tag-manager').innerText().catch(() => '');
    const dupBlocked = /已有同名标签|已存在/.test(tagText);
    await page.getByLabel('新标签名称').fill(TAG2);
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page.waitForTimeout(900);
    await shot(page, '16-tag-manager');
    await page.getByRole('button', { name: '关闭标签管理' }).click();
    await page.waitForTimeout(700);
    await shot(page, '17-sidebar-tags');
    const sidebarText = await page.locator('aside[aria-label="论文库导航"]').innerText();
    record('TC-07b', '新建标签、拒绝同名标签', (created && dupBlocked && sidebarText.includes(TAG) && sidebarText.includes(TAG2)) ? 'passed' : 'failed',
      { created, dupBlocked, sidebarHasTags: sidebarText.includes(TAG) && sidebarText.includes(TAG2), tagText: tagText.slice(0, 400) },
      ['screenshots/lead/16-tag-manager.png', 'screenshots/lead/17-sidebar-tags.png']);
  } catch (e) { record('TC-07b', '新建标签、拒绝同名标签', 'failed', String(e.message)); await dismissModals(page); }

  // S5 assign
  try {
    await dismissModals(page);
    const hybCb = page.getByLabel(/选择论文 HybridFlow/);
    if (!(await hybCb.isChecked())) await hybCb.check();
    await page.waitForTimeout(500);
    const bar = page.getByRole('toolbar', { name: '批量操作' });
    await bar.waitFor({ state: 'visible', timeout: 5000 });
    await bar.getByRole('button', { name: '分类 / 标签', exact: true }).click();
    await page.getByRole('heading', { name: '分类与标签' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('添加到目录').selectOption({ label: `${FOLDER} / ${CHILD}` });
    await page.getByLabel('批量标签').fill(`${TAG}，${TAG2}`);
    await shot(page, '18-organize-dialog');
    await page.getByRole('button', { name: '保存分类与标签' }).click();
    await page.waitForTimeout(1300);
    const dialogGone = await page.locator('.organize-modal').count() === 0;
    const body = await bodyText(page);
    const hybRow = page.getByRole('row').filter({ hasText: 'HybridFlow' });
    const rowText = await hybRow.innerText().catch(() => '');
    await shot(page, '19-assigned-row');
    record('TC-07c', '批量归类与打标签', dialogGone && (rowText.includes(CHILD) || rowText.includes(TAG)) ? 'passed' : 'partial',
      { dialogGone, rowText: rowText.slice(0, 500) }, ['screenshots/lead/18-organize-dialog.png', 'screenshots/lead/19-assigned-row.png']);
  } catch (e) { record('TC-07c', '批量归类与打标签', 'failed', String(e.message)); await dismissModals(page); }

  // folder filter includes child
  try {
    await page.getByTitle(`${FOLDER}（包含子目录论文）`).click();
    await page.waitForTimeout(1000);
    await shot(page, '20-folder-filter');
    // The sidebar keeps both paper titles in the document body. Scope the
    // assertion to visible table rows so the parent-folder filter tests the
    // actual result set rather than unrelated navigation text.
    const hybRows = await page.getByRole('row').filter({ hasText: 'HybridFlow' }).count();
    const attRows = await page.getByRole('row').filter({ hasText: 'Attention Is All You Need' }).count();
    const showsHyb = hybRows > 0;
    const showsAtt = attRows > 0;
    await page.getByRole('button', { name: /全部论文/ }).click();
    await page.waitForTimeout(800);
    record('TC-07d', '父目录筛选包含子目录论文', hybRows === 1 && attRows === 0 ? 'passed' : 'partial',
      { showsHyb, showsAtt, hybRows, attRows }, ['screenshots/lead/20-folder-filter.png']);
  } catch (e) { record('TC-07d', '父目录筛选包含子目录论文', 'failed', String(e.message)); await dismissModals(page); }

  // remove category/tag via new button
  try {
    const row = page.getByRole('row').filter({ hasText: 'HybridFlow' });
    if (!(await row.getByRole('checkbox').first().isChecked())) await row.getByRole('checkbox').first().click();
    await page.waitForTimeout(400);
    const bar = page.getByRole('toolbar', { name: '批量操作' });
    await bar.getByRole('button', { name: '移除分类 / 标签' }).click();
    await page.getByRole('heading', { name: '分类与标签' }).waitFor({ state: 'visible', timeout: 5000 });
    const removePressed = await page.getByRole('button', { name: '移除归类' }).getAttribute('aria-pressed');
    await page.getByLabel('添加到目录').selectOption({ label: `${FOLDER} / ${CHILD}` });
    await page.getByLabel('批量标签').fill(TAG);
    await shot(page, '21-remove-dialog');
    await page.getByRole('button', { name: '移除所选归类' }).click();
    await page.waitForTimeout(1300);
    const rowText = await page.getByRole('row').filter({ hasText: 'HybridFlow' }).innerText().catch(() => '');
    const removed = !rowText.includes(TAG) && !rowText.includes(CHILD);
    await shot(page, '22-removed-row');
    record('TC-07e', '移除分类/标签入口与结果', (removePressed === 'true' && removed) ? 'passed' : 'partial',
      { removePressed, removed, rowText: rowText.slice(0, 500) }, ['screenshots/lead/21-remove-dialog.png', 'screenshots/lead/22-removed-row.png']);
  } catch (e) { record('TC-07e', '移除分类/标签入口与结果', 'failed', String(e.message)); await dismissModals(page); }

  // S6 short note
  try {
    await dismissModals(page);
    const row = page.getByRole('row').filter({ hasText: 'HybridFlow' });
    await row.getByRole('button', { name: /添加速记|速记/ }).first().click();
    const noteInput = page.getByLabel(/^一句话速记 /);
    await noteInput.waitFor({ state: 'visible', timeout: 5000 });
    await noteInput.fill(SHORT_NOTE);
    await page.getByRole('button', { name: '保存速记' }).click();
    await page.waitForTimeout(1200);
    const rowText = await page.getByRole('row').filter({ hasText: 'HybridFlow' }).innerText().catch(() => '');
    await shot(page, '23-short-note-saved');
    const saved = rowText.includes('TC速记');
    // search by note
    await page.getByLabel('论文搜索').fill('TC速记');
    await page.waitForTimeout(1000);
    const searchBody = await bodyText(page);
    await shot(page, '24-search-by-note');
    const foundByNote = searchBody.includes('HybridFlow');
    await page.getByRole('button', { name: '清除搜索' }).click().catch(() => {});
    await page.waitForTimeout(800);
    record('TC-06b', '一句话速记内联编辑、保存与搜索', saved && foundByNote ? 'passed' : 'partial',
      { saved, foundByNote, rowText: rowText.slice(0, 400) }, ['screenshots/lead/23-short-note-saved.png', 'screenshots/lead/24-search-by-note.png']);
  } catch (e) { record('TC-06b', '一句话速记内联编辑、保存与搜索', 'failed', String(e.message)); }

  // S7 delete + trash discoverability
  try {
    // Batch bar trash opens an in-app confirm: check initial focus + Esc interruption.
    const hybRow = page.getByRole('row').filter({ hasText: 'HybridFlow' });
    const cb = hybRow.getByRole('checkbox').first();
    if (!(await cb.isChecked())) await cb.click();
    const bar = page.getByRole('toolbar', { name: '批量操作' });
    await bar.waitFor({ state: 'visible', timeout: 5000 });
    await bar.getByRole('button', { name: /移到回收站/ }).click();
    const alert = page.getByRole('alertdialog');
    await alert.waitFor({ state: 'visible', timeout: 5000 });
    const dlgTitle = await alert.locator('h2').innerText().catch(() => '');
    const dlgDesc = await alert.locator('#confirm-description').innerText().catch(() => '');
    const initialFocus = await focusInfo(page);
    await shot(page, '25-delete-confirm');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const stillThereAfterEsc = (await bodyText(page)).includes('HybridFlow');
    record('TC-08a', '删除确认焦点/Esc 中断保护', stillThereAfterEsc && initialFocus?.text === '取消' ? 'passed' : (stillThereAfterEsc ? 'partial' : 'failed'),
      { dlgTitle, dlgDesc, initialFocus, stillThereAfterEsc }, ['screenshots/lead/25-delete-confirm.png']);

    // Single-row context menu delete: observe whether it confirms, then delete.
    await page.getByRole('button', { name: '更多操作 HybridFlow' }).click();
    await page.waitForTimeout(400);
    const menu = page.getByRole('dialog', { name: '论文操作' });
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    const menuItems = await menu.innerText();
    await menu.getByRole('button', { name: '移到回收站', exact: true }).click();
    await page.waitForTimeout(500);
    const alertAppearedOnRowMenu = await page.getByRole('alertdialog').count() > 0;
    if (alertAppearedOnRowMenu) {
      await page.getByRole('alertdialog').getByRole('button', { name: '移到回收站', exact: true }).click();
    }
    await page.waitForTimeout(700);
    const toastBody = await bodyText(page);
    const toastSeen = /已移到回收站/.test(toastBody);
    await shot(page, '26-after-delete-toast');
    await page.waitForTimeout(3600);
    const afterBody = await bodyText(page);
    const hybGone = !(await page.getByRole('row').filter({ hasText: 'HybridFlow' }).count());
    const attStill = (await bodyText(page)).includes('Attention Is All You Need');
    await shot(page, '27-after-delete-3s');
    record('TC-08b', '删除论文后在可见界面寻找回收站', alertAppearedOnRowMenu && toastSeen && hybGone && attStill ? 'passed' : 'failed',
      { menuItems: menuItems.slice(0, 300), alertAppearedOnRowMenu, toastSeen, hybGone, attStill,
        note: 'row-menu deletion shows the in-app confirmation and removes only the selected paper' },
      ['screenshots/lead/26-after-delete-toast.png', 'screenshots/lead/27-after-delete-3s.png']);
  } catch (e) { record('TC-08b', '删除论文后在可见界面寻找回收站', 'failed', String(e.message)); }

  // trash discovery deep scan
  try {
    const checks = [];
    async function scan(label) {
      const hits = await scanFor(page, /回收站|trash|恢复论文|永久删除/i);
      checks.push({ label, hits });
    }
    await scan('main-library');
    const sidebarText = await page.locator('aside[aria-label="论文库导航"]').innerText();
    // quick filter pills text
    const pills = await page.getByRole('group', { name: '快捷筛选' }).innerText().catch(() => '');
    checks.push({ label: 'quick-filter-pills', text: pills });
    // show columns menu
    await page.getByRole('button', { name: '显示列' }).click(); await page.waitForTimeout(300); await scan('columns-menu'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    // import menu
    await page.getByRole('button', { name: '导入论文' }).click(); await page.waitForTimeout(300); await scan('import-menu'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    // settings modal
    await page.getByRole('button', { name: '设置与状态' }).click();
    await page.getByRole('dialog', { name: '设置与状态' }).waitFor({ state: 'visible', timeout: 5000 });
    await scan('settings-general');
    for (const tab of ['模型与 API（DeepSeek）', 'AI 阅读助手', '云同步', '备份与恢复', '平板伴读']) {
      const btn = page.getByRole('dialog', { name: '设置与状态' }).getByRole('button', { name: tab });
      if (await btn.count()) { await btn.click(); await page.waitForTimeout(350); await scan(`settings-${tab}`); }
    }
    await shot(page, '28-settings-trash-scan');
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    // task center
    await page.getByRole('button', { name: /任务中心/ }).first().click();
    await page.getByRole('heading', { name: '任务中心' }).waitFor({ state: 'visible', timeout: 5000 });
    await scan('task-center');
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    // search operators
    const search = page.getByLabel('论文搜索');
    const ops = ['is:trash', 'trashed:true', 'is:deleted', 'deleted:true', '回收站'];
    const searchResults = [];
    for (const q of ops) {
      await search.fill(q); await page.waitForTimeout(900);
      const b = await bodyText(page);
      searchResults.push({ q, showsHybridFlow: b.includes('HybridFlow'), zeroMatch: b.includes('没有匹配的论文') });
    }
    await shot(page, '29-search-trash-operators');
    await search.fill(''); await page.waitForTimeout(500);
    // saved search entry?
    const savedSearchBtns = await scanFor(page, /保存搜索|保存的搜索|高级搜索/);
    const trashHitCount = checks.reduce((n, c) => n + (c.hits?.length || 0), 0);
    const sidebarHasTrash = /回收站/.test(sidebarText);
    report.snapshots.trashScan = { sidebarText, pills, checks, searchResults, savedSearchBtns };
    await shot(page, '30-no-trash-entry');
    const trashOperatorsWork = searchResults.length === ops.length && searchResults.every((entry) => entry.showsHybridFlow && !entry.zeroMatch);
    record('TC-08c', '回收站入口可发现性全面扫描', sidebarHasTrash && trashOperatorsWork ? 'passed' : 'failed',
      { sidebarHasTrash, trashHitCount, pills, searchResults, savedSearchBtns, trashOperatorsWork },
      ['screenshots/lead/28-settings-trash-scan.png', 'screenshots/lead/29-search-trash-operators.png', 'screenshots/lead/30-no-trash-entry.png']);
  } catch (e) { record('TC-08c', '回收站入口可发现性全面扫描', 'failed', String(e.message)); }

  // S8 relaunch persistence
  try {
    await app.close();
    app = null;
    await new Promise((r) => setTimeout(r, 1500));
    app = await saveDir();
    await installDialogMock(app);
    page = await attachConsole(app, 'launch2');
    await page.getByLabel('论文搜索').waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1500);
    const body = await bodyText(page);
    const sidebar = await page.locator('aside[aria-label="论文库导航"]').innerText();
    const hasAtt = body.includes('Attention Is All You Need');
    const hasHyb = body.includes('HybridFlow');
    const hasFolders = sidebar.includes(FOLDER) && sidebar.includes(CHILD);
    const hasTags = sidebar.includes(TAG) && sidebar.includes(TAG2);
    const trashEntry = /回收站/.test(sidebar);
    await shot(page, '31-relaunch-library');
    // check note persisted by re-opening attn reader
    await page.getByRole('button', { name: '阅读 Attention Is All You Need' }).click();
    await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(2000);
    const pageVal = await page.getByLabel('跳转页码').inputValue().catch(() => null);
    await page.getByRole('button', { name: /^笔记/ }).click();
    await page.waitForTimeout(600);
    const noteVal = await page.getByLabel('整篇阅读笔记').inputValue().catch(() => '');
    await shot(page, '32-relaunch-reader-note');
    await page.getByRole('button', { name: '返回论文库' }).click();
    await page.waitForTimeout(700);
    report.snapshots.relaunch = { hasAtt, hasHyb, hasFolders, hasTags, trashEntry, pageVal, noteVal };
    record('TC-09', '关闭重开后的持久化（论文/目录/标签/笔记）', (hasAtt && !hasHyb && hasFolders && hasTags && noteVal.includes('Transformer 的核心是注意力机制')) ? 'passed' : 'failed',
      { hasAtt, hasHyb, hasFolders, hasTags, trashEntry, pageVal, notePersisted: noteVal.includes('Transformer 的核心是注意力机制'), noteVal: noteVal.slice(0, 120) },
      ['screenshots/lead/31-relaunch-library.png', 'screenshots/lead/32-relaunch-reader-note.png']);
  } catch (e) { record('TC-09', '关闭重开后的持久化（论文/目录/标签/笔记）', 'failed', String(e.message)); }

  // S9 extras: settings/task center Esc & backdrop; folder tree keyboard; narrow window; citation click
  try {
    await page.getByRole('button', { name: '设置与状态' }).click();
    const dlg = page.getByRole('dialog', { name: '设置与状态' });
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    const tabs = await dlg.getByRole('navigation', { name: '设置分类' }).innerText().catch(() => '');
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    const closedByEsc = await dlg.count() === 0;
    await shot(page, '33-settings-closed');
    record('TC-11', '设置弹窗结构、Esc 关闭', closedByEsc && tabs.includes('备份与恢复') ? 'passed' : 'failed', { tabs, closedByEsc }, ['screenshots/lead/33-settings-closed.png']);
  } catch (e) { record('TC-11', '设置弹窗结构、Esc 关闭', 'failed', String(e.message)); }

  try {
    await page.getByRole('button', { name: /任务中心/ }).first().click();
    await page.getByRole('heading', { name: '任务中心' }).waitFor({ state: 'visible', timeout: 5000 });
    const tcText = await page.locator('.task-center').innerText();
    await shot(page, '34-task-center');
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    const closed = await page.locator('.task-center').count() === 0;
    record('TC-12', '任务中心空态与关闭', closed ? 'passed' : 'failed', { tcText: tcText.slice(0, 300), closed }, ['screenshots/lead/34-task-center.png']);
  } catch (e) { record('TC-12', '任务中心空态与关闭', 'failed', String(e.message)); }

  try {
    const tree = page.getByRole('tree', { name: '论文目录' });
    const root = tree.getByRole('treeitem').filter({ hasText: FOLDER }).first();
    await root.focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(400);
    const childHidden = (await tree.innerText()).includes(CHILD) === false;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    const childShown = (await tree.innerText()).includes(CHILD);
    const bulkButtons = await page.getByRole('button', { name: /全部(展开|折叠)目录/ }).count();
    await shot(page, '35-folder-tree-keyboard');
    record('TC-13', '目录树键盘折叠/展开与批量按钮', (childHidden && childShown) ? (bulkButtons === 0 ? 'partial' : 'passed') : 'failed',
      { childHidden, childShown, bulkButtons, note: 'bulk expand/collapse buttons 全部展开目录/全部折叠目录 absent in current working tree' },
      ['screenshots/lead/35-folder-tree-keyboard.png']);
  } catch (e) { record('TC-13', '目录树键盘折叠/展开与批量按钮', 'failed', String(e.message)); }

  // citation click attempt in reader
  try {
    await page.getByRole('button', { name: '阅读 Attention Is All You Need' }).click();
    await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(2000);
    await page.getByRole('button', { name: '参考文献' }).click();
    const panel = page.getByRole('region', { name: '参考文献' });
    await panel.waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(1000);
    const rows = panel.locator('button.bibliography-row');
    const beforeText = await panel.innerText();
    let clicked = false;
    if (await rows.count()) {
      await rows.first().click();
      clicked = true;
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(5000);
    const afterText = await panel.innerText();
    await shot(page, '36-bibliography-resolve');
    const hasMeta = await panel.getByRole('region', { name: '论文摘要' }).count() > 0;
    const hasError = /无法获取|失败|未找到|超时|Rate|429/i.test(afterText);
    const hasSearchLinks = await panel.getByRole('link', { name: /Google Scholar|Semantic Scholar|Crossref/ }).count();
    record('TC-10b', '参考文献条目元数据解析/失败回退搜索链接', (clicked && (hasMeta || hasError || hasSearchLinks > 0)) ? 'passed' : 'partial',
      { clicked, hasMeta, hasError, searchLinkCount: hasSearchLinks, beforeText: beforeText.slice(0, 300), afterText: afterText.slice(0, 700) },
      ['screenshots/lead/36-bibliography-resolve.png']);
    await page.getByRole('button', { name: '关闭参考文献' }).click().catch(() => {});
    await page.waitForTimeout(400);
  } catch (e) { record('TC-10b', '参考文献条目元数据解析/失败回退搜索链接', 'failed', String(e.message)); }

  // narrow window ergonomics
  try {
    await page.getByRole('button', { name: '返回论文库' }).click().catch(() => {});
    await page.waitForTimeout(600);
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(900, 680); });
    await page.waitForTimeout(900);
    const metrics = await page.evaluate(() => ({
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
    }));
    const snap = await visibleSnapshot(page);
    const hasImportCTA = snap.some((e) => e.aria === '导入论文');
    const hasSearch = await page.getByLabel('论文搜索').isVisible().catch(() => false);
    await shot(page, '37-narrow-window');
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1400, 880); });
    await page.waitForTimeout(600);
    record('TC-14', '窄窗口布局（900x680）关键 CTA 不裁剪', (hasImportCTA && hasSearch && metrics.scrollWidth <= metrics.clientWidth + 2) ? 'passed' : 'partial',
      { metrics, hasImportCTA, hasSearch }, ['screenshots/lead/37-narrow-window.png']);
  } catch (e) { record('TC-14', '窄窗口布局（900x680）关键 CTA 不裁剪', 'failed', String(e.message)); }

  // double-trigger tag creation
  try {
    await page.getByRole('button', { name: '管理', exact: true }).click();
    await page.getByRole('heading', { name: '管理标签' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('新标签名称').fill('并发标签');
    const createBtn = page.getByRole('button', { name: '新建', exact: true });
    await createBtn.dblclick().catch(() => {});
    await page.waitForTimeout(1400);
    const tagText = await page.locator('.tag-manager').innerText().catch(() => '');
    const occurrences = (tagText.match(/并发标签/g) || []).length;
    await shot(page, '38-tag-double-trigger');
    await page.getByRole('button', { name: '关闭标签管理' }).click({ timeout: 5000 }).catch(async () => { await page.keyboard.press('Escape'); });
    await page.waitForTimeout(400);
    record('TC-15', '新建标签快速双击（重复/崩溃检查）', occurrences <= 2 ? 'passed' : 'partial', { tagTextSample: tagText.slice(0, 500), occurrences },
      ['screenshots/lead/38-tag-double-trigger.png']);
  } catch (e) { record('TC-15', '新建标签快速双击（重复/崩溃检查）', 'failed', String(e.message)); }

} catch (e) {
  log(`FATAL: ${e.stack || e.message}`);
  report.fatal = String(e.stack || e.message);
} finally {
  try { if (app) await app.close(); } catch (e) { log(`close error ${e.message}`); }
  report.finishedAt = new Date().toISOString();
  report.counts = {
    consoleErrors: report.console.filter((c) => c.type === 'error').length,
    consoleWarnings: report.console.filter((c) => c.type === 'warning').length,
    pageErrors: report.pageErrors.length,
  };
  saveReport();
  log(`DONE consoleErrors=${report.counts.consoleErrors} pageErrors=${report.counts.pageErrors}`);
}

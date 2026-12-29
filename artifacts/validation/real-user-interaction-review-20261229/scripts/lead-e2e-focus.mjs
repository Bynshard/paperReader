// Focused follow-up for observations from lead-e2e.mjs: short note cell, folder filter row scope,
// destructive confirmations (Delete key / batch bar / row menu), trash scan, citation text click.
import { _electron as electron } from 'file:///home/bynshard/paperReader/app/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/bynshard/paperReader';
const OUT = path.join(ROOT, 'artifacts/validation/real-user-interaction-review-20261229');
const RUN = path.join(OUT, 'run/lead-focus');
const SHOTS = path.join(OUT, 'screenshots/lead-focus');
const LIB = path.join(RUN, 'library');
const PROFILE = path.join(RUN, 'userdata');
const CONFIG = path.join(RUN, 'config');
const APP = path.join(ROOT, 'app');
const ELECTRON = path.join(APP, 'node_modules/electron/dist/electron');
const ATT = path.join(ROOT, 'corpus/raw/attn.pdf');
const HYB = path.join(ROOT, 'corpus/raw/hybridflow.pdf');
fs.mkdirSync(SHOTS, { recursive: true });
for (const d of [LIB, PROFILE, CONFIG]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(CONFIG, { recursive: true });

const report = { startedAt: new Date().toISOString(), steps: [], console: [], pageErrors: [] };
const save = () => fs.writeFileSync(path.join(OUT, 'lead-e2e-focus-report.json'), JSON.stringify(report, null, 2));
const log = (m) => console.log(`[focus ${new Date().toISOString()}] ${m}`);
function record(id, name, status, observed, artifacts = []) { report.steps.push({ id, name, status, observed, artifacts }); save(); log(`${id} ${status} ${JSON.stringify(observed).slice(0, 400)}`); }
async function shot(page, name) { const f = path.join(SHOTS, `${name}.png`); await page.screenshot({ path: f }).catch(() => {}); return f; }
const bodyText = (page) => page.evaluate(() => document.body.innerText);
async function launch() { return await electron.launch({
  executablePath: ELECTRON, args: ['--no-sandbox', '--disable-gpu', `--user-data-dir=${PROFILE}`, APP], cwd: APP,
  env: { ...process.env, DISPLAY: ':188', LD_LIBRARY_PATH: `${process.env.HOME}/.local/lib`, MOONLIGHT_LIBRARY: LIB, MOONLIGHT_USER_DATA: PROFILE, XDG_CONFIG_HOME: CONFIG }, timeout: 60000,
}); }
async function mockDialog(app) {
  await app.evaluate(({ dialog }) => {
    globalThis.__nextOpenFilePath = null;
    dialog.showOpenDialog = async () => globalThis.__nextOpenFilePath ? { canceled: false, filePaths: [globalThis.__nextOpenFilePath] } : { canceled: true, filePaths: [] };
  });
}
async function importPdf(app, page, file, titleRe) {
  await app.evaluate((_e, p) => { globalThis.__nextOpenFilePath = p; }, file);
  await page.getByRole('button', { name: '导入论文' }).click();
  await page.getByRole('button', { name: '导入本地 PDF' }).click();
  await page.getByText(titleRe).first().waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('button[aria-label="导入论文"]'); return b && !b.disabled; }, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(500);
}
async function focusInfo(page) { return await page.evaluate(() => { const el = document.activeElement; return el ? { tag: el.tagName, text: (el.innerText || el.textContent || '').trim().slice(0, 60) } : null; }); }

let app = null;
try {
  app = await launch();
  await mockDialog(app);
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') report.console.push({ type: m.type(), text: m.text().slice(0, 400) }); });
  page.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 600)));
  await page.getByLabel('论文搜索').waitFor({ state: 'visible', timeout: 60000 });
  await importPdf(app, page, ATT, /Attention Is All You Need/);
  await importPdf(app, page, HYB, /HybridFlow/);

  // 1) short note inspection + edit
  try {
    const row = page.getByRole('row').filter({ hasText: 'HybridFlow' });
    const rowInfo = await row.evaluate((el) => ({
      text: el.innerText,
      buttons: Array.from(el.querySelectorAll('button')).map((b) => ({ text: (b.innerText || '').trim(), aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), visible: b.getClientRects().length > 0 })),
      cells: Array.from(el.querySelectorAll('[role="cell"], td')).map((c) => ({ text: (c.innerText || '').trim().slice(0, 40), box: (() => { const r = c.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })() })),
    }));
    let clicked = false, clickError = '';
    try {
      const btn = row.getByRole('button', { name: /添加速记/ });
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.click({ timeout: 5000 });
      clicked = true;
    } catch (e) { clickError = String(e.message).slice(0, 300); }
    let saved = false, searchFound = false, noteVal = '';
    if (clicked) {
      const input = page.getByLabel(/^一句话速记 /);
      await input.waitFor({ state: 'visible', timeout: 5000 });
      await input.fill('TC速记：注意力机制 & 并行训练 🚀');
      await page.getByRole('button', { name: '保存速记' }).click();
      await page.waitForTimeout(1000);
      const rowText = await row.innerText();
      saved = rowText.includes('TC速记');
      await page.getByLabel('论文搜索').fill('TC速记');
      await page.waitForTimeout(1000);
      searchFound = (await bodyText(page)).includes('HybridFlow');
      await page.getByLabel('论文搜索').fill('');
      await page.waitForTimeout(500);
    }
    await shot(page, '01-short-note');
    record('F-01', '一句话速记内联编辑与搜索', (saved && searchFound) ? 'passed' : 'failed', { rowInfo, clicked, clickError, saved, searchFound, noteVal }, ['screenshots/lead-focus/01-short-note.png']);
  } catch (e) { record('F-01', '一句话速记内联编辑与搜索', 'failed', String(e.message)); }

  // 2) folder filter row scope
  try {
    await page.getByRole('button', { name: '新建 / 管理' }).click();
    await page.getByRole('heading', { name: '管理论文目录' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('目录名称').fill('TC目录A');
    await page.getByRole('button', { name: '新建目录' }).click();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: '关闭目录管理' }).click();
    await page.waitForTimeout(500);
    const hybCb = page.getByLabel(/选择论文 HybridFlow/);
    if (!(await hybCb.isChecked())) await hybCb.check();
    const bar = page.getByRole('toolbar', { name: '批量操作' });
    await bar.waitFor({ state: 'visible', timeout: 5000 });
    await bar.getByRole('button', { name: '分类 / 标签', exact: true }).click();
    await page.getByRole('heading', { name: '分类与标签' }).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByLabel('添加到目录').selectOption({ label: 'TC目录A' });
    await page.getByRole('button', { name: '保存分类与标签' }).click();
    await page.waitForTimeout(900);
    await page.getByTitle('TC目录A（包含子目录论文）').click();
    await page.waitForTimeout(900);
    const hybRows = await page.getByRole('row').filter({ hasText: 'HybridFlow' }).count();
    const attRows = await page.getByRole('row').filter({ hasText: 'Attention Is All You Need' }).count();
    const searchValue = await page.getByLabel('论文搜索').inputValue();
    const folderTitle = await page.getByLabel('论文搜索').isVisible();
    await shot(page, '02-folder-filter');
    await page.getByRole('button', { name: /全部论文/ }).click();
    await page.waitForTimeout(600);
    record('F-02', '父目录筛选行范围', (hybRows === 1 && attRows === 0) ? 'passed' : 'failed', { hybRows, attRows, searchValue, folderVisible: folderTitle }, ['screenshots/lead-focus/02-folder-filter.png']);
  } catch (e) { record('F-02', '父目录筛选行范围', 'failed', String(e.message)); }

  // 3) citation text click attempt (visible text layer)
  try {
    await page.getByRole('button', { name: '阅读 Attention Is All You Need' }).click();
    await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(2000);
    // The real attn.pdf contains an inline [5] citation on page 2 and the
    // matching bibliography row on page 11. Navigate through the user-visible
    // page control, then click the actual rendered numeric glyph. PDF.js may
    // split the bracket, number and closing bracket into separate spans, so a
    // literal getByText('[5]') lookup is not a valid interaction assertion.
    const pageInput = page.getByLabel('跳转页码');
    await pageInput.fill('2');
    await pageInput.press('Enter');
    await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '2', null, { timeout: 5000 });
    await page.waitForTimeout(1800);
    const citationBox = await page.locator('.page-holder .textLayer span').evaluateAll((spans) => spans.map((span) => {
      const text = (span.textContent || '').trim();
      const rect = span.getBoundingClientRect();
      const holderText = span.closest('.page-holder')?.textContent || '';
      return { text, holderText, box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }).find((entry) => entry.text === '5' && entry.holderText.includes('transduction problems')
      && entry.box.width > 0 && entry.box.height > 0 && entry.box.y > 0 && entry.box.y < window.innerHeight) ?? null);
    if (!citationBox) throw new Error('真实 attn.pdf 的正文 [5] 可见数字 glyph 未找到');
    await page.mouse.click(citationBox.box.x + citationBox.box.width / 2, citationBox.box.y + citationBox.box.height / 2);
    await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '11', null, { timeout: 15000 });
    const panel = page.getByRole('region', { name: '参考文献' });
    const panelVisible = await panel.isVisible().catch(() => false);
    const panelText = panelVisible ? await panel.innerText() : '';
    const bibliographyRowCount = panelVisible ? await panel.locator('button.bibliography-row').count() : 0;
    const activeRows = panelVisible ? panel.locator('li[aria-current="true"]') : null;
    const activeRowText = activeRows ? (await activeRows.allTextContents()).join(' ').replace(/\s+/g, ' ').trim() : '';
    const activeCorrect = /\[5\].*Kyunghyun Cho.*Learning phrase representations/i.test(activeRowText);
    const emptyState = /当前 PDF 未识别到参考文献列表|未找到完整参考文献条目/.test(panelText);
    const previewCount = await page.getByText(/位置预览/).count();
    await shot(page, '03-citation-text-click');
    record('F-03', '点击真实 attn.pdf 文内引用 [5] 并激活正确条目', panelVisible && bibliographyRowCount > 0 && activeCorrect && !emptyState && previewCount === 0 ? 'passed' : 'failed',
      { citationBox, destinationPage: await pageInput.inputValue(), panelVisible, bibliographyRowCount, activeCorrect, activeRowText: activeRowText.slice(0, 500), emptyState, previewCount, panelText: panelText.slice(0, 700) }, ['screenshots/lead-focus/03-citation-text-click.png']);
    if (panelVisible) await page.getByRole('button', { name: '关闭参考文献' }).click().catch(() => {});
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: '返回论文库' }).click().catch(() => {});
    await page.waitForTimeout(700);
  } catch (e) { record('F-03', '点击 PDF 文内引用可见文本 [5]', 'failed', String(e.message)); }

  // 4) destructive confirmation checks + trash visibility
  try {
    // Delete key path (PaperTable) -> expect in-app confirm
    const hybCb = page.getByLabel(/选择论文 HybridFlow/);
    if (!(await hybCb.isChecked())) await hybCb.check();
    await page.waitForTimeout(300);
    const table = page.getByRole('table', { name: '论文增强列表' });
    await table.focus();
    await page.keyboard.press('Delete');
    const alert = page.getByRole('alertdialog');
    const deleteKeyAlert = await alert.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
    let deleteKeyFocus = null, deleteKeyTitle = null;
    if (deleteKeyAlert) {
      deleteKeyTitle = await alert.locator('h2').innerText().catch(() => '');
      deleteKeyFocus = await focusInfo(page);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
    const stillAfterEsc = await page.getByRole('row').filter({ hasText: 'HybridFlow' }).count();
    await shot(page, '04-delete-key');
    record('F-04a', '键盘 Delete 删除确认与焦点', deleteKeyAlert && deleteKeyFocus?.text === '取消' && stillAfterEsc === 1 ? 'passed' : (deleteKeyAlert ? 'partial' : 'failed'),
      { deleteKeyAlert, deleteKeyFocus, deleteKeyTitle, stillAfterEsc }, ['screenshots/lead-focus/04-delete-key.png']);

    // Batch bar trash -> observe confirmation presence
    const bar = page.getByRole('toolbar', { name: '批量操作' });
    await bar.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
    await bar.getByRole('button', { name: /移到回收站/ }).click();
    await page.waitForTimeout(500);
    const batchDialog = page.getByRole('alertdialog');
    const batchAlert = await batchDialog.count();
    if (batchAlert > 0) {
      await batchDialog.getByRole('button', { name: '移到回收站', exact: true }).click();
      await page.waitForTimeout(700);
    }
    const afterBatchToast = (await bodyText(page)).match(/已移入回收站[^\n]*/)?.[0] || null;
    await shot(page, '05-batch-trash.png');
    record('F-04b', '批量栏「移到回收站」是否确认', batchAlert > 0 ? 'passed' : 'failed',
      { alertDialogShown: batchAlert > 0, toast: afterBatchToast, note: 'no confirm observed; paper disappeared immediately' }, ['screenshots/lead-focus/05-batch-trash.png']);
    await page.waitForTimeout(3400);

    // Row menu trash on attn -> observe confirmation presence
    await page.getByRole('button', { name: '更多操作 Attention Is All You Need' }).click();
    await page.waitForTimeout(400);
    const menu = page.getByRole('dialog', { name: '论文操作' });
    await menu.waitFor({ state: 'visible', timeout: 4000 });
    await menu.getByRole('button', { name: '移到回收站', exact: true }).click();
    await page.waitForTimeout(500);
    const rowAlert = await page.getByRole('alertdialog').count();
    const rowToast = (await bodyText(page)).match(/已移到回收站[^\n]*/)?.[0] || null;
    await shot(page, '06-row-trash');
    await page.waitForTimeout(3400);
    const body = await bodyText(page);
    const sidebar = await page.locator('aside[aria-label="论文库导航"]').innerText();
    const scanButtons = await page.evaluate(() => Array.from(document.querySelectorAll('button,a,[role="button"]')).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((el) => `${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`).filter((t) => /回收站|trash|撤销|恢复/i.test(t)));
    const zeroRows = await page.getByRole('row').filter({ hasText: 'Attention Is All You Need' }).count();
    record('F-04c', '行菜单「移到回收站」是否确认 + 回收站入口', (rowAlert > 0 && scanButtons.length > 0) ? 'passed' : 'failed',
      { alertDialogShown: rowAlert > 0, toast: rowToast, sidebarHasTrash: /回收站/.test(sidebar), scanButtons, remainingAttRows: zeroRows, bodyTail: body.slice(-400) },
      ['screenshots/lead-focus/06-row-trash.png']);
  } catch (e) { record('F-04c', '删除确认与回收站入口', 'failed', String(e.message)); }

  // 5) after both deletions, verify empty library and no trash entry
  try {
    const body = await bodyText(page);
    const snap = await page.evaluate(() => Array.from(document.querySelectorAll('button,a,[role="button"]')).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((el) => `${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`).filter((t) => /回收站|trash|恢复/i.test(t)));
    await shot(page, '07-empty-after-delete');
    record('F-05', '删除全部论文后空态无回收站恢复入口', snap.length === 0 ? 'failed' : 'passed', { trashUiAffordances: snap, onboardingShown: body.includes('欢迎使用 Moonlight') }, ['screenshots/lead-focus/07-empty-after-delete.png']);
  } catch (e) { record('F-05', '删除全部论文后空态无回收站恢复入口', 'failed', String(e.message)); }
} catch (e) {
  log(`FATAL ${e.stack || e.message}`); report.fatal = String(e.stack || e.message);
} finally {
  try { if (app) await app.close(); } catch {}
  report.finishedAt = new Date().toISOString();
  report.counts = { consoleErrors: report.console.filter((c) => c.type === 'error').length, pageErrors: report.pageErrors.length };
  save();
  log('DONE');
}

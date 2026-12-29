// Focused real-user E2E for native Figure and Section PDF destinations.
import { _electron as electron } from 'file:///home/bynshard/paperReader/app/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/bynshard/paperReader';
const OUT = path.join(ROOT, 'artifacts/validation/real-user-interaction-review-20261229');
const RUN = path.join(OUT, 'run/internal-destinations');
const LIB = path.join(RUN, 'library');
const PROFILE = path.join(RUN, 'userdata');
const CONFIG = path.join(RUN, 'config');
const APP = path.join(ROOT, 'app');
const FIXTURE = path.join(OUT, 'fixtures/internal-destinations.pdf');
const ELECTRON = path.join(APP, 'node_modules/electron/dist/electron');
const report = { startedAt: new Date().toISOString(), steps: [], console: [], pageErrors: [] };
const reportPath = path.join(OUT, 'lead-e2e-internal-destinations-report.json');
const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
const record = (id, name, status, observed, artifacts = []) => {
  report.steps.push({ id, name, status, observed, artifacts });
  save();
  console.log(`[internal-destinations] ${id} ${status} ${JSON.stringify(observed).slice(0, 700)}`);
};
const clickVisibleText = async (page, text) => {
  const locator = page.getByText(text, { exact: true }).first();
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  const box = await locator.boundingBox();
  if (!box) throw new Error(`visible text has no box: ${text}`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};
const pageNumber = (page) => page.getByLabel('跳转页码').inputValue();

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
for (const directory of [LIB, PROFILE, CONFIG]) fs.rmSync(directory, { recursive: true, force: true });
for (const directory of [LIB, PROFILE, CONFIG]) fs.mkdirSync(directory, { recursive: true });

let app = null;
try {
  app = await electron.launch({
    executablePath: ELECTRON,
    args: ['--no-sandbox', '--disable-gpu', `--user-data-dir=${PROFILE}`, APP],
    cwd: APP,
    env: { ...process.env, DISPLAY: ':188', LD_LIBRARY_PATH: `${process.env.HOME}/.local/lib`, MOONLIGHT_LIBRARY: LIB, MOONLIGHT_USER_DATA: PROFILE, XDG_CONFIG_HOME: CONFIG },
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') report.console.push({ type: message.type(), text: message.text().slice(0, 500) }); });
  page.on('pageerror', (error) => report.pageErrors.push(String(error).slice(0, 800)));
  await page.getByLabel('论文搜索').waitFor({ state: 'visible', timeout: 60000 });
  await app.evaluate(({ dialog }) => {
    globalThis.__nextOpenFilePath = null;
    dialog.showOpenDialog = async () => globalThis.__nextOpenFilePath ? { canceled: false, filePaths: [globalThis.__nextOpenFilePath] } : { canceled: true, filePaths: [] };
  });
  await app.evaluate((_electron, file) => { globalThis.__nextOpenFilePath = file; }, FIXTURE);
  await page.getByRole('button', { name: '导入论文' }).click();
  await page.getByRole('button', { name: '导入本地 PDF' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Internal destination navigation fixture' }).first();
  await row.waitFor({ state: 'visible', timeout: 60000 });
  await row.getByRole('button', { name: /^阅读 / }).click();
  await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 20000 });
  const pageInput = page.getByLabel('跳转页码');
  await page.getByText('Figure 1', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });

  await clickVisibleText(page, 'Figure 1');
  await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '2', null, { timeout: 15000 });
  const figurePreviewCount = await page.getByText(/位置预览/).count();
  record('IMG-01', '图片内部链接直接跳到图页', (await pageNumber(page)) === '2' && figurePreviewCount === 0 ? 'passed' : 'failed', { page: await pageNumber(page), previewCount: figurePreviewCount }, ['screenshots/lead-internal-destinations/figure-direct-jump.png']);
  await page.screenshot({ path: path.join(OUT, 'screenshots/lead-internal-destinations/figure-direct-jump.png') }).catch(() => {});

  await pageInput.fill('1');
  await pageInput.press('Enter');
  await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '1', null, { timeout: 10000 });
  await page.waitForTimeout(600);
  await clickVisibleText(page, 'Section 2');
  await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '3', null, { timeout: 15000 });
  const sectionPreviewCount = await page.getByText(/位置预览/).count();
  record('SEC-01', '章节内部链接直接跳到章节页', (await pageNumber(page)) === '3' && sectionPreviewCount === 0 ? 'passed' : 'failed', { page: await pageNumber(page), previewCount: sectionPreviewCount }, ['screenshots/lead-internal-destinations/section-direct-jump.png']);
  await page.screenshot({ path: path.join(OUT, 'screenshots/lead-internal-destinations/section-direct-jump.png') }).catch(() => {});
} catch (error) {
  report.fatal = String(error?.stack || error);
  console.error(`[internal-destinations] FATAL ${report.fatal}`);
} finally {
  try { if (app) await app.close(); } catch {}
  report.finishedAt = new Date().toISOString();
  report.counts = { consoleErrors: report.console.filter((entry) => entry.type === 'error').length, consoleWarnings: report.console.filter((entry) => entry.type === 'warning').length, pageErrors: report.pageErrors.length };
  save();
}

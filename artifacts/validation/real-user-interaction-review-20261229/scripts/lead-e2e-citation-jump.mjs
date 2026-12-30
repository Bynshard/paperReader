// Focused real-user E2E for author–year citation navigation.
import { _electron as electron } from 'file:///home/bynshard/paperReader/app/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/bynshard/paperReader';
const OUT = path.join(ROOT, 'artifacts/validation/real-user-interaction-review-20261229');
const RUN = path.join(OUT, 'run/citation-jump');
const LIB = path.join(RUN, 'library');
const PROFILE = path.join(RUN, 'userdata');
const CONFIG = path.join(RUN, 'config');
const APP = path.join(ROOT, 'app');
const FIXTURE = path.join(OUT, 'fixtures/author-year-citation.pdf');
const ELECTRON = path.join(APP, 'node_modules/electron/dist/electron');
const report = { startedAt: new Date().toISOString(), steps: [], console: [], pageErrors: [] };
const reportPath = path.join(OUT, 'lead-e2e-citation-jump-report.json');
const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
const log = (message) => console.log(`[citation-jump ${new Date().toISOString()}] ${message}`);
const record = (id, name, status, observed, artifacts = []) => {
  report.steps.push({ id, name, status, observed, artifacts });
  save();
  log(`${id} ${status} ${JSON.stringify(observed).slice(0, 700)}`);
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
for (const directory of [LIB, PROFILE, CONFIG]) fs.rmSync(directory, { recursive: true, force: true });
for (const directory of [LIB, PROFILE, CONFIG]) fs.mkdirSync(directory, { recursive: true });

let app = null;
try {
  app = await electron.launch({
    executablePath: ELECTRON,
    args: ['--no-sandbox', '--disable-gpu', `--user-data-dir=${PROFILE}`, APP],
    cwd: APP,
    env: {
      ...process.env,
      DISPLAY: ':188',
      LD_LIBRARY_PATH: `${process.env.HOME}/.local/lib`,
      MOONLIGHT_LIBRARY: LIB,
      MOONLIGHT_USER_DATA: PROFILE,
      XDG_CONFIG_HOME: CONFIG,
    },
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') report.console.push({ type: message.type(), text: message.text().slice(0, 500) });
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error).slice(0, 800)));
  await page.getByLabel('论文搜索').waitFor({ state: 'visible', timeout: 60000 });
  await app.evaluate(({ dialog }) => {
    globalThis.__nextOpenFilePath = null;
    dialog.showOpenDialog = async () => globalThis.__nextOpenFilePath
      ? { canceled: false, filePaths: [globalThis.__nextOpenFilePath] }
      : { canceled: true, filePaths: [] };
  });
  await app.evaluate((_electron, file) => { globalThis.__nextOpenFilePath = file; }, FIXTURE);
  await page.getByRole('button', { name: '导入论文' }).click();
  await page.getByRole('button', { name: '导入本地 PDF' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Proceedings of the Stable Fixture Symposium' }).first();
  await row.waitFor({ state: 'visible', timeout: 60000 });
  await row.getByRole('button', { name: /^阅读 / }).click();
  await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 20000 });
  await page.getByText('Prior work (Wang et al., 2019)', { exact: false }).first().waitFor({ state: 'visible', timeout: 20000 });
  const citation = page.getByText('Prior work (Wang et al., 2019)', { exact: false }).first();
  const box = await citation.boundingBox();
  if (!box) throw new Error('正文作者-年份引用没有可点击的可见文本框');
  await page.mouse.click(box.x + Math.min(box.width - 4, Math.max(4, box.width * 0.5)), box.y + box.height / 2);
  const pageInput = page.getByLabel('跳转页码');
  await page.waitForFunction(() => document.querySelector('input[aria-label="跳转页码"]')?.value === '1', null, { timeout: 15000 });
  await page.getByRole('region', { name: '参考文献' }).waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(1000);
  const panel = page.getByRole('region', { name: '参考文献' });
  const active = panel.getByRole('listitem').filter({ hasText: 'Wang, Y., Li, X., and Chen, Z. 2019.' });
  const activeState = await active.getAttribute('aria-current');
  const previewHeading = page.getByRole('heading', { name: /位置预览/ });
  const previewCount = await previewHeading.count();
  const panelText = await panel.innerText();
  record('F-03a', '正文作者-年份引用跳转到参考文献原文',
    (await pageInput.inputValue()) === '1' && activeState === 'true' && previewCount === 0 ? 'passed' : 'failed',
    {
      page: await pageInput.inputValue(),
      citationText: await citation.innerText(),
      activeState,
      previewCount,
      panelHasReference: panelText.includes('Wang, Y., Li, X., and Chen, Z. 2019.'),
      panelRows: await panel.getByRole('listitem').count(),
    },
    ['screenshots/lead-citation-jump/author-year-jump.png']);
  await page.screenshot({ path: path.join(OUT, 'screenshots/lead-citation-jump/author-year-jump.png') }).catch(() => {});
} catch (error) {
  report.fatal = String(error?.stack || error);
  log(`FATAL ${report.fatal}`);
} finally {
  try { if (app) await app.close(); } catch {}
  report.finishedAt = new Date().toISOString();
  report.counts = {
    consoleErrors: report.console.filter((entry) => entry.type === 'error').length,
    consoleWarnings: report.console.filter((entry) => entry.type === 'warning').length,
    pageErrors: report.pageErrors.length,
  };
  save();
}

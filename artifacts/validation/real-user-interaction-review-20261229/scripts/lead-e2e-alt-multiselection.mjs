// Real Electron E2E for Zotero-style Alt multi-segment text selection.
// The selections are made with visible mouse drags over the rendered PDF text
// layer. No React state or browser Range is injected by the test.
import { _electron as electron } from 'file:///home/bynshard/paperReader/app/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const ROOT = '/home/bynshard/paperReader';
const OUT = path.join(ROOT, 'artifacts/validation/real-user-interaction-review-20261229');
const RUN = path.join(OUT, 'run/alt-multiselection');
const LIB = path.join(RUN, 'library');
const PROFILE = path.join(RUN, 'userdata');
const CONFIG = path.join(RUN, 'config');
const APP = path.join(ROOT, 'app');
const FIXTURE = path.join(OUT, 'fixtures/numeric-citation.pdf');
const ELECTRON = path.join(APP, 'node_modules/electron/dist/electron');
const report = { startedAt: new Date().toISOString(), steps: [], console: [], pageErrors: [] };
const reportPath = path.join(OUT, 'lead-e2e-alt-multiselection-report.json');
const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
const record = (id, name, status, observed, artifacts = []) => {
  report.steps.push({ id, name, status, observed, artifacts });
  save();
  console.log(`[alt-multiselection] ${id} ${status} ${JSON.stringify(observed).slice(0, 900)}`);
};

for (const directory of [LIB, PROFILE, CONFIG]) fs.rmSync(directory, { recursive: true, force: true });
for (const directory of [LIB, PROFILE, CONFIG]) fs.mkdirSync(directory, { recursive: true });

const model = http.createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const content = /翻译|translate/i.test(body) ? 'ALT_TRANSLATION_OK' : 'ALT_EXPLAIN_OK';
  if (/text\/event-stream/i.test(request.headers.accept || '')) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  } else {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
  }
});
await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));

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
      MOONLIGHT_UPSTREAM: `http://127.0.0.1:${model.address().port}/v1`,
      MOONLIGHT_UPSTREAM_KEY: 'alt-multiselection-e2e',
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
  const row = page.getByRole('row').filter({ hasText: 'Numeric citation navigation fixture' }).first();
  await row.waitFor({ state: 'visible', timeout: 60000 });
  await row.getByRole('button', { name: /^阅读 / }).click();
  await page.getByRole('button', { name: '返回论文库' }).waitFor({ state: 'visible', timeout: 20000 });
  await page.getByText('Prior work', { exact: false }).first().waitFor({ state: 'visible', timeout: 20000 });

  const toolbarToggle = page.getByRole('button', { name: '选区工具栏', exact: true });
  if (await toolbarToggle.getAttribute('aria-pressed') !== 'true') await toolbarToggle.click();
  const autoTranslate = page.getByRole('button', { name: '划词即译', exact: true });
  if (await autoTranslate.getAttribute('aria-pressed') === 'true') await autoTranslate.click();

  const textBox = async (text) => {
    const locator = page.locator('.pane-source .textLayer span').filter({ hasText: text }).first();
    await locator.waitFor({ state: 'visible', timeout: 15000 });
    const box = await locator.boundingBox();
    if (!box) throw new Error(`visible text has no box: ${text}`);
    return box;
  };
  const dragText = async (text, alt = false) => {
    const box = await textBox(text);
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    if (alt) await page.waitForTimeout(450);
  };
  const selectTwoSegments = async () => {
    await dragText('Prior work');
    await page.locator('.selection-toolbar').waitFor({ state: 'visible', timeout: 15000 });
    await dragText('The numeric citation is a native internal PDF link.', true);
    await page.keyboard.up('Alt');
    await page.getByRole('group', { name: '合并选段操作' }).waitFor({ state: 'visible', timeout: 15000 });
  };

  await selectTwoSegments();
  const areaMarqueeCount = await page.locator('.area-marquee').count();
  await page.getByRole('button', { name: '复制合并选段', exact: true }).click();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  record('ALT-01', 'Alt 追加第二个文本片段且不触发框选', copied.includes('Prior work') && copied.includes('The numeric citation') && areaMarqueeCount === 0 ? 'passed' : 'failed', {
    copied,
    areaMarqueeCount,
  }, ['screenshots/lead-alt-multiselection/01-alt-append.png']);
  await page.screenshot({ path: path.join(OUT, 'screenshots/lead-alt-multiselection/01-alt-append.png') }).catch(() => {});

  await page.getByRole('button', { name: '翻译合并选段', exact: true }).click();
  await page.getByRole('region', { name: '选段翻译' }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByText('ALT_TRANSLATION_OK', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
  record('ALT-02', '合并选段翻译', 'passed', { translated: true, source: await page.getByRole('region', { name: '选段翻译' }).innerText() });
  await page.getByRole('button', { name: '关闭选段翻译', exact: true }).click();

  await selectTwoSegments();
  await page.locator('.selection-toolbar').getByRole('button', { name: /解释/ }).click();
  const explanation = page.getByRole('dialog', { name: '就地释义' });
  await explanation.getByText('ALT_EXPLAIN_OK', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
  record('ALT-03', '合并选段解释', 'passed', { explained: true });
  await explanation.getByRole('button', { name: '关闭浮窗', exact: true }).click();

  await selectTwoSegments();
  await page.locator('.selection-toolbar').getByRole('button', { name: '写批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容', exact: true }).fill('Alt 多片段批注');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.highlight').length > 0, null, { timeout: 20000 });
  record('ALT-04', '合并选段保存批注', 'passed', { highlightCount: await page.locator('.highlight').count() });
  await page.screenshot({ path: path.join(OUT, 'screenshots/lead-alt-multiselection/04-annotation.png') }).catch(() => {});
} catch (error) {
  report.fatal = String(error?.stack || error);
  console.error(`[alt-multiselection] FATAL ${report.fatal}`);
} finally {
  try { if (app) await app.close(); } catch {}
  try { model.close(); } catch {}
  report.finishedAt = new Date().toISOString();
  report.counts = {
    consoleErrors: report.console.filter((entry) => entry.type === 'error').length,
    consoleWarnings: report.console.filter((entry) => entry.type === 'warning').length,
    pageErrors: report.pageErrors.length,
  };
  save();
}

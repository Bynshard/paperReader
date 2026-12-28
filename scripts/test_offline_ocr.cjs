#!/usr/bin/env node
/**
 * Verify vendored OCR assets and actually recognise the synthetic scanned PDF
 * using local Tesseract WASM/language files only. No network or model call.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createWorker } = require('../app/node_modules/tesseract.js');

const root = path.resolve(__dirname, '..');
const reportPath = process.argv[2] || path.join(root, 'artifacts/validation/offline-ocr.json');
const assets = ['worker.min.js', 'eng.traineddata.gz', 'chi_sim.traineddata.gz', 'tesseract-core-lstm.wasm'];
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

(async () => {
  const report = {
    scope: 'Vendored browser OCR assets plus real local Tesseract WASM recognition of samples/generated/scanned-page.pdf; no network, no remote model',
    assets: {},
    checks: [],
    limitations: [
      'Synthetic English scanned page only; Chinese OCR accuracy, tables/formulas and real publisher scans are not assessed.',
      'Node worker loads WASM through tesseract.js-core while browser uses the verified dist/ocr assets; both language files and the same vendored asset set are checked.',
    ],
    completed: false,
  };
  const record = (name, status, detail = {}) => report.checks.push({ name, status, ...detail });
  try {
    for (const directory of ['app/public/ocr', 'app/dist/ocr']) {
      const entries = {};
      for (const name of assets) {
        const file = path.join(root, directory, name);
        if (!fs.existsSync(file)) throw new Error(`Missing offline OCR asset ${directory}/${name}`);
        entries[name] = { bytes: fs.statSync(file).size, sha256: sha256(file) };
      }
      report.assets[directory] = entries;
    }
    // The browser asset set must be byte-identical in source public/ and the
    // production dist/ that is packaged.
    for (const name of assets) {
      const a = report.assets['app/public/ocr'][name].sha256;
      const b = report.assets['app/dist/ocr'][name].sha256;
      if (a !== b) throw new Error(`OCR asset differs between public and dist: ${name}`);
    }
    record('vendored_assets_present_and_identical', 'pass', { count: assets.length });

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'moonlight-ocr-'));
    const image = path.join(temp, 'scanned-page.png');
    const render = spawnSync(path.join(root, '.venv/bin/python'), ['-c', `import pymupdf,sys\np=pymupdf.open(sys.argv[1])[0]\np.get_pixmap(dpi=150).save(sys.argv[2])`, path.join(root, 'samples/generated/scanned-page.pdf'), image], { encoding: 'utf8' });
    if (render.status !== 0) throw new Error(`render scanned fixture failed: ${render.stderr}`);

    const worker = await createWorker(['eng', 'chi_sim'], 1, {
      corePath: path.join(root, 'app/node_modules/tesseract.js-core'),
      langPath: path.join(root, 'app/public/ocr'),
      cacheMethod: 'none',
      gzip: true,
    });
    let result;
    try {
      result = await worker.recognize(image);
    } finally {
      await worker.terminate();
      fs.rmSync(temp, { recursive: true, force: true });
    }
    const text = String(result?.data?.text || '').replace(/\s+/g, ' ').trim();
    const confidence = Number(result?.data?.confidence || 0);
    if (!/Layout-preserving translation/i.test(text) || !/figures, captions/i.test(text)) {
      throw new Error(`OCR output missing fixture text: ${text.slice(0, 300)}`);
    }
    if (confidence < 60) throw new Error(`OCR confidence too low: ${confidence}`);
    record('local_tesseract_recognizes_scanned_fixture', 'pass', { confidence, text_sha256: crypto.createHash('sha256').update(text).digest('hex'), characters: text.length });
    report.completed = report.checks.every((check) => check.status === 'pass');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.completed ? 0 : 1;
  } catch (error) {
    record('offline_ocr', 'fail', { error: String(error && error.stack ? error.stack : error) });
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    console.error(error);
    process.exitCode = 1;
  }
})();

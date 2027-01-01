const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTranslationSettings } = require('../electron/translation-settings.cjs');
const { createSyncSettings } = require('../electron/sync-settings.cjs');
const { createLanService } = require('../electron/lan-service.cjs');
const { createBrowserConnector } = require('../electron/browser-connector.cjs');
const {
  stripBundleSecrets,
  serializeBundle,
  parseBundle,
  createConfigTransfer,
} = require('../electron/config-transfer.cjs');

const safeStorage = {
  getSelectedStorageBackend: () => 'gnome_libsecret',
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from('enc:' + Buffer.from(text).toString('base64')),
  decryptString: (bytes) => Buffer.from(bytes.toString().slice(4), 'base64').toString(),
};

async function tempDir(t, prefix) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function makeCall(glossaryStore) {
  const calls = [];
  return {
    calls,
    glossaryStore,
    call: async (method, params = {}) => {
      calls.push({ method, params });
      if (method === 'get_glossary') return { terms: glossaryStore.terms };
      if (method === 'set_glossary') {
        glossaryStore.terms = params.terms;
        return { ok: true };
      }
      if (method === 'reload_gateway') return { ok: true };
      if (method === 'sync_configure') return { ok: true };
      return { ok: true };
    },
  };
}

async function createStores(t, root, call, aiInitial = { provider: 'api', model: '', chat_model: '' }) {
  const userDir = path.join(root, 'user');
  await fs.mkdir(userDir, { recursive: true });
  const translationSettings = createTranslationSettings({
    file: path.join(userDir, 'translation-credentials.json'),
    safeStorage,
    env: {},
    call,
  });
  await translationSettings.load();
  const syncSettings = createSyncSettings({
    file: path.join(userDir, 'sync-credentials.json'),
    safeStorage,
    call,
  });
  await syncSettings.load();
  let ai = { ...aiInitial };
  const aiService = {
    preferences: () => ({ ...ai }),
    configure: async (prefs) => {
      if (!['api', 'codex'].includes(prefs?.provider) || typeof prefs.model !== 'string') {
        throw new Error('无效的 AI 设置');
      }
      ai = { provider: prefs.provider, model: prefs.model, chat_model: prefs.chat_model || '' };
      return { ...ai };
    },
  };
  const lanService = createLanService({ file: path.join(userDir, 'lan-service.json') });
  await lanService.load();
  const browserConnector = createBrowserConnector({
    file: path.join(userDir, 'browser-connector.json'),
    port: 0,
    call,
  });
  await browserConnector.load();
  t.after(() => browserConnector.stop().catch(() => {}));
  return { userDir, translationSettings, syncSettings, aiService, lanService, browserConnector };
}

test('encrypted export/import round-trip carries all sections without leaking secrets', async (t) => {
  const root = await tempDir(t, 'moonlight-config-transfer-');
  const babeldocPath = path.join(root, 'babeldoc-bin');
  await fs.writeFile(babeldocPath, '#!/bin/sh\n', { mode: 0o755 });
  const sourceGlossary = {
    terms: [{ source: 'attention', target: '注意力', domain: 'ML', enabled: true }],
  };
  const sourceCall = makeCall(sourceGlossary);
  const src = await createStores(t, path.join(root, 'src'), sourceCall.call, {
    provider: 'api',
    model: 'source-chat-model',
    chat_model: 'source-chat-only',
  });

  await src.translationSettings.save({
    provider_preset: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    api_key: 'DEEPSEEK_PROFILE_SECRET',
    babeldoc: '',
    qps: 6,
  });
  await src.translationSettings.save({
    provider_preset: 'opencode_go',
    base_url: 'https://opencode.ai/inference/go/openai/v1',
    model: 'gpt-5-mini',
    api_key: 'OPENCODE_PROFILE_SECRET',
    babeldoc: '',
    qps: 5,
  });
  await src.translationSettings.save({
    provider_preset: 'custom',
    base_url: 'https://main.example/v1',
    model: 'main-model',
    api_key: 'MAIN_SECRET_KEY',
    babeldoc: babeldocPath,
    qps: 4,
    chat_thinking: false,
    presets: [
      {
        id: 'deepseek-preset',
        name: 'DeepSeek',
        provider_preset: 'deepseek',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-flash',
        api_key: 'DEEPSEEK_PRESET_SECRET',
      },
      {
        id: 'opencode-preset',
        name: 'OpenCode Go',
        provider_preset: 'opencode_go',
        base_url: 'https://opencode.ai/inference/go/openai/v1',
        model: 'gpt-5-mini',
        api_key: 'OPENCODE_PRESET_SECRET',
      },
      {
        id: 'custom-preset',
        name: 'Custom',
        provider_preset: 'custom',
        base_url: 'https://relay.example/v1',
        model: 'relay-model',
        api_key: 'CUSTOM_PRESET_SECRET',
      },
    ],
    translation_preset_id: 'deepseek-preset',
    qa_preset_id: 'opencode-preset',
  });

  const syncProfile = {
    provider: 's3',
    endpoint: 'https://s3.example.test',
    region: 'us-east-1',
    bucket: 'moonlight-bucket',
    access_key: 'S3_ACCESS_SECRET',
    secret_key: 'S3_SECRET_KEY',
    url: 'https://dav.example.test/remote.php/dav',
    username: 'dav-user',
    password: 'WEBDAV_PASSWORD_SECRET',
  };
  await src.syncSettings.save({ profile: syncProfile, auto_minutes: 30 });
  await src.lanService.save({ enabled: true, port: 9123 });
  await src.browserConnector.configure(true);

  const uiPreferences = {
    'moonlight-theme-mode': 'dark',
    'moonlight-pdf-paper': 'green',
    'moonlight-reader-split': 'vertical',
  };
  const sourceTranslationRaw = src.translationSettings.exportRaw();
  const sourceSyncRaw = src.syncSettings.exportRaw();
  const sourceLanRaw = src.lanService.exportRaw();
  const sourceBrowserRaw = src.browserConnector.exportRaw();
  const sourceAiRaw = src.aiService.preferences();
  const secrets = [
    'MAIN_SECRET_KEY',
    'DEEPSEEK_PROFILE_SECRET',
    'OPENCODE_PROFILE_SECRET',
    'DEEPSEEK_PRESET_SECRET',
    'OPENCODE_PRESET_SECRET',
    'CUSTOM_PRESET_SECRET',
    'S3_ACCESS_SECRET',
    'S3_SECRET_KEY',
    'WEBDAV_PASSWORD_SECRET',
    sourceLanRaw.token,
    sourceBrowserRaw.token,
  ];

  const exporter = createConfigTransfer({ ...src, call: sourceCall.call });
  const bundlePath = path.join(root, 'moonlight-config.json');
  const passphrase = 'correct horse battery staple';
  const exported = await exporter.exportToFile({
    filePath: bundlePath,
    passphrase,
    includeSecrets: true,
    uiPreferences,
  });
  assert.equal(exported.saved, true);
  assert.equal(exported.path, bundlePath);
  assert.equal(exported.encrypted, true);
  assert.equal(exported.includesSecrets, true);
  for (const key of ['translation', 'sync', 'ai', 'lan', 'browser_connector', 'glossary', 'uiPreferences']) {
    assert.ok(exported.sections.includes(key), `missing exported section ${key}`);
  }
  const fileText = await fs.readFile(bundlePath, 'utf8');
  const envelope = JSON.parse(fileText);
  assert.equal(envelope.format, 'moonlight-config');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.encrypted, true);
  assert.equal(envelope.kdf, 'scrypt');
  assert.equal(envelope.data, undefined);

  const inspected = await exporter.inspectFile({ filePath: bundlePath });
  assert.equal(inspected.encrypted, true);
  assert.equal(inspected.includesSecrets, true);
  assert.equal(typeof inspected.exportedAt, 'string');
  const visibleExport = JSON.stringify({ exported, inspected });
  for (const secret of secrets) {
    assert.equal(fileText.includes(secret), false, `bundle file leaked ${secret}`);
    assert.equal(visibleExport.includes(secret), false, `export/inspect return leaked ${secret}`);
  }

  // The source listener must release its port before the destination rebinds it.
  await src.browserConnector.stop();

  const destGlossary = { terms: [] };
  const destCall = makeCall(destGlossary);
  const dest = await createStores(t, path.join(root, 'dest'), destCall.call, {
    provider: 'api',
    model: 'before-import',
    chat_model: '',
  });
  const destImporter = createConfigTransfer({ ...dest, call: destCall.call });
  const destBrowserTokenBefore = dest.browserConnector.summary().token;

  const missingPassphrase = await destImporter.importFromFile({ filePath: bundlePath });
  assert.equal(missingPassphrase.imported, false);
  assert.equal(missingPassphrase.needsPassphrase, true);
  assert.equal(missingPassphrase.includesSecrets, true);
  assert.equal(JSON.stringify(missingPassphrase).includes('MAIN_SECRET_KEY'), false);
  assert.equal(dest.translationSettings.exportRaw().api_key, '');
  assert.equal(dest.syncSettings.exportRaw().profile, null);
  assert.deepEqual(dest.aiService.preferences(), { provider: 'api', model: 'before-import', chat_model: '' });
  assert.deepEqual(dest.lanService.exportRaw(), { enabled: false, port: 8765, token: '' });
  assert.equal(dest.browserConnector.summary().token, destBrowserTokenBefore);
  assert.deepEqual(destGlossary.terms, []);

  await assert.rejects(
    destImporter.importFromFile({ filePath: bundlePath, passphrase: 'wrong password' }),
    (error) => {
      assert.equal(error.message, '导入密码不正确，无法解密配置文件');
      return true;
    },
  );
  assert.equal(dest.translationSettings.exportRaw().api_key, '');
  assert.equal(dest.syncSettings.exportRaw().profile, null);
  assert.deepEqual(destGlossary.terms, []);

  const imported = await destImporter.importFromFile({ filePath: bundlePath, passphrase });
  assert.equal(imported.imported, true);
  assert.deepEqual(imported.warnings, []);
  assert.deepEqual(imported.uiPreferences, uiPreferences);
  for (const key of ['translation', 'sync', 'ai', 'lan', 'browser_connector', 'glossary', 'uiPreferences']) {
    assert.ok(imported.sections.includes(key), `missing imported section ${key}`);
  }
  const visibleImport = JSON.stringify(imported);
  for (const secret of secrets) {
    assert.equal(visibleImport.includes(secret), false, `import return leaked ${secret}`);
  }

  assert.deepEqual(dest.translationSettings.exportRaw(), sourceTranslationRaw);
  assert.deepEqual(dest.syncSettings.exportRaw(), sourceSyncRaw);
  assert.deepEqual(dest.aiService.preferences(), sourceAiRaw);
  assert.deepEqual(dest.lanService.exportRaw(), sourceLanRaw);
  assert.deepEqual(dest.browserConnector.exportRaw(), sourceBrowserRaw);
  assert.deepEqual(destGlossary.terms, sourceGlossary.terms);
  assert.ok(destCall.calls.some((entry) => entry.method === 'set_glossary'
    && JSON.stringify(entry.params.terms) === JSON.stringify(sourceGlossary.terms)));

  await assert.rejects(src.translationSettings.importRaw(null), /无效的翻译与模型配置/);
});

test('plaintext export and import work with an empty passphrase', async (t) => {
  const root = await tempDir(t, 'moonlight-config-plain-');
  const sourceCall = makeCall({ terms: [] });
  const src = await createStores(t, path.join(root, 'src'), sourceCall.call);
  await src.translationSettings.save({
    provider_preset: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    api_key: 'PLAINTEXT_SECRET_KEY',
    babeldoc: '',
    qps: 6,
  });
  const exporter = createConfigTransfer({ ...src, call: sourceCall.call });
  const bundlePath = path.join(root, 'plain.json');
  const exported = await exporter.exportToFile({
    filePath: bundlePath,
    passphrase: '',
    includeSecrets: true,
    uiPreferences: { 'moonlight-theme-mode': 'sepia' },
  });
  assert.equal(exported.encrypted, false);
  assert.equal(exported.includesSecrets, true);
  const inspected = await exporter.inspectFile({ filePath: bundlePath });
  assert.equal(inspected.encrypted, false);
  const text = await fs.readFile(bundlePath, 'utf8');
  const envelope = JSON.parse(text);
  assert.equal(envelope.encrypted, false);
  assert.equal(envelope.data.translation.api_key, 'PLAINTEXT_SECRET_KEY');
  const parsed = parseBundle(text, { passphrase: '' });
  assert.equal(parsed.needsPassphrase, false);
  assert.equal(parsed.includesSecrets, true);

  const destCall = makeCall({ terms: [] });
  const dest = await createStores(t, path.join(root, 'dest'), destCall.call);
  const importer = createConfigTransfer({ ...dest, call: destCall.call });
  const imported = await importer.importFromFile({ filePath: bundlePath });
  assert.equal(imported.imported, true);
  assert.equal(JSON.stringify(imported).includes('PLAINTEXT_SECRET_KEY'), false);
  assert.equal(dest.translationSettings.exportRaw().api_key, 'PLAINTEXT_SECRET_KEY');
  assert.deepEqual(imported.uiPreferences, { 'moonlight-theme-mode': 'sepia' });
});

test('includeSecrets false strips every credential field from the exported bundle', async (t) => {
  const root = await tempDir(t, 'moonlight-config-strip-');
  const fakeServices = {
    translationSettings: {
      exportRaw: () => ({
        api_key: 'TRANSLATION_KEY',
        profiles: { deepseek: { api_key: 'PROFILE_KEY', base_url: 'https://api.deepseek.com/v1', model: 'm' } },
        presets: [{ id: 'p', api_key: 'PRESET_KEY', base_url: 'https://api.deepseek.com/v1', model: 'm' }],
      }),
    },
    syncSettings: {
      exportRaw: () => ({
        profile: {
          provider: 's3',
          endpoint: 'https://s3.example.test',
          bucket: 'b',
          access_key: 'ACCESS_KEY',
          secret_key: 'SECRET_KEY',
          password: 'SYNC_PASSWORD',
          token: 'SYNC_TOKEN',
        },
        auto_minutes: 0,
      }),
    },
    aiService: { preferences: () => ({ provider: 'api', model: 'm', chat_model: '' }) },
    lanService: { exportRaw: () => ({ enabled: true, port: 8765, token: 'LAN_TOKEN' }) },
    browserConnector: { exportRaw: () => ({ enabled: true, port: 23129, token: 'BROWSER_TOKEN' }) },
    call: async (method) => (method === 'get_glossary' ? { terms: [{ source: 'a', target: 'b' }] } : undefined),
  };
  const transfer = createConfigTransfer(fakeServices);
  const bundlePath = path.join(root, 'stripped.json');
  const exported = await transfer.exportToFile({
    filePath: bundlePath,
    passphrase: '',
    includeSecrets: false,
    uiPreferences: { 'moonlight-theme-mode': 'dark' },
  });
  assert.equal(exported.includesSecrets, false);
  const envelope = JSON.parse(await fs.readFile(bundlePath, 'utf8'));
  assert.equal(envelope.includesSecrets, false);
  const forbidden = new Set(['api_key', 'access_key', 'secret_key', 'password', 'token']);
  const walk = (value) => {
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      assert.equal(forbidden.has(key), false, `secret field ${key} leaked into bundle`);
      walk(entry);
    }
  };
  walk(envelope.data);
  const text = await fs.readFile(bundlePath, 'utf8');
  for (const secret of [
    'TRANSLATION_KEY',
    'PROFILE_KEY',
    'PRESET_KEY',
    'ACCESS_KEY',
    'SECRET_KEY',
    'SYNC_PASSWORD',
    'SYNC_TOKEN',
    'LAN_TOKEN',
    'BROWSER_TOKEN',
  ]) {
    assert.equal(text.includes(secret), false, `plaintext bundle leaked ${secret}`);
  }
  assert.deepEqual(stripBundleSecrets({ api_key: 'x', nested: { password: 'y', keep: 1 }, token: 'z' }), {
    nested: { keep: 1 },
  });
});

test('academic API keys are stripped without secrets and survive encrypted round-trip', async (t) => {
  const root = await tempDir(t, 'moonlight-config-academic-');
  const sourceRaw = {
    openalex_api_key: 'ACADEMIC_OPENALEX_SECRET',
    semanticscholar_api_key: 'ACADEMIC_S2_SECRET',
  };
  const sourceAcademic = {
    exportRaw: () => ({ ...sourceRaw }),
    importRaw: async () => ({ openalex_configured: true, semanticscholar_configured: true }),
  };
  const exporter = createConfigTransfer({ academicSettings: sourceAcademic });
  const strippedPath = path.join(root, 'academic-stripped.json');
  await exporter.exportToFile({ filePath: strippedPath, passphrase: '', includeSecrets: false });
  const strippedText = await fs.readFile(strippedPath, 'utf8');
  const strippedEnvelope = JSON.parse(strippedText);
  assert.equal(strippedEnvelope.data.academic.openalex_api_key, undefined);
  assert.equal(strippedEnvelope.data.academic.semanticscholar_api_key, undefined);
  assert.equal(strippedText.includes('ACADEMIC_OPENALEX_SECRET'), false);
  assert.equal(strippedText.includes('ACADEMIC_S2_SECRET'), false);

  const bundlePath = path.join(root, 'academic-encrypted.json');
  const exported = await exporter.exportToFile({ filePath: bundlePath, passphrase: 'academic-pass', includeSecrets: true });
  assert.equal(exported.encrypted, true);
  assert.ok(exported.sections.includes('academic'));
  const encryptedText = await fs.readFile(bundlePath, 'utf8');
  assert.equal(encryptedText.includes('ACADEMIC_OPENALEX_SECRET'), false);
  assert.equal(encryptedText.includes('ACADEMIC_S2_SECRET'), false);

  let importedRaw = null;
  const destAcademic = {
    exportRaw: () => ({ ...sourceRaw }),
    importRaw: async (raw) => {
      importedRaw = raw;
      return { openalex_configured: true, semanticscholar_configured: true };
    },
  };
  const importer = createConfigTransfer({ academicSettings: destAcademic });
  const imported = await importer.importFromFile({ filePath: bundlePath, passphrase: 'academic-pass' });
  assert.equal(imported.imported, true);
  assert.deepEqual(imported.warnings, []);
  assert.ok(imported.sections.includes('academic'));
  assert.deepEqual(importedRaw, sourceRaw);
  assert.equal(JSON.stringify(imported).includes('ACADEMIC_OPENALEX_SECRET'), false);
  assert.equal(JSON.stringify(imported).includes('ACADEMIC_S2_SECRET'), false);
});

test('invalid bundle files and missing/empty translation keys are handled safely', async (t) => {
  const root = await tempDir(t, 'moonlight-config-invalid-');
  const badPath = path.join(root, 'bad.json');
  await fs.writeFile(badPath, JSON.stringify({ format: 'other', version: 1 }), 'utf8');
  const transfer = createConfigTransfer({});
  await assert.rejects(transfer.inspectFile({ filePath: badPath }), /不是有效的配置备份文件/);
  await assert.rejects(transfer.importFromFile({ filePath: badPath }), /不是有效的配置备份文件/);
  assert.throws(() => parseBundle('{not json'), /不是有效的配置备份文件/);
  assert.equal(parseBundle(serializeBundle({}, {})).needsPassphrase, false);
  const encrypted = serializeBundle({ translation: { api_key: 'secret' } }, { passphrase: 'pw' });
  const encryptedEnvelope = JSON.parse(encrypted);
  const broken = JSON.stringify({ ...encryptedEnvelope, tag: Buffer.alloc(16).toString('base64') });
  assert.throws(() => parseBundle(broken, { passphrase: 'pw' }), /导入密码不正确，无法解密配置文件/);

  const call = makeCall({ terms: [] });
  const settings = createTranslationSettings({
    file: path.join(root, 'translation.json'),
    safeStorage,
    env: {},
    call: call.call,
  });
  await settings.load();
  const summary = await settings.importRaw({
    provider_preset: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    api_key: '',
    babeldoc_path: null,
    qps: 6,
  });
  assert.equal(summary.base_url, 'https://api.deepseek.com/v1');
  assert.equal(summary.babeldoc, '');
  assert.equal(settings.exportRaw().babeldoc_path, '');
  const crossOs = await settings.importRaw({
    provider_preset: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    api_key: '',
    babeldoc_path: '/different/os/bin/babeldoc',
    qps: 6,
  });
  assert.equal(crossOs.babeldoc, '/different/os/bin/babeldoc');
  assert.equal(settings.exportRaw().babeldoc_path, '/different/os/bin/babeldoc');
});

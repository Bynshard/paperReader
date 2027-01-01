/**
 * Cross-computer portable full-config export/import.
 *
 * Raw secrets never leave the main process: this module is the only place
 * that receives `exportRaw()` snapshots, and every IPC-facing return value is
 * a summary without credentials.  When a passphrase is supplied the bundle is
 * encrypted with AES-256-GCM and a scrypt-derived 256-bit key (Node built-ins
 * only).  Without a passphrase the bundle is plaintext JSON.
 */
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const FORMAT = 'moonlight-config';
const VERSION = 1;
const SECRET_KEYS = new Set([
  'api_key', 'access_key', 'secret_key', 'password', 'token',
  'openalex_api_key', 'semanticscholar_api_key',
]);
const SECTION_ORDER = ['translation', 'sync', 'academic', 'ai', 'lan', 'browser_connector', 'glossary', 'uiPreferences'];

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function deepClone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

/** Recursively strip credential-named fields from a cloned bundle payload. */
function stripBundleSecrets(data) {
  if (Array.isArray(data)) return data.map((entry) => stripBundleSecrets(entry));
  if (!isObject(data)) return data;
  const result = {};
  for (const [key, value] of Object.entries(data)) {
    if (SECRET_KEYS.has(key)) continue;
    result[key] = stripBundleSecrets(value);
  }
  return result;
}

function normalizePassphrase(passphrase) {
  return typeof passphrase === 'string' ? passphrase : '';
}

/** Serialize a portable config bundle (plaintext or AES-256-GCM encrypted). */
function serializeBundle(payload, { passphrase, includeSecrets = true } = {}) {
  const exportedAt = new Date().toISOString();
  const pass = normalizePassphrase(passphrase);
  const source = includeSecrets === false ? stripBundleSecrets(payload ?? {}) : (payload ?? {});
  const data = deepClone(source);
  if (!pass) {
    return JSON.stringify({
      format: FORMAT,
      version: VERSION,
      exportedAt,
      encrypted: false,
      includesSecrets: includeSecrets !== false,
      data,
    }, null, 2);
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    exportedAt,
    encrypted: true,
    includesSecrets: includeSecrets !== false,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }, null, 2);
}

function invalidBundle() {
  return new Error('不是有效的配置备份文件');
}

function parseEnvelope(rawText) {
  let envelope;
  try {
    envelope = JSON.parse(typeof rawText === 'string' ? rawText : String(rawText ?? ''));
  } catch {
    throw invalidBundle();
  }
  if (!isObject(envelope) || envelope.format !== FORMAT || envelope.version !== VERSION) {
    throw invalidBundle();
  }
  return envelope;
}

/** Parse a bundle; encrypted bundles return `needsPassphrase` when no password is given. */
function parseBundle(rawText, { passphrase } = {}) {
  const envelope = parseEnvelope(rawText);
  if (envelope.encrypted === true) {
    const pass = normalizePassphrase(passphrase);
    if (!pass) {
      return {
        needsPassphrase: true,
        exportedAt: envelope.exportedAt,
        includesSecrets: envelope.includesSecrets === true,
      };
    }
    let data;
    try {
      const salt = Buffer.from(String(envelope.salt || ''), 'base64');
      const iv = Buffer.from(String(envelope.iv || ''), 'base64');
      const tag = Buffer.from(String(envelope.tag || ''), 'base64');
      const ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');
      const key = crypto.scryptSync(pass, salt, 32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      data = JSON.parse(plaintext);
    } catch {
      throw new Error('导入密码不正确，无法解密配置文件');
    }
    return {
      needsPassphrase: false,
      exportedAt: envelope.exportedAt,
      includesSecrets: envelope.includesSecrets === true,
      data,
    };
  }
  return {
    needsPassphrase: false,
    exportedAt: envelope.exportedAt,
    includesSecrets: envelope.includesSecrets === true,
    data: envelope.data,
  };
}

function collectSecrets(value, keyIsSecret, output) {
  if (typeof value === 'string') {
    if (keyIsSecret && value) output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectSecrets(entry, false, output);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    collectSecrets(entry, SECRET_KEYS.has(key), output);
  }
}

function redactSecrets(message, secrets) {
  let out = String(message == null ? '' : message);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('***');
  }
  return out;
}

function glossaryTerms(section) {
  if (Array.isArray(section)) return section;
  if (isObject(section) && Array.isArray(section.terms)) return section.terms;
  return null;
}

function createConfigTransfer({ translationSettings, syncSettings, academicSettings, academic, aiService, lanService, browserConnector, call } = {}) {
  const academicService = academicSettings || academic;
  async function collectBundleData(uiPreferences) {
    const data = {};
    if (translationSettings && typeof translationSettings.exportRaw === 'function') {
      data.translation = await translationSettings.exportRaw();
    }
    if (syncSettings && typeof syncSettings.exportRaw === 'function') {
      data.sync = await syncSettings.exportRaw();
    }
    if (academicService && typeof academicService.exportRaw === 'function') {
      data.academic = await academicService.exportRaw();
    }
    if (aiService && typeof aiService.preferences === 'function') {
      data.ai = await aiService.preferences();
    }
    if (lanService && typeof lanService.exportRaw === 'function') {
      data.lan = await lanService.exportRaw();
    }
    if (browserConnector && typeof browserConnector.exportRaw === 'function') {
      data.browser_connector = await browserConnector.exportRaw();
    }
    if (typeof call === 'function') {
      try {
        const glossary = await call('get_glossary');
        if (glossary !== undefined && glossary !== null) data.glossary = glossary;
      } catch {
        /* Best effort: older sidecars may not implement glossary export. */
      }
    }
    if (isObject(uiPreferences)) data.uiPreferences = uiPreferences;
    return data;
  }

  async function exportToFile({ filePath, passphrase, includeSecrets = true, uiPreferences } = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('请选择配置导出位置');
    const data = await collectBundleData(uiPreferences);
    const text = serializeBundle(data, { passphrase, includeSecrets: includeSecrets !== false });
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.tmp`;
    try {
      await fs.writeFile(temporary, text, { mode: 0o600 });
      await fs.rename(temporary, filePath);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
    return {
      saved: true,
      path: filePath,
      encrypted: !!normalizePassphrase(passphrase),
      includesSecrets: includeSecrets !== false,
      sections: Object.keys(data),
    };
  }

  async function inspectFile({ filePath } = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('请选择配置文件');
    const rawText = await fs.readFile(filePath, 'utf8');
    const envelope = parseEnvelope(rawText);
    return {
      encrypted: envelope.encrypted === true,
      exportedAt: envelope.exportedAt,
      includesSecrets: envelope.includesSecrets === true,
    };
  }

  async function importFromFile({ filePath, passphrase } = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('请选择配置文件');
    const rawText = await fs.readFile(filePath, 'utf8');
    const parsed = parseBundle(rawText, { passphrase });
    if (parsed.needsPassphrase) {
      return {
        imported: false,
        needsPassphrase: true,
        exportedAt: parsed.exportedAt,
        includesSecrets: parsed.includesSecrets,
      };
    }
    const data = isObject(parsed.data) ? parsed.data : {};
    const warnings = [];
    const sections = [];
    const secrets = [];
    collectSecrets(data, false, secrets);
    const warn = (label, error) => {
      const message = error && error.message ? error.message : String(error);
      warnings.push(`${label}导入失败：${redactSecrets(message, secrets)}`);
    };
    const orderedKeys = [
      ...SECTION_ORDER.filter((key) => Object.prototype.hasOwnProperty.call(data, key)),
      ...Object.keys(data).filter((key) => !SECTION_ORDER.includes(key)),
    ];
    for (const key of orderedKeys) {
      if (key === 'uiPreferences') {
        if (isObject(data.uiPreferences)) sections.push(key);
        continue;
      }
      try {
        if (key === 'translation') {
          if (!translationSettings || typeof translationSettings.importRaw !== 'function') throw new Error('当前环境不支持导入翻译与模型配置');
          await translationSettings.importRaw(data.translation);
        } else if (key === 'sync') {
          if (!syncSettings || typeof syncSettings.importRaw !== 'function') throw new Error('当前环境不支持导入云同步配置');
          await syncSettings.importRaw(data.sync);
        } else if (key === 'academic') {
          if (!academicService || typeof academicService.importRaw !== 'function') throw new Error('当前环境不支持导入学术检索 API 配置');
          await academicService.importRaw(data.academic);
        } else if (key === 'ai') {
          if (!aiService || typeof aiService.configure !== 'function') throw new Error('当前环境不支持导入 AI 助手偏好');
          await aiService.configure(data.ai);
        } else if (key === 'lan') {
          if (!lanService || typeof lanService.importRaw !== 'function') throw new Error('当前环境不支持导入局域网配对配置');
          await lanService.importRaw(data.lan);
        } else if (key === 'browser_connector') {
          if (!browserConnector || typeof browserConnector.importRaw !== 'function') throw new Error('当前环境不支持导入浏览器扩展配置');
          await browserConnector.importRaw(data.browser_connector);
        } else if (key === 'glossary') {
          const terms = glossaryTerms(data.glossary);
          if (!terms) continue;
          if (typeof call !== 'function') throw new Error('sidecar 未连接');
          await call('set_glossary', { terms });
        } else {
          continue;
        }
        sections.push(key);
      } catch (error) {
        const labels = {
          translation: '翻译与模型配置',
          sync: '云同步配置',
          academic: '学术检索 API 配置',
          ai: 'AI 助手偏好',
          lan: '局域网配对配置',
          browser_connector: '浏览器扩展配置',
          glossary: '术语表',
        };
        warn(labels[key] || key, error);
      }
    }
    return {
      imported: true,
      sections,
      warnings,
      uiPreferences: isObject(data.uiPreferences) ? data.uiPreferences : {},
    };
  }

  return { exportToFile, inspectFile, importFromFile };
}

module.exports = {
  stripBundleSecrets,
  serializeBundle,
  parseBundle,
  createConfigTransfer,
};

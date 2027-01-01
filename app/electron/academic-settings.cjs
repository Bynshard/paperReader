const fs = require('node:fs/promises');
const path = require('node:path');

const OPENALEX_KEY = 'openalex_api_key';
const SEMANTIC_SCHOLAR_KEY = 'semanticscholar_api_key';

/**
 * Optional academic metadata API keys (OpenAlex / Semantic Scholar).
 *
 * The file is written atomically with mode 0o600.  When the OS key store is
 * available each non-empty key is encrypted and stored with an `enc:` prefix;
 * otherwise the key is stored in plaintext in the 0o600 file.  Raw keys never
 * appear in `summary()` or in error messages.
 */
function createAcademicSettings({ file, safeStorage, call } = {}) {
  let keys = { [OPENALEX_KEY]: '', [SEMANTIC_SCHOLAR_KEY]: '' };

  async function available() {
    if (!safeStorage) return false;
    if (typeof safeStorage.isEncryptionAvailable !== 'function' && typeof safeStorage.isAsyncEncryptionAvailable !== 'function') return false;
    try {
      if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function'
        && !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend())) {
        return false;
      }
      return safeStorage.isAsyncEncryptionAvailable
        ? Boolean(await safeStorage.isAsyncEncryptionAvailable())
        : Boolean(safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  async function encrypt(text) {
    let bytes = safeStorage.encryptStringAsync
      ? await safeStorage.encryptStringAsync(text)
      : safeStorage.encryptString(text);
    if (bytes && typeof bytes === 'object' && !Buffer.isBuffer(bytes) && 'result' in bytes) bytes = bytes.result;
    return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  }

  async function decrypt(bytes) {
    if (safeStorage.decryptStringAsync) {
      const result = await safeStorage.decryptStringAsync(bytes);
      return result && typeof result === 'object' && 'result' in result ? result.result : result;
    }
    return safeStorage.decryptString(bytes);
  }

  function rawKeys() {
    return { [OPENALEX_KEY]: keys[OPENALEX_KEY] || '', [SEMANTIC_SCHOLAR_KEY]: keys[SEMANTIC_SCHOLAR_KEY] || '' };
  }

  function summary() {
    return {
      openalex_configured: !!keys[OPENALEX_KEY],
      semanticscholar_configured: !!keys[SEMANTIC_SCHOLAR_KEY],
    };
  }

  function environment() {
    const env = {};
    if (keys[OPENALEX_KEY]) env.OPENALEX_API_KEY = keys[OPENALEX_KEY];
    if (keys[SEMANTIC_SCHOLAR_KEY]) env.SEMANTIC_SCHOLAR_API_KEY = keys[SEMANTIC_SCHOLAR_KEY];
    return env;
  }

  function exportRaw() {
    return rawKeys();
  }

  async function persist() {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const canEncrypt = await available();
    const stored = {};
    for (const field of [OPENALEX_KEY, SEMANTIC_SCHOLAR_KEY]) {
      const value = keys[field] || '';
      if (!value) {
        stored[field] = '';
        continue;
      }
      let encrypted = '';
      if (canEncrypt) {
        try {
          encrypted = `enc:${(await encrypt(value)).toString('base64')}`;
        } catch {
          encrypted = '';
        }
      }
      // 0o600 plaintext fallback when safeStorage is missing/unavailable.
      stored[field] = encrypted || value;
    }
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(stored), { mode: 0o600 });
    await fs.rename(temporary, file);
    try { await fs.chmod(file, 0o600); } catch { /* best effort */ }
  }

  async function pushToCore() {
    if (typeof call !== 'function') return;
    try {
      await call('set_academic_keys', rawKeys());
    } catch {
      // Best effort: the keys stay persisted and are pushed on reconnect.
    }
  }

  async function load() {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
      const next = { [OPENALEX_KEY]: '', [SEMANTIC_SCHOLAR_KEY]: '' };
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const field of [OPENALEX_KEY, SEMANTIC_SCHOLAR_KEY]) {
          const value = parsed[field];
          if (typeof value !== 'string' || !value) continue;
          if (value.startsWith('enc:')) {
            if (!(await available())) continue;
            try {
              const decrypted = await decrypt(Buffer.from(value.slice(4), 'base64'));
              next[field] = String(decrypted || '').trim();
            } catch {
              // Key store unavailable/changed: keep this key empty.
            }
          } else {
            next[field] = value.trim();
          }
        }
      }
      keys = next;
    } catch (error) {
      // ENOENT (first run) is normal; unreadable files keep the keys empty.
      if (!error || error.code !== 'ENOENT') {
        keys = { [OPENALEX_KEY]: '', [SEMANTIC_SCHOLAR_KEY]: '' };
      }
    }
    return summary();
  }

  async function save(input) {
    const source = input && typeof input === 'object' ? input : {};
    if (source.clear_openalex === true) keys[OPENALEX_KEY] = '';
    if (source.clear_semanticscholar === true) keys[SEMANTIC_SCHOLAR_KEY] = '';
    if (typeof source[OPENALEX_KEY] === 'string' && source[OPENALEX_KEY].trim()) {
      keys[OPENALEX_KEY] = source[OPENALEX_KEY].trim();
    }
    if (typeof source[SEMANTIC_SCHOLAR_KEY] === 'string' && source[SEMANTIC_SCHOLAR_KEY].trim()) {
      keys[SEMANTIC_SCHOLAR_KEY] = source[SEMANTIC_SCHOLAR_KEY].trim();
    }
    await persist();
    await pushToCore();
    return summary();
  }

  async function importRaw(raw) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const field of [OPENALEX_KEY, SEMANTIC_SCHOLAR_KEY]) {
        if (typeof raw[field] === 'string') {
          // An explicitly supplied empty string clears the key.
          keys[field] = raw[field].trim();
        }
      }
      await persist();
      await pushToCore();
    }
    return summary();
  }

  return { load, save, summary, rawKeys, environment, exportRaw, importRaw };
}

module.exports = {
  createAcademicSettings,
  ACADEMIC_KEY_FIELDS: [OPENALEX_KEY, SEMANTIC_SCHOLAR_KEY],
};

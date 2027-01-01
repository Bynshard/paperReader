const fs = require('node:fs/promises');
const path = require('node:path');

const secrets = ['password', 'access_key', 'secret_key'];
function publicProfile(profile) {
  if (!profile) return null;
  const result = {...profile};
  for (const key of secrets) delete result[key];
  return result;
}

function createSyncSettings({file, safeStorage, call}) {
  let profile = null;
  let saved = false;
  let autoMinutes = 0;
  let timer;
  function schedule() {
    clearInterval(timer);
    if (profile && autoMinutes) {
      timer = setInterval(async () => {
        try { const state=await call('sync_status'); if (!state.running) await call('sync_start'); } catch {}
      }, autoMinutes * 60_000);
      timer.unref?.();
    }
  }
  function summary() {return {profile:publicProfile(profile),credentials_saved:saved,auto_minutes:autoMinutes};}
  async function available() {
    if (process.platform==='linux' && !['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend?.())) return false;
    return safeStorage.isAsyncEncryptionAvailable ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
  }
  async function restoreFile(file, previous) {
    try {
      if (previous === null) { await fs.rm(file, {force:true}); return; }
      const temporary = file + '.tmp';
      await fs.writeFile(temporary, previous, {mode:0o600});
      await fs.rename(temporary,file);
    } catch { /* Best effort: the old in-memory profile is still active. */ }
  }
  function withSavedCredentials(input) {
    const next = {...input};
    const same = profile && ['provider','endpoint','bucket','username'].every((key)=>(next[key]||'')===(profile[key]||''));
    if (same) for (const key of secrets) if (!next[key]) next[key]=profile[key] || '';
    return next;
  }
  const service = {
    summary,
    exportRaw() {
      return { profile: profile ? { ...profile } : null, auto_minutes: autoMinutes };
    },
    async importRaw(raw) {
      if (raw && typeof raw === 'object' && raw.profile) {
        return service.save({ profile: raw.profile, auto_minutes: raw.auto_minutes ?? 0 });
      }
      return summary();
    },
    async load() {
      try {
        const settings = JSON.parse(await fs.readFile(file,'utf8'));
        autoMinutes = settings.auto_minutes || 0;
        if (!settings.encrypted || !await available()) return summary();
        const bytes = Buffer.from(settings.encrypted,'base64');
        const decrypted = safeStorage.decryptStringAsync ? (await safeStorage.decryptStringAsync(bytes)).result : safeStorage.decryptString(bytes);
        const loaded = JSON.parse(decrypted);
        await call('sync_configure',loaded);
        profile=loaded;saved=true;schedule();
      } catch { /* Missing or unavailable keychain: ask for credentials in settings. */ }
      return summary();
    },
    async reconnect() {
      if (profile) await call('sync_configure', profile);
    },
    async test(input) {
      return call('sync_test', {profile: withSavedCredentials(input.profile)});
    },
    async save(input) {
      // WIDE-04: build the candidate profile and persist (encrypt + atomic
      // write) BEFORE telling main/core. A keychain or disk failure must leave
      // the running endpoint untouched instead of pointing it at a new server
      // that the next launch will not remember.
      const next = withSavedCredentials(input.profile);
      const minutes = Number(input.auto_minutes || 0);
      const nextAutoMinutes=Number.isFinite(minutes) && minutes>=5 ? Math.min(1440,minutes) : 0;
      let encrypted=null;
      let nextSaved=false;
      if(await available()) {
        const text=JSON.stringify(next);
        const bytes=safeStorage.encryptStringAsync ? await safeStorage.encryptStringAsync(text) : safeStorage.encryptString(text);
        encrypted=bytes.toString('base64');nextSaved=true;
      }
      let previous=null;
      try { previous=await fs.readFile(file); } catch { /* First save. */ }
      if (!nextSaved && previous && JSON.parse(previous).encrypted) {
        throw new Error('系统密钥服务暂不可用，原同步凭据已保留');
      }
      // Never fall back to plaintext or rclone's reversible "obscure" storage.
      await fs.mkdir(path.dirname(file),{recursive:true});
      const temporary=file+'.tmp';
      await fs.writeFile(temporary,JSON.stringify({encrypted,auto_minutes:nextAutoMinutes}),{mode:0o600});
      await fs.rename(temporary,file);
      try {
        await call('sync_configure',next);
      } catch (error) {
        // The new endpoint was never applied; restore the previous on-disk
        // state so a restart cannot silently diverge from the running process.
        await restoreFile(file,previous);
        throw error;
      }
      profile=next;saved=nextSaved;autoMinutes=nextAutoMinutes;
      schedule();return summary();
    },
    stop() {clearInterval(timer);},
  };
  return service;
}
module.exports={createSyncSettings,publicProfile};

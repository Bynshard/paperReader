import {useState} from 'react';
import {api, type ConfigTransferResult} from './api';
import {cleanIpcError} from './errorHumanizer';
import {useConfirm} from './ConfirmDialog';
import {
  PDF_NIGHT_STORAGE_KEY,
  PDF_PAPER_COLOR_STORAGE_KEY,
  PDF_PAPER_STORAGE_KEY,
  THEME_STORAGE_KEY,
  isPdfPaperMode,
  isThemeMode,
  useTheme,
} from './theme';

const UI_PREF_KEYS = [
  'moonlight-theme-mode',
  'moonlight-pdf-night',
  'moonlight-pdf-paper',
  'moonlight-pdf-paper-color',
  'moonlight-auto-translate-selection',
  'moonlight-selection-toolbar',
  'moonlight-reader-autocrop',
  'moonlight-reader-zoom-mode',
  'moonlight-reader-split',
  'moonlight-selection-translation-split',
  'moonlight-reader-side-width',
] as const;
const THEME_KEYS = new Set<string>([
  THEME_STORAGE_KEY,
  PDF_NIGHT_STORAGE_KEY,
  PDF_PAPER_STORAGE_KEY,
  PDF_PAPER_COLOR_STORAGE_KEY,
]);

function collectUiPreferences(): Record<string, string> {
  const preferences: Record<string, string> = {};
  if (typeof localStorage === 'undefined') return preferences;
  for (const key of UI_PREF_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (value !== null) preferences[key] = value;
    } catch {
      /* private mode / disabled storage */
    }
  }
  return preferences;
}

type PendingImport = {
  filePath: string;
  encrypted: boolean;
  exportedAt?: string;
  includesSecrets?: boolean;
};

export default function BackupSettings({onBusyChange, onChanged}:{onBusyChange?:(busy:boolean)=>void; onChanged?:()=>void}={}){
  const askConfirm=useConfirm();
  const theme=useTheme();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [includeSecrets,setIncludeSecrets]=useState(true);
  const [passphrase,setPassphrase]=useState('');
  const [transferMessage,setTransferMessage]=useState('');
  const [transferError,setTransferError]=useState('');
  const [importWarnings,setImportWarnings]=useState<string[]>([]);
  const [pendingImport,setPendingImport]=useState<PendingImport|null>(null);
  const [importPassphrase,setImportPassphrase]=useState('');
  const beginBusy=()=>{setBusy(true);onBusyChange?.(true);};
  const endBusy=()=>{setBusy(false);onBusyChange?.(false);};

  const restoreUiPreferences=(preferences:Record<string,unknown>)=>{
    if(typeof localStorage!=='undefined'){
      for(const key of UI_PREF_KEYS){
        if(THEME_KEYS.has(key))continue;
        if(!Object.prototype.hasOwnProperty.call(preferences,key))continue;
        const value=preferences[key];
        if(typeof value!=='string')continue;
        try{localStorage.setItem(key,value);}catch{/* ignore */}
      }
    }
    const mode=preferences[THEME_STORAGE_KEY];
    if(isThemeMode(mode))theme.setMode(mode);
    const night=preferences[PDF_NIGHT_STORAGE_KEY];
    if(typeof night==='string'||typeof night==='boolean'){
      theme.setPdfNight(night===true||night==='1'||night==='true');
    }
    const color=preferences[PDF_PAPER_COLOR_STORAGE_KEY];
    if(typeof color==='string'&&color.trim())theme.setPdfPaperColor(color);
    const paper=preferences[PDF_PAPER_STORAGE_KEY];
    if(isPdfPaperMode(paper))theme.setPdfPaper(paper);
  };

  const run=async(action:'create'|'restore')=>{
    if(action==='restore'){
      const ok=await askConfirm({title:'恢复到新库并重启？',description:'将恢复到新的论文库目录并立即重启软件；当前论文库保持不变。',confirmLabel:'恢复并重启',cancelLabel:'取消',danger:true});
      if(!ok)return;
    }
    beginBusy();setError('');
    try{const result=await api.backup(action);if(!result.cancelled)setMessage(action==='create'?`备份已创建并附带校验清单：${result.path}`:`已恢复到新库：${result.path}。即将重新启动。`);}catch(e){setError(cleanIpcError(e, '备份或恢复失败，请检查备份目录和磁盘空间后重试'));}finally{endBusy();}
  };

  const exportConfig=async()=>{
    beginBusy();setTransferError('');setTransferMessage('');setImportWarnings([]);
    try{
      const result=await api.configTransfer('export',{
        includeSecrets,
        passphrase,
        uiPreferences:collectUiPreferences(),
      });
      if(result.cancelled)return;
      if(result.saved){
        setPassphrase('');
        const sectionText=Array.isArray(result.sections)&&result.sections.length?`；包含分区：${result.sections.join('、')}`:'';
        setTransferMessage(`配置已导出（${result.encrypted?'已加密':'明文（未加密）'}）：${result.path}${sectionText}`);
      }
    }catch(e){setTransferError(cleanIpcError(e,'导出配置文件失败，请检查目标目录和磁盘空间后重试'));}finally{endBusy();}
  };

  const applyImport=async(filePath:string,password:string):Promise<ConfigTransferResult>=>{
    const result=await api.configTransfer('import',{filePath,...(password?{passphrase:password}:{})});
    if(result.needsPassphrase){
      setPendingImport((previous)=>({...(previous||{filePath,encrypted:true}),filePath,encrypted:true}));
      return result;
    }
    if(!result.imported)return result;
    restoreUiPreferences(result.uiPreferences||{});
    setPendingImport(null);
    setImportPassphrase('');
    const warnings=Array.isArray(result.warnings)?result.warnings:[];
    setImportWarnings(warnings);
    const sectionText=Array.isArray(result.sections)&&result.sections.length?result.sections.join('、'):'无';
    setTransferMessage(`配置已导入：${sectionText}${warnings.length?`（${warnings.length} 个分区有警告）`:''}`);
    onChanged?.();
    return result;
  };

  const pickImport=async()=>{
    beginBusy();setTransferError('');setTransferMessage('');setImportWarnings([]);setPendingImport(null);
    try{
      const picked=await api.configTransfer('pickImport');
      if(picked.cancelled||!picked.filePath)return;
      if(picked.encrypted){
        setPendingImport({filePath:picked.filePath,encrypted:true,exportedAt:picked.exportedAt,includesSecrets:picked.includesSecrets});
        setImportPassphrase('');
        return;
      }
      const ok=await askConfirm({
        title:'导入并覆盖当前全部配置？',
        description:'导入将覆盖当前的翻译/模型密钥、云同步凭据、AI 助手偏好、局域网与浏览器扩展配置及阅读界面偏好。',
        confirmLabel:'覆盖并导入',
        cancelLabel:'取消',
        danger:true,
      });
      if(!ok)return;
      await applyImport(picked.filePath,'');
    }catch(e){setTransferError(cleanIpcError(e,'导入配置文件失败，请确认文件完整且有读取权限后重试'));}finally{endBusy();}
  };

  const confirmEncryptedImport=async()=>{
    if(!pendingImport||busy)return;
    beginBusy();setTransferError('');setTransferMessage('');setImportWarnings([]);
    try{
      await applyImport(pendingImport.filePath,importPassphrase);
    }catch(e){setTransferError(cleanIpcError(e,'导入配置文件失败，请检查密码或文件后重试'));}finally{endBusy();}
  };

  return <section className="ai-settings">
    <h3>备份与恢复</h3>
    <p className="small muted">备份数据库、原文、译文和附件，并校验文件。恢复到新目录后重启，保留原论文库。登录与云同步密码不进入备份。</p>
    <div className="row-actions"><button className="btn" disabled={busy} onClick={()=>void run('create')}>创建完整备份</button><button className="btn" disabled={busy} onClick={()=>void run('restore')}>恢复到新库并重启</button></div>
    {busy&&<p role="status">正在处理文件，请稍候…</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}

    <section className="settings-section" aria-label="跨电脑迁移配置">
      <h3>跨电脑迁移配置（导出 / 导入全部配置）</h3>
      <p className="small muted">将 DeepSeek / OpenCode Go / 自定义模型的密钥与预设、S3 / WebDAV 云同步、AI 助手偏好、局域网配对、浏览器扩展配置及阅读界面偏好导出为一个便携 JSON 文件，可在另一台电脑导入。</p>
      <label style={{flexDirection:'row',alignItems:'center',gap:8}}>
        <input type="checkbox" checked={includeSecrets} disabled={busy} onChange={(event)=>setIncludeSecrets(event.target.checked)} />
        <span>包含 API 密钥与云同步凭据（DeepSeek / OpenCode / S3 / WebDAV）</span>
      </label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:8}}>
        <input
          type="password"
          aria-label="导出加密密码"
          placeholder="设置导出加密密码（推荐填写；留空则明文导出）"
          value={passphrase}
          disabled={busy}
          onChange={(event)=>setPassphrase(event.target.value)}
          style={{flex:'1 1 280px'}}
        />
        <button className="btn" disabled={busy} onClick={()=>void exportConfig()}>导出全部配置…</button>
      </div>
      {transferMessage&&<p role="status">{transferMessage}</p>}
      {transferError&&<p role="alert">{transferError}</p>}
      <div className="row-actions" style={{marginTop:10}}>
        <button className="btn" disabled={busy} onClick={()=>void pickImport()}>导入配置文件…</button>
      </div>
      {pendingImport&&<div style={{marginTop:8}}>
        <p className="small muted">该配置文件已加密，请输入导出时设置的密码。</p>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <input
            type="password"
            aria-label="导入解密密码"
            placeholder="输入导入解密密码"
            value={importPassphrase}
            disabled={busy}
            onChange={(event)=>setImportPassphrase(event.target.value)}
            style={{flex:'1 1 220px'}}
          />
          <button className="btn primary" disabled={busy} onClick={()=>void confirmEncryptedImport()}>确认解密并导入</button>
          <button className="btn" disabled={busy} onClick={()=>{setPendingImport(null);setImportPassphrase('');setTransferError('');}}>取消</button>
        </div>
      </div>}
      {importWarnings.length>0&&<div role="alert" style={{marginTop:8}}>
        {importWarnings.map((warning,index)=><p key={index} className="small">{warning}</p>)}
      </div>}
    </section>
  </section>;
}

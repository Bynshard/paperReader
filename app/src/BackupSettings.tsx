import {useState} from 'react';
import {api} from './api';
import {cleanIpcError} from './errorHumanizer';
import {useConfirm} from './ConfirmDialog';
export default function BackupSettings({onBusyChange}:{onBusyChange?:(busy:boolean)=>void}={}){
  const askConfirm=useConfirm();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const run=async(action:'create'|'restore')=>{
    if(action==='restore'){
      const ok=await askConfirm({title:'恢复到新库并重启？',description:'将恢复到新的论文库目录并立即重启软件；当前论文库保持不变。',confirmLabel:'恢复并重启',cancelLabel:'取消',danger:true});
      if(!ok)return;
    }
    setBusy(true);setError('');onBusyChange?.(true);
    try{const result=await api.backup(action);if(!result.cancelled)setMessage(action==='create'?`备份已创建并附带校验清单：${result.path}`:`已恢复到新库：${result.path}。即将重新启动。`);}catch(e){setError(cleanIpcError(e, '备份或恢复失败，请检查备份目录和磁盘空间后重试'));}finally{setBusy(false);onBusyChange?.(false);}
  };
  return <section className="ai-settings"><h3>备份与恢复</h3><p className="small muted">备份数据库、原文、译文和附件，并校验文件。恢复到新目录后重启，保留原论文库。登录与云同步密码不进入备份。</p><div className="row-actions"><button className="btn" disabled={busy} onClick={()=>void run('create')}>创建完整备份</button><button className="btn" disabled={busy} onClick={()=>void run('restore')}>恢复到新库并重启</button></div>{busy&&<p role="status">正在处理文件，请稍候…</p>}{message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</section>;
}

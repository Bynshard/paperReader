use crate::{library::{Library,now_ms,sha256_file},sync_model as model,sync_transport::{Profile,Remote}};
use anyhow::{anyhow,Context,Result};
use rusqlite::{params,Connection,OptionalExtension};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet},fs,path::{Path,PathBuf},sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}},thread,time::Duration};
use uuid::Uuid;

pub const SCHEMA:&str=r#"
CREATE TABLE IF NOT EXISTS sync_base(target TEXT,key TEXT,value TEXT NOT NULL,PRIMARY KEY(target,key));
CREATE TABLE IF NOT EXISTS sync_seen(target TEXT,id TEXT,device TEXT,sequence INTEGER,PRIMARY KEY(target,id));
CREATE TABLE IF NOT EXISTS sync_blob_base(target TEXT,path TEXT,hash TEXT,bytes INTEGER,PRIMARY KEY(target,path));
CREATE TABLE IF NOT EXISTS sync_file_cache(path TEXT PRIMARY KEY,bytes INTEGER,modified TEXT,hash TEXT);
CREATE TABLE IF NOT EXISTS sync_conflicts(id TEXT PRIMARY KEY,target TEXT,key TEXT,base TEXT,remote TEXT,paths TEXT,created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_target ON sync_conflicts(target,key);
CREATE TABLE IF NOT EXISTS sync_directory_conflicts(
    conflict_id TEXT NOT NULL REFERENCES sync_conflicts(id) ON DELETE CASCADE,
    category_id TEXT NOT NULL, PRIMARY KEY(conflict_id,category_id));
CREATE INDEX IF NOT EXISTS idx_chats_paper ON chats(paper_id);
CREATE TABLE IF NOT EXISTS sync_revision(id INTEGER PRIMARY KEY,value INTEGER NOT NULL);
INSERT OR IGNORE INTO sync_revision VALUES(1,0);
CREATE TABLE IF NOT EXISTS sync_export_revision(target TEXT PRIMARY KEY,value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sync_dirty(key TEXT PRIMARY KEY,revision INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sync_dirty_revision ON sync_dirty(revision);
CREATE TABLE IF NOT EXISTS sync_schema(id INTEGER PRIMARY KEY,version INTEGER NOT NULL);
"#;
pub fn initialize(conn:&Connection)->Result<()> {
    conn.execute_batch(SCHEMA)?;
    let version:i64=conn.query_row("SELECT version FROM sync_schema WHERE id=1",[],|r|r.get(0)).optional()?.unwrap_or(0);
    if version>=4{return Ok(());}
    let tx=conn.unchecked_transaction()?;
    for table in ["papers","versions","categories","tags","paper_categories","paper_tags","annotations","chats","zotero_items","zotero_files","zotero_annotation_map","reading_positions"] {
        for operation in ["INSERT","UPDATE","DELETE"] {
            let reference=if operation=="DELETE"{"OLD"}else{"NEW"};
            let journal=|reference:&str|->String {
                let expression=match table {"zotero_annotation_map"=>format!("(SELECT 'paper:'||paper_id FROM annotations WHERE id={reference}.annotation_id)"),"papers"=>format!("'paper:'||{reference}.id"),"categories"=>format!("'category:'||{reference}.id"),"tags"=>format!("'tag:'||{reference}.name"),_=>format!("'paper:'||{reference}.paper_id")};
                // An outer UPSERT can override a trigger's OR REPLACE policy.
                // Update then insert-if-absent has no uniqueness violation to
                // inherit; SQLite serializes writers within this transaction.
                format!("UPDATE sync_dirty SET revision=(SELECT value FROM sync_revision WHERE id=1) WHERE key={expression}; INSERT INTO sync_dirty SELECT {expression},(SELECT value FROM sync_revision WHERE id=1) WHERE {expression} IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sync_dirty WHERE key={expression});")
            };
            let mut body=journal(reference);
            if operation=="UPDATE" {body.push_str(&journal("OLD"));}
            if table=="tags" && operation=="UPDATE" {body.push_str("UPDATE sync_dirty SET revision=(SELECT value FROM sync_revision WHERE id=1) WHERE OLD.name!=NEW.name AND key IN (SELECT 'paper:'||paper_id FROM paper_tags WHERE tag_id=NEW.id); INSERT INTO sync_dirty SELECT 'paper:'||paper_id,(SELECT value FROM sync_revision WHERE id=1) FROM paper_tags WHERE tag_id=NEW.id AND OLD.name!=NEW.name AND NOT EXISTS(SELECT 1 FROM sync_dirty WHERE key='paper:'||paper_id);");}
            tx.execute_batch(&format!("DROP TRIGGER IF EXISTS sync_revision_{table}_{operation}; CREATE TRIGGER sync_revision_{table}_{operation} AFTER {operation} ON {table} BEGIN UPDATE sync_revision SET value=value+1 WHERE id=1; {body} END;"))?;
        }
    }
    tx.execute("INSERT OR REPLACE INTO sync_schema VALUES(1,4)",[])?;tx.commit()?;Ok(())
}
pub fn digest(text:&str)->String {format!("{:x}",Sha256::digest(text.as_bytes()))}
#[derive(Default)] pub struct Manager {
    profile:Mutex<Option<Profile>>,state:Mutex<Value>,running:AtomicBool,cancel:AtomicBool,
}
#[derive(Clone,Serialize,Deserialize)] struct Change {key:String,base:Value,value:Value}
#[derive(Clone,Serialize,Deserialize)] struct File {path:String,hash:String,bytes:u64}
#[derive(Serialize,Deserialize)] struct Commit {
    protocol:u32,device:String,sequence:i64,nonce:String,parents:Vec<String>,changes:Vec<Change>,files:Vec<File>,
}
fn private(root:&Path)->PathBuf {root.join(".sync")}
pub(crate) fn cached_object_path(root: &Path, target: &str, hash: &str) -> PathBuf {
    private(root).join(target).join("objects").join(hash)
}
fn work(lib:&Library,p:&Profile)->Result<PathBuf> {let path=private(lib.root()).join(p.target_id());fs::create_dir_all(&path)?;Ok(path)}
fn check_cancel(lib:&Library)->Result<()> {if lib.sync.cancel.load(Ordering::SeqCst) {Err(anyhow!("同步已取消"))}else{Ok(())}}
fn phase(lib:&Library,value:&str){let mut state=lib.sync.state.lock().unwrap();state["phase"]=json!(value);}
fn seen(conn:&Connection,target:&str,id:&str)->Result<bool>{Ok(conn.query_row("SELECT EXISTS(SELECT 1 FROM sync_seen WHERE target=? AND id=?)",params![target,id],|r|r.get(0))?)}
fn record(conn: &Connection, target: &str, id: &str, commit: &Commit, incoming: bool) -> Result<()> {
    for change in &commit.changes {
        let previous: Option<String> = conn.query_row("SELECT value FROM sync_base WHERE target=? AND key=?", params![target, change.key], |row| row.get(0)).optional()?;
        let value = if let Some(previous) = previous.filter(|_| incoming) {
            model::merge(&change.base, &serde_json::from_str(&previous)?, &change.value, false).0
        } else {
            change.value.clone()
        };
        conn.execute("INSERT INTO sync_base VALUES(?,?,?) ON CONFLICT(target,key) DO UPDATE SET value=excluded.value", params![target, change.key, value.to_string()])?;
    }
    for file in &commit.files {conn.execute("INSERT INTO sync_blob_base VALUES(?,?,?,?) ON CONFLICT(target,path) DO UPDATE SET hash=excluded.hash,bytes=excluded.bytes",params![target,file.path,file.hash,file.bytes as i64])?;}
    conn.execute("INSERT OR IGNORE INTO sync_seen VALUES(?,?,?,?)",params![target,id,commit.device,commit.sequence])?;
    Ok(())
}

pub fn is_running(lib: &Library) -> bool {
    lib.sync.running.load(Ordering::SeqCst)
}
fn save_conflict(conn:&Connection,target:&str,commit:&str,key:&str,base:&Value,remote:&Value,paths:&[String])->Result<()> {
    let id=digest(&format!("{target}:{commit}:{key}"));
    conn.execute("INSERT OR IGNORE INTO sync_conflicts VALUES(?,?,?,?,?,?,?)",params![id,target,key,base.to_string(),remote.to_string(),json!(paths).to_string(),now_ms()])?;Ok(())
}

fn keep_valid_directory_tree(
    conn: &Connection, target: &str, commit_id: &str, commit: &Commit,
    before: &BTreeMap<String, Option<String>>,
) -> Result<()> {
    use crate::organization::{directory_parents, invalid_directory_path};
    let moves: BTreeMap<_, _> = commit.changes.iter().filter(|change| change.value.is_object())
        .filter_map(|change| change.key.strip_prefix("category:").map(|id| (id, change))).collect();
    let mut parents = directory_parents(conn)?;
    let mut reverted = BTreeSet::new();
    while let Some((error, path)) = invalid_directory_path(&parents) {
        let Some((id, change)) = path.iter().find_map(|id| {
            let change = moves.get(id.as_str())?;
            let previous = before.get(id).and_then(Option::as_ref);
            let current = parents.get(id).and_then(Option::as_ref);
            (current.is_some() && current != previous && !reverted.contains(id)).then_some((id, *change))
        }) else { return Err(anyhow!("{error}")); };
        let previous = before.get(id).cloned().flatten().filter(|parent| parents.contains_key(parent));
        conn.execute("UPDATE categories SET parent_id=? WHERE id=?", params![previous,id])?;
        parents.insert(id.clone(), previous);
        reverted.insert(id.clone());

        let conflict_id = digest(&format!("{target}:{commit_id}:{}", change.key));
        save_conflict(conn, target, commit_id, &change.key, &change.base, &change.value, &["/parent_id".into()])?;
        conn.execute("UPDATE sync_conflicts SET paths=json_insert(paths,'$[#]','/parent_id') WHERE id=?
            AND NOT EXISTS (SELECT 1 FROM json_each(paths) WHERE value='/parent_id')", [&conflict_id])?;
        for category in path {
            conn.execute("INSERT OR IGNORE INTO sync_directory_conflicts VALUES(?,?)", params![conflict_id,category])?;
        }
    }
    Ok(())
}
pub fn configure(lib:&Library,input:&Value)->Result<Value> {
    if lib.sync.running.load(Ordering::SeqCst){return Err(anyhow!("请等待当前同步结束"));}
    let profile:Profile=serde_json::from_value(input.clone())?;profile.validate()?;
    *lib.sync.profile.lock().unwrap()=Some(profile);status(lib)
}
pub fn status(lib:&Library)->Result<Value> {
    let mut state=lib.sync.state.lock().unwrap().clone();if !state.is_object(){state=json!({"status":"idle"});}
    state["running"]=json!(lib.sync.running.load(Ordering::SeqCst));
    let profile=lib.sync.profile.lock().unwrap();state["configured"]=json!(profile.is_some());
    if let Some(p)=profile.as_ref(){state["conflicts"]=json!(lib.conn().query_row("SELECT COUNT(*) FROM sync_conflicts WHERE target=?",[p.target_id()],|r|r.get::<_,i64>(0))?);}
    Ok(state)
}
pub fn start(lib: &Arc<Library>, test: bool, candidate: Option<&Value>) -> Result<Value> {
    let _maintenance=lib.maintenance.lock().unwrap();
    let profile = match candidate {
        Some(value) if test => {
            let profile: Profile = serde_json::from_value(value.clone())?;
            profile.validate()?;
            profile
        }
        _ => lib.sync.profile.lock().unwrap().clone().ok_or_else(|| anyhow!("请先配置云同步"))?,
    };
    if lib.sync.running.compare_exchange(false,true,Ordering::SeqCst,Ordering::SeqCst).is_err(){return Err(anyhow!("同步正在进行"));}
    lib.sync.cancel.store(false,Ordering::SeqCst);
    let id=Uuid::new_v4().to_string();*lib.sync.state.lock().unwrap()=json!({"id":id,"status":"running","phase":"连接云存储","started_at":now_ms()});
    let worker=Arc::clone(lib);
    if let Err(error)=thread::Builder::new().name("cloud-sync".into()).spawn(move||{
        struct Running<'a>(&'a AtomicBool);
        impl Drop for Running<'_> {
            fn drop(&mut self) { self.0.store(false, Ordering::SeqCst); }
        }
        let _running = Running(&worker.sync.running);
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            if test { connection_test(&worker, &profile) } else { run(&worker, &profile) }
        })).unwrap_or_else(|_| Err(anyhow!("云同步异常中止，请重试")));
        let mut state=worker.sync.state.lock().unwrap();
        match result {Ok(report)=>{state["status"]=json!("completed");state["report"]=report;state["phase"]=json!(if test{"连接测试通过"}else{"同步完成"});},Err(error)=>{state["status"]=json!(if worker.sync.cancel.load(Ordering::SeqCst){"cancelled"}else{"failed"});state["error"]=json!(format!("{error:#}"));}}
        state["finished_at"]=json!(now_ms());
    }) {lib.sync.running.store(false,Ordering::SeqCst);return Err(error.into());}
    Ok(json!({"id":id}))
}
pub fn cancel(lib:&Library)->Value {lib.sync.cancel.store(true,Ordering::SeqCst);json!({"ok":true})}
fn connection_test(lib:&Library,p:&Profile)->Result<Value>{
    let folder=work(lib,p)?;let remote=Remote::new(p,&folder)?;let cancel=&lib.sync.cancel;
    remote.mkdir("checks",cancel)?;
    let name=format!("checks/{}.txt",Uuid::new_v4());let source=folder.join("connection-check.txt");let downloaded=folder.join("connection-check.download");
    let text=Uuid::new_v4().to_string();fs::write(&source,&text)?;remote.upload(&source,&name,cancel)?;remote.download(&name,&downloaded,cancel)?;
    if fs::read_to_string(&downloaded)?!=text{return Err(anyhow!("云端校验失败"));}
    remote.run(&["deletefile".into(),remote.path(&name)],cancel)?;fs::remove_file(source)?;fs::remove_file(downloaded)?;Ok(json!({"read_write_verified":true}))
}
fn device(lib:&Library)->Result<String>{let path=private(lib.root()).join("device-id");if path.is_file(){return Ok(fs::read_to_string(path)?.trim().into());}fs::create_dir_all(private(lib.root()))?;let id=Uuid::new_v4().to_string();fs::write(path,&id)?;Ok(id)}
pub(crate) fn checked_path(root:&Path,path:&str)->Result<PathBuf>{
    if !model::safe_path(path){return Err(anyhow!("拒绝无效的同步文件路径"));}
    let mut current=root.to_path_buf();for component in Path::new(path).components(){current.push(component.as_os_str());if fs::symlink_metadata(&current).is_ok_and(|m|m.file_type().is_symlink()){return Err(anyhow!("同步文件不能通过符号链接指向库外"));}}
    Ok(current)
}
fn inspect_file(root:&Path,path:&str,known:Option<&(u64,String,String)>)->Result<(String,u64,String,bool)> {
    let full=checked_path(root,path)?;let meta=fs::metadata(&full)?;let modified=format!("{:?}",meta.modified()?);
    if let Some((bytes,time,hash))=known {if *bytes==meta.len() && time==&modified {return Ok((hash.clone(),*bytes,modified,false));}}
    Ok((sha256_file(&full)?,meta.len(),modified,true))
}
fn save_cache(lib:&Library,rows:&[(String,u64,String,String)])->Result<()> {
    if rows.is_empty(){return Ok(());}let conn=lib.conn();let tx=conn.unchecked_transaction()?;
    for (path,bytes,modified,hash) in rows {tx.execute("INSERT INTO sync_file_cache VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET bytes=excluded.bytes,modified=excluded.modified,hash=excluded.hash",params![path,*bytes as i64,modified,hash])?;}
    tx.commit()?;Ok(())
}
fn paths(root:&Path,folder:&Path,out:&mut Vec<String>)->Result<()> {
    if !folder.exists(){return Ok(());}
    for entry in fs::read_dir(folder)? {let entry=entry?;let kind=entry.file_type()?;
        if kind.is_symlink(){return Err(anyhow!("同步目录包含符号链接，请改为普通文件"));}
        if kind.is_dir(){paths(root,&entry.path(),out)?;}else if kind.is_file(){let name=entry.file_name().to_string_lossy().to_string();if name.starts_with(".sync-") && name.ends_with(".tmp"){continue;}out.push(entry.path().strip_prefix(root)?.to_string_lossy().replace('\\',"/"));}
    }Ok(())
}
/// R-03: never publish a managed file whose bytes disagree with its version row
/// (replaced/corrupted local PDF).  Repairing requires the original bytes, so the
/// honest action is to stop the sync with an actionable error.
fn verify_managed_sources(lib:&Library)->Result<()> {
    let rows={let conn=lib.conn();let mut stmt=conn.prepare("SELECT rel_path,sha256 FROM versions WHERE rel_path NOT LIKE '/%' AND rel_path NOT LIKE 'files/legacy-%'")?;let mapped=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?;mapped.collect::<rusqlite::Result<Vec<_>>>()?};
    for (rel,expected) in rows {
        if !model::safe_path(&rel){return Err(anyhow!("库中有无效附件路径：{rel}"));}
        let path=lib.root().join(&rel);
        if !path.is_file(){return Err(anyhow!("托管附件缺失：{rel}。请重新导入原始 PDF 后再同步"));}
        let actual=sha256_file(&path)?;
        if actual!=expected {return Err(anyhow!("本机托管 PDF 内容与题录登记不符：{rel}（应为 {expected}，实际 {actual}）。请重新导入原始 PDF 后再同步"));}
    }
    Ok(())
}

fn normalize_external(lib:&Library)->Result<()> {
    // A portable replica cannot point at another computer's absolute paths.
    // Copy linked attachments into the managed library before publishing.
    let items={let conn=lib.conn();let mut stmt=conn.prepare("SELECT id,rel_path,sha256,paper_id FROM versions WHERE rel_path LIKE '/%' OR substr(rel_path,2,1)=':' OR substr(rel_path,1,1)=char(92)")?;let items=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;items};
    for (id,path,old_sha,paper_id) in items {
        check_cancel(lib)?;
        if Path::new(&path).is_absolute(){
            let source=Path::new(&path);let sha=sha256_file(source).with_context(||format!("外链 PDF 不可用：{path}"))?;let rel=format!("files/{sha}.pdf");
            let (pages, text) = if sha != old_sha {
                let (meta, text) = crate::pdfmeta::inspect(source).with_context(||format!("无法读取更新后的外链 PDF：{path}"))?;
                (meta.pages, Some(text))
            } else {
                (crate::pdfmeta::validate_for_import(source).with_context(||format!("无法读取外链 PDF：{path}"))?, None)
            };
            let dest=lib.root().join(&rel);
            // Content addressing means the old managed file under a *different*
            // hash can be stale; never trust its presence, verify its bytes.
            if !dest.is_file() || sha256_file(&dest).ok().as_deref()!=Some(sha.as_str()) {
                fs::create_dir_all(lib.root().join("files"))?;
                crate::library::copy_verified_pdf(lib.root(),source,&dest,&sha)?;
            }
            // WIDE-03: the version row and its page geometry describe the bytes
            // that were imported. A linked file may have been edited since (new
            // sha, byte length and page count), so rebind the row to the copy
            // instead of only swapping its path.
            let bytes=fs::metadata(&dest)?.len() as i64;
            let conn=lib.conn();let tx=conn.unchecked_transaction()?;
            if old_sha==sha {
                tx.execute("UPDATE versions SET rel_path=?,sha256=?,bytes=?,pages=? WHERE id=? AND rel_path=?",params![rel,sha,bytes,pages,id,path])?;
                tx.execute("UPDATE zotero_files SET rel_path=?,status='copied' WHERE version_id=? AND rel_path=?",params![rel,id,path])?;
            } else {
                // WIDE-03 retest: new bytes must get a NEW version identity.  The
                // old version row (and its annotations/blocks) stays historical;
                // reusing its id would point old annotations at the new page.
                let new_id=Uuid::new_v4().to_string();
                tx.execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,lang,engine,model,created_at,source_version_id,page_map) SELECT ?,paper_id,kind,?,?,?,?,lang,engine,model,created_at,source_version_id,NULL FROM versions WHERE id=?",params![new_id,sha,rel,pages,bytes,id])?;
                Library::index_coarse_text(&tx, &paper_id, &new_id, text.as_deref().unwrap_or_default())?;
                let old_rel=crate::library::historical_pdf_path(&old_sha);
                crate::library::preserve_historical_pdf(lib.root(),&old_sha,&lib.root().join(&old_rel))?;
                tx.execute("UPDATE versions SET rel_path=? WHERE id=?",params![old_rel,id])?;
                tx.execute("UPDATE zotero_files SET version_id=?,rel_path=?,status='copied' WHERE version_id=?",params![new_id,rel,id])?;
                tx.execute("UPDATE papers SET digest_json=NULL,digest_version_id=NULL WHERE id=? AND digest_version_id=?",params![paper_id,id])?;
            }
            tx.commit()?;
        }else if !model::safe_path(&path){return Err(anyhow!("库中有无效 PDF 路径"));}
    }
    let items={let conn=lib.conn();let mut stmt=conn.prepare("SELECT id,rel_path FROM zotero_files WHERE rel_path LIKE '/%' OR substr(rel_path,2,1)=':' OR substr(rel_path,1,1)=char(92)")?;let items=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;items};
    for (id,path) in items {if Path::new(&path).is_absolute(){check_cancel(lib)?;let source=Path::new(&path);let name=source.file_name().ok_or_else(||anyhow!("invalid linked attachment"))?.to_string_lossy().to_string();
        let rel=if crate::snapshot::is_html(source) {
            let snapshot=crate::snapshot::Snapshot::read(source)?;
            let directory=PathBuf::from("files").join(format!("zotero-{}",snapshot.hash()?));
            snapshot.copy_to(&lib.root().join(&directory))?;
            directory.join(&name)
        } else {
            let sha=sha256_file(source).with_context(||format!("外链附件不可用：{path}"))?;
            let rel=PathBuf::from("files").join(&sha).join(&name);let dest=lib.root().join(&rel);fs::create_dir_all(dest.parent().unwrap())?;
            if !dest.exists(){fs::copy(source,&dest)?;}
            rel
        };
        lib.conn().execute("UPDATE zotero_files SET rel_path=?,status='copied' WHERE id=? AND rel_path=?",params![rel.to_string_lossy().replace('\\',"/"),id,path])?;
    }}Ok(())
}
fn stage_blob(lib:&Library,folder:&Path,file:&File)->Result<()> {
    if file.hash.len()!=64 || !file.hash.chars().all(|c|c.is_ascii_hexdigit()){return Err(anyhow!("无效的待上传文件哈希"));}
    let stage=folder.join("upload-objects").join(&file.hash[..2]);fs::create_dir_all(&stage)?;let dest=stage.join(&file.hash);
    if dest.is_file() && sha256_file(&dest)?==file.hash{return Ok(());}
    if dest.exists(){fs::remove_file(&dest)?;}
    let temporary=stage.join(format!("{}.part",Uuid::new_v4()));let source=checked_path(lib.root(),&file.path)?;fs::copy(source,&temporary)?;
    if sha256_file(&temporary)?!=file.hash {let _=fs::remove_file(temporary);return Err(anyhow!("文件在同步过程中发生变化，请重试"));}
    fs::rename(temporary,dest)?;Ok(())
}
fn blob_is_intact(path:&Path,file:&File)->bool {
    fs::metadata(path).ok().is_some_and(|meta|meta.len()==file.bytes)
        && sha256_file(path).ok().as_deref()==Some(file.hash.as_str())
}
fn ensure_blob(remote:&Remote,folder:&Path,file:&File,cancel:&AtomicBool)->Result<PathBuf> {
    if file.hash.len()!=64 || !file.hash.chars().all(|c|c.is_ascii_hexdigit()) || !model::safe_path(&file.path){return Err(anyhow!("无效的远端文件清单"));}
    let cache=folder.join("objects");fs::create_dir_all(&cache)?;let dest=cache.join(&file.hash);
    // R-03: a cached object is untrusted input; discard corrupted bytes instead
    // of materializing them into the library.
    if blob_is_intact(&dest,file) {return Ok(dest);}
    if dest.exists() {fs::remove_file(&dest)?;}
    if !dest.exists(){let tmp=cache.join(format!("{}.part",file.hash));remote.download(&format!("objects/{}/{}",&file.hash[..2],file.hash),&tmp,cancel)?;
        if fs::metadata(&tmp)?.len()!=file.bytes || sha256_file(&tmp)?!=file.hash {let _=fs::remove_file(tmp);return Err(anyhow!("远端附件校验失败，未覆盖本地文件"));}fs::rename(tmp,&dest)?;
    }Ok(dest)
}
fn materialize(root:&Path,path:&str,blob:&Path)->Result<()> {
    let dest=checked_path(root,path)?;let parent=dest.parent().unwrap();fs::create_dir_all(parent)?;let temporary=parent.join(format!(".sync-{}.tmp",Uuid::new_v4()));
    fs::copy(blob,&temporary)?;
    if let Err(error) = fs::rename(&temporary, dest) {
        let _ = fs::remove_file(temporary);
        return Err(error.into());
    }
    Ok(())
}
/// Paths still owned by a row. Managed files are content-addressed, so a file
/// without a referencing row is an orphan: the paper it belonged to was merged
/// as deleted on this device.
fn referenced_files(conn:&Connection)->Result<BTreeSet<String>> {
    let mut referenced=BTreeSet::new();
    let mut stmt=conn.prepare("SELECT rel_path FROM versions UNION SELECT rel_path FROM zotero_files WHERE rel_path IS NOT NULL")?;
    for rel in stmt.query_map([],|r|r.get::<_,String>(0))? {let rel=rel?;if model::safe_path(&rel){referenced.insert(rel);}}
    Ok(referenced)
}
fn is_referenced(path:&str,referenced:&BTreeSet<String>)->bool {
    referenced.iter().any(|reference| {
        if reference==path {return true;}
        // Resources of a managed snapshot live beside its main file, e.g.
        // files/<sha>/snapshot.html + files/<sha>/assets/figure.png. Only a
        // nested parent directory (not the bare `files` root) owns a subtree.
        reference.rfind('/').is_some_and(|index| {
            let directory=&reference[..index];
            directory.contains('/') && path.len()>directory.len()+1 && path.starts_with(directory) && path.as_bytes().get(directory.len())==Some(&b'/')
        })
    })
}
/// WIDE-01: after the receiver applies deletion commits, remove managed blobs
/// that no row references any more. Without this a deleted paper's PDF stays on
/// disk on peers (and a fresh replica re-downloads it from historical commits
/// only to delete the paper row). Only content this target knows from sync is
/// reclaimed immediately; unrecorded files get a short grace period so a
/// concurrently importing library never loses a PDF written but not yet linked.
fn cleanup_orphans(lib:&Library,target:&str)->Result<Vec<String>> {
    let (referenced,recorded)={let conn=lib.conn();
        let referenced=referenced_files(&conn)?;
        let mut stmt=conn.prepare("SELECT path FROM sync_blob_base WHERE target=?")?;
        let recorded=stmt.query_map([target],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<BTreeSet<_>>>()?;
        (referenced,recorded)};
    let mut removed=Vec::new();
    for directory in ["files","derived"] {
        let mut local=Vec::new();paths(lib.root(),&lib.root().join(directory),&mut local)?;
        for path in local {
            if is_referenced(&path,&referenced)||!model::safe_path(&path){continue;}
            let full=checked_path(lib.root(),&path)?;
            let young=fs::metadata(&full).ok().and_then(|meta|meta.modified().ok()).and_then(|time|time.elapsed().ok()).is_some_and(|age|age<Duration::from_secs(60));
            if young && !recorded.contains(&path){continue;}
            if fs::remove_file(&full).is_ok() {
                lib.conn().execute("DELETE FROM sync_blob_base WHERE path=?", [&path])?;
                removed.push(path);
            }
        }
    }
    Ok(removed)
}

/// Downloaded objects can be fetched again. Keep the ones backing local files
/// or an unresolved conflict, including conflicts that must resolve offline.
fn cleanup_download_cache(lib: &Library, target: &str, folder: &Path) -> Result<usize> {
    let directory = folder.join("objects");
    if !directory.is_dir() { return Ok(0); }
    let mut keep = BTreeSet::new();
    let cached_paths = {
        let conn = lib.conn();
        let mut conflicts = conn.prepare("SELECT remote FROM sync_conflicts WHERE target=? AND key LIKE 'file:%'")?;
        let rows = conflicts.query_map([target], |row| row.get::<_,String>(0))?;
        for row in rows {
            let remote: Value = serde_json::from_str(&row?)?;
            if let Some(hash) = remote["hash"].as_str() { keep.insert(hash.to_string()); }
        }
        let mut paths = conn.prepare("SELECT path,hash FROM sync_blob_base WHERE target=?")?;
        let rows = paths.query_map([target], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for (path, hash) in cached_paths {
        if model::safe_path(&path) && lib.root().join(path).is_file() { keep.insert(hash); }
    }
    let mut cleaned = 0;
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(hash) = name.to_str() else { continue };
        if hash.len()==64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
            && !keep.contains(hash) && entry.file_type()?.is_file() && fs::remove_file(entry.path()).is_ok() {
            cleaned += 1;
        }
    }
    Ok(cleaned)
}
#[derive(Default)]
struct PulledFiles {
    replacements: Vec<(PathBuf, Option<PathBuf>)>,
    committed: bool,
}

impl PulledFiles {
    fn install(&mut self, root: &Path, path: &str, blob: &Path) -> Result<()> {
        let dest = checked_path(root, path)?;
        let previous = if dest.is_file() {
            let parent = dest.parent().ok_or_else(|| anyhow!("无效文件路径"))?;
            let backup = parent.join(format!(".sync-{}.tmp", Uuid::new_v4()));
            if fs::hard_link(&dest, &backup).is_err() {
                fs::copy(&dest, &backup)?;
            }
            Some(backup)
        } else { None };
        if let Err(error) = materialize(root, path, blob) {
            if let Some(backup) = previous { let _ = fs::remove_file(backup); }
            return Err(error);
        }
        self.replacements.push((dest, previous));
        Ok(())
    }
}

impl Drop for PulledFiles {
    fn drop(&mut self) {
        for (dest, previous) in self.replacements.drain(..).rev() {
            match (self.committed, previous) {
                (true, Some(backup)) => { let _ = fs::remove_file(backup); }
                (false, Some(backup)) => { let _ = fs::rename(backup, dest); }
                (false, None) => { let _ = fs::remove_file(dest); }
                (true, None) => {}
            }
        }
    }
}

fn install_remote_file(
    conn: &Connection, root: &Path, target: &str, id: &str, file: &File, blob: &Path, files: &mut PulledFiles,
) -> Result<()> {
    let dest = checked_path(root, &file.path)?;
    let local = if dest.is_file() {
        json!({"hash":sha256_file(&dest)?,"bytes":fs::metadata(&dest)?.len()})
    } else { Value::Null };
    let incoming = json!({"hash":file.hash,"bytes":file.bytes});
    if local == incoming { return Ok(()); }
    let baseline = conn.query_row(
        "SELECT hash,bytes FROM sync_blob_base WHERE target=? AND path=?", params![target, file.path],
        |row| Ok(json!({"hash":row.get::<_,String>(0)?,"bytes":row.get::<_,i64>(1)?})),
    ).optional()?.unwrap_or(Value::Null);
    if !local.is_null() && local != baseline {
        save_conflict(conn, target, id, &format!("file:{}", file.path), &baseline, &incoming, &[file.path.clone()])?;
    } else {
        files.install(root, &file.path, blob)?;
    }
    Ok(())
}

// Per-document replacement can delete a moved attachment's blocks before
// its new owner is applied. Stage matching blocks inside the pull transaction
// so the receiver keeps PDF text and local OCR regardless of document order.
fn stage_moved_pdf_blocks(conn: &Connection, commit: &Commit) -> Result<()> {
    let versions: Vec<_> = commit.changes.iter()
        .filter_map(|change| change.value["versions"].as_object())
        .flat_map(|versions| versions.values())
        .map(|version| [&version["id"], &version["paper_id"], &version["sha256"], &version["page_map"]])
        .collect();
    conn.execute("CREATE TEMP TABLE IF NOT EXISTS sync_moved_pdf_blocks AS
        SELECT b.*,v.sha256,v.page_map FROM blocks b JOIN versions v ON 0", [])?;
    if !versions.is_empty() {
        // Match the content and page layout of the old and new version. The
        // remote snapshot itself contains no local block or OCR text.
        conn.execute("INSERT INTO temp.sync_moved_pdf_blocks
            SELECT b.*,v.sha256,v.page_map FROM json_each(?) incoming
            JOIN versions v ON v.id=json_extract(incoming.value,'$[0]')
            JOIN blocks b ON b.version_id=v.id AND b.paper_id=v.paper_id
            WHERE v.paper_id<>json_extract(incoming.value,'$[1]')
              AND v.sha256=json_extract(incoming.value,'$[2]')
              AND v.page_map IS json_extract(incoming.value,'$[3]')",
            [serde_json::to_string(&versions)?])?;
    }
    Ok(())
}

fn restore_moved_pdf_blocks(conn: &Connection) -> Result<()> {
    conn.execute("INSERT OR IGNORE INTO blocks(id,paper_id,version_id,page,block_index,kind,bbox,text)
        SELECT b.id,v.paper_id,b.version_id,b.page,b.block_index,b.kind,b.bbox,b.text
        FROM temp.sync_moved_pdf_blocks b JOIN versions v ON v.id=b.version_id
        WHERE v.sha256=b.sha256 AND v.page_map IS b.page_map
          AND (v.translation_coverage IS NULL OR b.page IN (SELECT value FROM json_each(v.translation_coverage)))", [])?;
    conn.execute("DROP TABLE temp.sync_moved_pdf_blocks", [])?;
    Ok(())
}

fn pull_commit(lib:&Library,p:&Profile,remote:&Remote,folder:&Path,id:&str,commit:&Commit)->Result<()> {
    if commit.protocol!=1 || commit.device.is_empty() {return Err(anyhow!("不支持的云同步版本"));}
    for change in &commit.changes {model::validate(&change.key,&change.value)?;model::validate(&change.key,&change.base)?;}
    phase(lib,"下载与校验附件");
    let mut blobs = Vec::with_capacity(commit.files.len());
    for file in &commit.files {
        check_cancel(lib)?;
        blobs.push((file, ensure_blob(remote, folder, file, &lib.sync.cancel)?));
    }
    phase(lib,"合并论文和笔记");let target=p.target_id();
    // Taxonomy precedes papers, preserving foreign-key membership references.
    let mut changes=commit.changes.iter().collect::<Vec<_>>();changes.sort_by_key(|c|(c.key.starts_with("paper:"),c.key.clone()));
    // Apply all directory moves atomically: two valid coordinated moves may
    // temporarily form a cycle if their rows are split across batches.
    let _maintenance = lib.maintenance.lock().unwrap();
    let mut installed = PulledFiles::default();
    let conn = lib.conn();
    let tx = conn.unchecked_transaction()?;
    stage_moved_pdf_blocks(&tx, commit)?;
    let directory_moves = changes.iter().any(|change| change.key.starts_with("category:"));
    let before = directory_moves.then(|| crate::organization::directory_parents(&tx)).transpose()?;
    // A merge can move versions and annotations before the old paper is
    // deleted. Compare deletions against their pre-commit state so an earlier
    // upsert's ownership changes do not look like a concurrent edit.
    let mut paper_deletions = BTreeMap::new();
    for change in changes.iter().filter(|change| change.key.starts_with("paper:") && change.value.is_null()) {
        check_cancel(lib)?;
        let local = model::load(&tx, &change.key)?;
        let (merged, paths) = model::merge(&change.base, &local, &change.value, false);
        paper_deletions.insert(&change.key, (merged != local, merged, paths));
    }
    for change in changes {
        check_cancel(lib)?;
        let (changed, merged, paths) = if let Some(paper) = paper_deletions.remove(&change.key) {
            paper
        } else {
            let local = model::load(&tx, &change.key)?;
            let (merged, paths) = model::merge(&change.base, &local, &change.value, false);
            (merged != local, merged, paths)
        };
        if changed { model::apply(&tx, &change.key, &merged)?; }
        if !paths.is_empty() { save_conflict(&tx, &target, id, &change.key, &change.base, &change.value, &paths)?; }
    }
    if let Some(before) = &before { keep_valid_directory_tree(&tx, &target, id, commit, before)?; }
    restore_moved_pdf_blocks(&tx)?;
    for (file, blob) in blobs {
        check_cancel(lib)?;
        install_remote_file(&tx, lib.root(), &target, id, file, &blob, &mut installed)?;
    }
    check_cancel(lib)?;
    record(&tx, &target, id, commit, true)?;
    tx.commit()?;
    installed.committed = true;
    Ok(())
}
fn publish(lib:&Library,p:&Profile,remote:&Remote,folder:&Path,path:&Path)->Result<()> {
    let bytes=fs::read(path)?;let commit:Commit=serde_json::from_slice(&bytes)?;
    let name=path.file_name().unwrap().to_string_lossy();let group=format!("{:08}",(commit.sequence-1)/512);let id=format!("{}/{group}/{}",commit.device,name);
    // Recreate staging after a restart; an interrupted publish remains queued.
    for file in &commit.files {
        if file.hash.len()!=64 || !file.hash.chars().all(|c|c.is_ascii_hexdigit()){return Err(anyhow!("无效的待上传清单"));}
        let staging=folder.join("upload-objects").join(&file.hash[..2]).join(&file.hash);
        if !staging.exists(){stage_blob(lib,folder,file)?;}
    }
    if folder.join("upload-objects").exists(){phase(lib,"增量上传附件");remote.copy(&folder.join("upload-objects"),"objects",&lib.sync.cancel)?;}
    phase(lib,"发布元数据提交");remote.mkdir(&format!("commits/{}/{group}",commit.device),&lib.sync.cancel)?;
    let key = format!("commits/{id}");
    if let Err(error) = remote.upload(path, &key, &lib.sync.cancel) {
        let prior = folder.join("published-commit.tmp");
        let matches = remote.download(&key, &prior, &lib.sync.cancel).is_ok()
            && fs::read(&prior).is_ok_and(|previous| previous == bytes);
        let _ = fs::remove_file(prior);
        if !matches { return Err(error); }
    }
    {
        let conn = lib.conn();
        let tx = conn.unchecked_transaction()?;
        record(&tx, &p.target_id(), &id, &commit, false)?;
        tx.commit()?;
    }
    fs::remove_file(path)?;
    if folder.join("upload-objects").exists(){fs::remove_dir_all(folder.join("upload-objects"))?;}Ok(())
}

fn index_synced_pdfs(lib: &Library, target: &str) -> Result<(usize, usize, usize)> {
    let candidates = {
        let conn = lib.conn();
        conn.execute("DELETE FROM local_pdf_text_index WHERE version_id NOT IN (SELECT id FROM versions)", [])?;
        let mut query = conn.prepare("SELECT v.id,v.paper_id,v.rel_path,v.sha256,v.page_map,v.bytes
            FROM sync_blob_base b JOIN versions v ON v.rel_path=b.path AND v.sha256=b.hash
            JOIN papers p ON p.id=v.paper_id AND p.deleted_at IS NULL
            WHERE b.target=? AND NOT EXISTS (SELECT 1 FROM local_pdf_text_index i WHERE i.version_id=v.id AND i.sha256=v.sha256)
            ORDER BY v.created_at,v.id")?;
        let rows = query.query_map([target], |row| Ok((row.get::<_,String>(0)?, row.get::<_,String>(1)?,
            row.get::<_,String>(2)?, row.get::<_,String>(3)?, row.get::<_,Option<String>>(4)?, row.get::<_,u64>(5)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let total = candidates.len();
    let (mut indexed, mut needs_ocr, mut failed) = (0, 0, 0);
    for (index, (version, paper, path, hash, page_map, size)) in candidates.into_iter().enumerate() {
        check_cancel(lib)?;
        phase(lib, &format!("正在建立正文索引 {}/{total}", index + 1));
        let attempt = (|| -> Result<Option<bool>> {
            let full = checked_path(lib.root(), &path)?;
            let expected = File { path, hash, bytes: size };
            anyhow::ensure!(blob_is_intact(&full, &expected), "附件缺失或内容不匹配");
            // PDF extraction runs outside the database and maintenance locks.
            let (_, text) = crate::pdfmeta::inspect(&full)?;
            check_cancel(lib)?;
            anyhow::ensure!(blob_is_intact(&full, &expected), "附件在索引期间发生变化");
            let page_map_parsed: Option<Vec<i64>> = page_map.as_deref().map(serde_json::from_str).transpose()?;
            let conn = lib.conn();
            let tx = conn.unchecked_transaction()?;
            let unchanged: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM versions WHERE id=? AND paper_id=? AND sha256=? AND rel_path=? AND page_map IS ?)",
                params![version,paper,expected.hash,expected.path,page_map], |row| row.get(0))?;
            if !unchanged { return Ok(None); }
            let searchable = Library::index_pdf_pages(&tx, &paper, &version, &text, page_map_parsed.as_deref(), true)?;
            tx.commit()?;
            Ok(Some(searchable))
        })();
        check_cancel(lib)?;
        match attempt {
            Ok(Some(true)) => indexed += 1,
            Ok(Some(false)) => needs_ocr += 1,
            Ok(None) | Err(_) => failed += 1,
        }
    }
    Ok((indexed, needs_ocr, failed))
}

fn run(lib:&Library,p:&Profile)->Result<Value> {
    let folder=work(lib,p)?;let target=p.target_id();let remote=Remote::new(p,&folder)?;let device=device(lib)?;let cancel=&lib.sync.cancel;
    remote.mkdir("commits",cancel)?;remote.mkdir("objects",cancel)?;
    let outbox=folder.join("outbox");fs::create_dir_all(&outbox)?;
    // Finish immutable pending uploads before applying commits that depend on them.
    let mut queued=fs::read_dir(&outbox)?.map(|e|e.map(|e|e.path())).collect::<std::io::Result<Vec<_>>>()?;queued.sort();
    for path in queued.into_iter().filter(|p|p.extension().is_some_and(|s|s=="json")){publish(lib,p,&remote,&folder,&path)?;}
    phase(lib,"检查远端变更");let names=remote.list("commits",cancel)?;let inbox=folder.join("inbox");fs::create_dir_all(&inbox)?;
    for entry in fs::read_dir(&inbox)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.len() == 64 && name.bytes().all(|byte| byte.is_ascii_hexdigit()) && entry.file_type()?.is_file() {
            fs::remove_file(entry.path())?;
        }
    }
    let mut commits=BTreeMap::<String,Commit>::new();
    for id in names {
        check_cancel(lib)?;
        if id.split('/').count()!=3 || !id.ends_with(".json") || id.contains("..") || id.contains('\\'){return Err(anyhow!("无效的远端提交路径"));}
        if seen(&lib.conn(),&target,&id)?{continue;}
        let file = inbox.join(digest(&id));
        let bytes = remote.download(&format!("commits/{id}"), &file, cancel).and_then(|()| Ok(fs::read(&file)?));
        let cleanup = fs::remove_file(&file);
        let bytes = bytes?;
        cleanup?;
        let hash=id.rsplit('-').next().unwrap().trim_end_matches(".json");
        if digest(std::str::from_utf8(&bytes)?)!=hash{return Err(anyhow!("远端元数据提交校验失败"));}
        let commit:Commit=serde_json::from_slice(&bytes)?;
        if commit.sequence<1 || !id.starts_with(&format!("{}/{:08}/{:020}-",commit.device,(commit.sequence-1)/512,commit.sequence)){return Err(anyhow!("远端提交标识不一致"));}
        commits.insert(id,commit);
    }
    let mut pulled=0;
    while !commits.is_empty(){
        let ready=commits.iter().find_map(|(id,c)|if c.parents.iter().all(|parent|seen(&lib.conn(),&target,parent).unwrap_or(false)){Some(id.clone())}else{None});
        let Some(id)=ready else{return Err(anyhow!("远端提交依赖暂未完整，请稍后重试"))};
        let commit=commits.remove(&id).unwrap();pull_commit(lib,p,&remote,&folder,&id,&commit)?;pulled+=1;
    }
    // WIDE-01: deletion commits remove the paper row but never the content the
    // peer had already published. Reclaim managed blobs that lost their row.
    let cleaned = {
        let _maintenance = lib.maintenance.lock().unwrap();
        phase(lib,"清理无引用的托管文件");
        let cleaned=cleanup_orphans(lib,&target)?;
        phase(lib,"准备本地变更");normalize_external(lib)?;verify_managed_sources(lib)?;check_cancel(lib)?;
        cleaned
    };
    let (indexed_documents, index_needs_ocr, index_failed) = index_synced_pdfs(lib, &target)?;
    // A separate read transaction gives a coherent WAL view without copying
    // the DB or holding the UI connection's mutex throughout export.
    let source=Connection::open_with_flags(lib.root().join("library.db"),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    source.busy_timeout(Duration::from_secs(10))?;let view=source.unchecked_transaction()?;
    let revision:i64=view.query_row("SELECT value FROM sync_revision WHERE id=1",[],|r|r.get(0))?;
    let previous:Option<i64>=view.query_row("SELECT value FROM sync_export_revision WHERE target=?",[&target],|r|r.get(0)).optional()?;
    let metadata_scanned=previous!=Some(revision);
    let incremental=previous.is_some();
    let docs=if metadata_scanned {
        if let Some(previous)=previous {
            let mut stmt=view.prepare("SELECT key FROM sync_dirty WHERE revision>? ORDER BY key")?;
            let keys=stmt.query_map([previous],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let mut docs=BTreeMap::new();
            if keys.len()>500 {let mut full=model::export(&view)?;for key in keys {let value=full.remove(&key).unwrap_or(Value::Null);docs.insert(key,value);}}
            else {for key in keys {let value=model::load(&view,&key)?;docs.insert(key,value);}}docs
        }else{model::export(&view)?}
    }else{BTreeMap::new()};view.commit()?;
    let metadata_candidates=docs.len();
    let mut changes=vec![];
    if metadata_scanned {
        let read=|r:&rusqlite::Row<'_>|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?));
        let baseline=if incremental {
            let mut stmt=source.prepare("SELECT key,value FROM sync_base WHERE target=? AND key IN (SELECT value FROM json_each(?))")?;
            let rows=stmt.query_map(params![target,json!(docs.keys().collect::<Vec<_>>()).to_string()],read)?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;rows
        }else{let mut stmt=source.prepare("SELECT key,value FROM sync_base WHERE target=?")?;let rows=stmt.query_map([&target],read)?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;rows};
        // Related local moves would recreate the cycle on the peer. Publish
        // the decisions together once the structural conflict is resolved.
        let mut stmt=source.prepare("SELECT key FROM sync_conflicts WHERE target=?1 UNION
            SELECT 'category:'||d.category_id FROM sync_directory_conflicts d JOIN sync_conflicts c ON c.id=d.conflict_id WHERE c.target=?1")?;
        let blocked=stmt.query_map([&target],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<BTreeSet<_>>>()?;
        let keys=if incremental {docs.keys().cloned().collect::<BTreeSet<_>>()}else{baseline.keys().cloned().chain(docs.keys().cloned()).collect()};
        for key in keys {let value=docs.get(&key).cloned().unwrap_or(Value::Null);if blocked.contains(&key){continue;}
            let text=value.to_string();if baseline.get(&key).map(String::as_str).unwrap_or("null")!=text {let base=baseline.get(&key).map(|s|serde_json::from_str(s)).transpose()?.unwrap_or(Value::Null);model::validate(&key,&value)?;changes.push(Change{key,base,value});}}
    }
    let mut local_paths=vec![];for directory in ["files","derived","imports"] {paths(lib.root(),&lib.root().join(directory),&mut local_paths)?;}
    let cache={let mut stmt=source.prepare("SELECT path,bytes,modified,hash FROM sync_file_cache")?;let rows=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,(r.get::<_,i64>(1)? as u64,r.get::<_,String>(2)?,r.get::<_,String>(3)?))))?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;rows};
    let prior_files={let mut stmt=source.prepare("SELECT path,hash FROM sync_blob_base WHERE target=?")?;let rows=stmt.query_map([&target],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;rows};
    let blocked_files={let mut stmt=source.prepare("SELECT key FROM sync_conflicts WHERE target=? AND key LIKE 'file:%'")?;let rows=stmt.query_map([&target],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<BTreeSet<_>>>()?;rows};
    // R-03: a managed file whose bytes no longer match the version row must not
    // be published as that row's content.  Verify every registered path before
    // a commit can be built.
    let registered={let mut stmt=source.prepare("SELECT rel_path,sha256 FROM versions WHERE rel_path NOT LIKE '/%'")?;let rows=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;rows};
    let mut cache_updates=vec![];
    let mut files=vec![];
    for path in local_paths {check_cancel(lib)?;if blocked_files.contains(&format!("file:{path}")){continue;}let(mut hash,bytes,modified,changed)=inspect_file(lib.root(),&path,cache.get(&path))?;
        if let Some(expected)=registered.get(&path){
            let full=checked_path(lib.root(),&path)?;
            hash=sha256_file(&full)?;
            if &hash!=expected {return Err(anyhow!("本机托管 PDF 内容与题录登记不符：{path}（应为 {}，实际 {}）。请重新导入原始 PDF 后再同步",expected,hash));}
        }
        if changed {cache_updates.push((path.clone(),bytes,modified,hash.clone()));if cache_updates.len()>=100{save_cache(lib,&cache_updates)?;cache_updates.clear();}}
        if prior_files.get(&path)!=Some(&hash){let file=File{path,hash,bytes};stage_blob(lib,&folder,&file)?;files.push(file);}
    }
    save_cache(lib,&cache_updates)?;
    let count_changes=changes.len();let count_files=files.len();
    let mut pushed=0;
    if !changes.is_empty() || !files.is_empty() {
        let (parents,sequence)={let conn=lib.conn();let mut stmt=conn.prepare("SELECT id FROM sync_seen WHERE target=? AND (device,sequence) IN (SELECT device,MAX(sequence) FROM sync_seen WHERE target=? GROUP BY device)")?;
            let parents=stmt.query_map(params![target,target],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let sequence:i64=conn.query_row("SELECT COALESCE(MAX(sequence),0)+1 FROM sync_seen WHERE target=? AND device=?",params![target,device],|r|r.get(0))?;(parents,sequence)};
        let commit=Commit{protocol:1,device:device.clone(),sequence,nonce:Uuid::new_v4().to_string(),parents,changes,files};
        let text=serde_json::to_string(&commit)?;let name=format!("{sequence:020}-{}.json",digest(&text));let path=outbox.join(&name);
        let temporary=outbox.join(format!("{name}.part"));fs::write(&temporary,text)?;fs::File::open(&temporary)?.sync_all()?;fs::rename(temporary,&path)?;
        publish(lib,p,&remote,&folder,&path)?;pushed=1;
    }
    lib.conn().execute("INSERT INTO sync_export_revision VALUES(?,?) ON CONFLICT(target) DO UPDATE SET value=excluded.value",params![target,revision])?;
    let cleaned_cache_objects=cleanup_download_cache(lib,&target,&folder)?;
    Ok(json!({"pulled":pulled,"pushed":pushed,"changed_documents":count_changes,"uploaded_files":count_files,"cleaned_files":cleaned.len(),"cleaned_cache_objects":cleaned_cache_objects,"metadata_scanned":metadata_scanned,"metadata_candidates":metadata_candidates,"indexed_documents":indexed_documents,"index_needs_ocr":index_needs_ocr,"index_failed":index_failed}))
}

pub fn conflicts(lib:&Library)->Result<Value> {
    let p=lib.sync.profile.lock().unwrap().clone().ok_or_else(||anyhow!("请先配置云同步"))?;let conn=lib.conn();
    let mut stmt=conn.prepare("SELECT id,key,base,remote,paths,created_at FROM sync_conflicts WHERE target=? ORDER BY created_at,id LIMIT 50")?;
    let rows=stmt.query_map([p.target_id()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,i64>(5)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out=vec![];
    for (id,key,base,remote,paths,created) in rows {
        let local=if key.starts_with("file:"){json!({"file":key.trim_start_matches("file:")})}else{model::load(&conn,&key)?};
        let remote: Value = serde_json::from_str(&remote)?;
        let mut conflict = json!({"id":id,"key":key,"local":local,"remote":remote,"base":serde_json::from_str::<Value>(&base)?,"paths":serde_json::from_str::<Value>(&paths)?,"created_at":created});
        let structural: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sync_directory_conflicts WHERE conflict_id=?)", [&id], |row| row.get(0))?;
        if structural {
            let parent_name = |document: &Value| -> Result<String> {
                let Some(parent) = document["parent_id"].as_str() else { return Ok("顶层目录".into()); };
                Ok(conn.query_row("SELECT name FROM categories WHERE id=?", [parent], |row| row.get(0)).optional()?.unwrap_or_else(|| parent.to_string()))
            };
            conflict["directory"] = json!({"local_parent":parent_name(&local)?,"remote_parent":parent_name(&remote)?});
        }
        out.push(conflict);
    }Ok(json!(out))
}

fn adopt_remote_directory_tree(conn: &Connection, target: &str, preferred: &str, related: &[String]) -> Result<()> {
    use crate::organization::{directory_parents, invalid_directory_path};
    let mut parents = directory_parents(conn)?;
    let mut adjusted = BTreeSet::new();
    while let Some((error, path)) = invalid_directory_path(&parents) {
        let mut adjustment = None;
        for id in path.iter().filter(|id| id.as_str() != preferred && related.contains(id) && !adjusted.contains(*id)) {
            let cloud: Option<String> = conn.query_row("SELECT value FROM sync_base WHERE target=? AND key=?", params![target,format!("category:{id}")], |row| row.get(0)).optional()?;
            let parent = cloud.as_deref().map(serde_json::from_str::<Value>).transpose()?
                .and_then(|row| row["parent_id"].as_str().map(str::to_string));
            if parents.get(id).and_then(Option::as_ref) != parent.as_ref() {
                adjustment = Some((id.clone(), parent.filter(|parent| parents.contains_key(parent) && !path.contains(parent))));
                break;
            }
        }
        // A peer can already know both independently valid moves. In that case
        // there is no earlier cloud parent to restore, so lift a related edge.
        let adjustment = adjustment.or_else(|| path.iter().find(|id| id.as_str() != preferred && related.contains(id)
            && !adjusted.contains(*id) && parents.get(*id).is_some_and(Option::is_some)).map(|id| (id.clone(), None)));
        let Some((id, parent)) = adjustment else { return Err(anyhow!("{error}")); };
        conn.execute("UPDATE categories SET parent_id=? WHERE id=?", params![parent,id])?;
        parents.insert(id.clone(), parent);
        adjusted.insert(id);
    }
    Ok(())
}

pub fn resolve(lib:&Library,id:&str,choice:&str)->Result<Value> {
    let _maintenance=lib.maintenance.lock().unwrap();
    if lib.sync.running.load(Ordering::SeqCst){return Err(anyhow!("请等待当前同步结束后处理冲突"));}
    if !["local","remote"].contains(&choice){return Err(anyhow!("invalid conflict resolution"));}
    let profile=lib.sync.profile.lock().unwrap().clone().ok_or_else(||anyhow!("请先配置云同步"))?;let target=profile.target_id();
    let (key,base,remote):(String,String,String)=lib.conn().query_row("SELECT key,base,remote FROM sync_conflicts WHERE id=? AND target=?",params![id,target],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    let base:Value=serde_json::from_str(&base)?;let incoming:Value=serde_json::from_str(&remote)?;
    if choice=="remote" {
        if let Some(path)=key.strip_prefix("file:") {
            let hash=incoming["hash"].as_str().ok_or_else(||anyhow!("invalid conflict blob"))?;
            anyhow::ensure!(hash.len()==64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()), "无效的冲突文件哈希");
            let bytes=incoming["bytes"].as_u64().ok_or_else(||anyhow!("无效的冲突文件大小"))?;
            let folder=work(lib,&profile)?;
            let file=File{path:path.to_string(),hash:hash.to_string(),bytes};
            let cached=cached_object_path(lib.root(),&target,hash);
            let blob=if blob_is_intact(&cached,&file){cached}else{
                let remote=Remote::new(&profile,&folder)?;
                ensure_blob(&remote,&folder,&file,&AtomicBool::new(false))?
            };
            if sha256_file(&blob)?!=hash{return Err(anyhow!("冲突文件校验失败"));}
            materialize(lib.root(),path,&blob)?;
        }
    }
    let conn=lib.conn();let tx=conn.unchecked_transaction()?;
    let related = {
        let mut stmt = tx.prepare("SELECT category_id FROM sync_directory_conflicts WHERE conflict_id=? ORDER BY category_id")?;
        let rows = stmt.query_map([id], |row| row.get::<_,String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if choice == "remote" && !key.starts_with("file:") {
        let current = model::load(&tx, &key)?;
        let (mut value, _) = model::merge(&base, &current, &incoming, true);
        if let Some(category_id) = key.strip_prefix("category:").filter(|_| !related.is_empty() && value.is_object()) {
            value["parent_id"] = incoming["parent_id"].clone();
            model::apply(&tx, &key, &value)?;
            adopt_remote_directory_tree(&tx, &target, category_id, &related)?;
        } else {
            model::apply(&tx, &key, &value)?;
            crate::organization::validate_tree(&tx)?;
        }
    }
    tx.execute("DELETE FROM sync_conflicts WHERE id=? AND target=?",params![id,target])?;
    // Keeping the local value changes no paper row, but must still schedule
    // its previously suppressed outbound change after the conflict is cleared.
    tx.execute("UPDATE sync_revision SET value=value+1 WHERE id=1",[])?;
    if !key.starts_with("file:"){tx.execute("INSERT OR REPLACE INTO sync_dirty SELECT ?,value FROM sync_revision WHERE id=1",[key])?;}
    for category in related {
        tx.execute("INSERT OR REPLACE INTO sync_dirty SELECT ?,value FROM sync_revision WHERE id=1", [format!("category:{category}")])?;
    }
    tx.commit()?;Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name:&str)->PathBuf {
        let root=std::env::temp_dir().join(format!("moonlight-sync-{name}-{}",Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();root
    }
    /// A tiny valid PDF with `pages` blank pages, built with the same lopdf
    /// version the library uses, so the test never needs a fixture file.
    fn write_pdf(path:&Path,pages:usize) {
        use lopdf::Object;
        let mut doc=lopdf::Document::with_version("1.5");
        let pages_id=doc.new_object_id();
        let mut kids=vec![];
        for _ in 0..pages {
            let page_id=doc.add_object(lopdf::dictionary!{
                "Type"=>"Page","Parent"=>pages_id,
                "MediaBox"=>Object::Array(vec![Object::Integer(0),Object::Integer(0),Object::Integer(612),Object::Integer(792)])});
            kids.push(Object::Reference(page_id));
        }
        doc.objects.insert(pages_id,Object::Dictionary(lopdf::dictionary!{
            "Type"=>"Pages","Kids"=>Object::Array(kids),"Count"=>Object::Integer(pages as i64)}));
        let catalog=doc.add_object(lopdf::dictionary!{"Type"=>"Catalog","Pages"=>Object::Reference(pages_id)});
        doc.trailer.set("Root",Object::Reference(catalog));
        doc.save(path).unwrap();
    }

    #[test] fn linked_pdf_conversion_rebinds_changed_hash_bytes_pages_and_geometry() {
        // WIDE-03: converting a linked PDF must adopt the bytes that are on disk
        // now (sha/bytes/pages), and its old text geometry must not survive.
        let root=temp_root("linked-pdf");
        let lib=Library::new(&root.join("sender")).unwrap();
        let linked=root.join("zotero").join("linked.pdf");fs::create_dir_all(linked.parent().unwrap()).unwrap();
        write_pdf(&linked,1);
        let original_sha=sha256_file(&linked).unwrap();
        {
            let conn=lib.conn();
            conn.execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('p','Linked','',0,0)",[]).unwrap();
            conn.execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,lang,created_at,page_map) VALUES('v','p','source',?1,?2,1,1,'en',0,'[]')",params![original_sha,linked.to_string_lossy().to_string()]).unwrap();
            conn.execute("INSERT INTO blocks(id,paper_id,version_id,page,block_index,kind,bbox,text) VALUES('b','p','v',0,0,'text','[]','old text')",[]).unwrap();
        }
        // The linked file is replaced in Zotero with a two-page revision.
        write_pdf(&linked,2);
        let changed_sha=sha256_file(&linked).unwrap();
        assert_ne!(changed_sha,original_sha);
        let bytes=fs::metadata(&linked).unwrap().len() as i64;
        normalize_external(&lib).unwrap();
        // WIDE-03 retest: a changed linked file gets a NEW version id; the old
        // version and its annotations stay historical rather than pointing at
        // the new page content.
        let (old_sha,old_rel,old_pages):(String,String,i64)=lib.conn().query_row("SELECT sha256,rel_path,pages FROM versions WHERE id='v'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(old_sha,original_sha,"old version keeps its identity");
        assert_eq!(old_pages,1);
        assert!(old_rel.starts_with("files/legacy-"),"{old_rel}");
        assert_eq!(lib.conn().query_row("SELECT COUNT(*) FROM blocks WHERE version_id='v'",[],|r|r.get::<_,i64>(0)).unwrap(),1,"old text stays with the old version");
        let (new_id,sha,rel,pages,stored):(String,String,String,i64,i64)=lib.conn().query_row("SELECT id,sha256,rel_path,pages,bytes FROM versions WHERE paper_id='p' AND sha256=? ORDER BY created_at DESC LIMIT 1",[&changed_sha],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).unwrap();
        assert_ne!(new_id,"v","new bytes must not reuse the old version id");
        assert_eq!(sha,changed_sha);
        assert_eq!(rel,format!("files/{changed_sha}.pdf"));
        assert_eq!(pages,2,"page count must follow the edited source");
        assert_eq!(stored,bytes);
        assert!(lib.root().join(&rel).is_file());
        // The receiver applies the same document and sees both versions.
        let doc=model::load(&lib.conn(),"paper:p").unwrap();
        let received=Library::new(&root.join("receiver")).unwrap();
        {let conn=received.conn();let tx=conn.unchecked_transaction().unwrap();model::apply(&tx,"paper:p",&doc).unwrap();tx.commit().unwrap();}
        let (rsha,rrel,rpages):(String,String,i64)=received.conn().query_row("SELECT sha256,rel_path,pages FROM versions WHERE id=?",[&new_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!((rsha,rrel,rpages),(changed_sha.clone(),format!("files/{changed_sha}.pdf"),2));
        let received_old:i64=received.conn().query_row("SELECT pages FROM versions WHERE id='v'",[],|r|r.get(0)).unwrap();
        assert_eq!(received_old,1,"old version page count stays unchanged");
        drop(received);drop(lib);fs::remove_dir_all(root).unwrap();
    }

    #[test] fn linked_html_snapshot_publishes_assets_and_the_receiver_gets_them() {
        // WIDE-02: a Zotero HTML snapshot references `assets/*`; conversion must
        // publish the whole storage folder, not just the entry HTML.
        let root=temp_root("linked-html");
        let lib=Library::new(&root.join("sender")).unwrap();
        let storage=root.join("zotero").join("storage").join("SNAP0001");
        fs::create_dir_all(storage.join("assets")).unwrap();
        fs::write(storage.join("snapshot.html"),"<p>snapshot</p><img src=\"assets/figure.png\">").unwrap();
        let figure=b"png-bytes".to_vec();
        fs::write(storage.join("assets").join("figure.png"),&figure).unwrap();
        let html=storage.join("snapshot.html");
        {
            let conn=lib.conn();
            conn.execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('p','Snapshot','',0,0)",[]).unwrap();
            conn.execute("INSERT INTO zotero_files(id,paper_id,attachment_key,title,content_type,original_path,rel_path,version_id,status) VALUES('f','p','SNAP0001','snapshot','text/html',?1,?2,NULL,'linked')",params![html.to_string_lossy().to_string(),html.to_string_lossy().to_string()]).unwrap();
        }
        normalize_external(&lib).unwrap();
        let (rel,status):(String,String)=lib.conn().query_row("SELECT rel_path,status FROM zotero_files WHERE id='f'",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(status,"copied");
        // WIDE-02 retest: identical HTML with different assets gets a resource-
        // addressed root rather than a directory keyed by the HTML hash alone.
        assert!(rel.starts_with("files/zotero-")&&rel.ends_with("/snapshot.html"),"{rel}");
        let expected=rel.clone();
        let directory=rel.trim_end_matches("/snapshot.html").to_string();
        let asset=format!("{directory}/assets/figure.png");
        assert!(lib.root().join(&rel).is_file());
        assert_eq!(fs::read(lib.root().join(&asset)).unwrap(),figure);
        // The commit's file list comes from this walk, so the receiver is asked
        // for the resource as well as the HTML.
        let mut listed=Vec::new();paths(lib.root(),&lib.root().join("files"),&mut listed).unwrap();
        listed.sort();
        assert!(listed.contains(&expected),"{listed:?}");
        assert!(listed.contains(&asset),"{listed:?}");
        // Receiver side: materialize what the sender listed and apply the doc.
        let doc=model::load(&lib.conn(),"paper:p").unwrap();
        let received=Library::new(&root.join("receiver")).unwrap();
        for path in &listed {
            let dest=received.root().join(path);fs::create_dir_all(dest.parent().unwrap()).unwrap();
            fs::copy(lib.root().join(path),dest).unwrap();
        }
        {let conn=received.conn();let tx=conn.unchecked_transaction().unwrap();model::apply(&tx,"paper:p",&doc).unwrap();tx.commit().unwrap();}
        let received_rel:String=received.conn().query_row("SELECT rel_path FROM zotero_files WHERE id='f'",[],|r|r.get(0)).unwrap();
        assert_eq!(received_rel,expected);
        assert_eq!(fs::read(received.root().join(&asset)).unwrap(),figure,"receiver must have the snapshot resource");
        drop(received);drop(lib);fs::remove_dir_all(root).unwrap();
    }

    #[test] fn receiver_cleanup_removes_blobs_of_deleted_papers_but_keeps_referenced_files() {
        // WIDE-01: a deletion commit removes the paper row; the managed blob is
        // reclaimed on the receiving device, while files still owned by another
        // paper (or by a snapshot's assets folder) stay.
        let root=temp_root("orphans");
        let lib=Library::new(&root.join("receiver")).unwrap();
        let target="webdav|https://dav.example.test|";
        fs::create_dir_all(lib.root().join("files").join("snap").join("assets")).unwrap();
        fs::write(lib.root().join("files/orphan.pdf"),b"%PDF-orphan").unwrap();
        fs::write(lib.root().join("files/shared.pdf"),b"%PDF-shared").unwrap();
        fs::write(lib.root().join("files/snap/snapshot.html"),b"<p>x</p>").unwrap();
        fs::write(lib.root().join("files/snap/assets/figure.png"),b"png").unwrap();
        {
            let conn=lib.conn();
            for (paper,version,path) in [("p","vp","files/orphan.pdf"),("p","vp2","files/shared.pdf"),("q","vq","files/shared.pdf")] {
                conn.execute("INSERT OR IGNORE INTO papers(id,title,authors,imported_at,updated_at) VALUES(?,'Paper','',0,0)",[paper]).unwrap();
                conn.execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,created_at) VALUES(?1,?2,'source','sha',?3,1,1,0)",params![version,paper,path]).unwrap();
            }
            conn.execute("INSERT INTO zotero_files(id,paper_id,attachment_key,title,content_type,rel_path,status) VALUES('f','q','SNAP','snapshot','text/html','files/snap/snapshot.html','copied')",[]).unwrap();
            for path in ["files/orphan.pdf","files/shared.pdf","files/snap/snapshot.html","files/snap/assets/figure.png"] {
                conn.execute("INSERT INTO sync_blob_base(target,path,hash,bytes) VALUES(?1,?2,'hash',1)",params![target,path]).unwrap();
            }
        }
        {let conn=lib.conn();let tx=conn.unchecked_transaction().unwrap();model::apply(&tx,"paper:p",&Value::Null).unwrap();tx.commit().unwrap();}
        // Applying the metadata commit alone cannot know the library root; the
        // receiver cleanup runs after the commit batch.
        assert!(lib.root().join("files/orphan.pdf").is_file());
        let removed=cleanup_orphans(&lib,target).unwrap();
        assert_eq!(removed,vec!["files/orphan.pdf".to_string()]);
        assert!(!lib.root().join("files/orphan.pdf").exists());
        assert!(lib.root().join("files/shared.pdf").is_file(),"shared by paper q");
        assert!(lib.root().join("files/snap/assets/figure.png").is_file(),"snapshot resource");
        // An unrecorded file inside the grace window may be an in-flight import
        // whose version row is not written yet; never delete it blind.
        fs::write(lib.root().join("files/inflight.pdf"),b"%PDF-inflight").unwrap();
        cleanup_orphans(&lib,target).unwrap();
        assert!(lib.root().join("files/inflight.pdf").is_file());
        drop(lib);fs::remove_dir_all(root).unwrap();
    }

    #[test] fn identical_snapshots_with_different_assets_do_not_share_a_directory() {
        // WIDE-02 retest: same HTML bytes, different assets/figure.png.
        let root=temp_root("linked-html-collision");
        let lib=Library::new(&root.join("sender")).unwrap();
        let html="<p>same</p><img src=\"assets/figure.png\">";
        lib.conn().execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('p','Snapshots','',0,0)",[]).unwrap();
        for (key,image) in [("SNAP1",b"first-image".as_slice()),("SNAP2",b"second-image".as_slice())] {
            let storage=root.join("zotero").join("storage").join(key);
            fs::create_dir_all(storage.join("assets")).unwrap();
            fs::write(storage.join("snapshot.html"),html).unwrap();
            fs::write(storage.join("assets/figure.png"),image).unwrap();
            fs::write(storage.join("unreferenced.txt"),b"must-not-sync").unwrap();
            let file=storage.join("snapshot.html");
            lib.conn().execute("INSERT INTO zotero_files(id,paper_id,attachment_key,title,content_type,original_path,rel_path,version_id,status) VALUES(?, 'p', ?, 'snapshot','text/html',?1,?1,NULL,'linked')",params![file.to_string_lossy().to_string(),key]).unwrap();
        }
        normalize_external(&lib).unwrap();
        let rows:Vec<String>={let conn=lib.conn();let mut st=conn.prepare("SELECT rel_path FROM zotero_files ORDER BY id").unwrap();let mapped=st.query_map([],|r|r.get::<_,String>(0)).unwrap();mapped.filter_map(Result::ok).collect::<Vec<String>>()};
        assert_eq!(rows.len(),2);
        assert_ne!(rows[0],rows[1],"identical HTML with different images must not share a directory: {rows:?}");
        for (index,image) in [b"first-image".as_slice(),b"second-image".as_slice()].iter().enumerate() {
            let dir=Path::new(&rows[index]).parent().unwrap();
            assert_eq!(fs::read(lib.root().join(dir).join("assets/figure.png")).unwrap(),*image);
            assert!(!lib.root().join(dir).join("unreferenced.txt").exists(),"only referenced assets are copied");
        }
        drop(lib);fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn replaced_managed_pdf_is_refused_before_publishing() {
        let root=temp_root("verify-managed");
        let lib=Library::new(&root.join("sender")).unwrap();
        let source=root.join("original.pdf");
        write_pdf(&source,1);
        let sha=sha256_file(&source).unwrap();
        let rel=format!("files/{sha}.pdf");
        fs::create_dir_all(lib.root().join("files")).unwrap();
        fs::copy(&source,lib.root().join(&rel)).unwrap();
        lib.conn().execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('p','P','',0,0)",[]).unwrap();
        lib.conn().execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,lang,created_at) VALUES('v','p','source',?,?,1,1,'en',0)",params![sha,rel]).unwrap();
        // Another valid PDF replaces the managed bytes in place.
        let replacement=root.join("replacement.pdf");
        write_pdf(&replacement,2);
        fs::copy(&replacement,lib.root().join(&rel)).unwrap();
        let error=verify_managed_sources(&lib).unwrap_err().to_string();
        assert!(error.contains("内容与题录登记不符"),"{error}");
        drop(lib);fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn corrupted_cached_blob_is_not_treated_as_intact() {
        let root=temp_root("blob-cache");
        fs::create_dir_all(&root).unwrap();
        let path=root.join("cached");
        fs::write(&path,b"corrupted").unwrap();
        let file=File{path:"files/x.pdf".into(),hash:"0".repeat(64),bytes:12};
        assert!(!blob_is_intact(&path,&file));
        let expected=sha256_file(&path).unwrap();
        let good=File{path:file.path.clone(),hash:expected,bytes:fs::metadata(&path).unwrap().len()};
        assert!(blob_is_intact(&path,&good));
        fs::remove_dir_all(root).unwrap();
    }
}

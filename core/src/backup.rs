//! WAL-aware immutable backup with checksums. Restore always targets a NEW library.
use crate::library::{Library,sha256_file};
use anyhow::{Result,anyhow,ensure};
use rusqlite::{Connection,backup::Backup,params};
use serde_json::{json,Value};
use std::{fs,path::{Path,PathBuf,Component},time::Duration};
use uuid::Uuid;
fn safe_path(p:&str)->bool{!p.is_empty()&&Path::new(p).components().all(|c|matches!(c,Component::Normal(_)))}
fn copy_tree(source:&Path,dest:&Path)->Result<()> {
    fs::create_dir_all(dest)?;
    for item in fs::read_dir(source)?{let item=item?;let ty=item.file_type()?;
        ensure!(!ty.is_symlink(),"备份目录含符号链接");
        if ty.is_dir(){copy_tree(&item.path(),&dest.join(item.file_name()))?;}
        else if ty.is_file(){fs::copy(item.path(),dest.join(item.file_name()))?;}
    }Ok(())
}

/// Direct local resources referenced by an HTML snapshot (src/href), used by
/// backup so two snapshots never collide and unreferenced siblings are omitted.
fn html_refs(html:&Path)->Vec<(String,PathBuf)> {
    let Ok(source)=fs::read_to_string(html) else {return Vec::new();};
    let Ok(re)=regex::Regex::new(r#"(?i)(?:src|href)\s*=\s*["']([^"']+)["']"#) else {return Vec::new();};
    let Some(parent)=html.parent() else {return Vec::new();};
    let mut out=Vec::new();
    for capture in re.captures_iter(&source) {
        let raw=capture[1].trim();
        if raw.is_empty()||raw.starts_with(['#','h','d','/']) {continue;} // http/data/root-relative
        let clean=raw.split(['?','#']).next().unwrap_or(raw).replace('\\',"/");
        let candidate=parent.join(&clean);
        if candidate.is_file()&&!out.iter().any(|(name,_)|name==&clean) {out.push((clean,candidate));}
    }
    out
}
fn copy_html_with_refs(html:&Path,dest_dir:&Path,main_name:&str)->Result<()> {
    fs::create_dir_all(dest_dir)?;
    fs::copy(html,dest_dir.join(main_name))?;
    let Some(parent)=html.parent() else {return Ok(());};
    for (relative,source) in html_refs(html) {
        let target=dest_dir.join(&relative);
        if let Some(dir)=target.parent(){fs::create_dir_all(dir)?;}
        // Keep the resource at its original relative path inside the snapshot.
        let _=parent;
        fs::copy(&source,&target)?;
    }
    Ok(())
}

fn manifest(root:&Path,dir:&Path,files:&mut Vec<Value>)->Result<()> {
    for item in fs::read_dir(dir)?{let item=item?;let ty=item.file_type()?;ensure!(!ty.is_symlink(),"备份中不允许符号链接");
        if ty.is_dir(){manifest(root,&item.path(),files)?;}else if ty.is_file(){
            let p=item.path();let rel=p.strip_prefix(root)?.to_string_lossy().replace('\\',"/");
            if rel=="manifest.json"{continue;}
            files.push(json!({"path":rel,"sha256":sha256_file(&p)?,"bytes":p.metadata()?.len()}));
        }
    }Ok(())
}
pub fn create(lib:&Library,parent:&Path)->Result<Value>{
    let _pin=lib.maintenance.lock().unwrap();
    fs::create_dir_all(parent)?;
    ensure!(!parent.canonicalize()?.starts_with(lib.root().canonicalize()?),"请选择论文库以外的备份目录");
    let id=Uuid::new_v4().to_string();let temp=parent.join(format!(".moonlight-backup-{id}.partial"));let dest=parent.join(format!("MoonlightBackup-{id}"));
    fs::create_dir(&temp)?;
    let result=(||->Result<Value>{
        let mut snapshot=Connection::open(temp.join("library.db"))?;
        {let source=Connection::open_with_flags(lib.root().join("library.db"),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;Backup::new(&source,&mut snapshot)?.run_to_completion(256,Duration::from_millis(2),None)?;}
        let active:i64=snapshot.query_row("SELECT count(*) FROM jobs WHERE status NOT IN ('completed','failed','cancelled')",[],|r|r.get(0))?;
        ensure!(active==0,"请先停止或等待翻译任务完成后备份");
        let paths:Vec<String>={let mut st=snapshot.prepare("SELECT rel_path FROM versions UNION SELECT rel_path FROM zotero_files WHERE rel_path IS NOT NULL AND status IN ('copied','linked')")?;let rows=st.query_map([],|r|r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;rows};
        for rel in paths{
            let source=if Path::new(&rel).is_absolute(){Path::new(&rel).to_path_buf()}else{ensure!(safe_path(&rel),"非法附件路径");lib.root().join(&rel)};
            ensure!(source.is_file(),"备份失败，缺少附件：{}",source.display());
            let is_html=source.extension().is_some_and(|e|e.eq_ignore_ascii_case("html"));
            let name=source.file_name().ok_or_else(||anyhow!("附件缺少文件名"))?.to_string_lossy().to_string();
            let new_rel=if Path::new(&rel).is_absolute(){
                if is_html {
                    // DS-06: include the source identity in the directory so two
                    // snapshots with equal HTML but different images never merge.
                    format!("files/linked-{}/{name}",crate::library::sha256_bytes(source.to_string_lossy().as_bytes()))
                } else {
                    format!("files/linked-{}.{}",sha256_file(&source)?,source.extension().and_then(|e|e.to_str()).filter(|e|e.len()<=12&&e.chars().all(|c|c.is_ascii_alphanumeric())).unwrap_or("bin"))
                }
            }else{rel.clone()};
            let target=temp.join(&new_rel);fs::create_dir_all(target.parent().unwrap())?;
            if is_html {
                // BACKUP-01/DS-06: copy only the resources the HTML references,
                // keeping their relative paths inside a per-snapshot directory.
                copy_html_with_refs(&source,target.parent().unwrap(),&name)?;
            } else {
                fs::copy(&source,&target)?;
            }
            if new_rel!=rel{
                snapshot.execute("UPDATE versions SET rel_path=? WHERE rel_path=?",params![new_rel,rel])?;
                snapshot.execute("UPDATE zotero_files SET rel_path=?,status='copied' WHERE rel_path=?",params![new_rel,rel])?;
            }
        }
        let archives=lib.root().join("imports");if archives.exists(){copy_tree(&archives,&temp.join("imports"))?;}
        // DS-13: preserve the sync work state (seen commits + conflict objects)
        // so a restore does not replay already-merged commits or lose blobs.
        let sync_state=lib.root().join(".sync");if sync_state.is_dir(){copy_tree(&sync_state,&temp.join(".sync"))?;}
        snapshot.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;")?;drop(snapshot);
        let mut files=vec![];manifest(&temp,&temp,&mut files)?;
        let count=files.len();fs::write(temp.join("manifest.json"),serde_json::to_vec_pretty(&json!({"format":"moonlight-backup-v1","files":files}))?)?;
        fs::rename(&temp,&dest)?;Ok(json!({"path":dest,"files":count}))
    })();
    if result.is_err(){let _=fs::remove_dir_all(&temp);}result
}
pub fn restore(source:&Path,parent:&Path)->Result<Value>{
    let data:Value=serde_json::from_slice(&fs::read(source.join("manifest.json"))?)?;
    ensure!(data["format"]=="moonlight-backup-v1","不支持的备份格式");
    let files=data["files"].as_array().ok_or_else(||anyhow!("备份清单缺失"))?;
    ensure!(files.iter().any(|r|r["path"]=="library.db"),"备份数据库缺失");
    fs::create_dir_all(parent)?;
    let id=Uuid::new_v4().to_string();let temp=parent.join(format!(".moonlight-restore-{id}.partial"));let dest=parent.join(format!("MoonlightRestored-{id}"));fs::create_dir(&temp)?;
    let result=(||->Result<Value>{
        for row in files{
            let rel=row["path"].as_str().ok_or_else(||anyhow!("非法备份路径"))?;ensure!(safe_path(rel),"备份路径越界");
            let src=source.join(rel);ensure!(src.canonicalize()?.starts_with(source.canonicalize()?),"备份文件链接越界");
            ensure!(sha256_file(&src)?==row["sha256"].as_str().unwrap_or(""),"备份文件校验失败：{rel}");
            let target=temp.join(rel);fs::create_dir_all(target.parent().unwrap())?;fs::copy(src,&target)?;
            ensure!(sha256_file(&target)?==row["sha256"].as_str().unwrap_or(""),"恢复文件校验失败：{rel}");
        }
        let conn=Connection::open(temp.join("library.db"))?;
        let check:String=conn.query_row("PRAGMA integrity_check",[],|r|r.get(0))?;ensure!(check=="ok","数据库完整性校验失败");
        // DS-13: the backup now carries `.sync` state/blobs, so keep the seen
        // cursors.  Clearing them replayed old commits and manufactured ghost
        // conflicts whose "remote" side was stale content.
        let fk=conn.prepare("PRAGMA foreign_key_check")?.exists([])?;ensure!(!fk,"数据库关系校验失败");
        {let mut st=conn.prepare("SELECT rel_path FROM versions UNION SELECT rel_path FROM zotero_files WHERE rel_path IS NOT NULL AND status IN ('copied','linked')")?;
        let paths=st.query_map([],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for rel in paths{ensure!(safe_path(&rel)&&temp.join(&rel).is_file(),"恢复备份缺少附件或路径非法：{rel}");}}
        drop(conn);
        // Run normal migrations before exposing the restored library.
        let library=Library::new(&temp)?;drop(library);
        fs::rename(&temp,&dest)?;Ok(json!({"path":dest}))
    })();if result.is_err(){let _=fs::remove_dir_all(&temp);}result
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_dir(tag: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("moonlight-backup-{tag}-{}", Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn insert_snapshot(lib: &Library, paper: &str, file_id: &str, key: &str, storage: &Path) {
        lib.conn().execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES(?,?,'',0,0)", params![paper, key]).unwrap();
        lib.conn().execute(
            "INSERT INTO zotero_files(id,paper_id,attachment_key,title,content_type,original_path,rel_path,status) VALUES(?1,?2,?3,'snapshot','text/html',?4,?4,'linked')",
            params![file_id, paper, key, storage.join("snapshot.html").to_string_lossy().to_string()],
        ).unwrap();
    }

    #[test]
    fn backup_keeps_identical_snapshots_and_their_assets_separate() {
        let root = temp_dir("html");
        let lib = Library::new(&root.join("library")).unwrap();
        let mut images = Vec::new();
        for (index, key) in ["SNAP1", "SNAP2"].iter().enumerate() {
            let storage = root.join("zotero").join("storage").join(key);
            fs::create_dir_all(storage.join("assets")).unwrap();
            fs::write(storage.join("snapshot.html"), "<p>same</p><img src=\"assets/figure.png\">").unwrap();
            let image = format!("image-{index}").into_bytes();
            fs::write(storage.join("assets/figure.png"), &image).unwrap();
            fs::write(storage.join("unreferenced.txt"), b"not-referenced").unwrap();
            insert_snapshot(&lib, &format!("p{index}"), &format!("f{index}"), key, &storage);
            images.push(image);
        }
        let backup = create(&lib, &root.join("backups")).unwrap();
        let backup_path = PathBuf::from(backup["path"].as_str().unwrap());
        let manifest: Value = serde_json::from_slice(&fs::read(backup_path.join("manifest.json")).unwrap()).unwrap();
        let listed: Vec<&str> = manifest["files"].as_array().unwrap().iter().filter_map(|row| row["path"].as_str()).collect();
        assert!(!listed.iter().any(|path| path.ends_with("unreferenced.txt")), "unreferenced sibling must not be backed up: {listed:?}");
        let html_rows: Vec<&str> = listed.iter().copied().filter(|path| path.ends_with("snapshot.html")).collect();
        assert_eq!(html_rows.len(), 2);
        assert_ne!(html_rows[0], html_rows[1], "snapshot directories must not collide");
        let restored = restore(&backup_path, &root.join("restored")).unwrap();
        let restored_path = PathBuf::from(restored["path"].as_str().unwrap());
        let mut restored_images = Vec::new();
        for html in html_rows.iter() {
            let figure = Path::new(html).parent().unwrap().join("assets/figure.png");
            restored_images.push(fs::read(restored_path.join(&figure)).unwrap());
        }
        restored_images.sort();
        images.sort();
        assert_eq!(restored_images, images, "each snapshot keeps its own image");
        drop(lib);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn restore_preserves_sync_seen_state_and_objects() {
        let root = temp_dir("sync");
        let lib = Library::new(&root.join("library")).unwrap();
        let object = lib.root().join(".sync/target/objects/ab/abcdef");
        fs::create_dir_all(object.parent().unwrap()).unwrap();
        fs::write(&object, b"blob").unwrap();
        lib.conn().execute("INSERT INTO sync_seen(target,id,device,sequence) VALUES('target','commit-1','device',1)", []).unwrap();
        lib.conn().execute("INSERT INTO sync_export_revision(target,value) VALUES('target',3)", []).unwrap();
        let backup = create(&lib, &root.join("backups")).unwrap();
        let restored = restore(Path::new(backup["path"].as_str().unwrap()), &root.join("restored")).unwrap();
        let restored_lib = Library::new(Path::new(restored["path"].as_str().unwrap())).unwrap();
        let seen: i64 = restored_lib.conn().query_row("SELECT COUNT(*) FROM sync_seen WHERE id='commit-1'", [], |r| r.get(0)).unwrap();
        assert_eq!(seen, 1, "restore must not replay already-seen commits");
        assert!(restored_lib.root().join(".sync/target/objects/ab/abcdef").is_file(), "conflict blobs survive restore");
        let revision: i64 = restored_lib.conn().query_row("SELECT value FROM sync_export_revision WHERE target='target'", [], |r| r.get(0)).unwrap();
        assert_eq!(revision, 3);
        drop(restored_lib);
        drop(lib);
        fs::remove_dir_all(root).unwrap();
    }
}

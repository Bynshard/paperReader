//! WAL-aware immutable backup with checksums. Restore always targets a NEW library.
use crate::library::{historical_pdf_path,Library,sha256_file};
use anyhow::{Result,anyhow,ensure};
use rusqlite::{Connection,backup::Backup,params};
use serde_json::{json,Value};
use std::{collections::BTreeMap,fs,path::{Path,Component},time::Duration};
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

fn manifest(root:&Path,dir:&Path,files:&mut Vec<Value>)->Result<()> {
    for item in fs::read_dir(dir)?{let item=item?;let ty=item.file_type()?;ensure!(!ty.is_symlink(),"备份中不允许符号链接");
        if ty.is_dir(){manifest(root,&item.path(),files)?;}else if ty.is_file(){
            let p=item.path();let rel=p.strip_prefix(root)?.to_string_lossy().replace('\\',"/");
            if rel=="manifest.json"{continue;}
            files.push(json!({"path":rel,"sha256":sha256_file(&p)?,"bytes":p.metadata()?.len()}));
        }
    }Ok(())
}
fn attachment_paths(conn: &Connection) -> Result<BTreeMap<String, Option<String>>> {
    let mut query=conn.prepare("SELECT rel_path,NULL FROM zotero_files WHERE rel_path IS NOT NULL AND status IN ('copied','linked') UNION ALL SELECT rel_path,sha256 FROM versions")?;
    let rows=query.query_map([],|row| Ok((row.get(0)?,row.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<BTreeMap<_,_>>>()?)
}

fn is_historical(rel:&str, sha:Option<&str>)->bool {
    sha.is_some_and(|sha| rel==historical_pdf_path(sha))
}

pub fn create(lib:&Library,parent:&Path)->Result<Value>{
    let _pin=lib.maintenance.lock().unwrap();
    ensure!(!crate::sync::status(lib)?["running"].as_bool().unwrap_or(false),"请先等待同步结束后备份");
    fs::create_dir_all(parent)?;
    ensure!(!parent.canonicalize()?.starts_with(lib.root().canonicalize()?),"请选择论文库以外的备份目录");
    let id=Uuid::new_v4().to_string();let temp=parent.join(format!(".moonlight-backup-{id}.partial"));let dest=parent.join(format!("MoonlightBackup-{id}"));
    fs::create_dir(&temp)?;
    let result=(||->Result<Value>{
        let mut snapshot=Connection::open(temp.join("library.db"))?;
        {let source=Connection::open_with_flags(lib.root().join("library.db"),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;Backup::new(&source,&mut snapshot)?.run_to_completion(256,Duration::from_millis(2),None)?;}
        let active:i64=snapshot.query_row("SELECT count(*) FROM jobs WHERE status NOT IN ('completed','failed','cancelled')",[],|r|r.get(0))?;
        ensure!(active==0,"请先停止或等待翻译任务完成后备份");
        for (rel, sha) in attachment_paths(&snapshot)? {
            let source=if Path::new(&rel).is_absolute(){Path::new(&rel).to_path_buf()}else{ensure!(safe_path(&rel),"非法附件路径");lib.root().join(&rel)};
            if !source.is_file() && is_historical(&rel, sha.as_deref()) { continue; }
            ensure!(source.is_file(),"备份失败，缺少附件：{}",source.display());
            let html=crate::snapshot::is_html(&source).then(|| crate::snapshot::Snapshot::read(&source)).transpose()?;
            let name=source.file_name().ok_or_else(||anyhow!("附件缺少文件名"))?.to_string_lossy().to_string();
            let new_rel=if Path::new(&rel).is_absolute(){
                if let Some(html)=&html {
                    format!("files/zotero-{}/{name}",html.hash()?)
                } else {
                    format!("files/linked-{}.{}",sha256_file(&source)?,source.extension().and_then(|e|e.to_str()).filter(|e|e.len()<=12&&e.chars().all(|c|c.is_ascii_alphanumeric())).unwrap_or("bin"))
                }
            }else{rel.clone()};
            let target=temp.join(&new_rel);fs::create_dir_all(target.parent().unwrap())?;
            if let Some(html)=html {
                html.copy_to(target.parent().unwrap())?;
            } else {
                fs::copy(&source,&target)?;
                ensure!(sha.as_deref().is_none_or(|sha| sha256_file(&target).ok().as_deref()==Some(sha)),
                    "备份失败，PDF 内容与题录登记不符：{}，请重新导入原始附件",source.display());
            }
            if new_rel!=rel{
                snapshot.execute("UPDATE versions SET rel_path=? WHERE rel_path=?",params![new_rel,rel])?;
                snapshot.execute("UPDATE zotero_files SET rel_path=?,status='copied' WHERE rel_path=?",params![new_rel,rel])?;
            }
        }
        let archives=lib.root().join("imports");if archives.exists(){copy_tree(&archives,&temp.join("imports"))?;}
        // DS-13: preserve the sync work state (seen commits + conflict objects)
        // so a restore does not replay already-merged commits or lose blobs.
        // R-05: do NOT copy the whole sync cache — it can still contain bytes of
        // permanently deleted papers.  Only unresolved file-conflict objects are
        // needed to make `resolve(remote)` work after a restore.
        let conflicts={let mut stmt=snapshot.prepare("SELECT target,key,remote FROM sync_conflicts")?;let rows=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;rows};
        for (target,key,remote) in conflicts {
            if !key.starts_with("file:") {continue;}
            let Ok(remote)=serde_json::from_str::<Value>(&remote) else {continue;};
            let Some(hash)=remote["hash"].as_str().filter(|hash|hash.len()==64&&hash.chars().all(|c|c.is_ascii_hexdigit())) else {continue;};
            let from=crate::sync::cached_object_path(lib.root(),&target,hash);
            if !from.is_file() {continue;}
            let to=crate::sync::cached_object_path(&temp,&target,hash);
            fs::create_dir_all(to.parent().unwrap())?;
            fs::copy(&from,&to)?;
            ensure!(sha256_file(&to)?==hash,"同步冲突缓存校验失败：{key}");
        }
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
        // The original library may still be syncing, so a restored copy
        // continues the saved history under its own device identity.
        let device=temp.join(".sync/device-id");
        if device.is_file() {fs::remove_file(device)?;}
        let conn=Connection::open(temp.join("library.db"))?;
        let check:String=conn.query_row("PRAGMA integrity_check",[],|r|r.get(0))?;ensure!(check=="ok","数据库完整性校验失败");
        // DS-13: the backup now carries `.sync` state/blobs, so keep the seen
        // cursors.  Clearing them replayed old commits and manufactured ghost
        // conflicts whose "remote" side was stale content.
        let fk=conn.prepare("PRAGMA foreign_key_check")?.exists([])?;ensure!(!fk,"数据库关系校验失败");
        // Version lineage: a translated version's source_version_id must point
        // at a source attachment belonging to the same paper.  This is not a
        // foreign key, so validate it explicitly before exposing the restore.
        let broken_lineage:i64=conn.query_row("SELECT EXISTS(SELECT 1 FROM versions v WHERE v.source_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM versions s WHERE s.id=v.source_version_id AND s.paper_id=v.paper_id AND s.kind='source'))",[],|r|r.get(0))?;
        ensure!(broken_lineage==0,"备份中的译文版本关联无效");
        for (rel, sha) in attachment_paths(&conn)? {
            ensure!(safe_path(&rel),"恢复备份附件路径非法：{rel}");
            let target=temp.join(&rel);
            if !target.is_file() && is_historical(&rel, sha.as_deref()) { continue; }
            ensure!(target.is_file(),"恢复备份缺少附件：{rel}");
            if let Some(sha)=sha {ensure!(sha256_file(&target)?==sha,"恢复备份 PDF 与登记内容不符：{rel}");}
        }
        drop(conn);
        // Run normal migrations before exposing the restored library.
        let library=Library::new(&temp)?;drop(library);
        fs::rename(&temp,&dest)?;Ok(json!({"path":dest}))
    })();if result.is_err(){let _=fs::remove_dir_all(&temp);}result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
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
    fn restore_rejects_a_broken_translation_source_relation() {
        let root = temp_dir("lineage");
        let lib = Library::new(&root.join("library")).unwrap();
        let pdf = root.join("library/files/x.pdf");
        fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/generated/narrow-column.pdf"), &pdf).unwrap();
        let sha = sha256_file(&pdf).unwrap();
        let len = pdf.metadata().unwrap().len() as i64;
        lib.conn().execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('p','Paper','',0,0)", []).unwrap();
        lib.conn().execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,lang,created_at) VALUES('s','p','source',?,'files/x.pdf',1,?,'en',0)", params![sha, len]).unwrap();
        lib.conn().execute("INSERT INTO versions(id,paper_id,kind,sha256,rel_path,pages,bytes,lang,created_at,source_version_id) VALUES('t','p','translated',?,'files/x.pdf',1,?,'zh',1,'missing-source')", params![sha, len]).unwrap();
        let backup = create(&lib, &root.join("backups")).unwrap();
        let backup_path = PathBuf::from(backup["path"].as_str().unwrap());
        let error = restore(&backup_path, &root.join("restored")).unwrap_err().to_string();
        assert!(error.contains("译文版本关联无效"), "{error}");
        assert!(!root.join("restored").read_dir().map(|mut d| d.next().is_some()).unwrap_or(false), "failed restore must leave no partial library");
        drop(lib);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn restore_preserves_sync_seen_state_and_objects() {
        let root = temp_dir("sync");
        let lib = Library::new(&root.join("library")).unwrap();
        let hash = crate::library::sha256_bytes(b"blob");
        let object = lib.root().join(format!(".sync/target/objects/{hash}"));
        fs::create_dir_all(object.parent().unwrap()).unwrap();
        fs::write(&object, b"blob").unwrap();
        lib.conn().execute("INSERT INTO sync_seen(target,id,device,sequence) VALUES('target','commit-1','device',1)", []).unwrap();
        lib.conn().execute("INSERT INTO sync_export_revision(target,value) VALUES('target',3)", []).unwrap();
        lib.conn().execute("INSERT INTO sync_conflicts(id,target,key,base,remote,paths,created_at) VALUES('c1','target','file:files/x.pdf','null',?,'[\"files/x.pdf\"]',0)", params![serde_json::json!({"hash":hash,"bytes":4}).to_string()]).unwrap();
        // R-05: an orphaned object that no conflict references must not leak into
        // a new backup after the paper was permanently deleted.
        let orphan = lib.root().join(format!(".sync/target/objects/{}", "c".repeat(64)));
        fs::create_dir_all(orphan.parent().unwrap()).unwrap();
        fs::write(&orphan, b"deleted-pdf-bytes").unwrap();
        let backup = create(&lib, &root.join("backups")).unwrap();
        let restored = restore(Path::new(backup["path"].as_str().unwrap()), &root.join("restored")).unwrap();
        let restored_lib = Library::new(Path::new(restored["path"].as_str().unwrap())).unwrap();
        let seen: i64 = restored_lib.conn().query_row("SELECT COUNT(*) FROM sync_seen WHERE id='commit-1'", [], |r| r.get(0)).unwrap();
        assert_eq!(seen, 1, "restore must not replay already-seen commits");
        assert!(restored_lib.root().join(format!(".sync/target/objects/{hash}")).is_file(), "conflict blobs survive restore");
        assert!(!restored_lib.root().join(format!(".sync/target/objects/{}", "c".repeat(64))).exists(), "orphaned deleted bytes must not be backed up");
        let revision: i64 = restored_lib.conn().query_row("SELECT value FROM sync_export_revision WHERE target='target'", [], |r| r.get(0)).unwrap();
        assert_eq!(revision, 3);
        drop(restored_lib);
        drop(lib);
        fs::remove_dir_all(root).unwrap();
    }
}

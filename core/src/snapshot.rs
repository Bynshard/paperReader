use crate::library::{sha256_bytes, sha256_file};
use anyhow::{anyhow, Result};
use regex::Regex;
use reqwest::Url;
use std::{collections::BTreeMap, fs, path::{Component, Path, PathBuf}};

pub fn is_html(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"))
}

/// Snapshot assets live in one content-addressed directory beside the entry page.
pub(crate) fn managed_bundle(rel: &str) -> Option<&str> {
    if !is_html(Path::new(rel)) { return None; }
    fn digest(value: &str) -> bool {
        value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
    }
    let (folder, _) = rel.rsplit_once('/')?;
    let segments: Vec<_> = folder.split('/').collect();
    match segments.as_slice() {
        ["files", dir] if dir.strip_prefix("zotero-").is_some_and(digest) => Some(folder),
        ["imports", "zotero", source, "attachments", item, hash]
            if digest(source) && digest(item) && digest(hash) => Some(folder),
        _ => None,
    }
}

pub struct Snapshot {
    files: BTreeMap<PathBuf, PathBuf>,
}

impl Snapshot {
    pub fn read(main: &Path) -> Result<Self> {
        let filename = main.file_name().ok_or_else(|| anyhow!("网页快照缺少文件名"))?.to_owned();
        let main = main.canonicalize()?;
        let root = main.parent().ok_or_else(|| anyhow!("网页快照缺少父目录"))?;
        let root_url = Url::from_directory_path(root).map_err(|_| anyhow!("网页快照路径无效"))?;
        let url_root = root_url.to_file_path().map_err(|_| anyhow!("网页快照路径无效"))?;
        let mut files = BTreeMap::from([(PathBuf::from(filename), main.clone())]);
        let attributes = Regex::new(r#"(?i)[\s<](srcset|src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))"#)?;
        let css = Regex::new(r#"(?i)(?:\burl\(\s*|@import\s+)(?:"([^"]+)"|'([^']+)'|([^\s)]+))"#)?;
        let mut pending = vec![(main.clone(), vec![main.clone()])];
        while let Some((document, ancestors)) = pending.pop() {
            let base = Url::from_file_path(&document).map_err(|_| anyhow!("网页快照路径无效"))?;
            let bytes = fs::read(&document)?;
            let content = String::from_utf8_lossy(&bytes);
            let mut references = Vec::new();
            // R-07: nested frames/documents are snapshots too.  Scan every HTML
            // document, not just the entry page, so `frame.html` keeps its own
            // images after backup/restore.
            for capture in attributes.captures_iter(&content) {
                let value = (2..=4).find_map(|index| capture.get(index)).unwrap().as_str();
                if capture[1].eq_ignore_ascii_case("srcset") {
                    if !value.trim_start().starts_with("data:") {
                        references.extend(value.split(',').filter_map(|item| item.split_whitespace().next()));
                    }
                } else {
                    references.push(value);
                }
            }
            for capture in css.captures_iter(&content) {
                references.push((1..=3).find_map(|index| capture.get(index)).unwrap().as_str());
            }
            for reference in references {
                let reference = reference.trim();
                if reference.is_empty() || reference.starts_with(['#', '/', '\\']) || reference.contains(':') {
                    continue;
                }
                let Ok(url) = base.join(&reference.replace("&amp;", "&")) else { continue };
                let Ok(path) = url.to_file_path() else { continue };
                let Ok(relative) = path.strip_prefix(&url_root) else { continue };
                if !relative.components().all(|component| matches!(component, Component::Normal(_))) {
                    continue;
                }
                if files.contains_key(relative) {
                    continue;
                }
                let Ok(source) = path.canonicalize() else { continue };
                if !source.starts_with(root) || !source.is_file() {
                    continue;
                }
                if is_html(&path) || path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("css")) {
                    if ancestors.contains(&source) { continue; }
                    let mut next_ancestors = ancestors.clone();
                    next_ancestors.push(source.clone());
                    pending.push((path.clone(), next_ancestors));
                }
                files.insert(relative.to_path_buf(), source);
            }
        }
        Ok(Self { files })
    }

    pub fn hash(&self) -> Result<String> {
        let entries = self.files.iter().map(|(relative, source)| {
            Ok((relative.to_string_lossy().replace('\\', "/"), sha256_file(source)?))
        }).collect::<Result<Vec<_>>>()?;
        Ok(sha256_bytes(&serde_json::to_vec(&entries)?))
    }

    pub fn copy_to(&self, directory: &Path) -> Result<()> {
        fs::create_dir_all(directory)?;
        for (relative, source) in &self.files {
            let target = directory.join(relative);
            fs::create_dir_all(target.parent().unwrap_or(directory))?;
            fs::copy(source, target)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn nested_frames_keep_their_referenced_images() {
        let root = std::env::temp_dir().join(format!("moonlight-snapshot-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("assets")).unwrap();
        fs::write(root.join("index.html"), "<html><body><iframe src=\"frame.html\"></iframe><img src=\"assets/top.png\"></body></html>").unwrap();
        fs::write(root.join("frame.html"), "<html><body><img src=\"assets/inner.png\"></body></html>").unwrap();
        fs::write(root.join("assets/top.png"), b"top").unwrap();
        fs::write(root.join("assets/inner.png"), b"inner").unwrap();
        fs::write(root.join("unreferenced.txt"), b"nope").unwrap();
        let snapshot = Snapshot::read(&root.join("index.html")).unwrap();
        let listed: Vec<String> = snapshot.files.keys().map(|path| path.to_string_lossy().replace('\\', "/")).collect();
        assert!(listed.contains(&"index.html".to_string()), "{listed:?}");
        assert!(listed.contains(&"frame.html".to_string()), "{listed:?}");
        assert!(listed.contains(&"assets/top.png".to_string()), "{listed:?}");
        assert!(listed.contains(&"assets/inner.png".to_string()), "nested frame image missing: {listed:?}");
        assert!(!listed.contains(&"unreferenced.txt".to_string()), "{listed:?}");
        std::fs::remove_dir_all(root).unwrap();
    }
}

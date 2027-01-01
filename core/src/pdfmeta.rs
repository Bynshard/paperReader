//! PDF metadata, coarse text extraction and standard metadata lookups.
//!
//! The renderer sends exact per-page block geometry after PDF.js has parsed a
//! document; this module only needs enough information to import a paper
//! (title/authors/year/DOI, page count, searchable text) before it is opened.
//!
//! Local heuristics only guess. Once a DOI or arXiv id is known the same
//! information can be completed from the arXiv/Crossref registries; that
//! network access is an injected parameter so tests never touch the network.

use crate::library::{now_ms, Library};
use crate::citations::{arxiv, doi, valid_arxiv, valid_doi};
use anyhow::{anyhow, ensure, Result};
use lopdf::{Document, Object};
use regex::Regex;
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use std::path::Path;

#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct PdfMeta {
    pub title: String,
    pub authors: String,
    pub year: Option<String>,
    pub venue: String,
    pub doi: Option<String>,
    pub arxiv: Option<String>,
    pub abstract_text: Option<String>,
    pub pages: i64,
    #[serde(default)]
    pub unextracted_pages: i64,
    #[serde(default)]
    pub failed_text_pages: Vec<usize>,
}

fn info_string(doc: &Document, key: &[u8]) -> Option<String> {
    let info = doc.trailer.get(b"Info").ok()?.as_reference().ok()?;
    let dict = doc.get_dictionary(info).ok()?;
    let value = dict.get(key).ok()?;
    match value {
        Object::String(_, _) => {
            let text = lopdf::decode_text_string(value).ok()?;
            let text = text.trim().to_string();
            if text.is_empty() {
                None
            } else {
                Some(text)
            }
        }
        _ => None,
    }
}

fn regex_capture(patterns: &[(&str, &str)], text: &str) -> Option<String> {
    for (pat, _) in patterns {
        let re = Regex::new(pat).ok()?;
        if let Some(c) = re.captures(text) {
            if let Some(m) = c.get(1) {
                return Some(m.as_str().to_string());
            }
        }
    }
    None
}

fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

// Keep pdf-extract's process-global stdout redirection out of the RPC process.
// One persistent helper amortizes process startup over a whole import session.
// A bounded import queue in main serializes expensive imports; the mutex also
// protects callers from background tasks that inspect an attachment.
#[cfg(not(test))]
pub fn inspect(path: &Path) -> Result<(PdfMeta, String)> {
    use std::io::{BufRead, Write};
    use std::sync::{mpsc, Arc, Mutex, OnceLock};
    use std::time::Duration;
    static WORKER: OnceLock<Mutex<Option<Inspector>>> = OnceLock::new();
    const TIMEOUT: Duration = Duration::from_secs(20);
    let mut slot = WORKER.get_or_init(|| Mutex::new(None)).lock()
        .map_err(|_| anyhow!("PDF inspector lock poisoned"))?;
    if slot.is_none() { *slot = Some(Inspector::start()?); }
    let worker = slot.as_mut().unwrap();
    let child = Arc::clone(&worker.child);
    let result = std::thread::scope(|scope| {
        let (done, finished) = mpsc::sync_channel(1);
        let watchdog = scope.spawn(move || {
            if !matches!(finished.recv_timeout(TIMEOUT), Err(mpsc::RecvTimeoutError::Timeout)) {
                return false;
            }
            if let Ok(mut child) = child.lock() { let _ = child.kill(); }
            true
        });
        let response = (|| -> Result<(PdfMeta, String)> {
            serde_json::to_writer(&mut worker.input, &path.to_string_lossy())?;
            worker.input.write_all(b"\n")?;
            worker.input.flush()?;
            let mut line = String::new();
            ensure!(worker.output.read_line(&mut line)? != 0, "PDF 元数据进程意外退出");
            let validation: Value = serde_json::from_str(&line)?;
            if let Some(error) = validation.get("error").and_then(Value::as_str) {
                return Err(anyhow!("{error}"));
            }
            line.clear();
            ensure!(worker.output.read_line(&mut line)? != 0, "PDF 元数据进程意外退出");
            let value: Value = serde_json::from_str(&line)?;
            if let Some(error) = value.get("error").and_then(Value::as_str) {
                return Err(anyhow!("{error}"));
            }
            Ok(serde_json::from_value(value["result"].clone())?)
        })();
        let _ = done.send(());
        if watchdog.join().unwrap_or_default() {
            return Err(anyhow!("PDF 元数据进程无响应（超过 20 秒），已跳过该文件"));
        }
        response
    });
    if result.is_err() { *slot = None; }
    result
}

#[cfg(not(test))]
struct Inspector {
    /// Shared so the per-request watchdog can kill a wedged child.
    child: std::sync::Arc<std::sync::Mutex<std::process::Child>>,
    input: std::process::ChildStdin,
    output: std::io::BufReader<std::process::ChildStdout>,
}
#[cfg(not(test))]
impl Inspector {
    fn start() -> Result<Self> {
        use std::process::{Command, Stdio};
        let mut command=Command::new(std::env::current_exe()?);
        command.arg("--pdf-metadata-worker").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
        let mut child=command.spawn()?;
        let input = child.stdin.take().unwrap();
        let output = std::io::BufReader::new(child.stdout.take().unwrap());
        Ok(Self { child: std::sync::Arc::new(std::sync::Mutex::new(child)), input, output })
    }
}
#[cfg(not(test))]
impl Drop for Inspector {
    fn drop(&mut self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub fn worker_main() -> Result<()> {
    use std::io::{BufRead, Write};
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let parsed = serde_json::from_str::<String>(&line);
        let mut out = std::io::stdout().lock();
        let path = match parsed {
            Ok(path) => path,
            Err(error) => {
                writeln!(out, "{}", serde_json::json!({"error": error.to_string()}))?;
                out.flush()?;
                continue;
            }
        };
        // Emit a validation line first so callers can distinguish an
        // unreadable/encrypted file from a slow text extraction.
        if let Err(error) = validated_document(Path::new(&path)) {
            writeln!(out, "{}", serde_json::json!({"error": error.to_string()}))?;
            out.flush()?;
            continue;
        }
        writeln!(out, "{}", serde_json::json!({"ok": true}))?;
        out.flush()?;
        let result = inspect_local(Path::new(&path));
        let value = match result {
            Ok(result) => serde_json::json!({"result": result}),
            Err(error) => serde_json::json!({"error": error.to_string()}),
        };
        writeln!(out, "{value}")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
pub fn inspect(path: &Path) -> Result<(PdfMeta, String)> { inspect_local(path) }

/// Title-page/header slice, cut before a references/bibliography heading.
fn header_excerpt(text: &str) -> String {
    let head: String = text.chars().take(3500).collect();
    if let Ok(re) = Regex::new(r"(?im)^\s*(references|bibliography|参考文献)\s*$") {
        if let Some(found) = re.find(&head) {
            return head[..found.start()].to_string();
        }
    }
    head
}

/// LOCAL-03: identifiers come only from the header region.  A labelled DOI wins;
/// otherwise only an early (title-page) DOI is accepted, so a references-only
/// DOI can never become the paper's identity.
fn doi_from_header(header: &str) -> Option<String> {
    Regex::new(r"(?i)\bdoi\s*[:：]?\s*(10\.\d{4,9}/[-._;()/:A-Za-z0-9]+)")
        .ok()
        .and_then(|re| re.captures(header))
        .and_then(|caps| caps.get(1).map(|m| m.as_str().trim_end_matches(['.', ',', ';', ')']).to_string()))
        .or_else(|| {
            let early: String = header.chars().take(1200).collect();
            Regex::new(r"\b10\.\d{4,9}/[-._;()/:A-Za-z0-9]+\b")
                .ok()
                .and_then(|re| re.find(&early).map(|m| m.as_str().trim_end_matches(['.', ',', ';', ')']).to_string()))
        })
}

fn validated_document(path: &Path) -> Result<Document> {
    let doc = Document::load(path).map_err(|error| anyhow!("无法读取 PDF：{error}"))?;
    // DS-10: the parsed encryption dictionary is authoritative.  Scanning raw
    // bytes for `/Encrypt` false-positives on strings and custom page keys.
    if doc.is_encrypted() || doc.trailer.get(b"Encrypt").is_ok() {
        return Err(anyhow!("PDF 已加密或需要密码，请先解密并另存为普通 PDF 再导入"));
    }
    if doc.get_pages().is_empty() {
        return Err(anyhow!("PDF 没有任何可读取的页面"));
    }
    Ok(doc)
}

/// Reusable import validation for callers that only need the page count.
/// Returns the page count of a loadable, unencrypted, non-empty PDF; any error
/// is user-readable and means "do not import or copy this file".
pub fn validate_for_import(path: &Path) -> Result<i64> {
    let doc = validated_document(path)?;
    Ok(doc.get_pages().len() as i64)
}

fn inspect_local(path: &Path) -> Result<(PdfMeta, String)> {
    let doc = validated_document(path)?;
    let page_numbers: Vec<u32> = doc.get_pages().keys().copied().collect();
    let pages = page_numbers.len() as i64;
    let title_meta = info_string(&doc, b"Title");
    let author_meta = info_string(&doc, b"Author");
    let created = info_string(&doc, b"CreationDate").unwrap_or_default();
    // pdf-extract prints recovery diagnostics to stdout; the JSONL protocol
    // owns stdout, so capture-and-discard them while extracting.
    let mut failed_text_pages: Vec<usize> = Vec::new();
    let text = {
        let sink = gag::BufferRedirect::stdout().ok();
        // Preserve real page boundaries. A whole-document string cannot be
        // indexed as page zero without giving the assistant false citations.
        // Extract page-by-page: a CID/CJK font or complex form that panics on
        // one page must not discard text from the other pages. Failed pages
        // are reported so the desktop PDF.js worker can fill them in.
        let mut page_texts: Vec<String> = Vec::with_capacity(page_numbers.len());
        for page_number in page_numbers {
            let mut page_text = String::new();
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let mut output = pdf_extract::PlainTextOutput::new(&mut page_text);
                pdf_extract::output_doc_page(&doc, &mut output, page_number)
            }));
            match outcome {
                Ok(Ok(())) => page_texts.push(page_text),
                _ => {
                    failed_text_pages.push(page_texts.len());
                    page_texts.push(String::new());
                }
            }
        }
        let text = page_texts.join("\u{000c}");
        drop(sink);
        text
    };
    drop(doc);
    let head: String = text.chars().take(6000).collect();
    let head_clean = clean(&head);
    // LOCAL-03: only the title-page/header region may identify the paper.  A
    // DOI that appears exclusively in the references must never be stored as
    // this paper's DOI (it would also poison auto metadata completion).
    let header = header_excerpt(&text);

    let arxiv = regex_capture(&[(r"(?i)arXiv:\s*(\d{4}\.\d{4,5})(v\d+)?", "")], &header);
    let doi = doi_from_header(&header);

    let mut year = arxiv.as_ref().and_then(|id| {
        if id.len() >= 4 {
            let yy: i32 = id[..2].parse().ok()?;
            Some((if yy < 90 { 2000 + yy } else { 1900 + yy }).to_string())
        } else {
            None
        }
    });
    if year.is_none() {
        if let Some(c) = Regex::new(r"D:(\d{4})").ok().and_then(|re| re.captures(&created)) {
            year = c.get(1).map(|m| m.as_str().to_string());
        }
    }
    if year.is_none() {
        year = Regex::new(r"\b(19|20)\d{2}\b")
            .ok()
            .and_then(|re| re.find_iter(&head_clean).map(|m| m.as_str().to_string()).filter(|y| {
                let n: i32 = y.parse().unwrap_or(0);
                (1990..=2030).contains(&n)
            }).max());
    }

    let mut title = title_meta.unwrap_or_default();
    if title.trim().is_empty() || title.to_lowercase().contains("untitled") {
        // No usable Info/Title: pick the most title-like early line.  Academic
        // PDFs put the title near the top, short and usually capitalised,
        // whereas the surrounding lines are copyright notes or author lists.
        let mut best: Option<(f32, String)> = None;
        for (idx, line) in head.lines().take(60).enumerate() {
            let line = line.trim();
            let length = line.chars().count();
            let has_han = line.chars().any(crate::cjk::is_han);
            if length < if has_han { 5 } else { 10 } || length > 90 {
                continue;
            }
            let lower = line.to_lowercase();
            if lower.starts_with("arxiv") || line.contains('@') || lower.starts_with("http") || lower.starts_with("provided") {
                continue;
            }
            let words: Vec<&str> = line.split_whitespace().collect();
            if (!has_han && words.len() < 2) || words.len() > 14 || line.ends_with(',') {
                continue;
            }
            let caps = words.iter().filter(|w| w.chars().next().map(|c| c.is_uppercase()).unwrap_or(false)).count() as f32
                / words.len() as f32;
            let score = caps * 2.0 + if length <= 60 { 1.0 } else { 0.0 } - idx as f32 * 0.02;
            if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
                best = Some((score, line.to_string()));
            }
        }
        title = best.map(|(_, t)| t).unwrap_or_else(|| "Untitled".into());
    }

    let mut authors = author_meta.unwrap_or_default();
    if authors.trim().is_empty() {
        let name_re = Regex::new(r"^[A-ZÀ-Ž][\w.'\-]+(?:\s+[A-ZÀ-Ž][\w.'\-]*){1,3}[∗†‡§¶]*$").unwrap();
        let bad = Regex::new(r"(?i)univers|institut|google|research|brain|department|school|laborator|@|http|www\.").unwrap();
        let mut names: Vec<String> = Vec::new();
        for line in head.lines().take(120) {
            let line = line.trim();
            if line.len() < 4 || line.len() > 70 || bad.is_match(line) || line.chars().any(|c| c.is_ascii_digit()) {
                continue;
            }
            if name_re.is_match(line) && !names.iter().any(|n| n == line) {
                names.push(line.trim_end_matches(['*', '∗', '†', '‡', '§', '¶']).trim().to_string());
            }
            if names.len() >= 10 {
                break;
            }
        }
        authors = names.join(", ");
    }

    let abstract_text = text
        .find("Abstract")
        .or_else(|| text.find("ABSTRACT"))
        .map(|idx| {
            let rest = &text[idx + 8..];
            let cut = rest
                .find("Introduction")
                .or_else(|| rest.find("1 Introduction"))
                .unwrap_or_else(|| rest.char_indices().nth(2000).map(|(i,_)|i).unwrap_or(rest.len()));
            clean(&rest[..cut]).chars().take(1600).collect::<String>()
        })
        .filter(|s| s.len() > 80);

    let venue = Regex::new(r"(?i)(NIPS|NeurIPS|ICLR|ICML|ACL|EMNLP|CVPR|ICCV|AAAI|OSDI|SOSP|SIGCOMM)\s*'?\d{2,4}")
        .ok()
        .and_then(|re| re.find(&head_clean).map(|m| m.as_str().to_string()))
        .unwrap_or_default();

    Ok((
        PdfMeta {
            title: title.trim().to_string(),
            authors: authors.trim().to_string(),
            year,
            venue,
            doi,
            arxiv,
            abstract_text,
            pages,
            unextracted_pages: failed_text_pages.len() as i64,
            failed_text_pages,
        },
        text,
    ))
}

pub fn page_count(path: &Path) -> Result<i64> {
    let doc = Document::load(path)?;
    Ok(doc.get_pages().len() as i64)
}

// ---- standard metadata: arXiv / Crossref --------------------------------

#[derive(Debug, Default, Clone)]
pub struct StandardMeta {
    pub source: String,
    pub title: Option<String>,
    pub authors: Option<String>,
    pub year: Option<String>,
    pub venue: Option<String>,
    pub abstract_text: Option<String>,
    pub doi: Option<String>,
    pub arxiv: Option<String>,
    pub citation_count: Option<i64>,
    pub citation_source: Option<String>,
    pub citation_url: Option<String>,
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn xml_unescape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(idx) = rest.find('&') {
        out.push_str(&rest[..idx]);
        let tail = &rest[idx..];
        let entity_end = tail.find(';').filter(|end| *end <= 10);
        let Some(end) = entity_end else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        let entity = &tail[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => entity.strip_prefix('#').and_then(|number| {
                let code = match number.strip_prefix('x').or_else(|| number.strip_prefix('X')) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => number.parse::<u32>().ok(),
                };
                code.and_then(char::from_u32)
            }),
        };
        match decoded {
            Some(character) => {
                out.push(character);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn atom_entries(xml: &str) -> Vec<&str> {
    let re = match Regex::new(r"(?s)<entry[^>]*>(.*?)</entry>") {
        Ok(re) => re,
        Err(_) => return Vec::new(),
    };
    re.captures_iter(xml).filter_map(|c| c.get(1).map(|m| m.as_str())).collect()
}

fn atom_tag<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let pattern = format!("(?s)<{}[^>]*>(.*?)</{}>", regex::escape(tag), regex::escape(tag));
    Regex::new(&pattern).ok()?.captures(block)?.get(1).map(|m| m.as_str())
}

fn atom_tag_text(block: &str, tag: &str) -> Option<String> {
    atom_tag(block, tag).map(|value| one_line(&xml_unescape(value))).filter(|value| !value.is_empty())
}

fn atom_tag_all<'a>(block: &'a str, tag: &str) -> Vec<&'a str> {
    let pattern = format!("(?s)<{}[^>]*>(.*?)</{}>", regex::escape(tag), regex::escape(tag));
    match Regex::new(&pattern) {
        Ok(re) => re.captures_iter(block).filter_map(|c| c.get(1).map(|m| m.as_str())).collect(),
        Err(_) => Vec::new(),
    }
}

/// arXiv identity from any form of link (`http://arxiv.org/abs/2409.1v2`).
fn arxiv_identity(raw: &str) -> String {
    let text = raw.trim();
    let tail = match text.find("/abs/") {
        Some(index) => &text[index + 5..],
        None => text.strip_prefix("http://arxiv.org/").or_else(|| text.strip_prefix("https://arxiv.org/")).unwrap_or(text),
    };
    crate::citations::arxiv(tail)
}

pub(crate) fn first_text(value: &Value) -> Option<&str> {
    match value {
        Value::String(text) => Some(text.as_str()),
        Value::Array(items) => items.first().and_then(Value::as_str),
        _ => None,
    }
}

/// Strip JATS/HTML markup (`<jats:p>…</jats:p>`) from Crossref abstracts.
fn strip_markup(raw: &str) -> String {
    let tags = Regex::new(r"(?s)</?[A-Za-z][\w:.-]*(?:\s+[^<>]*?)?\s*/?>").unwrap();
    one_line(&xml_unescape(&tags.replace_all(raw, " ")))
}

/// Normalized title used both for duplicate detection and for accepting a
/// Crossref title search: only an exact match may fill fields.
pub fn normalize_title(raw: &str) -> String {
    let mut out = String::new();
    let mut pending_space = false;
    for character in raw.chars().flat_map(char::to_lowercase) {
        if character.is_alphanumeric() {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            pending_space = false;
            out.push(character);
        } else {
            pending_space = true;
        }
    }
    out
}

/// Parse an arXiv Atom feed for exactly `arxiv_id`; never guesses another paper.
pub fn parse_arxiv_atom(xml: &str, arxiv_id: &str) -> Result<StandardMeta> {
    ensure!(xml.contains("<feed") && xml.contains("<entry"), "arXiv 返回内容不是 Atom 结果，未修改资料");
    let wanted = arxiv_identity(arxiv_id);
    let entry = atom_entries(xml)
        .into_iter()
        .find(|entry| atom_tag_text(entry, "id").map(|id| arxiv_identity(&id) == wanted).unwrap_or(false))
        .ok_or_else(|| anyhow!("arXiv 未返回 {arxiv_id}（ID 可能有误），未修改资料"))?;
    let title = atom_tag_text(entry, "title").ok_or_else(|| anyhow!("arXiv 未返回标题，未修改资料"))?;
    let authors = atom_tag_all(entry, "author")
        .iter()
        .filter_map(|author| atom_tag_text(author, "name"))
        .collect::<Vec<_>>()
        .join(", ");
    let published = atom_tag_text(entry, "published").or_else(|| atom_tag_text(entry, "updated"));
    let year = published
        .map(|text| text.chars().take(4).collect::<String>())
        .filter(|year| year.len() == 4 && year.chars().all(|c| c.is_ascii_digit()));
    let abstract_text = atom_tag_text(entry, "summary").filter(|text| text.chars().count() > 80);
    let doi = atom_tag_text(entry, "arxiv:doi")
        .map(|value| crate::citations::doi(&value))
        .filter(|value| crate::citations::valid_doi(value));
    let venue = atom_tag_text(entry, "arxiv:journal_ref").or_else(|| Some("arXiv".to_string()));
    Ok(StandardMeta {
        source: "arXiv".into(),
        title: Some(title),
        authors: (!authors.is_empty()).then_some(authors),
        year,
        venue,
        abstract_text,
        doi: doi.clone(),
        arxiv: Some(wanted),
        citation_count: None,
        citation_source: None,
        citation_url: None,
    })
}

fn crossref_authors(message: &Value) -> Option<String> {
    let authors = message["author"]
        .as_array()?
        .iter()
        .filter_map(|author| {
            let given = author["given"].as_str().map(str::trim).unwrap_or("");
            let family = author["family"].as_str().map(str::trim).unwrap_or("");
            let name = if !given.is_empty() && !family.is_empty() {
                format!("{given} {family}")
            } else if !family.is_empty() {
                family.to_string()
            } else {
                author["name"].as_str().map(str::trim).unwrap_or("").to_string()
            };
            (!name.is_empty()).then_some(name)
        })
        .collect::<Vec<_>>();
    (!authors.is_empty()).then(|| authors.join(", "))
}

fn crossref_year(message: &Value) -> Option<String> {
    for key in ["issued", "published-print", "published-online", "published", "created"] {
        if let Some(parts) = message[key]["date-parts"].as_array().and_then(|parts| parts.first()).and_then(Value::as_array) {
            if let Some(year) = parts.first().and_then(Value::as_i64) {
                if (1000..=2999).contains(&year) {
                    return Some(year.to_string());
                }
            }
        }
        if let Some(year) = message[key]["date-time"].as_str() {
            let year: String = year.chars().take(4).collect();
            if year.len() == 4 && year.chars().all(|c| c.is_ascii_digit()) {
                return Some(year);
            }
        }
    }
    None
}

/// Parse one Crossref `message` object. `expected_doi` pins the identity so a
/// fuzzy response can never overwrite a paper it does not describe.
pub fn parse_crossref_work(value: &Value, expected_doi: Option<&str>) -> Result<StandardMeta> {
    let message = &value["message"];
    ensure!(message.is_object(), "Crossref 返回内容格式无法识别，未修改资料");
    let doi = message["DOI"].as_str().map(crate::citations::doi);
    if let Some(expected) = expected_doi {
        ensure!(doi.as_deref() == Some(expected), "返回的 DOI 不一致，未修改资料");
    }
    let title = first_text(&message["title"]).map(one_line).filter(|title| !title.is_empty())
        .ok_or_else(|| anyhow!("Crossref 未返回标题，未修改资料"))?;
    let title = one_line(&xml_unescape(&title));
    let venue = first_text(&message["container-title"]).map(one_line)
        .or_else(|| message["event"]["name"].as_str().map(one_line))
        .or_else(|| message["publisher"].as_str().map(one_line))
        .map(|venue| one_line(&xml_unescape(&venue)))
        .filter(|venue| !venue.is_empty());
    let abstract_text = message["abstract"].as_str().map(strip_markup).filter(|text| text.chars().count() > 80);
    let citation_count = message["is-referenced-by-count"].as_i64().filter(|count| *count >= 0);
    Ok(StandardMeta {
        source: "Crossref".into(),
        title: Some(title),
        authors: crossref_authors(message),
        year: crossref_year(message),
        venue,
        abstract_text,
        doi: doi.clone(),
        arxiv: None,
        citation_count,
        citation_source: citation_count.map(|_| "Crossref".to_string()),
        citation_url: citation_count.and_then(|_| doi.clone()).map(|identifier| format!("https://doi.org/{identifier}")),
    })
}

fn arxiv_url(identifier: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://export.arxiv.org/api/query")?;
    url.query_pairs_mut().append_pair("id_list", identifier);
    Ok(url.to_string())
}

fn crossref_work_url(identifier: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://api.crossref.org/works/")?;
    url.path_segments_mut().map_err(|_| anyhow!("Crossref URL 无效"))?.pop_if_empty().push(identifier);
    Ok(url.to_string())
}

pub(crate) fn crossref_search_url(title: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://api.crossref.org/works")?;
    url.query_pairs_mut().append_pair("query.bibliographic", title).append_pair("rows", "5");
    Ok(url.to_string())
}

fn semantic_search_url(title: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://api.semanticscholar.org/graph/v1/paper/search")?;
    url.query_pairs_mut()
        .append_pair("query", title)
        .append_pair("limit", "5")
        .append_pair("fields", "title,abstract,authors,year,venue,externalIds,citationCount,url");
    Ok(url.to_string())
}

fn semantic_work_url(kind: &str, identifier: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://api.semanticscholar.org/graph/v1/paper/")?;
    url.path_segments_mut()
        .map_err(|_| anyhow!("Semantic Scholar URL 无效"))?
        .pop_if_empty()
        .push(&format!("{kind}:{identifier}"));
    url.query_pairs_mut()
        .append_pair("fields", "title,abstract,authors,year,venue,externalIds,citationCount,url");
    Ok(url.to_string())
}

pub(crate) fn arxiv_title_search_url(title: &str) -> Result<String> {
    let normalized = normalize_title(title);
    Ok(format!("https://export.arxiv.org/api/query?search_query=ti:\"{normalized}\"&max_results=5"))
}

pub(crate) fn parse_arxiv_title_search(xml: &str, wanted_title: &str) -> Result<StandardMeta> {
    ensure!(xml.contains("<feed") && xml.contains("<entry"), "arXiv 返回内容不是 Atom 结果，未修改资料");
    let wanted = normalize_title(wanted_title);
    let entry = atom_entries(xml)
        .into_iter()
        .find(|entry| atom_tag_text(entry, "title").map(|title| normalize_title(&title) == wanted).unwrap_or(false))
        .ok_or_else(|| anyhow!("arXiv 未找到与该标题完全一致的条目"))?;
    let id = atom_tag_text(entry, "id").ok_or_else(|| anyhow!("arXiv 未返回条目链接，未修改资料"))?;
    let found_id = arxiv_identity(&id);
    parse_arxiv_atom(xml, &found_id)
}

fn parse_semantic_search(value: &Value, wanted_title: &str) -> Result<StandardMeta> {
    let wanted = normalize_title(wanted_title);
    let item = value["data"].as_array()
        .and_then(|items| items.iter().find(|item| normalize_title(item["title"].as_str().unwrap_or("")) == wanted))
        .ok_or_else(|| anyhow!("Semantic Scholar 未找到与该标题完全一致的条目"))?;
    let title = item["title"].as_str().map(one_line).filter(|text| !text.is_empty())
        .ok_or_else(|| anyhow!("Semantic Scholar 未返回标题"))?;
    let authors = item["authors"].as_array().map(|items| items.iter().filter_map(|author| author["name"].as_str()).map(str::trim).filter(|name| !name.is_empty()).collect::<Vec<_>>().join(", "))
        .filter(|text| !text.is_empty());
    let year = item["year"].as_i64().map(|value| value.to_string());
    let venue = item["venue"].as_str().map(one_line).filter(|text| !text.is_empty());
    let abstract_text = item["abstract"].as_str().map(one_line).filter(|text| !text.is_empty());
    let doi = item["externalIds"]["DOI"].as_str().map(crate::citations::doi).filter(|value| valid_doi(value));
    let arxiv = item["externalIds"]["ArXiv"].as_str().map(crate::citations::arxiv).filter(|value| valid_arxiv(value));
    let citation_count = item["citationCount"].as_i64().filter(|count| *count >= 0);
    Ok(StandardMeta {
        source: "Semantic Scholar".into(),
        title: Some(title),
        authors,
        year,
        venue,
        abstract_text,
        doi,
        arxiv,
        citation_count,
        citation_source: citation_count.map(|_| "Semantic Scholar".to_string()),
        citation_url: item["url"].as_str().filter(|url| url.starts_with("https://www.semanticscholar.org/")).map(str::to_string),
    })
}

fn parse_openalex_work(item: &Value, expected_doi: Option<&str>, expected_arxiv: Option<&str>) -> Result<StandardMeta> {
    let item_doi = item["doi"].as_str().map(crate::citations::doi);
    let ids_doi = item["ids"]["doi"].as_str().map(crate::citations::doi);
    let item_arxiv = item["ids"]["arxiv"].as_str().map(crate::citations::arxiv);
    let same_doi = |wanted: &str| item_doi.as_deref() == Some(wanted) || ids_doi.as_deref() == Some(wanted);
    if let Some(expected) = expected_doi {
        let expected = crate::citations::doi(expected);
        let same_arxiv = expected.starts_with("10.48550/arxiv.")
            && arxiv_from_doi(&expected).is_some_and(|derived| item_arxiv.as_deref() == Some(derived.as_str()));
        ensure!(same_doi(&expected) || same_arxiv, "OpenAlex 返回的论文标识不一致");
    }
    if let Some(expected) = expected_arxiv {
        let expected = crate::citations::arxiv(expected);
        let same_arxiv = item_arxiv.as_deref() == Some(expected.as_str());
        ensure!(
            same_arxiv || same_doi(&crate::citations::arxiv_doi(&expected)),
            "OpenAlex 返回的论文标识不一致"
        );
    }
    let title = item["title"].as_str().map(one_line).filter(|text| !text.is_empty())
        .ok_or_else(|| anyhow!("OpenAlex 未返回标题"))?;
    let authors = item["authorships"].as_array()
        .map(|items| items.iter().filter_map(|author| author["author"]["display_name"].as_str())
            .map(str::trim).filter(|name| !name.is_empty()).collect::<Vec<_>>().join(", "))
        .filter(|text| !text.is_empty());
    let year = item["publication_year"].as_i64().map(|value| value.to_string());
    let venue = item["primary_location"]["source"]["display_name"].as_str().map(one_line).filter(|text| !text.is_empty());
    let doi = item_doi.filter(|value| valid_doi(value))
        .or_else(|| ids_doi.filter(|value| valid_doi(value)));
    let arxiv = item_arxiv.filter(|value| valid_arxiv(value));
    let abstract_text = crate::citations::decode_openalex_abstract(&item["abstract_inverted_index"]);
    let citation_count = item["cited_by_count"].as_i64().filter(|count| *count >= 0);
    Ok(StandardMeta {
        source: "OpenAlex".into(),
        title: Some(title),
        authors,
        year,
        venue,
        abstract_text,
        doi,
        arxiv,
        citation_count,
        citation_source: Some("OpenAlex".into()),
        citation_url: item["id"].as_str().filter(|url| url.starts_with("https://openalex.org/")).map(str::to_string),
    })
}

fn parse_openalex_search(value: &Value, wanted_title: &str) -> Result<StandardMeta> {
    let wanted = normalize_title(wanted_title);
    let item = value["results"].as_array()
        .and_then(|items| items.iter().find(|item| normalize_title(item["title"].as_str().unwrap_or("")) == wanted))
        .ok_or_else(|| anyhow!("OpenAlex 未找到与该标题完全一致的条目"))?;
    parse_openalex_work(item, None, None)
}

fn parse_semantic_work(item: &Value, kind: &str, identifier: &str) -> Result<StandardMeta> {
    let external_doi = item["externalIds"]["DOI"].as_str().map(crate::citations::doi);
    let external_arxiv = item["externalIds"]["ArXiv"].as_str().map(crate::citations::arxiv);
    match kind {
        "DOI" => {
            let expected = crate::citations::doi(identifier);
            ensure!(external_doi.as_deref() == Some(expected.as_str()), "Semantic Scholar 返回的论文标识不一致");
        }
        "ARXIV" => {
            let expected = crate::citations::arxiv(identifier);
            ensure!(external_arxiv.as_deref() == Some(expected.as_str()), "Semantic Scholar 返回的论文标识不一致");
        }
        _ => return Err(anyhow!("不支持的 Semantic Scholar 标识类型")),
    }
    let title = item["title"].as_str().map(one_line).filter(|text| !text.is_empty())
        .ok_or_else(|| anyhow!("Semantic Scholar 未返回标题"))?;
    let authors = item["authors"].as_array()
        .map(|items| items.iter().filter_map(|author| author["name"].as_str())
            .map(str::trim).filter(|name| !name.is_empty()).collect::<Vec<_>>().join(", "))
        .filter(|text| !text.is_empty());
    let year = item["year"].as_i64().map(|value| value.to_string());
    let venue = item["venue"].as_str().map(one_line).filter(|text| !text.is_empty());
    let abstract_text = item["abstract"].as_str().map(one_line).filter(|text| !text.is_empty());
    let doi = external_doi.filter(|value| valid_doi(value));
    let arxiv = external_arxiv.filter(|value| valid_arxiv(value));
    let citation_count = item["citationCount"].as_i64().filter(|count| *count >= 0);
    Ok(StandardMeta {
        source: "Semantic Scholar".into(),
        title: Some(title),
        authors,
        year,
        venue,
        abstract_text,
        doi,
        arxiv,
        citation_count,
        citation_source: Some("Semantic Scholar".into()),
        citation_url: item["url"].as_str().filter(|url| url.starts_with("https://www.semanticscholar.org/")).map(str::to_string),
    })
}

/// Citation counts are supplemental metadata. A rate limit or an unavailable
/// provider must never hide an otherwise usable title and abstract.
fn enrich_citation_count(fetch: &impl Fn(&str) -> Result<String>, mut meta: StandardMeta) -> StandardMeta {
    let mut best: Option<(i64, String, String)> = meta.citation_count.map(|count| (
        count,
        meta.citation_source.clone().unwrap_or_default(),
        meta.citation_url.clone().unwrap_or_default(),
    ));
    fn consider(best: &mut Option<(i64, String, String)>, candidate: (i64, String, String)) {
        if best.is_none() || candidate.0 > best.as_ref().unwrap().0 {
            *best = Some(candidate);
        }
    }
    fn incomplete(best: &Option<(i64, String, String)>) -> bool {
        best.is_none() || best.as_ref().is_some_and(|current| current.0 == 0)
    }
    let valid_doi_value = meta.doi.as_deref().filter(|value| valid_doi(value));
    let valid_arxiv_value = meta.arxiv.as_deref().filter(|value| valid_arxiv(value));

    // Step 1: OpenAlex is the broadest source and covers arXiv DOIs as well.
    if let Some(doi) = valid_doi_value {
        if let Ok(candidate) = crate::citations::openalex_by_doi(fetch, doi, meta.arxiv.as_deref(), meta.title.as_deref()) {
            consider(&mut best, candidate);
        }
    }
    if let Some(arxiv) = valid_arxiv_value {
        if incomplete(&best) || meta.doi.is_none() {
            if let Ok(candidate) = crate::citations::openalex_by_arxiv(fetch, arxiv, meta.title.as_deref()) {
                consider(&mut best, candidate);
            }
        }
    }
    // Step 2: Crossref fills gaps for publisher DOIs, unless this record came
    // from Crossref already (its count is already seeded in `best`).
    if let Some(doi) = valid_doi_value {
        if meta.source != "Crossref" && incomplete(&best) {
            if let Ok(candidate) = crate::citations::crossref_citation(fetch, doi) {
                consider(&mut best, candidate);
            }
        }
    }
    // Step 3: Semantic Scholar when nothing non-zero is known yet.
    if incomplete(&best) {
        if let Some(doi) = valid_doi_value {
            if let Ok(candidate) = crate::citations::semantic_citation(fetch, "DOI", doi) {
                consider(&mut best, candidate);
            }
        }
        if let Some(arxiv) = valid_arxiv_value {
            if incomplete(&best) {
                if let Ok(candidate) = crate::citations::semantic_citation(fetch, "ARXIV", arxiv) {
                    consider(&mut best, candidate);
                }
            }
        }
    }
    // Step 4: OpenCitations only when every other source missed entirely.
    if best.is_none() {
        if let Some(doi) = valid_doi_value {
            if let Ok((count, source, url)) = crate::citations::opencitations_by_doi(fetch, doi) {
                if !doi.starts_with("10.48550/arxiv.") || count > 0 {
                    consider(&mut best, (count, source, url));
                }
            }
        } else if let Some(arxiv) = valid_arxiv_value {
            if let Ok((count, source, url)) = crate::citations::opencitations_by_doi(fetch, &crate::citations::arxiv_doi(arxiv)) {
                if count > 0 {
                    consider(&mut best, (count, source, url));
                }
            }
        }
    }
    // Step 5: title-only recovery accepts exact normalized title matches only.
    let title_raw = meta.title.as_deref().map(str::trim).filter(|title| !title.is_empty());
    let wanted_title = title_raw.map(normalize_title).filter(|title| title.chars().count() >= 8);
    if best.is_none() && meta.doi.is_none() && meta.arxiv.is_none() {
        if let (Some(title), Some(wanted)) = (title_raw, wanted_title.as_deref()) {
            let crossref_hit = (|| -> Result<StandardMeta> {
                let body = fetch(&crossref_search_url(title)?)?;
                let value: Value = serde_json::from_str(&body)?;
                let hit = value["message"]["items"].as_array()
                    .and_then(|items| items.iter().find(|item| normalize_title(first_text(&item["title"]).unwrap_or("")) == wanted))
                    .cloned()
                    .ok_or_else(|| anyhow!("Crossref 未找到与该标题完全一致的条目"))?;
                parse_crossref_work(&json!({"message": hit}), None)
            })();
            if let Ok(hit) = crossref_hit {
                if let Some(count) = hit.citation_count {
                    let source = hit.citation_source.clone().unwrap_or_else(|| "Crossref".to_string());
                    let url = hit.citation_url.clone().unwrap_or_else(|| hit.doi.as_deref().map(|doi| format!("https://doi.org/{doi}")).unwrap_or_else(|| "https://doi.org/".to_string()));
                    consider(&mut best, (count, source, url));
                }
                if let Some(doi) = hit.doi.as_deref() {
                    if let Ok(candidate) = crate::citations::openalex_by_doi(fetch, doi, hit.arxiv.as_deref(), Some(title)) {
                        consider(&mut best, candidate);
                    }
                }
            }
            if best.is_none() {
                if let Ok(url) = arxiv_title_search_url(title) {
                    if let Ok(hit) = fetch(&url).and_then(|xml| parse_arxiv_title_search(&xml, title)) {
                        if let Some(arxiv) = hit.arxiv.as_deref() {
                            if let Ok(candidate) = crate::citations::openalex_by_arxiv(fetch, arxiv, Some(title)) {
                                consider(&mut best, candidate);
                            }
                        }
                    }
                }
            }
            if best.is_none() {
                if let Ok(candidate) = crate::citations::openalex_by_title(fetch, title) {
                    consider(&mut best, candidate);
                }
            }
            if best.is_none() {
                if let Ok(url) = semantic_search_url(title) {
                    if let Ok(hit) = fetch(&url).and_then(|body| {
                        let value: Value = serde_json::from_str(&body)?;
                        parse_semantic_search(&value, title)
                    }) {
                        if let Some(count) = hit.citation_count {
                            let source = hit.citation_source.clone().unwrap_or_else(|| "Semantic Scholar".to_string());
                            let url = hit.citation_url.clone().unwrap_or_else(|| "https://www.semanticscholar.org/".to_string());
                            consider(&mut best, (count, source, url));
                        }
                    }
                }
            }
        }
    }
    if let Some((count, source, url)) = best {
        meta.citation_count = Some(count);
        if !source.is_empty() { meta.citation_source = Some(source); }
        if !url.is_empty() { meta.citation_url = Some(url); }
    }
    meta
}

/// arXiv DOIs (`10.48550/arXiv.2409.19256`) name the paper they describe.
fn arxiv_from_doi(identifier: &str) -> Option<String> {
    let tail = identifier.strip_prefix("10.48550/arxiv.")?;
    let tail = crate::citations::arxiv(tail);
    crate::citations::valid_arxiv(&tail).then_some(tail)
}

/// Injected HTTP GET returning the response body.
fn lookup(fetch: &impl Fn(&str) -> Result<String>, doi_id: Option<&str>, arxiv_id: Option<&str>, title: &str) -> Result<StandardMeta> {
    let mut failures: Vec<String> = Vec::new();
    if let Some(identifier) = arxiv_id {
        match fetch(&arxiv_url(identifier)?).and_then(|xml| parse_arxiv_atom(&xml, identifier)) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("arXiv：{error}")),
        }
        let openalex_doi = crate::citations::arxiv_doi(identifier);
        match crate::citations::openalex_work_full_url(&openalex_doi)
            .and_then(|url| fetch(&url))
            .and_then(|body| {
                let value: Value = serde_json::from_str(&body)?;
                parse_openalex_work(&value, None, Some(identifier))
            }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("OpenAlex：{error}")),
        }
        match semantic_work_url("ARXIV", identifier)
            .and_then(|url| fetch(&url))
            .and_then(|body| {
                let value: Value = serde_json::from_str(&body)?;
                parse_semantic_work(&value, "ARXIV", identifier)
            }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("Semantic Scholar：{error}")),
        }
    }
    if let Some(identifier) = doi_id {
        let attempt = fetch(&crossref_work_url(identifier)?).and_then(|body| {
            let value: Value = serde_json::from_str(&body)?;
            parse_crossref_work(&value, Some(identifier))
        });
        match attempt {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("Crossref：{error}")),
        }
        let derived_arxiv = arxiv_from_doi(identifier);
        match crate::citations::openalex_work_full_url(identifier)
            .and_then(|url| fetch(&url))
            .and_then(|body| {
                let value: Value = serde_json::from_str(&body)?;
                parse_openalex_work(&value, Some(identifier), derived_arxiv.as_deref())
            }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("OpenAlex：{error}")),
        }
        if let Some(derived) = derived_arxiv {
            match fetch(&arxiv_url(&derived)?).and_then(|xml| parse_arxiv_atom(&xml, &derived)) {
                Ok(meta) => return Ok(meta),
                Err(error) => failures.push(format!("arXiv：{error}")),
            }
        }
        match semantic_work_url("DOI", identifier)
            .and_then(|url| fetch(&url))
            .and_then(|body| {
                let value: Value = serde_json::from_str(&body)?;
                parse_semantic_work(&value, "DOI", identifier)
            }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("Semantic Scholar：{error}")),
        }
    }
    // No identifier (or both registries missed): only an exact title match is
    // accepted, so a similar-looking paper can never rewrite this record.
    if arxiv_id.is_none() && doi_id.is_none() {
        ensure!(!title.is_empty(), "缺少 DOI/arXiv ID 且标题为空，请先编辑资料");
        let wanted = normalize_title(title);
        ensure!(wanted.chars().count() >= 8, "标题太短，无法可靠匹配；请先填写 DOI/arXiv ID");
        match fetch(&crossref_search_url(title)?).and_then(|body| {
            let value: Value = serde_json::from_str(&body)?;
            let hit = value["message"]["items"]
                .as_array()
                .and_then(|items| items.iter().find(|item| normalize_title(first_text(&item["title"]).unwrap_or("")) == wanted))
                .cloned()
                .ok_or_else(|| anyhow!("Crossref 未找到与该标题完全一致的条目"))?;
            parse_crossref_work(&json!({"message": hit}), None)
        }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("Crossref：{error}")),
        }
        match fetch(&arxiv_title_search_url(title)?).and_then(|xml| parse_arxiv_title_search(&xml, title)) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("arXiv：{error}")),
        }
        match crate::citations::openalex_title_search_url(title).and_then(|url| fetch(&url)).and_then(|body| {
            let value: Value = serde_json::from_str(&body)?;
            parse_openalex_search(&value, title)
        }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("OpenAlex：{error}")),
        }
        match fetch(&semantic_search_url(title)?).and_then(|body| {
            let value: Value = serde_json::from_str(&body)?;
            parse_semantic_search(&value, title)
        }) {
            Ok(meta) => return Ok(meta),
            Err(error) => failures.push(format!("Semantic Scholar：{error}")),
        }
        return Err(anyhow!("标准元数据补全失败：{}；可稍后重试或使用学术搜索链接", failures.join("；")));
    }
    Err(anyhow!("标准元数据补全失败：{}；可稍后重试或手动编辑资料", failures.join("；")))
}

fn reference_title(raw: &str) -> String {
    let cleaned = Regex::new(r"(?i)\b(?:doi\s*:\s*)?10\.\d{4,9}/[-._;()/:A-Za-z0-9]+|https?://\S+|arxiv\s*:\s*\S+")
        .map(|re| re.replace_all(raw, " ").into_owned())
        .unwrap_or_else(|_| raw.to_string());
    let cleaned = Regex::new(r"^\s*(?:\[\s*\d+(?:\s*[-–]\s*\d+)?\]|\d+[.)])\s*")
        .map(|re| re.replace(&cleaned, "").into_owned())
        .unwrap_or(cleaned);
    let mut candidates = cleaned
        .split(|character| matches!(character, '.' | '?' | '!'))
        .map(str::trim)
        .filter(|part| {
            let words = part.split_whitespace().count();
            let has_year = Regex::new(r"\b(?:19|20)\d{2}\b").map(|re| re.is_match(part)).unwrap_or(false);
            (3..=22).contains(&words) && part.chars().count() >= 18 && !has_year
        })
        .map(str::to_string)
        .collect::<Vec<_>>();
    candidates.sort_by_key(|part| {
        let initials = part.matches(',').count() + part.matches(" et al").count();
        (initials as i32 * 40 + (part.chars().count() as i32 - 90).abs(), part.clone())
    });
    candidates.into_iter().next().unwrap_or_else(|| cleaned.trim().to_string())
}

fn standard_meta_json(meta: &StandardMeta) -> Value {
    json!({
        "source": meta.source,
        "title": meta.title,
        "authors": meta.authors,
        "year": meta.year,
        "venue": meta.venue,
        "doi": meta.doi,
        "arxiv": meta.arxiv,
        "abstract": meta.abstract_text,
        "citation_count": meta.citation_count,
        "citation_source": meta.citation_source,
        "citation_url": meta.citation_url,
    })
}

fn local_reference(lib: &Library, doi_id: Option<&str>, arxiv_id: Option<&str>, title: &str) -> Result<Option<Value>> {
    let conn = lib.conn();
    let mut statement = conn.prepare("SELECT title,authors,year,venue,doi,arxiv,abstract,citation_count,citation_source,citation_url FROM papers WHERE deleted_at IS NULL")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?, row.get::<_, Option<String>>(4)?, row.get::<_, Option<String>>(5)?,
            row.get::<_, Option<String>>(6)?, row.get::<_, Option<i64>>(7)?, row.get::<_, Option<String>>(8)?,
            row.get::<_, Option<String>>(9)?,
        ))
    })?;
    let wanted_title = normalize_title(title);
    for row in rows {
        let (row_title, authors, year, venue, row_doi, row_arxiv, abstract_text, citation_count, citation_source, citation_url) = row?;
        let same_identifier = doi_id.is_some_and(|value| row_doi.as_deref().map(crate::citations::doi) == Some(value.to_string()))
            || arxiv_id.is_some_and(|value| row_arxiv.as_deref().map(crate::citations::arxiv) == Some(value.to_string()));
        let same_title = !wanted_title.is_empty() && normalize_title(&row_title) == wanted_title;
        if same_identifier || same_title {
            return Ok(Some(json!({
                "source": "library",
                "title": row_title,
                "authors": authors,
                "year": year,
                "venue": venue,
                "doi": row_doi,
                "arxiv": row_arxiv,
                "abstract": abstract_text,
                "citation_count": citation_count,
                "citation_source": citation_source,
                "citation_url": citation_url,
            })));
        }
    }
    Ok(None)
}

/// Resolve a bibliography row without creating a paper in the local library.
/// Existing metadata is preferred, then the same arXiv/Crossref registries used
/// by the paper metadata editor are queried. The result is read-only and safe
/// to call from a citation click.
pub fn resolve_reference_with(lib: &Library, params: &Value, fetch: &impl Fn(&str) -> Result<String>) -> Result<Value> {
    let text = params.get("text").and_then(Value::as_str).unwrap_or("").trim();
    ensure!(!text.is_empty(), "引用内容为空，无法获取摘要");
    ensure!(text.chars().count() <= 20_000, "引用内容过长，无法获取摘要");
    let supplied_doi = params.get("doi").and_then(Value::as_str).unwrap_or("");
    let supplied_arxiv = params.get("arxiv").and_then(Value::as_str).unwrap_or("");
    let combined = format!("{} {}", text, params.get("url").and_then(Value::as_str).unwrap_or(""));
    let doi_id = if valid_doi(&doi(supplied_doi)) {
        Some(doi(supplied_doi))
    } else {
        Regex::new(r"(?i)\b10\.\d{4,9}/[-._;()/:A-Za-z0-9]+")
            .ok()
            .and_then(|re| re.find(&combined).map(|found| doi(found.as_str()).trim_end_matches(['.', ',', ';', ')']).to_string()))
            .filter(|value| valid_doi(value))
    };
    let arxiv_id = if valid_arxiv(&arxiv(supplied_arxiv)) {
        Some(arxiv(supplied_arxiv))
    } else {
        Regex::new(r"(?i)(?:arxiv\s*:\s*|arxiv\.org/(?:abs|pdf)/)(\d{4}\.\d{4,5}(?:v\d+)?)")
            .ok()
            .and_then(|re| re.captures(&combined).and_then(|capture| capture.get(1)).map(|found| arxiv(found.as_str())))
            .filter(|value| valid_arxiv(value))
    };
    let title = params.get("title").and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty())
        .map(str::to_string).unwrap_or_else(|| reference_title(text));
    if let Some(mut local) = local_reference(lib, doi_id.as_deref(), arxiv_id.as_deref(), &title)? {
        if local["citation_count"].is_null() {
            let seed = StandardMeta {
                title: local["title"].as_str().map(str::to_string),
                doi: local["doi"].as_str().map(str::to_string),
                arxiv: local["arxiv"].as_str().map(str::to_string),
                ..Default::default()
            };
            let enriched = enrich_citation_count(fetch, seed);
            if enriched.citation_count.is_some() {
                local["citation_count"] = json!(enriched.citation_count);
                local["citation_source"] = json!(enriched.citation_source);
                local["citation_url"] = json!(enriched.citation_url);
            }
        }
        return Ok(local);
    }
    let meta = lookup(fetch, doi_id.as_deref(), arxiv_id.as_deref(), &title)
        .map_err(|error| anyhow!("无法获取该引用的摘要：{error}"))?;
    Ok(standard_meta_json(&enrich_citation_count(fetch, meta)))
}

pub fn resolve_reference(lib: &Library, params: &Value) -> Result<Value> {
    resolve_reference_with(lib, params, &|url| crate::citations::fetch_text(url))
}

fn bounded(column: &str, value: &str) -> Result<()> {
    ensure!(value.chars().count() <= 20_000, "{column} 过长，未保存标准元数据");
    Ok(())
}

fn blank(value: Option<&str>) -> bool {
    value.map(str::trim).map(str::is_empty).unwrap_or(true)
}

/// Queue a column only when it is empty (or `force` wins) and the value changed.
fn push_fill(sets: &mut Vec<(&'static str, String)>, column: &'static str, current: Option<&str>, candidate: Option<&str>, force: bool) -> Result<()> {
    let Some(candidate) = candidate.map(str::trim).filter(|value| !value.is_empty()) else { return Ok(()) };
    if !force && !blank(current) {
        return Ok(());
    }
    bounded(column, candidate)?;
    if current.map(str::trim) != Some(candidate) {
        sets.push((column, candidate.to_string()));
    }
    Ok(())
}

/// Fill only empty fields unless `force` is set; a guessed "Untitled" title
/// counts as empty because the import heuristic had nothing to work with.
fn apply(lib: &Library, paper_id: &str, meta: &StandardMeta, force: bool, expected: i64) -> Result<Vec<String>> {
    let (title, authors, year, venue, doi, arxiv, abstract_text) = {
        let conn = lib.conn();
        conn.query_row(
            "SELECT title,authors,year,venue,doi,arxiv,abstract FROM papers WHERE id=? AND deleted_at IS NULL",
            [paper_id],
            |r| Ok((
                r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?,
            )),
        ).optional()?.ok_or_else(|| anyhow!("论文不存在或已移入回收站"))?
    };
    let mut sets: Vec<(&'static str, String)> = Vec::new();
    let title_unknown = blank(Some(title.as_str())) || title.trim().eq_ignore_ascii_case("untitled");
    if let Some(candidate) = meta.title.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        if (force || title_unknown) && candidate != title.trim() {
            bounded("title", candidate)?;
            sets.push(("title", candidate.to_string()));
        }
    }
    push_fill(&mut sets, "authors", Some(authors.as_str()), meta.authors.as_deref(), force)?;
    push_fill(&mut sets, "year", year.as_deref(), meta.year.as_deref(), force)?;
    push_fill(&mut sets, "venue", venue.as_deref(), meta.venue.as_deref(), force)?;
    push_fill(&mut sets, "doi", doi.as_deref(), meta.doi.as_deref(), force)?;
    push_fill(&mut sets, "arxiv", arxiv.as_deref(), meta.arxiv.as_deref(), force)?;
    push_fill(&mut sets, "abstract", abstract_text.as_deref(), meta.abstract_text.as_deref(), force)?;
    if sets.is_empty() {
        return Ok(Vec::new());
    }
    let assignments = sets.iter().map(|(column, _)| format!("{column}=?")).collect::<Vec<_>>().join(",");
    let mut args: Vec<rusqlite::types::Value> = sets.iter().map(|(_, value)| value.clone().into()).collect();
    args.push(now_ms().into());
    args.push(paper_id.to_string().into());
    args.push(expected.into());
    {
        let conn = lib.conn();
        let tx = conn.unchecked_transaction()?;
        let updated = tx.execute(
            &format!("UPDATE papers SET {assignments},updated_at=max(updated_at+1,?) WHERE id=? AND deleted_at IS NULL AND updated_at=?"),
            rusqlite::params_from_iter(args),
        )?;
        ensure!(updated == 1, "查询期间论文已修改或移入回收站，未保存标准元数据");
        tx.commit()?;
    }
    Ok(sets.into_iter().map(|(column, _)| column.to_string()).collect())
}

/// Injected HTTP GET returning the response body. Tests pass fixtures and the
/// app passes the shared throttled transport in `citations`, so no test can
/// reach the network by accident.
pub fn refresh_metadata_with(lib: &Library, params: &Value, fetch: &impl Fn(&str) -> Result<String>) -> Result<Value> {
    let paper_id = params["paper_id"].as_str().ok_or_else(|| anyhow!("paper_id required"))?;
    let force = params["force"].as_bool().unwrap_or(false);
    let (doi_raw, arxiv_raw, title, deleted, expected) = {
        let conn = lib.conn();
        conn.query_row(
            "SELECT doi,arxiv,title,deleted_at IS NOT NULL,updated_at FROM papers WHERE id=?",
            [paper_id],
            |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?, r.get::<_, i64>(4)?)),
        ).optional()?.ok_or_else(|| anyhow!("论文不存在"))?
    };
    ensure!(!deleted, "回收站论文不刷新资料");
    let doi_raw = if params["arxiv_only"].as_bool() == Some(true) { None } else { doi_raw };
    let doi_id = doi_raw.as_deref().filter(|value| !value.trim().is_empty()).map(crate::citations::doi);
    let arxiv_id = arxiv_raw.as_deref().filter(|value| !value.trim().is_empty()).map(crate::citations::arxiv);
    let doi = doi_id.as_deref().filter(|value| crate::citations::valid_doi(value));
    let arxiv = arxiv_id.as_deref().filter(|value| crate::citations::valid_arxiv(value));
    if doi.is_none() && arxiv.is_none() {
        ensure!(doi_id.is_none(), "DOI 格式无效，请先编辑资料");
        ensure!(arxiv_id.is_none(), "arXiv ID 无效，请先编辑资料");
    }
    let meta = lookup(fetch, doi, arxiv, title.trim())?;
    let updated_fields = apply(lib, paper_id, &meta, force, expected)?;
    let mut paper = lib.get_paper(paper_id)?;
    paper["metadata_source"] = json!(meta.source);
    paper["updated_fields"] = json!(updated_fields);
    Ok(paper)
}

/// RPC `refresh_metadata`: fill title/authors/year/venue/abstract from the
/// arXiv or Crossref registry of the paper's own identifier.
pub fn refresh_metadata(lib: &Library, params: &Value) -> Result<Value> {
    let fetch = |url: &str| crate::citations::fetch_text(url);
    refresh_metadata_with(lib, params, &fetch)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    const ARXIV_FEED: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="html">ArXiv Query: id_list=2409.19256</title>
  <entry>
    <id>http://arxiv.org/abs/2409.19256v2</id>
    <updated>2024-10-08T00:00:00Z</updated>
    <published>2024-09-30T09:00:00Z</published>
    <title>A Study of Throughput &amp; Latency in
      Large Batch Inference</title>
    <summary>We study how batching changes throughput and latency for large
      language model inference, and we show where the memory bottleneck moves.</summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Alan M. Turing</name></author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.1000/XYZ.1</arxiv:doi>
    <arxiv:journal_ref xmlns:arxiv="http://arxiv.org/schemas/atom">NeurIPS 2024</arxiv:journal_ref>
  </entry>
</feed>"#;

    fn crossref_work() -> Value {
        json!({"message": {
            "DOI": "10.1000/ABC",
            "title": ["A Study of Throughput &amp; Latency"],
            "author": [{"given": "Ada", "family": "Lovelace"}, {"name": "Alan Turing"}],
            "issued": {"date-parts": [[2024, 9, 30]]},
            "container-title": ["NeurIPS"],
            "publisher": "Curran Associates",
            "abstract": "<jats:p>We study how batching changes throughput &amp; latency for large language model inference in production clusters.</jats:p>",
            "is-referenced-by-count": 42,
            "type": "proceedings-article"
        }})
    }

    fn semantic_search() -> Value {
        json!({"data": [{
            "title": "A Study of Throughput & Latency",
            "authors": [{"name": "Ada Lovelace"}],
            "year": 2024,
            "venue": "NeurIPS",
            "abstract": "We study how batching changes throughput and latency.",
            "externalIds": {"DOI": "10.1000/ABC"},
            "citationCount": 17,
            "url": "https://www.semanticscholar.org/paper/example"
        }]})
    }

    #[test]
    fn arxiv_and_crossref_payloads_parse_into_standard_metadata() {
        let meta = parse_arxiv_atom(ARXIV_FEED, "https://arxiv.org/abs/2409.19256v2").unwrap();
        assert_eq!(meta.source, "arXiv");
        assert_eq!(meta.title.as_deref(), Some("A Study of Throughput & Latency in Large Batch Inference"));
        assert_eq!(meta.authors.as_deref(), Some("Ada Lovelace, Alan M. Turing"));
        assert_eq!(meta.year.as_deref(), Some("2024"));
        assert_eq!(meta.venue.as_deref(), Some("NeurIPS 2024"));
        assert_eq!(meta.doi.as_deref(), Some("10.1000/xyz.1"));
        assert_eq!(meta.arxiv.as_deref(), Some("2409.19256"));
        assert!(meta.abstract_text.as_deref().unwrap().contains("memory bottleneck"));
        // A feed that describes another paper is never accepted.
        let wrong = parse_arxiv_atom(ARXIV_FEED, "2409.00000").unwrap_err().to_string();
        assert!(wrong.contains("arXiv 未返回 2409.00000"), "{wrong}");
        assert!(parse_arxiv_atom("<html><body>not a feed</body></html>", "2409.19256").is_err());

        let crossref = parse_crossref_work(&crossref_work(), Some("10.1000/abc")).unwrap();
        assert_eq!(crossref.source, "Crossref");
        assert_eq!(crossref.title.as_deref(), Some("A Study of Throughput & Latency"));
        assert_eq!(crossref.authors.as_deref(), Some("Ada Lovelace, Alan Turing"));
        assert_eq!(crossref.year.as_deref(), Some("2024"));
        assert_eq!(crossref.venue.as_deref(), Some("NeurIPS"));
        assert_eq!(crossref.doi.as_deref(), Some("10.1000/abc"));
        assert_eq!(crossref.citation_count, Some(42));
        assert_eq!(crossref.citation_source.as_deref(), Some("Crossref"));
        let abstract_text = crossref.abstract_text.as_deref().unwrap();
        assert!(abstract_text.starts_with("We study how batching") && abstract_text.contains("throughput & latency"), "{abstract_text}");
        // An identity mismatch must be refused instead of rewriting the paper.
        let mismatch = parse_crossref_work(&crossref_work(), Some("10.1000/other")).unwrap_err().to_string();
        assert!(mismatch.contains("DOI 不一致"), "{mismatch}");
        assert_eq!(normalize_title("A Study of  Throughput!"), "a study of throughput");
        let semantic = parse_semantic_search(&semantic_search(), "A Study of Throughput & Latency").unwrap();
        assert_eq!(semantic.source, "Semantic Scholar");
        assert_eq!(semantic.citation_count, Some(17));
        assert_eq!(semantic.abstract_text.as_deref(), Some("We study how batching changes throughput and latency."));
    }

    #[test]
    fn openalex_search_payload_parses_into_standard_metadata() {
        let payload = json!({"results": [{
            "id": "https://openalex.org/W123456789",
            "title": "A Study of Throughput & Latency",
            "authorships": [
                {"author": {"display_name": "Ada Lovelace"}},
                {"author": {"display_name": "Alan Turing"}}
            ],
            "publication_year": 2024,
            "primary_location": {"source": {"display_name": "NeurIPS"}},
            "doi": "https://doi.org/10.1000/ABC",
            "ids": {"arxiv": "https://arxiv.org/abs/2409.19256v2"},
            "abstract_inverted_index": {"We": [0], "study": [1], "throughput": [2]},
            "cited_by_count": 64
        }]});
        let meta = parse_openalex_search(&payload, "A Study of Throughput & Latency").unwrap();
        assert_eq!(meta.source, "OpenAlex");
        assert_eq!(meta.title.as_deref(), Some("A Study of Throughput & Latency"));
        assert_eq!(meta.authors.as_deref(), Some("Ada Lovelace, Alan Turing"));
        assert_eq!(meta.year.as_deref(), Some("2024"));
        assert_eq!(meta.venue.as_deref(), Some("NeurIPS"));
        assert_eq!(meta.doi.as_deref(), Some("10.1000/abc"));
        assert_eq!(meta.arxiv.as_deref(), Some("2409.19256"));
        assert_eq!(meta.abstract_text.as_deref(), Some("We study throughput"));
        assert_eq!(meta.citation_count, Some(64));
        assert_eq!(meta.citation_source.as_deref(), Some("OpenAlex"));
        assert_eq!(meta.citation_url.as_deref(), Some("https://openalex.org/W123456789"));
        assert!(parse_openalex_search(&payload, "A Different Paper Title").is_err());
    }

    fn paper(lib: &Library, id: &str, title: &str, authors: &str, year: Option<&str>, venue: Option<&str>, doi: Option<&str>, arxiv: Option<&str>, abstract_text: Option<&str>) {
        lib.conn().execute(
            "INSERT INTO papers(id,title,authors,year,venue,doi,arxiv,abstract,imported_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,0)",
            params![id, title, authors, year, venue, doi, arxiv, abstract_text],
        ).unwrap();
    }

    #[test]
    fn refresh_fills_empty_fields_and_only_overwrites_them_with_force_without_network() {
        let root = std::env::temp_dir().join(format!("moonlight-metadata-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        paper(&lib, "p", "Untitled", "", None, Some("Old Venue"), None, Some("2409.19256"), Some("old abstract"));
        let calls = std::cell::Cell::new(0usize);
        let fetch = |url: &str| -> Result<String> {
            calls.set(calls.get() + 1);
            assert!(url.starts_with("https://export.arxiv.org/api/query?id_list=2409.19256"), "{url}");
            Ok(ARXIV_FEED.to_string())
        };
        let paper_json = refresh_metadata_with(&lib, &json!({"paper_id": "p"}), &fetch).unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(paper_json["id"], "p");
        assert_eq!(paper_json["metadata_source"], "arXiv");
        assert_eq!(paper_json["title"], "A Study of Throughput & Latency in Large Batch Inference");
        assert_eq!(paper_json["authors"], "Ada Lovelace, Alan M. Turing");
        assert_eq!(paper_json["year"], "2024");
        assert_eq!(paper_json["doi"], "10.1000/xyz.1");
        assert_eq!(paper_json["updated_fields"], json!(["title", "authors", "year", "doi"]));
        // Existing values survive a non-forced refresh.
        assert_eq!(paper_json["venue"], "Old Venue");
        assert_eq!(paper_json["abstract"], "old abstract");
        assert_eq!(paper_json["arxiv"], "2409.19256");
        let forced = refresh_metadata_with(&lib, &json!({"paper_id": "p", "force": true}), &fetch).unwrap();
        assert_eq!(forced["updated_fields"], json!(["venue", "abstract"]));
        assert_eq!(forced["venue"], "NeurIPS 2024");
        assert!(forced["abstract"].as_str().unwrap().contains("memory bottleneck"));
        assert_eq!(calls.get(), 2);
        // A second non-forced refresh is a no-op, not a rewrite.
        let again = refresh_metadata_with(&lib, &json!({"paper_id": "p"}), &fetch).unwrap();
        assert_eq!(again["updated_fields"], json!([]));
        assert_eq!(again["title"], paper_json["title"]);
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refresh_failures_are_readable_and_leave_the_record_untouched() {
        let root = std::env::temp_dir().join(format!("moonlight-metadata-errors-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        paper(&lib, "offline", "Untitled", "", None, None, None, Some("2409.19256"), None);
        paper(&lib, "bad-id", "Untitled", "", None, None, None, Some("not-an-id"), None);
        paper(&lib, "no-id", "   ", "", None, None, None, None, None);
        paper(&lib, "titled", "A study of throughput", "", None, None, None, None, None);
        paper(&lib, "titled2", "Some other paper title", "", None, None, None, None, None);
        paper(&lib, "missing", "Some paper", "", None, None, None, Some("2409.19256"), None);
        lib.trash("missing").unwrap();

        // Network failures surface as text, never a panic, and never a write.
        let offline = |_: &str| -> Result<String> { Err(anyhow!("网络不可用（测试注入）")) };
        let error = refresh_metadata_with(&lib, &json!({"paper_id": "offline"}), &offline).unwrap_err().to_string();
        assert!(error.contains("网络不可用（测试注入）") && error.contains("标准元数据补全失败"), "{error}");
        assert_eq!(lib.get_paper("offline").unwrap()["title"], "Untitled");

        // Invalid identifiers and trashed papers are rejected before any request.
        let unused = |_: &str| -> Result<String> { Err(anyhow!("不应访问网络")) };
        assert!(refresh_metadata_with(&lib, &json!({"paper_id": "bad-id"}), &unused).unwrap_err().to_string().contains("arXiv ID 无效"));
        assert!(refresh_metadata_with(&lib, &json!({"paper_id": "missing"}), &unused).unwrap_err().to_string().contains("回收站"));
        assert!(refresh_metadata_with(&lib, &json!({"paper_id": "no-id"}), &unused).unwrap_err().to_string().contains("缺少 DOI/arXiv ID"));
        assert!(refresh_metadata_with(&lib, &json!({}), &unused).unwrap_err().to_string().contains("paper_id required"));
        assert!(refresh_metadata_with(&lib, &json!({"paper_id": "ghost"}), &unused).unwrap_err().to_string().contains("论文不存在"));

        // Title fallback accepts only the exact normalized title.
        let search = |url: &str| -> Result<String> {
            assert!(url.starts_with("https://api.crossref.org/works?"), "{url}");
            assert!(url.contains("query.bibliographic=A+study+of+throughput") || url.contains("query.bibliographic=A%20study%20of%20throughput"), "{url}");
            Ok(json!({"message": {"items": [
                {"DOI": "10.5555/other", "title": ["A survey of throughput"]},
                {"DOI": "10.1000/abc", "title": ["A Study of  Throughput!"], "author": [{"given": "Grace", "family": "Hopper"}],
                 "issued": {"date-parts": [[2024]]}, "container-title": ["Queueing Systems"]}
            ]}}).to_string())
        };
        let matched = refresh_metadata_with(&lib, &json!({"paper_id": "titled"}), &search).unwrap();
        assert_eq!(matched["metadata_source"], "Crossref");
        assert_eq!(matched["authors"], "Grace Hopper");
        assert_eq!(matched["doi"], "10.1000/abc");
        assert_eq!(matched["venue"], "Queueing Systems");
        assert_eq!(matched["title"], "A study of throughput");
        let miss = |_: &str| -> Result<String> { Ok(json!({"message": {"items": [{"DOI": "10.5555/other", "title": ["A survey of throughput"]}]}}).to_string()) };
        let error = refresh_metadata_with(&lib, &json!({"paper_id": "titled2"}), &miss).unwrap_err().to_string();
        assert!(error.contains("未找到与该标题完全一致的条目"), "{error}");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn references_only_doi_is_not_the_paper_identifier() {
        let text = "A Paper Without Its Own DOI\nAlice\nAbstract text.\n\nReferences\n[1] Some work. doi:10.1000/reference.only\n";
        assert_eq!(header_excerpt(text), "A Paper Without Its Own DOI\nAlice\nAbstract text.\n");
        assert_eq!(doi_from_header(&header_excerpt(text)), None);
        assert_eq!(doi_from_header("Title\nDOI: 10.1000/real"), Some("10.1000/real".into()));
    }

    #[test]
    fn encrypted_and_zero_page_pdfs_are_rejected_by_import_inspection() {
        let encrypted = Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/generated/encrypted.pdf");
        let error = inspect_local(&encrypted).unwrap_err().to_string();
        assert!(error.contains("加密") || error.contains("密码"), "{error}");
        let root = std::env::temp_dir().join(format!("moonlight-empty-pdf-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("empty.pdf");
        let mut doc = lopdf::Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        doc.objects.insert(pages_id, lopdf::Object::Dictionary(lopdf::dictionary! {"Type"=>"Pages","Kids"=>lopdf::Object::Array(vec![]),"Count"=>lopdf::Object::Integer(0)}));
        let catalog = doc.add_object(lopdf::dictionary! {"Type"=>"Catalog","Pages"=>lopdf::Object::Reference(pages_id)});
        doc.trailer.set("Root", lopdf::Object::Reference(catalog));
        doc.save(&path).unwrap();
        let error = inspect_local(&path).unwrap_err().to_string();
        assert!(error.contains("页面"), "{error}");
        std::fs::remove_dir_all(root).unwrap();
    }

    const TITLE_SEARCH_FEED: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2508.18572v1</id>
    <published>2025-08-20T09:00:00Z</published>
    <title>Some Exact Paper Title Here</title>
    <summary>This is a sufficiently long abstract summary for the title search fixture to be accepted by the parser.</summary>
    <author><name>Ada Lovelace</name></author>
  </entry>
</feed>"#;

    #[test]
    fn arxiv_openalex_count_survives_semantic_scholar_rate_limit() {
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.openalex.org/works/") {
                assert!(url.contains("10.48550/arxiv.2508.18572"), "{url}");
                Ok(json!({
                    "id": "https://openalex.org/W7077869950",
                    "doi": "https://doi.org/10.48550/arxiv.2508.18572",
                    "title": "Some Exact Paper Title Here",
                    "cited_by_count": 81,
                    "ids": {"doi": "https://doi.org/10.48550/arxiv.2508.18572", "arxiv": "https://arxiv.org/abs/2508.18572"}
                }).to_string())
            } else if url.contains("semanticscholar") {
                Err(anyhow!("文献服务限流（HTTP 429）"))
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let seed = StandardMeta {
            source: "arXiv".into(),
            title: Some("Some Exact Paper Title Here".into()),
            arxiv: Some("2508.18572".into()),
            ..Default::default()
        };
        let meta = enrich_citation_count(&fetch, seed);
        assert_eq!(meta.citation_count, Some(81));
        assert_eq!(meta.citation_source.as_deref(), Some("OpenAlex"));
        assert_eq!(meta.citation_url.as_deref(), Some("https://openalex.org/W7077869950"));
    }

    #[test]
    fn openalex_upgrades_crossref_citation_count() {
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.openalex.org/works/") {
                Ok(json!({
                    "id": "https://openalex.org/W1234567890",
                    "doi": "https://doi.org/10.1000/abc",
                    "title": "A Study of Throughput and Latency",
                    "cited_by_count": 120,
                    "ids": {"doi": "https://doi.org/10.1000/abc"}
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let seed = StandardMeta {
            source: "Crossref".into(),
            title: Some("A Study of Throughput and Latency".into()),
            doi: Some("10.1000/abc".into()),
            citation_count: Some(10),
            citation_source: Some("Crossref".into()),
            citation_url: Some("https://doi.org/10.1000/abc".into()),
            ..Default::default()
        };
        let meta = enrich_citation_count(&fetch, seed);
        assert_eq!(meta.citation_count, Some(120));
        assert_eq!(meta.citation_source.as_deref(), Some("OpenAlex"));
        assert_eq!(meta.citation_url.as_deref(), Some("https://openalex.org/W1234567890"));
    }

    #[test]
    fn opencitations_fallback_accepts_publisher_doi_and_ignores_arxiv_zero() {
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.openalex.org/works/") {
                Err(anyhow!("OpenAlex unavailable"))
            } else if url.contains("semanticscholar") {
                Err(anyhow!("文献服务限流（HTTP 429）"))
            } else if url.starts_with("https://api.opencitations.net/index/v2/citation-count/") {
                assert!(url.ends_with("doi:10.1000/abc"), "{url}");
                Ok(r#"[{"count":"20"}]"#.to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let seed = StandardMeta {
            source: "Crossref".into(),
            title: Some("A Study of Throughput and Latency".into()),
            doi: Some("10.1000/abc".into()),
            ..Default::default()
        };
        let meta = enrich_citation_count(&fetch, seed);
        assert_eq!(meta.citation_count, Some(20));
        assert_eq!(meta.citation_source.as_deref(), Some("OpenCitations"));
        assert_eq!(meta.citation_url.as_deref(), Some("https://doi.org/10.1000/abc"));

        let arxiv_fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.openalex.org/works/") {
                Err(anyhow!("OpenAlex unavailable"))
            } else if url.contains("semanticscholar") {
                Err(anyhow!("文献服务限流（HTTP 429）"))
            } else if url.starts_with("https://api.opencitations.net/index/v2/citation-count/") {
                assert!(url.ends_with("doi:10.48550/arxiv.2508.18572"), "{url}");
                Ok(r#"[{"count":"0"}]"#.to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let arxiv_seed = StandardMeta {
            source: "Crossref".into(),
            title: Some("Some Exact Paper Title Here".into()),
            doi: Some("10.48550/arxiv.2508.18572".into()),
            ..Default::default()
        };
        let arxiv_meta = enrich_citation_count(&arxiv_fetch, arxiv_seed);
        assert!(arxiv_meta.citation_count.is_none());
    }

    #[test]
    fn title_only_arxiv_citation_uses_arxiv_title_search_then_openalex() {
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.crossref.org/works?") {
                Ok(json!({"message": {"items": []}}).to_string())
            } else if url.starts_with("https://export.arxiv.org/api/query?search_query=ti:") {
                assert!(url.contains("ti:\"some exact paper title here\""), "{url}");
                Ok(TITLE_SEARCH_FEED.to_string())
            } else if url.starts_with("https://api.openalex.org/works/") {
                assert!(url.contains("10.48550/arxiv.2508.18572"), "{url}");
                Ok(json!({
                    "id": "https://openalex.org/W7077869950",
                    "doi": "https://doi.org/10.48550/arxiv.2508.18572",
                    "title": "Some Exact Paper Title Here",
                    "cited_by_count": 81,
                    "ids": {"doi": "https://doi.org/10.48550/arxiv.2508.18572", "arxiv": "https://arxiv.org/abs/2508.18572"}
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let seed = StandardMeta {
            source: "Semantic Scholar".into(),
            title: Some("Some Exact Paper Title Here".into()),
            ..Default::default()
        };
        let meta = enrich_citation_count(&fetch, seed);
        assert_eq!(meta.citation_count, Some(81));
        assert_eq!(meta.citation_source.as_deref(), Some("OpenAlex"));
        assert_eq!(meta.arxiv, None);
    }

    #[test]
    fn resolve_reference_enriches_local_library_hit_without_mutating_db() {
        let root = std::env::temp_dir().join(format!("moonlight-local-ref-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        paper(&lib, "p", "A Study of Throughput", "Ada Lovelace", Some("2024"), None, Some("10.1000/abc"), None, Some("A long abstract."));
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.openalex.org/works/") {
                assert!(url.contains("10.1000/abc"), "{url}");
                Ok(json!({
                    "id": "https://openalex.org/W9876543210",
                    "doi": "https://doi.org/10.1000/abc",
                    "title": "A Study of Throughput",
                    "cited_by_count": 77,
                    "ids": {"doi": "https://doi.org/10.1000/abc"}
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let resolved = resolve_reference_with(&lib, &json!({
            "text": "[1] A Study of Throughput",
            "title": "A Study of Throughput"
        }), &fetch).unwrap();
        assert_eq!(resolved["source"], "library");
        assert_eq!(resolved["citation_count"], 77);
        assert_eq!(resolved["citation_source"], "OpenAlex");
        assert_eq!(resolved["citation_url"], "https://openalex.org/W9876543210");
        let stored: Option<i64> = lib.conn().query_row("SELECT citation_count FROM papers WHERE id='p'", [], |row| row.get(0)).unwrap();
        assert!(stored.is_none());
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn resolve_reference_arxiv_timeout_falls_back_to_openalex() {
        let root = std::env::temp_dir().join(format!("moonlight-arxiv-fallback-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        let full_requested = std::cell::Cell::new(false);
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://export.arxiv.org/api/query") {
                Err(anyhow!("请求超时（测试注入）"))
            } else if url.starts_with("https://api.openalex.org/works/") {
                if url.contains("abstract_inverted_index") {
                    assert_eq!(
                        url,
                        "https://api.openalex.org/works/https://doi.org/10.48550/arxiv.2501.17116?select=id,doi,title,cited_by_count,ids,publication_year,abstract_inverted_index,primary_location,authorships",
                        "{url}"
                    );
                    full_requested.set(true);
                } else {
                    assert_eq!(
                        url,
                        "https://api.openalex.org/works/https://doi.org/10.48550/arxiv.2501.17116?select=id,doi,title,cited_by_count,ids",
                        "{url}"
                    );
                }
                Ok(json!({
                    "id": "https://openalex.org/W250117116",
                    "doi": "https://doi.org/10.48550/arxiv.2501.17116",
                    "title": "Resilient Metadata Fallbacks for Scholarly Papers",
                    "publication_year": 2025,
                    "cited_by_count": 37,
                    "ids": {
                        "doi": "https://doi.org/10.48550/arxiv.2501.17116",
                        "arxiv": "https://arxiv.org/abs/2501.17116"
                    },
                    "abstract_inverted_index": {
                        "We": [0], "study": [1], "resilient": [2], "fallbacks": [3]
                    },
                    "primary_location": {"source": {"display_name": "arXiv"}},
                    "authorships": [
                        {"author": {"display_name": "Ada Lovelace"}},
                        {"author": {"display_name": "Alan Turing"}}
                    ]
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let resolved = resolve_reference_with(&lib, &json!({
            "text": "arXiv:2501.17116",
            "title": "Resilient Metadata Fallbacks for Scholarly Papers"
        }), &fetch).unwrap();
        assert!(full_requested.get());
        assert_eq!(resolved["source"], "OpenAlex");
        assert_eq!(resolved["title"], "Resilient Metadata Fallbacks for Scholarly Papers");
        assert_eq!(resolved["abstract"], "We study resilient fallbacks");
        assert_eq!(resolved["authors"], "Ada Lovelace, Alan Turing");
        assert_eq!(resolved["year"], "2025");
        assert_eq!(resolved["citation_count"], 37);
        assert_eq!(resolved["citation_source"], "OpenAlex");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn resolve_reference_doi_crossref_failure_falls_back_to_openalex_and_rejects_mismatch() {
        let root = std::env::temp_dir().join(format!("moonlight-doi-fallback-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        let fetch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.crossref.org/works/") {
                Err(anyhow!("文献查询失败（HTTP 404），未更新已有数据"))
            } else if url.starts_with("https://api.openalex.org/works/") {
                assert!(url.contains("10.1000/abc"), "{url}");
                if url.contains("abstract_inverted_index") {
                    assert!(url.contains("select=id,doi,title,cited_by_count,ids,publication_year,abstract_inverted_index,primary_location,authorships"), "{url}");
                }
                Ok(json!({
                    "id": "https://openalex.org/W1000ABC",
                    "doi": "https://doi.org/10.1000/abc",
                    "title": "A Study of Throughput & Latency",
                    "publication_year": 2024,
                    "cited_by_count": 64,
                    "ids": {"doi": "https://doi.org/10.1000/abc"},
                    "abstract_inverted_index": {"We": [0], "study": [1], "throughput": [2]},
                    "primary_location": {"source": {"display_name": "NeurIPS"}},
                    "authorships": [
                        {"author": {"display_name": "Ada Lovelace"}},
                        {"author": {"display_name": "Alan Turing"}}
                    ]
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let resolved = resolve_reference_with(&lib, &json!({
            "text": "Metadata fallback test",
            "doi": "10.1000/abc"
        }), &fetch).unwrap();
        assert_eq!(resolved["source"], "OpenAlex");
        assert_eq!(resolved["title"], "A Study of Throughput & Latency");
        assert_eq!(resolved["authors"], "Ada Lovelace, Alan Turing");
        assert_eq!(resolved["year"], "2024");
        assert_eq!(resolved["venue"], "NeurIPS");
        assert_eq!(resolved["doi"], "10.1000/abc");
        assert_eq!(resolved["abstract"], "We study throughput");
        assert_eq!(resolved["citation_count"], 64);
        assert_eq!(resolved["citation_source"], "OpenAlex");

        let mismatch = |url: &str| -> Result<String> {
            if url.starts_with("https://api.crossref.org/works/") {
                Err(anyhow!("请求超时（测试注入）"))
            } else if url.starts_with("https://api.openalex.org/works/") {
                Ok(json!({
                    "id": "https://openalex.org/W999",
                    "doi": "https://doi.org/10.1000/other",
                    "title": "A Different Paper",
                    "publication_year": 2024,
                    "cited_by_count": 5,
                    "ids": {"doi": "https://doi.org/10.1000/other"}
                }).to_string())
            } else {
                Err(anyhow!("unexpected url: {url}"))
            }
        };
        let error = resolve_reference_with(&lib, &json!({
            "text": "Metadata fallback test",
            "doi": "10.1000/abc"
        }), &mismatch).unwrap_err().to_string();
        assert!(error.contains("OpenAlex 返回的论文标识不一致"), "{error}");
        assert!(error.contains("标准元数据补全失败"), "{error}");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn readable_pdf_with_encrypt_like_keys_is_not_rejected() {
        use lopdf::{dictionary, Object};
        let root = std::env::temp_dir().join(format!("moonlight-encrypt-like-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("readable.pdf");
        let mut doc = lopdf::Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content = doc.add_object(lopdf::Stream::new(lopdf::Dictionary::new(), b"BT (literal /Encrypt text) Tj ET".to_vec()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "Contents" => content,
            "EncryptExample" => Object::Integer(1),
            "MediaBox" => Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(300), Object::Integer(400)]),
        });
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! {
            "Type" => "Pages", "Kids" => Object::Array(vec![Object::Reference(page_id)]), "Count" => Object::Integer(1)
        }));
        let catalog = doc.add_object(dictionary! {"Type" => "Catalog", "Pages" => Object::Reference(pages_id)});
        doc.trailer.set("Root", Object::Reference(catalog));
        doc.save(&path).unwrap();
        assert_eq!(validate_for_import(&path).unwrap(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}

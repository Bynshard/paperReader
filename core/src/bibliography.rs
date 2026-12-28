//! Metadata-only bibliography import (FEAT-UX-04).
//!
//! Parses BibTeX and RIS text into the same metadata shape the PDF importer
//! fills (`title/authors/year/venue/doi/arxiv/abstract`), then inserts one
//! paper row per new record **without** any PDF/version.  The user can attach
//! a PDF later (drag-and-drop) or keep the record as a citation-only entry.
//!
//! Safety rails: the text is capped at 5 MB and one import at 2000 records, a
//! record without a title is reported as failed instead of inserting a blank
//! row, and dedupe reuses the library-wide identity rules (DOI, arXiv id with
//! `vN` stripped, normalized title) that `organization::list_duplicates` uses.

use crate::library::{now_ms, Library};
use anyhow::{ensure, Result};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Hard input cap: a `.bib`/`.ris` file (not a PDF) should never exceed this.
pub const MAX_BIBLIOGRAPHY_BYTES: usize = 5 * 1024 * 1024;
/// Hard cap for one import; the app batches larger libraries.
pub const MAX_BIBLIOGRAPHY_ENTRIES: usize = 2000;
/// Maximum number of per-entry errors echoed back (the `failed` count is exact).
const MAX_REPORTED_ERRORS: usize = 50;

/// One parsed bibliography record before normalization/insertion.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct BibEntry {
    pub title: String,
    pub authors: String,
    pub year: String,
    pub venue: String,
    pub doi: String,
    pub arxiv: String,
    pub abstract_text: String,
    pub volume: String,
    pub issue: String,
    pub pages: String,
}

fn author_separator() -> &'static regex::Regex {
    static SEPARATOR: OnceLock<regex::Regex> = OnceLock::new();
    SEPARATOR.get_or_init(|| regex::Regex::new(r"(?i)\s+and\s+").expect("author separator regex"))
}

/// Collapse a BibTeX `and` author list into the library's `", "` convention.
fn join_bibtex_authors(raw: &str) -> String {
    author_separator()
        .split(raw)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

/// First plausible 4-digit year (BibTeX `year`, RIS `PY`/`DA`, `2024-05-01`).
fn extract_year(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    let mut index = 0;
    while index + 4 <= chars.len() {
        let window = &chars[index..index + 4];
        if window.iter().all(char::is_ascii_digit) {
            let year: i32 = window.iter().collect::<String>().parse().unwrap_or(0);
            if (1000..=2999).contains(&year) {
                return year.to_string();
            }
        }
        index += 1;
    }
    String::new()
}

/// If a `url` field points at a DOI resolver, recover the identifier.
fn doi_from_url(url: &str) -> String {
    let lower = url.to_ascii_lowercase();
    for marker in ["doi.org/", "dx.doi.org/"] {
        if let Some(position) = lower.find(marker) {
            let start = position + marker.len();
            return url[start..].trim().trim_end_matches('/').to_string();
        }
    }
    String::new()
}

// ---- BibTeX ---------------------------------------------------------------

/// Strip TeX markup that would otherwise end up in the library title.
fn flatten_tex(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    let mut out = String::new();
    let mut index = 0;
    while index < chars.len() {
        let current = chars[index];
        match current {
            '\\' => {
                index += 1;
                if index >= chars.len() {
                    break;
                }
                let next = chars[index];
                if next.is_ascii_alphabetic() {
                    // Control word such as `\textit` / `\emph`: drop the command,
                    // keep the braced argument content.
                    while index < chars.len() && chars[index].is_ascii_alphabetic() {
                        index += 1;
                    }
                } else if matches!(next, '&' | '%' | '$' | '#' | '_' | '{' | '}' | '\\') {
                    out.push(next);
                    index += 1;
                } else {
                    // Accent marker (`\'`, `\"`, `\^`, …): the following base
                    // character is handled by the next loop iteration.
                    index += 1;
                }
            }
            '{' | '}' => index += 1,
            '~' => {
                out.push(' ');
                index += 1;
            }
            _ => {
                out.push(current);
                index += 1;
            }
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Split a field value on top-level `#` concatenation markers.
fn split_concatenation(raw: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut braces = 0i32;
    let mut quoted = false;
    let mut escaped = false;
    for character in raw.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            continue;
        }
        if character == '\\' {
            current.push(character);
            escaped = true;
            continue;
        }
        match character {
            '{' => {
                braces += 1;
                current.push(character);
            }
            '}' => {
                braces -= 1;
                current.push(character);
            }
            '"' if braces == 0 => {
                quoted = !quoted;
                current.push(character);
            }
            '#' if braces == 0 && !quoted => {
                parts.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(character),
        }
    }
    parts.push(current.trim().to_string());
    parts
}

fn decode_bib_value(raw: &str, macros: &HashMap<String, String>) -> String {
    // BIB-03: concatenate the *raw* segment contents before flattening so a
    // separator space (`"Concatenated" # " title"`) is not trimmed away, and
    // resolve bare `@string` identifiers.
    let joined = split_concatenation(raw)
        .into_iter()
        .map(|segment| {
            let segment = segment.trim();
            let inner = if segment.len() >= 2 && segment.starts_with('{') && segment.ends_with('}') {
                &segment[1..segment.len() - 1]
            } else if segment.len() >= 2 && segment.starts_with('"') && segment.ends_with('"') {
                &segment[1..segment.len() - 1]
            } else {
                segment
            };
            if segment == inner && !inner.contains(' ') {
                if let Some(value) = macros.get(&inner.to_ascii_lowercase()) {
                    return value.clone();
                }
            }
            inner.to_string()
        })
        .collect::<String>();
    flatten_tex(&joined)
}

/// Split the inside of an `@article{…}` body into `(lowercase name, decoded value)`.
fn split_bib_fields(body: &str, macros: &HashMap<String, String>) -> Vec<(String, String)> {
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut braces = 0i32;
    let mut quoted = false;
    let mut escaped = false;
    for character in body.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            continue;
        }
        if character == '\\' {
            current.push(character);
            escaped = true;
            continue;
        }
        match character {
            '{' => {
                braces += 1;
                current.push(character);
            }
            '}' => {
                braces -= 1;
                current.push(character);
            }
            '"' if braces == 0 => {
                quoted = !quoted;
                current.push(character);
            }
            ',' if braces == 0 && !quoted => {
                parts.push(std::mem::take(&mut current));
            }
            _ => current.push(character),
        }
    }
    if !current.trim().is_empty() {
        parts.push(current);
    }
    let mut fields = Vec::new();
    for part in parts {
        let mut braces = 0i32;
        let mut quoted = false;
        let mut escaped = false;
        let mut split_at = None;
        for (index, character) in part.char_indices() {
            if escaped {
                escaped = false;
                continue;
            }
            if character == '\\' {
                escaped = true;
                continue;
            }
            match character {
                '{' => braces += 1,
                '}' => braces -= 1,
                '"' if braces == 0 => quoted = !quoted,
                '=' if braces == 0 && !quoted => {
                    split_at = Some(index);
                    break;
                }
                _ => {}
            }
        }
        let Some(split_at) = split_at else { continue };
        let name = part[..split_at].trim().to_ascii_lowercase();
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            continue;
        }
        fields.push((name, decode_bib_value(&part[split_at + 1..], macros)));
    }
    fields
}

fn entry_from_bib_fields(fields: &[(String, String)]) -> Result<BibEntry, String> {
    let get = |key: &str| {
        fields
            .iter()
            .rev()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.trim().to_string())
            .unwrap_or_default()
    };
    let title = get("title");
    if title.is_empty() {
        return Err("缺少 title 字段".into());
    }
    let url = get("url");
    let mut doi = get("doi");
    if doi.is_empty() {
        doi = doi_from_url(&url);
    }
    let arxiv = [get("arxiv"), get("eprint")]
        .into_iter()
        .find(|id| crate::citations::valid_arxiv(&crate::citations::arxiv(id))).unwrap_or_default();
    let venue = {
        let journal = get("journal");
        if !journal.is_empty() {
            journal
        } else {
            let booktitle = get("booktitle");
            if !booktitle.is_empty() {
                booktitle
            } else {
                get("publisher")
            }
        }
    };
    let year = {
        let year = extract_year(&get("year"));
        if year.is_empty() {
            extract_year(&get("date"))
        } else {
            year
        }
    };
    let volume = get("volume");
    let issue = {
        let number = get("number");
        if number.is_empty() { get("issue") } else { number }
    };
    let pages = {
        let value = get("pages");
        if value.is_empty() { get("page") } else { value }
    };
    Ok(BibEntry {
        title,
        authors: join_bibtex_authors(&get("author")),
        year,
        venue,
        doi,
        arxiv,
        abstract_text: get("abstract"),
        volume,
        issue,
        pages,
    })
}

/// Parse a BibTeX file into records.  `@comment`/`@preamble`/`@string` are
/// skipped; a malformed entry becomes one `Err` so the rest still imports.
pub fn parse_bibtex(text: &str) -> Vec<Result<BibEntry, String>> {
    let chars: Vec<char> = text.chars().collect();
    let mut entries = Vec::new();
    let mut macros: HashMap<String, String> = HashMap::new();
    let mut index = 0;
    while index < chars.len() {
        if chars[index] != '@' {
            index += 1;
            continue;
        }
        let entry_start = index;
        index += 1;
        let type_start = index;
        while index < chars.len() && chars[index].is_ascii_alphabetic() {
            index += 1;
        }
        let kind: String = chars[type_start..index].iter().collect::<String>().to_ascii_lowercase();
        while index < chars.len() && chars[index].is_whitespace() {
            index += 1;
        }
        if index >= chars.len() || (chars[index] != '{' && chars[index] != '(') {
            index = entry_start + 1;
            continue;
        }
        let open = chars[index];
        let body_start = index + 1;
        index = body_start;
        let mut braces = if open == '{' { 1i32 } else { 0i32 };
        let mut parens = if open == '(' { 1i32 } else { 0i32 };
        let mut quoted = false;
        let mut escaped = false;
        let mut body_end = None;
        while index < chars.len() {
            let character = chars[index];
            if escaped {
                escaped = false;
                index += 1;
                continue;
            }
            if character == '\\' {
                escaped = true;
                index += 1;
                continue;
            }
            if open == '(' {
                if braces > 0 || character == '{' {
                    if character == '{' {
                        braces += 1;
                    } else if character == '}' {
                        braces -= 1;
                    }
                } else if character == '"' {
                    quoted = !quoted;
                } else if !quoted {
                    match character {
                        '(' => parens += 1,
                        ')' => {
                            parens -= 1;
                            if parens == 0 {
                                body_end = Some(index);
                                break;
                            }
                        }
                        _ => {}
                    }
                }
            } else {
                match character {
                    '{' => braces += 1,
                    '}' => {
                        braces -= 1;
                        if braces == 0 {
                            body_end = Some(index);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            index += 1;
        }
        let Some(end) = body_end else {
            entries.push(Err("BibTeX 条目缺少结束括号".into()));
            // BIB-04: recover at the next `@entry` instead of dropping the rest
            // of the file because one entry is malformed.
            let Some(next) = chars[body_start..].iter().position(|c| *c == '@') else { break };
            index = body_start + next;
            continue;
        };
        let body: String = chars[body_start..end].iter().collect();
        index = end + 1;
        if matches!(kind.as_str(), "comment" | "preamble") {
            continue;
        }
        if kind == "string" {
            for (name, value) in split_bib_fields(&body, &macros) {
                macros.insert(name, value);
            }
            continue;
        }
        entries.push(entry_from_bib_fields(&split_bib_fields(&body, &macros)));
        if entries.len() > MAX_BIBLIOGRAPHY_ENTRIES {
            break;
        }
    }
    entries
}

// ---- RIS ------------------------------------------------------------------

/// Parse an RIS file (`TY  - JOUR` … `ER  - `) into records.
pub fn parse_ris(text: &str) -> Vec<Result<BibEntry, String>> {
    let mut entries = Vec::new();
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut authors: Vec<String> = Vec::new();
    let finish = |fields: &mut HashMap<String, String>, authors: &mut Vec<String>, entries: &mut Vec<Result<BibEntry, String>>| {
        let mut taken = HashMap::new();
        for (key, value) in fields.drain() {
            taken.insert(key, value);
        }
        let authors = authors.drain(..).collect::<Vec<_>>();
        if taken.is_empty() && authors.is_empty() {
            return;
        }
        let title = taken.get("title").cloned().unwrap_or_default().trim().to_string();
        if title.is_empty() {
            entries.push(Err("缺少 TI/T1 标题".into()));
            return;
        }
        let url = taken.get("url").cloned().unwrap_or_default();
        let mut doi = taken.get("doi").cloned().unwrap_or_default();
        if doi.is_empty() {
            doi = doi_from_url(&url);
        }
        let mut arxiv = taken.get("arxiv").cloned().unwrap_or_default();
        if arxiv.is_empty() {
            for key in ["an", "c7"] {
                let candidate = taken.get(key).cloned().unwrap_or_default();
                if !candidate.is_empty() {
                    arxiv = candidate;
                    break;
                }
            }
        }
        let year = {
            let year = extract_year(taken.get("year").map(String::as_str).unwrap_or(""));
            if year.is_empty() {
                extract_year(taken.get("date").map(String::as_str).unwrap_or(""))
            } else {
                year
            }
        };
        let venue = ["venue", "journal", "booktitle"]
            .iter()
            .filter_map(|key| taken.get(*key).map(String::as_str))
            .find(|value| !value.trim().is_empty())
            .unwrap_or("")
            .trim()
            .to_string();
        let volume = taken.get("volume").cloned().unwrap_or_default().trim().to_string();
        let issue = taken.get("issue").cloned().unwrap_or_default().trim().to_string();
        let start_page = taken.get("sp").cloned().unwrap_or_default().trim().to_string();
        let end_page = taken.get("ep").cloned().unwrap_or_default().trim().to_string();
        let pages = if start_page.is_empty() {
            end_page
        } else if end_page.is_empty() || start_page.contains('-') || start_page.contains('–') {
            start_page
        } else {
            format!("{start_page}-{end_page}")
        };
        entries.push(Ok(BibEntry {
            title,
            authors: authors.iter().map(|name| name.trim()).filter(|name| !name.is_empty()).collect::<Vec<_>>().join(", "),
            year,
            venue,
            doi: doi.trim().to_string(),
            arxiv: if crate::citations::valid_arxiv(&crate::citations::arxiv(&arxiv)) { arxiv.trim().to_string() } else { String::new() },
            abstract_text: taken
                .get("abstract")
                .cloned()
                .or_else(|| taken.get("n2").cloned())
                .unwrap_or_default()
                .trim()
                .to_string(),
            volume,
            issue,
            pages,
        }));
    };
    let mut last_tag = String::new();
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let mut chars = line.chars();
        let tag: String = chars.by_ref().take(2).collect::<String>().trim().to_ascii_uppercase();
        if tag.len() != 2 || !tag.chars().all(|c| c.is_ascii_alphanumeric()) || !chars.as_str().trim_start().starts_with('-') {
            // BIB-05: RIS wraps long abstracts on indented continuation lines.
            if matches!(last_tag.as_str(), "AB" | "N2") {
                if let Some(existing) = fields.get_mut("abstract") {
                    if !existing.is_empty() {
                        existing.push(' ');
                    }
                    existing.push_str(line.trim());
                }
            }
            continue;
        }
        last_tag = tag.clone();
        let rest: String = chars.collect();
        let value = rest.trim_start().trim_start_matches('-').trim().to_string();
        match tag.as_str() {
            "TY" => {
                if !fields.is_empty() || !authors.is_empty() {
                    finish(&mut fields, &mut authors, &mut entries);
                }
            }
            "ER" => finish(&mut fields, &mut authors, &mut entries),
            "TI" | "T1" => {
                fields.entry("title".into()).or_insert(value);
            }
            "AU" | "A1" => {
                if !value.is_empty() {
                    // `Doe, Jane` is ONE author ("Family, Given"), not two.
                    // Canonicalise to "Jane Doe" so the CSV-style author string
                    // and the RIS writer keep it as a single name.
                    let author = match value.split_once(',') {
                        Some((family, given)) if !family.trim().is_empty() && !given.trim().is_empty() && !given.contains(',') => {
                            format!("{} {}", given.trim(), family.trim())
                        }
                        _ => value,
                    };
                    authors.push(author);
                }
            }
            "PY" | "Y1" => {
                fields.entry("year".into()).or_insert(value);
            }
            "DA" => {
                fields.entry("date".into()).or_insert(value);
            }
            "JO" | "JF" | "T2" | "BT" => {
                fields.entry("venue".into()).or_insert(value);
            }
            "VL" => {
                fields.entry("volume".into()).or_insert(value);
            }
            "IS" => {
                fields.entry("issue".into()).or_insert(value);
            }
            "SP" => {
                fields.entry("sp".into()).or_insert(value);
            }
            "EP" => {
                fields.entry("ep".into()).or_insert(value);
            }
            "DO" => {
                fields.entry("doi".into()).or_insert(value);
            }
            "AB" | "N2" => {
                fields.entry("abstract".into()).or_insert(value);
            }
            "UR" => {
                fields.entry("url".into()).or_insert(value);
            }
            "AN" | "C7" => {
                fields.entry("an".into()).or_insert(value);
            }
            _ => {}
        }
        if entries.len() > MAX_BIBLIOGRAPHY_ENTRIES {
            break;
        }
    }
    if !fields.is_empty() || !authors.is_empty() {
        finish(&mut fields, &mut authors, &mut entries);
    }
    entries
}

// ---- import ---------------------------------------------------------------

#[derive(Default)]
struct ExistingIndex {
    doi: HashMap<String, String>,
    arxiv: HashMap<String, String>,
    title: HashMap<String, String>,
}

impl ExistingIndex {
    fn load(conn: &rusqlite::Connection) -> Result<Self> {
        let mut index = Self::default();
        let mut stmt = conn.prepare("SELECT id,title,doi,arxiv FROM papers")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;
        for row in rows.filter_map(std::result::Result::ok) {
            index.remember(&row.0, &row.1, row.2.as_deref(), row.3.as_deref());
        }
        Ok(index)
    }

    fn remember(&mut self, id: &str, title: &str, doi: Option<&str>, arxiv: Option<&str>) {
        if let Some(key) = doi_key(doi.unwrap_or("")) {
            self.doi.entry(key).or_insert_with(|| id.to_string());
        }
        if let Some(key) = arxiv_key(arxiv.unwrap_or("")) {
            self.arxiv.entry(key).or_insert_with(|| id.to_string());
        }
        let normalized = crate::pdfmeta::normalize_title(title);
        if normalized.chars().count() >= 10 {
            self.title.entry(normalized).or_insert_with(|| id.to_string());
        }
    }

    fn duplicate_of(&self, doi: Option<&str>, arxiv: Option<&str>, title: &str) -> Option<&String> {
        // BIB-01: two same-title records with *different valid* DOIs are
        // different papers.  An identifier is authoritative: only fall through
        // to title matching when neither identifier is present/valid.
        if let Some(key) = doi.and_then(doi_key) {
            return self.doi.get(&key);
        }
        if let Some(key) = arxiv.and_then(arxiv_key) {
            return self.arxiv.get(&key);
        }
        let normalized = crate::pdfmeta::normalize_title(title);
        if normalized.chars().count() >= 10 {
            return self.title.get(&normalized);
        }
        None
    }
}

/// Normalized DOI key, only when the identifier is actually a DOI.
fn doi_key(raw: &str) -> Option<String> {
    let normalized = crate::citations::doi(raw);
    crate::citations::valid_doi(&normalized).then_some(normalized)
}

fn arxiv_key(raw: &str) -> Option<String> {
    let normalized = crate::citations::arxiv(raw);
    crate::citations::valid_arxiv(&normalized).then_some(normalized)
}

/// Normalize one parsed record into the columns the `papers` table stores.
fn normalize(entry: BibEntry) -> Result<BibEntry, String> {
    let title = entry.title.trim().to_string();
    if title.is_empty() {
        return Err("标题为空".into());
    }
    if title.chars().count() > 1000 {
        return Err("标题超过 1000 字".into());
    }
    let authors = entry.authors.trim().to_string();
    if authors.chars().count() > 4000 {
        return Err("作者列表超过 4000 字".into());
    }
    let abstract_text = entry.abstract_text.trim().to_string();
    if abstract_text.len() > 200_000 {
        return Err("摘要超过 200KB".into());
    }
    let doi = {
        let value = entry.doi.trim();
        if value.is_empty() {
            String::new()
        } else {
            crate::citations::doi(value)
        }
    };
    let arxiv = {
        let value = entry.arxiv.trim();
        if value.is_empty() {
            String::new()
        } else {
            crate::citations::arxiv(value)
        }
    };
    let volume = entry.volume.trim().to_string();
    let issue = entry.issue.trim().to_string();
    let pages = entry.pages.trim().to_string();
    if volume.chars().count() > 100 || issue.chars().count() > 100 || pages.chars().count() > 100 {
        return Err("卷期页码字段过长".into());
    }
    Ok(BibEntry {
        title,
        authors,
        year: extract_year(&entry.year),
        venue: entry.venue.trim().to_string(),
        doi,
        arxiv,
        abstract_text,
        volume,
        issue,
        pages,
    })
}

/// RPC `import_bibliography {format:"bibtex"|"ris", text}`.
///
/// Inserts metadata-only papers and returns `{imported,duplicates,failed,errors}`.
/// Duplicate rows (same DOI / arXiv id / normalized title, including records
/// already in the trash) are counted instead of inserted.  No filesystem or
/// network access happens here.
pub fn import_bibliography(lib: &Library, params: &Value) -> Result<Value> {
    let format = params.get("format").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
    ensure!(matches!(format.as_str(), "bibtex" | "ris"), "不支持的文献格式：{format}（仅支持 bibtex / ris）");
    let text = params.get("text").and_then(Value::as_str).unwrap_or("");
    ensure!(!text.trim().is_empty(), "文献内容为空");
    ensure!(text.len() <= MAX_BIBLIOGRAPHY_BYTES, "文献文件过大（最多 5MB）");
    let parsed = if format == "ris" { parse_ris(text) } else { parse_bibtex(text) };
    ensure!(
        parsed.len() <= MAX_BIBLIOGRAPHY_ENTRIES,
        "一次最多导入 {MAX_BIBLIOGRAPHY_ENTRIES} 条文献（当前 {} 条）",
        parsed.len()
    );

    let conn = lib.conn();
    let mut index = ExistingIndex::load(&conn)?;
    let tx = conn.unchecked_transaction()?;
    let mut imported = 0usize;
    let mut duplicates = 0usize;
    let mut failed = 0usize;
    let mut errors: Vec<String> = Vec::new();
    let mut paper_ids: Vec<String> = Vec::new();
    for (position, record) in parsed.into_iter().enumerate() {
        let entry = match record.and_then(normalize) {
            Ok(entry) => entry,
            Err(error) => {
                failed += 1;
                if errors.len() < MAX_REPORTED_ERRORS {
                    errors.push(format!("第 {} 条：{error}", position + 1));
                }
                continue;
            }
        };
        let doi = (!entry.doi.is_empty()).then_some(entry.doi.as_str());
        let arxiv = (!entry.arxiv.is_empty()).then_some(entry.arxiv.as_str());
        if let Some(existing) = index.duplicate_of(doi, arxiv, &entry.title) {
            duplicates += 1;
            if !paper_ids.contains(existing) { paper_ids.push(existing.clone()); }
            continue;
        }
        let id = uuid::Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO papers(id,title,authors,year,venue,doi,arxiv,volume,issue,pages,abstract,imported_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            params![
                id,
                entry.title,
                entry.authors,
                (!entry.year.is_empty()).then_some(entry.year.as_str()),
                (!entry.venue.is_empty()).then_some(entry.venue.as_str()),
                doi,
                arxiv,
                (!entry.volume.is_empty()).then_some(entry.volume.as_str()),
                (!entry.issue.is_empty()).then_some(entry.issue.as_str()),
                (!entry.pages.is_empty()).then_some(entry.pages.as_str()),
                (!entry.abstract_text.is_empty()).then_some(entry.abstract_text.as_str()),
                now_ms(),
                now_ms(),
            ],
        )?;
        index.remember(&id, &entry.title, doi, arxiv);
        paper_ids.push(id);
        imported += 1;
    }
    tx.commit()?;
    if failed > errors.len() {
        errors.push(format!("另有 {} 条失败记录未展开", failed - errors.len()));
    }
    let mut out = json!({
        "imported": imported,
        "duplicates": duplicates,
        "failed": failed,
        "errors": errors,
        "paper_ids": paper_ids,
    });
    if let Some(first) = paper_ids.first() {
        out["paper_id"] = json!(first);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Library;
    use std::path::PathBuf;

    fn temp_lib() -> (std::sync::Arc<Library>, PathBuf) {
        let root = std::env::temp_dir().join(format!("moonlight-bibliography-{}", uuid::Uuid::new_v4()));
        let lib = Library::new(&root).unwrap();
        (lib, root)
    }

    fn paper_count(lib: &Library) -> i64 {
        lib.conn().query_row("SELECT COUNT(*) FROM papers", [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn parses_bibtex_fields_authors_and_tex_protection() {
        let text = r#"
@comment{this is ignored}
@string{publisher = "ACM"}
@article{vaswani2017,
  title = {Attention Is {All} You Need},
  author = {Ashish Vaswani and Noam Shazeer AND Jakob Uszkoreit},
  journal = {NeurIPS},
  year = {2017},
  doi = {10.5555/3295222.3295349},
  eprint = {1706.03762v5},
  archiveprefix = {arXiv},
  abstract = {The dominant sequence transduction models are based on complex recurrent networks.},
  url = {https://example.org/paper}
}
@inproceedings(paren2024,
  title = "A Q\&A Benchmark",
  author = "Ada Lovelace",
  booktitle = {Proc. of {ACL}},
  date = {2024-05-01},
  url = {https://doi.org/10.1000/ABC}
)
"#;
        let entries = parse_bibtex(text);
        assert_eq!(entries.len(), 2, "comment/string/environment markers are skipped: {entries:?}");
        let first = entries[0].as_ref().unwrap();
        assert_eq!(first.title, "Attention Is All You Need");
        assert_eq!(first.authors, "Ashish Vaswani, Noam Shazeer, Jakob Uszkoreit");
        assert_eq!(first.year, "2017");
        assert_eq!(first.venue, "NeurIPS");
        assert_eq!(first.doi, "10.5555/3295222.3295349");
        assert_eq!(first.arxiv, "1706.03762v5");
        assert!(first.abstract_text.contains("dominant sequence"));

        let second = entries[1].as_ref().unwrap();
        assert_eq!(second.title, "A Q&A Benchmark");
        assert_eq!(second.authors, "Ada Lovelace");
        assert_eq!(second.venue, "Proc. of ACL");
        assert_eq!(second.year, "2024", "date is used when year is absent");
        assert_eq!(second.doi, "10.1000/ABC", "a doi.org url is recovered as the identifier");

        assert!(parse_bibtex("@article{broken, title={unterminated").first().unwrap().is_err());
        assert!(parse_bibtex("@article{no-title, author={A}}").first().unwrap().is_err());
        assert_eq!(parse_bibtex("just some free text, no entries"), Vec::new());
    }

    #[test]
    fn parses_ris_records_with_authors_abstract_and_arxiv() {
        let text = "\
TY  - JOUR
TI  - Efficient Serving Systems
AU  - Ada Lovelace
AU  - Alan Turing
PY  - 2021
JO  - ASPLOS
DO  - 10.1000/serve
AB  - A study of serving.
AN  - 2401.00001v3
ER  - 

TY  - JOUR
T1  - Second Paper
A1  - Grace Hopper
Y1  - 1952
ER  - 

TY  - JOUR
AU  - Nobody
ER  - 
";
        let entries = parse_ris(text);
        assert_eq!(entries.len(), 3, "{entries:?}");
        let first = entries[0].as_ref().unwrap();
        assert_eq!(first.title, "Efficient Serving Systems");
        assert_eq!(first.authors, "Ada Lovelace, Alan Turing");
        assert_eq!(first.year, "2021");
        assert_eq!(first.venue, "ASPLOS");
        assert_eq!(first.doi, "10.1000/serve");
        assert_eq!(first.arxiv, "2401.00001v3");
        assert_eq!(first.abstract_text, "A study of serving.");
        let second = entries[1].as_ref().unwrap();
        assert_eq!(second.title, "Second Paper");
        assert_eq!(second.year, "1952");
        assert!(entries[2].is_err(), "a record without TI/T1 is reported, not inserted");
    }

    #[test]
    fn imports_metadata_only_and_dedupes_by_doi_arxiv_and_title() {
        let (lib, root) = temp_lib();
        let text = r#"
@article{a,
  title = {Attention Is All You Need}, author = {Ashish Vaswani and Noam Shazeer},
  journal = {NeurIPS}, year = {2017}, doi = {10.5555/3295222.3295349},
  eprint = {1706.03762}, abstract = {An abstract.}
}
@article{b, title = {Same DOI Different Title}, author = {Someone}, doi = {10.5555/3295222.3295349}}
@article{c, title = {Same arXiv With Version}, author = {Someone}, eprint = {1706.03762v5}}
@article{d, title = {Attention is all you need!}, author = {Someone}}
@article{e, title = {Efficient Serving Systems}, author = {Ada Lovelace}, year = {2021}, journal = {ASPLOS}}
@article{f, author = {No Title}}
"#;
        let result = import_bibliography(&lib, &json!({"format":"bibtex","text":text})).unwrap();
        assert_eq!(result["imported"], json!(2), "{result}");
        assert_eq!(result["duplicates"], json!(3), "{result}");
        assert_eq!(result["failed"], json!(1), "{result}");
        assert!(result["errors"].as_array().unwrap().iter().any(|error| error.as_str().unwrap().contains("第 6 条")), "{result}");
        assert_eq!(paper_count(&lib), 2, "metadata-only import creates paper rows only");
        assert_eq!(lib.conn().query_row("SELECT COUNT(*) FROM versions", [], |row| row.get::<_, i64>(0)).unwrap(), 0);
        let paper = lib.get_paper(&result_primary(&lib, "Attention Is All You Need")).unwrap();
        assert_eq!(paper["title"], json!("Attention Is All You Need"));
        assert_eq!(paper["authors"], json!("Ashish Vaswani, Noam Shazeer"));
        assert_eq!(paper["year"], json!("2017"));
        assert_eq!(paper["venue"], json!("NeurIPS"));
        assert_eq!(paper["doi"], json!("10.5555/3295222.3295349"));
        assert_eq!(paper["arxiv"], json!("1706.03762"), "arXiv version suffix is stripped");
        assert_eq!(paper["abstract"], json!("An abstract."));
        assert_eq!(paper["versions"].as_array().unwrap().len(), 0);

        // Re-importing the same text is idempotent.
        let again = import_bibliography(&lib, &json!({"format":"bibtex","text":text})).unwrap();
        assert_eq!(again["imported"], json!(0), "{again}");
        assert_eq!(again["duplicates"], json!(5), "{again}");
        assert_eq!(paper_count(&lib), 2);

        // Cross-format dedupe also works against an existing library row.
        let ris = "TY  - JOUR\nTI  - Efficient serving systems\nAU  - Ada Lovelace\nER  - \n\nTY  - JOUR\nTI  - A Brand New RIS Paper\nPY  - 2022\nER  - \n";
        let mixed = import_bibliography(&lib, &json!({"format":"ris","text":ris})).unwrap();
        assert_eq!(mixed["imported"], json!(1), "{mixed}");
        assert_eq!(mixed["duplicates"], json!(1), "title match spans formats: {mixed}");
        assert_eq!(paper_count(&lib), 3);

        lib.conn().execute("INSERT INTO papers(id,title,authors,doi,imported_at,updated_at) VALUES('manual','Manual Paper','', '10.1000/manual',0,0)", []).unwrap();
        let manual = import_bibliography(&lib, &json!({"format":"bibtex","text":"@article{m, title={Another Title Entirely}, doi={https://doi.org/10.1000/MANUAL}}"})).unwrap();
        assert_eq!(manual["imported"], json!(0), "{manual}");
        assert_eq!(manual["duplicates"], json!(1), "DOI normalization catches URL/case variants: {manual}");

        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    fn result_primary(lib: &Library, title: &str) -> String {
        lib.conn()
            .query_row("SELECT id FROM papers WHERE title=?", [title], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn rejects_oversized_inputs_and_unsupported_formats() {
        let (lib, root) = temp_lib();
        let huge = "x".repeat(MAX_BIBLIOGRAPHY_BYTES + 1);
        let error = import_bibliography(&lib, &json!({"format":"bibtex","text":huge})).unwrap_err().to_string();
        assert!(error.contains("过大"), "{error}");

        let many = (0..=MAX_BIBLIOGRAPHY_ENTRIES)
            .map(|index| format!("@article{{k{index}, title={{Unique title number {index} with enough words}}}}"))
            .collect::<Vec<_>>()
            .join("\n");
        let error = import_bibliography(&lib, &json!({"format":"bibtex","text":many})).unwrap_err().to_string();
        assert!(error.contains("2000"), "{error}");

        let error = import_bibliography(&lib, &json!({"format":"endnote","text":"@x{}"})).unwrap_err().to_string();
        assert!(error.contains("不支持"), "{error}");
        assert!(import_bibliography(&lib, &json!({"format":"bibtex","text":"   "})).is_err());
        assert!(import_bibliography(&lib, &json!({})).is_err());
        assert_eq!(paper_count(&lib), 0);

        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn bibtex_string_macros_and_concatenation_keep_spacing() {
        let text = r#"@string{conf = "NeurIPS"}
@article{concat, title = {A} # " Concatenated" # " Title", journal = conf, year = 2024}"#;
        let entries = parse_bibtex(text);
        assert_eq!(entries.len(), 1, "{entries:?}");
        let entry = entries[0].as_ref().unwrap();
        assert_eq!(entry.title, "A Concatenated Title");
        assert_eq!(entry.venue, "NeurIPS");
        assert_eq!(entry.year, "2024");
    }

    #[test]
    fn a_broken_entry_does_not_swallow_later_entries() {
        let text = r#"@article{broken, title = {unterminated
@article{ok, title = {Recovered Paper}, author = {Ada Lovelace}, year = {2024}}"#;
        let entries = parse_bibtex(text);
        assert_eq!(entries.len(), 2, "{entries:?}");
        assert!(entries[0].is_err());
        assert_eq!(entries[1].as_ref().unwrap().title, "Recovered Paper");
    }

    #[test]
    fn ris_family_given_author_is_one_person_and_abstract_continuations_survive() {
        let text = "TY  - JOUR\nTI  - Round Trip\nAU  - Doe, Jane\nPY  - 2024\nAB  - First line.\n      Second line.\nER  - \n";
        let entries = parse_ris(text);
        let entry = entries[0].as_ref().unwrap();
        assert_eq!(entry.authors, "Jane Doe", "a comma is Family, Given, not two authors");
        assert!(entry.abstract_text.contains("First line. Second line."), "{}", entry.abstract_text);
    }

    #[test]
    fn same_title_with_different_dois_are_two_papers() {
        let (lib, root) = temp_lib();
        let text = r#"@article{a, title={Identical Title}, author={Ada Lovelace}, year={2024}, doi={10.1000/one}}
@article{b, title={Identical Title}, author={Ada Lovelace}, year={2024}, doi={10.1000/two}}"#;
        let report = import_bibliography(&lib, &json!({"format":"bibtex","text":text})).unwrap();
        assert_eq!(report["imported"], json!(2), "{report}");
        assert_eq!(report["duplicates"], json!(0), "{report}");
        assert_eq!(paper_count(&lib), 2);
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn exported_bibtex_keys_are_unique_and_never_empty() {
        let (lib, root) = temp_lib();
        for (index, title) in ["First Paper", "Second Paper", "Third Paper"].iter().enumerate() {
            lib.conn().execute(
                "INSERT INTO papers(id,title,authors,year,imported_at,updated_at) VALUES(?,?,?,?,?,?)",
                rusqlite::params![format!("p{index}"), title, if index == 2 { "" } else { "Ada Lovelace" }, if index == 2 { None } else { Some("2024") }, 1i64, 1i64],
            ).unwrap();
        }
        let text = lib.export(vec!["p0".into(), "p1".into(), "p2".into()], "bibtex").unwrap();
        let keys: Vec<&str> = text.lines().filter(|line| line.starts_with("@article{")).collect();
        assert_eq!(keys.len(), 3, "{text}");
        let mut names: Vec<String> = Vec::new();
        for line in keys {
            let key = line.trim_start_matches("@article{").trim_end_matches(',');
            assert!(!key.is_empty(), "empty citation key: {text}");
            names.push(key.to_string());
        }
        names.sort();
        names.dedup();
        assert_eq!(names.len(), 3, "citation keys must be unique: {text}");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn thirty_same_author_year_papers_get_unique_bibtex_keys() {
        let (lib, root) = temp_lib();
        let ids: Vec<String> = (0..30).map(|index| format!("p{index}")).collect();
        for (index, id) in ids.iter().enumerate() {
            lib.conn().execute(
                "INSERT INTO papers(id,title,authors,year,imported_at,updated_at) VALUES(?,?,?,?,?,?)",
                rusqlite::params![id, format!("Paper number {index}"), "John Doe", "2024", 1i64, 1i64],
            ).unwrap();
        }
        let text = lib.export(ids, "bibtex").unwrap();
        let mut keys: Vec<String> = text.lines().filter(|line| line.starts_with("@article{"))
            .map(|line| line.trim_start_matches("@article{").trim_end_matches(',').to_string()).collect();
        assert_eq!(keys.len(), 30, "{text}");
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), 30, "R-08: every exported key must be unique: {text}");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn bibtex_and_ris_round_trip_volume_issue_pages_cjk_and_accents() {
        let (lib, root) = temp_lib();
        let original = "TY  - JOUR\nTI  - 中文与 Résumé café 的研究\nAU  - 李 雷\nAU  - Zoë Müller\nPY  - 2025\nJO  - 测试期刊\nVL  - 42\nIS  - 3\nSP  - 101\nEP  - 118\nDO  - 10.1234/roundtrip\nER  - \n";
        let imported = import_bibliography(&lib, &json!({"format":"ris","text":original})).unwrap();
        assert_eq!(imported["imported"], 1, "{imported}");
        let pid = imported["paper_id"].as_str().unwrap().to_string();
        let paper = lib.get_paper(&pid).unwrap();
        assert_eq!(paper["title"], json!("中文与 Résumé café 的研究"));
        assert_eq!(paper["authors"], json!("李 雷, Zoë Müller"));
        assert_eq!(paper["volume"], json!("42"));
        assert_eq!(paper["issue"], json!("3"));
        assert_eq!(paper["pages"], json!("101-118"));
        let ris = lib.export(vec![pid.clone()], "ris").unwrap();
        assert!(ris.contains("VL  - 42") && ris.contains("IS  - 3") && ris.contains("SP  - 101") && ris.contains("EP  - 118"), "{ris}");
        assert!(ris.contains("中文与 Résumé café 的研究"), "{ris}");
        let bib = lib.export(vec![pid.clone()], "bibtex").unwrap();
        assert!(bib.contains("volume = {42}") && bib.contains("number = {3}") && bib.contains("pages = {101-118}"), "{bib}");
        assert!(bib.contains("中文与 Résumé café 的研究"), "{bib}");

        // Import the produced files into an empty library: every writing field
        // survives a full BibTeX/RIS round-trip, including CJK and accents.
        let (other, other_root) = temp_lib();
        let from_ris = import_bibliography(&other, &json!({"format":"ris","text":ris})).unwrap();
        assert_eq!(from_ris["imported"], 1, "{from_ris}");
        let ris_paper = other.get_paper(from_ris["paper_id"].as_str().unwrap()).unwrap();
        for (key, expected) in [("title", "中文与 Résumé café 的研究"), ("volume", "42"), ("issue", "3"), ("pages", "101-118")] {
            assert_eq!(ris_paper[key], json!(expected), "RIS round-trip lost {key}: {ris_paper}");
        }
        let from_bib = import_bibliography(&other, &json!({"format":"bibtex","text":bib})).unwrap();
        assert_eq!(from_bib["duplicates"], 1, "same record re-imported by DOI: {from_bib}");
        lib.conn().execute("DELETE FROM papers WHERE id=?", params![pid]).unwrap();
        let bib_only = import_bibliography(&lib, &json!({"format":"bibtex","text":bib})).unwrap();
        assert_eq!(bib_only["imported"], 1, "{bib_only}");
        let bib_paper = lib.get_paper(bib_only["paper_id"].as_str().unwrap()).unwrap();
        for (key, expected) in [("title", "中文与 Résumé café 的研究"), ("volume", "42"), ("issue", "3"), ("pages", "101-118")] {
            assert_eq!(bib_paper[key], json!(expected), "BibTeX round-trip lost {key}: {bib_paper}");
        }
        drop(lib); let _=std::fs::remove_dir_all(root);
        drop(other); let _=std::fs::remove_dir_all(other_root);
    }

    #[test]
    fn schema_upgrade_adds_bibliographic_fields_without_losing_rows() {
        let root = std::env::temp_dir().join(format!("moonlight-schema-v12-{}", uuid::Uuid::new_v4()));
        fs_err_create(&root);
        {
            let lib = Library::new(&root).unwrap();
            lib.conn().execute("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('v12','Legacy','',0,0)", []).unwrap();
            drop(lib);
            let conn = rusqlite::Connection::open(root.join("library.db")).unwrap();
            conn.execute_batch("ALTER TABLE papers DROP COLUMN volume; ALTER TABLE papers DROP COLUMN issue; ALTER TABLE papers DROP COLUMN pages; DELETE FROM schema_migrations WHERE version>=13;").unwrap();
        }
        let lib = Library::new(&root).unwrap();
        let paper = lib.get_paper("v12").unwrap();
        assert_eq!(paper["title"], json!("Legacy"));
        assert!(paper.get("volume").is_some());
        assert_eq!(paper["volume"], Value::Null);
        let version: i64 = lib.conn().query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(version, 13);
        let snapshots: i64 = std::fs::read_dir(root.join("backups")).unwrap().count() as i64;
        assert!(snapshots >= 1, "升级前必须保存快照");
        drop(lib);
        std::fs::remove_dir_all(root).unwrap();
    }

    fn fs_err_create(root: &std::path::Path) {
        std::fs::create_dir_all(root).unwrap();
    }

}

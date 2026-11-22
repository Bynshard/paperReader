//! Batch G8 · C10: write Moonlight annotations into a standard ISO 32000 PDF.
//!
//! The library copies are immutable: this module always writes a *new* file and
//! refuses `out == src`.  It uses the already-vendored `lopdf` crate, so export
//! is 100% offline and needs no Python/ghostscript dependency.
//!
//! Coordinates: Moonlight stores `rects` normalised with the origin at the TOP
//! left.  PDF annotations use a bottom-left origin, so every rect is flipped
//! against the page's `/MediaBox`.  `/QuadPoints` follows the PDF spec order
//! `[x1,y2, x2,y2, x1,y1, x2,y1]`.
use anyhow::{anyhow, Result};
use lopdf::{Document, Object, StringFormat};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// One annotation as persisted in SQLite, shaped for the exporter.
#[derive(Clone, Debug)]
pub struct AnnotationRow {
    /// 0-based page index inside the exported version.
    pub page: i64,
    /// Normalised top-left rects: `[{"x":0.1,"y":0.2,"w":0.3,"h":0.04}]`.
    pub rects: Value,
    pub quote: String,
    pub comment: String,
    pub color: String,
    /// `highlight` | `underline` | `strikeout` (schema v9, defaults highlight).
    pub style: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct PageBox {
    x0: f64,
    y0: f64,
    w: f64,
    h: f64,
    rotation: i64,
}

impl PageBox {
    fn to_pdf(self, x: f64, y: f64) -> (f64, f64) {
        let (u, v) = match self.rotation {
            90 => (y, x),
            180 => (1.0 - x, y),
            270 => (1.0 - y, 1.0 - x),
            _ => (x, 1.0 - y),
        };
        (self.x0 + u * self.w, self.y0 + v * self.h)
    }
}

/// Map a user-facing colour name to an RGB triplet (PDF `/C`).
fn color_rgb(name: &str) -> (f64, f64, f64) {
    match name.trim().to_ascii_lowercase().as_str() {
        "yellow" => (1.0, 0.83, 0.0),
        "green" => (0.29, 0.86, 0.5),
        "blue" => (0.38, 0.65, 0.98),
        "red" => (0.94, 0.27, 0.27),
        "pink" => (0.96, 0.45, 0.71),
        "purple" => (0.65, 0.55, 0.98),
        hex if hex.starts_with('#') && hex.len() == 7 && hex.is_ascii() => {
            let parse = |range: std::ops::Range<usize>| u8::from_str_radix(&hex[range], 16).ok();
            match (parse(1..3), parse(3..5), parse(5..7)) {
                (Some(r), Some(g), Some(b)) => (r as f64 / 255.0, g as f64 / 255.0, b as f64 / 255.0),
                _ => (1.0, 0.83, 0.0),
            }
        }
        _ => (1.0, 0.83, 0.0),
    }
}

fn subtype_for(style: &str) -> &'static str {
    match style.trim().to_ascii_lowercase().as_str() {
        "underline" => "Underline",
        "strikeout" => "StrikeOut",
        _ => "Highlight",
    }
}

/// PDF text strings need UTF-16BE + BOM for any non-ASCII comment to survive
/// Adobe Acrobat / Preview / Edge round-trips.
fn utf16be(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xFE, 0xFF];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    bytes
}

fn number(value: &Object) -> Option<f64> {
    match value {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value as f64),
        _ => None,
    }
}

fn resolve_array(doc: &Document, object: &Object) -> Option<Vec<Object>> {
    match object {
        Object::Array(values) => Some(values.clone()),
        Object::Reference(id) => match doc.get_object(*id).ok()? {
            Object::Array(values) => Some(values.clone()),
            _ => None,
        },
        _ => None,
    }
}

/// The visible page box.  pdf.js renders `/CropBox` when present, so annotation
/// coordinates are normalised against the crop box — not the (often larger)
/// `/MediaBox`.  Both boxes may be inherited from a `/Pages` ancestor.
fn page_box(doc: &Document, page_id: lopdf::ObjectId) -> Option<PageBox> {
    fn read_box(doc: &Document, raw: &Object) -> Option<(f64, f64, f64, f64)> {
        let values = resolve_array(doc, raw)?;
        let [x0, y0, x1, y1] = values.as_slice() else { return None };
        let (x0, y0, x1, y1) = (number(x0)?, number(y0)?, number(x1)?, number(y1)?);
        Some((x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)))
    }
    let mut current = page_id;
    let (mut media, mut crop, mut rotation) = (None, None, None);
    for _ in 0..32 {
        let dictionary = doc.get_dictionary(current).ok()?;
        media = media.or_else(|| dictionary.get(b"MediaBox").ok().and_then(|raw| read_box(doc, raw)));
        crop = crop.or_else(|| dictionary.get(b"CropBox").ok().and_then(|raw| read_box(doc, raw)));
        rotation = rotation.or_else(|| dictionary.get(b"Rotate").ok().and_then(|raw| {
            let value = raw.as_reference().ok().and_then(|id| doc.get_object(id).ok()).unwrap_or(raw);
            value.as_i64().ok()
        }));
        let Some(parent) = dictionary.get(b"Parent").ok().and_then(|raw| raw.as_reference().ok()) else { break };
        current = parent;
    }
    let (x0, y0, x1, y1) = match (crop, media) {
        (Some(c), Some(m)) => {
            let intersection = (c.0.max(m.0), c.1.max(m.1), c.2.min(m.2), c.3.min(m.3));
            if intersection.2 > intersection.0 && intersection.3 > intersection.1 { intersection } else { m }
        }
        (Some(bounds), None) | (None, Some(bounds)) => bounds,
        _ => return None,
    };
    let (w, h) = (x1 - x0, y1 - y0);
    (w > 0.0 && h > 0.0).then_some(PageBox { x0, y0, w, h, rotation: rotation.unwrap_or(0).rem_euclid(360) })
}

/// Annotations are stored against *source* pages (0-based), even when they are
/// attached to a translated version.  `page_map[translated_page] = source_page`,
/// so exporting the translated PDF must search for the source page and use the
/// found position.  The previous implementation indexed the map with the source
/// page (wrong direction) and exported zero annotations (NOTE-04).
fn translated_page_for(page_map: Option<&[i64]>, source_page: i64) -> Option<i64> {
    match page_map {
        None => Some(source_page),
        Some(map) => map.iter().position(|mapped| *mapped == source_page).map(|index| index as i64),
    }
}

/// Normalise two paths for the "never overwrite the source" guard, even when
/// the destination file does not exist yet.
fn comparable(path: &Path) -> PathBuf {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        return canonical;
    }
    let parent = path.parent().and_then(|value| std::fs::canonicalize(value).ok()).unwrap_or_else(|| PathBuf::from("."));
    match path.file_name() {
        Some(name) => parent.join(name),
        None => parent,
    }
}

fn normalized_rects(rects: &Value) -> Vec<(f64, f64, f64, f64)> {
    let Some(rows) = rects.as_array() else { return Vec::new() };
    rows.iter()
        .filter_map(|row| {
            let x = row.get("x")?.as_f64()?;
            let y = row.get("y")?.as_f64()?;
            let w = row.get("w")?.as_f64()?;
            let h = row.get("h")?.as_f64()?;
            if !(x.is_finite() && y.is_finite() && w.is_finite() && h.is_finite()) {
                return None;
            }
            let x = x.clamp(0.0, 1.0);
            let y = y.clamp(0.0, 1.0);
            let w = w.clamp(0.0, 1.0 - x);
            let h = h.clamp(0.0, 1.0 - y);
            (w > 0.0001 && h > 0.0001).then_some((x, y, w, h))
        })
        .collect()
}

/// Append every annotation to its page's `/Annots` array and save `out_pdf`.
/// Returns the number of rectangles written.
///
/// Existing `/Annots` entries (usually `/Link` outlines / TOC links) are preserved
/// whether the array is stored directly or behind an indirect reference.
pub fn export_annotated_pdf(
    src_pdf: &Path,
    out_pdf: &Path,
    annotations: &[AnnotationRow],
    page_map: Option<&[i64]>,
) -> Result<usize> {
    anyhow::ensure!(src_pdf.exists(), "原始 PDF 不存在，无法导出批注");
    anyhow::ensure!(comparable(src_pdf) != comparable(out_pdf), "导出路径不能是原 PDF 本身，请选择一个新文件");
    let mut doc = Document::load(src_pdf).map_err(|error| anyhow!("无法读取 PDF 以写入批注：{error}"))?;
    anyhow::ensure!(!doc.is_encrypted() && doc.trailer.get(b"Encrypt").is_err(), "PDF 已加密，请解密后再导出批注");
    let pages = doc.get_pages();
    let mut written = 0usize;

    for annotation in annotations {
        let Some(page_index) = translated_page_for(page_map, annotation.page.max(0)) else { continue };
        if page_index < 0 {
            continue;
        }
        let Some(&page_id) = pages.get(&(page_index as u32 + 1)) else { continue };
        let Some(bounds) = page_box(&doc, page_id) else { continue };

        let rects = normalized_rects(&annotation.rects);
        if rects.is_empty() {
            continue;
        }
        let style = subtype_for(&annotation.style);
        let (red, green, blue) = color_rgb(&annotation.color);
        let alpha = if style == "Highlight" { 0.35 } else { 1.0 };

        // Quads in the spec's required order; `Rect` is their bounding box.
        let mut quads: Vec<Object> = Vec::with_capacity(rects.len() * 8);
        let mut bounds_rect = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for (x, y, w, h) in &rects {
            for (x, y) in [(*x, *y), (x + w, *y), (*x, y + h), (x + w, y + h)] {
                let (px, py) = bounds.to_pdf(x, y);
                quads.extend([Object::Real(px as f32), Object::Real(py as f32)]);
                bounds_rect.0 = bounds_rect.0.min(px);
                bounds_rect.1 = bounds_rect.1.min(py);
                bounds_rect.2 = bounds_rect.2.max(px);
                bounds_rect.3 = bounds_rect.3.max(py);
            }
        }

        let comment = if annotation.comment.trim().is_empty() {
            annotation.quote.trim().to_string()
        } else {
            annotation.comment.trim().to_string()
        };
        let mut dictionary = lopdf::Dictionary::new();
        dictionary.set("Type", Object::Name(b"Annot".to_vec()));
        dictionary.set("Subtype", Object::Name(style.as_bytes().to_vec()));
        dictionary.set(
            "Rect",
            Object::Array(vec![
                Object::Real(bounds_rect.0 as f32),
                Object::Real(bounds_rect.1 as f32),
                Object::Real(bounds_rect.2 as f32),
                Object::Real(bounds_rect.3 as f32),
            ]),
        );
        dictionary.set("QuadPoints", Object::Array(quads));
        dictionary.set("C", Object::Array(vec![Object::Real(red as f32), Object::Real(green as f32), Object::Real(blue as f32)]));
        dictionary.set("CA", Object::Real(alpha as f32));
        dictionary.set("F", Object::Integer(4));
        dictionary.set("T", Object::String(utf16be("Moonlight"), StringFormat::Literal));
        if !comment.is_empty() {
            dictionary.set("Contents", Object::String(utf16be(&comment), StringFormat::Literal));
        }
        let annotation_id = doc.add_object(dictionary);

        // Resolve the existing array *before* taking a mutable borrow of the page.
        let mut existing = match doc.get_object(page_id) {
            Ok(Object::Dictionary(dictionary)) => match dictionary.get(b"Annots") {
                Ok(Object::Array(values)) => values.clone(),
                Ok(Object::Reference(id)) => match doc.get_object(*id) {
                    Ok(Object::Array(values)) => values.clone(),
                    _ => Vec::new(),
                },
                _ => Vec::new(),
            },
            _ => Vec::new(),
        };
        existing.push(Object::Reference(annotation_id));
        let page = doc.get_object_mut(page_id)?;
        let Object::Dictionary(page_dict) = page else { continue };
        page_dict.set("Annots", Object::Array(existing));
        written += rects.len();
    }

    doc.save(out_pdf).map_err(|error| anyhow!("写入带批注 PDF 失败：{error}"))?;
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;
    use serde_json::json;
    use std::fs;

    fn sample_pdf(path: &Path) {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(lopdf::dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            // Non-zero origin exercises the MediaBox offset math.
            "MediaBox" => Object::Array(vec![
                Object::Integer(10), Object::Integer(20),
                Object::Integer(610), Object::Integer(812),
            ]),
            // A pre-existing link must survive the append.
            "Annots" => Object::Array(vec![Object::Dictionary(lopdf::dictionary! {
                "Type" => "Annot", "Subtype" => "Link", "Rect" => Object::Array(vec![
                    Object::Integer(0), Object::Integer(0), Object::Integer(10), Object::Integer(10)
                ])
            })]),
        });
        let pages = lopdf::dictionary! {
            "Type" => "Pages",
            "Kids" => Object::Array(vec![Object::Reference(page_id)]),
            "Count" => Object::Integer(1),
        };
        doc.objects.insert(pages_id, Object::Dictionary(pages));
        let catalog_id = doc.add_object(lopdf::dictionary! {
            "Type" => "Catalog", "Pages" => Object::Reference(pages_id),
        });
        doc.trailer.set("Root", Object::Reference(catalog_id));
        doc.save(path).unwrap();
    }

    #[test]
    fn writes_highlight_and_underline_with_utf16be_comments() {
        let root = std::env::temp_dir().join(format!("moonlight-annot-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        let out = root.join("annotated.pdf");
        sample_pdf(&src);
        let rows = vec![
            AnnotationRow {
                page: 0,
                rects: json!([{"x":0.25,"y":0.20,"w":0.30,"h":0.04}]),
                quote: "注意力机制".into(),
                comment: "中文批注：核心结论".into(),
                color: "yellow".into(),
                style: "highlight".into(),
            },
            AnnotationRow {
                page: 0,
                rects: json!([{"x":0.10,"y":0.50,"w":0.20,"h":0.03}]),
                quote: "underline me".into(),
                comment: String::new(),
                color: "blue".into(),
                style: "underline".into(),
            },
        ];
        let written = export_annotated_pdf(&src, &out, &rows, None).unwrap();
        assert_eq!(written, 2);
        assert!(out.exists());

        let doc = Document::load(&out).unwrap();
        let page_id = *doc.get_pages().get(&1).unwrap();
        let page = doc.get_dictionary(page_id).unwrap();
        let annots = page.get(b"Annots").unwrap().as_array().unwrap();
        assert_eq!(annots.len(), 3, "the existing /Link annotation must be preserved");
        let mut subtypes = Vec::new();
        let mut contents = Vec::new();
        for object in annots {
            let annotation = match object {
                Object::Reference(id) => doc.get_dictionary(*id).ok(),
                Object::Dictionary(dictionary) => Some(dictionary),
                _ => None,
            };
            if let Some(dictionary) = annotation {
                if let Ok(subtype) = dictionary.get(b"Subtype") {
                    subtypes.push(String::from_utf8_lossy(subtype.as_name().unwrap_or_default()).to_string());
                }
                if let Ok(value) = dictionary.get(b"Contents") {
                    if let Object::String(bytes, _) = value {
                        contents.push(bytes.clone());
                    }
                }
                if dictionary.get(b"Subtype").and_then(Object::as_name).map(|name| name == b"Highlight").unwrap_or(false) {
                    let quad = dictionary.get(b"QuadPoints").unwrap().as_array().unwrap();
                    assert_eq!(quad.len(), 8, "one rect means eight QuadPoints numbers");
                    let rect = dictionary.get(b"Rect").unwrap().as_array().unwrap();
                    let values: Vec<f64> = rect.iter().filter_map(number).collect();
                    assert_eq!(values.len(), 4, "Rect keeps four numeric bounds: {rect:?}");
                    assert!(values[0] >= 10.0 && values[2] <= 610.0, "rect stays inside the offset MediaBox");
                    assert!(values[1] >= 20.0 && values[3] <= 812.0);
                }
            }
        }
        assert!(subtypes.contains(&"Link".to_string()));
        assert!(subtypes.contains(&"Highlight".to_string()));
        assert!(subtypes.contains(&"Underline".to_string()));
        assert!(contents.iter().any(|bytes| bytes.starts_with(&[0xFE, 0xFF])), "Chinese comment keeps the UTF-16BE BOM");
        assert!(contents.iter().any(|bytes| {
            String::from_utf16_lossy(&bytes[2..].chunks(2).map(|pair| u16::from_be_bytes([pair[0], pair[1]])).collect::<Vec<_>>()).contains("核心结论")
        }));

        // The source PDF must never be modified.
        assert_eq!(Document::load(&src).unwrap().get_pages().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_to_overwrite_the_source_pdf() {
        let root = std::env::temp_dir().join(format!("moonlight-annot-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        sample_pdf(&src);
        let rows = vec![AnnotationRow {
            page: 0,
            rects: json!([{"x":0.1,"y":0.1,"w":0.1,"h":0.1}]),
            quote: "q".into(),
            comment: String::new(),
            color: "yellow".into(),
            style: "highlight".into(),
        }];
        assert!(export_annotated_pdf(&src, &src, &rows, None).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn maps_source_pages_through_the_translation_page_map() {
        let root = std::env::temp_dir().join(format!("moonlight-annot-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        let out = root.join("annotated.pdf");
        sample_pdf(&src);
        let rows = vec![AnnotationRow {
            page: 0,
            rects: json!([{"x":0.3,"y":0.3,"w":0.1,"h":0.1}]),
            quote: "mapped".into(),
            comment: "mapped page".into(),
            color: "green".into(),
            style: "strikeout".into(),
        }];
        // Page map [1] sends source page 0 to translated page 1; the one-page PDF
        // has no page 2, so nothing is written (no crash, no wrong-page write).
        assert_eq!(export_annotated_pdf(&src, &out, &rows, Some(&[1])).unwrap(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    fn multi_page_pdf(path: &Path, pages: usize, crop: Option<[i64; 4]>) {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for _ in 0..pages {
            let mut dictionary = lopdf::Dictionary::new();
            dictionary.set("Type", Object::Name(b"Page".to_vec()));
            dictionary.set("Parent", Object::Reference(pages_id));
            dictionary.set("MediaBox", Object::Array(vec![
                Object::Integer(0), Object::Integer(0), Object::Integer(600), Object::Integer(800),
            ]));
            if let Some([x0, y0, x1, y1]) = crop {
                dictionary.set("CropBox", Object::Array(vec![
                    Object::Integer(x0), Object::Integer(y0), Object::Integer(x1), Object::Integer(y1),
                ]));
            }
            kids.push(Object::Reference(doc.add_object(dictionary)));
        }
        doc.objects.insert(pages_id, Object::Dictionary(lopdf::dictionary! {
            "Type" => "Pages", "Kids" => Object::Array(kids), "Count" => Object::Integer(pages as i64)
        }));
        let catalog_id = doc.add_object(lopdf::dictionary! {"Type" => "Catalog", "Pages" => Object::Reference(pages_id)});
        doc.trailer.set("Root", Object::Reference(catalog_id));
        doc.save(path).unwrap();
    }

    fn rect_of(doc: &Document, page_no: u32) -> Vec<f64> {
        let page_id = *doc.get_pages().get(&page_no).unwrap();
        let page = doc.get_dictionary(page_id).unwrap();
        let annots = page.get(b"Annots").unwrap().as_array().unwrap();
        let last = annots.last().unwrap();
        let dictionary = match last {
            Object::Reference(id) => doc.get_dictionary(*id).unwrap(),
            Object::Dictionary(dictionary) => dictionary,
            _ => panic!("annotation must be a dictionary"),
        };
        dictionary.get(b"Rect").unwrap().as_array().unwrap().iter().filter_map(number).collect()
    }

    #[test]
    fn translated_export_maps_source_pages_through_the_page_map() {
        let root = std::env::temp_dir().join(format!("moonlight-annot-map-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        let out = root.join("annotated.pdf");
        multi_page_pdf(&src, 3, None);
        let rows = vec![
            AnnotationRow {
                page: 0, // source page 0 -> translated page index 2
                rects: json!([{"x":0.1,"y":0.1,"w":0.2,"h":0.05}]),
                quote: "q".into(), comment: "source 0".into(), color: "yellow".into(), style: "highlight".into(),
            },
            AnnotationRow {
                page: 1, // source page 1 -> translated page index 1
                rects: json!([{"x":0.1,"y":0.2,"w":0.2,"h":0.05}]),
                quote: "q".into(), comment: "source 1".into(), color: "green".into(), style: "underline".into(),
            },
            AnnotationRow {
                page: 5, // not part of this translation -> skipped
                rects: json!([{"x":0.1,"y":0.1,"w":0.1,"h":0.1}]),
                quote: "q".into(), comment: "missing".into(), color: "red".into(), style: "strikeout".into(),
            },
        ];
        // page_map[translated] = source
        assert_eq!(export_annotated_pdf(&src, &out, &rows, Some(&[2, 0, 1])).unwrap(), 2);
        let doc = Document::load(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 3);
        let page3 = rect_of(&doc, 3);
        assert!(page3.iter().any(|value| *value > 0.0));
        let page2 = rect_of(&doc, 2);
        assert!(page2.iter().any(|value| *value > 0.0));
        let page1 = doc.get_dictionary(*doc.get_pages().get(&1).unwrap()).unwrap();
        assert!(page1.get(b"Annots").is_err(), "the source page 5 is outside the map");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn crop_box_origin_and_size_drive_the_geometry() {
        let root = std::env::temp_dir().join(format!("moonlight-annot-crop-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        let out = root.join("annotated.pdf");
        multi_page_pdf(&src, 1, Some([50, 60, 550, 740]));
        let rows = vec![AnnotationRow {
            page: 0,
            rects: json!([{"x":0.1,"y":0.2,"w":0.2,"h":0.1}]),
            quote: "crop".into(), comment: "crop box".into(), color: "blue".into(), style: "highlight".into(),
        }];
        assert_eq!(export_annotated_pdf(&src, &out, &rows, None).unwrap(), 1);
        let doc = Document::load(&out).unwrap();
        let rect = rect_of(&doc, 1);
        // x1 = 50 + .1*500 = 100; y_bottom = 740 - .3*680 = 536.
        assert!((rect[0] - 100.0).abs() < 0.5, "{rect:?}");
        assert!((rect[1] - 536.0).abs() < 0.5, "{rect:?}");
        assert!((rect[2] - 200.0).abs() < 0.5, "{rect:?}");
        fs::remove_dir_all(root).unwrap();
    }
}

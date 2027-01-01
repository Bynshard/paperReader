//! Explicit citation lookups; no network on list render. Counts are source-specific.
use crate::library::{Library,now_ms};
use anyhow::{Result,anyhow,ensure};
use rusqlite::params;
use serde_json::{json,Value};
use std::{collections::HashMap,sync::{Mutex,OnceLock},time::{Duration,Instant},io::Read};
static HTTP:OnceLock<reqwest::blocking::Client>=OnceLock::new();
static LAST_BY_HOST:OnceLock<Mutex<HashMap<String,Instant>>>=OnceLock::new();
static ACADEMIC_KEYS:OnceLock<Mutex<(String, String)>>=OnceLock::new();
fn keys_store()->&'static Mutex<(String, String)>{
    ACADEMIC_KEYS.get_or_init(||{
        let openalex=std::env::var("OPENALEX_API_KEY").unwrap_or_default().trim().to_string();
        let s2=std::env::var("SEMANTIC_SCHOLAR_API_KEY").unwrap_or_default().trim().to_string();
        Mutex::new((openalex,s2))
    })
}
#[allow(dead_code)]
pub(crate) fn has_openalex_key()->bool{
    keys_store().lock().map(|k|!k.0.is_empty()).unwrap_or(false)
}
pub fn set_academic_keys(p:&Value)->Result<Value>{
    let mut store=keys_store().lock().map_err(|_|anyhow!("academic keys lock"))?;
    if let Some(raw)=p.get("openalex_api_key").and_then(Value::as_str){store.0=raw.trim().to_string();}
    if let Some(raw)=p.get("semanticscholar_api_key").and_then(Value::as_str){store.1=raw.trim().to_string();}
    Ok(json!({
        "openalex_configured":!store.0.is_empty(),
        "semanticscholar_configured":!store.1.is_empty(),
    }))
}
// One polite, size-capped transport feeds both citation metrics and metadata
// lookups: at most one request per second per host, never an endless redirect chain.
fn request(url:reqwest::Url)->Result<String>{
    let host=url.host_str().unwrap_or("").to_ascii_lowercase();
    {
        let table=LAST_BY_HOST.get_or_init(||Mutex::new(HashMap::new()));
        let mut last=table.lock().map_err(|_|anyhow!("citation request lock"))?;
        if let Some(previous)=last.get(&host).copied(){if let Some(wait)=Duration::from_secs(1).checked_sub(previous.elapsed()){std::thread::sleep(wait);}}
        last.insert(host.clone(),Instant::now());
    }
    // Read keys before sending; the lock is never held across the HTTP call.
    let (openalex_key,s2_key)={
        let keys=keys_store().lock().map_err(|_|anyhow!("academic keys lock"))?;
        (keys.0.clone(),keys.1.clone())
    };
    let client=HTTP.get_or_init(||reqwest::blocking::Client::builder().connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(20)).redirect(reqwest::redirect::Policy::none()).user_agent("Moonlight/0.1 (https://github.com/Bynshard/paperReader)").build().expect("citation HTTP client"));
    let target=url.clone();
    let send=|target:&reqwest::Url|{
        let mut req=client.get(target.clone());
        if (host=="openalex.org"||host.ends_with(".openalex.org"))&&!openalex_key.is_empty(){req=req.bearer_auth(&openalex_key);}
        if (host=="semanticscholar.org"||host.ends_with(".semanticscholar.org"))&&!s2_key.is_empty(){req=req.header("x-api-key",&s2_key);}
        req.send()
    };
    let mut retried=false;
    loop{
        let response=match send(&target){
            Ok(response)=>response,
            Err(error)=>{
                let transient=error.is_timeout()||error.is_connect()||error.is_request();
                if transient&&!retried{
                    retried=true;
                    std::thread::sleep(Duration::from_millis(400));
                    continue;
                }
                return Err(error.into());
            }
        };
        let status=response.status();
        if matches!(status.as_u16(),502|503|504)&&!retried{
            retried=true;
            std::thread::sleep(Duration::from_millis(400));
            continue;
        }
        if status.as_u16()==429{return Err(anyhow!("文献服务限流，请稍后重试；已有数据已保留"));}
        ensure!(status.is_success(),"文献查询失败（HTTP {}），未更新已有数据",status);
        let mut text=String::new();response.take(2_000_001).read_to_string(&mut text)?;
        ensure!(text.len()<=2_000_000,"文献服务响应过大");
        return Ok(text);
    }
}
// Metadata lookups share the same throttle and timeout as citation metrics.
pub(crate) fn fetch_text(url:&str)->Result<String>{request(reqwest::Url::parse(url)?)}
pub(crate) fn doi(raw:&str)->String {let text=raw.trim();for prefix in ["https://doi.org/","http://doi.org/","https://dx.doi.org/","doi:","DOI:"]{if let Some(value)=text.strip_prefix(prefix){return value.trim().to_ascii_lowercase();}}text.to_ascii_lowercase()}
pub(crate) fn arxiv(raw:&str)->String {
    let normalized = raw.trim().to_ascii_lowercase();
    let text = ["arxiv:", "https://arxiv.org/abs/", "http://arxiv.org/abs/", "https://arxiv.org/pdf/", "http://arxiv.org/pdf/"]
        .into_iter().find_map(|prefix| normalized.strip_prefix(prefix)).unwrap_or(&normalized)
        .trim().trim_end_matches(".pdf");
    let re = regex::Regex::new(r"v\d+$").unwrap();
    re.replace(text, "").to_string()
}
pub(crate) fn valid_doi(identifier:&str)->bool {identifier.starts_with("10.")&&identifier.contains('/')&&identifier.len()<=500}
pub(crate) fn valid_arxiv(identifier:&str)->bool {regex::Regex::new(r"^(?:\d{4}\.\d{4,5}|[A-Za-z.-]+/\d{7})$").map(|re|re.is_match(identifier)).unwrap_or(false)}
pub(crate) fn arxiv_doi(arxiv_id:&str)->String{format!("10.48550/arxiv.{arxiv_id}")}
pub(crate) fn openalex_doi_url(identifier:&str)->Result<String>{
    let mut url=reqwest::Url::parse("https://api.openalex.org/works")?;
    {
        let mut segments=url.path_segments_mut().map_err(|_|anyhow!("OpenAlex URL 无效"))?;
        segments.push("https:").push("").push("doi.org");
        for segment in identifier.split('/'){segments.push(segment);}
    }
    url.set_query(Some("select=id,doi,title,cited_by_count,ids"));
    Ok(url.to_string())
}
pub(crate) fn openalex_work_full_url(identifier:&str)->Result<String>{
    let mut url=reqwest::Url::parse("https://api.openalex.org/works")?;
    {
        let mut segments=url.path_segments_mut().map_err(|_|anyhow!("OpenAlex URL 无效"))?;
        segments.push("https:").push("").push("doi.org");
        for segment in identifier.split('/'){segments.push(segment);}
    }
    url.set_query(Some("select=id,doi,title,cited_by_count,ids,publication_year,abstract_inverted_index,primary_location,authorships"));
    Ok(url.to_string())
}
pub(crate) fn openalex_by_doi(fetch:&impl Fn(&str)->Result<String>,identifier:&str,expected_arxiv:Option<&str>,expected_title:Option<&str>)->Result<(i64,String,String)>{
    let body=fetch(&openalex_doi_url(identifier)?)?;
    let value:Value=serde_json::from_str(&body)?;
    let same_doi=value["doi"].as_str().or_else(||value["ids"]["doi"].as_str()).map(doi).as_deref()==Some(identifier);
    let same_arxiv=expected_arxiv.and_then(|expected|{
        let expected=arxiv(expected);
        value["ids"]["arxiv"].as_str().map(arxiv).filter(|found|found==&expected)
    }).is_some();
    let same_title=expected_title.map(crate::pdfmeta::normalize_title).filter(|title|title.chars().count()>=8)
        .is_some_and(|expected|crate::pdfmeta::normalize_title(value["title"].as_str().unwrap_or(""))==expected);
    ensure!(same_doi||same_arxiv||same_title,"返回的论文标识不一致，未保存引用量");
    let count=value["cited_by_count"].as_i64().filter(|n|*n>=0).ok_or_else(||anyhow!("OpenAlex 未返回引用量，保持未知"))?;
    let source_url=value["id"].as_str().filter(|url|url.starts_with("https://openalex.org/")).unwrap_or("https://openalex.org/").to_string();
    Ok((count,"OpenAlex".to_string(),source_url))
}
pub(crate) fn openalex_by_arxiv(fetch:&impl Fn(&str)->Result<String>,arxiv_id:&str,expected_title:Option<&str>)->Result<(i64,String,String)>{
    openalex_by_doi(fetch,&arxiv_doi(arxiv_id),Some(arxiv_id),expected_title)
}
pub(crate) fn decode_openalex_abstract(inverted:&Value)->Option<String>{
    let object=inverted.as_object()?;
    let mut pairs:Vec<(usize,String)>=Vec::new();
    for (word,positions) in object{
        if word.trim().is_empty(){continue;}
        let Some(positions)=positions.as_array() else{continue;};
        for position in positions{
            let Some(index)=position.as_u64().and_then(|n|usize::try_from(n).ok()) else{continue;};
            pairs.push((index,word.clone()));
        }
    }
    if pairs.is_empty(){return None;}
    pairs.sort_by_key(|(index,_)|*index);
    let joined=pairs.into_iter().map(|(_,word)|word).collect::<Vec<_>>().join(" ");
    let collapsed=joined.split_whitespace().collect::<Vec<_>>().join(" ");
    let capped=collapsed.chars().take(20_000).collect::<String>();
    (!capped.is_empty()).then_some(capped)
}
pub(crate) fn openalex_title_search_url(title:&str)->Result<String>{
    let mut url=reqwest::Url::parse("https://api.openalex.org/works")?;
    url.query_pairs_mut()
        .append_pair("search",title)
        .append_pair("per-page","5")
        .append_pair("select","id,doi,title,cited_by_count,ids,publication_year,abstract_inverted_index,primary_location,authorships");
    Ok(url.to_string())
}
pub(crate) fn openalex_by_title(fetch:&impl Fn(&str)->Result<String>,title:&str)->Result<(i64,String,String)>{
    let wanted=crate::pdfmeta::normalize_title(title);
    ensure!(wanted.chars().count()>=8,"标题太短，无法可靠匹配");
    let body=fetch(&openalex_title_search_url(title)?)?;
    let value:Value=serde_json::from_str(&body)?;
    let entry=value["results"].as_array()
        .and_then(|items|items.iter().find(|entry|crate::pdfmeta::normalize_title(entry["title"].as_str().unwrap_or(""))==wanted))
        .ok_or_else(||anyhow!("OpenAlex 未找到与该标题完全一致的条目"))?;
    let count=entry["cited_by_count"].as_i64().filter(|n|*n>=0).ok_or_else(||anyhow!("OpenAlex 未返回引用量，保持未知"))?;
    let source_url=entry["id"].as_str().filter(|url|url.starts_with("https://openalex.org/")).unwrap_or("https://openalex.org/").to_string();
    Ok((count,"OpenAlex".to_string(),source_url))
}
pub(crate) fn opencitations_by_doi(fetch:&impl Fn(&str)->Result<String>,identifier:&str)->Result<(i64,String,String)>{
    let mut url=reqwest::Url::parse("https://api.opencitations.net/index/v2/citation-count")?;
    {
        let mut segments=url.path_segments_mut().map_err(|_|anyhow!("OpenCitations URL 无效"))?;
        let mut parts=identifier.split('/');
        let first=parts.next().unwrap_or("");
        segments.push(&format!("doi:{first}"));
        for segment in parts{segments.push(segment);}
    }
    let body=fetch(url.as_str())?;
    let value:Value=serde_json::from_str(&body)?;
    let item=value.as_array().and_then(|items|items.first()).ok_or_else(||anyhow!("OpenCitations 未返回引用量，保持未知"))?;
    let count=match &item["count"]{
        Value::String(text)=>text.trim().parse::<i64>().ok().filter(|n|*n>=0),
        value=>value.as_i64().filter(|n|*n>=0),
    }.ok_or_else(||anyhow!("OpenCitations 未返回引用量，保持未知"))?;
    Ok((count,"OpenCitations".to_string(),format!("https://doi.org/{identifier}")))
}
pub(crate) fn crossref_citation(fetch:&impl Fn(&str)->Result<String>,identifier:&str)->Result<(i64,String,String)>{
    let mut url=reqwest::Url::parse("https://api.crossref.org/works/")?;url.path_segments_mut().unwrap().pop_if_empty().push(identifier);
    let body=fetch(url.as_str())?;let response:Value=serde_json::from_str(&body)?;let message=&response["message"];
    ensure!(message["DOI"].as_str().map(doi).as_deref()==Some(identifier),"返回的 DOI 不一致，未保存引用量");
    let count=message["is-referenced-by-count"].as_i64().filter(|n|*n>=0).ok_or_else(||anyhow!("Crossref 未返回引用量，保持未知"))?;
    Ok((count,"Crossref".to_string(),format!("https://doi.org/{identifier}")))
}
pub(crate) fn semantic_citation(fetch:&impl Fn(&str)->Result<String>,kind:&str,identifier:&str)->Result<(i64,String,String)>{
    let mut url=reqwest::Url::parse("https://api.semanticscholar.org/graph/v1/paper/")?;url.path_segments_mut().unwrap().pop_if_empty().push(&format!("{kind}:{identifier}"));url.query_pairs_mut().append_pair("fields","citationCount,externalIds,url");
    let body=fetch(url.as_str())?;let response:Value=serde_json::from_str(&body)?;
    let same=if kind=="DOI"{response["externalIds"]["DOI"].as_str().map(doi)}else{response["externalIds"]["ArXiv"].as_str().map(arxiv)};
    ensure!(same.as_deref()==Some(identifier),"返回的论文标识不一致，未保存引用量");
    let count=response["citationCount"].as_i64().filter(|n|*n>=0).ok_or_else(||anyhow!("Semantic Scholar 未返回引用量，保持未知"))?;
    let source_url=response["url"].as_str().filter(|url|url.starts_with("https://www.semanticscholar.org/")).unwrap_or("https://www.semanticscholar.org/").to_string();
    Ok((count,"Semantic Scholar".to_string(),source_url))
}
fn crossref_title_citation(fetch:&impl Fn(&str)->Result<String>,title:&str)->Result<(i64,String,String)>{
    let wanted=crate::pdfmeta::normalize_title(title);
    let body=fetch(&crate::pdfmeta::crossref_search_url(title)?)?;
    let value:Value=serde_json::from_str(&body)?;
    let hit=value["message"]["items"].as_array()
        .and_then(|items|items.iter().find(|item|crate::pdfmeta::normalize_title(crate::pdfmeta::first_text(&item["title"]).unwrap_or(""))==wanted))
        .cloned()
        .ok_or_else(||anyhow!("未找到与该标题完全一致的条目"))?;
    let meta=crate::pdfmeta::parse_crossref_work(&json!({"message":hit}),None)?;
    let mut failures:Vec<String>=Vec::new();
    if let Some(doi)=meta.doi.as_deref(){
        match openalex_by_doi(fetch,doi,meta.arxiv.as_deref(),Some(title)){
            Ok(value)=>return Ok(value),
            Err(error)=>failures.push(format!("OpenAlex：{error}")),
        }
    }
    if let Some(count)=meta.citation_count.filter(|n|*n>=0){
        let source=meta.citation_source.unwrap_or_else(||"Crossref".to_string());
        let url=meta.citation_url.or_else(||meta.doi.as_deref().map(|doi|format!("https://doi.org/{doi}"))).unwrap_or_else(||"https://doi.org/".to_string());
        return Ok((count,source,url));
    }
    if !failures.is_empty(){return Err(anyhow!("{}",failures.join("；")));}
    Err(anyhow!("未找到与该标题完全一致的条目"))
}
fn arxiv_title_citation(fetch:&impl Fn(&str)->Result<String>,title:&str)->Result<(i64,String,String)>{
    let body=fetch(&crate::pdfmeta::arxiv_title_search_url(title)?)?;
    let hit=crate::pdfmeta::parse_arxiv_title_search(&body,title)?;
    let arxiv_id=hit.arxiv.as_deref().ok_or_else(||anyhow!("arXiv 未返回该条目的编号"))?;
    openalex_by_arxiv(fetch,arxiv_id,Some(title))
}
pub fn refresh(lib:&Library,p:&Value)->Result<Value>{
    let id=p["paper_id"].as_str().ok_or_else(||anyhow!("paper_id required"))?;
    // A refresh needs identifiers and metrics only, never full notes/versions.
    let paper:Value=lib.conn().query_row("SELECT title,doi,arxiv,citation_count,citation_source,citation_updated_at,deleted_at IS NOT NULL FROM papers WHERE id=?",[id],|r|Ok(json!({"title":r.get::<_,String>(0)?,"doi":r.get::<_,Option<String>>(1)?,"arxiv":r.get::<_,Option<String>>(2)?,"citation_count":r.get::<_,Option<i64>>(3)?,"citation_source":r.get::<_,Option<String>>(4)?,"citation_updated_at":r.get::<_,Option<i64>>(5)?,"deleted":r.get::<_,bool>(6)?})))?;
    ensure!(paper["deleted"]!=true,"回收站论文不刷新引用量");
    if !p["force"].as_bool().unwrap_or(false)&&paper["citation_count"].as_i64().is_some(){
        let age=now_ms()-paper["citation_updated_at"].as_i64().unwrap_or(0);
        if (0..7*24*60*60*1000).contains(&age){return Ok(json!({"cached":true,"citation_count":paper["citation_count"],"citation_source":paper["citation_source"],"citation_updated_at":paper["citation_updated_at"]}));}
    }
    let raw_doi=paper["doi"].as_str();let raw_arxiv=paper["arxiv"].as_str();
    let title=paper["title"].as_str().unwrap_or("");
    let doi_id=raw_doi.map(doi).filter(|value| valid_doi(value));
    let arxiv_id=raw_arxiv.map(arxiv).filter(|value| valid_arxiv(value));
    let fetch=|url:&str|fetch_text(url);
    macro_rules! attempt {
        ($found:expr,$failures:expr,$label:expr,$expr:expr)=>{
            if $found.is_none(){
                match $expr{
                    Ok(value)=>$found=Some(value),
                    Err(error)=>$failures.push(format!("{}：{}",$label,error)),
                }
            }
        };
    }
    let (count,source,source_url)=if let Some(identifier)=doi_id {
        ensure!(valid_doi(&identifier),"DOI 格式无效，请先编辑资料");
        let mut failures:Vec<String>=Vec::new();
        let mut found=None;
        // Try exact-DOI providers first (arXiv/DataCite DOIs are not in Crossref),
        // then the same paper's arXiv identity if known; never a fuzzy title match.
        attempt!(found,failures,"OpenAlex",openalex_by_doi(&fetch,&identifier,arxiv_id.as_deref(),None));
        attempt!(found,failures,"Crossref",crossref_citation(&fetch,&identifier));
        attempt!(found,failures,"Semantic Scholar",semantic_citation(&fetch,"DOI",&identifier));
        attempt!(found,failures,"OpenCitations",opencitations_by_doi(&fetch,&identifier));
        if let Some(arxiv)=arxiv_id.as_deref(){
            attempt!(found,failures,"OpenAlex（arXiv）",openalex_by_arxiv(&fetch,arxiv,None));
            attempt!(found,failures,"Semantic Scholar（arXiv）",semantic_citation(&fetch,"ARXIV",arxiv));
        }
        found.ok_or_else(||anyhow!("{}",failures.join("；")))?
    }else if let Some(identifier)=arxiv_id {
        ensure!(valid_arxiv(&identifier),"arXiv ID 无效，请先编辑资料");
        let mut failures:Vec<String>=Vec::new();
        let mut found=None;
        attempt!(found,failures,"OpenAlex",openalex_by_arxiv(&fetch,&identifier,None));
        attempt!(found,failures,"Semantic Scholar",semantic_citation(&fetch,"ARXIV",&identifier));
        if found.is_none(){
            match opencitations_by_doi(&fetch,&arxiv_doi(&identifier)){
                Ok((count,source,url))if count>0=>found=Some((count,source,url)),
                Ok(_)=>failures.push("OpenCitations：返回 0，忽略".to_string()),
                Err(error)=>failures.push(format!("OpenCitations：{error}")),
            }
        }
        found.ok_or_else(||anyhow!("{}",failures.join("；")))?
    }else if crate::pdfmeta::normalize_title(title).chars().count()>=8{
        let mut failures:Vec<String>=Vec::new();
        let mut found=None;
        attempt!(found,failures,"OpenAlex",openalex_by_title(&fetch,title));
        if found.is_none(){
            match crossref_title_citation(&fetch,title){
                Ok(value)=>found=Some(value),
                Err(error)=>failures.push(format!("Crossref：{error}")),
            }
        }
        if found.is_none(){
            match arxiv_title_citation(&fetch,title){
                Ok(value)=>found=Some(value),
                Err(error)=>failures.push(format!("arXiv：{error}")),
            }
        }
        found.ok_or_else(||anyhow!("{}",failures.join("；")))?
    }else{return Err(anyhow!("缺少 DOI/arXiv ID，请先编辑资料；不会按近似标题猜测论文"));};
    let fetched_at=now_ms();
    {
        let conn=lib.conn();
        let updated=conn.execute("UPDATE papers SET citation_count=?,citation_source=?,citation_updated_at=?,citation_url=?,updated_at=max(updated_at+1,?) WHERE id=? AND doi IS ? AND arxiv IS ? AND deleted_at IS NULL",params![count,source,fetched_at,source_url,fetched_at,id,raw_doi,raw_arxiv])?;
        ensure!(updated==1,"查询期间论文标识已修改，未保存旧引用量");
    }
    Ok(json!({"cached":false,"citation_count":count,"citation_source":source,"citation_updated_at":fetched_at}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_identifier_normalization(){assert_eq!(doi("https://doi.org/10.1000/ABC"),"10.1000/abc");assert_eq!(arxiv("https://arxiv.org/abs/2409.19256v2"),"2409.19256");}
    #[test]
    fn zero_is_cached_and_identifier_edits_invalidate_metrics_without_network(){
        let root=std::env::temp_dir().join(format!("moonlight-citations-{}",uuid::Uuid::new_v4()));let lib=Library::new(&root).unwrap();
        lib.conn().execute("INSERT INTO papers(id,title,authors,doi,imported_at,updated_at,citation_count,citation_source,citation_updated_at) VALUES('p','Paper','','10.1000/example',0,0,0,'Crossref',?)",[now_ms()]).unwrap();
        let result=refresh(&lib,&json!({"paper_id":"p"})).unwrap();assert_eq!(result["cached"],true);assert_eq!(result["citation_count"],0);
        lib.update_paper("p",&json!({"doi":""})).unwrap();let fresh=lib.get_paper("p").unwrap();assert!(fresh["citation_count"].is_null());assert!(fresh["citation_updated_at"].is_null());
        assert!(refresh(&lib,&json!({"paper_id":"p"})).unwrap_err().to_string().contains("缺少 DOI"));
        drop(lib);std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn openalex_urls_preserve_doi_slashes_and_old_arxiv_ids(){
        assert_eq!(openalex_doi_url("10.48550/arxiv.2508.18572").unwrap(),"https://api.openalex.org/works/https://doi.org/10.48550/arxiv.2508.18572?select=id,doi,title,cited_by_count,ids");
        assert_eq!(openalex_doi_url(&arxiv_doi("cs/0601001")).unwrap(),"https://api.openalex.org/works/https://doi.org/10.48550/arxiv.cs/0601001?select=id,doi,title,cited_by_count,ids");
    }
    #[test]
    fn openalex_by_arxiv_accepts_matching_arxiv_identity(){
        let fetch=|url:&str|->Result<String>{
            assert_eq!(url,"https://api.openalex.org/works/https://doi.org/10.48550/arxiv.2508.18572?select=id,doi,title,cited_by_count,ids");
            Ok(json!({"id":"https://openalex.org/W7077869950","doi":"https://doi.org/10.48550/arxiv.2508.18572","title":"A Paper","cited_by_count":81,"ids":{"arxiv":"https://arxiv.org/abs/2508.18572"}}).to_string())
        };
        assert_eq!(openalex_by_arxiv(&fetch,"2508.18572",None).unwrap(),(81,"OpenAlex".to_string(),"https://openalex.org/W7077869950".to_string()));
    }
    #[test]
    fn openalex_rejects_identity_mismatch(){
        let fetch=|_:&str|->Result<String>{Ok(json!({"id":"https://openalex.org/W1","doi":"https://doi.org/10.1000/other","title":"Completely Different Paper","cited_by_count":5,"ids":{"doi":"https://doi.org/10.1000/other","arxiv":"https://arxiv.org/abs/2409.00000"}}).to_string())};
        let error=openalex_by_doi(&fetch,"10.1000/expected",Some("2508.18572"),Some("Expected Paper Title")).unwrap_err().to_string();
        assert!(error.contains("返回的论文标识不一致"),"{error}");
    }
    #[test]
    fn opencitations_accepts_string_and_integer_counts(){
        let fetch=|url:&str|->Result<String>{
            assert_eq!(url,"https://api.opencitations.net/index/v2/citation-count/doi:10.1000/abc");
            Ok(r#"[{"count":"20"}]"#.to_string())
        };
        assert_eq!(opencitations_by_doi(&fetch,"10.1000/abc").unwrap(),(20,"OpenCitations".to_string(),"https://doi.org/10.1000/abc".to_string()));
        let fetch_int=|_:&str|->Result<String>{Ok(r#"[{"count":7}]"#.to_string())};
        assert_eq!(opencitations_by_doi(&fetch_int,"10.1000/abc").unwrap().0,7);
    }
    #[test]
    fn openalex_abstract_index_is_reconstructed_and_capped(){
        let decoded=decode_openalex_abstract(&json!({"World":[1,3],"Hello":[0],"runtime":[2]})).unwrap();
        assert_eq!(decoded,"Hello World runtime World");
        assert_eq!(decode_openalex_abstract(&json!({"word":[1]})).unwrap(),"word");
        assert_eq!(decode_openalex_abstract(&json!({"bad":[-1],"also":"x","word":[0]})).unwrap(),"word");
        assert!(decode_openalex_abstract(&json!({})).is_none());
        assert!(decode_openalex_abstract(&json!({"word":[]})).is_none());
        assert!(decode_openalex_abstract(&json!("not an object")).is_none());
        assert!(decode_openalex_abstract(&json!(null)).is_none());
        let long="x".repeat(25_000);
        let mut index=serde_json::Map::new();
        index.insert(long,json!([0]));
        let capped=decode_openalex_abstract(&Value::Object(index)).unwrap();
        assert_eq!(capped.chars().count(),20_000);
    }
    #[test]
    fn openalex_title_search_accepts_only_exact_title(){
        let fetch=|url:&str|->Result<String>{
            assert!(url.starts_with("https://api.openalex.org/works?"),"{url}");
            assert!(url.contains("search=A+Study+of+Throughput")||url.contains("search=A%20Study%20of%20Throughput"),"{url}");
            assert!(url.contains("per-page=5"),"{url}");
            Ok(json!({"results":[
                {"id":"https://openalex.org/W1","title":"A Survey of Throughput","cited_by_count":999},
                {"id":"https://openalex.org/W2","title":"A Study of  Throughput!","cited_by_count":12}
            ]}).to_string())
        };
        assert_eq!(openalex_by_title(&fetch,"A Study of Throughput").unwrap(),(12,"OpenAlex".to_string(),"https://openalex.org/W2".to_string()));
        let mismatch=|_:&str|->Result<String>{Ok(json!({"results":[{"id":"https://openalex.org/W3","title":"A Different Paper","cited_by_count":5}]}).to_string())};
        let error=openalex_by_title(&mismatch,"A Study of Throughput").unwrap_err().to_string();
        assert!(error.contains("未找到与该标题完全一致的条目"),"{error}");
        assert!(openalex_by_title(&mismatch,"Short").is_err());
    }
    #[test]
    fn set_academic_keys_reports_configuration_without_echoing_secrets(){
        let original=keys_store().lock().map(|k|k.clone()).unwrap();
        let result=set_academic_keys(&json!({"openalex_api_key":"  secret-openalex  ","semanticscholar_api_key":"secret-s2"})).unwrap();
        assert_eq!(result["openalex_configured"],json!(true));
        assert_eq!(result["semanticscholar_configured"],json!(true));
        let text=result.to_string();
        assert!(!text.contains("secret-openalex")&&!text.contains("secret-s2"),"{text}");
        let cleared=set_academic_keys(&json!({"openalex_api_key":"","semanticscholar_api_key":"  "})).unwrap();
        assert_eq!(cleared["openalex_configured"],json!(false));
        assert_eq!(cleared["semanticscholar_configured"],json!(false));
        assert!(!has_openalex_key());
        *keys_store().lock().unwrap()=original;
    }
}

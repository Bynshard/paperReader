/* Browser-page metadata extractor shared by the extension popup. It runs as a
 * content script against the active tab document and never performs network
 * requests; all external URLs are validated before being returned. */
globalThis.moonlightExtract = function moonlightExtract() {
  var doc = document;
  var locationHref = String(location && location.href ? location.href : "");
  var unsafe = /^\s*(?:javascript|data|vbscript|file):/i;

  function cleanText(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function baseUrl() {
    var base = doc.querySelector && doc.querySelector("base[href]");
    var href = base && base.getAttribute ? base.getAttribute("href") : "";
    try {
      if (href) return new URL(href, locationHref || undefined).href;
    } catch (_error) { /* ignore malformed base */ }
    return locationHref;
  }

  function safeUrl(value, relativeTo) {
    var raw = cleanText(value);
    if (!raw || unsafe.test(raw)) return "";
    try {
      var resolved = new URL(raw, relativeTo || baseUrl() || locationHref || undefined);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
      return resolved.href;
    } catch (_error) {
      return "";
    }
  }

  function normalizeDoi(value) {
    var raw = cleanText(value);
    if (!raw) return "";
    return raw.replace(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").trim();
  }

  function normalizeArxiv(value) {
    var raw = cleanText(value);
    if (!raw) return "";
    var match = raw.match(/(?:arxiv[:\s/]+|arxiv\.org\/(?:abs|pdf)\/)?([0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?/i);
    if (match) return match[1];
    var old = raw.match(/(?:arxiv\.org\/(?:abs|pdf)\/)?([a-z\-]+(?:\.[A-Z]{2})?\/[0-9]{7})(?:v[0-9]+)?/i);
    return old ? old[1].replace(/^arxiv:/i, "") : "";
  }

  function extractYear(value) {
    var match = cleanText(value).match(/\b((?:19|20)[0-9]{2})\b/);
    return match ? match[1] : "";
  }

  function metaValues(name) {
    var values = [];
    var metas = Array.prototype.slice.call(doc.querySelectorAll ? doc.querySelectorAll("meta") : []);
    for (var i = 0; i < metas.length; i += 1) {
      var meta = metas[i];
      var key = cleanText(meta.getAttribute("name") || meta.getAttribute("property") || meta.getAttribute("itemprop")).toLowerCase();
      if (key !== name.toLowerCase()) continue;
      var content = meta.getAttribute("content");
      if (content != null && cleanText(content)) values.push(cleanText(content));
    }
    return values;
  }

  function firstMeta(names) {
    for (var i = 0; i < names.length; i += 1) {
      var values = metaValues(names[i]);
      if (values.length) return values[0];
    }
    return "";
  }

  function extractJsonLd() {
    var result = [];
    var scripts = Array.prototype.slice.call(doc.querySelectorAll ? doc.querySelectorAll('script[type="application/ld+json"]') : []);
    var nodes = [];
    function visit(value) {
      if (Array.isArray(value)) {
        for (var i = 0; i < value.length; i += 1) visit(value[i]);
      } else if (value && typeof value === "object") {
        if (Array.isArray(value["@graph"])) visit(value["@graph"]);
        if (Array.isArray(value.mainEntity)) visit(value.mainEntity);
        else if (value.mainEntity && typeof value.mainEntity === "object") visit(value.mainEntity);
        if (value["@type"]) nodes.push(value);
      }
    }
    for (var s = 0; s < scripts.length; s += 1) {
      try {
        visit(JSON.parse(scripts[s].textContent || ""));
      } catch (_error) { /* malformed JSON-LD is ignored */ }
    }
    for (var n = 0; n < nodes.length; n += 1) {
      var node = nodes[n];
      var types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
      var isArticle = types.some(function (type) {
        return /^(?:Scholarly)?Article$/i.test(String(type || ""));
      });
      if (!isArticle) continue;
      var title = cleanText(node.headline || node.name);
      if (!title) continue;
      var authors = "";
      if (Array.isArray(node.author)) {
        authors = node.author.map(function (author) {
          return typeof author === "string" ? author : cleanText(author && author.name);
        }).filter(Boolean).join("; ");
      } else if (node.author && typeof node.author === "object") {
        authors = cleanText(node.author.name);
      } else if (typeof node.author === "string") {
        authors = cleanText(node.author);
      }
      var doi = "";
      var identifier = node.identifier;
      if (Array.isArray(identifier)) identifier = identifier[0];
      if (identifier && typeof identifier === "object") {
        doi = normalizeDoi(identifier.value || identifier["@value"] || "");
      } else if (typeof identifier === "string") {
        doi = normalizeDoi(identifier);
      }
      if (!doi && typeof node.doi === "string") doi = normalizeDoi(node.doi);
      var pdfUrl = "";
      var encodings = Array.isArray(node.encoding) ? node.encoding : node.encoding ? [node.encoding] : [];
      for (var e = 0; e < encodings.length; e += 1) {
        var encoding = encodings[e];
        if (!encoding || typeof encoding !== "object") continue;
        var format = cleanText(encoding.encodingFormat || encoding.fileFormat).toLowerCase();
        if (format && format.indexOf("pdf") < 0) continue;
        var candidate = safeUrl(encoding.contentUrl || encoding.url, safeUrl(node.url, locationHref) || locationHref);
        if (candidate) { pdfUrl = candidate; break; }
      }
      result.push({
        title: title,
        authors: authors,
        doi: doi,
        arxiv: normalizeArxiv(node.arxiv || ""),
        year: extractYear(node.datePublished || node.dateCreated || ""),
        pdf_url: pdfUrl,
        source_url: safeUrl(node.url, locationHref) || locationHref,
        abstract: cleanText(node.abstract),
      });
    }
    return result;
  }

  function extractMeta() {
    var title = firstMeta(["citation_title", "DC.title", "og:title"]);
    var authors = metaValues("citation_author").join("; ");
    if (!authors) {
      var author = firstMeta(["DC.creator", "author"]);
      if (author) authors = author;
    }
    var doi = normalizeDoi(firstMeta(["citation_doi", "DC.identifier"]) || "");
    if (/^10\./i.test(firstMeta(["DC.identifier"]) || "")) doi = normalizeDoi(firstMeta(["DC.identifier"]));
    var pdf = safeUrl(firstMeta(["citation_pdf_url", "DC.identifier.pdf"]), baseUrl());
    var arxiv = normalizeArxiv(firstMeta(["citation_arxiv", "citation_arxiv_id"]) || "");
    var year = extractYear(firstMeta(["citation_publication_date", "citation_date", "citation_year", "DC.date"]));
    var abstract = firstMeta(["citation_abstract", "description", "og:description", "DC.description"]);
    var venue = firstMeta(["citation_journal_title", "citation_conference_title", "citation_publisher"]);
    return {
      title: title,
      authors: authors,
      doi: doi,
      arxiv: arxiv,
      year: year,
      venue: venue,
      pdf_url: pdf,
      source_url: locationHref,
      abstract: abstract,
    };
  }

  function hasMetaPaper(meta) {
    return !!(meta.title || meta.doi || meta.arxiv || meta.pdf_url || meta.authors);
  }

  function arxivFromLocation() {
    var match = locationHref.match(/arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i);
    if (!match) return "";
    return normalizeArxiv(match[1].replace(/\.pdf$/i, ""));
  }

  function extractFallback() {
    var heading = doc.querySelector ? doc.querySelector("h1") : null;
    var title = cleanText(heading && heading.textContent) || cleanText(doc.title);
    return {
      title: title || cleanText(locationHref),
      authors: "",
      doi: "",
      arxiv: "",
      year: "",
      pdf_url: "",
      source_url: locationHref,
      abstract: "",
    };
  }

  var jsonLdPapers = extractJsonLd();
  if (jsonLdPapers.length) return jsonLdPapers;

  var meta = extractMeta();
  var arxiv = meta.arxiv || arxivFromLocation();
  var isArxiv = /(?:^|\.)arxiv\.org$/i.test((function () { try { return new URL(locationHref).hostname; } catch (_e) { return ""; } })());
  if (arxiv) {
    meta.arxiv = arxiv;
    if (!meta.pdf_url) meta.pdf_url = "https://arxiv.org/pdf/" + arxiv;
    if (!meta.title) {
      var heading = doc.querySelector ? doc.querySelector("h1") : null;
      meta.title = cleanText(heading && heading.textContent) || cleanText(doc.title) || ("arXiv:" + arxiv);
    }
    return [meta];
  }
  if (hasMetaPaper(meta)) {
    if (!meta.title) {
      var h1 = doc.querySelector ? doc.querySelector("h1") : null;
      meta.title = cleanText(h1 && h1.textContent) || cleanText(doc.title) || cleanText(locationHref);
    }
    if (isArxiv) meta.arxiv = arxivFromLocation();
    return [meta];
  }

  var directPdf = /\.pdf(?:$|[?#])/i.test(locationHref);
  if (directPdf) {
    var pdfPaper = extractFallback();
    pdfPaper.pdf_url = safeUrl(locationHref, locationHref);
    return [pdfPaper];
  }

  return [extractFallback()];
};

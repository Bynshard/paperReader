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

  /** Strip BibTeX casing braces, e.g. `{Throughput-Latency}` -> `Throughput-Latency`. */
  function cleanBibtexBraces(value) {
    return cleanText(String(value == null ? "" : value).replace(/[{}]/g, ""));
  }

  function query(selector) {
    try { return doc.querySelector ? doc.querySelector(selector) : null; } catch (_error) { return null; }
  }

  function queryAll(selector) {
    try { return doc.querySelectorAll ? Array.prototype.slice.call(doc.querySelectorAll(selector)) : []; } catch (_error) { return []; }
  }

  function hostname() {
    try { return new URL(locationHref).hostname.toLowerCase(); } catch (_error) { return ""; }
  }

  function isHost(pattern) {
    var host = hostname();
    return !!host && pattern.test(host);
  }

  function baseUrl() {
    var base = query("base[href]");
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
    return raw.replace(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*|info:doi\/)/i, "").trim();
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
    var metas = queryAll("meta");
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

  function multiMeta(names) {
    var out = [];
    for (var i = 0; i < names.length; i += 1) {
      var values = metaValues(names[i]);
      for (var j = 0; j < values.length; j += 1) {
        if (out.indexOf(values[j]) < 0) out.push(values[j]);
      }
    }
    return out;
  }

  function extractJsonLd() {
    var result = [];
    var scripts = queryAll('script[type="application/ld+json"]');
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
      var title = cleanBibtexBraces(node.headline || node.name);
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
      var venue = "";
      if (typeof node.isPartOf === "object" && node.isPartOf) venue = cleanText(node.isPartOf.name);
      if (!venue && typeof node.publisher === "string") venue = cleanText(node.publisher);
      else if (!venue && node.publisher && typeof node.publisher === "object") venue = cleanText(node.publisher.name);
      if (!venue && typeof node.publication === "string") venue = cleanText(node.publication);
      else if (!venue && node.publication && typeof node.publication === "object") venue = cleanText(node.publication.name);
      result.push({
        title: title,
        authors: authors,
        doi: doi,
        arxiv: normalizeArxiv(node.arxiv || ""),
        year: extractYear(node.datePublished || node.dateCreated || ""),
        venue: venue,
        pdf_url: pdfUrl,
        source_url: safeUrl(node.url, locationHref) || locationHref,
        abstract: cleanBibtexBraces(node.abstract),
      });
    }
    return result;
  }

  function extractMeta() {
    var title = cleanBibtexBraces(firstMeta([
      "citation_title", "DC.title", "DCTERMS.title", "bepress_citation_title",
      "prism.title", "eprints.title", "og:title",
    ]));
    var authors = multiMeta([
      "citation_author", "bepress_citation_author", "eprints.creators_name",
      "prism.creator", "DC.creator", "DCTERMS.creator",
    ]).join("; ");
    if (!authors) {
      var author = firstMeta(["author"]);
      if (author) authors = author;
    }
    var doi = normalizeDoi(firstMeta([
      "citation_doi", "bepress_citation_doi", "prism.doi", "DC.identifier",
      "DCTERMS.identifier", "eprints.id_number",
    ]) || "");
    if (doi && !/^10\./i.test(doi)) doi = "";
    if (!doi) {
      var identifiers = multiMeta(["DC.identifier", "DCTERMS.identifier"]);
      for (var i = 0; i < identifiers.length; i += 1) {
        var candidate = normalizeDoi(identifiers[i]);
        if (/^10\./i.test(candidate)) { doi = candidate; break; }
      }
    }
    var pdf = safeUrl(firstMeta([
      "citation_pdf_url", "bepress_citation_pdf_url", "eprints.document_url",
      "DC.identifier.pdf",
    ]), baseUrl());
    if (!pdf) {
      var prismUrl = safeUrl(firstMeta(["prism.url"]), baseUrl());
      if (prismUrl && /\.pdf(?:$|[?#])/i.test(prismUrl)) pdf = prismUrl;
    }
    var arxiv = normalizeArxiv(firstMeta([
      "citation_arxiv", "citation_arxiv_id", "eprints.arxiv", "bepress_citation_arxiv",
    ]) || "");
    var year = extractYear(firstMeta([
      "citation_publication_date", "citation_date", "citation_year",
      "bepress_citation_date", "prism.publicationDate", "prism.publication_date",
      "eprints.date", "DC.date", "DCTERMS.issued", "DCTERMS.date",
    ]));
    var abstract = cleanBibtexBraces(firstMeta([
      "citation_abstract", "bepress_citation_abstract", "prism.abstract",
      "eprints.abstract", "DC.description", "DCTERMS.abstract", "DC.abstract",
      "description", "og:description",
    ]));
    var venue = firstMeta([
      "citation_journal_title", "citation_conference_title", "citation_publisher",
      "bepress_citation_journal_title", "prism.publicationName",
      "prism.publication_title", "eprints.journal_title", "DC.source",
      "DCTERMS.isPartOf", "bepress_citation_conference_title",
    ]);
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

  /** Parse OpenURL COinS metadata embedded in `<span class="Z3988" title="...">`. */
  function extractCoins() {
    var spans = queryAll("span.Z3988[title]");
    if (!spans.length) spans = queryAll("span.Z3988");
    for (var i = 0; i < spans.length; i += 1) {
      var raw = cleanText(spans[i].getAttribute("title") || "");
      if (!raw || raw.indexOf("=") < 0) continue;
      var params = {};
      var authorList = [];
      var ids = [];
      var pairs = raw.replace(/&amp;/g, "&").split("&");
      for (var p = 0; p < pairs.length; p += 1) {
        var part = pairs[p];
        var eq = part.indexOf("=");
        if (eq <= 0) continue;
        var key = part.slice(0, eq).toLowerCase();
        var value = part.slice(eq + 1).replace(/\+/g, " ");
        try { value = decodeURIComponent(value); } catch (_error) { /* keep raw */ }
        value = cleanText(value);
        if (!value) continue;
        if (key === "rft.au") authorList.push(value);
        else if (key === "rft_id" || key === "rfr_id") ids.push(value);
        else if (key === "rft.aulast" || key === "rft.aufirst" || key === "rft.auinit") {
          params[key] = params[key] ? params[key] + " " + value : value;
        } else if (!params[key]) params[key] = value;
      }
      if (!authorList.length && params["rft.aulast"]) {
        authorList.push(cleanText([params["rft.aufirst"] || params["rft.auinit"] || "", params["rft.aulast"]].join(" ")));
      }
      var title = cleanBibtexBraces(params["rft.atitle"] || params["rft.btitle"] || params["rft.title"] || "");
      if (!title && !authorList.length) continue;
      var venue = cleanBibtexBraces(params["rft.jtitle"] || (params["rft.atitle"] ? params["rft.btitle"] : "") || params["rft.publisher"] || "");
      var doi = normalizeDoi(params["rft.doi"] || "");
      var pdf = "";
      for (var d = 0; d < ids.length; d += 1) {
        var id = ids[d];
        if (!doi) {
          var doiMatch = id.match(/(?:dx\.)?doi\.org\/(10\.[^?#\s]+)/i) || id.match(/^info:doi\/(10\.[^?#\s]+)/i);
          if (doiMatch) doi = normalizeDoi(doiMatch[1]);
        }
        if (!pdf && /\.pdf(?:$|[?#])/i.test(id)) {
          var safe = safeUrl(id, locationHref);
          if (safe) pdf = safe;
        }
      }
      return {
        title: title,
        authors: authorList.join("; "),
        doi: doi,
        arxiv: "",
        year: extractYear(params["rft.date"] || ""),
        venue: venue,
        pdf_url: pdf,
        source_url: locationHref,
        abstract: "",
      };
    }
    return {
      title: "", authors: "", doi: "", arxiv: "", year: "",
      venue: "", pdf_url: "", source_url: locationHref, abstract: "",
    };
  }

  function stripAbstractLabel(value) {
    return cleanText(value).replace(/^\s*abstract\s*[:：.\-–—]?\s*/i, "");
  }

  function textOf(node) {
    return cleanText(node && node.textContent);
  }

  /** True when an abstract is really an author/venue echo or a truncated teaser. */
  function isBoilerplateAbstract(text, authors, venue) {
    var value = cleanText(text);
    if (!value) return true;
    if (/(?:\.\.\.|…)\s*$/.test(value)) return true;
    var lower = value.toLowerCase();
    if (venue) {
      var venueLower = cleanText(venue).toLowerCase();
      if (venueLower.length >= 3) {
        if (lower === venueLower) return true;
        if (lower.length <= venueLower.length + 140 && lower.indexOf(venueLower) >= 0 &&
            /(?:author|conference|proceedings|journal|symposium|workshop|published|presented|©|copyright)/i.test(value)) {
          return true;
        }
      }
    }
    if (authors) {
      var names = String(authors).split(/[;,]/).map(function (name) { return cleanText(name).toLowerCase(); }).filter(function (name) { return name.length >= 4; });
      if (names.length) {
        var normalized = lower.replace(/^by\s+/, "");
        for (var i = 0; i < names.length; i += 1) {
          if (normalized === names[i]) return true;
          if (normalized.length < 160 && normalized.indexOf(names[i]) === 0) return true;
        }
      }
    }
    return false;
  }

  function genericAbstract() {
    var selectors = ["section#abstract", "#abstract", ".abstract"];
    for (var i = 0; i < selectors.length; i += 1) {
      var node = query(selectors[i]);
      var text = stripAbstractLabel(textOf(node));
      if (text) return text;
    }
    return "";
  }

  function discoverLinkPdf() {
    var links = queryAll('link[href]');
    for (var i = 0; i < links.length; i += 1) {
      var rel = cleanText(links[i].getAttribute("rel")).toLowerCase();
      var type = cleanText(links[i].getAttribute("type")).toLowerCase();
      if (rel.indexOf("alternate") < 0 || type !== "application/pdf") continue;
      var url = safeUrl(links[i].getAttribute("href"), baseUrl());
      if (url) return url;
    }
    return "";
  }

  function discoverAnchorPdf() {
    var penalty = /(?:slides|poster|supp|appendix|errata|bibtex|review)/i;
    var anchors = queryAll("a[href]");
    var best = "";
    var bestScore = -Infinity;
    for (var i = 0; i < anchors.length; i += 1) {
      var anchor = anchors[i];
      var href = anchor.getAttribute("href") || "";
      if (!/\.pdf(?:$|[?#])/i.test(href) && !/\.pdf(?:$|[?#])/i.test(safeUrl(href, baseUrl()))) continue;
      var url = safeUrl(href, baseUrl());
      if (!url) continue;
      var descriptor = href + " " + textOf(anchor) + " " + cleanText(anchor.getAttribute("title")) + " " + cleanText(anchor.getAttribute("class"));
      var score = 0;
      var penaltyMatch = descriptor.match(new RegExp(penalty.source, "gi"));
      if (penaltyMatch) score -= penaltyMatch.length * 20;
      if (/(?:^|[^a-z])(?:pdf|full[\s-]?text|paper|download|manuscript)(?:[^a-z]|$)/i.test(descriptor)) score += 3;
      if (/\/(?:papers?|pdf|fulltext)\//i.test(href)) score += 2;
      try {
        if (new URL(url).hostname === new URL(locationHref).hostname) score += 1;
      } catch (_error) { /* ignore host comparison */ }
      if (score > bestScore) { bestScore = score; best = url; }
    }
    return best;
  }

  function discoverPdf(meta, site, jsonLdPapers) {
    if (meta.pdf_url) return meta.pdf_url;
    if (site.pdf_url) return site.pdf_url;
    for (var i = 0; i < jsonLdPapers.length; i += 1) {
      if (jsonLdPapers[i].pdf_url) return jsonLdPapers[i].pdf_url;
    }
    return discoverLinkPdf() || discoverAnchorPdf();
  }

  /** Site-specific academic DOM extraction (pure DOM, no network). */
  function extractSite() {
    var result = {
      title: "", authors: "", doi: "", arxiv: "", year: "",
      venue: "", pdf_url: "", source_url: locationHref, abstract: "",
    };
    var host = hostname();

    // USENIX (OSDI, ATC, NSDI, Security, ...)
    if (isHost(/(?:^|\.)usenix\.org$/)) {
      var usenixTitle = firstMeta(["citation_title"]) || textOf(query("h1.pane-page-title")) || textOf(query("h1"));
      result.title = cleanBibtexBraces(usenixTitle);
      var usenixAbstract = textOf(query(".field-name-field-paper-description .field-item")) ||
        textOf(query(".field-name-field-presentation-abstract"));
      if (!usenixAbstract) {
        var descField = query(".field-name-field-paper-description");
        usenixAbstract = stripAbstractLabel(textOf(descField));
      }
      result.abstract = stripAbstractLabel(usenixAbstract);
      var usenixPdf = firstMeta(["citation_pdf_url"]);
      if (usenixPdf) result.pdf_url = safeUrl(usenixPdf, baseUrl());
      if (!result.pdf_url) {
        var usenixAnchors = queryAll('a[href*="system/files/"]');
        for (var u = 0; u < usenixAnchors.length; u += 1) {
          var candidate = safeUrl(usenixAnchors[u].getAttribute("href"), baseUrl());
          if (candidate && /\.pdf(?:$|[?#])/i.test(candidate)) { result.pdf_url = candidate; break; }
        }
      }
      if (!result.abstract) {
        var abstractBlocks = queryAll(".field-name-field-paper-description .field-item, .field-name-field-presentation-abstract");
        for (var a = 0; a < abstractBlocks.length; a += 1) {
          var blockText = stripAbstractLabel(textOf(abstractBlocks[a]));
          if (blockText && blockText.length >= 20) { result.abstract = blockText; break; }
        }
      }
    }

    // ACL Anthology
    if (isHost(/(?:^|\.)aclanthology\.org$/)) {
      var aclAbstract = textOf(query(".acl-abstract"));
      if (aclAbstract) result.abstract = stripAbstractLabel(aclAbstract);
      if (!result.abstract) {
        var aclSections = queryAll("#abstract, .card-body .acl-abstract, div.acl-abstract");
        for (var c = 0; c < aclSections.length; c += 1) {
          var text = stripAbstractLabel(textOf(aclSections[c]));
          if (text) { result.abstract = text; break; }
        }
      }
    }

    // PMLR (ICML)
    if (isHost(/(?:^|\.)proceedings\.mlr\.press$/)) {
      result.abstract = stripAbstractLabel(textOf(query("#abstract")));
    }

    // NeurIPS / NIPS / MLSys
    if (isHost(/(?:^|\.)(?:proceedings\.neurips\.cc|papers\.nips\.cc|proceedings\.mlsys\.org)$/)) {
      var headings = queryAll("h4");
      for (var h = 0; h < headings.length; h += 1) {
        if (!/^abstract\s*:?$/i.test(textOf(headings[h]))) continue;
        var sibling = headings[h].nextElementSibling;
        while (sibling && String(sibling.tagName || "").toLowerCase() !== "p") sibling = sibling.nextElementSibling;
        if (sibling) { result.abstract = stripAbstractLabel(textOf(sibling)); break; }
      }
    }

    // CVF Open Access (CVPR / ICCV / ECCV)
    if (isHost(/(?:^|\.)openaccess\.thecvf\.com$/)) {
      result.abstract = stripAbstractLabel(textOf(query("#abstract")));
    }

    // ACM Digital Library
    if (isHost(/(?:^|\.)dl\.acm\.org$/)) {
      var acmAbstract = textOf(query(".abstractSection")) || textOf(query("section#abstract"));
      if (acmAbstract) result.abstract = stripAbstractLabel(acmAbstract);
      var doiMatch = locationHref.match(/\/doi\/(10\.[^?#]+)/i);
      if (doiMatch) {
        var rawDoi = doiMatch[1];
        try { rawDoi = decodeURIComponent(rawDoi); } catch (_error) { /* keep raw */ }
        result.doi = normalizeDoi(rawDoi).replace(/\/+$/, "");
      }
    }

    // Hugging Face Papers
    if (isHost(/(?:^|\.)huggingface\.co$/) && /\/papers\//i.test(locationHref)) {
      var hfMatch = locationHref.match(/\/papers\/([^/?#]+)/i);
      if (hfMatch) {
        var hfId = normalizeArxiv(hfMatch[1]) || hfMatch[1].replace(/v[0-9]+$/i, "");
        if (hfId) {
          result.arxiv = hfId;
          result.pdf_url = "https://arxiv.org/pdf/" + hfId;
          if (!result.title) result.title = stripPaperSuffix(textOf(query("h1")));
          result.abstract = result.abstract || stripAbstractLabel(textOf(query("#abstract"))) ||
            cleanBibtexBraces(firstMeta(["citation_abstract", "description", "og:description"]));
        }
      }
    }

    // arXiv listing itself
    if (isHost(/(?:^|\.)arxiv\.org$/) && !result.arxiv) {
      var arxivMatch = locationHref.match(/arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i);
      if (arxivMatch) result.arxiv = normalizeArxiv(arxivMatch[1].replace(/\.pdf$/i, ""));
    }

    return result;
  }

  function stripPaperSuffix(value) {
    return cleanText(value).replace(/\s*[-–—]\s*Hugging Face\s*$/i, "").replace(/^Paper page\s*[-–—]\s*/i, "");
  }

  function hasPaper(value) {
    return !!(value && (value.title || value.doi || value.arxiv || value.pdf_url || value.authors));
  }

  function arxivFromLocation() {
    var match = locationHref.match(/arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i);
    if (!match) return "";
    return normalizeArxiv(match[1].replace(/\.pdf$/i, ""));
  }

  function homepageTitle() {
    var heading = query("h1");
    return cleanBibtexBraces(textOf(heading) || cleanText(doc.title));
  }

  var jsonLdPapers = extractJsonLd();
  var meta = extractMeta();
  var site = extractSite();
  var coins = extractCoins();
  var jsonLdPrimary = jsonLdPapers[0] || {
    title: "", authors: "", doi: "", arxiv: "", year: "",
    venue: "", pdf_url: "", source_url: locationHref, abstract: "",
  };

  var metaAbstract = meta.abstract;
  var metaBoilerplate = isBoilerplateAbstract(metaAbstract, meta.authors || jsonLdPrimary.authors, meta.venue || site.venue);
  var domAbstract = genericAbstract();
  var abstract = site.abstract;
  if (!abstract && metaAbstract && !metaBoilerplate) abstract = metaAbstract;
  if (!abstract && jsonLdPrimary.abstract && !isBoilerplateAbstract(jsonLdPrimary.abstract, meta.authors || jsonLdPrimary.authors, meta.venue)) {
    abstract = jsonLdPrimary.abstract;
  }
  if (!abstract && coins.abstract && !isBoilerplateAbstract(coins.abstract, coins.authors, coins.venue)) abstract = coins.abstract;
  if (!abstract && domAbstract) abstract = domAbstract;
  if (!abstract && metaAbstract) abstract = metaAbstract;

  var arxiv = meta.arxiv || site.arxiv || jsonLdPrimary.arxiv || coins.arxiv || arxivFromLocation();
  var pdfUrl = discoverPdf(meta, site, jsonLdPapers);
  if (!pdfUrl && arxiv) pdfUrl = "https://arxiv.org/pdf/" + arxiv;

  var merged = {
    title: cleanBibtexBraces(
      meta.title || jsonLdPrimary.title || site.title || coins.title || homepageTitle() || (arxiv ? "arXiv:" + arxiv : "") || locationHref
    ),
    authors: meta.authors || jsonLdPrimary.authors || site.authors || coins.authors || "",
    doi: meta.doi || jsonLdPrimary.doi || site.doi || coins.doi || "",
    arxiv: arxiv || "",
    year: meta.year || jsonLdPrimary.year || site.year || coins.year || "",
    venue: meta.venue || jsonLdPrimary.venue || site.venue || coins.venue || "",
    pdf_url: pdfUrl,
    source_url: locationHref || safeUrl(jsonLdPrimary.source_url, locationHref),
    abstract: abstract || "",
  };

  var results = [];
  // If the page advertises multiple JSON-LD articles, keep each, filling any
  // sparse fields from the shared meta/COinS/DOM extraction above.
  if (jsonLdPapers.length > 1) {
    for (var j = 0; j < jsonLdPapers.length; j += 1) {
      var paper = jsonLdPapers[j];
      results.push({
        title: cleanBibtexBraces(paper.title || merged.title),
        authors: paper.authors || merged.authors,
        doi: paper.doi || merged.doi,
        arxiv: paper.arxiv || merged.arxiv,
        year: paper.year || merged.year,
        venue: paper.venue || merged.venue,
        pdf_url: merged.pdf_url || paper.pdf_url,
        source_url: paper.source_url || merged.source_url,
        abstract: paper.abstract || merged.abstract,
      });
    }
    return results;
  }

  var directPdf = /\.pdf(?:$|[?#])/i.test(locationHref);
  if (directPdf && !merged.pdf_url) merged.pdf_url = safeUrl(locationHref, locationHref);

  if (hasPaper(merged) || jsonLdPapers.length) {
    if (!merged.title) merged.title = homepageTitle() || cleanText(locationHref);
    return [merged];
  }

  var fallback = {
    title: homepageTitle() || cleanText(locationHref),
    authors: "",
    doi: "",
    arxiv: "",
    year: "",
    venue: "",
    pdf_url: merged.pdf_url || "",
    source_url: locationHref,
    abstract: merged.abstract || "",
  };
  return [fallback];
};

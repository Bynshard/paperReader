/** PDF.js text extraction helper used as a fallback when native extraction skips pages. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function extractPdfText({ filename, pages, assets } = {}) {
  if (!filename) throw new Error('filename is required');
  const moduleRoot = assets || path.resolve(__dirname, '..', 'node_modules', 'pdfjs-dist');
  const pdfjs = await import(pathToFileURL(path.join(moduleRoot, 'legacy', 'build', 'pdf.mjs')).href);
  const data = new Uint8Array(await fs.readFile(filename));
  const loadingTask = pdfjs.getDocument({
    data,
    cMapUrl: path.join(moduleRoot, 'cmaps') + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(moduleRoot, 'standard_fonts') + path.sep,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const document = await loadingTask.promise;
  const entries = [];
  let parsedPages = 0;
  const requested = Array.isArray(pages) && pages.length
    ? pages.map(Number).filter((value) => Number.isInteger(value) && value >= 0 && value < document.numPages)
    : Array.from({ length: document.numPages }, (_, index) => index);
  try {
    for (const pageIndex of requested) {
      const page = await document.getPage(pageIndex + 1);
      try {
        const content = await page.getTextContent();
        let text = "";
        for (const item of content.items || []) {
          if (!item || typeof item.str !== "string") continue;
          text += item.str;
          if (item.hasEOL) text += "\n";
          else if (item.str && !/\s$/.test(item.str)) text += " ";
        }
        entries.push({ page: pageIndex, text: text.replace(/\u0000/g, "") });
        parsedPages += 1;
      } finally {
        page.cleanup?.();
      }
    }
  } finally {
    await document.destroy?.();
  }
  return { entries, parsedPages };
}

module.exports = { extractPdfText };

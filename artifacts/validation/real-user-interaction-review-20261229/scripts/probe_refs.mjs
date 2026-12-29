import fs from 'node:fs';
import * as pdfjs from 'file:///home/bynshard/paperReader/app/node_modules/pdfjs-dist/legacy/build/pdf.mjs';
const file = process.argv[2] || '/home/bynshard/paperReader/corpus/raw/attn.pdf';
const data = new Uint8Array(fs.readFileSync(file));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
const REF = /^(?:(?:[ivxlcdm]+|\d+(?:\.\d+)*)[.)]?\s+)?(?:references|bibliography|works cited|literature cited)\s*:?$/i;
const NUM = /^\s*(?:\[(\d{1,4})\]|(\d{1,3})[.)])\s+(.*)$/;
let headingPage=null;
for (let p=doc.numPages; p>=1; p--) {
  const page=await doc.getPage(p); const c=await page.getTextContent();
  const hits=c.items.filter(it=>REF.test(String(it.str).replace(/\s+/g,' ').trim()));
  if (hits.length) { headingPage={p, hits:hits.map(h=>h.str)}; break; }
}
console.log('file', file, 'pages', doc.numPages, 'heading', headingPage);
if (headingPage) {
  let numbered=[]; let nonEmpty=[];
  for (let p=headingPage.p; p<=doc.numPages; p++) {
    const page=await doc.getPage(p); const c=await page.getTextContent();
    for (const it of c.items) {
      const t=String(it.str).replace(/\s+/g,' ').trim();
      if (!t) continue;
      nonEmpty.push({p,t});
      if (NUM.test(t)) numbered.push({p,t:t.slice(0,60)});
    }
  }
  console.log('total non-empty items', nonEmpty.length, 'items matching NUMBERED_START', numbered.length);
  console.log('sample bracket-only items', nonEmpty.filter(x=>/^\[\d+\]$/.test(x.t)).slice(0,10));
  console.log('sample numbered matches', numbered.slice(0,5));
}
await doc.destroy();

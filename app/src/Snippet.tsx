export const MATCH_SOURCE_LABELS: Record<string, string> = {
  body: "正文",
  ocr: "OCR",
  title: "标题",
  metadata: "题录",
  short_note: "速记",
  notes: "笔记",
  annotation: "批注",
  tag: "标签",
};

export function matchSourceLabel(source?: string | null): string {
  return (source && MATCH_SOURCE_LABELS[source]) || "匹配";
}

/** Highlight the matched phrase inside a search snippet without dangerouslySetInnerHTML. */
export default function Snippet({ text, query }: { text: string; query: string }) {
  if (!text) return null;
  if (!query) return <>{text}</>;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

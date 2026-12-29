export type Version = {
  id: string;
  paper_id: string;
  kind: "source" | "translated";
  sha256: string;
  rel_path: string;
  pages: number;
  bytes: number;
  lang: string;
  engine?: string | null;
  model?: string | null;
  created_at: number;
  source_version_id?: string | null;
  /** Partial-range request marker; 'legacy' historical translations have no page_map. */
  task_pages?: string | null;
  historical?: boolean;
  available?: boolean;
  /** Partial translation: 0-based SOURCE page indexes; null/absent = identity. */
  page_map?: number[] | null;
  /** 0-based covered pages when a partial translation retains all PDF pages. */
  translation_coverage?: number[] | null;
};

export type Category = { id: string; name: string; color?: string | null; parent_id?:string|null; paper_count?: number };
export type ImportedAttachment = { id:string; title:string; content_type:string; status:"copied"|"linked"|"missing"|"failed"; version_id?:string|null };
export type SyncProfile = {provider:'qiniu'|'aliyun'|'webdav'|'s3';endpoint:string;bucket:string;region:string;prefix:string;username:string;password?:string;access_key?:string;secret_key?:string;force_path_style:boolean;request_rate?:number};
export type SyncSettings = {profile:SyncProfile|null;credentials_saved:boolean;auto_minutes:number};
export type SyncStatus = {id?:string;configured:boolean;running:boolean;status?:'idle'|'running'|'completed'|'failed'|'cancelled';phase?:string;error?:string;conflicts?:number;report?:{pulled:number;pushed:number;changed_documents:number;uploaded_files:number;indexed_documents?:number;index_needs_ocr?:number;index_failed?:number}};
export type SyncConflict = {id:string;key:string;local:any;remote:any;base:any;paths:string[];created_at:number;directory?:{local_parent:string;remote_parent:string}};

export type Tag = { id: string; name: string; color?: string | null; paper_count?: number };

export type Paper = {
  id: string;
  title: string;
  authors: string;
  year?: string | null;
  venue?: string | null;
  doi?: string | null;
  arxiv?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  abstract?: string | null;
  imported_at: number;
  updated_at: number;
  favorite: boolean;
  read_status: "unread" | "reading" | "read";
  deleted: boolean;
  notes: string;
  short_note?:string;
  citation_count?:number|null;
  citation_source?:string|null;
  citation_updated_at?:number|null;
  citation_url?:string|null;
  categories: Category[];
  tags: Tag[];
  /** Cached one-page structured digest (§3.4.1); null until generated. */
  digest?: { markdown: string; generated_at: number; model?: string | null; version_id?: string | null } | null;
  /** DS-16: source attachment that produced the cached digest. */
  digest_version_id?: string | null;
  last_read_page?: number | null;
  last_read_fraction?: number | null;
  last_read_mode?: string | null;
  last_read_at?: number | null;
  last_read_version_id?: string | null;
  reading_positions?: { version_id: string; page: number; fraction: number; mode: string; read_at: number }[];
  versions: Version[];
  /** Web source pages captured by the browser connector / DOI import. */
  source_urls?: string[];
};

export type Block = {
  id: string;
  page: number;
  block_index: number;
  kind: string;
  bbox: number[];
  text: string;
};

/** Metadata resolved for a bibliography entry without creating a library item. */
export type ReferenceMetadata = {
  source?: string | null;
  title?: string | null;
  authors?: string | null;
  year?: string | null;
  venue?: string | null;
  doi?: string | null;
  arxiv?: string | null;
  abstract?: string | null;
  citation_count?: number | null;
  citation_source?: string | null;
  citation_url?: string | null;
};

export type PaperSummary = Omit<Paper, "versions" | "abstract" | "notes"> & {
  has_translation: boolean;
  /** 0-based page of the last reading position (Schema v3 `papers.last_read_page`). */
  last_read_page?: number | null;
  /** Page count of the primary source PDF, for the “在读 p.x/y” progress cell. */
  total_pages?: number | null;
  /** Search hit source: body/ocr/notes/annotation/title/metadata/short_note/tag. */
  match_source?: string | null;
  /** First search match for the active query (page is null for non-PDF hits). */
  match_snippet?: { page?: number | null; text: string; version_id?: string | null; source?: string | null } | null;
};
export type PaperSort = "recent" | "title" | "year" | "citations";
export type PaperPageOptions = {
  query?: string; category?: string; tag?: string; trashed?: boolean;
  status?: string; favorite?: boolean; has_translation?: boolean;
  sort?: PaperSort; offset?: number; limit?: number;
};
export type PaperPage = { items: PaperSummary[]; total: number; offset: number; limit: number };

export type Annotation = {
  id: string;
  paper_id: string;
  version_kind: "source" | "translated";
  version_id?: string | null;
  page: number;
  /** Original source page when rendered on a partial translated pane. */
  source_page?: number;
  rects: { x: number; y: number; w: number; h: number }[];
  quote: string;
  color: string;
  comment: string;
  /** Batch G8: visual style of the annotation (Schema v9, defaults to highlight). */
  style?: "highlight" | "underline" | "strikeout";
  created_at: number;
};

export type Source = {
  version_id?: string|null;
  n: number;
  block_id: string;
  page: number;
  bbox: number[];
  text: string;
};

export type JobEvent = {
  event: "job";
  jobId: string;
  status?: string;
  phase?: string;
  progress?: number;
  detail?: string;
  elapsed_ms?: number;
  error?: string | null;
  outputVersionId?: string;
  seq?: number;
};

export type AppInfo = {
  version: string;
  library: string;
  headless: boolean;
  model: string;
  credentialConfigured: boolean;
  /** 服务商预设（Batch G2）：「DeepSeek 官方 / OpenAI 兼容 / 自定义」。 */
  providerPreset?: ProviderPreset | string;
  /** 论文问答默认是否开启深度思考（Batch G2，默认 true）。 */
  chatThinking?: boolean;
};

/** 服务商预设：DeepSeek 官方 / OpenCode Go / OpenAI 兼容 / 自定义中转或本地模型。 */
export type ProviderPreset = "deepseek" | "opencode_go" | "openai" | "custom";

/**
 * 导出/定位版本 PDF 的入参。桌面端走 `pdf:export` / `pdf:reveal` IPC，
 * 平板/浏览器模式降级为同源 `<a download>` 下载（或温和的桌面端提示）。
 */
export type VersionTarget = {
  paperId?: string;
  kind?: "source" | "translated";
  versionId?: string;
  defaultName?: string;
};
export type PdfExportResult = {
  saved: boolean;
  /** 用户在「另存为」对话框里取消（Reader 读这个拼写）。 */
  canceled?: boolean;
  /** 兼容别名，等同于 `canceled`。 */
  cancelled?: boolean;
  path?: string;
  versionId?: string;
  kind?: string;
  /** 浏览器降级：已触发下载而非写入用户选择的路径。 */
  download?: boolean;
};
export type RevealVersionResult = { ok: boolean; path?: string; versionId?: string; error?: string };

/**
 * How the renderer gets a PDF.  The desktop returns `bytes` (or, since the
 * range-streaming change, a `moonlight-pdf://` `url`); the LAN/PWA bridge
 * always returns a same-origin `/api/pdf/...` `url` so pdf.js can fetch it in
 * 64 KiB ranges instead of copying the whole file through IPC/blob memory.
 */
export type PdfBytes = { bytes?: Uint8Array; url?: string; versionId: string; pages: number };

export type LibraryJob={id:string;paper_id:string;status:string;pages?:string;created_at:number;updated_at?:number;title?:string|null;source_version_id?:string|null;error?:string;output_version_id?:string};

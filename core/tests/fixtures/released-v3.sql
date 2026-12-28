-- Schema shipped at ec1ad2764a3f, before reading cursors.
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS papers (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '',
  year TEXT, venue TEXT, doi TEXT, arxiv TEXT, abstract TEXT,
  imported_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0, read_status TEXT NOT NULL DEFAULT 'unread',
  deleted_at INTEGER, notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, sha256 TEXT NOT NULL, rel_path TEXT NOT NULL,
  pages INTEGER NOT NULL, bytes INTEGER NOT NULL, lang TEXT NOT NULL DEFAULT '',
  engine TEXT, model TEXT, created_at INTEGER NOT NULL, source_version_id TEXT,
  task_pages TEXT, page_map TEXT
);
CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL, page INTEGER NOT NULL, block_index INTEGER NOT NULL,
  kind TEXT NOT NULL, bbox TEXT NOT NULL, text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_blocks_page ON blocks(paper_id, version_id, page);
CREATE INDEX IF NOT EXISTS idx_versions_kind ON versions(paper_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_versions_hash ON versions(sha256, kind);
CREATE INDEX IF NOT EXISTS idx_papers_recent ON papers(imported_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_papers_title ON papers(deleted_at, title COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_papers_year ON papers(deleted_at, year DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_papers_trash ON papers(deleted_at, imported_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_papers_favorite ON papers(favorite, imported_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_papers_status ON papers(read_status, imported_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE VIRTUAL TABLE IF NOT EXISTS blocks_fts USING fts5(text, block_id UNINDEXED, paper_id UNINDEXED, page UNINDEXED, tokenize='unicode61');
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS paper_categories (
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (paper_id, category_id)
);
CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT);
CREATE TABLE IF NOT EXISTS paper_tags (
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (paper_id, tag_id)
);
CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  version_kind TEXT NOT NULL DEFAULT 'source', version_id TEXT, page INTEGER NOT NULL,
  rects TEXT NOT NULL, quote TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'yellow',
  comment TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, paper_id TEXT NOT NULL, status TEXT NOT NULL, pages TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, error TEXT, output_version_id TEXT,
  source_version_id TEXT
);
CREATE TABLE IF NOT EXISTS zotero_map (
  item_key TEXT PRIMARY KEY, paper_id TEXT NOT NULL, imported_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, sources TEXT NOT NULL,
  model TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_categories_paper ON paper_categories(category_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_tags_paper ON paper_tags(tag_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_annotations_paper ON annotations(paper_id, page);
CREATE INDEX IF NOT EXISTS idx_chats_paper_time ON chats(paper_id, created_at DESC);
CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);

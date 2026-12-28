import { useState } from "react";
import { Plus, Save, Trash2, X } from "lucide-react";
import ModalBackdrop from "./ModalBackdrop";
import { api } from "./api";
import type { Category } from "./types";

export type SavedSearchFilter = {
  field: string;
  value?: string;
  [key: string]: unknown;
};

export type SavedSearch = {
  id?: string;
  name?: string;
  updated_at?: number;
  query: string;
  match_mode: "any" | "all";
  filters: SavedSearchFilter[];
  scope: {
    queries: string[];
    trashed?: boolean;
    [key: string]: unknown;
  };
};

type SaveSearchApi = {
  saveSearch?: (input: Record<string, unknown>) => Promise<unknown>;
};

const FIELD_LABELS: Record<string, string> = {
  favorite: "收藏",
  has_pdf: "有 PDF",
  has_translation: "有译文",
  has_notes: "有笔记",
  read_status: "阅读状态",
  year: "年份",
  tag: "标签",
  category: "分类",
  author: "作者",
  venue: "期刊 / 会议",
};

export default function SavedSearchEditor({
  initial,
  taxonomy,
  onSaved,
  onClose,
}: {
  initial?: Partial<SavedSearch>;
  taxonomy?: { categories?: Category[]; tags?: Array<{ id?: string; name: string }> };
  onSaved?: (saved: unknown) => void;
  onClose?: () => void;
}) {
  const [name, setName] = useState(initial?.name || "我的搜索");
  const [query, setQuery] = useState(initial?.query || "");
  const [matchMode, setMatchMode] = useState<"any" | "all">(initial?.match_mode === "all" ? "all" : "any");
  const [orQueries, setOrQueries] = useState<string[]>(
    Array.isArray(initial?.scope?.queries) && initial.scope.queries.length
      ? initial.scope.queries.map(String)
      : [""],
  );
  const [filters, setFilters] = useState<SavedSearchFilter[]>(
    Array.isArray(initial?.filters) ? initial.filters.map((filter) => ({ ...filter })) : [],
  );
  const [trashed, setTrashed] = useState(!!initial?.scope?.trashed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        ...(initial ?? {}),
        ...(initial?.id ? { id: initial.id } : {}),
        name: name.trim() || "未命名搜索",
        query: query.trim(),
        match_mode: matchMode,
        filters: filters.map((filter) => ({ ...filter })),
        scope: {
          ...(initial?.scope ?? {}),
          queries: orQueries.map((value) => value.trim()).filter(Boolean),
          trashed,
        },
      };
      const bridge = api as unknown as SaveSearchApi;
      if (typeof bridge.saveSearch !== "function") throw new Error("当前客户端不支持保存搜索");
      const saved = await bridge.saveSearch(payload);
      onSaved?.(saved ?? payload);
    } catch (reason) {
      setError((reason as Error)?.message || "保存搜索失败");
    } finally {
      setBusy(false);
    }
  };

  const removeFilter = (index: number) => {
    setFilters((current) => current.filter((_, i) => i !== index));
  };

  const categories = taxonomy?.categories ?? [];

  return (
    <ModalBackdrop onClose={onClose ?? (() => undefined)} busy={busy}>
      <form
        className="modal saved-search-editor"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => { event.preventDefault(); void save(); }}
        aria-label="编辑保存的搜索"
      >
        <header className="modal-head">
          <div>
            <h2>编辑保存的搜索</h2>
            <p className="muted small">根关键词、OR 词组与筛选条件分别保存，可随时复用。</p>
          </div>
          {onClose && <button type="button" className="icon-btn" aria-label="关闭保存的搜索" disabled={busy} onClick={onClose}><X size={18} /></button>}
        </header>

        <label className="field">名称
          <input aria-label="搜索名称" value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
        </label>

        <label className="field">根关键词
          <input aria-label="根关键词" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="标题、作者、DOI、摘要…" disabled={busy} />
        </label>

        <label className="field">匹配方式
          <select aria-label="匹配方式" value={matchMode} onChange={(event) => setMatchMode(event.target.value === "all" ? "all" : "any")} disabled={busy}>
            <option value="any">满足任一条件</option>
            <option value="all">满足全部条件</option>
          </select>
        </label>

        <fieldset className="saved-search-or">
          <legend>OR 词组（满足任一即可）</legend>
          {orQueries.map((value, index) => (
            <div className="saved-search-query-row" key={index}>
              <input
                aria-label={`OR 词组 ${index + 1}`}
                value={value}
                placeholder="另一个可选关键词"
                disabled={busy}
                onChange={(event) => setOrQueries((current) => current.map((item, i) => (i === index ? event.target.value : item)))}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label={`删除 OR 词组 ${index + 1}`}
                disabled={busy || orQueries.length <= 1}
                onClick={() => setOrQueries((current) => current.filter((_, i) => i !== index))}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button type="button" className="btn tiny" disabled={busy} onClick={() => setOrQueries((current) => [...current, ""])}>
            <Plus size={13} />添加 OR 词组
          </button>
        </fieldset>

        {filters.length > 0 && (
          <div className="saved-search-filters">
            <span className="muted small">筛选条件</span>
            {filters.map((filter, index) => (
              <span className="chip" key={`${filter.field}-${index}`}>
                {FIELD_LABELS[filter.field] || filter.field}
                {filter.value ? `：${filter.value}` : ""}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`移除筛选 ${FIELD_LABELS[filter.field] || filter.field}`}
                  disabled={busy}
                  onClick={() => removeFilter(index)}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <label className="saved-search-scope">
          <input type="checkbox" checked={trashed} disabled={busy} onChange={(event) => setTrashed(event.target.checked)} />
          包含回收站
        </label>

        {categories.length > 0 && (
          <p className="muted small">分类范围：{categories.map((category) => category.name).join("、")}</p>
        )}

        {error && <p className="error-box" role="alert">{error}</p>}

        <div className="modal-actions">
          {onClose && <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>}
          <button type="submit" className="btn primary" disabled={busy}>
            <Save size={14} />保存
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
}

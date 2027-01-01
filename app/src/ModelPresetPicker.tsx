/**
 * Batch G8 · C10: a one-second model switcher for the reader's AI composer.
 *
 * It is deliberately a *pill + light menu*: the settings dialog owns the full
 * preset editor; this component only binds the Q&A role to a saved preset and
 * links to the advanced editor.  All styling is Moonlight CSS (no Tailwind).
 */
import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Settings2, Sparkles } from "lucide-react";
import FloatingLayer from "./FloatingLayer";

export type PresetSummary = {
  id: string;
  name: string;
  provider_preset?: string;
  base_url?: string;
  model: string;
  supports_thinking?: boolean;
  key_configured?: boolean;
};

type Props = {
  presets: PresetSummary[];
  value?: string;
  onChange: (id: string) => void;
  onManage?: () => void;
  disabled?: boolean;
  provider?: string;
  codexModel?: string;
  onSelectCodex?: () => void;
};

const PROVIDER_LABEL: Record<string, string> = {
  deepseek: "DeepSeek",
  opencode_go: "OpenCode Go",
  openai: "OpenAI",
  custom: "自定义",
};

export default function ModelPresetPicker({ presets, value, onChange, onManage, disabled = false, provider, codexModel, onSelectCodex }: Props) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const current = useMemo(
    () => presets.find((preset) => preset.id === value) ?? presets[0],
    [presets, value],
  );

  const toggle = () => {
    const rect = button.current?.getBoundingClientRect();
    if (rect) setAnchor({ x: rect.left + rect.width / 2, y: rect.top });
    setOpen((state) => !state);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={open ? "model-pill on" : "model-pill"}
        aria-label="AI 问答模型"
        aria-haspopup="menu"
        aria-expanded={open}
        title={current ? `${current.name} · ${current.model}` : "选择问答模型"}
        disabled={disabled}
        onClick={toggle}
      >
        <Sparkles size={12} />
        <span className="model-pill-name">{provider === "codex" ? "Codex 账号额度" : current ? current.name : "默认模型"}</span>
        {provider === "codex" ? (codexModel ? <span className="model-pill-id">{codexModel}</span> : null) : current && <span className="model-pill-id">{current.model}</span>}
        <ChevronDown size={12} />
      </button>
      {open && (
        <FloatingLayer
          x={anchor.x}
          y={anchor.y}
          placement="above"
          gap={6}
          className="model-picker menu"
          label="AI 问答模型"
          ignore={button}
          onClose={() => setOpen(false)}
        >
          <div className="menu-head">AI 问答模型</div>
          {onSelectCodex && (
            <button
              type="button"
              className={provider === "codex" ? "model-option on" : "model-option"}
              aria-label="Codex 账号额度"
              aria-pressed={provider === "codex"}
              title="使用 Codex 账号额度回答论文问题（不改变文档翻译预设）"
              onClick={() => {
                setOpen(false);
                onSelectCodex();
              }}
            >
              <span className="model-option-main">
                <strong>Codex 账号额度</strong>
                <span className="muted small">Codex{codexModel ? ` · ${codexModel}` : ""}</span>
              </span>
              {provider === "codex" && <Check size={14} />}
            </button>
          )}
          {presets.length === 0 && !onSelectCodex && <p className="muted small model-picker-empty">还没有模型预设，请先在设置里配置 API Key。</p>}
          {presets.map((preset) => (
            <button
              key={preset.id}
              className={provider !== "codex" && preset.id === current?.id ? "model-option on" : "model-option"}
              aria-pressed={provider !== "codex" && preset.id === current?.id}
              title={`${preset.name} · ${preset.model}`}
              onClick={() => {
                setOpen(false);
                if (provider === "codex" || preset.id !== current?.id) onChange(preset.id);
              }}
            >
              <span className="model-option-main">
                <strong>{preset.name}</strong>
                <span className="muted small">
                  {PROVIDER_LABEL[preset.provider_preset || "custom"] || preset.provider_preset} · {preset.model}
                </span>
              </span>
              {preset.supports_thinking !== false && <span className="chip">思考</span>}
              {provider !== "codex" && preset.id === current?.id && <Check size={14} />}
            </button>
          ))}
          {onManage && (
            <>
              <div className="menu-sep" />
              <button
                className="model-manage"
                title="打开设置 → 多模型预设与分角色绑定"
                onClick={() => {
                  setOpen(false);
                  onManage();
                }}
              >
                <Settings2 size={13} />管理预设…
              </button>
            </>
          )}
        </FloatingLayer>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import { Check, Copy, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "./api";
import { writeClipboard } from "./clipboard";
import { useConfirm } from "./ConfirmDialog";
import { cleanIpcError } from "./errorHumanizer";

export type ConnectorStatus = {
  enabled: boolean;
  token?: string;
  port?: number;
  error?: string;
  lastCapture?: {
    at?: number;
    ok?: boolean;
    status?: string;
    error?: string;
    paper_id?: string;
  } | null;
};

type ConnectorApi = {
  connectorAction?: (action: string, input?: unknown) => Promise<unknown>;
};

async function connectorAction(action: string, input?: unknown): Promise<ConnectorStatus | unknown> {
  const fn = (api as unknown as ConnectorApi).connectorAction;
  if (typeof fn !== "function") throw new Error("当前客户端不支持浏览器采集，请升级桌面客户端");
  return fn(action, input);
}

function asStatus(value: unknown, fallback: ConnectorStatus): ConnectorStatus {
  if (!value || typeof value !== "object") return fallback;
  const result = value as Partial<ConnectorStatus>;
  return {
    ...fallback,
    ...result,
    enabled: typeof result.enabled === "boolean" ? result.enabled : fallback.enabled,
  };
}

export default function BrowserConnectorSettings({ onChanged }: { onChanged?: () => void } = {}) {
  const askConfirm = useConfirm();
  const [status, setStatus] = useState<ConnectorStatus>({ enabled: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    void connectorAction("status").then((result) => {
      if (!alive) return;
      setStatus((current) => asStatus(result, current));
    }).catch((reason: unknown) => {
      if (alive) setError(cleanIpcError(reason, "读取浏览器采集状态失败"));
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  const configure = async (enabled: boolean) => {
    if (busy || loading) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCopied(false);
    try {
      const result = await connectorAction("configure", enabled);
      setStatus((current) => asStatus(result, { ...current, enabled }));
      onChanged?.();
    } catch (reason) {
      setError(cleanIpcError(reason, enabled ? "启用浏览器采集失败" : "停用浏览器采集失败"));
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    if (busy) return;
    const ok = await askConfirm({
      title: "轮换插件连接码？",
      description: "轮换后旧连接码会立即失效，需要在浏览器扩展中重新粘贴新的连接码。",
      confirmLabel: "轮换连接码",
      cancelLabel: "取消",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCopied(false);
    try {
      const result = await connectorAction("rotate");
      setStatus((current) => asStatus(result, current));
      setNotice("连接码已轮换，请在扩展中重新粘贴新的连接码");
      onChanged?.();
    } catch (reason) {
      setError(cleanIpcError(reason, "轮换连接码失败"));
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async () => {
    if (!status.token) return;
    try {
      await writeClipboard(status.token);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("无法复制连接码，请手动选择输入框中的文字");
    }
  };

  return (
    <section className="browser-connector-settings" aria-label="浏览器采集">
      <div className="settings-row">
        <div>
          <strong><ShieldCheck size={15} /> 浏览器采集</strong>
          <p className="muted small">通过本地 Chrome / Edge 扩展把网页上的论文与 PDF 一键采集到论文库。采集服务只监听本机回环地址，连接码仅保存在本机。</p>
        </div>
        <button
          type="button"
          className={`btn ${status.enabled ? "" : "primary"}`}
          disabled={loading || busy}
          onClick={() => void configure(!status.enabled)}
        >
          {busy && <Loader2 className="spin" size={13} />}
          {status.enabled ? "停用浏览器采集" : "启用浏览器采集"}
        </button>
      </div>

      {loading && <p className="muted small" role="status"><Loader2 className="spin" size={13} /> 正在读取浏览器采集状态…</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      {notice && <p className="report-box" role="status">{notice}</p>}

      {status.enabled && (
        <div className="connector-details">
          <label className="field">插件连接码
            <span className="connector-token-row">
              <input
                aria-label="插件连接码"
                readOnly
                value={status.token || ""}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button type="button" className="btn tiny" disabled={!status.token} onClick={() => void copyToken()}>
                {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "已复制" : "复制"}
              </button>
              <button type="button" className="btn tiny" disabled={busy} onClick={() => void rotate()}>
                <RefreshCw size={13} />轮换
              </button>
            </span>
          </label>
          <p className="muted small">
            本机端口 <span className="mono">{status.port ?? 23129}</span>。在扩展弹窗中粘贴连接码即可开始采集。
          </p>
        </div>
      )}
      {status.error && <p className="error-box" role="alert">{cleanIpcError(status.error, "浏览器采集出错")}</p>}
    </section>
  );
}

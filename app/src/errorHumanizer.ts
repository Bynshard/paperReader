/**
 * Batch G6 — turn backend / engine / HTTP errors into plain Chinese.
 *
 * The raw technical log is always preserved (`raw`) so the TaskCenter can keep
 * it inside a collapsed `<details>` for power users and bug reports; the
 * title/hint/action are what an ordinary reader sees first.
 */
export type ErrorAction = 'open-settings' | 'retry-no-thinking' | 'retry' | 'pick-babeldoc';

export type HumanizedError = {
  title: string;
  hint: string;
  action?: ErrorAction;
  raw: string;
};

type Classifier = {
  /** Matched against the lower-cased raw message. */
  test: RegExp;
  title: string;
  hint: string;
  action?: ErrorAction;
};

/**
 * Order matters: the most actionable root cause wins.  For example an OpenAI
 * `429 insufficient_quota` is an account-balance problem, not an RPM limit, and
 * an encrypted PDF must be decrypted before any retry can succeed.
 */
const CLASSIFIERS: Classifier[] = [
  {
    test: /\b401\b|unauthori[sz]ed|invalid[ _-]?api[ _-]?key|incorrect api key|invalid[ _-]?key|authentication (?:failed|error)|not (?:logged|signed) in|model credential(?:s)? (?:is |are )?not configured|credential(?:s)? (?:is |are )?not configured|api[ _-]?key (?:is )?(?:not configured|missing|required)|未配置.{0,12}(?:模型|api|凭据|密钥)/,
    title: 'API Key 无效或未配置',
    hint: '请前往「设置 → 模型与 API（DeepSeek）」检查文档翻译所用的 API Key，保存后重试。',
    action: 'open-settings',
  },
  {
    test: /\b402\b|insufficient[ _-]?(?:balance|quota)|quota|balance|余额不足|额度不足|欠费/,
    title: 'API 账户余额不足',
    hint: '服务商账户额度已用尽或欠费，请充值后点击「重试」。',
    action: 'retry',
  },
  {
    test: /\b429\b|rate[ _-]?limit|too many requests|请求过于频繁|限流/,
    title: '请求过于频繁',
    hint: '服务商触发了限流；建议在设置中把并发 QPS 从 6 降到 2~3，稍等片刻再重试。',
    action: 'retry',
  },
  {
    test: /password|encrypted|encrypt|permissionerror|permission denied|密码|加密|受保护|权限不足|权限保护/,
    title: 'PDF 已加密或受权限保护',
    hint: '请先用 PDF 工具解除密码或权限保护，另存为普通 PDF 后再重新导入/翻译。',
  },
  {
    test: /babeldoc[^\n]*(?:not found|missing|unavailable)|(?:not found|missing|未安装|未找到|无法执行)[^\n]*babeldoc|babeldoc[^\n]*(?:未安装|未找到|不存在)|内置翻译引擎未就绪|翻译引擎未就绪/,
    title: '内置翻译引擎未就绪',
    hint: '请在「设置 → 模型与 API（DeepSeek）」检查 BabelDOC 路径，或重新安装内置翻译引擎后重试。',
    action: 'pick-babeldoc',
  },
  {
    test: /timed? ?out|timeout|connection (?:refused|reset|aborted)|econnrefused|econnreset|ehostunreach|proxy(?:error|\b)|ssl|tls|certificate|dns|getaddrinfo|enotfound|network (?:error|is unreachable)|网络|代理|连接失败|连接超时/,
    title: '网络或代理连接失败',
    hint: '请检查 Base URL 是否正确、系统代理是否可用，或调大超时设置后重试。',
    action: 'retry',
  },
];

export const ERROR_ACTION_LABELS: Record<ErrorAction, string> = {
  'open-settings': '前往设置填写 Key',
  'retry-no-thinking': '关闭思考快速重试',
  retry: '重试任务',
  'pick-babeldoc': '检查翻译引擎',
};

/** Humanise one raw backend error.  `raw` is returned byte-for-byte. */
export function humanizeError(raw: unknown): HumanizedError {
  const text = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  const haystack = text.toLowerCase();
  for (const classifier of CLASSIFIERS) {
    if (classifier.test.test(haystack)) {
      return {
        title: classifier.title,
        hint: classifier.hint,
        ...(classifier.action ? { action: classifier.action } : {}),
        raw: text,
      };
    }
  }
  return {
    title: '任务执行失败',
    hint: '请展开下方「查看原始技术日志」获取详细信息；若反复失败，请把日志反馈给开发者。',
    raw: text,
  };
}

/** Strip Electron IPC framing and stack details from a renderer-visible error. */
export function cleanIpcError(raw: unknown, fallback = "操作失败，请稍后重试"): string {
  let text = typeof raw === "string" ? raw : raw == null ? "" : String((raw as Error).message ?? raw);
  text = text
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .split(/\r?\n\s*at\s/)[0]
    .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [已隐藏]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|[A-Fa-f0-9]{32,})\b/g, "[已隐藏]")
    .trim();
  return text || fallback;
}

const AI_CREDENTIAL_PATTERN = /model credential|credential(?:s)?\s+(?:is|are)\s+not configured|未配置.{0,12}(?:模型|api|凭据|密钥)|\b401\b|unauthori[sz]ed|invalid[ _-]?api[ _-]?key|incorrect api key|invalid[ _-]?key|authentication (?:failed|error)|not (?:logged|signed) in/i;

/** Convert raw AI/translation IPC errors into concise, actionable Chinese copy. */
export function humanizeAiError(raw: unknown, fallback = "请求失败，请稍后重试"): string {
  const cleaned = cleanIpcError(raw, fallback);
  if (AI_CREDENTIAL_PATTERN.test(cleaned)) {
    return "尚未配置 AI 模型凭据或 API Key，请前往设置填写 API Key 或登录 Codex 后重试。";
  }
  const human = humanizeError(cleaned);
  if (human.title !== "任务执行失败") {
    return `${human.title}：${human.hint}`;
  }
  return cleaned;
}

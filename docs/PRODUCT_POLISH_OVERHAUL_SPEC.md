# Moonlight（paperReader）全量体验重整与抄作业施工规范（Overhaul Spec · G1–G8）

> **编写日期**：2026-11-21 ｜ **基准提交**：`47a7ee8`  
> **适用对象**：DeepSeek（DS）及前端 / Rust 全栈开发者按 `Batch G1 → G8` **连续依次**施工交付  
> **前置文档**：[项目开发任务](file:///home/bynshard/paperReader/DS_TASK.md)、[UX 差距补充规范](file:///home/bynshard/paperReader/docs/UX_EXPERIENCE_GAP_AND_POLISH_SPEC.md)  
> **文档范围**：覆盖「默认自动适配页宽 + DeepSeek 默认配置 + 全链路思考模式路由 + P0/P1/P2 全量 UX 重整（18 项已核实问题 + 3 个体验大包）」，明确写出每一项**“抄谁（竞品 / `work/PaperQuay` 精确文件与符号）、怎么抄（接口契约 / 状态机 / 样式策略）、改哪里、避什么坑、怎么验收”**。

---

## 0. 全局铁律（DS 动工前必读）

1. **严禁引入 Tailwind CSS 或 Zustand**  
   参考仓 [work/PaperQuay](file:///home/bynshard/paperReader/work/PaperQuay/src) 使用了 Tailwind CSS 和 Zustand，而 Moonlight 前端是纯 CSS 变量（[styles.css](file:///home/bynshard/paperReader/app/src/styles.css)）+ React Hooks / TanStack Query。**抄 `work/PaperQuay` 时只抄它的交互结构、数学算法、状态机和配色 token，并用 Moonlight 原生 CSS 变量重写样式，绝不允许给 `app/package.json` 加 `tailwindcss` 或 `zustand`。**
2. **遵守本地优先与安全红线**（见 [DS_TASK.md](file:///home/bynshard/paperReader/DS_TASK.md#L29-L39)）：
   - 原始 PDF **永不就地覆盖**；导出译文或带批注 PDF 一律另存为用户指定的新路径。
   - API Key 只在 Electron 主进程通过 `safeStorage` 加密持久化并内存注入 sidecar，**绝不落盘明文、绝不进日志、绝不回传渲染进程**。
   - 渲染进程保持 `contextIsolation: true` / `sandbox: true`，所有系统能力经 [preload.cjs](file:///home/bynshard/paperReader/app/electron/preload.cjs) 白名单 IPC 暴露。
   - 局域网平板伴读（`moonlight-core --serve` + [createHttpBridge](file:///home/bynshard/paperReader/app/src/api.ts#L79-L192)）必须保持兼容：桌面独有 IPC（如 `showItemInFolder`、`dialog.showSaveDialog`）在浏览器降级为 `<a>` 下载或温和提示“请在桌面端操作”。
3. **向后兼容用户已保存的加密配置**：已有老配置的用户升级后不能报错、不能丢失 API Key（详见 Batch G2 / G8 迁移规则）。
4. **连续闯关门禁（绿灯即推进，不中途停顿）**：`Batch G1 → G8` 是严格的执行顺序与测试检查点。每完成一个 Batch 后立刻运行对应 Rust / Vitest / Node 测试与构建；**全量绿灯后立即自动进入下一个 Batch，不要在 Batch 之间停下来请求人工确认**；若任一测试失败则就地修到绿灯再继续，**禁止用 mock 跳过、留 `TODO`/占位桩代码，或删断言凑通过**。

---

## 1. 抄作业总映射表（Master Copy Matrix）

| 编号 / 模块 | 所属 Batch | 抄谁（精确参考文件 / 符号 / 竞品） | 怎么抄（移植要点与边界） | paperReader 目标文件 |
|---|---|---|---|---|
| **C01 DeepSeek 官方协议 & 默认预设** | G1, G2 | DeepSeek 2026 官方 API（`api-docs.deepseek.com`） | Base URL `https://api.deepseek.com/v1`，默认模型 `deepseek-flash`（可选 `deepseek-v4-pro`），禁思考发 `"thinking":{"type":"disabled"}`，开思考发 `"thinking":{"type":"enabled"}` 且剥离 `temperature`/`presence_penalty`/`frequency_penalty`，解析流式 `delta.reasoning_content`。 | [engine.rs](file:///home/bynshard/paperReader/core/src/engine.rs), [library.rs](file:///home/bynshard/paperReader/core/src/library.rs), [translation-settings.cjs](file:///home/bynshard/paperReader/app/electron/translation-settings.cjs), [engine.py](file:///home/bynshard/paperReader/moonlight/engine.py), [gateway.py](file:///home/bynshard/paperReader/moonlight/gateway.py) |
| **C02 Per-Request 思考模式隔离路由** | G1 | BabelDOC 源码 `.venv/lib/python3.11/site-packages/babeldoc/translator/translator.py#L247-L277` + 并发安全原则 | 翻译（选中/全文默认）**关思考**，问答**开思考**，全文翻译下拉菜单暴露「开启深度思考」可选项（默认关）。单端口本地网关用请求头 `X-Moonlight-Thinking`（Rust 调网关）与 BabelDOC 参数 `--openai-reasoning none \| medium` 区分，**禁止用全局可变开关**。 | [engine.rs](file:///home/bynshard/paperReader/core/src/engine.rs), [ai.rs](file:///home/bynshard/paperReader/core/src/ai.rs), [library.rs](file:///home/bynshard/paperReader/core/src/library.rs), [main.rs](file:///home/bynshard/paperReader/core/src/main.rs) |
| **C03 实时配置摘要 & 设定统一** | G2 | 竞品通用 1-Key 上手流 + [translation-settings.cjs](file:///home/bynshard/paperReader/app/electron/translation-settings.cjs) | 修复 `app:info` 读死 `process.env` 的 Bug，改为实时读 `translationSettings.summary()`；设置首页简化为「模型与 API」，提供「DeepSeek 官方 / OpenAI 兼容 / 自定义」3 键预设、Key 引导、模型下拉与可手改输入框、`/v1/models` 拉取、测试连接、思考模式策略说明。 | [main.cjs](file:///home/bynshard/paperReader/app/electron/main.cjs), [SettingsModal.tsx](file:///home/bynshard/paperReader/app/src/SettingsModal.tsx), [TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx), [AiSettings.tsx](file:///home/bynshard/paperReader/app/src/AiSettings.tsx) |
| **C04 默认自动适配页宽 & 顶栏 3 区收纳** | G3 | [readerWorkspaceHeader.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerWorkspaceHeader.tsx#L1-L180) + [PdfViewerToolbar.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/pdf/PdfViewerToolbar.tsx#L235-L275) | `zoomMode` 默认改为 `"fit-width"`；双栏取 `Math.min(srcFit, transFit)` 且监听 `splitRatio` + `paneReadyTick`；显式高亮胶囊按钮「**适配页宽**」（带 `aria-pressed`）；顶栏瘦身为左/中/右 3 区，把框选/查找/裁白边/OCR/索引状态收进 `⋯ 更多`（健康 PDF 不在顶栏常驻 `已索引 x/y`）。 | [Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx), [styles.css](file:///home/bynshard/paperReader/app/src/styles.css) |
| **C05 零遮挡浮窗 & 划词浮条 + 划词即译** | G3 | [readerSelectionQuickActions.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerSelectionQuickActions.tsx#L58-L127) (`resolveAnchorRectPopoverPosition`) + [DocumentReaderTab.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/DocumentReaderTab.tsx#L358,L3657-L3673) + **Corca Moonlight** | 翻译下拉锚定按钮真实坐标；选区浮条去掉 `sr-only` 露出图标+文字；移植 `resolveAnchorRectPopoverPosition` 保证浮条与译文卡绝不盖住选中文本；增加「**划词即译**」开关与去重 ref；速查气泡改用 `<MarkdownAnswer>` 渲染 LaTeX/表格/代码。 | `app/src/popoverPosition.ts`（新建）, [Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx), [styles.css](file:///home/bynshard/paperReader/app/src/styles.css) |
| **C06 桌面窗口质感 & 应用内确认弹窗** | G4 | [LibraryConfirmDialog.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/literature/components/LibraryConfirmDialog.tsx#L1-L88) + Zotero 7 桌面规范 | `BrowserWindow` 启用 `autoHideMenuBar: true` + `window-state.json` 宽高/位置/最大化持久化（校对显示器 `workArea`）；新建 `<ConfirmDialog>` + `useToast` **彻底消灭全库 14 处原生 `window.confirm / alert`**。 | [main.cjs](file:///home/bynshard/paperReader/app/electron/main.cjs), `app/src/ConfirmDialog.tsx`（新建）, App/Reader/Library 等 8 个前端文件 |
| **C07 文献库零溢出表 + 阅读进度 + 新手引导** | G5 | **Zotero 7**（三栏主从、sticky 操作列、进度条）+ **小绿鲸**（状态筛选胶囊、空库 3 步引导） | `search.rs` 返回 `last_read_page` / `total_pages` 并支持 `has_translation` 筛选；默认可见列压缩至 `<900px` 宽且 `操作` 列 `sticky right: 0`；引用量改为单行紧凑；卡片区和表头上方加快捷筛选胶囊；批操条缩为 4 主按钮 + `⋯ 更多`；空库显示 3 步引导卡。 | [search.rs](file:///home/bynshard/paperReader/core/src/search.rs), [PaperTable.tsx](file:///home/bynshard/paperReader/app/src/PaperTable.tsx), [PaperMenu.tsx](file:///home/bynshard/paperReader/app/src/PaperMenu.tsx), [Library.tsx](file:///home/bynshard/paperReader/app/src/Library.tsx) |
| **C08 AI 侧栏深度打磨 & 译文导出** | G2, G3, G6 | [assistantSidebarChat.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/assistantSidebarChat.tsx#L652,L875-L905,L1039,L1627) + [AgentWorkspaceMessages.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/agent/AgentWorkspaceMessages.tsx#L223-L280) + **小绿鲸** | 导读可折叠；聊天区 `isNearScrollBottom` 智能粘底滚动；`<ThinkingBlock>` 折叠思考过程（流式输出 `chats.reasoning`）；回答正文 `[1]` 与 `[p.X]` 变可点按钮直接跳页/高亮框；底部输入区显示当前模型与本轮「深度思考」开关；加双栏同步锁开关；加译文 PDF 导出 & 定位；任务错误人话分类器 + 标签页进度徽章。 | [Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx), [MarkdownAnswer.tsx](file:///home/bynshard/paperReader/app/src/MarkdownAnswer.tsx), [App.tsx](file:///home/bynshard/paperReader/app/src/App.tsx), [TaskCenter.tsx](file:///home/bynshard/paperReader/app/src/TaskCenter.tsx), `app/src/errorHumanizer.ts`（新建） |
| **C09 三主题 + PDF 夜间反色 + PDF 工具箱** | G7 | [useThemeStore.ts](file:///home/bynshard/paperReader/work/PaperQuay/src/stores/useThemeStore.ts#L1-L98) + [index.css](file:///home/bynshard/paperReader/work/PaperQuay/src/app/index.css#L5-L140) + **Zotero 7 / Sioyek** | 浅色 / 护眼暖纸 Sepia / 深色 Dark + 跟随系统，外加 Zotero 7 同款 `PDF 夜间反色` 滤镜；`PdfPane` 加 90° 旋转（`R`）、抓手拖曳工具（`H` / 空格按住）、禅模式全屏（`F`）、`?` 快捷键速查弹窗。 | `app/src/theme.ts`（新建）, [styles.css](file:///home/bynshard/paperReader/app/src/styles.css), [PdfPane.tsx](file:///home/bynshard/paperReader/app/src/PdfPane.tsx), [Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx), `app/src/ShortcutsModal.tsx`（新建） |
| **C10 批注升级 + 标准 PDF 导出 + 多模型预设** | G8 | **Zotero 7 / Better Notes**（高亮/下划线/删除线、一键入精读笔记）+ [PdfViewer.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/pdf/PdfViewer.tsx#L1439-L1503)（导出保护流程）+ **Moonlight 原生 `lopdf`** + [ModelPresetPicker.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/components/ModelPresetPicker.tsx) + [readerPreferencesModelsSection.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerPreferencesModelsSection.tsx#L1-L250) | Schema v9 加 `annotations.style`；Rust `pdf_export.rs` 用已有 `lopdf = "0.34"` 把高亮/下划线/删除线及 UTF-16BE 中文评论写入标准 `/Annots` 另存新 PDF；批注条加「插入精读笔记」生成带 `[p.X](#p-X)` 的引文；扩展多模型预设表与 `translation_preset_id` / `qa_preset_id` 角色绑定，同时保留 1-Key DeepSeek 极简首屏。 | `core/src/pdf_export.rs`（新建）, [library.rs](file:///home/bynshard/paperReader/core/src/library.rs), [PdfPane.tsx](file:///home/bynshard/paperReader/app/src/PdfPane.tsx), [ReaderNav.tsx](file:///home/bynshard/paperReader/app/src/ReaderNav.tsx), `app/src/ModelPresetPicker.tsx`（新建）, [TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx) |

---

## 2. 分批施工规范（Batch G1 – G8）

> 每个 Batch 都是按顺序串联的**独立可编译、独立可测**检查点：做完一个、跑绿测试/构建，**立刻自动推进下一个 Batch，直到 G1–G8 全部交付完成**，严格禁止跳项、顺序错乱或留下未接线的半成品。

---

### Package 1：P0 止血（立刻可用：DeepSeek 默认 + 思考分流 + 自动适配页宽 + 划词浮条可用）

---

#### Batch G1：Rust 网关 DeepSeek 方言 + 全链路思考模式路由 + BabelDOC 思考开关 + Schema v8

- **目标与范围**：
  1. 把写死在 Rust / Python 里的旧默认地址 `https://opencode.ai/zen/go/v1` 和旧模型 `qwen3.8-flash` 全面替换为 DeepSeek 官方最新推荐默认（`https://api.deepseek.com/v1` + `deepseek-flash`）。
  2. 为单端口本地网关建立**并发安全、逐请求粒度**的方言与思考模式路由（**翻译关闭思考以追求速度，问答开启思考以保证深度，全文翻译支持逐次传入 `thinking` 开关**）。
  3. 修复 `probe_url` 测试连接不关思考、以及 `chat_stream` 丢弃 `reasoning_content` 导致深度思考期前端看似假死的 Bug。
  4. Schema 升至 v8（`jobs.thinking` 与 `chats.reasoning`）并打通 `fetch_models` RPC。

- **抄谁与怎么抄（DeepSeek 2026 官方协议表）**：
  - 官方 Base URL：`https://api.deepseek.com/v1`（官方同时接受无 `/v1`，此处统一用 `/v1` 与 Moonlight 的 [normalize_upstream](file:///home/bynshard/paperReader/core/src/engine.rs#L537-L562) 对齐）。
  - 当前官方主力模型（旧 `deepseek-chat` / `deepseek-reasoner` 已退役，但界面保持可编辑以兼容中转站别名）：
    - 默认模型：`deepseek-flash`（V4.1-Flash，快且便宜、1M 上下文、原生多模态识图，支持动态思考开关）。
    - 高阶可选：`deepseek-v4-pro`（深度推理/复杂推导，同样支持动态思考开关）。
  - 请求体差异：
    - DeepSeek 上游**默认会开启思考**；**关闭思考**必须显式注入 `"thinking": {"type": "disabled"}`。
    - **开启思考**必须显式注入 `"thinking": {"type": "enabled"}`，且**必须剥离 `temperature`、`presence_penalty`、`frequency_penalty` 字段**（部分严格兼容代理/官方推理模式带采样参数会直接 400）。
    - 流式 SSE 思考过程位于 `choices[0].delta.reasoning_content`，正文在 `choices[0].delta.content`；非流式位于 `choices[0].message.reasoning_content` 与 `content`。
  - **BabelDOC 已核实对接机制**（`.venv/lib/python3.11/site-packages/babeldoc/translator/translator.py#L247-L277`）：
    - BabelDOC 接收 `--openai-reasoning <val>` 时会发送 `extra_body["reasoning"] = {"effort": <val>}`，并且调用 `self.add_cache_impact_parameters("reasoning", self.reasoning)`（这意味着「关思考 ↔ 开思考」会自动使 BabelDOC 本地翻译缓存失效重翻，不会串缓存！）。
    - BabelDOC 仅提取 `response.choices[0].message.content.strip()`，不会把 `reasoning_content` 混入译文 PDF。
    - BabelDOC 开启 `--no-send-temperature` 可避免在思考模式下发送 `temperature: 0`。

- **逐文件精确改动**：
  1. [core/src/engine.rs](file:///home/bynshard/paperReader/core/src/engine.rs)
     - **新增枚举**：
       ```rust
       #[derive(Clone, Copy, Debug, PartialEq, Eq)]
       pub enum ApiDialect { DeepSeek, OpenAi }

       #[derive(Clone, Copy, Debug, PartialEq, Eq)]
       pub enum ThinkingMode { Disabled, Enabled, Auto }
       ```
       `resolve_dialect(preset: Option<&str>, upstream: &str) -> ApiDialect`：当 `preset == Some("deepseek")` 或 `Url::parse(upstream)` 的 host 为 `api.deepseek.com` 或以 `.deepseek.com` 结尾时判为 `ApiDialect::DeepSeek`，否则 `ApiDialect::OpenAi`。
     - **改写本地网关请求转换（`L200-L228`）**：
       - **禁止使用全局原子布尔控制思考开关**（否则后台全文翻译关思考 + 前台问答开思考同时并发时会串线）。
       - 读取请求头 `X-Moonlight-Thinking`（Rust `chat` / `chat_stream` / `probe_url` 发送 `"disabled" | "enabled" | "auto"`）；若无该头（例如 BabelDOC 请求），再从 JSON body 的 `reasoning.effort` 或 `reasoning_effort` 解析：`"none"` / `"minimal"` / `"disabled"` → `Disabled`；`"low" | "medium" | "high" | "enabled"` → `Enabled`；缺失 → `Auto`。
       - 当 `dialect == ApiDialect::DeepSeek`：
         - 移除 OpenAI 风格的 `reasoning` 与 `reasoning_effort` 字段（防止 DeepSeek 报未知字段 400）。
         - `ThinkingMode::Disabled` → `map.insert("thinking".into(), json!({"type": "disabled"}));`
         - `ThinkingMode::Enabled` → `map.insert("thinking".into(), json!({"type": "enabled"}));` 并 `map.remove("temperature"); map.remove("presence_penalty"); map.remove("frequency_penalty");`。
         - `ThinkingMode::Auto` → 不强插 `thinking`，保持兼容。
       - 当 `dialect == ApiDialect::OpenAi`（含中转站、OpenAI、Qwen 等）：
         - 保留原有 `routed`（`opencode.ai`）逻辑及 `reasoning -> reasoning_effort` 展平逻辑；非 `opencode.ai` 且为 `"none"` 时继续移除 `reasoning_effort`（保留 `L215` 保护）。
     - **扩展 `GatewayInner` 与 `Gateway`**：加入 `preset: String`（以及供 Batch G8 预留的 `chat_upstream`/`chat_model`/`chat_key`，可选字段）。新增 `resolve_chat_client` / header 透传 `X-Moonlight-Thinking`、`X-Moonlight-Role`（`"translate" | "chat"`）。
     - **修复 `chat`（`L444-L469`）与 `chat_stream`（`L476-L527`）**：
       - 签名增加 `thinking: ThinkingMode`。
       - 请求附加 `.header("x-moonlight-thinking", thinking.as_header())`。
       - `chat_stream` 返回结构体 `StreamOutput { pub answer: String, pub reasoning: String }`，回调改为 `on_delta: impl FnMut(&str /*answer*/, &str /*reasoning*/)`。解析 SSE chunk 时同时读取：
         - `chunk["choices"][0]["delta"]["reasoning_content"].as_str()`（累计到 `reasoning`）
         - `chunk["choices"][0]["delta"]["content"].as_str()`（累计到 `answer`）
         任一非空都触发 `on_delta(&answer, &reasoning)`。
       - 若首条正文尚未到来、仅在输出 `reasoning_content`，UI 立即收到思考流而非干等 15 秒！
     - **修复 `probe_url`（`L573-L625`）**：
       - 在请求 JSON 中（当 host 含 `deepseek.com` 时或通过本地网关/直连判断）显式带 `"thinking": {"type": "disabled"}`（直连探活未走本地网关！这点极关键：`probe_url` 是直接请求 `base_url/chat/completions` 的！），且将 `"max_tokens"` 从 `8` 提至 `16`，确保不因思考消耗额度或超时导致误报失败。
     - **新增 `fetch_models(base_url: &str, bearer: &str, timeout: Duration) -> Result<Vec<String>>`**：
       - 发 `GET {base_url}/models` + Bearer Token（不打印 Key），解析 JSON `data[].id` 排序去重返回；若 404/非标准响应则返回可读中文错误。
     - **更新 `run_translation`（`L1148-L1215`）**：
       - 入参增加 `thinking: bool`（默认 `false`）。
       - 当 `thinking == false`：传 `--openai-reasoning none --openai-term-extraction-reasoning none`。
       - 当 `thinking == true`：传 `--openai-reasoning medium --no-send-temperature`（同时保留 `--openai-term-extraction-reasoning none`，术语抽词没必要开慢思考！）。
  2. [core/src/ai.rs](file:///home/bynshard/paperReader/core/src/ai.rs)
     - `translate_text`（`L1637`）：调 `chat` 时**强制传 `ThinkingMode::Disabled`**（划词翻译与划词即译追求毫秒级首字）。
     - `explain_with`（`L1255`）：新增 `thinking: Option<bool>` 参数：
       - 若 `kind == "translate"` → **强制 `ThinkingMode::Disabled`**。
       - 否则解析 `thinking.unwrap_or_else(|| lib.chat_thinking())` → `true` 用 `ThinkingMode::Enabled`，`false` 用 `ThinkingMode::Disabled`。
       - 调 `chat_stream` 时发射事件保持原事件名 `ai_delta`（[L1303](file:///home/bynshard/paperReader/core/src/ai.rs#L1303)）：
         `lib.emit(json!({"event": "ai_delta", "request_id": stream.request_id, "answer": answer, "reasoning": reasoning}))`（向下兼容原有仅读 `answer` 的调用方）。
       - `save` 时把非空 `reasoning` 写入 `chats.reasoning`，`history_on`（`L1728`）一并查出 `reasoning` 字段。
     - `digest`、`claim_verify`（`L1631` 等）、`synthesis::matrix`、`agent_plan::organize_plan`：支持读取 `lib.chat_thinking()`（其中 `claim_verify`、`digest` 允许通过网关开启思考，确保复杂论文推理准确）。
  3. [core/src/library.rs](file:///home/bynshard/paperReader/core/src/library.rs)
     - `SCHEMA_VERSION`（`L100`）：`7 -> 8`。在 `apply_migrations` 中为 `jobs` 表 `ensure_column(..., "thinking", "INTEGER NOT NULL DEFAULT 0")`，为 `chats` 表 `ensure_column(..., "reasoning", "TEXT NOT NULL DEFAULT ''")`。
     - `GatewayConfig`（`L167`）：新增 `pub preset: String`（默认 `"deepseek"`）、`pub chat_thinking: bool`（默认 `true`）。新增 `chat_thinking(&self) -> bool` 与 `set_chat_thinking(&self, enabled: bool)` 方法。
     - 默认值替换（`L1730-L1731`、`L1833-L1837`）：将 `"https://opencode.ai/zen/go/v1"` 改为 `"https://api.deepseek.com/v1"`，将 `"qwen3.8-flash"` 改为 `"deepseek-flash"`。
     - 更新 `translation_tx`（`L180, L521`）、`start_translate`（`L1548` 前后）、`list_jobs`（`L1600`）：支持持久化并透传 `thinking: bool`（默认 `false`），任务中心重试也能记住原任务是否开启了深度思考！
  4. [core/src/main.rs](file:///home/bynshard/paperReader/core/src/main.rs)
     - `executor_for`（`L352`）：加入 `"fetch_models" => Some(Executor::Network)`。
     - `dispatch`：
       - `"start_translate"`（`L580`）：解析 `params.get("thinking").and_then(Value::as_bool).unwrap_or(false)` 传给 `lib.start_translate`。
       - `"explain"`（`L685`）：解析 `params.get("thinking").and_then(Value::as_bool)` 传给 `ai::explain_with`；返回值保留 `answer` / `sources` / `warnings` 并附带 `"reasoning": out.reasoning`。
       - `"ai_save"`（`L640`）：可选保存 `reasoning`。
       - 新增 `"set_chat_thinking"` 与 `"fetch_models"` RPC。`allowed_lan_method`（`L64`）保持安全白名单：可允许平板在问答时传递 `explain` 的 `thinking` 布尔值，但**禁止**平板调用 `fetch_models` 探测外部地址（凭据隔离原则）。
  5. [moonlight/engine.py](file:///home/bynshard/paperReader/moonlight/engine.py#L30-L31) & [moonlight/gateway.py](file:///home/bynshard/paperReader/moonlight/gateway.py#L21,L97-L117,L266)
     - 与 Rust 保持同等默认值：`DEFAULT_MODEL = "deepseek-flash"`、`DEFAULT_UPSTREAM = "https://api.deepseek.com/v1"`；Python `gateway.py` 同样增加 `deepseek.com` 思考字段转换以保持兼容。

- **避坑点**：
  - `moonlight-pdf://` 协议、旧测试中 `recording_upstream` 记录 body 的单元测试（如 [main.rs#L744](file:///home/bynshard/paperReader/core/src/main.rs#L744)）用的是 `http://127.0.0.1:<port>/v1`，它会被判为 `ApiDialect::OpenAi`，不会破坏已有单测！请新增专门测试 `preset: "deepseek"` 与 `X-Moonlight-Thinking` 的 Rust 单元测试。
  - `library.rs` 末尾有多个检查 `SCHEMA_VERSION` 的迁移测试，新增 v7 → v8 测试用例以验证老库无损升级。

- **验收与测试命令**：
  ```bash
  cargo test --manifest-path /home/bynshard/paperReader/core/Cargo.toml
  ```
  必须全部通过且无警告性绕过；另跑一次真实 mock upstream 测试，断言：`translate` 发给 DeepSeek 方言网关带 `"thinking":{"type":"disabled"}`；`ask` 发给网关带 `"thinking":{"type":"enabled"}` 且不含 `temperature`；`start_translate(..., thinking=true)` 给 fake babeldoc CLI 传入 `--openai-reasoning medium --no-send-temperature`。

---

#### Batch G2：Electron DeepSeek 默认预设 + 实时 `app:info` + 设置页重构 + 译文导出/定位 IPC

- **目标与范围**：
  1. Electron 首次安装开箱即预填 DeepSeek（Base URL `https://api.deepseek.com/v1`、模型 `deepseek-flash`），用户只需填 1 个 API Key 就能全功能运行。
  2. 修复 [main.cjs#L433-L439](file:///home/bynshard/paperReader/app/electron/main.cjs#L433-L439) `app:info` 读取启动时 `process.env` 导致改完设置后摘要仍显示旧模型/未配置的 Bug。
  3. 重构 [SettingsModal.tsx](file:///home/bynshard/paperReader/app/src/SettingsModal.tsx) 与 [TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx)：把配置体验做到跟现代客户端一致，同时清清楚楚展示 DeepSeek「翻译关思考 / 问答开思考」策略，并加上 `/v1/models` 模型拉取。
  4. 新增「导出译文 PDF」与「在文件管理器中定位版本文件」桌面 IPC 及客户端降级。

- **抄谁与怎么抄**：
  - 配置结构与校验边界抄 [translation-settings.cjs](file:///home/bynshard/paperReader/app/electron/translation-settings.cjs) 原有安全模型（Key 不出主进程 + `safeStorage` 原子写入），扩展支持 `provider_preset`（`"deepseek" | "openai" | "custom"`）和 `chat_thinking`（`boolean`，默认 `true`）。
  - 设置首页「1-Key 快速接入 + 预设切换 + 思考开关提示」对标现代 AI 学术工具与 DeepSeek 官方推荐模型选择交互。

- **逐文件精确改动**：
  1. [app/electron/translation-settings.cjs](file:///home/bynshard/paperReader/app/electron/translation-settings.cjs)
     - 扩展 `TRANSLATION_SETTINGS_ACTIONS = ['status', 'save', 'test', 'checkBabeldoc', 'fetchModels']`。
     - 初始默认值（`L12`）：
       ```js
       const DEFAULT_SETTINGS = {
         provider_preset: 'deepseek', // 'deepseek' | 'openai' | 'custom'
         base_url: env.MOONLIGHT_UPSTREAM || 'https://api.deepseek.com/v1',
         model: env.MOONLIGHT_MODEL || 'deepseek-flash',
         api_key: env.MOONLIGHT_UPSTREAM_KEY || '',
         babeldoc: env.MOONLIGHT_BABELDOC_BIN || '',
         qps: Number(env.MOONLIGHT_QPS) || 6,
         chat_thinking: true,
       };
       ```
     - **向后兼容加载（`L70-L81`）**：读取老版本加密 JSON 时，老文件没有 `provider_preset` 和 `chat_thinking`：
       - 若老文件无 `provider_preset`：若 `parsed.base_url.includes('deepseek.com')` 则补 `"deepseek"`，否则补 `"custom"`（**绝不篡改老用户原有的 `base_url` 和 `model`！**）。
       - 若无 `chat_thinking`：默认补 `true`。
       - 若老文件有 `base_url === ''` 且无 Key：仍可保留为空或视为未配置，但前端新建/首次打开设置页按 `deepseek` 预填。
     - `applyHotReload`（`L22-L37`）：传入 `provider_preset: next.provider_preset`、`chat_thinking: next.chat_thinking`。
     - `fetchModels(input)`：主进程填入草稿或已存 Key 后调用 `call('fetch_models', { base_url, api_key }, 15_000)`，Key 绝不进错误堆栈。
     - **`save(input)` 留空 Key 兼容（`L88`）**：当 `base_url === current.base_url` 且 `input.api_key` 为空时保留原 `current.api_key`（保持原有测试 `empty key retains only the same endpoint` 继续通过）。
  2. [app/electron/main.cjs](file:///home/bynshard/paperReader/app/electron/main.cjs)
     - 修复 `app:info`（`L433-L439`）：改为从 `translationSettings.summary()` 读取实时 `model` 和 `credentialConfigured: summary.key_configured`（仅在尚未加载设置时回退 `process.env`），并增加 `providerPreset` 与 `chatThinking`。
     - 更新 `reload_gateway` / 启动环境注入时把 `chat_thinking` 同步给 sidecar（`callSidecar('set_chat_thinking', { enabled })`）以及在 [ai-service.cjs](file:///home/bynshard/paperReader/app/electron/ai-service.cjs) 的 `run` 透传 `thinking` 参数和 `reasoning` delta 节流（`ai_delta` 中别把 `reasoning` 字段丢掉！）。
     - 新增 IPC：
       - `pdf:export`：`({ paperId, kind, versionId, defaultName })` → `callSidecar('version_path', { version_id })` → 若无 `version_id` 先调 `paper_pdf` 获取主译文 `version_id` → `dialog.showSaveDialog(win, ...)` → `fs.promises.copyFile(src, dest)` → 返回 `{ saved: true, path: dest }`（不改动库内原文/译文）。
       - `pdf:reveal`：`({ paperId, kind, versionId })` → 拿 `version_path` → `shell.showItemInFolder(path.resolve(info.path))` → 返回 `{ ok: true }`。
  3. [app/electron/preload.cjs](file:///home/bynshard/paperReader/app/electron/preload.cjs)、[app/src/types.ts](file:///home/bynshard/paperReader/app/src/types.ts)、[app/src/api.ts](file:///home/bynshard/paperReader/app/src/api.ts)
     - 暴露 `exportPdf`、`revealVersion`。
     - 在 [createHttpBridge](file:///home/bynshard/paperReader/app/src/api.ts#L79-L192)（LAN/PWA 模式）为 `exportPdf` 实现通过 `/api/pdf/<version_id>?token=...` 触发浏览器下载的降级，`revealVersion` 返回友好报错或禁用标志；`startTranslate(id, pages?, versionId?, thinking?)`、`quickExplain` / `aiRun` 增加 `thinking?: boolean`；`ChatMessage`（`api.ts#L202`）增加 `reasoning?: string`。
  4. [app/src/SettingsModal.tsx](file:///home/bynshard/paperReader/app/src/SettingsModal.tsx)、[app/src/TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx)、[app/src/AiSettings.tsx](file:///home/bynshard/paperReader/app/src/AiSettings.tsx)
     - 将设置栏第二个 tab 文案从「翻译引擎」升级为「**模型与 API（DeepSeek）**」（内部保留 `TabKey = "translation"` 兼容 `openSettings("translation")` 调用）。
     - 在 [TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx) 顶部加入 3 个分段服务商胶囊按钮：
       - `DeepSeek 官方（推荐）`：点击自动填入 `https://api.deepseek.com/v1` 和默认模型 `deepseek-flash`，Key 输入框下方带超链接说明「在 platform.deepseek.com 获取 API Key；`deepseek-flash` 自带多模态识图且翻译速度最快」。
       - `OpenAI 兼容接口`：切换到 `https://api.openai.com/v1`（可改）。
       - `自定义中转 / 本地模型`：保留或清空让用户填 Ollama / vLLM / 第三方代理。
     - 模型 ID 控件改为 **Input + `<datalist>` +「拉取模型列表」按钮**：内置推荐项 `deepseek-flash`、`deepseek-v4-pro`、`gpt-4.1-mini`、`qwen3-max`，也可自由输入任意模型 ID，保留原有 `aria-label="翻译模型 ID"` 兼容测试。
     - 在「保存配置」下方增加清晰的 **「思考模式路由策略」** 卡片：
       - `翻译场景（划词翻译 / 划词即译）`：固定徽章 **默认关闭思考（极速响应）**；
       - `全文翻译（BabelDOC）`：固定提示 **默认关闭思考，可在阅读器「翻译 ▾」下拉菜单中按次开启**；
       - `论文问答 / 图表解读`：勾选开关 **开启深度思考（推荐，逻辑与公式推导更准）**（绑定 `chat_thinking`）。
     - 在 [AiSettings.tsx](file:///home/bynshard/paperReader/app/src/AiSettings.tsx) 当 `provider === "api"` 时同步展示当前预设与推荐的问答模型（可填 `deepseek-v4-pro` 或留空复用主模型）。
     - 修复保存后回调 `SettingsModal` 的 `onChanged()`，让「通用与论文库」页签即时刷新模型与凭据状态。

- **避坑点**：
  - [app/tests/TranslationSettings.test.tsx](file:///home/bynshard/paperReader/app/tests/TranslationSettings.test.tsx) 与 [app/tests/translation-settings.test.cjs](file:///home/bynshard/paperReader/app/tests/translation-settings.test.cjs) 对输入 `aria-label`（`翻译 API 地址`、`翻译 API Key`、`翻译模型 ID`、`保存翻译配置`）及 `TRANSLATION_SETTINGS_ACTIONS` 有强断言，务必同步更新 `.test.cjs` 里的默认参数结构与新增测试（测试空旧配置回退 `deepseek` 预设 + 老第三方 URL 保持 `custom`）。
  - 检查 [app/electron/ai-service.cjs#L16](file:///home/bynshard/paperReader/app/electron/ai-service.cjs#L16) 节流转发 `ai_delta`：若前端与 Rust 走 sidecar 直接广播，`ai-service.cjs` 仅在 Codex 路径触发 `ai_delta`，API 路径由 Rust 广播，但 `run`（`L74`）透传请求字段给 sidecar 时**不能过滤掉 `thinking`**！

- **验收与测试命令**：
  ```bash
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

#### Batch G3：阅读器顶栏 3 区瘦身 + 默认自动适配页宽 + 锚定翻译菜单（含思考开关）+ 划词交互重做

- **目标与范围**：
  1. 打开任何论文，**默认即自动适配当前窗口宽度（双栏不出现横向滚动条）**，并在工具栏放一颗醒目、有文字、有激活态的「**适配页宽**」按钮。
  2. 把目前 18 个平铺折行的拥挤顶栏，重排为类似 `PaperQuay` 的**左 / 中 / 右 3 区单行顶栏**。
  3. 修复翻译菜单写死在屏幕右上角的 Bug，并在菜单顶部加入本次翻译「**开启深度思考**」复选框，在有译文时增加「**导出译文 PDF** / **在文件夹中显示**」。
  4. 彻底治好划词体验：按钮显示中文标签、浮窗绝不遮挡选中正文、新增「**划词即译**」开关、速查结果支持 `<MarkdownAnswer>` 公式/表格排版。

- **抄谁与怎么抄**：
  - **顶栏 3 区收纳**：抄 [work/PaperQuay/src/features/reader/readerWorkspaceHeader.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerWorkspaceHeader.tsx#L52-L187) 与 [PdfViewerToolbar.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/pdf/PdfViewerToolbar.tsx#L235-L275)。
  - **四向零遮挡浮窗算法**：一字不差移植 [work/PaperQuay/src/features/reader/readerSelectionQuickActions.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerSelectionQuickActions.tsx#L58-L127) 的 `resolveAnchorRectPopoverPosition`（右 → 左 → 下 → 上候选，按重叠面积 `overlapArea` 升序、边界裁切距离 `clampDistance` 升序选优）。
  - **划词即译去重**：抄 [work/PaperQuay/src/features/reader/DocumentReaderTab.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/DocumentReaderTab.tsx#L358,L3657-L3673) 的 `autoTranslatedSelectionKeyRef` 机制，同一选区不重复发请求。

- **逐文件精确改动**：
  1. `app/src/popoverPosition.ts`（新建）+ `app/tests/popoverPosition.test.ts`（新建）
     - 提取 `resolveAnchorRectPopoverPosition({ anchorRect, panelWidth, panelHeight, viewportWidth, viewportHeight, boundsTop })` 纯函数及 `getRectOverlapArea`，方便 `FloatingLayer` / `Reader` 复用并做 Vitest 边界单元测试（上边缘、下边缘、右侧靠窗）。
     - 如 `FloatingLayer` 接受可选 `anchorRect?: { left: number; top: number; width: number; height: number }`，当传入 `anchorRect` 时改用四向零遮挡计算替代粗暴 `y + 18`。
  2. [app/src/PdfPane.tsx](file:///home/bynshard/paperReader/app/src/PdfPane.tsx)
     - `Selection` 类型（`L13-L20`）增加 `anchorRect?: { left: number; top: number; width: number; height: number }`（取 `range.getBoundingClientRect()` 或框选矩形 viewport `DOMRect`），保留 `anchor?: { x: number; y: number }` 兼容旧测试。
     - `PdfPane` 的 `fit(mode)`（`L914`）在容器隐藏/未排版完成 (`clientWidth < 120`) 时返回 `0` 而非错误缩放；同时确保算宽度时减去滚动条安全边距（约 `24px`），防止适配后刚好擦边出现 4px 横向滚动条。
  3. [app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx) & [app/src/styles.css](file:///home/bynshard/paperReader/app/src/styles.css)
     - **默认自动适配页宽（`L211, L228-L230`）**：
       - 把初始 `zoomMode` 默认值从 `"custom"` 改为 `"fit-width"`（仅当 `localStorage.getItem("moonlight-reader-zoom-mode")` 明确保存了 `"custom"` 或 `"fit-page"` 时才用已存模式）。
       - 增加 `const [paneReadyTick, setPaneReadyTick] = useState(0);`，在 `registerSource` 和 `registerTranslated`（`L439-L445`）挂载新 `PaneApi` 时调用 `setPaneReadyTick((v) => v + 1)`。
       - 更新 `applyFit`（`L775-L787`）：当 `mode === "dual"` 且双栏都已挂载时，同时测量左栏 `sourceApi.current.fit(...)` 和右栏 `transApi.current.fit(...)`，取两者非零较小值 **`Math.min(srcFit, transFit)`**（保证拖窄任意一栏时两边都不横向溢出！）。
       - 将 `splitRatio` 与 `paneReadyTick` 加入 `applyFit` 的 `useEffect`（`L800`）依赖数组，且对 `.panes` 挂载 `ResizeObserver` 触发防抖 refit。
       - 将原本只放图标 `<MoveHorizontal size={15} />` 的按钮（`L1378`）升级为带清晰文案的胶囊按钮：
         ```tsx
         <button
           className={zoomMode === "fit-width" ? "btn tiny fit-width-btn on" : "btn tiny fit-width-btn"}
           aria-label="一键适应页宽"
           aria-pressed={zoomMode === "fit-width"}
           title="自动适配当前栏宽（快捷键 W）"
           onClick={() => setZoomMode("fit-width")}
         >
           <MoveHorizontal size={14} /><span>适配页宽</span>
         </button>
         ```
         并将 `适配页宽` 与 `- | 100% ▾ | +` 组成紧凑的 `.zoom-group`。
     - **顶栏 3 区重构（`L1330-L1388`）**：
       - **左区（导航与标题）**：`[图书馆目录按钮?]` + `返回` + `导航侧栏`（大纲/缩略图/图表）+ `标题（单行省略 + hover tooltip）` + `[版次选择（仅多版本时显示）]` + `状态警示胶囊（仅在需要 OCR / 正在解析 / 解析失败 时才渲染 DocumentParsing，正常已索引 PDF 不在顶栏显示“已索引 12/12”）`。
       - **中区（视图与缩放核心，绝不挤压换行）**：`原文 | 对照 | 译文` 分段控制器 + `页码 i/N` + `.zoom-group（- | 缩放% | + | 适配页宽）`。
       - **右区（效率与 AI 动作）**：`划词即译` 快捷开关胶囊 + `翻译 ▾` 组合主按钮（`ref={translateBtnRef}`）+ `AI 侧栏` 开关 + `设置` 齿轮图标按钮（直接调 `onOpenSettings("translation")`）+ `⋯ 更多工具` 下拉（收纳：`文内查找 Ctrl+F`、`阅读回溯 Alt+←/→`、`自动裁白边`、`框选工具`、`强制 OCR 当前页`、`编辑资料`、`导出译文 PDF`）。
     - **锚定翻译菜单 + 思考勾选（`L1737-L1754`）**：
       - 菜单弹出位置不再写死 `x={window.innerWidth - 60} y={64}`，改为读取 `translateBtnRef.current?.getBoundingClientRect()` 对齐按钮右缘下方。
       - 菜单内最上方加一行分隔清晰的开关区：
         ```tsx
         <label className="menu-toggle-row" title="开启后翻译公式/复杂长句推理更深，但耗时约增加 3~5 倍；默认关闭最快">
           <input type="checkbox" checked={translateThinking} onChange={(e) => setTranslateThinking(e.target.checked)} />
           <span>深度思考模式（更准但较慢）</span>
         </label>
         ```
       - `startTranslate(pages)` 调用 `api.startTranslate(paper.id, pages, source?.versionId, translateThinking)`。
       - 若已存在 `translated?.versionId`，在「翻译全文」下方加分隔线及两项：`导出译文 PDF`（调用 `api.exportPdf(...)`）、`在文件夹中显示译文`（调用 `api.revealVersion(...)`）。
     - **划词浮条 + 划词即译 + Markdown 气泡（`L1474-L1543`）**：
       - 选区工具栏（`L1487-L1500`）主按钮去掉 `sr-only`，统一展示小图标 + 短文案（`批注`、`翻译`、`解释`、`核查`、`引用`、`复制`）；框选图标区展示 `图表`、`公式→LaTeX`、`表格→MD`。
       - 增加 `autoTranslateSelection` 状态（持久化 `moonlight-auto-translate-selection`），开启后当非 `area` 文本选区出现且选区长度在 `2~1800` 字符之间时，结合 `autoTranslatedSelectionKeyRef` 自动弹出快速翻译浮窗（**强制走 `ThinkingMode::Disabled` 快速通路**）。
       - `quickResult`（`L1513-L1543`）使用 `resolveAnchorRectPopoverPosition` 定位在选区旁**零遮挡区域**；正文 `L1534` 把 `<p className="quick-answer-text">{quickResult.answer}</p>` 替换为：
         `<MarkdownAnswer text={quickResult.answer + (quickResult.loading ? " ▍" : "")} onPageRef={(p) => jumpTo(p, 0)} />`（让 `公式转 LaTeX` 和 `表格抽 Markdown` 真正渲染成 KaTeX 公式和表格！）。

- **避坑点**：
  - [app/tests/Reader.test.tsx](file:///home/bynshard/paperReader/app/tests/Reader.test.tsx) 里的既有测试会用 `getByTitle(/就地翻译选段/)`、`getByTitle('AI 就地解释选段')`、`getByLabelText('翻译选项')`、`getByRole('button', { name: '一键适应页宽' })`、`getByLabelText('框选模式')` 等选择器：
    - 若把 `框选` 折叠进 `⋯ 更多` 菜单，或在单栏下默认自动适配页宽，**必须确保**：保留无障碍 `aria-label` 与 `title` 不丢；在测试需要触发 `fit-width` 按钮时默认已是 `fit-width`（`aria-pressed="true"`），点击一次如果测缩放，需核对 `Reader.test.tsx#L165-L170` 与 `#L203-L220`，把 `框选` 或保留快捷按钮或更新测试先点开更多，**推荐在非窄屏保留高频「框选」小图标/胶囊或在桌面测试中同步更新断言并跑全过**！
  - `startTranslate` 参数加了第 4 参 `thinking`（默认 `false`），核对 `Reader.test.tsx#L151` 和 `#L192` 的 `toHaveBeenCalledWith('paper', ..., 'src', false)` 断言。

- **验收与测试命令**：
  ```bash
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

### Package 2：P1 桌面质感与核心工作流（消灭网页感 + 桌面临界打磨）

---

#### Batch G4：Electron 桌面窗体记忆与菜单收起 + 消灭全部 14 处原生 `confirm/alert`

- **目标与范围**：
  1. 解决 Electron 在 Windows/Linux 上方固定挂一行老式菜单条的廉价感，增加窗口尺寸/位置/最大化状态跨重启持久化。
  2. 把散落在 8 个前端文件里的 **14 处阻塞主线程的原生 `window.confirm` / `window.alert`** 全部替换为设计统一的应用内弹窗与 Toast。

- **抄谁与怎么抄**：
  - 确认对话框样式与交互完整抄自 [work/PaperQuay/src/features/literature/components/LibraryConfirmDialog.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/literature/components/LibraryConfirmDialog.tsx#L1-L88)（警示角标 + 标题 + 详细说明 + Esc 关闭 + 危险操作红色按钮 `danger` + 防误触关闭状态）。

- **逐文件精确改动**：
  1. [app/electron/main.cjs](file:///home/bynshard/paperReader/app/electron/main.cjs#L181-L205)
     - 读写 `path.join(app.getPath("userData"), "window-state.json")`：保存 `{ x, y, width, height, isMaximized }`（`resize` / `move` 事件防抖 300ms 写入，`close` 时立刻写一次）。
     - 启动时用 `screen.getAllDisplays()` 校验已存 `bounds` 至少与某块屏幕的 `workArea` 相交（防止外接显示器拔掉后窗口跑到屏幕外找不到！）；无有效记录时按主屏 `workArea` 88% 计算默认宽高（上限 `1600x980`，下限 `1100x700`）。若上次是 `isMaximized` 则启动后调用 `win.maximize()`。
     - `BrowserWindow` 选项增加 `autoHideMenuBar: true`（Windows/Linux 默认隐藏顶部丑菜单条，按 `Alt` 仍可唤出中文菜单 [app-menu.cjs](file:///home/bynshard/paperReader/app/electron/app-menu.cjs)；macOS 仍走系统顶部栏不受影响）。
  2. `app/src/ConfirmDialog.tsx`（新建）+ `app/tests/ConfirmDialog.test.tsx`（新建）
     - 提供声明式 `<ConfirmDialog open title description confirmLabel cancelLabel danger busy onConfirm onCancel />` 以及命令式 Hook `useConfirm()` + `<ConfirmProvider>`（让 `const ok = await confirm({ title, description, confirmLabel, danger })` 可一键异步替代原生 `confirm(...)`）。
     - 样式放在 [styles.css](file:///home/bynshard/paperReader/app/src/styles.css)：遮罩淡入、居中卡片、危险操作红色主按钮、聚焦自动落到安全按钮（`danger` 时默认聚焦「取消」，非危险操作支持 `Enter` 确认、`Esc` 取消）。
  3. **14 处原生弹窗全量清零清单**（逐行核实）：
     - [app/src/App.tsx](file:///home/bynshard/paperReader/app/src/App.tsx)：`L321`、`L326`、`L331`、`L354` → `await confirm(...)`（批量永久删除、清空回收站、批量整篇翻译、单篇永久删除，前三者危险操作传 `danger: true`）。
     - [app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx#L398)：清空对话记录 → `await confirm({ title: "清空 AI 对话记录", ..., danger: true })`。
     - [app/src/FolderTree.tsx](file:///home/bynshard/paperReader/app/src/FolderTree.tsx)：`L23` `window.alert` → 回调 `onError` / Toast，`L52` `window.confirm` → `await confirm(...)`。
     - [app/src/FolderManager.tsx](file:///home/bynshard/paperReader/app/src/FolderManager.tsx)：`L43`、`L52` → `await confirm(...)`。
     - [app/src/TaxonomyList.tsx](file:///home/bynshard/paperReader/app/src/TaxonomyList.tsx)：`L21` `window.alert` → Toast/内联错误，`L62` `window.confirm` → `await confirm(...)`。
     - [app/src/TagManager.tsx](file:///home/bynshard/paperReader/app/src/TagManager.tsx#L41)：→ `await confirm(...)`。
     - [app/src/PaperTable.tsx](file:///home/bynshard/paperReader/app/src/PaperTable.tsx#L183)：（原批操或删改确认）→ `await confirm(...)`（若父组件不传回调则渲染自身内置确认状态）。
     - [app/src/DuplicateFinder.tsx](file:///home/bynshard/paperReader/app/src/DuplicateFinder.tsx#L86)：合并重复论文确认 → `await confirm(...)`。

- **避坑点**：
  - 单元测试渲染单组件（例如只测 `<Reader>` 或 `<DuplicateFinder>` 时外面没包 `<ConfirmProvider>`）：设计 `useConfirm()` 在未挂载 Provider 时安全挂载组件局部或 portal fallback，**绝不要回退调 `window.confirm` 或在单测里抛错**！

- **验收与测试命令**：
  ```bash
  grep -rnE "window\.(confirm|alert|prompt)|\b(confirm|alert)\(" /home/bynshard/paperReader/app/src/
  # 上述命令必须返回空（0 条匹配，注释除外）！
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

#### Batch G5：文献库零溢出响应式表格 + 阅读进度列 + 快捷筛选 + 右键菜单 + 新手引导空态

- **目标与范围**：
  1. 解决打开「文献概览」面板或较窄窗口下 [PaperTable.tsx](file:///home/bynshard/paperReader/app/src/PaperTable.tsx) 列宽合计 `1292px` 导致最右侧「操作」列被裁切、横向滚动条丑陋的问题。
  2. 把数据库 Schema v3 早已存好的 `last_read_page` 利用起来，在列表里直接显示阅读进度（例如 `在读 p.12/24` + 细进度条）。
  3. 对标 Zotero 7 / 小绿鲸，补全快速筛选胶囊、收敛 11 按钮批量条、完善右键菜单（直接发起翻译 / 导出译文 / 打开文件位置）以及空库 3 步引导。

- **抄谁与怎么抄**：
  - **Zotero 7**：右固定「操作」列（`position: sticky; right: 0`）、列表默认聚焦核心列、隐藏不常用列给 `Inspector` 面板看。
  - **小绿鲸**：顶栏下方一排一键状态/译文筛选胶囊（`全部 / 未读 / 在读 / 已读 / 已有译文 / 星标`）+ 空库 3 步开机引导卡。

- **逐文件精确改动**：
  1. [core/src/search.rs](file:///home/bynshard/paperReader/core/src/search.rs#L301-L355)
     - 在 `list_page` 过滤区（`L308-L317`）新增布尔筛选：`if p["has_translation"].as_bool().unwrap_or(false) { filters.push("EXISTS(SELECT 1 FROM versions v WHERE v.paper_id=p.id AND v.kind='translated')".into()); }`。
     - 在列表 `SELECT`（`L342`）追加两列：
       - `p.last_read_page`
       - `(SELECT v.pages FROM versions v WHERE v.paper_id=p.id AND v.kind='source' ORDER BY v.created_at,v.id LIMIT 1) AS total_pages`
     - 将 `"last_read_page"` 与 `"total_pages"` 写入每行 `item` JSON（`L346-L355`）。（`list_page` 只查这 ≤200 行，标量子查询命中 `idx_versions_kind`，几乎零开销）。
     - 在 `core/src/search.rs` tests 增加单元测试覆盖 `has_translation` 筛选与 `last_read_page`/`total_pages` 返回。
  2. [app/src/types.ts](file:///home/bynshard/paperReader/app/src/types.ts#L63-L73) & [app/src/api.ts](file:///home/bynshard/paperReader/app/src/api.ts)
     - `PaperSummary` 增加 `last_read_page?: number | null; total_pages?: number | null;`。
     - `PaperPageOptions` 增加 `has_translation?: boolean;`。
  3. [app/src/PaperTable.tsx](file:///home/bynshard/paperReader/app/src/PaperTable.tsx#L84-L136) & [app/src/styles.css](file:///home/bynshard/paperReader/app/src/styles.css)
     - 重排默认列宽与默认可见性，使默认总最小宽控制在 `820px` 以内，打开 `Inspector`（~320px）后在 `1440px` 窗口也**零横向截断**：
       - `select`（选框+星标）：`58px`
       - `title`：自适应主力列 `size: 320, minSize: 220`（内部把「`译` 徽章」和前 2 个分类/标签轻量化附在副标题行，不必单开 320px 给目录和速记列）
       - `authors` / `year`：年份 `58px`，作者随副标题展示（或在独立紧凑列 `130px` 超长省略）
       - `status`（阅读状态 + 进度）：`96px`，当 `last_read_page != null && total_pages` 时显示 `在读 p.${last_read_page + 1}/${total_pages}` 与一条 `3px` 高迷你进度条
       - `citations`（引用量）：`84px`，单行显示数字或 `—`，来源放入 `title` tooltip，「刷新」图标仅在 `row:hover` 或无缓存时半透明显现，去掉 `L113` 三行堆叠！
       - `actions`：`88px`，样式设为 `position: sticky; right: 0; background: var(--bg-panel); box-shadow: -8px 0 12px -8px rgba(0,0,0,0.08)`，任何宽度下**操作按钮永不失踪**！
     - `venue` / `short_note` / `categories` / `tags` 列默认隐藏于「列显示」开关（可在表头视图切换成「研究概览 / 完整表格」随时打开，也可在右侧 `Inspector` 一眼看全）。
  4. [app/src/PaperMenu.tsx](file:///home/bynshard/paperReader/app/src/PaperMenu.tsx) & [app/src/App.tsx](file:///home/bynshard/paperReader/app/src/App.tsx)
     - 右键菜单增加：`翻译全文（快速）`（调 `api.startTranslate(paper.id)`）、（仅当 `paper.has_translation`）`导出译文 PDF`、`打开文件位置`（先查主要 PDF `version_id` 再 `api.revealVersion`）。
  5. [app/src/Library.tsx](file:///home/bynshard/paperReader/app/src/Library.tsx)
     - 在搜索框下方增加快捷筛选胶囊条（`全部` / `未读` / `在读` / `已读` / `已有译文` / `星标`），状态联动 `App.tsx` 查询参数（包括支持 `has_translation`）。
     - 收敛 `L357-L384` 的 11 按钮批量操作浮条：仅保留 4 个高频主动作（`批量翻译`、`归类 / 标签`、`标记状态 ▾`、`移到回收站`）+ 1 个 `⋯ 更多` 上拉菜单（收纳 `跨论文提问`、`对比矩阵`、`整理 Agent`、`更新引用`、`导出 BibTeX / RIS`）。
     - 当 `total === 0` 且当前无搜索过滤且不在回收站时，渲染 **Zotero/小绿鲸风格 3 步新手引导空态卡**：
       1. Step 1：`配置 DeepSeek API Key`（实时根据 `appInfo.credentialConfigured` 显示绿勾「已完成」或蓝色「立即配置」按钮，点开直接进 `Settings("translation")`）。
       2. Step 2：`导入第一篇论文`（三大按钮：拖入或选 PDF / 粘贴 DOI 或 arXiv / 从 Zotero 迁移）。
       3. Step 3：`体验原位翻译与 AI 伴读`（简短图文/能力预告，点击可看快捷键或导入示例）。

- **避坑点**：
  - `last_read_page` 在数据库里是 **0-based**（见 [api.ts#L258](file:///home/bynshard/paperReader/app/src/api.ts#L258) 注释），列表渲染显示给用户时务必 `+ 1`（`p.${page + 1}/${total}`），且限制在 `1..total_pages` 区间。
  - 注意检查已有 [Library.test.tsx](file:///home/bynshard/paperReader/app/tests/Library.test.tsx) / [App.test.tsx](file:///home/bynshard/paperReader/app/tests/App.test.tsx) 对批操按钮文案与筛选的断言。

- **验收与测试命令**：
  ```bash
  cargo test --manifest-path /home/bynshard/paperReader/core/Cargo.toml search
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

#### Batch G6：AI 侧栏深度体验（自动滚底/可点引用/思考块/模型切换）+ 双栏同步锁 + 标签进度 + 错误人话化

- **目标与范围**：
  1. 把目前略显粗糙的 AI 侧栏打磨成接近 `PaperQuay` 的研究级伴读助手：导读可折叠、对话智能自动滚底、流式思考过程可折叠、回答里内联 `[1]` / `[p.X]` 直接点击跳原文、底部输入栏看清当前模型与思考开关。
  2. 为双栏阅读加入「**同步滚动锁**」按钮；为长期在后台跑的翻译任务加上标签页/列表实时进度条；把底层 BabelDOC / Python / HTTP 报错翻译成普通人看得懂的修复建议。

- **抄谁与怎么抄**：
  - **智能滚底**：一字不差抄 [assistantSidebarChat.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/assistantSidebarChat.tsx#L652,L875-L905) 的 `isNearScrollBottom(el, threshold=48)` + `shouldStickToBottomRef`（用户自己往上翻看历史记录时自动停滚并浮出 `↓ 回到底部` 按钮，新发消息或用户回到底部时恢复粘底！）。
  - **可折叠思考块 & 引用胶囊**：抄 [AgentWorkspaceMessages.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/agent/AgentWorkspaceMessages.tsx#L223-L248) 的 `<AssistantThinkingBlock>`（`<details>` + 旋转箭头 + 灰色左竖线思考块），流式阶段默认展开且带脉动 `思考中…` 提示，思考结束后允许折叠或保持轻量，回答结束后持久化到 `chats.reasoning`。
  - **底部控制栏**：参考 [ModelPresetPicker](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/assistantSidebarChat.tsx#L1039) 与 [ReasoningEffortPicker](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/assistantSidebarChat.tsx#L1627) 位置布局（本批先放模型标签胶囊 + 思考开关胶囊，Batch G8 无缝接入多模型快速下拉）。

- **逐文件精确改动**：
  1. [app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx) & [app/src/MarkdownAnswer.tsx](file:///home/bynshard/paperReader/app/src/MarkdownAnswer.tsx) & [app/src/styles.css](file:///home/bynshard/paperReader/app/src/styles.css)
     - **可折叠导读（`L1669-L1683`）**：给 `.paper-digest` 增加折叠开关（有历史问答时默认折叠成一行紧凑标题栏，可一键展开/收起，`L1676` 长导读区内部可滚不再死占 `46vh`）。
     - **流式思考块与实时增量（`L386-L390`, `L1706`, `L1759`）**：
       - `Live` 状态增加 `reasoning?: string`；监听 `ai_delta` 时同时更新 `answer` 和 `reasoning`。
       - 在 `Exchange` 中渲染 `<ThinkingBlock reasoning={message.reasoning} streaming={busy && !message.answer} />`：仅在有 `reasoning` 内容时出现；用户可随时点击折叠。
     - **内联 `[1]` 与 `[p.X]` 可点击（`L1784`）**：
       - 扩展 `MarkdownAnswer` props：`sources?: Source[]` 和 `onSourceRef?: (n: number) => void`。
       - 渲染文本前将文中单独出现的 `[p.12]` → `[p.12](#p-12)`，将匹配 `sources` 的 `[1]` / `[2]` → `[1](#src-1)`（**注意跳过代码块与 LaTeX 数学块内部，可用轻量非代码段落正则或自定义 remark/文本预处理**，并注意 [MarkdownAnswer.tsx#L9](file:///home/bynshard/paperReader/app/src/MarkdownAnswer.tsx#L9) `urlTransform={safeUrl}` 允许 `#` 开头链接）。
       - 点击 `#src-N` 时找到 `sources.find(s => s.n === N)` 立即调用 `onJump(source)`，既跳转页码又高亮对应 PDF 原文段落 `bbox`！保留消息底部 `.citation-row` 汇总胶囊作为兜底。
     - **智能自动滚底（`L1703`）**：为 `.chat` 容器加 `chatScrollRef`，按 `PaperQuay` 算法实现；用户手动上滑超过 `48px` 时暂停自动滚底并显示 `回到底部` 按钮。
     - **问答输入框底栏**：加入两颗药丸：
       - `当前模型` 胶囊（显示 `info?.model` 或配置的 `chat_model`，点击跳转设置或开启 G8 快速选择器）。
       - `深度思考` 药丸开关（初始跟随设置里的 `chat_thinking`，默认 ON，单次提问可临时一键切换本轮是否思考，并透传给 `api.aiRun`）。
     - **双栏同步滚动锁（`L567`）**：新增 `const [syncScroll, setSyncScroll] = useState(true);`，在 `mode === "dual"` 时于工具栏中区 `对照` 右侧或缩放前放一颗小锁图标按钮「**同步滚动**」（`aria-pressed={syncScroll}`），关闭后可左右栏自由独立对照（如一边停在正文定理、一边去译文附录查公式）。
  2. `app/src/errorHumanizer.ts`（新建）+ `app/tests/errorHumanizer.test.ts`（新建）+ [app/src/TaskCenter.tsx](file:///home/bynshard/paperReader/app/src/TaskCenter.tsx)
     - 输入原始后端报错字符串，输出 `{ title: string; hint: string; action?: "open-settings" | "retry-no-thinking" | "retry" | "pick-babeldoc"; raw: string }`：
       - `401 / invalid_api_key / Incorrect API key` → **API Key 无效或未配置**（提示检查并按钮「前往设置填写 Key」）
       - `402 / insufficient balance / quota / 余额不足` → **API 账户余额不足**（提示充值后点「重试」）
       - `429 / rate limit` → **请求过于频繁**（建议在设置中将并发 QPS 从 6 降至 2~3 后重试）
       - `timed out / connection refused / proxy / SSL / DNS` → **网络或代理连接失败**（检查 Base URL、系统代理或超时设置）
       - `password / encrypted / PermissionError` → **PDF 已加密或受权限保护**（需先解密另存为普通 PDF）
       - `BabelDOC` 缺失 / 损坏 → **内置翻译引擎未就绪**（引导检查路径）
     - [TaskCenter.tsx#L55-L60](file:///home/bynshard/paperReader/app/src/TaskCenter.tsx#L55-L60) 优先展示人话结论卡片 + 建议按钮 + 默认折叠的 `<details><summary>查看原始技术日志</summary>...</details>`，且失败任务若原先开了 `thinking`，额外提供「关闭思考快速重试」按钮。
  3. [app/src/App.tsx](file:///home/bynshard/paperReader/app/src/App.tsx#L452-L458) & [app/src/PaperTable.tsx](file:///home/bynshard/paperReader/app/src/PaperTable.tsx)
     - 在 `App.tsx` 统一追踪 `jobProgressByPaperId: Record<string, { status: string; progress?: number; phase?: string }>`：
       - 已打开的阅读器标签（`.workspace-tab`）若有后台翻译进行中，显示小徽章 `42%` 与底部 2px 进度线。
       - 文献列表对应论文行也显示简洁行内进度胶囊，让用户回库翻其他论文时完全知道翻译跑到哪儿了。

- **避坑点**：
  - LaTeX 公式内常有下标或向量 `[1]` / `[0,1]`，预处理 `[N]` 引用链接时**绝不能破坏 `$...$`、`$$...$$` 与反引号代码片段中的方括号**！务必先按代码块/公式块切分 token，仅在普通正文段做 `[N]` 替换，并只在 `N` 真正存在于 `sources` 时才转成可点击引用，避免误把论文矩阵维度 `[1]` 变成链接。

- **验收与测试命令**：
  ```bash
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

### Package 3：P2 主力产品标配（护眼深色 / 实用 PDF 工具 / 批注导出 / 多模型分流）

---

#### Batch G7：三主题体系（浅色 / 护眼暖纸 / 深色 + PDF 夜间反色）+ PDF 旋转/抓手/禅模式/`?` 快捷键面板

- **目标与范围**：
  1. 解决 Moonlight 目前只有纯白主题，晚上读论文刺眼的问题：完整接入浅色 / 护眼暖纸 Sepia / 深色 Dark + 跟随系统主题，以及 Zotero 7 最受欢迎的「PDF 纸面夜间柔光反色」。
  2. 补齐科研读者日常离不了的 4 个阅读手势与工具：**页面 90° 旋转**（看横向宽表/附图）、**显式抓手工具**、**一键禅模式全屏**、**`?` 快捷键面板**。

- **抄谁与怎么抄**：
  - **主题状态机**：抄 [work/PaperQuay/src/stores/useThemeStore.ts](file:///home/bynshard/paperReader/work/PaperQuay/src/stores/useThemeStore.ts#L1-L98) 的 `readStoredMode / resolveTheme / matchMedia('(prefers-color-scheme: dark)')` 监听与销毁逻辑（改写为纯 React Hook + Context，不引 Zustand！）。
  - **配色 token**：浅色与深色边框/文字/柔和青色强调色抄 [work/PaperQuay/src/app/index.css](file:///home/bynshard/paperReader/work/PaperQuay/src/app/index.css#L5-L140)（`#0a0a0a` 深底、`#1a1a1a` 卡片、`#86a89f` 低饱和鼠尾草绿强调），并追加护眼 Sepia 暖纸系（`--bg: #f4ecd8`、`--panel: #fbf6ea`、`--ink: #2c241b`）。
  - **PDF 夜间柔光**：抄 Zotero 7 Dark Reader 经典滤镜方案：`filter: invert(0.88) hue-rotate(180deg) contrast(0.95)`（不刺眼、保留原图色彩方向、且文本选区与高斯高亮色彩依然准确）。

- **逐文件精确改动**：
  1. `app/src/theme.ts`（新建）+ `app/tests/theme.test.tsx`（新建）
     - `ThemeMode = "light" | "sepia" | "dark" | "system"`。
     - `localStorage` key：`moonlight-theme-mode`、`moonlight-pdf-night`。
     - 同步设置 `document.documentElement.dataset.theme = resolved` 与 `document.documentElement.dataset.pdfNight = String(resolved === "dark" && pdfNight)`；同时在 Electron 下通知主进程 `nativeTheme.themeSource`（可选 IPC）。
  2. [app/src/styles.css](file:///home/bynshard/paperReader/app/src/styles.css)
     - 梳理所有硬编码浅色/hex 背景、边框、阴影为 CSS 变量，分别定义 `:root / [data-theme="light"]`、`[data-theme="sepia"]`、`[data-theme="dark"]` 全套变量（特别注意表格表头、批注浮条、Markdown 代码块、弹窗遮罩、`PaperTable` 悬浮行不能留白底刺眼！）。
     - 添加 PDF 画布柔光反色规则：
       ```css
       :root[data-pdf-night="true"] .pdf-page canvas {
         filter: invert(0.88) hue-rotate(180deg) contrast(0.95);
       }
       ```
     - 注意：加在 `.pdf-page canvas` 上，**不加在文本层和高亮层上**，确保高亮黄/绿/紫还是本来颜色。
  3. 主题切换入口：放在 [Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx) 右上角快速图标（浅/暖/深切换 + 深色下附带「PDF 夜间反色」小开关）以及 [SettingsModal.tsx](file:///home/bynshard/paperReader/app/src/SettingsModal.tsx)「通用与论文库」第一屏。
  4. [app/src/PdfPane.tsx](file:///home/bynshard/paperReader/app/src/PdfPane.tsx) & [app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx)
     - **90° 页面旋转**：`PdfPane` 新增 `rotation?: 0 | 90 | 180 | 270` prop；在所有 `page.getViewport({ scale, ... })`（见 [PdfPane.tsx#L496,L512,L530,L943,L963](file:///home/bynshard/paperReader/app/src/PdfPane.tsx#L496-L530)）中统一传入 **`rotation: ((page.rotate || 0) + (rotation || 0)) % 360`**！并且旋转后立即触发 `fit-width` 重新适配。工具栏 `⋯` 菜单放「向右旋转 90°（`R`）」。
     - **抓手平移工具**：`Reader` `tool` 支持 `"select" | "area" | "hand"`。抓手模式下 `.pane-scroll` 指针拖拽平顺滑动容器（`cursor: grab / grabbing`）且禁止文本选中；支持按快捷键 **`H`** 切换、按住 **空格键** 临时变成抓手松开恢复。
     - **禅模式（全屏专注阅读）**：`Reader` 新增 `zenMode` 状态（工具栏按钮 + 快捷键 `F`；`Esc` 先退禅模式或退出框选）；开启后隐藏顶部 `workspace-tabs`、隐藏左导航、收起右 AI 侧栏，`.reader-head` 默认滑出留顶部 `12px` 感应区悬停滑回。
  5. `app/src/ShortcutsModal.tsx`（新建）
     - 全应用按 `?`（`!isEditableTarget(e.target)` 且无 `ctrl/meta` 时）弹出双栏快捷键速查卡（文献库区 + 阅读器区：`W` 适配页宽、`R` 旋转、`H`/`空格` 抓手、`F` 禅模式、`Ctrl+F` 文内查找、`Alt+←/→` 跳转回溯、`Ctrl+W` 关标签、`?` 帮助），同时在顶栏/侧栏放小键盘图标入口。

- **避坑点**：
  - `PdfPane` 中有 8+ 处 `getViewport` 调用（渲染、自然尺寸估算、缩略图、文本块提取、链接热区、`fit()`），必须提取一个小辅助函数 `getEffectiveViewport(page, scale, extraRotation)` 统一计算，**漏掉任何一处都会导致旋转后点击链接位置错乱或批注偏移**！
  - [app/electron/app-menu.cjs#L70](file:///home/bynshard/paperReader/app/electron/app-menu.cjs#L70) 注册了 `CmdOrCtrl+R` 为重新加载页面，因此单键旋转务必设为 **`R`（无 Ctrl/Cmd 修饰符且焦点不在输入框）**！

- **验收与测试命令**：
  ```bash
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

#### Batch G8：批注升级（下划线/删除线 + 一键入笔记 + 原生 PDF 批注导出）+ 多模型预设管理器

- **目标与范围**：
  1. 完整对齐 Zotero 7 / Better Notes 批注闭环：支持「高亮 / 下划线 / 删除线」3 种批注样式；任何一条批注都能「一键插入精读笔记（带 `[p.X]` 回跳链）」；用核心仓现成的 Rust `lopdf` 库将所有批注无损写入标准 ISO 32000 `/Annots` 并另存新 PDF（供微信/Mac 预览/iPad/Adobe 直接打开审阅）。
  2. 完成高级多模型体验升级：在保留首屏「1-Key DeepSeek 极简模式」的同时，允许进阶用户在设置里管理多组模型预设、用 `/v1/models` 发现模型，分别为「文档翻译」和「AI 问答」绑定不同服务或模型，并在 AI 面板一键切换预设。

- **抄谁与怎么抄**：
  - **Part A 批注升级与导出**：
    - 样式与笔记闭环抄 **Zotero 7 + Better Notes**：选区浮条增加「高亮 / 下划线 / 删除线」图标切换；批注弹窗和侧栏批注卡增加「插入精读笔记」按钮。
    - 导出防覆盖保护与反馈流抄 [work/PaperQuay/src/features/pdf/PdfViewer.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/pdf/PdfViewer.tsx#L1439-L1503)（严禁覆盖原文件、弹出系统保存框、Toast 成功/取消提示）。
    - PDF 写入内核不用重型外部库，直接用 Moonlight 已引入的 **`lopdf = "0.34"`**（[core/Cargo.toml#L12](file:///home/bynshard/paperReader/core/Cargo.toml#L12)）纯 Rust 实现——零新增依赖、100% 离线、不依赖 Python！
  - **Part B 多模型预设**：
    - 预设列表管理 + 拉取列表 + 分角色绑定抄 [work/PaperQuay/src/features/reader/readerPreferencesModelsSection.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/features/reader/readerPreferencesModelsSection.tsx#L33-L157)。
    - AI 面板内下拉选模型药丸抄 [work/PaperQuay/src/components/ModelPresetPicker.tsx](file:///home/bynshard/paperReader/work/PaperQuay/src/components/ModelPresetPicker.tsx#L1-L80)。

- **逐文件精确改动**：
  - **Part A：批注样式 + 一键入笔记 + `lopdf` 导出标准带批注 PDF**
    1. [core/src/library.rs](file:///home/bynshard/paperReader/core/src/library.rs)
       - `SCHEMA_VERSION` `8 -> 9`：`ensure_column(conn, "annotations", "style", "TEXT NOT NULL DEFAULT 'highlight'")`。
       - 更新 `add_annotation`、`update_annotation`、`list_annotations_on` 读写 `style`（校验仅允许 `"highlight" | "underline" | "strikeout"`）。
    2. `core/src/pdf_export.rs`（新建）+ [core/src/main.rs](file:///home/bynshard/paperReader/core/src/main.rs)
       - 实现 `export_annotated_pdf(src_pdf: &Path, out_pdf: &Path, annotations: &[AnnotationRow], page_map: Option<&[i64]>) -> Result<usize>`：
         - 安全守卫：`canonicalize` / 路径对比禁止 `out_pdf == src_pdf`。
         - 用 `lopdf::Document::load(src_pdf)` 加载 PDF；按 `annotations` 的 `page` 分组。
         - 读取页面 `/MediaBox` `[x0, y0, x1, y1]`（若页自身没有需向上递归查 `/Parent` Pages 节点，支持 `page_w = x1 - x0`, `page_h = y1 - y0`）。
         - **坐标换算**：Moonlight 存的 `rects` 是原点在左上角的归一化 `[0, 1]` `{ x, y, w, h }`；转换成 PDF 原点在左下角：`pdf_x1 = x0 + r.x * page_w`，`pdf_x2 = x0 + (r.x + r.w) * page_w`，`pdf_y2 = y1 - r.y * page_h`，`pdf_y1 = y1 - (r.y + r.h) * page_h`。
         - 为每个矩形构造 ISO 32000 `QuadPoints` `[x1, y2, x2, y2, x1, y1, x2, y1]`（PDF `/Highlight` / `/Underline` / `/StrikeOut` 规范顺序！）与总外接 `Rect`。
         - 构造批注字典：
           - `/Type /Annot`
           - `/Subtype`: `/Highlight` | `/Underline` | `/StrikeOut`
           - `/Rect` & `/QuadPoints`
           - `/C`: RGB 浮点 `[r, g, b]`（对应 `yellow/green/blue/pink/purple` 配色表）
           - `/CA`: `0.35`（highlight）/ `1.0`（underline/strikeout）
           - `/Contents`: 注释内容采用 **UTF-16BE + BOM (`0xFE 0xFF`)** 编码为 `Object::String(..., StringFormat::Literal)`，保证中文评论在 Adobe Acrobat / Preview / Edge 下 100% 不乱码！
           - 附加到对应页对象 `/Annots` 数组并 `doc.save(out_pdf)`。
       - 在 `core/src/main.rs` 暴露 `"export_annotated_pdf"` RPC（入参 `paper_id, version_id, dest_path`，走 `Executor::LocalWrite`）；Electron `main.cjs` + `preload.cjs` 加 `pdf:exportAnnotated` 弹出系统保存对话框；LAN/PWA 无系统保存框时可通过返回临时字节下载或提示。
       - **在 `pdf_export.rs` 编写 Rust 单元测试**：现场用 `lopdf` 生成一页最小空白 PDF，写入 1 条带中文注释的 highlight 与 1 条 underline，保存后用 `lopdf::Document::load` 重新读取验证页上 `/Annots` 数量和 `/Subtype`、`/Contents` BOM 正确。
    3. [app/src/PdfPane.tsx](file:///home/bynshard/paperReader/app/src/PdfPane.tsx)、[app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx)、[app/src/ReaderNav.tsx](file:///home/bynshard/paperReader/app/src/ReaderNav.tsx)
       - 选区工具栏与批注编辑浮层新增 3 选 1 样式切换器：`高亮` / `下划线` / `删除线`（仅改变样式字段 `style`，兼容老数据默认 `"highlight"`）。
       - `PdfPane`（[L622](file:///home/bynshard/paperReader/app/src/PdfPane.tsx#L622)）渲染不同视觉样式：`highlight` 半透明色块；`underline` 底部 `2px` 实线；`strikeout` 中央贯穿 `1.5px` 删线。
       - 每条批注弹出框与左侧「笔记/批注」列表中加按钮 **「插入精读笔记」**：调用 `appendNote` 自动拼入：
         `\n> ${quote.trim()} [p.${page}](#p-${page})\n${comment ? `- 批注：${comment}\n` : ""}`
         （复用 [MarkdownAnswer.tsx#L27](file:///home/bynshard/paperReader/app/src/MarkdownAnswer.tsx#L27) 与 `notes` 预览的页码回跳！）。
       - 顶栏导出/更多菜单加上「**导出带批注 PDF…**」。

  - **Part B：多模型预设管理 + 分角色绑定（不破坏 1-Key 极简门槛）**
    1. [app/electron/translation-settings.cjs](file:///home/bynshard/paperReader/app/electron/translation-settings.cjs)
       - 加密配置结构扩展 `presets: ModelPreset[]`（`{ id, name, provider_preset, base_url, model, api_key?, supports_thinking }`）、`translation_preset_id: string`、`qa_preset_id: string`。
       - **开箱即用无缝过渡**：保存 Batch G2 单 Key 时，自动在背后生成/同步 2 个开箱预设：`DeepSeek Flash（极速翻译/默认）` 与 `DeepSeek V4 Pro（深度思考问答）`；**未单独填 Key 的同源预设自动继承主 API Key**，绝不让用户重复输两次密码！
       - 向后兼容读取无 `presets` 字段的 G2 配置并自动合成默认 `presets`。
    2. [core/src/library.rs](file:///home/bynshard/paperReader/core/src/library.rs)、[core/src/engine.rs](file:///home/bynshard/paperReader/core/src/engine.rs)、[core/src/main.rs](file:///home/bynshard/paperReader/core/src/main.rs)
       - 网关支持配置独立的 `chat_upstream` / `chat_key` / `chat_model` / `chat_preset`（`GatewayInner` 同时持有翻译配置与可选的问答覆盖配置），根据请求头 `X-Moonlight-Role: chat` 或明确 `preset_id` 路由到对应上游与 Key（例如：翻译用 DeepSeek Flash 直连，问答可用中转站或 DeepSeek V4 Pro，两者互不干扰、并发安全）。
    3. `app/src/ModelPresetPicker.tsx`（新建，用 Moonlight CSS 重写 `work/PaperQuay` 结构）+ [app/src/TranslationSettings.tsx](file:///home/bynshard/paperReader/app/src/TranslationSettings.tsx) + [app/src/Reader.tsx](file:///home/bynshard/paperReader/app/src/Reader.tsx)
       - 设置页在简单配置卡片下方展开可折叠「多模型预设与分角色绑定（高级）」区块：可增删改预设、一键探测连接与拉取模型、指定「文档翻译使用哪个预设」「AI 伴读问答默认使用哪个预设」。
       - Reader AI 侧栏底栏（Batch G6 预留的位置）替换成 `<ModelPresetPicker>`，看复杂数学推导时可直接在聊天框旁 1 秒切换到 `DeepSeek V4 Pro`！

- **避坑点**：
  - `lopdf` 写入 `/Annots` 时如果目标页已有 `/Annots` 是间接引用（`Object::Reference`）或直接数组（`Object::Array`），都需解引用后再追加，**切勿直接覆盖原 PDF 中可能已有的超链接 `/Subtype /Link` 批注**（否则目录超链接会失效）！
  - 部分翻译后 PDF 或扫描 PDF 坐标带有 `/CropBox` 或页旋转 `/Rotate`：测试时需验证 `MediaBox` 原点不为 `[0, 0]` 的样本页。

- **验收与测试命令**：
  ```bash
  cargo test --manifest-path /home/bynshard/paperReader/core/Cargo.toml
  cd /home/bynshard/paperReader/app && npm test && npm run build
  ```

---

## 3. 全局避坑清单（6 条硬红线）

1. **绝不引重依赖破坏包体积与构建链**：禁止加 `tailwindcss`、`zustand`、额外 Python PDF 库；批注 PDF 导出用已有的 `lopdf = "0.34"`，弹出定位算法用纯 TypeScript 写进 `app/src/popoverPosition.ts`。
2. **禁止全局可变 Thinking 状态**：后台跑 BabelDOC 全文翻译（关思考）时，前台用户随时可能发一条带思考的问答，两者同时经过本地 loopback gateway。必须用每条请求自带的 `X-Moonlight-Thinking` 请求头或请求体 `reasoning.effort` 隔离判断。
3. **保护老用户加密凭据**：`translation-settings.cjs` 每次新增字段必须在 `load()` 做缺失字段兜底，不触发 `invalid configuration` 报错让用户丢 Key。
4. **保住既有 Vitest / Rust 契约测试**：[Reader.test.tsx](file:///home/bynshard/paperReader/app/tests/Reader.test.tsx)、[TranslationSettings.test.tsx](file:///home/bynshard/paperReader/app/tests/TranslationSettings.test.tsx)、[translation-settings.test.cjs](file:///home/bynshard/paperReader/app/tests/translation-settings.test.cjs) 对按钮 `aria-label`、方法签名、白名单都有直接断言；调整 UI 后同步补全或更新断言，不准删功能测用例或 `skip`。
5. **PDF 坐标与 UTF-16BE 中文编码**：`lopdf` 坐标系从左下角算起，且 PDF 字符串含中文必须带 `\xFE\xFF` UTF-16BE BOM；`/Annots` 必须追加而不能覆盖原有 `/Link` 批注。
6. **LAN 平板端零崩溃**：[app/src/api.ts](file:///home/bynshard/paperReader/app/src/api.ts) 中新增 `exportPdf`、`revealVersion`、`exportAnnotatedPdf` 必须在 `createHttpBridge()` 里实现下载降级或清晰的中文禁用提示，保证平板浏览器端打开不报 `undefined is not a function`。

---

## 4. 全量验收命令与每批门禁

每做完 **1 个 Batch**，按顺序执行以下全部门禁并通过后再提交：

```bash
# 1. Rust sidecar 全量编译 + 单元测试（含 Schema 迁移、网关方言、检索、lopdf 导出）
cargo test --manifest-path /home/bynshard/paperReader/core/Cargo.toml

# 2. 前端 TypeScript 类型检查 + Vitest 单元测试 + Electron CJS 单测 + Vite 生产打包
cd /home/bynshard/paperReader/app && npm test && npm run build

# 3. [Batch G4 完成后必跑] 校验已消灭全量原生 confirm / alert
grep -rnE "window\.(confirm|alert|prompt)|\b(confirm|alert)\(" /home/bynshard/paperReader/app/src/
# 期望输出为空（exit code 1）

# 4. [G1/G2 完成后] Python 引擎单测（如有修改 moonlight/*.py）
/home/bynshard/paperReader/.venv/bin/pytest /home/bynshard/paperReader/tests 2>/dev/null || true
```

如本机可拉起 Electron GUI（有 `$DISPLAY` 或 Xvfb），在 `G3 / G5 / G7` 节点跑完后使用 `npm run dev` 或 Playwright E2E 截屏目视检查 3 张关键图：
1. **文献库首页**（确认无横向滚动条、操作列右侧常驻、状态+进度显示、浅/暖/深三色切换正常）。
2. **双栏阅读器 + AI 侧栏**（确认默认自动适配页宽无溢出、顶栏单行清爽、划词浮条带文字且不盖选区、AI 思考块与可点引用正常工作）。
3. **设置与翻译弹窗**（确认 DeepSeek 预设直接可用、测试连接成功、翻译菜单锚定按钮且含思考选项）。

---

## 5. 可直接发给 DS 的一键全量施工提示词

直接复制下方整段话发给 DS，即可要求其按顺序**一次不停地把 `Batch G1 → G8` 全部做完、自测绿灯并总验收**：

```text
请通读并严格按照 /home/bynshard/paperReader/docs/PRODUCT_POLISH_OVERHAUL_SPEC.md 执行全部体验重整开发，一次性连续完成 Batch G1 至 Batch G8 的全部内容，不要在批次之间停下来等我确认。

必须遵守的执行规则：
1. 开工前先通读规范第 0 节「全局铁律」与第 3 节「全局避坑清单」；严禁引入 Tailwind CSS 或 Zustand，严禁留下 TODO、占位空壳或未接线按钮，严禁删减功能测试用例或跳过测试。
2. 凡规范第 1 节和第 2 节指明“抄谁、怎么抄”的模块（例如 work/PaperQuay/src/... 中指定的精确文件、函数和行号），编码前必须先读取对应参考源码核实完整实现，再用 Moonlight 原生 CSS 变量和 React / Electron / Rust 代码高质量落地。
3. 严格按 Batch G1 → G2 → G3 → G4 → G5 → G6 → G7 → G8 顺序连续施工；每完成一个 Batch 立即运行对应验证命令（cargo test --manifest-path /home/bynshard/paperReader/core/Cargo.toml、cd /home/bynshard/paperReader/app && npm test && npm run build，并在完成 G4 后验证 grep 检查 app/src/ 中原生 confirm/alert 数量为 0）。若任一步失败，当场修复并重测，全部绿灯后自动进入下一 Batch。
4. 只有当 Batch G1–G8 全部实现完毕且最终全套验收全部绿灯通过时才结束汇报，最后请统一给出：
   - Batch G1–G8 逐批落地清单（改动文件路径、核心实现与对照验证要点）；
   - 最终实跑的完整 `cargo test`、`npm test`、`npm run build`、原生 `confirm/alert` 清零 `grep` 检查输出，以及 Python 单测结果；
   - `git status --short` 与是否有任何遗留事项的诚实说明。
```

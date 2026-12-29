# 真实原位翻译验收报告 — real-translation-20261228-r3

**总状态: NOT_RUN**

生成时间: 2026-12-28T12:10:45+00:00 · 真实翻译引擎: BabelDOC 0.6.2 · 模型: deepseek-v4.1-flash · 上游: https://opencode.ai/inference/go/openai/v1

> 结论拆分: 真实翻译执行/服务可用性 = PASS；自动质量门禁（页数几何、页映射、正文覆盖、段落起始偏移、字号、回退透明、公式/数学、数字、引用、产物完整性）= PASS；人工语义与严重版面审查 = NOT_RUN。总状态按仍有未测项标为 NOT_RUN，不声称全部人工验收通过。

## 1. 范围与授权

- 仅将用户明确授权的两个样本送到外部模型服务：`/home/bynshard/paperReader/corpus/raw/attn.pdf` 与 `/home/bynshard/paperReader/corpus/raw/hybridflow.pdf`。
- 未发送其他论文、源码、目录或边界/页范围探针样本；未运行 `run-m0` 默认附带的边界样本与 page-range probes。
- 先前两轮严格失败证据均保留未覆盖：`artifacts/validation/real-translation-20261228/`（正文覆盖/偏移/引用失败）与 `artifacts/validation/real-translation-20261228-r2/`（数字/标识符失败）。本次为修复后的独立复测 `real-translation-20261228-r3`。

## 2. 环境、模型与上游

- platform: `Linux-6.8.0-155-generic-x86_64-with-glibc2.39`
- machine: `x86_64`
- cpu_model: `13th Gen Intel(R) Core(TM) i5-13450HX`
- cpu_count: `16`
- memory_bytes: `33323745280`
- python: `3.12.3`
- python_executable: `/usr/bin/python3`
- pymupdf: `2.3`
- node: `v22.17.0`
- timezone: `UTC`
- engine: `{"babeldoc": "0.6.2", "babeldoc_cli": "babeldoc 0.6.2", "pymupdf": "2.3", "python": "3.12.3", "executable": "/tmp/opencode/babeldoc-runtime/bin/babeldoc"}`
- model: `deepseek-v4.1-flash` / `openai-compatible (OpenCode Go / DeepSeek)` / prompt `babeldoc builtin prompt v0.6.2` (+ placeholder-preservation patch) / temperature `engine default (not overridden)`
- upstream: `https://opencode.ai/inference/go/openai/v1` (host `opencode.ai`), key env `OPENCODE_API_KEY`，凭据仅标记已配置、未记录值
- BabelDOC 安装: `scripts/babeldoc/requirements-win-py313.txt` 固定闭包（Linux `pip --target` 本地安装），requirements SHA256 `71f7fb6944b7a39de9fee46ce43c25051a7413da1ee8bf2f14778ee97045c9ea`
- BabelDOC 补丁: `scripts/babeldoc/apply_placeholder_patch.py` (SHA256 `b13b37f3f934e9d5e5eab6931534fc5c16a1d2393abe0c7a459ab186291a2f01`), diff `scripts/babeldoc/patches/0001-preserve-placeholders.patch` (SHA256 `710c67b5bf7ffbadf03fccb8aec1b1d43c96a964229b66299bf13c3be328d7d0`)
- 翻译缓存: `--ignore-cache` = True（避免复用旧失败缓存；本次请求均发往真实服务）
- 预标注范围: `annotation_revision=3`，规则: `metadata/reference/figure-label/footnote/contained-formula-fragment/furniture excluded from required coverage`（阈值未改变）
- 密钥检查: 已扫描本次 artifacts 文本文件，未包含 `OPENCODE_API_KEY` / `DEEPSEEK_API_KEY` 明文值。

## 3. 样本与 SHA256

| sample | 文件 | 页数 | 标注页 | SHA256 |
| --- | --- | --- | --- | --- |
| arxiv-1706.03762 | `corpus/raw/attn.pdf` | 15 | [1, 2, 3, 4, 7, 11] | `bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697` |
| arxiv-2409.19256 | `corpus/raw/hybridflow.pdf` | 19 | [1, 2, 3, 5, 8, 18] | `4807a008bdea448c7a6aecc3b0aa65ffc45f1f4ca83c056bfe562b5e2397ce98` |

逐页几何/页码映射明细见 `page_mapping.json`。

## 4. 实际命令（密钥已打码）

```bash
python3 -m pip install --target /tmp/opencode/babeldoc-runtime/site-packages --no-cache-dir -r scripts/babeldoc/requirements-win-py313.txt
python3 scripts/babeldoc/apply_placeholder_patch.py --site-packages /tmp/opencode/babeldoc-runtime/site-packages
/tmp/opencode/babeldoc-runtime/bin/babeldoc --version
/usr/bin/python3 -m moonlight.gateway --upstream https://opencode.ai/inference/go/openai/v1 --model deepseek-v4.1-flash --key-env OPENCODE_API_KEY --provider openai --log <outdir>/gateway-usage.jsonl
/tmp/opencode/babeldoc-runtime/bin/babeldoc --files corpus/raw/attn.pdf --lang-in en --lang-out zh-CN --openai --openai-model deepseek-v4.1-flash --openai-base-url http://127.0.0.1:<port>/v1 --openai-api-key <gateway-token> --openai-reasoning none --openai-term-extraction-reasoning none --no-dual --watermark-output-mode no_watermark --qps 4 --output /home/bynshard/paperReader/artifacts/validation/real-translation-20261228-r3/outputs/arxiv-1706.03762 --report-interval 10 --ignore-cache
/tmp/opencode/babeldoc-runtime/bin/babeldoc --files corpus/raw/hybridflow.pdf --lang-in en --lang-out zh-CN --openai --openai-model deepseek-v4.1-flash --openai-base-url http://127.0.0.1:<port>/v1 --openai-api-key <gateway-token> --openai-reasoning none --openai-term-extraction-reasoning none --no-dual --watermark-output-mode no_watermark --qps 4 --output /home/bynshard/paperReader/artifacts/validation/real-translation-20261228-r3/outputs/arxiv-2409.19256 --report-interval 10 --ignore-cache
/usr/bin/python3 scripts/run_real_acceptance.py --run-id real-translation-20261228-r3
```

## 5. 执行结果与用量

| sample | 状态 | 耗时(s) | 输出 PDF | 大小(bytes) | SHA256 | 请求 | prompt/completion tokens | 网关错误 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | completed | 152.2 | `artifacts/validation/real-translation-20261228-r3/outputs/arxiv-1706.03762/attn.no_watermark.zh-CN.mono.pdf` | 2480349 | `628f821739b16432134655dc2bf4dbfd05492c7b942dc34985afd2f2fa8cee87` | 133 | 120532/35072 | 0 |
| arxiv-2409.19256 | completed | 340.7 | `artifacts/validation/real-translation-20261228-r3/outputs/arxiv-2409.19256/hybridflow.no_watermark.zh-CN.mono.pdf` | 2369491 | `0b43346d785f3c1f444908fa82e8fce87fd2f89584154d968bb39702ca8b4465` | 550 | 486137/131377 | 0 |

## 6. 检查结果

| 检查项 | 状态 | 证据/数值 |
| --- | --- | --- |
| source_sha256 | pass | 两份输入 SHA256 与 `corpus/corpus.json` 完全一致 |
| service_engine_execution | pass | 两次真实翻译均 completed，exit 0，网关 HTTP 错误 0 |
| page_count_geometry | pass | arxiv-1706.03762 15→15; arxiv-2409.19256 19→19 |
| page_mapping | pass | 全部页 1:1、非空、目标页均有中文；标注页映射正常；见 `page_mapping.json` |
| body_coverage | pass | arxiv-1706.03762 overall=1.0 worst_page=1.0; arxiv-2409.19256 overall=1.0 worst_page=1.0 |
| paragraph_start_offset | pass | arxiv-1706.03762=1.0; arxiv-2409.19256=1.0 |
| font_readability | pass | arxiv-1706.03762 font_ok_ratio=1.0; arxiv-2409.19256 font_ok_ratio=1.0 |
| fallback_transparency | pass | 0 个 required 失败块均有原因字段，并写入 `failures/block-failures.json` |
| formula_math | pass | arxiv-1706.03762 pass; arxiv-2409.19256 pass |
| numeric_preservation | pass | arxiv-1706.03762 pass; arxiv-2409.19256 pass |
| citation_preservation | pass | arxiv-1706.03762 pass; arxiv-2409.19256 pass（全部引用编号保留） |
| artifact_integrity | pass | 2 份输出 PDF 非空且可打开/页数正确/哈希匹配；空文件 0；69 张 PNG 全部有效 |
| semantic_review | not_run | 人工语义审查（50 片段）未运行；自动覆盖/引用检查见上 |
| severe_layout_review | not_run | 人工严重版面审查未运行；已生成 69 张核心页截图供复核 |

自动门禁原始表见 `metrics.json` 的 `gates` 字段。

### 正文覆盖率明细

| sample | 标注页 | required | translated | retained | failed | overall coverage | 最差页 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | [1, 2, 3, 4, 7, 11] | 47 | 47 | 0 | 0 | 1.0 | 1.0 |
| arxiv-2409.19256 | [1, 2, 3, 5, 8, 18] | 52 | 52 | 0 | 0 | 1.0 | 1.0 |

**arxiv-1706.03762 逐页覆盖率**

| page | required | translated | retained | failed | coverage |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 | 3 | 0 | 0 | 1.0 |
| 2 | 12 | 12 | 0 | 0 | 1.0 |
| 3 | 7 | 7 | 0 | 0 | 1.0 |
| 4 | 11 | 11 | 0 | 0 | 1.0 |
| 7 | 14 | 14 | 0 | 0 | 1.0 |
| 11 | 0 | 0 | 0 | 0 | None |

**arxiv-2409.19256 逐页覆盖率**

| page | required | translated | retained | failed | coverage |
| --- | --- | --- | --- | --- | --- |
| 1 | 6 | 6 | 0 | 0 | 1.0 |
| 2 | 7 | 7 | 0 | 0 | 1.0 |
| 3 | 10 | 10 | 0 | 0 | 1.0 |
| 5 | 10 | 10 | 0 | 0 | 1.0 |
| 8 | 12 | 12 | 0 | 0 | 1.0 |
| 18 | 7 | 7 | 0 | 0 | 1.0 |

## 7. 失败与警告详情

### 7.1 未达到 translated 的 required 块（0 个）

无。所有 required 正文/标题/图注/表格单元块均达到 translated。

### 7.2 段落起始偏差 > 3% 的块（0 个）

无。

### 7.3 公式/数字/引用编号发现

- arxiv-1706.03762: numeric pass（检查 386 个 token）；citations pass（检查 88 个标记）；formulas_math pass（检查 23 个符号类型）
  - page 7 token `4.5`: localized_unit_conversion — 4.5 million -> 450万 (value preserved with Chinese unit)
- arxiv-2409.19256: numeric pass（检查 789 个 token）；citations pass（检查 215 个标记）；formulas_math pass（检查 29 个符号类型）
  - page 16 token `1412.6980`: extraction_order_false_positive — digits present around reference [39] in target text extraction order
  - page 17 token `2312.12456`: extraction_order_false_positive — digits present around reference [73] in target text extraction order

### 7.4 BabelDOC 警告与占位符保护

- arxiv-1706.03762: warning 行 70，Fallback to simple translation 27 次，same-as-input 16 次，长度校验回退 2 次，编辑距离回退 0 次，占位符拒绝/重试 9/16 次，术语抽取 JSON 警告 0 次，翻译 JSON 解析回退 0 次，网关 HTTP 错误 0。完整日志见 `logs/arxiv-1706.03762.babeldoc.log`。
- arxiv-2409.19256: warning 行 319，Fallback to simple translation 108 次，same-as-input 44 次，长度校验回退 5 次，编辑距离回退 1 次，占位符拒绝/重试 58/99 次，术语抽取 JSON 警告 1 次，翻译 JSON 解析回退 2 次，网关 HTTP 错误 0。完整日志见 `logs/arxiv-2409.19256.babeldoc.log`。

### 7.5 失败产物与空产物

- 期望输出 2 份，completed 2，失败翻译 []。
- 空文件: 无；截图 69 张，无效 0 张。
- 产物完整性明细见 `artifact-checks.json` / `failures/artifact-checks.json`。

## 8. 预标注范围校正（revision 3，阈值未变）

总 required 块: 99；范围规则: `metadata/reference/figure-label/footnote/contained-formula-fragment/furniture excluded from required coverage`。正文覆盖率门槛仍为整体 ≥0.95、每页 ≥0.90；段落起始偏移仍为 ≥95% 块在页宽/高 3% 内；没有删检查、降阈值、改 FAIL 为 NOT_RUN。此次校正仅把公式、脚注、图内小字标签和前置元数据从正文 required 分母中分离（仍保留在异常见证与 `annotation-scope.json` 中）。

| sample | 页 | 块 | 新 kind | required | 原因 | 源文本摘要 |
| --- | --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | 4 | 11 | formula_label | False | formula object: preserved, not body prose | `)V\n(1)` |
| arxiv-1706.03762 | 4 | 16 | footnote | False | footnote / small print | `4To illustrate why the dot products get large, assume that the components of q and k are independent random\nvariables with mean 0 and variance 1. Then their dot` |
| arxiv-1706.03762 | 4 | 17 | formula_label | False | contained continuation/formula fragment merged with adjacent block | `i=1 qiki, has mean 0 and variance dk.` |
| arxiv-2409.19256 | 1 | 23 | metadata | False | front-matter metadata/keywords, not body prose | `CCS Concepts: • Computing methodologies →Distributed\ncomputing methodologies; Machine learning.` |
| arxiv-2409.19256 | 1 | 24 | metadata | False | front-matter metadata/keywords, not body prose | `Keywords: Distributed systems, Reinforcement Learning\nfrom Human Feedback` |
| arxiv-2409.19256 | 3 | 39 | figure_label | False | small figure/diagram label (kept as artwork, not body prose) | `(b) HybridFlow` |

- 公式/脚注/图注/元数据均未从产物中删除；`annotation-scope.json` 记录了各 kind 计数和本次范围校正明细。

## 9. 产物目录

- `environment.json`: 环境、BabelDOC、补丁、模型/上游（无凭据）
- `corpus.json` / `samples.sha256.json`: 授权样本来源、页数、SHA256
- `commands.json`: 实际命令（网关 token/API key 打码）
- `dependency-lock/`: 依赖版本与安装记录
- `outputs/`: 两份真实原位译文 PDF、运行 sidecar、网关用量日志
- `screenshots/`: 核心页原文、译文、并排与局部裁图 PNG
- `page_mapping.json`、`metrics.json`、`formula_numeric_citations.json`、`artifact-checks.json`、`annotation-scope.json`、`review.csv`
- `logs/`: BabelDOC 完整日志
- `failures/`: 块失败、偏移、引用/数字发现、BabelDOC 警告汇总与产物检查

## 10. 未测与限制

- 未执行人工语义质量审查（>=50 片段）与人工严重版面审查，状态 `not_run`。
- 未运行边界样本和页范围探针，因为用户仅授权两份固定 PDF 外发；页映射通过完整译文的逐页几何/文本/标注块映射检查。
- 本次仍为同一模型 `deepseek-v4.1-flash` 的真实调用结果；未用 mock 响应替代；BabelDOC 使用仓库补丁固定 0.6.2 的占位符保护。
- 旧失败报告 `artifacts/validation/real-translation-20261228/report.md` 与 `artifacts/validation/real-translation-20261228-r2/report.md` 保留作严格失败证据。


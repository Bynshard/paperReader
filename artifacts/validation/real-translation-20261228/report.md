# 真实原位翻译验收报告 — real-translation-20261228

**总状态: FAIL**

生成时间: 2026-12-28T10:32:15+00:00 · 真实翻译引擎: BabelDOC 0.6.2 · 模型: deepseek-v4.1-flash · 上游: https://opencode.ai/inference/go/openai/v1

> 结论拆分: 真实翻译执行/服务可用性 = PASS（两份 PDF 均完成、无网关 HTTP 错误）；
> 自动质量门禁存在 FAIL（正文覆盖率每页阈值、段落起始偏移、引用编号 [18] 遗漏）；
> 人工语义与严重版面审查 = NOT_RUN。因此总状态按真实结果标为 FAIL，不把未测/失败项算作通过。

## 1. 范围与授权

- 仅将用户明确授权的两个样本送到外部模型服务：`/home/bynshard/paperReader/corpus/raw/attn.pdf` 与 `/home/bynshard/paperReader/corpus/raw/hybridflow.pdf`。
- 未发送其他论文、源码、目录或边界/页范围探针样本；未修改仓库源码或测试。
- 未运行 `run-m0` 默认附带的边界样本与 page-range probes，因为它们会产生额外引擎输入；页映射改为对本次两份完整译文逐页检查。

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
- model: `deepseek-v4.1-flash` / `openai-compatible (OpenCode Go / DeepSeek)` / prompt `babeldoc builtin prompt v0.6.2` / temperature `engine default (not overridden)`
- upstream: `https://opencode.ai/inference/go/openai/v1` (host `opencode.ai`), key env `OPENCODE_API_KEY`，凭据仅标记已配置、未记录值
- BabelDOC 安装: `scripts/babeldoc/requirements-win-py313.txt` 固定闭包（Linux `pip --target` 本地安装），requirements SHA256 `71f7fb6944b7a39de9fee46ce43c25051a7413da1ee8bf2f14778ee97045c9ea`
- 依赖锁: `dependency-lock/`（`requirements-freeze.txt`, `babeldoc-runtime-distributions.json`, `requirements-babeldoc-pinned.txt`）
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
/tmp/opencode/babeldoc-runtime/bin/babeldoc --version
/usr/bin/python3 -m moonlight.gateway --upstream https://opencode.ai/inference/go/openai/v1 --model deepseek-v4.1-flash --key-env OPENCODE_API_KEY --provider openai --log <outdir>/gateway-usage.jsonl
/tmp/opencode/babeldoc-runtime/bin/babeldoc --files corpus/raw/attn.pdf --lang-in en --lang-out zh-CN --openai --openai-model deepseek-v4.1-flash --openai-base-url http://127.0.0.1:<port>/v1 --openai-api-key <gateway-token> --openai-reasoning none --openai-term-extraction-reasoning none --no-dual --watermark-output-mode no_watermark --qps 4 --output /home/bynshard/paperReader/artifacts/validation/real-translation-20261228/outputs/arxiv-1706.03762 --report-interval 10
/tmp/opencode/babeldoc-runtime/bin/babeldoc --files corpus/raw/hybridflow.pdf --lang-in en --lang-out zh-CN --openai --openai-model deepseek-v4.1-flash --openai-base-url http://127.0.0.1:<port>/v1 --openai-api-key <gateway-token> --openai-reasoning none --openai-term-extraction-reasoning none --no-dual --watermark-output-mode no_watermark --qps 4 --output /home/bynshard/paperReader/artifacts/validation/real-translation-20261228/outputs/arxiv-2409.19256 --report-interval 10
/usr/bin/python3 /tmp/opencode/run_real_acceptance.py
```

## 5. 执行结果与用量

| sample | 状态 | 耗时(s) | 输出 PDF | 大小(bytes) | SHA256 | 请求 | prompt/completion tokens | 网关错误 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | completed | 141.4 | `artifacts/validation/real-translation-20261228/outputs/arxiv-1706.03762/attn.no_watermark.zh-CN.mono.pdf` | 2479349 | `4e34e19743e4d76c75ac94dfbe0ab0bae9865028095404bd22c5e56d798d1610` | 99 | 71992/22749 | 0 |
| arxiv-2409.19256 | completed | 205.7 | `artifacts/validation/real-translation-20261228/outputs/arxiv-2409.19256/hybridflow.no_watermark.zh-CN.mono.pdf` | 2362148 | `b5c302ea4bec6e33c4ec86402a7f5dedb2c36ba7bf6270615e3d3f8731ef5bf1` | 338 | 276138/85058 | 0 |

## 6. 检查结果

| 检查项 | 状态 | 证据/数值 |
| --- | --- | --- |
| source_sha256 | pass | 两份输入 SHA256 与 `corpus/corpus.json` 完全一致 |
| service_engine_execution | pass | 两次真实翻译均 completed，exit 0，网关 HTTP 错误 0 |
| page_count_geometry | pass | attn 15→15、hybridflow 19→19；尺寸/旋转不匹配 0；几何 ok=true |
| page_mapping | pass | 全部页 1:1、非空、目标页均有中文；标注页映射正常；见 `page_mapping.json` |
| body_coverage | fail | attn 0.9608（page 4 0.8571 < 0.90）；hybridflow 0.9877（最差页 0.9697）；门禁 FAIL |
| paragraph_start_offset | fail | attn 0.9796；hybridflow 0.9375 < 0.95；门禁按最差样本 FAIL |
| font_readability | pass | 两篇 font_ok_ratio 均 1.0 |
| fallback_transparency | pass | 3 个 required 失败块均有原因字段，并写入 `failures/block-failures.json` |
| formula_math | pass | 两篇所有页数学符号类型均保留，独立公式/编号文本可提取 |
| numeric_preservation | pass | 未发现关键数值错误；4.5M→450万、36M→3600万为单位本地化；DOI 数字为文本抽取顺序假阳性 |
| citation_preservation | fail | FAIL：attn 第 7 页正文引用 `[18]` 丢失（源句 “dilated convolutions [18]” 译文未保留） |
| artifact_integrity | pass | 2 份输出 PDF 非空且可打开/页数正确/哈希匹配；0 空文件；69 张 PNG 全部有效；无失败/空产物 |
| semantic_review | not_run | 人工语义审查（50 片段）未运行；自动覆盖/引用检查已发现问题 |
| severe_layout_review | not_run | 人工严重版面审查未运行；已生成 12 个核心页原文/译文/并排/局部截图供复核 |

自动门禁原始表见 `metrics.json` 的 `gates` 字段。

### 正文覆盖率明细

| sample | 标注页 | required | translated | failed | overall coverage | 最差页 |
| --- | --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | [1, 2, 3, 4, 7, 11] | 51 | 49 | 2 | 0.9608 | 0.8571 |
| arxiv-2409.19256 | [1, 2, 3, 5, 8, 18] | 81 | 80 | 1 | 0.9877 | 0.9697 |

**arxiv-1706.03762 逐页覆盖率**

| page | required | translated | retained | failed | coverage |
| --- | --- | --- | --- | --- | --- |
| 1 | 4 | 4 | 0 | 0 | 1.0 |
| 2 | 12 | 12 | 0 | 0 | 1.0 |
| 3 | 7 | 7 | 0 | 0 | 1.0 |
| 4 | 14 | 12 | 0 | 2 | 0.8571 |
| 7 | 14 | 14 | 0 | 0 | 1.0 |
| 11 | 0 | 0 | 0 | 0 | None |

**arxiv-2409.19256 逐页覆盖率**

| page | required | translated | retained | failed | coverage |
| --- | --- | --- | --- | --- | --- |
| 1 | 8 | 8 | 0 | 0 | 1.0 |
| 2 | 7 | 7 | 0 | 0 | 1.0 |
| 3 | 33 | 32 | 0 | 1 | 0.9697 |
| 5 | 14 | 14 | 0 | 0 | 1.0 |
| 8 | 12 | 12 | 0 | 0 | 1.0 |
| 18 | 7 | 7 | 0 | 0 | 1.0 |

## 7. 失败与警告详情

### 7.1 未达到 translated 的 required 块（3 个）

| sample | 页 | 块 | 源文本/区域 | 状态 | 原因 |
| --- | --- | --- | --- | --- | --- |
| arxiv-1706.03762 | 4 | 11 | `)V\n(1)` | failed | no target text found in the mapped area |
| arxiv-1706.03762 | 4 | 17 | `dk\ni=1 qiki, has mean 0 and variance dk.` | failed | no target text found in the mapped area |
| arxiv-2409.19256 | 3 | 39 | `(b) HybridFlow` | failed | no target text found in the mapped area |

- attn 第 4 页 block 11 是独立公式 `(1)` 的尾部 `)V (1)`，被标注为 body；目标页附近仍有公式与编号 `(1)`，但映射区域没有 CJK，因此自动覆盖判 failed。
- attn 第 4 页 block 17 是页面底部脚注/公式续行，中文脚注已重排并存在（“为0、方差为1的独立随机变量...”），但源区域位置没有落入目标文本，自动覆盖判 failed（重排后位置偏移）。
- hybridflow 第 3 页 block 39 是图内小字号标签 `(b) HybridFlow`（5.6pt），目标页存在该标签/图内文字，但区域无中文，自动覆盖判 failed；保留原文区域未被算作翻译成功。

### 7.2 段落起始偏差 > 3% 的块（6 个）

| sample | 页 | 块 | start_offset_ratio |
| --- | --- | --- | --- |
| arxiv-1706.03762 | 4 | 16 | 0.227 |
| arxiv-2409.19256 | 1 | 23 | 0.0679 |
| arxiv-2409.19256 | 1 | 24 | 0.0484 |
| arxiv-2409.19256 | 3 | 68 | 0.0478 |
| arxiv-2409.19256 | 3 | 71 | 0.2208 |
| arxiv-2409.19256 | 3 | 76 | 0.046 |

### 7.3 公式/数字/引用编号发现

- arxiv-1706.03762: numeric pass（检查 386 个 token）；citations fail；formulas_math pass（检查 23 个符号类型）
  - page 7 token `18`: citation_number_omission — source [18] citation omitted in target; see citation check
  - page 7 token `4.5`: localized_unit_conversion — 4.5 million -> 450万 (value preserved with Chinese unit)
  - page 7 missing citations: ['[18]']
- arxiv-2409.19256: numeric pass（检查 789 个 token）；citations pass；formulas_math pass（检查 29 个符号类型）
  - page 16 token `1412.6980`: extraction_order_false_positive — digits present around reference [39] in target text extraction order; visually/textually present as 1412 / 6980
  - page 17 token `2312.12456`: extraction_order_false_positive — digits present around reference [73] in target text extraction order; visually/textually present as 2312 / 12456

### 7.4 BabelDOC 警告与网关用量

- arxiv-1706.03762: warning 行 41，Fallback to simple translation 20 次，same-as-input 18 次，长度校验回退 2 次，编辑距离回退 0 次，术语抽取 JSON 警告 1 次，翻译 JSON 解析回退 0 次，网关 HTTP 错误 0。完整日志见 `logs/arxiv-1706.03762.babeldoc.log`。
- arxiv-2409.19256: warning 行 127，Fallback to simple translation 62 次，same-as-input 51 次，长度校验回退 7 次，编辑距离回退 4 次，术语抽取 JSON 警告 0 次，翻译 JSON 解析回退 2 次，网关 HTTP 错误 0。完整日志见 `logs/arxiv-2409.19256.babeldoc.log`。

### 7.5 失败产物与空产物

- 期望输出 2 份，completed 2，失败翻译 []。
- 空文件: 无；截图 69 张，无效 0 张。
- 产物完整性明细见 `artifact-checks.json` / `failures/artifact-checks.json`。

## 8. 产物目录

- `environment.json`: 环境、BabelDOC、模型/上游（无凭据）
- `corpus.json` / `samples.sha256.json`: 授权样本来源、页数、SHA256
- `commands.json`: 实际命令（网关 token/API key 打码）
- `dependency-lock/`: 依赖版本与安装记录
- `outputs/`: 两份真实原位译文 PDF、运行 sidecar、网关用量日志
- `screenshots/`: 12 个核心页（每篇 6 页）的原文、译文、并排与局部裁图，共 69 张 PNG
- `page_mapping.json`、`metrics.json`、`formula_numeric_citations.json`、`artifact-checks.json`、`review.csv`
- `logs/`: BabelDOC 完整日志与安装日志
- `failures/`: 块失败、偏移、引用/数字发现、BabelDOC 警告汇总与产物检查

## 9. 未测与限制

- 未执行人工语义质量审查（>=50 片段）与人工严重版面审查，状态 `not_run`。
- 未运行边界样本和页范围探针，因为用户仅授权两份固定 PDF 外发；页映射通过完整译文的逐页几何/文本/标注块映射检查。
- 公式/数字/引用检查为自动文本抽取 + 人工抽查上下文；其中引文 [18] 丢失是真实失败，不是抽取误差。
- 本次为同一模型 `deepseek-v4.1-flash` 的真实调用结果；未用 mock 响应替代。

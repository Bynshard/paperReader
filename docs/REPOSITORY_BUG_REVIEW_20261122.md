# Moonlight 全仓缺陷审查

审查基线为 `1ea5c0e`。问题按功能编号。**已复现**表示在真实核心、真实 Electron、组件测试或协议替身上观察到结果。**故障注入**表示需要受控延迟或写入失败触发。**源码确认**表示可从实现追踪到结果，对应运行环境仍待补验。P0 优先处理数据一致性、意外传输和核心流程阻断。P1 为明显功能失效。P2 为局部兼容或诊断缺口。

## 01 本地 PDF 导入

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| LOCAL-01 | P0 | 已复现 | 源文件在计算哈希之后被替换。导入成功，库内内容是 B，版本记录及路径哈希仍是 A。之后真正的 A 被错误去重。哈希、解析、复制分别打开输入路径。[导入事务](../core/src/library.rs#L859) |
| LOCAL-02 | P0 | 已复现 | 正文索引写入失败时论文和版本回滚，正式目录仍有 PDF。两台真实 sidecar 经本地 WebDAV 同步后，接收端也有这份没有论文记录的 PDF。[文件入库](../core/src/library.rs#L885) · [同步扫描](../core/src/sync.rs#L291) |
| LOCAL-03 | P1 | 已复现 | PDF 自身没有 DOI，参考文献节唯一出现的 DOI 被当成本篇标识写库。自动元数据补全会使用这一错误标识。实测只检查写库，未请求在线注册服务。[标识提取](../core/src/pdfmeta.rs#L158) · [自动补全](../app/src/App.tsx#L329) |
| LOCAL-04 | P1 | 已复现 | 一条已写笔记的 BibTeX 题录和随后导入的同 DOI 本地 PDF 被拆成两条记录，与后续挂载附件规格不符。[实现规格](NEXT_STAGE_BUGS_AND_FEATURES_SPEC.md#L209) · [按文件哈希去重](../core/src/library.rs#L863) |
| LOCAL-05 | P1 | 已复现 | Electron 分两批导入，受控缩短第二批 RPC 超时。界面报整体失败，两批后来都写入。RPC 超时只取消等待，批处理丢失已经取得的结果。[IPC 超时](../app/electron/main.cjs#L166) · [批处理](../app/electron/import-batches.cjs#L2) |
| LOCAL-06 | P1 | 已复现 | 加密且需要密码的 PDF 和无页面 PDF 均计入成功。阅读器分别报 `No password given` 和 `Invalid page request.`，加密样本没有解锁入口。[导入校验](../core/src/pdfmeta.rs#L141) · [PDF 加载](../app/src/PdfPane.tsx#L866) |
| LOCAL-07 | P1 | 已复现 | 托管 PDF 丢失后，重导完好的原件仍返回重复，库内文件没有修复，创建备份也失败。[去重短路](../core/src/library.rs#L863) |
| LOCAL-08 | P1 | 故障注入 | 暂停 PDF 元数据进程，列表能读取，备份和同队列的导入继续等待。核心阻塞读子进程 stdout，没有单文件截止时间。恢复子进程后队列能前进。[阻塞读取](../core/src/pdfmeta.rs#L78) · [单写者](../core/src/main.rs#L305) |
| LOCAL-09 | P2 | 已复现 | 扩展名大写的有效 PDF 被 Rust 拒绝，Electron 拖拽路径接受相同扩展名。[后缀检查](../core/src/library.rs#L859) · [Electron 过滤](../app/electron/main.cjs#L471) |

正常路径已校验中文及空格文件名、文件选择取消、真实文件拖拽、改名去重、混合批次继续处理、正常两页的索引页码，以及恢复回收站条目时保留原笔记。

## 02 DOI 和 arXiv 导入

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| ID-01 | P0 | 已复现 | Crossref 返回正确 DOI 和标题，但链接指向另一篇有效 PDF。真实导入器和核心却返回成功，将该 PDF 与错误题录绑定。校验只覆盖元数据返回的 DOI 及文件头，最终写入不验证两者的对应关系。[解析校验](../app/electron/import-identifier.cjs#L415) · [写库](../app/electron/import-identifier.cjs#L541) |
| ID-02 | P1 | 已复现 | 先从本地导入无 DOI 的 PDF，再使用 DOI 导入相同字节。接口报告重复并返回 DOI，实际题录的 DOI 仍为空。[重复分支](../app/electron/import-identifier.cjs#L547) |
| ID-03 | P1 | 已复现 | 同一 DOI 返回两份字节不同的 PDF，入库后有两条记录拥有相同 DOI。导入同一 arXiv 编号的 v1 和 v2，同样产生两条主体记录，且两条记录均只保存不带版本号的 arXiv 编号。[arXiv 标识](../app/electron/import-identifier.cjs#L328) · [哈希去重](../core/src/library.rs#L863) |
| ID-04 | P2 | 已复现 | Crossref 第一条 PDF 链接返回 403，第二条可正常返回 PDF。导入只发第一条请求并中止。[候选选择](../app/electron/import-identifier.cjs#L391) · [下载入口](../app/electron/import-identifier.cjs#L539) |

以上用真实导入模块和 Rust 临时库验证，Crossref、arXiv 与出版社响应由测试替身提供。

## 03 BibTeX 和 RIS 导入及引文导出

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| BIB-01 | P1 | 已复现 | 两条标题完全相同、DOI 各自有效且明确不同的题录，导入报告一成功一重复，库中只留第一篇。[去重顺序](../core/src/bibliography.rs#L584) |
| BIB-02 | P1 | 已复现 | 同第一作者同年份的两篇文章导出成一模一样的 BibTeX 引用键。无作者和年份的记录生成空键 `@article{,`。[引用键生成](../core/src/library.rs#L2220) |
| BIB-03 | P2 | 已复现 | BibTeX 的 `@string` 宏未展开，期刊写入变量名。使用 `#` 连接带尾部空格的字段时，两段被拼成 `Concatenatedtitle`。[字段处理](../core/src/bibliography.rs#L170) · [条目处理](../core/src/bibliography.rs#L397) |
| BIB-04 | P2 | 已复现 | BibTeX 一个条目缺少结束括号时，后面另起一行的完整条目也丢失。测试两条记录，报告只列首条错误，后续未计入任何结果。[错误后的解析](../core/src/bibliography.rs#L400) |
| BIB-05 | P1 | 已复现 | RIS 的 `AU  - Doe, Jane` 回导后重新导出为两位作者 Doe 和 Jane。摘要的续行导入时被丢弃。[RIS 解析](../core/src/bibliography.rs#L437) · [RIS 导出](../core/src/library.rs#L2240) |

## 04 Zotero 迁移

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| ZOT-01 | P0 | 故障注入 | 同批两条不同 DOI 的记录引用同一份 PDF。令第一条写库失败，第二条仍计为成功且拥有版本记录，但版本路径已经不存在。回滚按复制者删托管文件，未检查同批成功项的引用。[复制](../core/src/zotero_local.rs#L245) · [失败后清理](../core/src/zotero_local.rs#L437) |
| ZOT-02 | P1 | 已复现 | Zotero 存储中的损坏 PDF 在解析前已复制进正式目录。导入报告该条失败，仍留下一份没有版本引用的托管文件。[复制与解析顺序](../core/src/zotero_local.rs#L245) |
| ZOT-03 | P1 | 已复现 | Zotero 高亮与下划线均计为迁移成功，两条最终全变成高亮。原始类型仍可在归档中查到，阅读器的原生批注记录丢失了样式。[导入类型](../core/src/zotero_local.rs#L315) · [插入批注](../core/src/zotero_local.rs#L399) |
| ZOT-04 | P2 | 已复现 | 旧 Zotero API 备用入口下载 PDF 后，遇到同 DOI 的纯题录便提前返回，既未挂载附件，也将结果计为已导入。下载副本继续留在临时目录。使用本地替身验证，正式桌面迁移走 SQLite 入口。[备用导入](../core/src/zotero.rs#L45) · [入库去重](../core/src/library.rs#L1834) |

仓库的 Zotero SQLite 集成测试已通过，覆盖迁移幂等性、只迁特定子树、链接附件、缺失文件修复、WAL 快照、导入后保护本地编辑和共享文件正常删除。

## 05 文献管理和检索

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| LIB-01 | P1 | 已复现 | 勾选 B、预览 A，Delete 提示并把 A 移入回收站。单项操作应使用勾选集合里实际的目标。[快捷键](../app/src/PaperTable.tsx#L253) |
| LIB-02 | P1 | 已复现 | 补充附件中的独有关键词可搜出论文，却没有摘要和定位。全文候选包括所有附件，摘要只查询主原文和最新一份译文。[摘要查询](../core/src/search.rs#L379) |
| LIB-03 | P2 | 已复现 | 创建根目录 Same，再在另一目录下创建子目录 Same。直接移动到根目录会被拒绝，删除父目录后却出现两个根目录 Same。合并目录的提升子目录路径也没有检查同级重名。[直接移动](../core/src/organization.rs#L19) · [删除及合并](../core/src/organization.rs#L37) |
| LIB-04 | P1 | 已复现 | 合并有同哈希源附件的两条记录后，历史问答被迁移，引用仍指向已被合并删除的版本 ID。用临时库构造共享文件关系，再执行真实问答历史保存和合并 RPC 验证。[版本重映射](../core/src/organization.rs#L359) · [问答迁移](../core/src/organization.rs#L385) |

## 06 PDF 阅读和 OCR

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| READ-01 | P0 | 已复现 | 1100、1280、1440、1600 宽度下，中间缩放区均被右侧工具覆盖。1440 下点击放大和适配页宽命中翻译全文。已归入统一体验修复，保留因误触发翻译任务产生的功能影响。[工具栏布局](../app/src/styles.css#L327) |
| READ-02 | P1 | 已复现 | 局部译文只含原文第 4–6 页时，读到原文第 5 页并切回原文，界面跳到第 1 页。切换保存位置时把译文子集页码当作原文页码。[保存位置](../app/src/Reader.tsx#L1149) |
| READ-03 | P1 | 已复现 | 同页 30 个命中只显示 20 个。实现还有全篇 300 个的静默上限。[文内检索](../app/src/PdfPane.tsx#L1056) |
| READ-04 | P1 | 已复现 | 扫描件 OCR 后文字已可选中，Ctrl+F 仍显示无匹配。查找只读取 PDF 的原生文本而未查询 OCR 结果。[文内检索](../app/src/PdfPane.tsx#L1065) |
| READ-05 | P1 | 已复现 | 显示对应原文第 5 页的局部译文时，译文实际在 PDF 第 2 页，点击强制 OCR 当前页报页码无效。对较小的原文页码，同一路径会把 OCR 写到错误的译文页。[OCR 调用](../app/src/Reader.tsx#L1289) · [页范围校验](../app/src/PdfPane.tsx#L1006) |
| READ-06 | P1 | 已复现 | 打开页面缩略图后切换原文附件，PDF 已切到新文件，原来已加载的缩略图仍是旧图。切换导航子页再回来才刷新。缩略图任务未依赖当前版本 ID。[缩略图任务](../app/src/ReaderNav.tsx#L132) |

## 07 批注 笔记及 PDF 导出

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| NOTE-01 | P0 | 已复现 | 用受控请求延迟让新版笔记先保存，旧版随后写回 SQLite。界面仍显示新版和已保存。前端只抑制旧响应，写接口无修订约束。[自动保存](../app/src/Reader.tsx#L1304) · [写入 RPC](../core/src/main.rs#L533) |
| NOTE-02 | P0 | 已复现 | 正常框选与持久化批注位置重合，旋转 90° 后该窗口偏移 609 像素。保存坐标未逆变换，显示时又旋转。[框选](../app/src/PdfPane.tsx#L1480) · [显示变换](../app/src/PdfPane.tsx#L776) |
| NOTE-03 | P1 | 已复现 | 新建下划线或删除线后，数据库样式都是高亮。RPC 创建入口忽略了前端传入的样式。[创建分发](../core/src/main.rs#L593) |
| NOTE-04 | P1 | 已复现 | 3 页局部译文有 3 条批注，标准 PDF 导出返回成功，结果 0 条。导出用了错误方向的页码映射。[导出映射](../core/src/pdf_export.rs#L171) |
| NOTE-05 | P1 | 已复现 | 内置 CropBox 的样本导出批注明显移位，只按 MediaBox 换算几何。没有版本 ID 的旧形态批注可列出，但导出查询漏掉。[几何](../core/src/pdf_export.rs#L95) · [导出查询](../core/src/library.rs#L1528) |
| NOTE-06 | P1 | 已复现 | 正在浏览 3 页译文时点击带批注 PDF 导出，Electron 报成功，实际生成了 8 页原文。导出入口始终提交原文版本。译文批注无法从这条用户路径导出。[Reader 导出目标](../app/src/Reader.tsx#L1271) |
| NOTE-07 | P1 | 已复现 | 写入一段笔记并等到已保存，再修改并立即正常关闭应用。重新打开同一 SQLite 库只看到旧内容。编辑器等待 600 毫秒才提交，主进程退出流程未先等待当前草稿落库。[自动保存](../app/src/Reader.tsx#L1304) · [应用退出](../app/electron/main.cjs#L584) |

## 08 翻译及任务

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| TR-01 | P0 | 已复现 | 真实 BabelDOC 0.6.2 对 15 页论文只译 3–4 页，产物保留 15 页，程序却按两页子集 `[2,3]` 入库并标为完成。阅读器把输出第一页当成原文第三页的译文。推理由本地替身提供。核心应核对实际输出页数与映射契约，并覆盖已存在的不一致记录。[命令参数](../core/src/engine.rs#L1574) · [发布版本](../core/src/library.rs#L1819) |
| TR-02 | P1 | 源码确认 | 任务中心的前往设置和检查引擎按钮依赖可选回调，App 未传入这些回调。[应用接线](../app/src/App.tsx#L671) · [任务动作](../app/src/TaskCenter.tsx#L62) |

## 09 AI 检索 流式传输及模型设置

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| AI-01 | P0 | 已复现 | 配置两个不同端点后，划词翻译发到问答端点。按应用实际传给 sidecar 的配置重启后，问答又发到翻译端点。使用两个本地替身验证，涉及真实服务时可能意外发送论文正文。[划词传输](../core/src/ai.rs#L1736) · [启动配置](../app/electron/translation-settings.cjs#L514) |
| AI-02 | P1 | 已复现 | 只有补充附件译文有目标词，主原文检索却按译文对应页取出不相关的主原文。检索范围没有按原文版本限制。[译文命中](../core/src/ai.rs#L356) · [归并](../core/src/ai.rs#L563) |
| AI-03 | P1 | 已复现 | 先生成补充附件导读，再请求主文档导读，得到同一份补充附件缓存。缓存按论文，未按源附件命中。[导读缓存](../core/src/ai.rs#L1465) |
| AI-04 | P1 | 已复现 | SSE 上游静默时，取消已确认但请求不结束，直到上游后续数据到达。上游只发半句后断流、未发结束标记时，也会作为成功保存到历史。[SSE](../core/src/engine.rs#L756) |

## 10 云同步和备份

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| SYNC-01 | P1 | 已复现 | 带附件冲突的库备份恢复后，冲突仍可见，正常再同步不会重拉，选择云端版本报文件不存在。已读提交和冲突记录在 SQLite 内，所需文件仅在未备份的缓存。[创建备份](../core/src/backup.rs#L37) · [跳过已读提交](../core/src/sync.rs#L245) · [冲突解决](../core/src/sync.rs#L327) |
| SYNC-02 | P2 | 已复现 | 目录删除和标签改名后，两端显示完成，接收端仍保留旧定义。关联已同步。现有文档列了全局删除限制，但接收端支持删除，发送端过滤了对应记录。[发送](../core/src/sync.rs#L285) · [行为说明](CLOUD_SYNC.md) |
| BACKUP-01 | P1 | 已复现 | 以仅链接模式迁移 Zotero 网页快照，原 HTML 引用旁边的图片。创建备份和恢复均报告成功。恢复库中的 HTML 仍有原图片引用，但图片文件缺失，附件状态却标为已复制。[归档附件备份](../core/src/backup.rs#L37) |

## 11 平板 局域网与 Android

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| PAD-01 | P0 | 已复现 | 默认非回环 HTTP 配对路径下，点击 AI 发送因浏览器没有 `crypto.randomUUID` 报错，后端收到 0 个问答请求。用 Chromium 按真实桥接方式验证。Android 真机待验。[生成请求 ID](../app/src/Reader.tsx#L1633) · [默认配对](../android/app/src/main/java/io/moonlight/pad/MainActivity.java#L163) |
| PAD-02 | P2 | 已复现 | 伴读端仍露出桌面专属导入入口，点后失败。未配对视图提供同一个不可用的导入入口。此项归入后续统一体验修复。[浏览器桥接](../app/src/api.ts#L220) · [库工具栏](../app/src/Library.tsx#L284) |
| PAD-03 | P2 | 源码确认 | 浏览器的文本导出通过当前文档的 Blob 生成下载并立即报告成功。Android 壳把下载地址交给外部应用，没有取出 Blob 内容或写文件的分支。引文与矩阵导出经过同一文本下载入口，需要 Android 真机区分触发下载和文件实际落地。[文本下载](../app/src/api.ts#L151) · [Android 下载处理](../android/app/src/main/java/io/moonlight/pad/MainActivity.java#L133) |

## 12 MCP 多论文综合及整理代理

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| MCP-01 | P2 | 已复现 | 仅以 MCP 模式启动并初始化，给一个不存在的库路径，进程创建新库、锁文件及三个子目录并报告正常。已有库的只读路径需保留，缺失路径应能明确辨别。[MCP 启动](../core/src/library.rs#L605) |
| MCP-02 | P1 | 已复现 | 用合成大文档索引验证，唯一命中位于第 20,000 个索引块之后。原文证据工具返回零条，并建议换关键词。SQL 先截取前 20,000 块，再按查询词匹配。[证据查询](../core/src/mcp.rs#L402) |
| SYN-01 | P1 | 已复现 | Rust 对比矩阵返回实际第 1 页，前端显示第 2 页，点击也请求打开第 2 页，Markdown 写作 `[p.2]`。真实核心响应经组件回放验证，现有前端测试用的是另一套零基页码契约。[核心契约](../core/src/synthesis.rs#L70) · [前端导出](../app/src/SynthesisModal.tsx#L45) · [跳转](../app/src/SynthesisModal.tsx#L185) |
| SYN-02 | P1 | 已复现 | 跨论文提问的完整问题作为矩阵列提交，核心把它截到 40 个字符。62 字测试问题的后半段从发给模型的提示词中消失。短维度名的限制也作用到了用户问题。[提交](../app/src/SynthesisModal.tsx#L95) · [限制](../core/src/synthesis.rs#L173) |
| AGENT-01 | P1 | 故障注入 | 分类计划分组提交。组件回放里第一组成功，第二组失败，弹窗显示整体失败，已成功项仍被选中，库列表没有刷新。重试时会再次提交已完成项。[应用循环](../app/src/LibraryAgentModal.tsx#L142) |

## 13 Python 入口 构建和发行

| 编号 | 优先级 | 证据 | 问题与复现 |
|---|---|---|---|
| REL-01 | P1 | 源码确认 | 安装包工作流移除了包内启动和交互检查，单测工作流只手动执行。现有 Windows 包内脚本仍按旧版 OCR 入口定位，需要跟随最新界面验证。[安装包工作流](../.github/workflows/validate.yml#L95) · [手动测试](../.github/workflows/tests.yml#L1) · [Windows OCR 脚本](../app/e2e/windows.mjs) |
| REL-02 | P2 | 已复现 | 原样运行可靠性脚本有三项失败，两个用例的假引擎文件名不符合检测，另一个外部 SQLite 连接没有 `han_bigrams`。临时副本修正测试准备后八项通过。[脚本](../scripts/test_release_reliability.py#L54) |
| REL-03 | P1 | 已复现 | 开发环境可选择 Python 后端或在缺 Rust 二进制时回退。Python sidecar 能正常启动和响应 ping，但编辑题录、保存阅读位置、任务列表和跨论文矩阵对应 RPC 均返回未知方法。[回退选择](../app/electron/main.cjs#L95) · [Python 分发](../moonlight/desktop.py#L886) |

## 规格中尚未接通的功能

| 功能 | 当前实现 | 规格 |
|---|---|---|
| 目录自动导出 BibTeX | 可手动导出选中文献。没有目录绑定目标文件和随库变更更新的入口。 | [文献输入输出](NEXT_STAGE_BUGS_AND_FEATURES_SPEC.md#L204) |
| 保存和重开跨论文报告 | 矩阵存在弹窗内存中，关闭后只能使用手动导出的 CSV 或 Markdown。没有报告记录和重开入口。 | [矩阵协议](NEXT_STAGE_BUGS_AND_FEATURES_SPEC.md#L255) |
| 整理 Agent 清理同义标签 | 当前支持归类、生成标签和一句话速记。没有同义标签合并的计划与应用分支。 | [整理 Agent](NEXT_STAGE_BUGS_AND_FEATURES_SPEC.md#L286) |

## 验证环境和交付范围

真实 Electron 验证在 Linux，包含生产资源、预加载桥和当前 Rust 核心。Linux 发行包已重新打包并校验 SHA-256，包内实测启动、导入并渲染论文，局域网首页和清单返回 200，PDF Range 请求返回 206。同步使用两个临时论文库及 rclone 本地 WebDAV。模型调用使用回环替身。

生产构建成功。285 项前端、99 项 Node、176 项默认 Rust 用例以及 15 项 Zotero 和本地云同步用例通过。4 项默认忽略的 Rust 搜索基准也另行执行通过，使用合成的磁盘 SQLite 数据和热缓存。另行通过实际 PDF 核心冒烟、Python 兼容读取、6 项旧故障回归和 3 项旧 AI 证据回归。旧故障脚本检查失败后能重试，LOCAL-02 检查失败当时是否遗留文件并被同步，两个断言覆盖不同时间点。

Codex 问答用协议替身重测了设置页登录流程、流式输出与证据回跳、取消生成以及重启后的历史和提供商恢复。重测时更新了临时脚本中的旧界面定位。真实账号登录与模型质量仍待实测。

当前 Windows MSI/ZIP 安装与升级、Android 真机及手写笔、真实模型供应商、真实第三方云账号需要实机或供应商环境。保留这些条件，不计作已通过。

复现观察值、测试替身范围和构建冒烟结果见配套记录。[复现记录](../artifacts/validation/repository-review-20261122/reproductions.json)

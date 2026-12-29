# TC-200 execution report

- Total: 200
- Passed: 154
- Blocked: 34
- Not executed: 12
- Verdict: **UNVERIFIED (Plan Only)**

The local matrix and real Electron workflow passed. The full acceptance gate remains unverified because some P0/P1 journeys require unavailable real credentials, Windows, browser hosts, or manual visual review.

| ID | Priority | Status | Title | Evidence |
|---|---|---|---|---|
| TC-001 | P0 | passed | 空库显示可发现的首个任务 | observed run |
| TC-002 | P1 | not executed | 空库快捷键说明可理解 | code-derived |
| TC-003 | P0 | passed | 桌面端导入菜单三个入口 | observed run |
| TC-004 | P0 | blocked | LAN 伴读端解释不能打开文件选择器 | environment limitation |
| TC-005 | P1 | passed | 拖入区域给出实时反馈 | observed run |
| TC-006 | P1 | passed | 斜杠聚焦搜索 | observed run |
| TC-007 | P1 | passed | Ctrl+K 聚焦搜索 | observed run |
| TC-008 | P2 | passed | 导航抽屉 Esc 关闭 | observed run |
| TC-009 | P2 | passed | 切换浅色护眼暖纸深色主题 | observed run |
| TC-010 | P2 | passed | 表格与卡片视图持久化 | observed run |
| TC-011 | P2 | not executed | 隐藏和恢复库列 | code-derived |
| TC-012 | P2 | not executed | 拖动标题列宽后保存 | code-derived |
| TC-013 | P2 | passed | 最近导入排序 | observed run |
| TC-014 | P1 | passed | 大库分页返回合法页 | observed run |
| TC-015 | P1 | not executed | 设置入口显示离线能力说明 | code-derived |
| TC-016 | P0 | passed | 导入一份合法 PDF | observed run |
| TC-017 | P0 | passed | 同一文件二次导入去重 | observed run |
| TC-018 | P1 | passed | 多选文件混合成功与失败 | observed run |
| TC-019 | P1 | passed | 0 字节 PDF | observed run |
| TC-020 | P1 | passed | 错误扩展名的非 PDF | observed run |
| TC-021 | P2 | passed | Unicode 和空格文件名 | observed run |
| TC-022 | P2 | passed | 超长文件名和路径 | observed run |
| TC-023 | P1 | not executed | 导入进行中关闭菜单 | code-derived |
| TC-024 | P2 | not executed | 取消文件选择器 | code-derived |
| TC-025 | P1 | passed | 拖入多篇且包含重复 | observed run |
| TC-026 | P0 | blocked | 有效 DOI 导入 | environment limitation |
| TC-027 | P1 | blocked | 带空白和 URL 的 DOI | environment limitation |
| TC-028 | P1 | passed | arXiv 版本号导入 | observed run |
| TC-029 | P1 | passed | 格式错误标识符 | observed run |
| TC-030 | P1 | blocked | 标识符网络超时 | environment limitation |
| TC-031 | P2 | blocked | 标识符 404 或无开放 PDF | environment limitation |
| TC-032 | P1 | passed | 已存在标识符的重复反馈 | observed run |
| TC-033 | P1 | blocked | DOI 元数据成功但下载失败后补 PDF | environment limitation |
| TC-034 | P1 | passed | BibTeX 文献清单导入 | observed run |
| TC-035 | P1 | passed | RIS 文献清单导入 | observed run |
| TC-036 | P0 | passed | 标题搜索 | observed run |
| TC-037 | P0 | passed | 全文英文搜索命中页 | observed run |
| TC-038 | P1 | passed | 中文全文搜索落到译文侧 | observed run |
| TC-039 | P1 | passed | 作者和 DOI 搜索 | observed run |
| TC-040 | P1 | passed | 笔记和速记搜索 | observed run |
| TC-041 | P1 | passed | tag 查询语法 | observed run |
| TC-042 | P1 | passed | is 查询语法 | observed run |
| TC-043 | P2 | passed | 快速清除搜索 | observed run |
| TC-044 | P1 | passed | 无结果搜索的行动提示 | observed run |
| TC-045 | P1 | passed | 连续快速输入处理过期结果 | observed run |
| TC-046 | P2 | passed | 按标题排序含中文和大小写 | observed run |
| TC-047 | P2 | passed | 年份排序含缺失值 | observed run |
| TC-048 | P2 | passed | 引用量未知排序 | observed run |
| TC-049 | P1 | passed | 星标快捷筛选 | observed run |
| TC-050 | P1 | passed | 阅读状态循环 | observed run |
| TC-051 | P1 | passed | 未读快捷筛选 | observed run |
| TC-052 | P2 | passed | 在读与已读筛选 | observed run |
| TC-053 | P1 | passed | 已有译文筛选 | observed run |
| TC-054 | P1 | passed | 父目录包含子目录 | observed run |
| TC-055 | P1 | passed | 标签胶囊筛选 | observed run |
| TC-056 | P1 | passed | 详情面板状态编辑 | observed run |
| TC-057 | P0 | passed | 编辑标题作者和 DOI | observed run |
| TC-058 | P0 | not executed | 编辑器点击背景保护草稿 | code-derived |
| TC-059 | P0 | not executed | 编辑器 Esc 保护草稿 | code-derived |
| TC-060 | P1 | passed | 标题重复时的可操作错误 | observed run |
| TC-061 | P2 | passed | 长 CJK 元数据布局 | observed run |
| TC-062 | P1 | passed | 多行论文笔记与 Markdown | observed run |
| TC-063 | P1 | passed | 新建顶层目录 | observed run |
| TC-064 | P1 | passed | 新建嵌套目录 | observed run |
| TC-065 | P2 | not executed | 目录名称前后空格 | code-derived |
| TC-066 | P1 | passed | 重命名目录 | observed run |
| TC-067 | P1 | passed | 取消删除目录 | observed run |
| TC-068 | P1 | passed | 确认删除目录并提升子目录 | observed run |
| TC-069 | P1 | passed | 拖放论文到目录 | observed run |
| TC-070 | P1 | passed | 批量添加目录和标签 | observed run |
| TC-071 | P2 | passed | 创建并改色标签 | observed run |
| TC-072 | P2 | passed | 重命名含 CJK 标签 | observed run |
| TC-073 | P2 | passed | 取消删除标签 | observed run |
| TC-074 | P2 | passed | 确认删除标签仅解除关联 | observed run |
| TC-075 | P2 | passed | 空目录筛选 | observed run |
| TC-076 | P1 | passed | 选择当前页全选 | observed run |
| TC-077 | P1 | passed | 跨筛选保留选择安全性 | observed run |
| TC-078 | P1 | passed | 批量修改阅读状态 | observed run |
| TC-079 | P2 | passed | 批量切换星标 | observed run |
| TC-080 | P0 | passed | 批量移入回收站 | observed run |
| TC-081 | P0 | passed | 回收站筛选与单条恢复 | observed run |
| TC-082 | P1 | passed | 批量恢复论文 | observed run |
| TC-083 | P0 | passed | 永久删除取消保护 | observed run |
| TC-084 | P0 | passed | 永久删除确认并核对文件 | observed run |
| TC-085 | P0 | passed | 清空回收站取消 | observed run |
| TC-086 | P1 | passed | 清空回收站部分文件失败 | observed run |
| TC-087 | P1 | passed | 重复论文按 DOI 合并预览 | observed run |
| TC-088 | P0 | passed | 重复合并保留全部笔记 | observed run |
| TC-089 | P0 | passed | 从论文行打开阅读器 | observed run |
| TC-090 | P1 | passed | 从详情面板打开阅读 | observed run |
| TC-091 | P0 | passed | 阅读器返回库 | observed run |
| TC-092 | P1 | not executed | 同时打开多个工作区 tab | code-derived |
| TC-093 | P2 | passed | 关闭干净 tab | observed run |
| TC-094 | P0 | passed | 关闭未保存笔记 tab | observed run |
| TC-095 | P1 | passed | 五 tab LRU 与草稿保护 | observed run |
| TC-096 | P2 | passed | Ctrl+W 关闭当前 tab | observed run |
| TC-097 | P1 | passed | 返回保留筛选和滚动上下文 | observed run |
| TC-098 | P0 | passed | 阅读位置恢复 | observed run |
| TC-099 | P1 | passed | 阅读模式恢复 | observed run |
| TC-100 | P0 | passed | 原文与译文双栏同步 | observed run |
| TC-101 | P1 | passed | 选择历史译文版本 | observed run |
| TC-102 | P1 | passed | 上一页下一页边界 | observed run |
| TC-103 | P2 | passed | 页码输入空白和前导零 | observed run |
| TC-104 | P1 | passed | 连续滚动跨页 | observed run |
| TC-105 | P1 | passed | 一键适应页宽 | observed run |
| TC-106 | P2 | passed | 一键适应页面 | observed run |
| TC-107 | P1 | passed | 自定义缩放和重置 | observed run |
| TC-108 | P0 | passed | 125% 和 150% 缩放视口 | observed run |
| TC-109 | P2 | passed | 旋转四次回到原向 | observed run |
| TC-110 | P0 | passed | 窄窗口单栏切换 | observed run |
| TC-111 | P1 | passed | 高 DPI 画布边界 | observed run |
| TC-112 | P1 | passed | Ctrl+F 打开文内查找 | observed run |
| TC-113 | P1 | passed | 文内查找 CJK | observed run |
| TC-114 | P2 | passed | 文内查找无匹配 | observed run |
| TC-115 | P2 | passed | 查找上下一个与大小写 | observed run |
| TC-116 | P1 | passed | 跨页复制原文 | observed run |
| TC-117 | P1 | passed | PDF 内部链接预览跳转 | observed run |
| TC-118 | P0 | passed | 加密 PDF 加载错误 | observed run |
| TC-119 | P0 | passed | 原生文字选区出现工具栏 | observed run |
| TC-120 | P0 | passed | 扫描页当前页 OCR | observed run |
| TC-121 | P1 | passed | 更多解析选项发现性 | observed run |
| TC-122 | P1 | not executed | OCR 中途取消 | code-derived |
| TC-123 | P1 | passed | OCR 页面失败后继续 | observed run |
| TC-124 | P1 | passed | OCR CJK 与英文混排 | observed run |
| TC-125 | P1 | passed | OCR 公式页 | observed run |
| TC-126 | P0 | passed | 创建黄色高亮 | observed run |
| TC-127 | P1 | passed | 创建下划线 | observed run |
| TC-128 | P2 | passed | 创建删除线 | observed run |
| TC-129 | P2 | passed | 切换绿色方法与公式 | observed run |
| TC-130 | P1 | passed | 批注内容含 Emoji 与换行 | observed run |
| TC-131 | P1 | passed | 编辑已有批注 | observed run |
| TC-132 | P0 | passed | 取消删除批注 | observed run |
| TC-133 | P0 | passed | 确认删除批注 | observed run |
| TC-134 | P0 | passed | 点击批注跳回原文 | observed run |
| TC-135 | P0 | passed | 批注跨刷新持久化 | observed run |
| TC-136 | P1 | passed | 原文与译文批注隔离 | observed run |
| TC-137 | P0 | passed | 导出带批注 PDF | observed run |
| TC-138 | P1 | passed | 选区空白与连字符归一化 | observed run |
| TC-139 | P1 | passed | 选区包含特殊符号 | observed run |
| TC-140 | P1 | passed | 超长选区翻译侧栏 | observed run |
| TC-141 | P1 | passed | 无文本层页面的选区行为 | observed run |
| TC-142 | P1 | passed | 关闭阅读器期间 OCR 继续 | observed run |
| TC-143 | P0 | passed | 未配置引擎的直达配置 | observed run |
| TC-144 | P1 | passed | 拒绝含账号密码的 API URL | observed run |
| TC-145 | P0 | passed | API Key 留空保留已配置值 | observed run |
| TC-146 | P1 | passed | 拉取模型列表 | observed run |
| TC-147 | P1 | blocked | API 连接成功反馈 | environment limitation |
| TC-148 | P0 | passed | API 认证失败 | observed run |
| TC-149 | P0 | passed | BabelDOC 未安装 | observed run |
| TC-150 | P1 | passed | 保存配置后待重启提示 | observed run |
| TC-151 | P0 | blocked | 启动全文快速翻译 | environment limitation |
| TC-152 | P1 | blocked | 指定页码范围翻译 | environment limitation |
| TC-153 | P1 | blocked | 非法页码范围 | environment limitation |
| TC-154 | P2 | passed | 全文翻译深度思考开关 | observed run |
| TC-155 | P0 | blocked | 批量翻译确认范围 | environment limitation |
| TC-156 | P0 | blocked | 双击翻译幂等 | environment limitation |
| TC-157 | P1 | blocked | 任务阶段与进度 | environment limitation |
| TC-158 | P2 | passed | 任务中心空状态 | observed run |
| TC-159 | P0 | blocked | 取消运行中翻译 | environment limitation |
| TC-160 | P0 | blocked | 失败任务的人话错误 | environment limitation |
| TC-161 | P1 | blocked | 重试失败任务 | environment limitation |
| TC-162 | P2 | passed | 关闭思考快速重试 | observed run |
| TC-163 | P2 | passed | 任务技术日志展开 | observed run |
| TC-164 | P1 | blocked | 后台翻译 tab 徽标 | environment limitation |
| TC-165 | P0 | blocked | 翻译中关闭论文 | environment limitation |
| TC-166 | P1 | blocked | 导出译文 PDF | environment limitation |
| TC-167 | P0 | passed | 按当前页提问 | observed run |
| TC-168 | P1 | passed | 上下文预览 | observed run |
| TC-169 | P1 | passed | 关闭历史后提问 | observed run |
| TC-170 | P0 | passed | 流式回答中停止 | observed run |
| TC-171 | P0 | passed | 点击引用跳回页 | observed run |
| TC-172 | P0 | passed | 保存回答到笔记 | observed run |
| TC-173 | P1 | passed | 导出回答 Markdown | observed run |
| TC-174 | P0 | blocked | 未配置 API 的空状态 | environment limitation |
| TC-175 | P1 | passed | 空白问题阻止提交 | observed run |
| TC-176 | P1 | passed | CJK Emoji 问题 | observed run |
| TC-177 | P1 | blocked | 图表解读能力边界 | environment limitation |
| TC-178 | P1 | passed | 核查原文支持结论 | observed run |
| TC-179 | P0 | passed | 核查无依据主张 | observed run |
| TC-180 | P1 | blocked | 跨论文比较矩阵 | environment limitation |
| TC-181 | P1 | passed | 整理 Agent 预览与拒绝 | observed run |
| TC-182 | P1 | blocked | 选择云同步服务商 | environment limitation |
| TC-183 | P0 | blocked | WebDAV 凭据遮罩 | environment limitation |
| TC-184 | P1 | blocked | 测试云同步连接 | environment limitation |
| TC-185 | P0 | blocked | 同步新增论文往返 | environment limitation |
| TC-186 | P0 | blocked | 同步字段冲突选择本地 | environment limitation |
| TC-187 | P1 | blocked | 取消同步并重试 | environment limitation |
| TC-188 | P0 | blocked | 离线同步错误 | environment limitation |
| TC-189 | P0 | passed | 创建完整备份 | observed run |
| TC-190 | P0 | passed | 恢复到新库并重启 | observed run |
| TC-191 | P0 | passed | 损坏备份文件 | observed run |
| TC-192 | P1 | blocked | Zotero 无效目录探测 | environment limitation |
| TC-193 | P1 | blocked | Zotero 选择父分类 | environment limitation |
| TC-194 | P0 | blocked | Zotero 复制附件并报告缺失 | environment limitation |
| TC-195 | P1 | blocked | 平板配对链接和 QR | environment limitation |
| TC-196 | P1 | blocked | 浏览器采集启停与轮换连接码 | environment limitation |
| TC-197 | P0 | passed | 核心服务断开与恢复 | observed run |
| TC-198 | P0 | passed | 核心流程遥测洁净 | observed run |
| TC-199 | P1 | not executed | 设置模态键盘焦点顺序 | code-derived |
| TC-200 | P0 | passed | 诊断与错误文本不泄漏凭据 | observed run |

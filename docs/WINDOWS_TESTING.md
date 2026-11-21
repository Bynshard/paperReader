# Windows 测试包与 GitHub CI

CI 构建 Windows x64（ZIP + MSI）和 Android 平板 APK，触发方式为 **main 分支 push、`v*` 标签和手动运行**；文档/产物目录的 push 不会触发。编译和打包在 GitHub 的 Windows Server 2025 / Ubuntu runner 执行，本地无需运行构建。

> 为节省 GitHub Actions 免费额度，安装包工作流**不再自动运行测试**。单元/集成测试改为手动的 **Tests (manual)** 工作流（Actions → Tests (manual) → Run workflow），或按文末命令在本地/发布前执行。

## 下载和使用

1. 优先从 [GitHub Releases](https://github.com/Bynshard/paperReader/releases) 下载 Windows MSI（推荐）或 ZIP；普通提交的测试包可按以下步骤从 Actions 下载。
2. 打开仓库的 **Actions → Installers (MSI + APK)**，选择绿色通过的运行。
3. 在 **Artifacts** 下载 `Moonlight-windows-x64-运行编号`（ZIP、MSI 及 SHA-256）和 `Moonlight-android-pad-运行编号`（APK 及 SHA-256）；运行摘要也提供本次下载链接。产物保留 14 天。
4. Windows 直接运行 `Moonlight-0.1.0-windows-x64.msi` 安装；或解压 artifact 中的 ZIP，进入 `Moonlight-win32-x64` 运行 `moonlight.exe`。请保留整个目录，不要只复制 EXE。
5. Android 平板安装 `Moonlight-0.1.0-pad-debug.apk`（debug 签名测试包，需允许“安装未知来源应用”）。首次打开后，粘贴桌面端「设置 → 平板伴读」里的配对链接；APK 只是局域网 PWA 外壳，论文库仍保存在桌面端。

ZIP 同时提供 SHA-256 文件与构建清单。每次包的文件名包含项目版本，artifact 名包含运行编号，构建清单记录提交 SHA，便于区分不同提交。

这是未签名的 Windows 10/11 x64 测试版，系统可能显示未知发布者提示。CI 的 Windows Server 环境通过不替代用户 Windows 桌面的账号、系统凭据与长期使用验收。

## 可以测试的功能

- 导入 PDF、去重、检索、排序、编辑元数据、分类与标签、笔记。
- 原生菜单栏为中文（文件/编辑/视图/窗口/帮助），含打开论文库目录、缩放、全屏、开发者工具与“关于”；标题栏与窗体菜单不再出现 Electron 默认英文项。
- PDF 阅读、文本选区、划线批注、重启后保存状态。
- 在“设置与状态”点击“通过浏览器登录 Codex”，完成认证后选择“Codex 账号额度”，测试问答、总结、选段翻译、停止生成和回答保存。
- 任务中心、完整备份、恢复到新库。
- 包内带有 Electron、PDF.js、Windows Rust 核心、rclone 与官方 Codex App Server。上述基础功能无需另装 Node、Rust、Python 或 Codex CLI。
- 整篇 PDF 保留版式翻译仍使用 BabelDOC，需另外安装引擎并配置模型；本包没有捆绑 Python、BabelDOC 模型及其全部依赖。

实际论文库路径在“设置与状态”中查看。先使用测试论文库，体验和迁移验证后再接管原库；恢复功能会创建新库并保留旧库。

## CI 的构建与产物门槛

安装包工作流为 `.github/workflows/validate.yml`，包含 Windows 与 Android 两个构建 job，标签发布 job 汇总两者；自动测试不在其中：

1. 安装 Node 22、Python 3.11、Rust 1.99.1；使用锁文件安装依赖。
2. 原生编译 Windows x64 核心，使用静态 CRT；不使用 Linux 交叉编译工具。
3. 使用缓存下载固定版本 rclone、官方 Codex App Server 和自包含 BabelDOC（缓存 `tools/windows`，源码/依赖哈希变化时重建）。
4. 生成带 ASAR 的 Windows ZIP；配置证书时先签名 `moonlight.exe`/`moonlight-core.exe`，再压缩并计算校验和。
5. 使用 WiX Toolset 3 从已打包目录生成 MSI；配置证书时签名 MSI 后再计算 SHA-256。
6. Android job 安装 JDK 17、Android SDK 35、Gradle 8.9，构建 `android/` WebView 外壳；配置 keystore 时产出 release APK + AAB，否则 debug APK。
7. 上述构建成功才上传 ZIP/MSI/APK/AAB。测试（Rust/Vitest/Node 协议）改由手动 **Tests (manual)** 工作流运行，避免每次安装包构建都消耗 Windows 分钟。

手动测试工作流 `.github/workflows/tests.yml` 仅在 `workflow_dispatch` 触发，执行：

```powershell
cargo test --manifest-path core/Cargo.toml --release --locked --target x86_64-pc-windows-msvc
npm --prefix app test
```

CI 不打开浏览器认证、不调用收费模型、不访问真实论文库或真实云账户。它不能替代你在 Windows 桌面上的人工体验、账户认证和真实服务验证。

Windows 测试中已避开 shell glob 和 `.cjs` shebang，原生 helper 与同步进程隐藏控制台窗口；官方 App Server 直接使用 EXE，不依赖 npm 的 `.cmd` 启动脚本。

## 如遇失败

- 构建失败：查看 Actions 中第一个红色步骤的日志；安装包工作流不再产出 `windows-checks` 诊断 artifact。
- 软件启动或操作失败：记录对应 artifact 的运行编号、Windows 版本、触发步骤和错误提示。资料管理失败与“尚未配置全文翻译引擎”应分别记录。
- 发布前需要回归时，手动运行 **Tests (manual)** 工作流或在本机执行测试命令。

## 发布新版本

先将 `app/package.json`、锁文件及核心版本更新为一致的版本号，提交后推送对应的 `v版本号` 标签。标签触发 Windows + Android 安装包构建，成功后自动创建预发布 Release，上传 ZIP、MSI、APK/AAB、各自 SHA-256 和构建清单；标签必须与包版本一致。普通 main 分支提交仅上传 Actions artifact。测试不会随标签自动运行，发布前请手动触发 **Tests (manual)** 或本地跑全套回归。

APK 默认是 debug 签名的 WebView 外壳；配置 `ANDROID_KEYSTORE_*` secrets 后为 release 签名 APK + AAB。正式商店分发仍需隐私政策/权限说明，并评估 WebView 外壳的审核风险。签名、分发与独立 Android 客户端路线见 [SIGNING_AND_ANDROID_DISTRIBUTION.md](SIGNING_AND_ANDROID_DISTRIBUTION.md)。

Windows 代码签名：配置 `WINDOWS_SIGN_PFX_BASE64` / `WINDOWS_SIGN_PFX_PASSWORD` 后，CI 会签名 `moonlight.exe`、`moonlight-core.exe` 与 MSI；未配置时自动跳过并产出未签名测试包。公共 CA 的 HSM/EV 证书建议接 SignPath/Azure Trusted Signing。

Android release 签名：配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 后，CI 产出 release APK + AAB；否则回退 debug APK。`versionCode` 自动使用 run number。

## 当前测试包状态（2026-11-01）

[Windows CI #6](https://github.com/Bynshard/paperReader/actions/runs/41306172222) 对应 `744431d`，完整检查通过。包内包含翻译 API/模型/BabelDOC 路径设置、分层目录/批量标签/速记、增强列表、Markdown、正文解析和本地 OCR、问答上下文范围与预览。

前次 #5 因 ASAR 路径分隔符检查误报 OCR 文件缺失；已修复并加入正斜杠/反斜杠回归。#6 已实际运行包内 OCR 引擎、检查识别证据和可选择文字层。

新增功能目前在 [Actions #6 测试包](https://github.com/Bynshard/paperReader/actions/runs/41306172222/artifacts/13083706259)，尚未更新旧 `v0.1.0` Release。不能只按 ZIP 内的 `0.1.0` 文件名判断是否含新功能，需核对清单中的提交 SHA。完整剩余工作与正式交付门槛见 [PRODUCT_READINESS.md](PRODUCT_READINESS.md)。

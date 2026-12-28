# Windows 便携包与 GitHub CI

CI 只构建 Windows x64 便携 ZIP，触发方式为 `main` 分支 push、`v*` 标签和手动运行。文档、产物目录、样本目录的 push 不会触发构建。编译和打包在 GitHub Windows Server 2025 runner 执行。

## 下载和使用

1. 打开仓库的 **Actions → Portable Windows ZIP**，选择绿色通过的运行。
2. 在 **Artifacts** 下载 `Moonlight-windows-portable-运行编号`。其中包含 ZIP、SHA-256 文件和构建清单，产物保留 14 天。
3. 解压 ZIP 后运行 `Moonlight-win32-x64/moonlight.exe`。请保留整个目录，不要只复制 EXE。

这是未签名的 Windows 10/11 x64 测试版，系统可能显示未知发布者提示。配置 `WINDOWS_SIGN_PFX_BASE64` 和 `WINDOWS_SIGN_PFX_PASSWORD` 后，CI 会在压缩前签名桌面端、Rust 核心、rclone 和 BabelDOC 启动器。

## 包含内容

- Electron 桌面端、PDF.js 阅读器和离线 OCR 资源。
- Windows Rust 核心、rclone 和官方 Codex App Server。
- 自包含 BabelDOC 运行时，含嵌入式 Python 和固定依赖，用于离线启动整篇 PDF 版式翻译。首次翻译仍需在设置中配置模型，模型文件会按需下载到用户目录。

## CI 的构建步骤

工作流位于 `.github/workflows/validate.yml`。它只负责生成可下载的便携包，不运行单元测试、集成测试、浏览器测试、Android 构建或 MSI 构建。

1. 安装 Node 22、Python 3.11 和 Rust 1.99.1，使用锁文件安装打包依赖。
2. 编译静态 CRT 的 Windows x64 Rust 核心。
3. 下载固定版本的 Windows 运行时和自包含 BabelDOC，缓存键由源码与依赖哈希决定。
4. 生成带 ASAR 的便携 ZIP。OCR 只保留 LSTM 核心的基线、SIMD 和 relaxed-SIMD 变体。BabelDOC 运行时会删除测试、示例、Python 缓存和字节码，保留运行所需的类型存根和包元数据。
5. 上传一个 `Moonlight-windows-portable-*` artifact，以及 ZIP 的 SHA-256 和 manifest。

本地需要回归时，仍可按项目根目录的测试文档执行 `cargo test`、`npm --prefix app test` 和 `npm --prefix app run build`。这些命令不属于 CI 打包工作流。

## 发布

`v*` 标签现在也只触发便携 ZIP 构建，不再自动生成 MSI、APK 或 GitHub Release。正式发布前请手动下载 artifact，校验 SHA-256，并在 Windows 10/11 x64 上启动和体验。

# Windows x64 快速开始

1. 下载 Releases 中的 `VlogCut-3.1.0-rc.1-Windows-x64.zip`，不是 GitHub 自动生成的 Source code。完整解压到自己的可写文件夹，不要在压缩包里运行。
2. 双击 `VlogCut.exe`。已包含 Node.js 和自包含桌面运行时，不需要 npm 或 .NET SDK。首次使用请同意从 GitHub 下载约 109 MB 的 FFmpeg 工具，应用对固定版本执行 SHA-256 校验。下载完成后可离线剪辑。请预留至少 1 GB，媒体与导出另计。
3. 网络不通时，另从 https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/ffmpeg-8.1.1-essentials_build.zip 下载，保持原文件名，将整个 ZIP 放到 `VlogCut.exe` 同目录，重新打开即可。不要替换为来源不明的程序。
4. 建议使用 Windows 11 x64。缺少 WebView2 时尝试使用默认浏览器，使用期间请保留启动窗口。程序没有代码签名，请核对官方仓库与 SHA256SUMS.txt，遵守系统安全提示。
5. 在 Studio 新建工程，导入素材、编辑、保存与导出。工程默认位于 `projects`。升级时先备份工程，再解压到新目录。不要覆盖已有工程。
6. 可选：首次初始化完成后，在 Studio 的 AI 接入界面复制 MCP 配置，连接支持 MCP 的客户端。不含模型或付费额度。不使用 Agent 也能手动编辑。只对可信客户端授权，首次试验请使用副本。

## 发行边界

项目代码为 MIT。Windows 发布包不附带 FFmpeg 或 FFprobe；它们由用户确认后从 Gyan 上游独立下载，许可、源码及构建信息见上游原始压缩包和 https://www.gyan.dev/ffmpeg/builds/ 。内置的 Node.js、.NET、WebView2 SDK 及 npm 组件保留各自许可，见 licenses 文件夹。WebView2 Runtime 不随包分发。

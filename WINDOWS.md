# Windows x64 快速开始

1. 使用测试版 `VlogCut-3.1.0-rc.2-Windows-x64.zip`，不是 GitHub 自动生成的 Source code。完整解压到自己的可写文件夹，不要在压缩包里运行。
2. 双击 `VlogCut.exe`。已包含 Node.js 和自包含桌面运行时，不需要 npm 或 .NET SDK。首次使用请同意从 GitHub 下载约 109 MB 的 FFmpeg 工具，应用对固定版本执行 SHA-256 校验。下载完成后可离线剪辑。请预留至少 1 GB，媒体与导出另计。
3. 网络不通时，另从 https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/ffmpeg-8.1.1-essentials_build.zip 下载，保持原文件名，将整个 ZIP 放到 `VlogCut.exe` 同目录，重新打开即可。不要替换为来源不明的程序。
4. 建议使用 Windows 11 x64。缺少 WebView2 时尝试使用默认浏览器，使用期间请保留启动窗口。程序没有代码签名，请核对官方仓库与 SHA256SUMS.txt，遵守系统安全提示。
5. 在 Studio 新建工程，导入素材、编辑、保存与导出。工程默认位于 `projects`。升级时先备份工程，再解压到新目录。不要覆盖已有工程。
6. 可选：首次初始化完成后，在 Studio 的 AI 接入界面复制 MCP 配置，连接支持 MCP 的客户端。不含模型或付费额度。不使用 Agent 也能手动编辑。只对可信客户端授权，首次试验请使用副本。

## RC2 首次使用

- 下载中断后，重新打开并同意继续即可从断点恢复（上游不支持时从头下载）。网络受限时选择离线 ZIP；不会自动上传工程。程序校验 8.1.1 固定版本，不能换用其他版本的可执行文件。
- 手动剪辑可直接跳过接入。点击 AI 接入，查看 FFmpeg、FFprobe 和本机 MCP 握手结果，核对工作台地址与项目路径。仅检测配置目录，不保证客户端已安装或已经连接。
- 选择 Codex 或 Antigravity，核对路径后明确确认。Codex 优先使用 CODEX_HOME；Antigravity 使用 .gemini/config。不同布局请复制配置手动合并。配置与剪辑 Skill 只写入所选目标，已有同名或冲突内容拒绝覆盖。
- 完成后重启客户端，请它执行 vlog_list_projects，确认模式和工程。迁移程序前可先点恢复原配置。配置、备份或新增 Skill 已被修改时不自动覆盖，请自行核对同目录 .vlogcut-backup 文件，勿分享备份。
- 命令行仅预览：setup-agents；安装或恢复须显式指定 --apply 或 --restore 并加 --target codex 或 --target antigravity。

## 发行边界

项目代码为 MIT。Windows 发布包不附带 FFmpeg 或 FFprobe；它们由用户确认后从 Gyan 上游独立下载，许可、源码及构建信息见上游原始压缩包和 https://www.gyan.dev/ffmpeg/builds/ 。内置的 Node.js、.NET、WebView2 SDK 及 npm 组件保留各自许可，见 licenses 文件夹。WebView2 Runtime 不随包分发。

## DeepSeek Harness 桌面版与 Claude Code

先启动一次对应客户端，让其创建配置目录，然后完全退出。打开 VlogCut → AI 接入 → 选择客户端，确认显示的文件路径和工作台地址正确后再写入。重启客户端，让它调用 `vlog_list_projects` 核对模式及工程。未识别目录时只用手动配置，不要把示例路径直接当成真实路径。

- **DeepSeek Harness**（CLI 参数 `--target dsh`）：默认在 `~/.dsh/profiles/desktop/cordis.patch.yml` 追加 `@deepseek-ai/dsh-mcp-manager/server` 独立行，不重写继承服务集合。Skill 位于 `~/.dsh/skills/vlogcut`，可用 `DSH_HOME` 改变根目录。要求当前桌面版本支持该插件；仅针对 desktop，不修改 web 或 headless。已有同名服务请先在客户端检查，不要重复添加。
- **Claude Code**（`--target claude`）：添加用户级 `~/.claude.json` 的 `mcpServers.vlogcut` 与 `~/.claude/skills/vlogcut/SKILL.md`，支持 `CLAUDE_CONFIG_DIR`。不写 Claude Desktop。用 `/mcp` 检查连接。只管理自己的条目，不备份整份账户文件；恢复时保留其他客户端状态。请勿分享配置文件。
- 通过「恢复原配置」或 `setup-agents --restore --target dsh` / `setup-agents --restore --target claude` 撤销。DSH 补丁或已安装 Skill 被改动时请手动合并。配置成功不代表外部模型已经看过或听过视频。

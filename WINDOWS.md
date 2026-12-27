# VlogCut Beta 2 · Windows 使用教程

**第一次用，先剪两段测试视频。** 能播放、保存、导出后，再接入 AI。这样遇到问题时，容易分清是媒体组件还是 Agent 连接出了问题。

## 1. 下载与启动

### 方式一：Windows 安装程序（推荐）

1. 打开 [Beta 2 发布页](https://github.com/yangzhiganlu816/VlogCut/releases/tag/v3.1.0-beta.2)，在 Assets 里下载 **`VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe`**。
2. 推荐 Windows 11 x64，先预留至少 1 GB（素材、缓存和导出另算）。双击运行安装向导（**无需管理员权限**，默认安装到 `%LOCALAPPDATA%\Programs\VlogCut`，可在向导中改为 D 盘或 E 盘）。
3. 自动创建开始菜单快捷方式与可选桌面快捷方式，并支持在 Windows「应用 / 已安装的应用」中管理；**覆盖升级或卸载都会安全保留 `projects/` 工程目录**。此测试版未签名，请对照发布页校验值并遵守系统安全提示。

### 方式二：绿色便携版（免安装）

1. 在发布页下载 `VlogCut-3.1.0-beta.2-Windows-x64.zip`（名称含 `source` 的是源码，不能直接双击运行）。
2. 右键 ZIP → **全部解压** 到自己的可写文件夹。保留 `bin`、`app`、`assets`、`integrations` 等子目录，不要单独移动 EXE。

### 首次启动初始化

1. 从桌面快捷方式或目录内的 `VlogCut.exe` 启动。首次启动会询问是否下载 FFmpeg 8.1.1（约 109 MB），选「是」后等待校验。中断后可重新打开续传；初始化完成后，手动剪辑无需联网。无需另外安装 Node.js、npm 或 .NET SDK。
2. 看到带有「媒体素材」、预览区和时间轴的工作台，说明启动成功。如需将渲染缓存放到其他盘，可在启动命令前设置 `VLOGCUT_CACHE_DIR` 或使用 CLI `--cache-dir <目录>`。

**网络慢或离线？** 在网络可用的电脑下载 [FFmpeg 8.1.1 原始 ZIP](https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/ffmpeg-8.1.1-essentials_build.zip)，不要解压，放到 `VlogCut.exe` 旁边后启动；也可拒绝在线下载，在下一步选择离线 ZIP，程序会验证 SHA-256。

**可选：核对下载文件**（在下载目录打开 PowerShell）：

```powershell
Get-FileHash .\VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe -Algorithm SHA256
Get-FileHash .\VlogCut-3.1.0-beta.2-Windows-x64.zip -Algorithm SHA256
```

与发布页 `SHA256SUMS.txt` 中对应行比较；若不同，请勿运行。

## 2. 不用 AI，先做一条小样

1. 点击左上角工程名旁的 **＋**，输入 `first-cut` 并点「创建」。确认顶部当前工程，不要误改演示项目。
2. 在「媒体素材」点 **导入素材**，选两段短视频拖入主视频轨。
3. 播放一次，选中镜头可在右侧微调入出点、调色、字幕预设（推荐中文防孤字 `subtitle-pill-cn` 或无框映画 `subtitle-cinema-cn`）和音量。
4. 点 **保存工程**（`Ctrl+S`）。切到其他工程再切回确认保存生效。
5. 右上角点 **导出 → 导出 MP4**。默认优先自动选择显卡硬件编码（NVIDIA `h264_nvenc` / `hevc_nvenc`）并启用 1080p 分段 Smart Render 加速复用。默认工程目录位于便携目录下的 `projects/`；备份时请复制整个工程文件夹（含 `.vlogcut`）。

## 3. 接入你自己的 Agent（16 款主流客户端 + 通用 MCP）

VlogCut 不附带模型、API Key 或订阅额度。**提示词发到外部 Agent 的聊天框，不是 VlogCut 里。**

先安装并运行一次目标客户端，再完全退出。打开 VlogCut → 右上角 **AI 接入** → 检查 FFmpeg、FFprobe 与 MCP 工具数（应为 `12` 个工具）→ 选择已检测到的客户端（或展开「更多支持的主流客户端」）→ 核对路径并确认写入 → 重启客户端。

| 分类 | 支持一键接入的客户端 |
|---|---|
| **国内主流（7 款）** | DeepSeek Harness、Trae（CN / 国际版双变体）、Qwen Code、Kimi Code（新 / 旧版双目录）、CodeBuddy、Qoder（国际 / CN）、iFlow CLI |
| **国际主流（9 款）** | Codex、Claude Code、Gemini CLI、OpenCode、Antigravity、Cursor、Windsurf、VS Code、Claude Desktop |
| **通用 / 其他客户端** | 选择「通用 / 其他 Agent」：一键复制标准 JSON（`mcpServers`）、VS Code（`servers`）、OpenCode（`mcp local`）、TOML（`mcp_servers`）、环境变量或通用剪辑指令；也支持 `bin\vlogcut-cli.exe setup-agents --apply --target generic --config-path <配置文件>` |

> 双版本客户端（Trae CN/国际版、Kimi 新/旧版、Qoder 国际/CN）在存在已有安装记录时均可准确识别与一键恢复，路径变化后须先刷新再确认写入，防止误写目标。

**检查连接**（发给外部 Agent）：

> 请调用 VlogCut 的 vlog_list_projects。只告诉我连接模式、工作台地址和工程名称，不要改动工程。如果找不到工具，请直接说明，不要模拟结果。

返回 `live-studio` 且能看到 `first-cut` 才表示连上当前桌面工作台。

## 4. 让 Agent 按风格库剪辑，同时保护你的修改

VlogCut Beta 2 内置 **12 套本地风格提示词卡（L0–L3）** 与 **4 个按需休眠模块**，外部 Agent 握手时自动获得路由索引：

- **第一步：只看素材，不改时间轴**
  > 用 VlogCut 检查 first-cut，只做初检。先观察真实画面和声音，再告诉我它最适合哪一套本地风格卡（不要加多余文字或彩框），暂不改动时间轴。
- **第二步：先看预演，确认再应用**
  > 按你刚才推荐的风格整理一条约 20 秒的横屏记录，先给我可播放的预演和备选镜头，确认前不要应用到时间轴。
- **第三步：你在 Studio 手改后让 AI 接着改**
  > 我刚在 Studio 里手动微调并锁定了几段镜头，请先调用 timeline.catch_up 读取我的修改和批注，只做局部增量调整，不要覆盖我的修改。

## 5. 本地风格知识库与安全更新（默认纯离线）

VlogCut 采用三层隔离目录，**默认纯离线运行，绝不静默后台联网**：

1. **出厂内置层**（`assets/editorial-knowledge/`）：随软件包提供，断网满血可用。
2. **官方校验更新层**（`~/.vlogcut/knowledge-packs/official/`）：仅在你手动触发时从官方 GitHub 清单（`https://raw.githubusercontent.com/yangzhiganlu816/VlogCut/main/assets/skills-manifest.json`）拉取，先经 **SHA-256 校验 + 防冲突与防外部框架污染闸门**，通过后才原子切换。
3. **用户自定义层**（`~/.vlogcut/knowledge-packs/custom/`）：存放你用「参考片学风格」沉淀的风格卡，官方更新与回滚**永不触碰**。

**两种操作方式**：
- **桌面端**：打开「AI 接入」→ 展开底部 **「本地风格知识库与安全更新（默认离线）」** → 可填写可选代理或自定义镜像清单 URL → 手动点「检查 GitHub 更新」→ 确认变更后点「校验并应用更新」；随时可点「回滚版本」。
- **命令行（CLI）**：
  ```powershell
  .\bin\vlogcut-cli.exe skills status
  .\bin\vlogcut-cli.exe skills check --proxy http://127.0.0.1:7890
  .\bin\vlogcut-cli.exe skills update --proxy http://127.0.0.1:7890
  .\bin\vlogcut-cli.exe skills rollback
  # 也可设置 VLOGCUT_SKILLS_REGISTRY_URL 指向自己的镜像清单，或用 --to-factory 回退至出厂内置库
  ```

## 6. 常见问题、缓存与升级

| 现象 | 解决方法 |
|---|---|
| 启动失败或目录不可写 | 确认完整解压到可写目录；日志位于 `%LOCALAPPDATA%\VlogCut\logs`。 |
| C 盘空间偏小，缓存想放 D/E 盘 | 启动前设置环境变量 `VLOGCUT_CACHE_DIR=D:\VlogCut-Cache` 或 CLI 传 `--cache-dir <目录>`；用 `bin\vlogcut-cli.exe doctor` 可查看各盘剩余空间预警。 |
| 某客户端提示已有旧版配置 | 退出客户端后在「AI 接入」点「恢复原配置」，刷新后再重新接入；升级 Beta 2 后建议刷新一次以同步新版 `SKILL.md` 与 `director-protocol.md`。 |
| GitHub 检查风格库超时 | 国内网络请在面板或 CLI 填写可用代理（如 `--proxy http://127.0.0.1:7890`），或继续纯离线使用内置 40 份知识卡。 |
| 导出时提示画面空隙 | 先取消并核对空隙时间段；如是有意黑场留白再确认继续。 |

**从 Beta 1 升级到 Beta 2**：先备份 `projects/` 与客户端配置，将 Beta 2 解压到新目录，确认可正常打开工程副本并播放导出后，再在「AI 接入」刷新客户端 Skill 副本。

**隐私与反馈**：不要在公开 Issue 中上传私人视频、API Key 或未脱敏配置；优先使用合成素材复现问题并注明系统与版本。

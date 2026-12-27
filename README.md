# VlogCut Beta 2

**让 AI 帮你粗剪，把时间轴留给自己。**

[下载 Windows 安装程序 (.exe，推荐)](https://github.com/yangzhiganlu816/VlogCut/releases/download/v3.1.0-beta.2/VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe) · [绿色便携版 (.zip)](https://github.com/yangzhiganlu816/VlogCut/releases/download/v3.1.0-beta.2/VlogCut-3.1.0-beta.2-Windows-x64.zip) · [Windows 使用教程](WINDOWS.md) · [更新日志](CHANGELOG.md) · [反馈问题](https://github.com/yangzhiganlu816/VlogCut/issues) · [MIT](LICENSE)

VlogCut 是一款**免费开源、本地优先、面向外部 AI Agent** 的 Windows 视频剪辑工作台。它不内置本地大模型，也不绑定任何云端订阅——把素材交给你自己的 Agent 观察取证、按风格库规划与排镜头，先看预演，满意再应用；想局部换镜头、改字幕、调切点时，直接在可编辑时间轴上精修，不必整片重来。

*Local-first, open-source AI video editing workbench for Windows. Connect any of 16 mainstream MCP agents (or generic stdio MCP), keep a curated local 12-style editorial prompt library with zero conflict, edit with zero-PPT documentary OpenFilm templates and 1080p Smart Render, and stay in full control on an editable timeline.*

![VlogCut 工作台：左侧导入素材，中间播放，右侧查看来源，下方逐段编辑](docs/images/studio.png)

> 图中为合成测试工程。Beta 2（`v3.1.0-beta.2`）是未签名的预发布版；建议先用工程副本试剪，保留原始素材。

## 核心亮点（Beta 2）

### 1. 16 款国内外主流 Agent 统一一键接入 + 通用 MCP
单一 `AGENT_REGISTRY` 注册表驱动，所有客户端共享同一套 MCP stdio 内核与单一 Skill 母版（顶层始终保持 **12 个工具、Schema ≤ 2200 tokens**），支持**路径漂移版本校验、备份与无损恢复**，自动置顶本机已检测到的客户端：

- **国内主流（7 款）**：DeepSeek Harness、Trae（CN / 国际版双变体）、Qwen Code、Kimi Code（新 / 旧版双目录）、CodeBuddy、Qoder（国际 / CN 双变体）、iFlow CLI
- **国际主流（9 款）**：Codex、Claude Code、Gemini CLI、OpenCode、Antigravity、Cursor、Windsurf、VS Code、Claude Desktop
- **通用 MCP 模式（`generic`）**：一键复制标准 JSON（`mcpServers`）、VS Code（`servers`）、OpenCode（`mcp local`）、TOML（`mcp_servers`）、环境变量与通用剪辑指令，或用 CLI `--target generic --config-path` 安全备份写入。

### 2. 纯本地 12 套风格提示词库（L0–L3）+ 五级防冲突防火墙
告别“每家 AI 剪出来都像彩框 PPT”和“Skill 一多就左右脑互搏”：

- **12 套量化风格卡（`assets/editorial-knowledge/styles/`）**：含 `LOOK` 量化参数、`BANNED` 默认套路黑名单与声明式互斥表，覆盖 **L0 零文字沉浸**（静谧氛围风景、书桌学习陪伴、城市夜游）、**L1 极简无框生活**（校园日常、独居慢日常、探店美食、户外徒步、朋友聚会、演出赛事）、**L2 纪录片落款**（旅行风光、人物志传记）和 **L3 克制结构化信息流**（科普 / 软件评测）。
- **4 个按需休眠模块（`modules/`）**：参考片语法学习器、视觉连续性圣经、缺料补图三层提示词（纯实拍互斥休眠）、OpenFilm 动态视觉词典。
- **五级唯一裁决金字塔 + 确定性门禁**：`L1 用户本次明确指令 > L2 本地已确认偏好 > L3 唯一主风格卡 > L4 通用工艺卡 > L5 休眠模块`。MCP 握手自带极轻 `instructions` 路由网关；`timeline.catch_up` 感知人类在 Studio 的手改/批注/锁轨防止覆盖；`review.aesthetic` 支持按 `styleId` 执行确定性风格与反 PPT 门禁（每条告警附 `Fix:` 改法）。
- **三层隔离与安全更新（默认纯离线）**：`custom/`（用户自建）> `official/`（官方校验包）> 出厂内置。永不静默联网，仅在 Studio「AI 接入 → 本地风格知识库与安全更新」或运行 `vlogcut skills check|update|rollback` 时拉取清单，经 **SHA-256 + 防冲突与防污染闸门** 后原子切换，支持一键回滚且保留 `custom/`。

### 3. 零 PPT 纪录片 OpenFilm 模板、1080p Smart Render 与中文字幕闭环
- **6 个零 PPT 可编辑模板**：重构 `vlog-intro`、`location-badge`、`portrait-pip`、`quote-card`、`three-col-spotlight`、`timeline-stepper`，全透明贴边、无彩色大框、径向柔暗过渡防 H.264 色带，支持 `scene.create_editable` 模板模式与 `overrides` 非破坏迭代。
- **1080p 分段 Smart Render**：自动按视觉切点切块缓存并流拷贝复用未改动画面（连续音轨不断裂），默认优先 NVIDIA `h264_nvenc` / `hevc_nvenc` 硬件编码并支持 CPU 回退。
- **中文防孤字字幕与口播闭环**：内置 `wrapCjkSubtitle`、`subtitle-pill-cn` / `subtitle-cinema-cn` 预设、`subtitle.import_srt` SRT 导入与 `narration.prepare_script` 双语停顿优化。

### 4. 可靠性与桌面端交互打磨
- **工程健壮性**：Win32 Job Object 托管子进程防退出残留、`VLOGCUT_CACHE_DIR` / `--cache-dir` 独立缓存盘、`--no-browser` 无头服务模式、预建目录就地初始化。
- **交互细节**：精确矩形滑块、顺滑浅暗色模式过渡、弹窗与右键菜单轻快入场微动效。

## 从下载到第一条视频

1. **双击安装（推荐）**：下载 [VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe](https://github.com/yangzhiganlu816/VlogCut/releases/download/v3.1.0-beta.2/VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe) 并运行（默认安装至 `%LOCALAPPDATA%\Programs\VlogCut`，**无需管理员权限**，可自由更改至 D/E 盘；自动创建开始菜单与桌面快捷方式，覆盖升级或卸载均保留 `projects/` 工程目录；免安装用户也可下载绿色便携 `.zip` 完整解压）。无需安装 npm、Node.js 或 .NET SDK。首次启动按引导下载约 109 MB 的 FFmpeg 8.1.1（支持断点续传或[离线 ZIP 导入](WINDOWS.md)）。
2. **先试手动剪辑**：点左上角「＋」新建工程，导入两段素材拖入时间轴，调整切点与音量，`Ctrl+S` 保存，右上角「导出」生成 MP4。
3. **想用 AI 再连接**：退出目标客户端，打开右上角「AI 接入」，核对检测到的客户端与路径并点击接入，重启客户端即可开始对话。

## 一个可以直接试的请求

> 先调用 vlog_list_projects，告诉我是否连到了当前工作台。只处理名为 first-cut 的工程。先用 evidence.observe 查看真实画面与声音，再根据素材内容选择最匹配的一套本地风格卡（不要硬加文字或彩框）。整理一条约 20 秒的横屏记录，先给我预演和备选镜头，暂时不要应用到时间轴。

返回 `live-studio` 并列出正确工程后再继续。点「AI 粗剪 → 草稿」检查结果；接受后可继续微调、替换备选 Take、锁轨、保存并导出。**默认不自动发布视频。**

![实际粗剪预演和章节选择](docs/images/roughcut.png)

## 为什么还需要一个剪辑工作台？

| 你遇到的问题 | VlogCut 提供的操作 |
|---|---|
| 一段长视频里有两处值得留 | 按源时间分别精选，进入时间轴后仍是两个片段 |
| 一个动作拍了好几次 | 比较 Take，保留主选和备选，记录选择依据 |
| 九宫格恰好漏掉瞬间 | 先找局部变化，再追看连续帧或高清局部；变化本身不等于高光 |
| AI 剪完还想亲手调，怕被覆盖 | `timeline.catch_up` 识别人类手改、开放批注与锁轨，只做局部增量修订 |
| 不同 AI 剪出来总像 PPT 模板 | 12 套量化风格卡 + `BANNED` 黑名单 + 零 PPT 模板 + 带 `Fix:` 的风格门禁 |
| 想知道 AI 有没有真正听过/看过 | 图片、视频、音频和文稿分开取证；有文件路径不等于已观看 |

## 接入边界与隐私

![AI 接入：本地组件检查与客户端选项，测试路径已遮挡](docs/images/connect.png)

VlogCut 不附带模型、账户、API Key、付费订阅或遥测。剪辑和渲染在本机执行，但外部 Agent 可能把收到的证据发给对应模型服务商，请先核对客户端隐私设置。**不接 AI 也能完整手动剪辑。**

[Windows 安装与 16 端配置教程](WINDOWS.md) · [Agent 导演协议](integrations/shared/director-protocol.md) · [第三方开源借鉴声明](THIRD_PARTY.md) · [贡献指南](CONTRIBUTING.md) · [安全与数据边界](SECURITY.md)

## 从源码运行

使用 Windows 11 x64、PowerShell、Node.js 26 与 npm 11。桌面打包另需 .NET 8 SDK 和 WebView2 Runtime。

```powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run build
npm.cmd run check:skills
npm.cmd run check:release -- --public
node packages/cli/dist/index.js doctor
node packages/cli/dist/index.js skills status
node packages/cli/dist/index.js studio -d ./projects
```

打开终端显示的本机地址（默认 `http://127.0.0.1:4310`）。

## 验证与打包

```powershell
npm.cmd run test:studio
npm.cmd run check:skills
npm.cmd test
# 如需在独立窗口验证 CPU 回退路径
$env:VLOGCUT_CPU_ONLY='1'
npm.cmd test
```

打包桌面端：`npm.cmd run build:exe`（仅在全新隔离输出目录执行，产物 `release/VlogCut-win32-x64` 仅用于本地验证）。生成公开不含 FFmpeg 的便携目录：`node scripts/portable.mjs <新目录>`；构建 Windows 安装程序（需 Inno Setup 6）：`npm.cmd run build:installer -- --portable-dir <便携目录> --out-dir <输出目录>`；生成脱敏源码快照：`node scripts/source-snapshot.mjs <新目录>`；更新风格清单：`npm.cmd run build:skills-manifest`。

## 限制与许可

- 工程验收与作品验收严格分离：自动化测试、防冲突门禁与确定性冒烟通过，**不代表已完成同模型 A/B/C 真实成片对照与独立真人盲评**。
- 技术证据绑定不保证外部 Agent 的内容判断永远正确；抽帧可能遗漏瞬时动作；音视频文件路径不等于宿主真的观看/听取。
- VlogCut 自有代码与配套文档采用 [MIT License](LICENSE)。第三方组件与开源方法论借鉴声明详见 [THIRD_PARTY.md](THIRD_PARTY.md)。

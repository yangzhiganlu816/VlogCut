# 更新日志（CHANGELOG）

## VlogCut Beta 2 · 3.1.0-beta.2 (2026-12-27)

面向 Beta 2 的一次全面升级，聚焦 **多端 Agent 统一接入、纯本地多风格提示词与防冲突体系、零 PPT 纪录片级制作体验、1080p Smart Render 以及安全可控的风格库更新机制**。

> 注：本版为未签名的预发布版（Pre-release），请解压到新目录并先备份已有工程。自动化工程测试通过不代表已完成独立真人盲评。

### 新增与优化

#### 1. 16 款国内外主流 AI Agent 统一接入与通用 MCP
- 由单一 `AGENT_REGISTRY` 注册表自动派生 `agentTargets` 与类型，消除重复维护名单；新增 **Trae（CN / 国际版）、Qwen Code、Kimi Code（新 / 旧版目录）、CodeBuddy、Qoder（国际 / CN）、iFlow CLI、Gemini CLI、OpenCode、Cursor、Windsurf、VS Code、Claude Desktop**，与原有 **Codex、Antigravity、DeepSeek Harness、Claude Code** 合并共 16 款。
- 修复路径漂移与双版本并存问题：安装/恢复校验严格绑定实际解析后的配置路径、Skill 路径、安装记录路径与内容哈希；支持在同一客户端内准确识别并恢复双版本。
- 新增 **通用 MCP 接入模式（`generic`）**：提供标准 JSON（`mcpServers`）、VS Code（`servers`）、OpenCode（`mcp local`）、TOML（`mcp_servers`）、分项 Env/Command 参数、通用剪辑指令与 CLI `--target generic --config-path` 安全写入。

#### 2. 本地 12 套风格提示词库（L0–L3）、4 个按需休眠模块与五级防冲突防火墙
- 新增 **12 套量化风格卡**（`assets/editorial-knowledge/styles/`）：覆盖静谧氛围风景（L0）、书桌专注（L0）、城市夜游（L0）、校园真实日常（L1）、独居慢日常（L1）、探店烟火（L1）、户外徒步（L1）、朋友聚会（L1）、演出赛事（L1）、旅行风光纪录片（L2）、人物志传记（L2）、知识科普/软件评测（L3）。每套明确量化 `LOOK` 规格、`BANNED` 默认套路黑名单与声明式 `conflicts_with` / `requires_craft` 互斥表。
- 新增 **4 个按需休眠扩展模块**（`assets/editorial-knowledge/modules/`）：参考片语法学习器、视觉连续性圣经、缺料补图三层提示词、OpenFilm 动态视觉词典。方法论独立重编译并注明来源（`hyperframes` Apache-2.0、`director-skills` MIT、`garden-skills` MIT、`mg-styles-15` MIT，详见 `THIRD_PARTY.md`）。
- 统一 7 套 `VLOG_GENRE_PROFILES` 出厂默认参数（清除旧青橙/黑金/彩框默认，对齐自然原色与零 PPT 字幕预设）及视觉/声音单点真相文档（含 H.264 暗部径向防色带、防二次母带压缩与音效授权台账）。
- **防左右脑互搏机制**：新增五级唯一裁决金字塔、单主风格路由与自动互斥剪枝、`knowledge.catalog`、`MCP instructions` 极轻网关（保持 12 顶层工具与 Schema ≤ 2200 tokens）、`timeline.catch_up` 人机手改同步、全局本地已确认偏好读取（`user-preferences.json`）、以及 `review.aesthetic` 确定性风格门禁（带 `Fix:` 改法）。

#### 3. 本地三层风格包与 GitHub 安全更新/回滚（默认纯离线）
- 新增 `custom/` > `official/` > 出厂内置三层隔离知识包引擎；支持通过 `vlogcut skills status|check|update|rollback` 或 **Studio「AI 接入 → 本地风格知识库与安全更新」** 手动检查并应用来自官方 GitHub 清单源（`assets/skills-manifest.json`，支持相对 `baseUrl` 与自定义镜像/代理）的更新。
- 每次更新先入沙盒，经 **SHA-256 强校验 + 防冲突与防外部框架污染闸门** 后原子切换，支持一键回滚并始终保留用户 `custom/` 目录。
- 新增 `scripts/build-skills-manifest.mjs`、`scripts/check-skills-coherence.mjs` 与维护侧只读上游追踪脚本 `scripts/sync-upstream-skills.mjs`。

#### 4. 生产级剪辑与渲染升级
- **零 PPT 官方 OpenFilm 模板库**：新增/重构 `vlog-intro`、`location-badge`、`portrait-pip`、`quote-card`、`three-col-spotlight`、`timeline-stepper` 共 6 个透明贴边纪录片级可编辑模板；`scene.create_editable` 支持模板模式直接创建。
- **1080p 分段 Smart Render**：按视觉切点独立拆分缓存并流拷贝复用（连续音轨不断裂），默认优先 NVIDIA `h264_nvenc` / `hevc_nvenc` 硬件编码并支持 `--no-smart-render` 强制全量编码。
- **中文字幕与口播闭环**：新增 `wrapCjkSubtitle` 防孤字断行、`subtitle-pill-cn` 与 `subtitle-cinema-cn` 预设、`subtitle.import_srt` 导入与 `narration.prepare_script` 双语停顿预处理。
- **可靠性强化**：Win32 Job Object 托管子进程防退出残留、`VLOGCUT_CACHE_DIR` / `--cache-dir` 独立缓存盘、`--no-browser` 参数、`doctor` 磁盘空间检测、预建目录就地初始化。

#### 5. Windows 一键安装程序与原创图标
- 新增正式 **Windows x64 安装程序 `VlogCut-3.1.0-beta.2-Windows-x64-Setup.exe`**（基于 Inno Setup 6 构建，与绿色便携 ZIP 并存，均不含 FFmpeg 二进制）：默认当前用户目录 `%LOCALAPPDATA%\Programs\VlogCut`（免管理员权限，可自选 D/E 盘）、简体中文安装向导、开始菜单与可选桌面快捷方式、系统卸载注册项；**覆盖升级与卸载自动保留 `projects/` 工程目录**。
- 由项目自有 `apps/studio/public/logo.svg` 生成多尺寸原创应用图标 `apps/desktop-win/vlogcut.ico` 并嵌入 `VlogCut.exe` 与安装程序。

#### 6. 桌面工作台交互体验与工程验证
- 调整大小的滑块头部改为更精确的矩形设计；浅暗色模式切换过渡更加舒缓丝滑；弹窗与右键菜单补充纯合成轻快入场动效。
- 清理公开仓库与 `benchmarks/beta2/README.md` 中的本机路径示例；更新 `scripts/source-snapshot.mjs` 与 `scripts/build-exe.mjs` 完整纳入清单与门禁脚本。
- 新增 `skills-coherence.test.ts` 与 `check:skills` 自动化防冲突门禁测试，覆盖相对 `baseUrl` 清单解析与 Studio `/api/system/skills/*` 全流程及 `403` 安全校验。

---

## VlogCut Beta 1 · 3.1.0-beta.1

这是首次以 Beta 名义公开发布的版本，基于此前公开的 RC1 和内部四端候选。版本按 Beta 命名，不表示已通过生产环境或所有客户端验证。请解压到新目录并先备份旧工程。

- 首次启动：支持断点续传、离线 ZIP 选择、组件完整性检测与损坏后修复。
- AI 接入：按客户端选择，显示实际端口和项目目录；检查本地 MCP 握手，确认后再写入，并可恢复受管配置。
- 新增 DeepSeek Harness 桌面版、Claude Code 的接入和剪辑 Skill，保留 Codex 与 Antigravity。四种客户端均纳入锁轨保护。
- 增加图文入门、首次试剪提示词、配置冲突处理和升级说明。

## 3.1.0-rc.1

区间精选、事件与 Take 组织、按能力取证、结构化观察记录、可编辑初剪、预演确认、人工修改、保存和导出。旧预发布版保留供回退。

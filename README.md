# VlogCut Beta 1

**让 AI 帮你粗剪，把时间轴留给自己。**

[下载 Windows x64 便携版](https://github.com/yangzhiganlu816/VlogCut/releases/download/v3.1.0-beta.1/VlogCut-3.1.0-beta.1-Windows-x64.zip) · [第一次使用教程](WINDOWS.md) · [更新记录](CHANGELOG.md) · [反馈问题](https://github.com/yangzhiganlu816/VlogCut/issues) · [MIT](LICENSE)

VlogCut 是一款面向 Windows 的开源视频剪辑工作台。把素材交给你选择的外部 Agent 整理、比较和排镜头，先看预演，满意再应用。即使只想把第三个镜头换掉、把最后一句话留长一点，也可以直接改时间轴，不用重新生成整条视频。

*Local-first video editing for Windows. Let an MCP agent assemble a rough cut, then make the final decisions on an editable timeline. Bring your own agent or edit manually.*

![Beta 1 实际工作台：左侧导入素材，中间播放，右侧查看来源，下方逐段编辑](docs/images/studio.png)

> 图中是合成测试工程，不是 AI 生成的实拍画面。Beta 1 是未签名的预发布版。建议先用工程副本试剪，保留原始素材。

## 从下载到第一条视频

1. **下载并完整解压** [Windows ZIP](https://github.com/yangzhiganlu816/VlogCut/releases/tag/v3.1.0-beta.1)，双击 `VlogCut.exe`。不用安装 npm、Node.js 或 .NET SDK。首次需要约 109 MB 的 FFmpeg，下载慢时可[手动准备离线包](WINDOWS.md)。
2. **先试手动剪辑**：点左上角「＋」新建工程，导入两段素材，拖入时间轴。选中片段就能调切点和音量。Ctrl+S 保存工程；右上角「导出」生成 MP4。
3. **想用 AI 再连接**：退出目标客户端，在「AI 接入」核对路径并确认，重启客户端。把下面的示例发给它，而不是粘到时间轴里。

## 一个可以直接试的请求

> 先调用 vlog_list_projects，告诉我是否连到了当前工作台。只处理名为 first-cut 的工程。按实际看到和听到的内容，整理一条约 20 秒的横屏日常记录。保留完整动作和原声，不要擅自加音乐或编故事。如果素材不够就短一点。先给我可播放的预演和备选镜头，暂时不要应用到时间轴。

把 `first-cut` 换成实际工程名。返回 `live-studio` 并列出正确工程后再继续。点「AI 粗剪 → 草稿」检查结果；接受后可以替换备选 Take、微调入出点、调整原声或撤销。**默认不自动发布视频。**

![实际粗剪预演和章节选择](docs/images/roughcut.png)

## 为什么还要一个剪辑工作台？

| 你遇到的问题 | VlogCut 提供的操作 |
|---|---|
| 一段长视频里有两处值得留 | 按源时间分别精选，进入时间轴后仍是两个片段 |
| 一个动作拍了好几次 | 比较 Take，保留主选和备选，记录选择依据 |
| 九宫格恰好漏掉瞬间 | 先找局部变化，再追看连续帧或高清局部；变化本身不等于高光 |
| AI 剪完还想亲手调 | 草稿先预演，接受后逐段改，支持锁轨、保存和历史恢复 |
| 想知道 AI 有没有听过 | 图片、视频、音频和文稿分开取证；有文件路径不等于已观看 |

## 接入方式和边界

![AI 接入：本地组件检查与四个客户端选项，测试路径已遮挡](docs/images/connect.png)

接入面板支持 **Codex、Antigravity、DeepSeek Harness 桌面版、Claude Code**，每次只配置所选客户端。Claude Code 不等于 Claude Desktop。四套隔离配置均通过了写入、MCP 启动、列出工作台工程和恢复测试；尚未在四个真实账户中逐一完成创作验收。

VlogCut 不附带模型、账户或付费额度。剪辑和渲染在本机运行，但外部 Agent 可能将素材证据发给模型服务商。请先核对客户端权限与隐私设置。**不接 AI 也能剪。**

[Windows 安装、四端配置、示例提示词、更新与排错](WINDOWS.md) · [Agent 工作协议](integrations/shared/director-protocol.md) · [贡献指南](CONTRIBUTING.md) · [数据边界](SECURITY.md) · [Windows CI 模板](scripts/windows-ci.yml.example)

## 从源码运行

使用 Windows 11 x64、PowerShell、Node.js 26 与 npm 11。桌面打包另需 .NET 8 SDK 和 WebView2 Runtime。以下命令在解压后的仓库根目录执行，路径尽量短。安装会从 npm 和 ffmpeg-static 的上游下载依赖与工具，不会上传你的工程。

```powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run check:release
npm.cmd run build
node packages/cli/dist/index.js doctor
node packages/cli/dist/index.js init first-cut --aspect 16:9 -d ./projects
node packages/cli/dist/index.js studio -d ./projects
```

打开终端显示的本机地址（默认 127.0.0.1:4310）。先用测试素材：选工程，导入视频，检查素材，预演草稿，确认后应用，保存并重新打开；导出前复核时间轴间隙与声音。不要把唯一的素材副本交给实验性自动化。

## 连接 Agent

将 `integrations/generic/mcp.json` 中的示例路径替换为实际绝对路径，或使用 `integrations/codex/config.toml`。MCP 可执行入口为 `node packages/mcp/dist/index.js`，使用 stdio。让 `VLOGCUT_PROJECTS_DIR` 和 Studio 指向同一个绝对目录，`VLOGCUT_STUDIO_URL` 与终端端口一致。离线无界面运行可设 `VLOGCUT_HEADLESS=1`。不需要自动写入宿主配置。

1. `vlog_list_projects` 核对工程和连接模式；用 `vlog_discover_tools` 按需获取参数。`vlog_read` 和 `vlog_write` 的 `args` 包含 `projectId`。下文为操作名，不是新的默认工具。
2. `director.start` 选择 `INSPECT_ONLY`（只整理）或 `SELECTS`（精选），`director.next` 传实际的 `capabilities`。`inspect.report` 读取镜头和版本。
3. `evidence.observe` 按宿主能力取证。`scan` 只给可能的变化时间，`action` 才返回连续帧或本地短片路径；`sound` 独立核对音频。宿主必须能打开项目内文件才能声明 `localFiles`。纯文本只参考已有文稿，不假装听过。`evidence.ack` 只确认实际查看的证据，随后刷新版本。
4. `observations.submit` 将观察、推断、建议、未知项分开，`observations.list` 按源时间读取。建议不是指令。通过 `selects.submit`、`events.submit`、`decisions.submit` 整理，人工锁定和排除优先。
5. 需要初剪时结束只读会话，明确进入 FULL 工作流。用 `story.create` 按精选区间排镜头，`roughcut.preview` 传 `renderWatch:true`。先看再决定；确认使用同一方案、版本及 `previewId` 才调用 `roughcut.apply`。源或选择变化后重做预演。详见 `integrations/shared/director-protocol.md`。

## 验证与排错

```powershell
npm.cmd run test:studio
node scripts/benchmark-context.mjs
npm.cmd test
# 在单独的 PowerShell 窗口强制 CPU 回退
$env:VLOGCUT_CPU_ONLY='1'
npm.cmd test
```

首次安装若不能下载 FFmpeg，请先检查上游下载是否可达。开发环境可使用 `npm.cmd ci --ignore-scripts` 并为 `VLOGCUT_FFMPEG_PATH`、`VLOGCUT_FFPROBE_PATH` 设置可信工具的绝对路径，再构建和运行 doctor。该方式不会自动准备桌面打包需要的二进制与许可文件。无 NVIDIA GPU 时用 CPU 模式。测试会在临时目录生成合成夹具。

`npm.cmd run build:exe` 只在新隔离目录执行。输出 `release/VlogCut-win32-x64`，不会自动复制本机工程；已有输出目录非空时拒绝覆盖。该命令生成的完整依赖包仅供本地验证；公开便携版另通过 `node scripts/portable.mjs <新目录>` 筛选并收集通知。分发前见 `THIRD_PARTY.md`。

## 限制与许可

技术上的证据绑定不保证 Agent 的内容判断正确。抽帧可能遗漏动作，镜头运动会造成误报。音视频文件路径不代表客户端能观看或听取。时间轴间隙提示不是黑像素检测。没有自动发布功能。

VlogCut 自有代码与配套文档采用 [MIT License](LICENSE)。分发代码或其实质部分时请保留版权与许可声明。第三方代码、二进制、字体及资源遵循各自条款，详见 [第三方说明](THIRD_PARTY.md)。本许可不改变用户素材的权属。维护者发布前执行 `node scripts/check-release.mjs --public`，并单独复核资源来源和二进制分发材料。

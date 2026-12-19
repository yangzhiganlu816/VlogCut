# VlogCut 3.1.0-rc.2

用外部 Agent 看素材、比较 Take、生成可编辑粗剪，再在本机 Studio 确认、调整和导出。VlogCut 是本地剪辑工具，不附带大模型、自动转写或音乐服务。当前为 Windows x64 源码预发布候选，**MIT 许可 · Windows x64 便携预发布版**。

[Windows CI 模板](scripts/windows-ci.yml.example) · [MIT](LICENSE)

**Local-first Vlog editing with MCP.** Inspect footage with a compatible external agent, compare takes, preview changes and keep an editable timeline. This is a Windows x64 source prerelease. No bundled AI service or downloadable installer is required to build from source.

## Windows 用户直接下载（下方仍为已发布 RC1）

**[下载 Windows x64 便携版](https://github.com/yangzhiganlu816/VlogCut/releases/download/v3.1.0-rc.1/VlogCut-3.1.0-rc.1-Windows-x64.zip)** · [发布说明与校验值](https://github.com/yangzhiganlu816/VlogCut/releases/tag/v3.1.0-rc.1) · [离线初始化说明](WINDOWS.md)

完整解压到可写目录 → 双击 `VlogCut.exe` → 首次确认下载并校验约 109 MB 的 FFmpeg → 导入视频。无需安装 Node.js、npm 或 .NET SDK。后续可离线剪辑。AI 理解需另接兼容的 Agent。当前为未签名的预发布版，请备份工程。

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


RC2 的 AI 接入面板支持 Codex、Antigravity、DeepSeek Harness 桌面版和 Claude Code。详见 [客户端配置与恢复](WINDOWS.md)。

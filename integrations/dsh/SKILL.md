---
name: vlogcut
description: 通过 VlogCut MCP 在 DeepSeek Harness 中检查本地素材、组织精选、预演可编辑初剪，并在用户确认后应用和导出。
---

# VlogCut · DeepSeek Harness

1. 先找已连接的 vlogcut 工具（宿主可能添加命名空间）。调用 vlog_list_projects 核对工程目录、项目 ID 及 live-studio/headless 模式；找不到工具先检查配置，不自行修改宿主。
2. 用 vlog_discover_tools 按需查询操作。只看片或整理用 director.start 的 INSPECT_ONLY 或 SELECTS。按实际客户端能力声明 image、audio、video、localFiles，不从模型名猜能力。
3. 经 vlog_read 调用 evidence.observe，按需从 overview 追到 scan、action、detail 和 sound。只在实际读到画面或听到声音后确认。没有视听输入时只转述已有文稿，明确未知，不编造对白或情绪。
4. 证据确认后刷新版本，区分 observations.submit 中的观察、推断和剪辑建议。保留人工锁定、必用、排除和对白范围。不得上传素材或擅自调用付费服务。
5. 用 story.create、roughcut.preview 生成可编辑草稿和可播放预演，明确确认后才以同一版本及 previewId 应用。导出后检查实际画面和声音。细节见本 Skill 目录 shared 下的 director-protocol.md。

---
name: vlogcut
description: 通过 VlogCut 3.1 RC 的 12 个精简 MCP 入口，面向外部 AI Agent 完成素材取证、导演工作流、意图编译、审片返工、局部重剪与导出质检。
---

# VlogCut 3.1 RC (Antigravity Skill)

默认暴露 12 个 MCP 工具（完整细粒度操作通过 `vlog_discover_tools` 按需发现，`vlog_read` / `vlog_write` 路由执行）：

1. **导演工作流起步**：收到用户需求后先调用 `vlog_write({ op: "director.start", args: { projectId, brief } })`，之后每轮拉取 `vlog_read({ op: "director.next", args: { projectId } })`。
2. **真实视觉与音频取证**：用 `evidence.batch` / `vision.evidence` / `evidence.cut` / `evidence.motion` 获取真实画面，用 `vision.submit` / `evidence.ack` 提交观察与 `actionTriplets`。未看过的画面不得编造。
3. **镜头图与意图编译**：用 `shots.related`、`sequence.suggest`、`audio.summary` 和按需 `knowledge.recommend` 辅助决策；用 `story.create`（支持 `sequence`、`intent`、`overrides`）生成草稿。允许静态镜头、硬切与自然留白；无用户配乐时严禁合成或擅自添加 BGM。
4. **审片、局部重剪与导出**：用 `review.prepare` → `review.contact_sheet` / `review.inspect_cut` / `review.inspect_frame` → `review.submit` → `review.revise` 闭环优化；局部调整用 `timeline.range` + `edit.*`（`LOCK_DURATION` / `RIPPLE`）；确认后用 `roughcut.preview` + `roughcut.apply(expectedRevision, previewId)` 提交，导出后用 `qa.inspect({ projectId, output })` 验收并 `director.finish`。
5. **共享详细规范**：按需阅读 `integrations/shared/`（`director-protocol.md`、`editing-workflow.md`、`evidence-policy.md`、`review-workflow.md`）。

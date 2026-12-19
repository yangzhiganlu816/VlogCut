# VlogCut 3.0 Review & Partial Re-Edit Workflow

- **先草稿后应用**：所有规划与修改先生成草稿或局部预览，经审片/用户确认后再写入 `film.html`。
- **问题驱动返工**：`review.submit` 记录带 `startMs`、`endMs`、`category`、`severity`、`evidenceIds` 的问题；`review.revise` 只重算受影响范围，`review.compare` 对比修改前后结果。
- **三方安全合并**：如果用户同时修改了其他区间，局部编辑提交时通过 `threeWayMergeTimeline` 保留不冲突的人工编辑；若存在同片段冲突则拒绝静默覆盖。
- **轮次与停滞保护**：默认最多 3 轮审片，连续两轮未减少问题则自动停止并汇报原因。

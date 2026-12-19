# Dialogue Integrity（对白完整性保护）

- **目的**：保证口播或人物交流中的否定词、关键条件与句末情绪不被切断。
- **适用场景**：任何含口播、采访、人物对白的素材。
- **不适用场景**：纯无声 B-Roll 或明确需剪除的气口/卡顿（仍须留 80–120ms 呼吸余量）。
- **所需画面证据**：`transcript.search`、`transcript.suggest_edits` 与 `audio.summary`。
- **可用 VlogCut 操作**：`transcript.correct` 锁定句段；`story.create` 中设置 `preserve: ["dialogue"]`；`edit.replace_range` 避开对白中段。
- **常见错误**：按固定节拍强行吸附切点导致说话一半截断；删掉“但是/不是”改变原意。
- **简洁示例**：锁定的对白句段完整保留在 A-Roll，切入 B-Roll 覆盖画面同时保留 A-Roll 人声。

# Dialogue Integrity（对白完整性保护）

- **目的**：保证口播或人物交流中的否定词、关键条件与句末情绪不被切断。
- **适用场景**：任何含口播、采访、人物对白的素材。
- **不适用场景**：纯无声 B-Roll 或明确需剪除的气口/卡顿（仍须留 80–120ms 呼吸余量）。
- **所需画面证据**：`transcript.search`、`transcript.suggest_edits` 与 `audio.summary`。
- **可用 VlogCut 操作**：`transcript.correct` 锁定句段；`story.create` 中设置 `preserve: ["dialogue"]`；`edit.replace_range` 避开对白中段。
- **常见错误**：按固定节拍强行吸附切点导致说话一半截断；删掉“但是/不是”改变原意。
- **简洁示例**：锁定的对白句段完整保留在 A-Roll，切入 B-Roll 覆盖画面同时保留 A-Roll 人声。
- **证据级别**：出版影视/纪录片教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Walter Murch *In the Blink of an Eye*（Silman-James Press, 1992/2001）；Rabiger & Hermann *Directing the Documentary*（Focal Press/Routledge）；Bill Nichols *Introduction to Documentary*（Indiana Univ. Press）；VlogCut `transcript.*` / `audio.summary`。
- **证据边界**：句意完整性与纪录片陈述伦理来自上述经典教材，不含逐帧时间码；`80–120ms` 呼吸余量与 `preserve: ["dialogue"]` 属 VlogCut 编辑综合与接口规范，须核对实际转录与波形。

## 适用条件

适用于一切含口播、采访或人物对白的素材；即使针对纯卡顿或冗余气口的裁剪，也须保留 80–120ms 自然呼吸余量并核对句意完整性。

## 反例与禁止

- 禁止按固定节拍强行吸附切点导致说话截断。
- 禁止删掉“但是/不是”等否定词或转折条件改变说话人原意。
- 禁止未核查 `transcript.search` 与 `audio.summary` 即大段裁剪对白。

## 来源参考

- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001，故事与语言句意自然切点）。
- Michael Rabiger & Courtney Hermann, *Directing the Documentary*（Focal Press/Routledge，口述真实性与对白尊重）。
- Bill Nichols, *Introduction to Documentary*（Indiana Univ. Press, 2001–2017，纪录片受访者陈述伦理）。
- VlogCut 转录与故事接口：`transcript.search`、`transcript.suggest_edits`、`transcript.correct`、`story.create`、`edit.replace_range`。

## 证据边界

出版教材提供的是纪录片伦理与语言自然节奏准则；`80–120ms` 气口余量属 VlogCut 工程经验建议，仍须结合 `audio_snippet` 实听确认无爆音或切字。

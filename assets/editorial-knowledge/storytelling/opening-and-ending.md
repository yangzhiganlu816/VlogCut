# Opening Hook & Natural Ending（开场抓手与自然收尾）

- **目的**：前 2–4 秒建立核心看点或空间期待，结尾给出完整情绪落点或留白余韵。
- **适用场景**：所有叙事型 Vlog、城市漫步、校园短片、评测开篇与结尾。
- **不适用场景**：强制给静谧记录片加上夸张音效倒计时或喊麦式片头。
- **所需画面证据**：候选开场与结尾镜头的 Tier 2 原帧及现场声检查。
- **可用 VlogCut 操作**：`intent: "establish_place"` 或 `"build_anticipation"` 用于开场；`intent: "closing_reflection"` 用于结尾。
- **常见错误**：开场使用抖动起拍画面；结尾音乐或环境声戛然而止。
- **简洁示例**：开场选稳定运动进入建筑/场景画面，结尾选光线柔和或背影远景配合 0.6s 声音自然淡出。
- **证据级别**：出版影视/纪录片教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Walter Murch *In the Blink of an Eye*（Silman-James Press）；Edward Dmytryk *On Film Editing*（Focal Press/Routledge）；Rabiger & Hermann *Directing the Documentary*；VlogCut `story.create`。
- **证据边界**：开场建立期待与结尾情绪落点源自经典剪辑与纪录片教材，不含逐帧时间码；2–4 秒开场抓手与 0.6s 淡出属 VlogCut 编辑综合示例，须结合 Tier 2 原帧与现场声核查。

## 适用条件

适合所有叙事型 Vlog、城市漫步、校园短片、评测开篇与结尾收束；不适用于静谧记录片中强行套用夸张倒计时音效或喊麦式片头。

## 反例与禁止

- 禁止开场直接采用抖动起拍或无效对焦前的废帧。
- 禁止结尾音乐或现场环境声未收束即戛然而止硬切黑屏。
- 禁止给平和日常题材强加廉价闪白、重低音冲击波式片头。

## 来源参考

- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001）。
- Edward Dmytryk, *On Film Editing*（Focal Press/Routledge, 1984）。
- Michael Rabiger & Courtney Hermann, *Directing the Documentary*（Focal Press/Routledge）。
- VlogCut 意图参数：`intent: "establish_place" | "build_anticipation" | "closing_reflection"`。

## 证据边界

教材讨论开场吸引力与结尾余韵的结构作用，并不绑定“2–4 秒”或“0.6s”固定阈值；实际操作仍应通过 `review.inspect_frame` 与 `review.inspect_audio` 确认视听收束自然。

# Take Comparison & Authenticity（最佳 Take 比较与真实瞬间保留）

- **目的**：基于真实视听证据比较同一事件的多次拍摄，保留人物真实反应与生活质感，避免仅凭技术分数误删关键镜头。
- **适用场景**：同一动作多次拍摄、多机位、前段相似但结尾不同、暗光或手持轻微晃动但人物情绪真实的片段。
- **不适用场景**：在未看动作结尾或未听完整对白时，仅凭单张接触表或清晰度分数强行选出“唯一最佳”。
- **所需画面证据**：`shots.compare` 定位差异区间，再用 `evidence.motion(mode="motion_clip" | "audio_snippet")` 核查动作结尾与声音细节。
- **可用 VlogCut 操作**：`shots.compare`、`evidence.motion`、`evidence.ack`、`decisions.submit`。
- **常见错误**：把技术稳定但表情平淡的空镜排在前面；把完全重复文件与不同动作结尾的 Take 混为一谈；证据不足时编造表情结论。
- **简洁示例**：Take A 前 3 秒稳定但人物转身背对镜头，Take B 略微手持晃动却捕捉到回头微笑，保留 B 为主选、A 为备选并写明取舍原因。
- **证据级别**：出版影视/纪录片教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Walter Murch *In the Blink of an Eye*（Silman-James Press，Emotion 51% 优先）；Rabiger & Hermann *Directing the Documentary*；Edward Dmytryk *On Film Editing*；VlogCut `shots.compare` / `evidence.motion`。
- **证据边界**：情绪与真实表演优于纯技术稳定性的选片原则出自经典教材，不含逐帧时间码；`shots.compare`、`evidence.motion` 与 `decisions.submit` 为 VlogCut 工程证据链，严禁无真实证据编造人物表情结论。

## 适用条件

适合同一动作多次拍摄、多机位及前段相似但结尾不同的 Take 优选，尤其含轻度暗光或手持微晃却保留真实情绪反应的素材；不可仅凭单张接触表或清晰度分数武断淘汰。

## 反例与禁止

- 禁止把技术稳定但表情平淡的空镜排在真实互动镜头之前。
- 禁止把完全重复文件与动作结尾不同的多次 Take 混为一谈。
- 禁止在未查看 `motion_clip` 动作结尾或未听 `audio_snippet` 时编造情绪判断。

## 来源参考

- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001，Rule of Six 情绪 51% 权重）。
- Michael Rabiger & Courtney Hermann, *Directing the Documentary*（Focal Press/Routledge）。
- Edward Dmytryk, *On Film Editing*（Focal Press/Routledge, 1984，“substance first—then form”）。
- VlogCut 选片证据接口：`shots.compare`、`evidence.motion`、`evidence.ack`、`decisions.submit`。

## 证据边界

教材提供“情绪真实大于画面无瑕”的价值排序；具体的 Take 比较与取舍理由必须由 Agent 实际核对 `motion_clip` 与 `audio_snippet` 后写入 `decisions.submit`。

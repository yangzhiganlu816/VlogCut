# Ambience & B-Roll Restraint（环境声立场与克制使用 B-Roll）

- **目的**：善用自然环境声建立空间感与真实感，控制 B-Roll 密度，避免机械堆砌空镜掩盖人物与故事主线。
- **适用场景**：校园走廊、雨声、街头漫步、美食烹饪声、需要保留现场氛围与对白喘息的 Vlog 段落。
- **不适用场景**：在未听取 `audio_snippet` 证据时宣称自然声干净，或用高频无关空镜切断完整动作与对白。
- **所需画面证据**：含音轨片段的 `evidence.motion(mode="audio_snippet")` + `evidence.ack`，以及主镜头与细节镜头的 `sequence.validate`。
- **可用 VlogCut 操作**：`evidence.motion`、`sequence.validate`、`decisions.submit`、`preferences.get`。
- **常见错误**：只看画面就把含风噪/破音的音轨标为可用；为了节奏把厨房煎炒声或校园铃声全部替换为无声空镜。
- **简洁示例**：保留主镜头前后 300ms 以上余量用于后续 J/L-Cut 声桥，细节 B-Roll 设为 `COMPLEMENTARY` 而非替换主动作。

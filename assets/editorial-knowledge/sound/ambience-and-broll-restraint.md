# Ambience & B-Roll Restraint（环境声立场与克制使用 B-Roll）

- **目的**：善用自然环境声建立空间感与真实感，控制 B-Roll 密度，避免机械堆砌空镜掩盖人物与故事主线。
- **适用场景**：校园走廊、雨声、街头漫步、美食烹饪声、需要保留现场氛围与对白喘息的 Vlog 段落。
- **不适用场景**：在未听取 `audio_snippet` 证据时宣称自然声干净，或用高频无关空镜切断完整动作与对白。
- **所需画面证据**：含音轨片段的 `evidence.motion(mode="audio_snippet")` + `evidence.ack`，以及主镜头与细节镜头的 `sequence.validate`。
- **可用 VlogCut 操作**：`evidence.motion`、`sequence.validate`、`decisions.submit`、`preferences.get`。
- **常见错误**：只看画面就把含风噪/破音的音轨标为可用；为了节奏把厨房煎炒声或校园铃声全部替换为无声空镜。
- **简洁示例**：保留主镜头前后 300ms 以上余量用于后续 J/L-Cut 声桥，细节 B-Roll 设为 `COMPLEMENTARY` 而非替换主动作。
- **证据级别**：出版声音/纪录片教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Tomlinson Holman *Sound for Film and Television*（Focal Press/Routledge）；Michel Chion *Audio-Vision*（Columbia Univ. Press）；Rabiger & Hermann *Directing the Documentary*；VlogCut `evidence.motion` / `sequence.validate`。
- **证据边界**：环境声空间感与克制使用空镜原则出自电影声音与纪录片教材，不含逐帧时间码；`300ms` 余量与 `COMPLEMENTARY` 标注属 VlogCut 工程规范，须通过 `audio_snippet` 实听确认无风噪或破音。

## 适用条件

适合校园走廊、雨声、街头漫步、烹饪声等需要维持现场氛围与对白喘息的片段；若尚未听取 `audio_snippet` 证据，禁止直接宣称现场环境声干净可用。

## 反例与禁止

- 禁止仅看画面缩略图就把含风噪、喷麦或破音的音轨标为可用。
- 禁止用高频无关空镜切断主人物完整动作与对白。
- 禁止为了凑节奏把煎炒声、校园铃声等高价值原声全部静音替换为无声空镜。

## 来源参考

- Tomlinson Holman, *Sound for Film and Television*（Focal Press/Routledge, 1997/2001/2010，环境声空间延续性）。
- Michel Chion, *Audio-Vision*（Columbia Univ. Press, 1994/2019，现场声与真实感契约）。
- Michael Rabiger & Courtney Hermann, *Directing the Documentary*（Focal Press/Routledge）。
- VlogCut 证据与序列接口：`evidence.motion(mode="audio_snippet")`、`evidence.ack`、`sequence.validate`、`decisions.submit`。

## 证据边界

教材提供声音真实感与视觉克制原则；`300ms` 声桥余量及 `COMPLEMENTARY` 角色标签为 VlogCut 工程参数，现场底噪是否可用仍以 `audio_snippet` 实际试听为准。

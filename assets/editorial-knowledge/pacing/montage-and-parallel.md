# Montage, Parallel Editing & Motivated Cut（蒙太奇与有动机剪辑）

- **目的**：每一次切换都服务于新信息、新视角、情绪推进或节奏转换，不做无意义碎剪。
- **适用场景**：压缩时间过程（准备、出行、制作工序）、多线并行对照、节奏递进段落。
- **不适用场景**：需要完整交代单次连续动作或沉浸体验的段落。
- **所需画面证据**：各镜头的 `bestActionRange` / `bestMotionRange` 与 `sequence.suggest` 关系得分。
- **可用 VlogCut 操作**：`intent: "accelerate_pace"` / `"time_transition"`，在蒙太奇章节内保持 1.2–2.5s 紧凑交替，随后接 `"breathing_room"`。
- **常见错误**：整条片子从头到尾同速蒙太奇，观众看完记不住任何主体。
- **简洁示例**：3 个紧凑动作镜头（1.5s / 1.2s / 1.8s）后接 3.8s 稳定反应或风景停顿。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Bordwell, Thompson & Smith *Film Art: An Introduction*（McGraw-Hill，蒙太奇与平行剪辑）；Karel Reisz & Gavin Millar *The Technique of Film Editing*；Edward Dmytryk *On Film Editing*（“Never make a cut without a positive reason”）；VlogCut `sequence.suggest`。
- **证据边界**：有动机剪辑与蒙太奇/平行对照原理来自经典电影教材，不含逐帧时间码；1.2–2.5s 与 3.8s 等数字为示例及 VlogCut 节奏建议，实际节奏应随内容张力调整。

## 适用条件

适合压缩时间过程（准备、出行、制作工序）、多线并行对照与节奏递进段落；不适用于需要完整交代单次连续动作或沉浸体验的片段。

## 反例与禁止

- 禁止全片从头到尾采用单一均速快切蒙太奇导致观众记忆疲劳。
- 禁止无明确信息、视角或情绪推进动机的无意义碎剪。
- 禁止未核查 `bestActionRange` / `bestMotionRange` 即强行裁剪动作中间帧。

## 来源参考

- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，蒙太奇段落与平行剪辑）。
- Karel Reisz & Gavin Millar, *The Technique of Film Editing*（Focal Press, 1953/1968）。
- Edward Dmytryk, *On Film Editing*（Focal Press/Routledge, 1984，“Never make a cut without a positive reason”）。
- VlogCut 序列与节奏接口：`sequence.suggest`、`intent: "accelerate_pace" | "time_transition" | "breathing_room"`。

## 证据边界

教材阐述的是蒙太奇压缩时间与快慢对比的审美机理，并无固定秒数配方；示例中的 `1.2–2.5s` 仅用于对比说明节奏反差，不得机械套用。

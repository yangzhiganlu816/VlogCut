# Montage, Parallel Editing & Motivated Cut（蒙太奇与有动机剪辑）

- **目的**：每一次切换都服务于新信息、新视角、情绪推进或节奏转换，不做无意义碎剪。
- **适用场景**：压缩时间过程（准备、出行、制作工序）、多线并行对照、节奏递进段落。
- **不适用场景**：需要完整交代单次连续动作或沉浸体验的段落。
- **所需画面证据**：各镜头的 `bestActionRange` / `bestMotionRange` 与 `sequence.suggest` 关系得分。
- **可用 VlogCut 操作**：`intent: "accelerate_pace"` / `"time_transition"`，在蒙太奇章节内保持 1.2–2.5s 紧凑交替，随后接 `"breathing_room"`。
- **常见错误**：整条片子从头到尾同速蒙太奇，观众看完记不住任何主体。
- **简洁示例**：3 个紧凑动作镜头（1.5s / 1.2s / 1.8s）后接 3.8s 稳定反应或风景停顿。

# VlogCut 3.0 Editing Workflow & Intent Rules

- **语义意图优先**：优先在 `story.create` / `chapters` 中使用 `sequence`、`intent`（如 `establish_place`、`highlight_action`、`emotional_pause`、`breathing_room`、`show_detail`、`closing_reflection`）和 `overrides`，由本地编译器完成关键帧、轨道和音频自动化展开。
- **不堆砌模板特效**：不要为了让审片通过而机械添加慢推、变速或转场。干净的静态镜头、硬切、自然环境声与留白是专业剪辑的重要组成部分。
- **动作与对白保护**：通过 `shots.action_triplet` 或 `protectedRange` / `protectedAudioRange` 保护完整动作和人声，避免被节拍吸附截断。
- **按需学习知识**：需要特定技巧参考时调用 `knowledge.search` / `knowledge.recommend` / `knowledge.get`，不要预先全量加载。

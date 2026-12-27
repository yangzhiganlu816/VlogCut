# 180 / 30 Degree & Eyeline Continuity（轴线、30度与视线匹配）

- **目的**：保持人物空间关系稳定，避免同机位微小角度变化导致的跳切不适。
- **适用场景**：双人对话、同场景多机位/多段素材衔接、人物视线引导至下一画面。
- **不适用场景**：刻意利用跳切表达时间快进或主观焦虑时（应声明 `allowContinuityBreak: true`）。
- **所需画面证据**：`shots.related`（`CONTINUITY_RISK` 提示）及 `evidence.cut` 前后帧主体左右位置对比。
- **可用 VlogCut 操作**：用中景/特写切换或插入 1–2 秒 B-Roll / 反应镜头化解同轴跳切。
- **常见错误**：同一机位剪掉中间 1 秒直接拼接，人物位置几乎没变却突然瞬移。
- **简洁示例**：人物看向画外右侧 → 下一镜接右侧视角看到的校园建筑或朋友反应。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Thompson & Bowen *Grammar of the Edit*（Focal Press/Routledge，30° 法则与 180° 轴线规则）；Bordwell, Thompson & Smith *Film Art: An Introduction*；Edward Dmytryk *On Film Editing*；VlogCut `shots.related` / `evidence.cut`。
- **证据边界**：轴线、30° 视角差与视线匹配来自经典电影剪辑教材，不含逐帧时间码；`CONTINUITY_RISK` 与 `allowContinuityBreak` 为 VlogCut 工程校验标记，须结合前后帧实证判断。

## 适用条件

适合双人对话、同场景多机位衔接及视线引导切镜；若刻意用跳切表现时间快进或主观焦虑，必须显式声明 `allowContinuityBreak: true` 并说明创作意图。

## 反例与禁止

- 禁止同机位剪掉中间片段后直接拼接导致人物位置瞬移跳切。
- 禁止无创作动机地越轴导致画面左右空间关系混乱。
- 禁止未检查 `evidence.cut` 前后帧即忽略 `CONTINUITY_RISK` 提示。

## 来源参考

- Roy Thompson & Christopher J. Bowen, *Grammar of the Edit*（Focal Press/Routledge, 2009–2017，180° 轴线、30° 法则与视线匹配）。
- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，连续性剪辑空间法则）。
- Edward Dmytryk, *On Film Editing*（Focal Press/Routledge, 1984）。
- VlogCut 连续性校验接口：`shots.related`（`CONTINUITY_RISK`）与 `evidence.cut`。

## 证据边界

180°/30° 法则属经典电影连续性剪辑规范（非不可打破的物理定律，特定主观风格可声明破格）；VlogCut 工程标识仅作风险提示，最终需人工/视觉确认前后帧主体朝向与位置。

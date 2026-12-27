---
id: styles/city-night-walk
layer: style
stage_drawer: edit_and_craft
overlay_level: L0
subtitle_preset: subtitle-cinema-cn
default_profile: xhs-film-aesthetic
openfilm_templates:
  - location-badge
conflicts_with:
  - openfilm/dynamic-scenes-guide
  - styles/knowledge-explainer-clean
  - modules/supplemental-broll-prompting
requires_craft:
  - pacing/breathing-room
  - sound/j-cut-and-l-cut
  - sound/ambience-and-broll-restraint
banned_filters:
  - japanese-fresh
evidence_level: editorial_synthesis
---

# 城市夜游与扫街情绪片（L0/L1 暗部质感流）

- **目的**：还原夜色车流、湿漉街头反光、便利店暖灯与行人心绪，敢保留真实深暗部，用城市底噪与脚步声桥营造晚风游走感。
- **证据级别**：编辑综合与纪录片夜景声画规范（`editorial_synthesis`）
- **来源参考**：`sound/j-cut-and-l-cut`、`pacing/breathing-room`、H.264 暗部编码防色带规范。
- **证据边界**：夜景素材暗部噪点与高光宽容度差异大，须实看抽帧后再决定是否微调曝光，严禁盲目拉亮暗部。

## 量化语法规格（LOOK）

- **单镜时长区间**：街景行走与车窗推镜 `4–10s`，霓虹倒影/信号灯/背影细节 `2.5–4.5s`，硬切或 `0.5–1.5s` 声音先入 J-Cut。
- **文字与图形介入度**：默认 **`L0`（无文字）**；仅在开场或跨区换景时允许 1 次角落极细无框 `location-badge`；偶发独白用 `subtitle-cinema-cn`（无框白字），禁用高对比实心卡片。
- **色彩与暗部策略**：默认 `original` 保留真实高光与深黑阴影（不强行提亮阴影导致灰糊噪点），允许极克制胶片颗粒 `<= 0.15`；若使用局部暗角，必须用**径向柔和渐变**防 H.264 暗部色带。
- **声音主导权**：优先保留车流雨声、地铁进站、红绿灯滴答与脚步声（`I: -15 ~ -12 LUFS`），若有用户授权夜色配乐，压低至环境声之下作为呼吸衬底。

## 适用条件

适合夜间城市漫步、雨夜扫街、夜市边角、晚归地铁/公交、霓虹倒影与城市独行情绪素材。

## 反例与禁止（BANNED）

- 禁止硬套赛博朋克紫蓝荧光边框、发光故障特效（`glitch`）与机械卡点闪白。
- 禁止把真实夜色暗部强行拉亮成发灰发白画面，或套用过亮日系 `japanese-fresh` 滤镜。
- 禁止用大面积深色线性渐变叠层制造 H.264 明显色带断层。

## 混搭与降级规则

若夜游段落内含街头宵夜探店，可在进店用餐段落切入 `styles/food-street-warmth`，室外步行段保持本风格的低文字暗部质感。

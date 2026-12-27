---
id: styles/event-live-energy
layer: style
stage_drawer: edit_and_craft
overlay_level: L1
subtitle_preset: subtitle-cinema-cn
default_profile: travel-cinematic
openfilm_templates:
  - vlog-intro
  - location-badge
conflicts_with:
  - styles/study-work-companion
  - styles/solo-cozy-slowlife
  - modules/supplemental-broll-prompting
requires_craft:
  - continuity/cut-on-action
  - pacing/montage-and-parallel
  - sound/layering-ducking-bridges
banned_filters:
  - bw-doc
evidence_level: editorial_synthesis
---

# 演出赛事与现场活动纪实（L1 高燃动态流）

- **目的**：抓住现场欢呼、舞台光影、汗水特写与高潮起伏的张力，通过快慢镜反差与完整现场主音轨还原临场爆发力。
- **证据级别**：编辑综合（`editorial_synthesis`）
- **来源参考**：`continuity/cut-on-action`、`pacing/montage-and-parallel`、`sound/layering-ducking-bridges`。
- **证据边界**：高帧率升格慢放仅适用于实际高帧率素材（`>= 50/60fps`），禁止把低帧率素材硬拉慢造成明显抽帧卡顿。

## 量化语法规格（LOOK）

- **单镜时长与张力反差**：蓄势准备与后台细节 `3–5s`，高燃段落动作切镜 `1–2.5s`（顺动作矢量与现场鼓点切），在最核心的欢呼/进球/落幕瞬间给 `3–5s` 舒展长镜或实拍升格反差，**严禁全片从头到尾 1 秒碎切导致视觉疲劳**。
- **文字与图形介入度**：**`L1`（极克制活动落款）**——开场用极简无框 `vlog-intro` 或角落 `location-badge` 标出活动名称与日期，现场主体不堆叠字幕或弹幕卡片；关键采访对话用 `subtitle-cinema-cn` 或 `subtitle-pill-cn`。
- **声音主导权**：**保留现场欢呼、主舞台音轨与掌声真实动态**（`I: -14 ~ -12 LUFS`，`True Peak <= -1.0 dBTP`，控制限幅防止破音）；有现场原唱/演出声时绝不叠另一首冲突 BGM。
- **色彩策略**：保留舞台真实色光与皮肤高光层次（`original`），不强行做黑白或过曝洗白。

## 适用条件

适合音乐节/Livehouse、体育比赛、校园晚会、发布会现场、漫展/市集高燃花絮与活动回顾片。

## 反例与禁止（BANNED）

- 禁止全片无休止 0.5–1s 碎切加高频闪白/震动转场（伤眼且无情绪层次）。
- 禁止把低帧率 24/30fps 素材强行拉到 0.3x 制造卡顿慢动作。
- 禁止用罐头欢呼音效覆盖真实观众反应，或在现场演奏声上再叠加另一首无关配乐。

## 混搭与降级规则

活动开场前的筹备花絮与散场回望，可在首尾分段使用 `styles/authentic-campus-daily` 或 `styles/city-night-walk` 拉出动静情绪对比。

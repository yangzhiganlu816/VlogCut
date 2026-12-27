---
id: styles/food-street-warmth
layer: style
stage_drawer: edit_and_craft
overlay_level: L1
subtitle_preset: subtitle-pill-cn
default_profile: food-explore
openfilm_templates:
  - location-badge
conflicts_with:
  - styles/ambient-landscape-immersion
  - modules/supplemental-broll-prompting
requires_craft:
  - continuity/cut-on-action
  - sound/ambience-and-broll-restraint
  - visual/typography-color-hierarchy
banned_filters:
  - black-gold
  - bw-doc
  - teal-orange
evidence_level: editorial_synthesis
---

# 美食探店与烟火气记录（L1 质感近景流）

- **目的**：突出食物热气、色泽、酥脆声响与真实街头人情味，靠动作切镜和干净特写勾起食欲，告别油腻黄字弹窗和满屏贴纸。
- **证据级别**：编辑综合与实拍饮食记录规范（`editorial_synthesis`）
- **来源参考**：`continuity/cut-on-action`、`visual/typography-color-hierarchy` 与纪录片饮食声画保真原则。
- **证据边界**：色彩微调必须以不破坏食物自然色泽为准；价格、店名与口感评价只能源自真实素材对白或用户提供文字，禁止杜撰评价。

## 量化语法规格（LOOK）

- **单镜时长区间**：备菜/翻炒/夹起动作切镜 `1.5–3.5s`（利用 `cut-on-action` 保持食欲张力），热气升腾/入口瞬间给 `3–5s` 停留，店面与街景建立镜 `3–4s`。
- **文字与图形介入度**：**`L1`（克制落款 + 清晰口播字幕）**——进新店或上新菜时仅在角落用 1 次极简无框 `location-badge` 标注店名/菜名（占地 `< 12%`），口播测评字幕默认 `subtitle-pill-cn`（或无框白字 `vlog-white-sub`）。
- **声音主导权**：**优先保留真实烹饪与咀嚼环境声**（滋滋油声、碗筷声、街市烟火底噪）与清晰人声评价；音乐仅作轻快托底且绝不抢掉热油/咬合原声，`I: -14 LUFS`。
- **色彩策略**：保留食材真实暖感与光泽（`original` 或极克制 `food-warm`），绝不套用冷青 `teal-orange` 或暗黑滤镜把食物调灰。

## 适用条件

适合街头苍蝇馆子探店、夜市扫街、家庭料理制作、咖啡甜品打卡与真实吃播测评素材。

## 反例与禁止（BANNED）

- 禁止粗黑描边荧光黄花字、满屏“绝绝子/香迷糊了”抖动贴纸与打分星级大弹窗。
- 禁止用冷色调、青橙滤镜或黑白滤镜破坏食物食欲。
- 禁止在没有声音细节时硬塞刺耳罐头音效或强行定格闪白。

## 混搭与降级规则

多站点美食旅行可在跨城市段落与 `styles/travel-documentary-cinematic` 分段衔接，单店品尝段严格保留本风格的近景质感与声音优先级。

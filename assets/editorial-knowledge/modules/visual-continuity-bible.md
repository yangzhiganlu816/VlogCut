---
id: modules/visual-continuity-bible
layer: module
stage_drawer: optional_preprod
overlay_level: L2
subtitle_preset: subtitle-pill-cn
openfilm_templates:
  - portrait-pip
  - timeline-stepper
  - quote-card
conflicts_with:
  - styles/ambient-landscape-immersion
  - styles/study-work-companion
requires_craft:
  - visual/typography-color-hierarchy
  - composition/shot-scale-progression
banned_filters: []
evidence_level: methodology_distilled_mit
---

# 视觉连续性圣经（人物、场景与混合媒介锚点）

- **目的**：在人物志、深度传记、长篇纪录片或“实拍 × 档案照片 × 插画/像素小动画”混合项目中，先锁定一套全片共享的视觉连续性锚点，防止不同段落画风割裂、色温打架或字体乱跳。
- **证据级别**：方法论提纯与 VlogCut 工作流整合（`methodology_distilled_mit`）
- **来源参考**：吸收并本地化改编自 `0xhughs/director-skills`（MIT，`character-location-prop-bible` 视觉圣经与身份锚点）及 `ConardLi/garden-skills`（MIT，`web-video-presentation` 第 1 章强制 Anchor 验收机制）。
- **证据边界**：视觉圣经只负责统一画风与媒介规则，绝不凭空编造人物履历、历史场景细节或未核实数据。

## 触发条件（平时休眠）

仅在以下两类任务激活：① 多章节长片（`>= 3` 分钟）且混合了实拍、人物照片、OpenFilm 图解或插画/像素动画；② 用户明确要求“统一整片画风 / 别让后面章节画风跑偏”。普通单场日常 Vlog 保持休眠。

## 四张轻量连续性锚点卡（动剪前先对齐）

1. **角色与人物身份锚点（Character / Subject Anchors）**
   - 锁定核心人物在实拍、档案肖像（`portrait-pip`）与风格化插画中的固定视觉特征（发型、眼镜、衣着时代感、色调呼应），避免同一人在不同场景里面目全非。
2. **时代、地点与材质锚点（World & Palette Anchors）**
   - 为全片写死 1 套量化色板（主底色、文字中性色、最多 1 个克制强调色）与材质媒介规则（例如“真实历史档案走原色照片，早期缺失影像段统一走 16-bit 像素暖夜灯小动画，绝不中途混进 3D 塑料卡通”）。
3. **排版与安全区锚点（Typography & Overlay Anchors）**
   - 统一锁定全片字族（`<= 2` 款）、字幕预设（如 `subtitle-pill-cn`）、叠层位置（三分法贴边）与 `overlay_level`，严禁第 1 章用无框极简、第 3 章突然跳出大色块卡片。
4. **第 1 章强制 Anchor 验收（Chapter-1 Gate）**
   - 长片严禁一口气铺完 6 分钟再检查：必须先完成第 1 章（或最具代表性的 3 个关键帧），通过 `scene.preview_frame` / `review.inspect_frame` 确认画风、字号、对比度与媒介过渡全部自然，经用户确认或自检通过后再复用同一套锚点推进后续章节。

## 反例与禁止（BANNED）

- 禁止在同一支片子里无叙事动机地混用 3 种以上互不兼容的插画画风（如像素风 + 赛博 3D + 水彩手绘）。
- 禁止用风格化生成画面替代已有清晰的真实历史影像或实拍证据。
- 禁止跳过第 1 章静帧确认直接盲剪整部长片。

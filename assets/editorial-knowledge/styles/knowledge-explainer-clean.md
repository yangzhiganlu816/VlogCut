---
id: styles/knowledge-explainer-clean
layer: style
stage_drawer: edit_and_craft
overlay_level: L3
subtitle_preset: subtitle-pill-cn
default_profile: talking-head-knowledge
openfilm_templates:
  - vlog-intro
  - three-col-spotlight
  - timeline-stepper
  - portrait-pip
  - quote-card
conflicts_with:
  - styles/ambient-landscape-immersion
  - styles/study-work-companion
requires_craft:
  - creators/knowledge-explainer-craft
  - creators/tech-product-craft
  - dialogue/dialogue-integrity
  - visual/typography-color-hierarchy
  - openfilm/dynamic-scenes-guide
banned_filters:
  - teal-orange
  - black-gold
evidence_level: production_verified_and_literature_synthesis
---

# 知识科普与产品评测精讲（L3 克制结构化信息流）

- **目的**：把硬核原理、软件演示或产品横评讲得通透利落：结果前置、真实录屏/实拍作证、只在抽象因果处调用克制 OpenFilm 图解，彻底告别花哨 PPT 轰炸。
- **证据级别**：VlogCut 工程验证与公开创作者/教材综合（`production_verified_and_literature_synthesis`）
- **来源参考**：`creators/knowledge-explainer-craft`、`creators/tech-product-craft`、`visual/typography-color-hierarchy`、ConardLi `garden-skills`（MIT，第 1 章 Anchor 验收与信息图源证据原则）。
- **证据边界**：图表数字、跑分曲线与产品对比必须 100% 来自当前工程真实实测或可核验源证据，严禁凭空补画数据结论。

## 量化语法规格（LOOK）

- **单镜与口播节奏**：紧凑去气口（静音阈值约 `-30 ~ -32 dB`，保留自然语义换气 `0.06–0.12s`），视觉焦点每 `3–6s` 给出一次有信息价值的切换（口播 ↔ 真实录屏局部放大 ↔ 实拍对比 ↔ OpenFilm 关系图解）；关键结论后留 `0.6–1.2s` 消化停顿。
- **文字与图形介入度**：**`L3`（克制结构化目录 + 按需动态图解）**——多要点并列用无框贴边 `three-col-spotlight` 轻目录（禁止满屏不透明 PPT 卡片），抽象流程/架构优先用 `scene.create_editable` 制作极简 OpenFilm 场景，且先通过 `scene.preview_frame` 目视验证可读性（`360px` 手机端清晰）。
- **长片第 1 章 Anchor 规则**：超过 3 分钟的科普/评测片，先做完并预览验收第 1 章（锚定字号、字幕位、信息密度与色调）再批量推进其余章节，避免整片返工。
- **字幕与声音目标**：默认 `subtitle-pill-cn`（配合 `wrapCjkSubtitle` 防孤字断行与 `narration.prepare_script` 双语停顿）；人声绝对清晰（`podcast` / `clear-voice` EQ，`I: -16 ~ -14 LUFS`，配乐闪避 `-18 ~ -24 dB`）。
- **可选模块联动**：需要精细 OpenFilm 视觉/信息图风格时，按需读取 `modules/openfilm-motion-dictionary`；绝不用动态卡片替代真实操作录屏证据。

## 适用条件

适合软件产品演示、AI/编程/科技原理讲解、数码横评、工具教程与深度科普长短视频。

## 反例与禁止（BANNED）

- 禁止绿色黑客风、紫蓝霓虹渐变、固定侧栏大卡片、每句口播做成静态标题卡加淡入缩放。
- 禁止编造无实测来源的柱状图、帧率曲线或对比结论。
- 禁止用机械 TTS 伪装高质量真人解说，或在无授权配乐时用循环四踩电子鼓盖过讲解。

## 混搭与降级规则

若产品片包含开场实拍故事引入，前 15–30 秒可采用 `styles/travel-documentary-cinematic` 或 `styles/authentic-campus-daily` 的自然实拍基调，进入核心拆解再切本风格 L3 信息流。

---
id: styles/travel-documentary-cinematic
layer: style
stage_drawer: edit_and_craft
overlay_level: L2
subtitle_preset: subtitle-pill-cn
default_profile: travel-cinematic
openfilm_templates:
  - vlog-intro
  - location-badge
  - timeline-stepper
  - quote-card
conflicts_with:
  - styles/ambient-landscape-immersion
  - modules/supplemental-broll-prompting
requires_craft:
  - creators/travel-landscape-craft
  - storytelling/establishing-shot
  - sound/j-cut-and-l-cut
  - visual/typography-color-hierarchy
banned_filters:
  - teal-orange
  - black-gold
evidence_level: production_verified_and_literature_synthesis
---

# 旅行风光纪录片（L2 零 PPT 纪录片克制风）

- **目的**：把多地旅行、公路自驾或自然风光素材剪成具有纪录片质感的叙事成片：实拍画面绝对占主，地名、行程与金句完全去框化、贴边隐入留白。
- **证据级别**：VlogCut 实拍成片验证与纪录片教材综合（`production_verified_and_literature_synthesis`）
- **来源参考**：VlogCut 加州 3 分钟实拍纪录片 QA 验证经验、`creators/travel-landscape-craft`、Bordwell & Thompson *Film Art*、WCAG 2.2 对比度规范。
- **证据边界**：OpenFilm 模板选择、柔黑胶囊字幕与径向微暗过渡均须结合当前工程真实抽帧（`scene.preview_frame` / `review.inspect_frame`）确认无遮挡、无色带。

## 量化语法规格（LOOK）

- **单镜时长区间**：建立大远景 `4–8s`，行进/中景 `2.5–5s`，质感特写 `2–3.5s`；空间转换用 `0.5–1.5s` 环境声 J/L-Cut 衔接。
- **文字与图形介入度**：**`L2`（纪录片边角极简落款）**——单次叠层文字与线条视觉占位不超过画幅 `15%`，退居三分法边角或天空留白，禁止整屏暗纱或大面积不透明色块。
- **官方 OpenFilm 模板白名单**：
  - `vlog-intro`：开场无框细体标题 + 极细水平线，直接透出首镜实拍风景；
  - `location-badge`：左下或左上 `1px` 细竖线 + 无框地名/坐标落款；
  - `timeline-stepper`：左侧极简细线行程节点（路线推进时才用）；
  - `quote-card`：天空/暗部留白处单句无框引语 + 极轻径向柔暗过渡（H.264 下严禁深色线性渐变防色带）。
- **字幕标准**：有旁白或解说时默认 `subtitle-pill-cn`（Edition 1 柔黑半透明底衬 + 中文防孤字断行），纯静景段不打字幕，可选 `subtitle-cinema-cn`（无框映画白字）。
- **色彩与声音目标**：默认 `original` 统一白平衡与自然层次，保留海浪/风声/脚步/街头环境声底噪，配乐与旁白闪避平滑，目标响度 `I: -15 ~ -13.5 LUFS`、True Peak `<= -1.0 dBTP`。

## 适用条件

适合多站点公路旅行、城市探索、国家公园/海岛风光、需要交代地点坐标与行程脉络的 2–15 分钟叙事旅行 Vlog。

## 反例与禁止（BANNED）

- 禁止彩色粗框、霓虹胶囊、PPT 三栏卡片压在风景主体上、整屏半透明黑幕遮罩。
- 禁止使用厚重 `teal-orange` 网红青橙滤镜毁掉真实天空与肤色层次。
- 禁止在所有镜头都打地点条或金句——每个新地点最多落款 1 次，去掉不损信息的包装一律删除。
- 禁止未调用 `scene.preview_frame` 目视检查就直接整片渲染。

## 混搭与降级规则

纯沉浸空镜段落可局部降至 `L0` 零文字留白；若用户素材全是无地点脉络的纯氛围雨景/夜景，应直接改用 `styles/ambient-landscape-immersion`。

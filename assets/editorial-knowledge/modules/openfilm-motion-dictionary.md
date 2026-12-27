---
id: modules/openfilm-motion-dictionary
layer: module
stage_drawer: edit_and_craft
overlay_level: L3
subtitle_preset: subtitle-pill-cn
openfilm_templates:
  - vlog-intro
  - location-badge
  - portrait-pip
  - quote-card
  - three-col-spotlight
  - timeline-stepper
conflicts_with:
  - styles/ambient-landscape-immersion
  - styles/study-work-companion
requires_craft:
  - openfilm/dynamic-scenes-guide
  - visual/typography-color-hierarchy
  - sound/layering-ducking-bridges
banned_filters: []
evidence_level: methodology_distilled_mit
---

# OpenFilm 动态场景视觉词典与防默认坑手册

- **目的**：在 VlogCut 需要制作可编辑 OpenFilm HTML/SVG/Canvas 叠层（片头、信息图、时间轴、人物档案、数据拆解）时，跳出千篇一律的“AI 默认深色发光卡片”，用克制、精准、可编辑的视觉语言提升片子质感。
- **证据级别**：方法论提纯与 VlogCut OpenFilm 契约整合（`methodology_distilled_mit`）
- **来源参考**：吸收并本地化改编自 `ConardLi/garden-skills`（MIT，`motion-showreel` 的视觉词典/双默认坑/三方向风格帧、`figure-studio` 的信息图源证据原则）与 `Vincentwei1021/mg-styles-15`（MIT，可检验 `Signature features` 拆解与独立二次评审准则），完全映射到 VlogCut 原生 `window.film.frame(t)` 与 `scene.create_editable` / `scene.preview_frame`，剥离全部外部框架与脚本依赖。
- **证据边界**：本模块**仅用于 VlogCut 的轻量级可编辑 OpenFilm 叠层与抽象关系图解**；实拍视频主轨一律走原生 FFmpeg + NVENC/Smart Render 管道，绝不用浏览器逐帧渲染实拍素材。

## 一、必须绕开的“画面 + 声音双默认坑”

- **画面默认坑**：深灰/纯黑全屏背景 + 居中巨大无衬线字 + 所有元素同时淡入 + 紫蓝霓虹渐变发光 + 彩色粗边框三栏 PPT 卡片。
- **声音默认坑**：千篇一律四踩电子鼓 BGM + 每个字幕切换都配 `whoosh`/`impact`/`crash` 音效轰炸。
- **视频感底线**：不能把口播逐句做成静态标题卡加淡入缩放；每个动态场景先回答“观众要看懂什么前后变化或结构关系？去掉它是否损失信息？”。

## 二、三方向风格帧先行 + 轻量化审核

- 未锁定 OpenFilm 视觉方向时，先用 `scene.preview_frame` 生成 1–3 个实质不同方向的单帧预览给用户确认，再批量写入时间轴。
- 始终优先使用 `scene.create_editable` + `overrides` 非破坏性迭代（不提前拍平为 MP4），并遵守 H.264 深色底面**用径向柔和过渡替代大面积线性渐变**以防编码色带。

## 三、精选 12 种 OpenFilm 视觉语汇（按题材择一，绝不混搭）

| 语汇 ID | 适配题材 | 可检验的 Signature Features（全部保持透明底或局部径向衬托，不遮主画面） |
| :--- | :--- | :--- |
| `documentary-hairline` | 旅行/人物纪录片（默认首选） | `1px` 极细线条、无外框、高对比素白字、三分法边角贴靠、透明透出实拍底图 |
| `swiss-editorial` | 科普/深度商业评论 | 严格网格对齐、超大粗数字序号配极细说明、米白/炭黑高对比、零发光零圆角胶囊 |
| `archival-paper` | 人物志/历史回溯 | 极细相纸边 `portrait-pip`、打字机年份注脚、暖灰纸感微纹理、克制淡入 |
| `pixel-game` | 极客故事/怀旧小动画 | 清晰整数倍像素阶梯（`image-rendering: pixelated`）、16-bit 有限色板、干脆步进帧率（12/15fps 阶梯感） |
| `minimal-ui` | 软件演示/效率工具 | 极简高亮聚焦框（`1.5px` 单强调色）+ 局部放大连线，忠实依托真实录屏不喧宾夺主 |
| `editorial-collage` | 文化评论/杂志人物 | 纸张裁切边缘、黑白照片配单一暖色标注点、2–4 帧错峰入场、克制静止构图 |
| `ink-wash` | 山水人文/东方美学 | 宣纸留白、极轻墨韵晕染线条、细衬线竖排/横排落款，极慢缓动 |
| `data-motion` | 评测/数据拆解 | 仅基于真实源数据的动态折线/对比条、直接标注实测数值与来源单位、零虚构曲线 |
| `flat-vector` | 概念解说/轻流程 | 几何纯色矢量块（`<= 4` 色）、干净 `cubic-bezier(0.22, 1, 0.36, 1)` 缓出、零阴影杂色 |
| `line-art` | 机制拆解/建筑与路线 | 单色等宽细描边路径 `stroke-dashoffset` 逐步绘出，信息关系清晰不挡实拍 |
| `isometric` | 系统架构/空间流程 | `30°` 等距轴测层级拆解（仅用于解释真实多模块空间或数据流向） |
| `cel-boil` | 手绘故事/温暖回忆 | 2–3 帧轻微手绘描边抖动（6–8fps 阶梯 boil）+ 纸纹底感，克制用于短篇隐喻段 |

> **显式高风险风格隔离（默认禁用，仅 L1 用户明确点名才启用）**：赛博霓虹（`synthwave`）、满屏科技仪表盘（`hud`）、综艺大花字（`hanazi`）——**严禁在未获用户显式要求时自动套入纪录片、校园日常或风景片**。

## 四、可检验规格写作法与独立二次评审闭环

1. **创意种子与标志特征分离**：复用任何视觉语汇时，只替换“创意种子”（本次主题、文案、主色调、时间节拍），死守“可检验的标志特征”（写明具体 `px`、色值、缓动曲线与错峰帧数，不写“有弹性、高级感”等虚词）。
2. **制作 → 独立抽帧评审 → 定向修订**：首版 OpenFilm 场景必须通过 `scene.preview_frame` 全分辨率检查中文字体（严禁豆腐块/回退默认宋体）、边缘锯齿、H.264 暗部色带与手机端 `360px` 可读性；先修影响最大的前 3–5 个问题，且修订时绝不破坏已验证通过的视觉优点。

## 五、信息图源证据红线

- 任何柱状图、折线图、架构框图与对比表都必须明确对应当前工程或用户提供的真实数据来源；缺数据时用定性结构关系表达，严禁捏造百分比或跑分数值。

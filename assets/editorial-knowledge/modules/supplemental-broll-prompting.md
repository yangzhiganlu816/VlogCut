---
id: modules/supplemental-broll-prompting
layer: module
stage_drawer: optional_preprod
overlay_level: L2
subtitle_preset: subtitle-pill-cn
openfilm_templates: []
conflicts_with:
  - styles/ambient-landscape-immersion
  - styles/authentic-campus-daily
  - styles/solo-cozy-slowlife
  - styles/friends-gathering-candid
  - styles/study-work-companion
  - styles/food-street-warmth
  - styles/city-night-walk
  - styles/outdoor-hiking-field
  - styles/event-live-energy
requires_craft:
  - visual/typography-color-hierarchy
banned_filters: []
evidence_level: methodology_distilled_mit
---

# 缺料补镜与插画/像素图提示词模块（外部工具协作）

- **目的**：当人物志、历史回溯或科普视频确实缺少某段真实影像，且用户明确同意用外部生图/动画工具（如豆包、图像生成子代理等）补充统一画风的插画或像素动画时，提供结构化三层提示词方法论与失败迭代诊断。
- **证据级别**：方法论提纯（`methodology_distilled_mit`）
- **来源参考**：吸收并本地化改编自 `0xhughs/director-skills`（MIT，`cinematic-image-prompting`、`model-adaptation` 与 `prompt-iteration-and-diagnostics`）。
- **证据边界**：VlogCut 本体不含任何本地生图/视频生成模型；本模块仅输出给外部图像工具的提示词规格与验收清单，生成结果导入工程前必须经真实图片目视核查。

## 严格触发边界（默认强休眠）

- **绝不在纯实拍 Vlog 中主动触发**（与所有实拍日常/风光/校园风格显式互斥）。
- **仅在以下情况激活**：用户明确要求“加几段像素小动画 / 用豆包补几张历史场景插画 / 缺 B-roll 需要概念配图”，且实拍素材库确无可用镜头。

## 三层拆解法（严禁写成一坨模糊大词）

1. **第 1 层 · 叙事意图（Creative Intent）**
   - 写清这张图要承接哪一句旁白、传达什么情绪与时空坐标、观众 2 秒内第一眼必须看懂什么。
2. **第 2 层 · 镜头与视觉执行（Visual Execution）**
   - 明确景别、构图留白区（尤其为底部字幕预留 `18–22%` 干净暗部/低干扰区）、光线方向、统一色板（必须引用 `modules/visual-continuity-bible` 的锚点）、时代道具细节与明确禁项（无乱码英文文字、无水印、无多余畸形手指、无满屏贴纸）。
3. **第 3 层 · 外部生图工具适配（Model Adaptation）**
   - 按用户当前选用的外部工具调整句式与画幅（16:9 横屏严格声明 `16:9 widescreen` 与画面留白；若该工具不擅长渲染清晰中文字符，则令画面内**零文字**，把全部文字留给 VlogCut 的可编辑 OpenFilm 叠层或字幕轨）。

## 失败诊断与迭代纪律

- 生成图导入前必须先看实图：若出现画风漂移、主体被裁切、底部杂乱挡字幕或文字乱码，记录单一根因（构图 / 风格锚点 / 比例 / 冗余元素）并定向修正提示词重出，**严禁把有明显畸变或水印的半成品硬塞进时间轴**。
- 导入 VlogCut 后以克制慢推/轻摇（Ken Burns）或逐帧像素序列融入节奏，单张静态插画停留不超过 `5–7s`。

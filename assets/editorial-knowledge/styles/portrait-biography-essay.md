---
id: styles/portrait-biography-essay
layer: style
stage_drawer: edit_and_craft
overlay_level: L2
subtitle_preset: subtitle-pill-cn
default_profile: talking-head-knowledge
openfilm_templates:
  - vlog-intro
  - portrait-pip
  - timeline-stepper
  - quote-card
conflicts_with:
  - styles/ambient-landscape-immersion
requires_craft:
  - creators/talking-head-doc-commercial
  - dialogue/dialogue-integrity
  - sound/layering-ducking-bridges
  - visual/typography-color-hierarchy
banned_filters:
  - teal-orange
evidence_level: production_verified_and_literature_synthesis
---

# 人物志与深度传记短片（L2 档案叙事风）

- **目的**：围绕真实人物的成长转折、核心抉择与争议张力构建立体人物肖像，结合真实影像、人物档案相纸画中画、克制时间轴与适度视觉插画讲透一个人的复杂性。
- **证据级别**：VlogCut 人物志实战验证与纪录片叙事综合（`production_verified_and_literature_synthesis`）
- **来源参考**：VlogCut 深度人物志实战复盘、`creators/talking-head-doc-commercial`、`narration.prepare_script` 中文双语停顿规范。
- **证据边界**：人物事实、时间线与引语须严格核验真实来源，严禁编造人物履历、倒置时间线或把单向公关爽文包装成客观人物志。

## 量化语法规格（LOOK）

- **单镜时长与叙事结构**：每 `3–6s` 切换视觉焦点（真实采访/发布会/新闻素材 ↔ 档案肖像 ↔ 隐喻插画/像素动画），避免单一静态图停留超过 `8s`；按“钩子切面 → 关键早期转折 → 爆发与高光 → 危机与争议拉扯 → 克制余韵收束”推进，拒绝新闻报菜名式堆砌年份与型号。
- **文字与图形介入度**：**`L2`（档案感克制标注）**——提及关键人物时用 `portrait-pip`（极细微边框档案相纸肖像 + 人名身份小注，切勿用粗糙彩色大框）；关键年份转折用 `timeline-stepper`；人物原话金句用无框 `quote-card`。
- **字幕与旁白规范**：默认 `subtitle-pill-cn`（配合 `wrapCjkSubtitle` 防孤字断行）；中英文专有名词旁白前置调用 `narration.prepare_script` 优化停顿，避免语速叠加过快导致信息过载；无授权配乐不合成 BGM，优先克制低频铺底与清晰人声闪避（`I: -15 ~ -14 LUFS`）。
- **可选扩展模块联动**：当历史早期段落缺少真实影像、需要补充统一画风的像素动画或纪实插画时，可按需激活 `modules/visual-continuity-bible` 与 `modules/supplemental-broll-prompting` 锁定视觉锚点，但**真实事件核心节点优先使用真实历史影像与肖像**。

## 适用条件

适合 B 站/YouTube 人物志、科技/商业/文化人物深度传记、团队成长纪录、访谈式人物专题（3–12 分钟）。

## 反例与禁止（BANNED）

- 禁止单向吹捧成“爽文简历”或强行结尾鸡汤升华（保留真实矛盾与复杂性才高级）。
- 禁止 30 秒内硬塞 6 个以上冷门术语/版本号导致“报菜名”听觉疲劳。
- 禁止用霓虹彩框、满屏 PPT 列表或无来源假新闻截图充数。
- 禁止在课堂/线下分享版结尾硬塞“点赞投币一键三连”平台话术（按发布场景区分）。

## 混搭与降级规则

若素材以纯人物访谈原声为主、几乎无旁白，减少图形模板至极低频，强化 `dialogue/dialogue-integrity` 完整保留受访者停顿与微表情。

# 字体、配色、构图与视觉层级（手机端可读优先）

- **目的**：建立克制、耐看、可按内容自适应的视觉决策准则，消除廉价模板感。
- **证据级别**：公开技术标准、平台安全区规范与编辑准则整理（`standards_and_literature_verified`）
- **来源参考**：W3C WCAG 2.1 / 2.2 SC 1.4.3（`https://www.w3.org/TR/WCAG22/`）、SMPTE ST 2046-1 / EBU R 95 / ITU-R BT.1848、BBC Subtitle Guidelines（`https://bbc.github.io/subtitle-guidelines/`）、Netflix Timed Text Style Guide（`https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements`）、TikTok/Reels/Shorts 9:16 UI 安全区指南及 `aesthetic-review.ts`。
- **证据边界**：对比度比例、16:9 广播安全区与字幕速率上限来自上述公开规范；9:16 竖屏平台 UI 遮挡（尤其 B 站经验值）受客户端改版影响属平台界面实测参考；“1–2 款字体”“中性白+1 强调色”“360px 预览校验”与减法核查属 VlogCut 编辑综合原则。

## 一、公开可读性、安全区与字幕标准（可核查依据）

1. **文字与背景对比度（W3C WCAG 2.1 / 2.2）**
   - 依据 `https://www.w3.org/TR/WCAG22/` Success Criterion **1.4.3 Contrast (Minimum) (Level AA)**：常规字号文本与背景的对比度应至少达到 **`4.5:1`**；大号文本（`>= 18pt` 约 `24px`，或粗体 `>= 14pt` 约 `18.67px`）至少达到 **`3:1`**。在复杂实拍亮部/高反差画面上叠加文字时，应通过低透明度暗角底衬或位置避让确保达到可读对比度，而非牺牲对比度换“高级感”。
2. **16:9 广播安全区 vs 9:16 竖屏平台 UI 遮挡区**
   - **16:9 现代高清广播标准（SMPTE ST 2046-1 / RP 2046-2、EBU R 95、ITU-R BT.1848）**：采用 **93% Safe Action**（四周各留 `3.5%` 边距）与 **90% Safe Title**（四周各留 `5%` 边距）；（注：`90%` / `80%` 为早期模拟 CRT 显像管过扫描时代旧规范，现代数字高清已更新为 `93%` / `90%`）。
   - **9:16 竖屏移动平台 UI 遮挡（1080×1920 实测汇总）**：
     - 海外主流竖屏信息流底部交互/文案遮挡明显更深：TikTok 顶部约 `12%`、底部约 `34%`、左侧约 `11%`、右侧按钮栏约 `120–300px`；Instagram Reels 顶部约 `14%`、底部约 `35%`、两侧约 `6%`；YouTube Shorts 顶部约 `15%`、底部约 `35%`、左侧约 `4%`、右侧约 `18%`；三端跨平台通用安全框约为 **`660×960px`**（X `120–780px`，Y `288–1248px`）。
     - B 站竖屏经验避让（非统一正式标准，属创作者社区实测总结）：顶部约 `10–12%`、底部约 `15–20%`、两侧约 `5–8%`。设计竖屏字幕与关键图表时应按目标发布平台留出余量，且不得遮挡人脸、眼睛、手部动作与软件界面主按钮。
3. **字幕行长与阅读速度上限**
   - **BBC Subtitle Guidelines**（`https://bbc.github.io/subtitle-guidelines/`）：建议成人观众约 `15 CPS`（每分钟约 `160–180` 词），单行约 `37–42` 字符以防换行频繁或扫读不及。
   - **Netflix Timed Text Style Guide**（`https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements`）：拉丁语系一般要求单行最多 `42` 字符、最多 `2` 行，英文阅读速率上限成人 `20 CPS` / 儿童 `17 CPS`。

## 二、VlogCut 视觉克制、L0–L3 层级与减法准则（单点真相）

1. **配色从素材与气质出发**：先观察实拍主色调与光线，再选取中性白/深炭灰搭配最多 `1` 个克制强调色；禁止无依据套用绿色科技风、高饱和紫蓝渐变、发光霓虹边框与彩虹配色。
2. **字体与手机端可读性校验**：全片最多 `1–2` 款字体，靠字号、字重与留白建立层级；以手机端 `360px` 宽度观感校验字幕、图表标签与软件控件是否清晰，看不清时局部放大再回全景。
3. **文字与叠层 L0–L3 单点真相映射**（所有风格卡统一对齐，禁止自相矛盾）：
   - `L0`（纯氛围/沉浸长镜）：**零编辑文字、零字幕、零片头卡片**（`subtitle_preset: none`）；
   - `L1`（真实日常/校园/活动）：**无框极简白字**（`vlog-white-sub` 或 `subtitle-cinema-cn`），仅偶发无框节点字，禁用彩框与表情包贴纸；
   - `L2`（旅行纪录片/人物志）：**三分法贴边无框落款**（`location-badge` / `portrait-pip` / `timeline-stepper` / `quote-card`，视觉占位 `<= 15%`）+ 柔黑半透明胶囊字幕（`subtitle-pill-cn`，配合中文防孤字断行）；
   - `L3`（科普/软件评测）：**克制结构化轻目录与按需 OpenFilm 图解**（`three-col-spotlight` 等）+ `subtitle-pill-cn`，绝不用满屏 PPT 卡片替代真实操作录屏。
4. **H.264 编码防色带法则**：在深色实拍或暗角区域做文字衬底时，禁止使用大面积全屏深色线性渐变（H.264 压缩下极易出现断层色带），必须使用全画幅 `inset: 0` 无接缝径向柔和过渡（`radial-gradient`）或局部低不透明度羽化暗托。
5. **减法原则（`subtractionCheck`）**：每一层文字、卡片、底板都必须回答“去掉它是否会损失信息？”，不会则删除。

## 适用条件

适合所有字幕排版、标题卡片、OpenFilm 信息图与界面录屏展示场景，覆盖 16:9 横屏与 9:16 竖屏交付。若针对特定平台（如 TikTok/Shorts vs B 站/桌面横屏），应按对应 UI 遮挡区调整安全框，并以真实预览帧校验对比度与手机端可读性。

## 反例与禁止

- 禁止固定侧栏装饰、无意义巨大标题、逐句弹跳贴纸、PPT 卡片堆叠或无授权花哨字体。
- 禁止牺牲对比度（低于 WCAG `4.5:1` / `3:1`）换取“极简通透感”。
- 禁止将字幕或重要标注落入 9:16 底部 `34–35%`（或横屏底部 `5%`）UI 遮挡区，或遮挡人脸、眼睛与关键操作控件。
- 禁止将旧 CRT 时代 90%/80% 或单一平台 UI 经验值当成跨端通用定式。

## 来源参考

- W3C WCAG 2.1 / 2.2 SC 1.4.3 Contrast (Minimum) (Level AA): `https://www.w3.org/TR/WCAG22/`
- 16:9 广播电视安全区：SMPTE ST 2046-1 / RP 2046-2、EBU R 95、ITU-R BT.1848（93% Action / 90% Title）。
- 字幕规范：BBC Subtitle Guidelines (`https://bbc.github.io/subtitle-guidelines/`)；Netflix Timed Text Style Guide (`https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements`)。
- 9:16 平台 UI 安全区汇总（TikTok / Instagram Reels / YouTube Shorts 公开创作者安全区指南，以及 B 站竖屏实测经验值）与 `packages/core/src/director/aesthetic-review.ts`。

## 证据边界

1. WCAG 对比度、SMPTE/EBU/ITU 16:9 安全区与 BBC/Netflix 字幕规范可从上述官方文档直接核验（`standards_and_literature_verified`）。
2. 移动端 9:16 UI 遮挡百分比会随 App 版本改版波动，不属跨平台不变标准；“1–2 款字体”“360px 校验”“减法原则”属于 VlogCut 编辑综合规范，最终仍须通过 `review.inspect_frame` 或 `scene.preview_frame` 实看验证。

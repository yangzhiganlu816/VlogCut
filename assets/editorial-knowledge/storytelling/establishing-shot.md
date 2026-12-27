# Establishing Shot（环境建立镜头）

- **目的**：在进入人物动作或细节前，先交代空间位置、时间感与环境氛围。
- **适用场景**：新地点开场、章节切换、需要让观众理解“我在哪里/发生了什么背景”时。
- **不适用场景**：高密度快剪对比、已经连续处于同一封闭空间内、需要直接以动作或对白抓人的瞬间。
- **所需画面证据**：中景/全景或环境远景帧，确认光线、主体位置与现场声底噪可用。
- **可用 VlogCut 操作**：`story.create` / `edit.replace_range` 中设置 `intent: "establish_place"`，配合 `naturalSound: "preserve"`、`transitionOut: "cut"`。
- **常见错误**：无意义地套用慢推或转场；把模糊或刚起拍晃动的前半秒一起剪进去。
- **简洁示例**：开场保留 3.5–4.5 秒校园晨景，硬切进入人物步行或近景细节。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Bordwell, Thompson & Smith *Film Art: An Introduction*（McGraw-Hill，建立镜头与空间确立）；Thompson & Bowen *Grammar of the Edit*（Focal Press/Routledge）；VlogCut `story.create` / `establish_place`。
- **证据边界**：建立镜头交代空间坐标的原理源自电影教材，不含逐帧时间码；3.5–4.5 秒示范时长及 `naturalSound: "preserve"` 属 VlogCut 编辑综合与工程参数，须核对原帧清晰度与底噪。

## 适用条件

适合新地点开场、章节切换及需要交代“身处何处与环境氛围”的段落；不适用于同一封闭空间内连续推进、高密度快剪对比或需直接以动作/对白破题的瞬间。

## 反例与禁止

- 禁止无意义地对建立镜头强加慢推缩放或花哨转场。
- 禁止把模糊、失焦或刚起拍明显晃动的前半秒剪进成片。
- 禁止在未确认光线、主体位置与现场底噪的情况下直接采用全景空镜。

## 来源参考

- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，Establishing Shot 空间交代原则）。
- Roy Thompson & Christopher J. Bowen, *Grammar of the Edit*（Focal Press/Routledge, 2009–2017）。
- VlogCut 叙事与编辑接口：`story.create`、`edit.replace_range`、`intent: "establish_place"`。

## 证据边界

电影教材阐明建立镜头在空间认知中的功能，并不强制 3.5–4.5 秒的固定长度；实际保留时长需根据画面信息量、现场环境声及后续衔接节奏决定。

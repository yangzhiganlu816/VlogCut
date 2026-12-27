# Genre Approaches（题材叙事策略参考）

- **目的**：为不同 Vlog 题材提供克制、符合观众预期的节奏与声音参考，而非死板模板。
- **适用场景**：日常记录、旅行纪录、电影感旅行、美食探店/制作、学习陪伴、口播知识、科技开发、运动户外、ASMR。
- **不适用场景**：把某种题材的特效习惯强行套到不匹配的真实生活片段上。
- **所需画面证据**：`story.strategies`、`style.get` 与实际素材特征。
- **可用 VlogCut 操作**：`director.start` 传入 `brief.genre`，结合 `intent` 覆盖具体镜头需求。
- **常见错误**：学习陪伴或沉浸式 ASMR 被强制加速和加转场；旅行片打乱真实时间因果顺序。
- **简洁示例**：校园日常短片采用 3–5 秒开场建立环境，中段快慢结合，结尾留白自然收尾。
- **证据级别**：出版影视教材与 VlogCut 编辑综合规范（`editorial_principle_and_literature_synthesis`）
- **来源参考**：Bordwell, Thompson & Smith *Film Art: An Introduction*（McGraw-Hill）；Bill Nichols *Introduction to Documentary*；Walter Murch *In the Blink of an Eye*；VlogCut `director.start` / `story.strategies`。
- **证据边界**：不同题材的纪实与叙事区分源于电影/纪录片分类理论，不含逐帧时间码；具体的 3–5 秒开场及各类 Vlog 节奏参数属 VlogCut 编辑综合建议，须优先服从实际素材特征与用户需求。

## 适用条件

适合在项目初期依据 `brief.genre` 为日常、旅行、美食、学习陪伴、口播或户外运动匹配节奏与声音基调；不适用于无视素材真实气质强套某类模板特效。

## 反例与禁止

- 禁止对学习陪伴或沉浸式 ASMR 强制加速和堆砌转场。
- 禁止为旅行纪录片随意打乱真实时间因果顺序。
- 禁止把某种题材的模板包装硬套到不匹配的真实生活片段上。

## 来源参考

- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，类型与形式系统）。
- Bill Nichols, *Introduction to Documentary*（Indiana Univ. Press, 2001–2017，纪实模态分类）。
- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001）。
- VlogCut 导演策略接口：`director.start`、`story.strategies`、`style.get`。

## 证据边界

教材提供类型与模态的宏观分析框架；3–5 秒建立节奏等示例属于 VlogCut 编辑综合参考，并非跨题材硬性指标，最终仍以具体工程素材和创作者子类指南（`creators/*`）为准。

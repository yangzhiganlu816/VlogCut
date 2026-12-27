# Match Cut & Continuity Rules（匹配剪辑与连续性法则）

- **目的**：利用景别递进（广角→中景→特写）、运动方向一致、主色调呼应或构图相似形成自然视觉流动。
- **适用场景**：旅行转场、多机位或同题材素材串联、动作串联。
- **不适用场景**：刻意追求疏离、跳切节奏或强烈对比时（需显式标明 `allowContinuityBreak: true` 及理由）。
- **所需画面证据**：`shots.related`、`sequence.suggest` 与 `evidence.cut` 对比相邻帧主体位置与亮度。
- **可用 VlogCut 操作**：`sequence.suggest` 获取匹配候选，`sequence.validate` 检查连续性风险，`shots.compare` 对比多候选。
- **常见错误**：同机位同景别只差 0.5 秒连续拼接产生不自然跳切；忽略亮度跳变。
- **简洁示例**：向左平移的街景接向左走入画面的人物中景（`MATCH_DIRECTION`）。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Bordwell, Thompson & Smith *Film Art: An Introduction*（McGraw-Hill）；Karel Reisz & Gavin Millar *The Technique of Film Editing*；Thompson & Bowen *Grammar of the Edit*；VlogCut `sequence.suggest` / `sequence.validate`。
- **证据边界**：匹配剪辑与方向/构图呼应原则出自经典电影教材，不含逐帧时间码；`MATCH_DIRECTION`、`sequence.suggest` 等属 VlogCut 工程接口，须核对相邻帧位置与亮度差异。

## 适用条件

适合旅行转场、多机位或同题材动作与运动方向串联；若创作意图明确追求疏离、跳切节奏或强对比，需显式标明 `allowContinuityBreak: true` 及理由。

## 反例与禁止

- 禁止同机位同景别只差极短时长连续拼接产生不自然跳切。
- 禁止忽略前后镜头显著亮度跳变或运动方向对冲。
- 禁止未调用 `evidence.cut` 对比相邻帧主体位置即宣称匹配顺滑。

## 来源参考

- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，图形/运动匹配剪辑）。
- Karel Reisz & Gavin Millar, *The Technique of Film Editing*（Focal Press, 1953/1968）。
- Roy Thompson & Christopher J. Bowen, *Grammar of the Edit*（Focal Press/Routledge, 2009–2017）。
- VlogCut 序列分析接口：`sequence.suggest`、`sequence.validate`、`shots.compare`、`evidence.cut`。

## 证据边界

经典文献提供构图、运动与色彩匹配的普遍理论；`MATCH_DIRECTION` 评分与连续性提示为 VlogCut 工程辅助信号，不能替代实际相邻帧观感检查。

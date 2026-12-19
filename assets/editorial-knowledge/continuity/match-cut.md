# Match Cut & Continuity Rules（匹配剪辑与连续性法则）

- **目的**：利用景别递进（广角→中景→特写）、运动方向一致、主色调呼应或构图相似形成自然视觉流动。
- **适用场景**：旅行转场、多机位或同题材素材串联、动作串联。
- **不适用场景**：刻意追求疏离、跳切节奏或强烈对比时（需显式标明 `allowContinuityBreak: true` 及理由）。
- **所需画面证据**：`shots.related`、`sequence.suggest` 与 `evidence.cut` 对比相邻帧主体位置与亮度。
- **可用 VlogCut 操作**：`sequence.suggest` 获取匹配候选，`sequence.validate` 检查连续性风险，`shots.compare` 对比多候选。
- **常见错误**：同机位同景别只差 0.5 秒连续拼接产生不自然跳切；忽略亮度跳变。
- **简洁示例**：向左平移的街景接向左走入画面的人物中景（`MATCH_DIRECTION`）。

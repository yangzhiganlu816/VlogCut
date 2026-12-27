# Cut on Action（动作切点）

- **目的**：在动作进行到发力或状态转换的中段切换景别或视角，让剪辑隐藏在观众对动作的注意力中。
- **适用场景**：开门、拿起物体、倒水、转身、坐下、键盘敲击到屏幕画面切换等连续动作。
- **不适用场景**：动作本身就是完整看点且需要单镜头交代全过程时（例如一次性完成的高难度动作或情绪爆发）。
- **所需画面证据**：前镜动作起势与峰值帧、后镜承接动作帧，以及 `evidence.cut` 切点前后帧。
- **可用 VlogCut 操作**：`vision.submit` 提交 `actionTriplets` (`setup`, `actionRange`, `reaction`, `protectedRange`)；`evidence.cut` 校验切点前后帧。
- **常见错误**：在动作刚要开始或尚未完成时硬切，导致节奏卡顿或动作断裂。
- **简洁示例**：手伸向咖啡杯（中景）在触碰瞬间切到端起咖啡（特写）。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Edward Dmytryk *On Film Editing*（Focal Press/Routledge, 1984，“cut in movement”法则）；Karel Reisz & Gavin Millar *The Technique of Film Editing*（Focal Press, 1953/1968）；Thompson & Bowen *Grammar of the Edit*；VlogCut `actionTriplets`。
- **证据边界**：动作切点原则来自经典剪辑教材，不含逐帧时间码；`setup` / `actionRange` / `reaction` / `protectedRange` 属 VlogCut 动作结构标注，切点平滑度须以 `evidence.cut` 前后帧核实。

## 适用条件

适合开门、端杯、倒水、转身、敲键盘切屏幕等连续动作；若动作本身是一次性完整看点或高难度单镜呈现，则应保持单镜完整而不中途切开。

## 反例与禁止

- 禁止在动作刚起势或尚未发力完成时硬切，造成节奏卡顿与动作断裂。
- 禁止为套用动作切点而把完整一次性的核心动作或情绪爆发强行拆碎。
- 禁止未校验 `evidence.cut` 前后帧动作相位就提交切点。

## 来源参考

- Edward Dmytryk, *On Film Editing*（Focal Press/Routledge, 1984，动作中剪切“cut in movement”原则）。
- Karel Reisz & Gavin Millar, *The Technique of Film Editing*（Focal Press, 1953/1968，动作连续性切点）。
- Roy Thompson & Christopher J. Bowen, *Grammar of the Edit*（Focal Press/Routledge, 2009–2017）。
- VlogCut 动作三阶段接口：`vision.submit`（`actionTriplets`）与 `evidence.cut`。

## 证据边界

教材阐述的是人类视觉注意力在动作峰值处的隐蔽切换原理，不限定具体毫秒重叠量；实际剪辑中两镜动作重合幅度需通过 `evidence.cut` 查看前后帧后微调。

# Shot Scale, Reaction & Detail（景别递进、反应与细节）

- **目的**：通过全景交代关系、中景呈现行为、特写传递情绪与质感，避免全片单一景别疲劳。
- **适用场景**：美食制作、开箱、校园生活、人物互动故事线。
- **不适用场景**：固定机位一镜到底桌面学习陪伴、需要完整展示空间全貌的段落。
- **所需画面证据**：确认各镜头的 `shotScale`、`subjects` 与动作三阶段（`SETUP / ACTION / REACTION`）。
- **可用 VlogCut 操作**：`vision.submit` 标注 `shotScale` 与 `actionTriplets`；`story.create` 中使用 `intent: "show_detail"` 或 `"emphasize_emotion"`。
- **常见错误**：连续三个以上相似中景却没有任何反应或细节切入；在人物反应刚起时就切走。
- **简洁示例**：全景校园道路 → 中景人物步行 → 特写手中咖啡/相机屏幕 → 人物抬头反应。
- **证据级别**：出版影视剪辑教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Bordwell, Thompson & Smith *Film Art: An Introduction*（McGraw-Hill）；Thompson & Bowen *Grammar of the Edit*（Focal Press/Routledge）；Walter Murch *In the Blink of an Eye*（Silman-James Press）；VlogCut `vision.submit` / `story.create` 契约。
- **证据边界**：景别递进与情绪反应优先级来自上述公开电影教材，不含逐帧时间码；`actionTriplets` 与 `intent` 参数属 VlogCut 工程接口规范，调用前须核查真实画面证据。

## 适用条件

适合美食制作、开箱、校园生活与人物互动等需要建立空间、动作与情绪层次的场景；不适用于固定机位一镜到底桌面陪伴或必须维持完整全景空间感的段落。

## 反例与禁止

- 禁止连续三个以上相似中景却无反应镜头或细节特写切入。
- 禁止在人物情绪反应刚起势时切走。
- 禁止未核验 `shotScale` 与 `actionTriplets` 证据即编造景别判断。

## 来源参考

- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，景别语言与空间关系）。
- Roy Thompson & Christopher J. Bowen, *Grammar of the Edit*（Focal Press/Routledge，景别变化与视觉节奏）。
- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001，情绪优先法则）。
- VlogCut 镜头标注契约：`vision.submit`（`shotScale`、`actionTriplets`）与 `story.create`。

## 证据边界

教材提供景别功能与情绪优先级的一般原理，不规定固定镜头时长；具体操作字段（`SETUP / ACTION / REACTION`、`intent`）为 VlogCut 工程实现，仍须核对真实帧证据。

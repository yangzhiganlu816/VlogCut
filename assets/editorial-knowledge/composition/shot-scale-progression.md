# Shot Scale, Reaction & Detail（景别递进、反应与细节）

- **目的**：通过全景交代关系、中景呈现行为、特写传递情绪与质感，避免全片单一景别疲劳。
- **适用场景**：美食制作、开箱、校园生活、人物互动故事线。
- **不适用场景**：固定机位一镜到底桌面学习陪伴、需要完整展示空间全貌的段落。
- **所需画面证据**：确认各镜头的 `shotScale`、`subjects` 与动作三阶段（`SETUP / ACTION / REACTION`）。
- **可用 VlogCut 操作**：`vision.submit` 标注 `shotScale` 与 `actionTriplets`；`story.create` 中使用 `intent: "show_detail"` 或 `"emphasize_emotion"`。
- **常见错误**：连续三个以上相似中景却没有任何反应或细节切入；在人物反应刚起时就切走。
- **简洁示例**：全景校园道路 → 中景人物步行 → 特写手中咖啡/相机屏幕 → 人物抬头反应。

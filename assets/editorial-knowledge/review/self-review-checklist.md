# Dialogue Integrity & Review Checklist（对白完整性与审片核查）

- **目的**：确保每条剪辑在叙事、动作、声音、节奏和用户需求上经得起真实观看检验。
- **适用场景**：每次生成 480p 试看后（`review.prepare`）以及最终 1080p 导出后（`qa.inspect`）。
- **不适用场景**：不可跳过真实视觉/音频检查直接编造审美通过结论。
- **所需画面证据**：`review.contact_sheet`、`review.inspect_cut`、`review.inspect_frame`、`review.inspect_audio`、`qa.inspect(output)`。
- **可用 VlogCut 操作**：`review.submit` 提交结构化 `ReviewIssue`；`review.revise` 仅局部返工受影响区间；`review.compare` 对比前后变化。
- **常见错误**：发现局部问题却推翻重写整条时间轴；因怕报错而堆叠没必要的特效转场；不检查成片末尾与字幕安全区。
- **简洁示例**：首轮全面审片标出 2 处切点问题 → `review.revise` 局部调整 → `review.compare` 确认解决 → `roughcut.apply` 应用。

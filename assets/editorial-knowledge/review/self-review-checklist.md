# Dialogue Integrity & Review Checklist（对白完整性与审片核查）

- **目的**：确保每条剪辑在叙事、动作、声音、节奏和用户需求上经得起真实观看检验。
- **适用场景**：每次生成 480p 试看后（`review.prepare`）以及最终 1080p 导出后（`qa.inspect`）。
- **不适用场景**：不可跳过真实视觉/音频检查直接编造审美通过结论。
- **所需画面证据**：`review.contact_sheet`、`review.inspect_cut`、`review.inspect_frame`、`review.inspect_audio`、`qa.inspect(output)`。
- **可用 VlogCut 操作**：`review.submit` 提交结构化 `ReviewIssue`；`review.revise` 仅局部返工受影响区间；`review.compare` 对比前后变化。
- **常见错误**：发现局部问题却推翻重写整条时间轴；因怕报错而堆叠没必要的特效转场；不检查成片末尾与字幕安全区。
- **简洁示例**：首轮全面审片标出 2 处切点问题 → `review.revise` 局部调整 → `review.compare` 确认解决 → `roughcut.apply` 应用。
- **证据级别**：VlogCut 审片宪章与出版剪辑准则整理（`editorial_principle_and_literature_synthesis`）
- **来源参考**：VlogCut 审片源码与门禁规范（`packages/core/src/director/aesthetic-review.ts`、`review.*`、`qa.inspect`）；Walter Murch *In the Blink of an Eye*；W3C WCAG 1.4.3 / BBC & Netflix 字幕可读性参考。
- **证据边界**：`review.*` / `qa.inspect` 与无证据拦截门禁核自当前工程源码，不含逐帧时间码；审美合格必须建立在真实多模态观看（`visualEvidenceInspected` + `audioEvidenceInspected`）之上，禁止以解码通过充当审美验收。

## 适用条件

适用于每次 480p 预演试看（`review.prepare`）及最终 1080p 导出后（`qa.inspect`）的核查返工流程；严禁跳过真实画面与音频检查直接提交审片通过。

## 反例与禁止

- 禁止仅凭 FFmpeg 解码无黑场或技术指标通过就宣称审美合格。
- 禁止发现局部切点或字幕问题却推翻重写整条时间轴。
- 禁止忽略成片末尾收束、音画自然度与字幕安全区检查。

## 来源参考

- VlogCut 审美门禁与审片接口：`packages/core/src/director/aesthetic-review.ts`（`evaluateAestheticReview`、`subtractionCheck`）、`review.prepare`、`review.submit`、`review.revise`、`review.compare`、`qa.inspect`。
- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001，情绪与故事核查优先级）。
- 可读性与安全区参考：W3C WCAG 1.4.3、BBC Subtitle Guidelines、Netflix Timed Text Style Guide。

## 证据边界

工程门禁能强制拦截无证据引用（`evidenceIds` 为空）与未试听标记 `pass`，但无法替代人类或 Agent 对真实接触表、帧预览与音频片段的实际感知判断。

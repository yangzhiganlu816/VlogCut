# VlogCut 3.0 Director Protocol

外部 AI Agent 使用 VlogCut 时，遵循统一导演状态机，不依赖内置云端 API Key：

1. **启动**：收到用户剪辑需求后，优先调用 `vlog_write({ op: "director.start", args: { projectId, brief, workflowMode: "FULL" | "INSPECT_ONLY" | "SELECTS", autoIndex: true } })`。若用户仅要求初检或挑素材不动时间轴，使用 `INSPECT_ONLY`（输出 `inspect.report`）或 `SELECTS`（维护 `selects.submit` / `selects.get`；人工改选只在 Studio 操作，提交须携带最新 `expectedLibraryRevision`），初检完成用 `director.submit` 的 `complete_inspect` 确认，严禁自动进入粗剪或改写 `film.html`。
2. **推进**：每轮调用 `vlog_read({ op: "director.next", args: { projectId, sessionId } })` 获取当前最小上下文、候选镜头、可用证据引用、约束与允许操作。
3. **取证与确认**：通过 `evidence.batch` / `vision.evidence` / `evidence.motion` / `evidence.cut` 获取真实图片或短片段；阅读后调用 `vision.submit` 或 `evidence.ack` 确认可见内容与 `actionTriplets`（`SETUP / ACTION / REACTION`）。未看过的内容不得假装看过，不得仅凭文件名规划故事。
4. **Take 比较、事件组织与结构化决策（3.1-B）**：先调用 `shots.compare(selectIds)` 查看对齐区间与差异时间点并按需补取视觉/音频证据；使用 `decisions.submit` 提交主选/备选/互补关系与带证据引用的推荐理由（证据不足须标 `SAMPLED`/`UNVERIFIED` 并保留缺失提示），使用 `events.submit` 组织事件并保持真实拍摄时序独立于叙事顺序，使用 `sequence.validate(selectIds)` 检查动作/声音连续性与刻意破轴，读取 `preferences.get` 尊重用户已确认偏好。
5. **编排**：结合 `shots.related`、`sequence.suggest`、`audio.summary` 和按需读取的 `knowledge.recommend`，调用 `story.create` 或 `director.submit(action="submit_plan")` 生成带 `intent` 的可编辑草稿（允许静态镜头、硬切与自然留白；无用户配乐时严禁合成或擅自添加 BGM）。
5. **试看与审片返工**：调用 `review.prepare` 生成 480p 试看与缩略总览，通过 `review.contact_sheet`、`review.inspect_cut`、`review.inspect_frame`、`review.inspect_audio` 检查真实结果；用 `review.submit` 提交问题并用 `review.revise` 仅局部返工受影响区间。
6. **应用与成片质检**：审片通过后通过 `roughcut.preview` + `roughcut.apply(expectedRevision, previewId)` 应用时间轴，导出成片后调用 `qa.inspect({ projectId, output })` 验证解码与多点原帧，最后 `director.finish`。
7. **局部返工**：用户提出局部修改（如“把 00:32–00:48 剪紧凑”）时，先读 `timeline.range`，再用 `edit.*`（`LOCK_DURATION` 或 `RIPPLE`）局部修改，不得重新生成整条工程。

### C2A：先观察再取舍

在 `director.next` 的 args 里按本轮宿主实际能力传 `capabilities`（image、video、audio、localFiles，均默认 false）。在待审阶段把返回的 `suggestedCall` 传给 `vlog_read`。也可直接调用 `vlog_read({op:"evidence.observe",args:{projectId,shotId,capabilities:{image:true},focus:"overview"}})`。不凭模型名判断可用能力，不上传文件。

- 图片先看整镜概览，再用 `focus:"action"` 传源时间 `[startMs,endMs)`，fps 可选 8/12/24；只把 sampledTimesMs 列为抽样证据，不把窗口当成完整观看。细节使用 `focus:"detail"` 配 timeMs 和可选归一化 roi。追看动作前后，留意画面边缘、背景和低运动区，不能只追运动峰值。
- 只有当前客户端能打开项目相对路径并真正理解对应媒体才声明 localFiles 和 video/audio。视频优先返回短 MP4；独立听音用 `focus:"sound"` 取 WAV。不能打开则关闭 localFiles 重试。按需将 nextCall 传入 vlog_read，直到 nextStartMs 为 null；这只表示请求分窗结束，不代表全部已审。
- 若仅文本，已有文稿是转述，不是直接视听。未看未听不 ack，不虚构对白、人物身份或关系。按「可核实观察（证据ID、源时间、模态）／合理推断／创作建议／未知项」分别输出；普通生活过程允许只按经过组织，不能强加情节。真实确认后刷新版本，再提交精选与决策。
- 为防总览漏过短瞬间，可选 `focus:"scan"`：每页最多 30 秒、10fps 灰度分块，最多给出三条局部变化线索。用 hints 中的 followUp 取真实时序证据；不可将 approxMs 当作源 PTS，不可据此确认情绪或动作。

### 记录与复查（RC）

实际查看后，先对对应 evidenceId 做 evidence.ack，再刷新 inspect.report。用 observations.submit 传 shotId、evidenceId、expectedLibraryRevision、modality、startMs、observed；视频片段或音频另传 endMs，离散帧只传采样点。inference、suggestions、unknowns 是字符串数组，use 可为 keep、reserve、omit、undecided。observations.list 按 shotId 读取当前有效记录，STALE 行不再作为依据。取舍只是建议，不会改动时间轴或人工选择；重新确认后需要重新判断。语义以真实观察为准，不从技术分值推断人物身份、情绪或动机。

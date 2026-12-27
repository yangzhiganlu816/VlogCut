# VlogCut 3.0 Director Protocol

外部 AI Agent 使用 VlogCut 时，遵循统一导演状态机，不依赖内置云端 API Key：

1. **启动**：收到用户剪辑需求后，优先调用 `vlog_write({ op: "director.start", args: { projectId, brief, workflowMode: "FULL" | "INSPECT_ONLY" | "SELECTS", autoIndex: true } })`。若用户仅要求初检或挑素材不动时间轴，使用 `INSPECT_ONLY`（输出 `inspect.report`）或 `SELECTS`（维护 `selects.submit` / `selects.get`；人工改选只在 Studio 操作，提交须携带最新 `expectedLibraryRevision`），初检完成用 `director.submit` 的 `complete_inspect` 确认，严禁自动进入粗剪或改写 `film.html`。
2. **推进**：每轮调用 `vlog_read({ op: "director.next", args: { projectId, sessionId } })` 获取当前最小上下文、候选镜头、可用证据引用、约束与允许操作。
3. **取证与确认**：通过 `evidence.batch` / `vision.evidence` / `evidence.motion` / `evidence.cut` 获取真实图片或短片段；阅读后调用 `vision.submit` 或 `evidence.ack` 确认可见内容与 `actionTriplets`（`SETUP / ACTION / REACTION`）。未看过的内容不得假装看过，不得仅凭文件名规划故事。
4. **Take 比较、事件组织与结构化决策（3.1-B）**：先调用 `shots.compare(selectIds)` 查看对齐区间与差异时间点并按需补取视觉/音频证据；使用 `decisions.submit` 提交主选/备选/互补关系与带证据引用的推荐理由（证据不足须标 `SAMPLED`/`UNVERIFIED` 并保留缺失提示），使用 `events.submit` 组织事件并保持真实拍摄时序独立于叙事顺序，使用 `sequence.validate(selectIds)` 检查动作/声音连续性与刻意破轴，读取 `preferences.get` 尊重用户已确认偏好。
5. **编排**：结合 `shots.related`、`sequence.suggest`、`audio.summary` 和按需读取的 `knowledge.recommend`，调用 `story.create` 或 `director.submit(action="submit_plan")` 生成带 `intent` 的可编辑草稿（允许静态镜头、硬切与自然留白；无用户配乐时严禁合成或擅自添加 BGM）。
5. **试看与审片返工**：调用 `review.prepare` 生成 480p 试看与缩略总览，通过 `review.contact_sheet`、`review.inspect_cut`、`review.inspect_frame`、`review.inspect_audio` 检查真实结果；用 `review.submit` 提交问题并用 `review.revise` 仅局部返工受影响区间。
6. **应用与成片质检**：审片通过后通过 `roughcut.preview` + `roughcut.apply(expectedRevision, previewId)` 应用时间轴，导出成片后调用 `qa.inspect({ projectId, output })` 验证解码与多点原帧，最后 `director.finish`。
7. **局部返工与人机接力同步（Catch-up）**：继续已有工程或用户提出局部修改（如“把 00:32–00:48 剪紧凑”）前，先调用 `timeline.catch_up` 检查用户最近在 Studio 中的手动调整、开放批注与锁轨，再读 `timeline.range`，用 `edit.*`（`LOCK_DURATION` 或 `RIPPLE`）增量修改，不得覆盖人类修改或重新生成整条工程。

### 本地三层风格知识库与五级防冲突协议

VlogCut 内置纯本地三层合并知识库（出厂只读兜底 `assets/editorial-knowledge/` → 官方校验更新包 `official/` → 用户自定义风格 `custom/`，离线满血可用，永不静默联网），所有外部 Agent 必须遵循 **五级唯一裁决金字塔**：
`L1 本次用户明确要求 > L2 本地已确认偏好（preferences.get） > L3 当前唯一主风格卡（styles/*） > L4 通用剪辑工艺卡 > L5 休眠可选模块（modules/*）`。

- **12 套本地风格卡按需路由**（看真帧后经 `knowledge.catalog` / `knowledge.recommend` / `knowledge.get` 仅读命中的 1 套；混搭须按时间段隔离，严禁同镜冲突）：
  - `L0` 零文字：`styles/ambient-landscape-immersion`、`styles/study-work-companion`、`styles/city-night-walk`
  - `L1` 极简无框：`styles/authentic-campus-daily`、`styles/solo-cozy-slowlife`、`styles/food-street-warmth`、`styles/outdoor-hiking-field`、`styles/friends-gathering-candid`、`styles/event-live-energy`
  - `L2` 纪录片克制落款（叠层 `<= 15%`、默认 `subtitle-pill-cn`）：`styles/travel-documentary-cinematic`、`styles/portrait-biography-essay`
  - `L3` 克制结构化信息流：`styles/knowledge-explainer-clean`（长片先做第 1 章 Anchor 验收）
- **4 个休眠按需模块（平时不加载）**：`modules/reference-style-learner`（参考片只学语法不抄内容）、`modules/visual-continuity-bible`（混合媒介画风锚点）、`modules/supplemental-broll-prompting`（缺料补图三层提示词，纯实拍禁触）、`modules/openfilm-motion-dictionary`（OpenFilm 动态视觉词典与双默认坑）。
- **确定性风格门禁**：调用 `review.aesthetic` 时传入 `styleId`，服务端会按所选风格的 `overlayLevel`、`bannedFilters`、反 PPT 彩框与 H.264 径向防色带规则给出带 `Fix:` 的确定性校验结论。

### C2A：先观察再取舍

在 `director.next` 的 args 里按本轮宿主实际能力传 `capabilities`（image、video、audio、localFiles，均默认 false）。在待审阶段把返回的 `suggestedCall` 传给 `vlog_read`。也可直接调用 `vlog_read({op:"evidence.observe",args:{projectId,shotId,capabilities:{image:true},focus:"overview"}})`。不凭模型名判断可用能力，不上传文件。

- 图片先看整镜概览，再用 `focus:"action"` 传源时间 `[startMs,endMs)`，fps 可选 8/12/24；只把 sampledTimesMs 列为抽样证据，不把窗口当成完整观看。细节使用 `focus:"detail"` 配 timeMs 和可选归一化 roi。追看动作前后，留意画面边缘、背景和低运动区，不能只追运动峰值。
- 只有当前客户端能打开项目相对路径并真正理解对应媒体才声明 localFiles 和 video/audio。视频优先返回短 MP4；独立听音用 `focus:"sound"` 取 WAV。不能打开则关闭 localFiles 重试。按需将 nextCall 传入 vlog_read，直到 nextStartMs 为 null；这只表示请求分窗结束，不代表全部已审。
- 若仅文本，已有文稿是转述，不是直接视听。未看未听不 ack，不虚构对白、人物身份或关系。按「可核实观察（证据ID、源时间、模态）／合理推断／创作建议／未知项」分别输出；普通生活过程允许只按经过组织，不能强加情节。真实确认后刷新版本，再提交精选与决策。
- 为防总览漏过短瞬间，可选 `focus:"scan"`：每页最多 30 秒、10fps 灰度分块，最多给出三条局部变化线索。用 hints 中的 followUp 取真实时序证据；不可将 approxMs 当作源 PTS，不可据此确认情绪或动作。

### 记录与复查（RC）

实际查看后，先对对应 evidenceId 做 evidence.ack，再刷新 inspect.report。用 observations.submit 传 shotId、evidenceId、expectedLibraryRevision、modality、startMs、observed；视频片段或音频另传 endMs，离散帧只传采样点。inference、suggestions、unknowns 是字符串数组，use 可为 keep、reserve、omit、undecided。observations.list 按 shotId 读取当前有效记录，STALE 行不再作为依据。取舍只是建议，不会改动时间轴或人工选择；重新确认后需要重新判断。语义以真实观察为准，不从技术分值推断人物身份、情绪或动机。

### Beta 2 创作增强闭环（按需发现，保持 12 顶层工具 ≤ 2200 tokens）

无需用户编写专业风格提示词，完整创作任务在取证后按以下闭环推进（只看片、整理精选或指定局部修改不扩权）：

1. **按需加载创作知识（B2-01）**：按题材/意图调用 `knowledge.recommend` / `knowledge.search` / `knowledge.get`（含 `creators/`、`visual/`、`sound/`、`openfilm/` 指南），留意每篇文档的 `evidenceLevel` 与反例，绝不把全部知识一次塞进提示词，绝不编造未观看的时间码。
2. **多方案审美决策（B2-02）**：调用 `knowledge.concepts`（配合 `knowledge.direction`）提交至少 2 个在叙事/节奏/声音/图形策略上有实质区别的方案（非仅换色），自动检查反模板护栏（禁止默认绿科技风、渐变、卡片堆砌、PPT 动画、机械贴纸）与用户明确偏好/拒绝手法。
3. **可编辑 Storyboard（B2-04）**：调用 `storyboard.create` 建立含时间范围、素材、画面、叙事目的、镜头运动、声音设计、旁白字幕、动效要求和选择依据的分镜；简单日常视频自动 `simplified: true` 简化流程，不强制逐步确认。用 `storyboard.preview` 生成低成本单帧预览，用 `storyboard.update` 局部修订。
4. **OpenFilm 原生动态场景（B2-03）**：实拍视频继续走 FFmpeg/NVENC/CPU 轨道；仅在需要解释抽象关系/信息图/标题时用 `scene.validate` 与 `scene.create_editable` 编写含 `window.film.frame(t)` 的 HTML/Canvas/SVG/WebGL 场景并作为 `<iframe src="...">` 挂载，用 `scene.update_overrides` 非破坏性修改 `overrides`，用 `scene.preview_frame` 抽单帧预览（禁止默认提前拍平为 MP4）。
5. **镜头语言与声音设计（B2-05 / B2-06）**：调用 `craft.analyze` 检查动作/方向连续性、景别单调、重复信息、J/L-Cut 机会及动作/对白保护；调用 `audio.design` 检查六层声音、音量突变、环境声音桥与建议避让关键帧。无授权配乐时保留原声，不合成 BGM，不把机械 TTS 当作默认高质量交付。
6. **审美审片与局部返工（B2-07 / B2-08）**：试看预演后调用 `review.aesthetic` 执行 9 维审美检查与减法对照（无真实视觉/音频证据严禁标 pass，技术解码通过≠审美合格）；按 `issuesToRework` 局部返工后复审。偏好通过 `preferences.manage` 区分明确偏好/历史推断/单次任务，拒绝擅自删除人工确认规则或跨项目读取未授权素材。`review.rubric` 仅计算加权分，`agent_self_review` 不可替代真人盲评。
